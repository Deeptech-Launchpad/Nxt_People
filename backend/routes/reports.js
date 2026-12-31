const express = require('express');
const router = express.Router();
const pool = require('../db');
const logger = require('../logger');
const { protect, authorize } = require('../middleware/auth');
const { isFullAccess, isManager, reportsScope: reportsScopeDirect } = require('../utils/roles');
// Every report in this file scopes a manager to their WHOLE reporting
// subtree — direct and indirect reports — not just the handful who report
// to them personally. A manager should see their team's full picture here,
// the same depth the Employee Tree shows them. Full-access roles are
// unaffected either way (reportsScope() never restricts them). Shadowing
// the imported name means every existing reportsScope(...) call in this
// file picks this up automatically, with nothing to change at the call
// site. Scoped to reports.js on purpose — approval-authority visibility
// elsewhere (Approvals, Regularizations, …) is a different question and
// stays on its existing direct-reports-only behavior.
const reportsScope = (user, alias, paramIndex) => reportsScopeDirect(user, alias, paramIndex, 'all');
const { countWorkingDays, ruleMatchesDate, holidayClosesOffice, holidayTypeFor } = require('../utils/workingDays');
const { unregularizedDaysForRange } = require('../utils/unregularizedAbsence');
const { lopDaysForRange, absentDaysForRange, absentDatesForRange, listWorkingDays, loadHolidaysAndRules } = require('./payroll');
const { lopForPeriod, activePayPeriod } = require('../utils/lopCarryOver');
const { cycleFor } = require('../utils/payPeriodCycle');
const { getLeavePolicies, getJoiningRule, accrualEvents, grantedToDate, entitlementStart, round2 } = require('../utils/leavePolicy');
const { eligibleForYear } = require('../utils/employeeEligibility');
const { DEFAULT_TZ } = require('../utils/timezone');
const { toMinutes, lateMinutesFor } = require('../utils/lateness');
const attendanceConfig = require('../utils/attendanceConfig');
const { roundHours, lateNightMinutes } = require('../utils/hoursPolicy');
const { serverError } = require('../utils/serverError');
const { config: geofenceConfig } = require('../utils/geofence');
router.use(protect);

// Sentinel for the "Not Specified" filter option. Deliberately not a value any
// column could hold, so it can never collide with a real department or role.
const NOT_SPECIFIED = '__not_specified__';

// Merges loadHolidaysAndRules() across every month a [startDate, endDate]
// range touches — the payroll version only loads one month at a time
// (payroll always operates on a single pay-month), but these reports let
// the user pick an arbitrary custom range that can cross month boundaries.
async function loadHolidaysAndRulesRange(startDate, endDate) {
  const start = new Date(startDate), end = new Date(endDate);
  const holMap = new Map();
  let rules = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  while (cursor <= end) {
    const monthData = await loadHolidaysAndRules(cursor.getMonth() + 1, cursor.getFullYear());
    monthData.holMap.forEach((v, k) => holMap.set(k, v));
    rules = monthData.rules; // the active weekend-rule set isn't month-specific
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return { holMap, rules };
}

// Employee Status filter shared by every Leave Tracker table endpoint below
// — mirrors Zoho's Active/Ex-Employee filter chip. 'active'/'exited' are
// the only two real distinctions this schema can make (there's no separate
// "Active Non-User" or "Login Disabled" concept here) — anything else (or
// omitted) means no filter, matching this app's previous default behavior.
function employeeStatusClause(req, alias = 'e') {
  const status = req.query.employeeStatus;
  if (status === 'active') return ` AND ${alias}.exit_date IS NULL`;
  if (status === 'exited') return ` AND ${alias}.exit_date IS NOT NULL`;
  return '';
}

// "Show only direct reportees" toggle — Zoho lets even full-access roles
// (admin/hr/director) voluntarily narrow a report to just their own direct
// reports, on top of reportsScope()'s automatic manager-only scoping. This
// is a separate, opt-in clause rather than a reportsScope() change, since
// reportsScope() intentionally never restricts full-access roles by default.
function directReportsClause(req, alias, paramIndex) {
  if (req.query.directReportsOnly !== 'true') return { clause: '', params: [] };
  return { clause: ` AND ${alias}.reporting_manager_id = $${paramIndex}`, params: [req.user._id] };
}

// "Access permissions for employees" — Leave Tracker > Configuration > Reports.
//
// Applied as a NARROWING on top of the route's own authorize() guard, never as
// a widening. Letting a stored setting grant access the role guard refuses
// would move access control out of the permission layer and into a JSONB blob,
// where access_parity.js cannot see it. So 'all_employees' means "no extra
// restriction", not "everyone can now call this".
function resourceAccessClause(user, access, alias, paramIndex) {
  if (isFullAccess(user.role)) return { clause: '', params: [] };
  if (access === 'administrators') return { clause: ' AND 1=0', params: [] };
  if (access === 'department_heads' || access === 'employees_own_department') {
    // Their own department only, on top of whatever reportsScope already did.
    return {
      clause: ` AND ${alias}.department IS NOT DISTINCT FROM (SELECT department FROM employees WHERE id = $${paramIndex})`,
      params: [user._id],
    };
  }
  return { clause: '', params: [] };
}

// "Show leave policy types". Off, every leave reads as a plain 'L'.
//
// Emitted as a SEPARATE displayCode rather than by rewriting `code`: the Muster
// Roll roll-ups weigh each day by its code, and collapsing LWP into L would
// move unpaid days into the paid bucket. The grids render the display value;
// the arithmetic keeps the real one.
const COLLAPSIBLE_LEAVE = new Set(['CL', 'CO', 'PM', 'LWP', 'L']);
const collapseLeaveCode = code => String(code).split('/').map(part => {
  const m = /^([\d.]*)([A-Za-z]+)$/.exec(part.trim());
  return m && COLLAPSIBLE_LEAVE.has(m[2].toUpperCase()) ? `${m[1]}L` : part;
}).join('/');

// Employee narrowing filter for the multi-employee table reports — Booked &
// Balance, Leave Type Summary, LOP, Payroll export.
//
// Accepts one id or many: the chip is a multi-select, and a repeated query
// parameter arrives as an array. Ids are uuids, so the array is cast rather
// than compared as text, which also rejects a malformed id at the database
// instead of silently matching nothing.
function employeeIdClause(req, alias, paramIndex) {
  const ids = [].concat(req.query.employeeId || [])
    .filter(v => v !== '' && v !== undefined && v !== null);
  if (!ids.length) return { clause: '', params: [] };
  return { clause: ` AND ${alias}.id = ANY($${paramIndex}::uuid[])`, params: [ids] };
}

// Composes the full standard employee-narrowing filter set (Employee
// Status + dimension filters + direct-reports toggle + single-employee
// filter + role scope) shared by every Leave Tracker table report, using
// the running-index pattern so callers never hand-compute $N positions.
// Returns {clause, params, nextIndex} — nextIndex is the first free $N
// for anything the caller still needs to add after this.
// Manage Accounts splits people in two: Users, who can sign in, and Employee
// Profiles, who are recorded and never can. Only the five login-related route
// files ever asked which is which — all 36 employee queries in this file
// treated them identically, so an Employee Profile sat in Daily Attendance
// Status under "Yet to check-in" for a punch that was never going to come.
//
// Opt-in rather than blanket, because the answer differs by report: an
// Employee Profile is not tracked for attendance or leave, but is still staff
// for headcount and is still paid. A filter applied inside the shared context
// loader would have taken them out of payroll too.
//
// is_user alone used to be enough — an Employee Profile has no login and
// nothing was ever going to punch it. attendance_tracked adds a second
// reason to be left out: a person WITH a login who is not expected to check
// in at all (the Founder, a Super Admin) — still staff, still paid, just not
// something an attendance report should ever flag as late or absent.
//
// opts.includeUntracked keeps those is_user=true/attendance_tracked=false
// people IN the result (a true Employee Profile, is_user=false, is still
// dropped either way) — for the one report that wants them in its headcount
// while handling them specially itself, rather than have the shared loader
// drop them from every report silently. No other caller sets this, so
// trackedOnly(alias) is unchanged for them.
const trackedOnly = (alias, includeUntracked) => includeUntracked
  ? ` AND ${alias}.is_user = TRUE`
  : ` AND ${alias}.is_user = TRUE AND ${alias}.attendance_tracked = TRUE`;

function standardEmployeeFilters(req, alias, startIndex, opts = {}) {
  let idx = startIndex;
  const extra = extraEmployeeFilters(req.query, alias, idx); idx += extra.params.length;
  const directReports = directReportsClause(req, alias, idx); idx += directReports.params.length;
  const employeeId = employeeIdClause(req, alias, idx); idx += employeeId.params.length;
  const scope = reportsScope(req.user, alias, idx); idx += scope.params.length;
  return {
    clause: `${employeeStatusClause(req, alias)}${extra.clause}${directReports.clause}${employeeId.clause}${scope.clause}`
      + (opts.trackedOnly ? trackedOnly(alias, opts.includeUntracked) : ''),
    params: [...extra.params, ...directReports.params, ...employeeId.params, ...scope.params],
    nextIndex: idx,
  };
}

// Bug #10 fix: single JOIN+GROUP BY query instead of N+1 loop
// Bug #20 fix: summary now accepts startDate/endDate OR month/year params
router.get('/attendance', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { startDate, endDate, department, employeeId } = req.query;
    const start = startDate ? startDate : new Date(new Date().setDate(1)).toLocaleDateString('en-CA');
    const end = endDate ? endDate : new Date().toLocaleDateString('en-CA');

    let empQuery = 'WHERE 1=1';
    let empParams = [];
    let empIdx = 1;

    if (department) { empQuery += ` AND department = $${empIdx++}`; empParams.push(department); }
    if (employeeId) { empQuery += ` AND id = $${empIdx++}`; empParams.push(employeeId); }

    // Visibility scope: full-access sees everyone; managers only their direct
    // reports; a plain employee only themselves. This both restricts the data
    // and stands in for a role guard (the route is otherwise protect-only).
    if (!isFullAccess(req.user.role)) {
      if (isManager(req.user.role)) {
        empQuery += ` AND (reporting_manager_id = $${empIdx} OR approving_authority_id = $${empIdx})`;
        empParams.push(req.user._id); empIdx++;
      } else {
        empQuery += ` AND id = $${empIdx++}`; empParams.push(req.user._id);
      }
    }

    const employeesRes = await pool.query(
      `SELECT id as "_id", first_name as "firstName", last_name as "lastName", department, employee_id as "employeeId" FROM employees ${empQuery}`,
      empParams
    );

    if (employeesRes.rows.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const ids = employeesRes.rows.map(e => e._id);
    const empMap = new Map(employeesRes.rows.map(e => [e._id, e]));

    const attRes = await pool.query(
      `SELECT a.id as "_id", a.date, a.check_in as "checkIn", a.check_out as "checkOut", a.working_hours as "workingHours",
              a.status, a.late_minutes as "lateMinutes", s.end_time as "shiftEnd",
       json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name, 'department', e.department, 'employeeId', e.employee_id) as employee
       FROM attendance a
       JOIN employees e ON a.employee_id = e.id
       LEFT JOIN shifts s ON a.shift_id = s.id
       WHERE a.employee_id = ANY($1) AND a.date >= $2::date AND a.date <= $3::date
       ORDER BY a.date DESC`,
      [ids, start, end]
    );

    // Attendance rows never carry status='leave' (see attendance.js:726) — approved
    // leave days have to be pulled from the leaves table and merged in as synthetic
    // rows so the Detailed Report can show "Leave" for days with no attendance record.
    const covered = new Set(attRes.rows.map(r => `${r.employee._id}_${new Date(r.date).toDateString()}`));
    const leaveRes = await pool.query(
      `SELECT employee_id, start_date, end_date
         FROM leaves
        WHERE employee_id = ANY($1) AND status = 'approved' AND start_date <= $3::date AND end_date >= $2::date`,
      [ids, start, end]
    );

    const leaveRows = [];
    for (const l of leaveRes.rows) {
      const emp = empMap.get(l.employee_id);
      if (!emp) continue;
      const rangeStart = new Date(Math.max(new Date(l.start_date), new Date(start)));
      const rangeEnd = new Date(Math.min(new Date(l.end_date), new Date(end)));
      for (let d = new Date(rangeStart); d <= rangeEnd; d.setDate(d.getDate() + 1)) {
        const key = `${l.employee_id}_${d.toDateString()}`;
        if (covered.has(key)) continue;
        covered.add(key);
        leaveRows.push({
          _id: `leave-${l.employee_id}-${d.toISOString().slice(0, 10)}`,
          date: new Date(d), checkIn: null, checkOut: null, workingHours: 0,
          status: 'leave', lateMinutes: null, shiftEnd: null,
          employee: { _id: emp._id, firstName: emp.firstName, lastName: emp.lastName, department: emp.department, employeeId: emp.employeeId },
        });
      }
    }

    const data = [...attRes.rows, ...leaveRows].sort((a, b) => new Date(b.date) - new Date(a.date));
    res.json({ success: true, data });
  } catch (err) { serverError(res, err); }
});

// Bug #10 + #20 fix: single aggregation query, also accepts startDate/endDate
router.get('/summary', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { month, year, startDate, endDate } = req.query;
    let start, end;

    if (startDate && endDate) {
      start = startDate;
      end = endDate;
    } else {
      const now = new Date();
      const m = month ? parseInt(month) - 1 : now.getMonth();
      const y = parseInt(year) || now.getFullYear();
      start = new Date(y, m, 1).toLocaleDateString('en-CA');
      end = new Date(y, m + 1, 0).toLocaleDateString('en-CA');
    }

    // Single query with GROUP BY instead of N+1 loop
    const result = await pool.query(
      `SELECT
        e.id as "_id",
        e.first_name as "firstName",
        e.last_name as "lastName",
        e.department,
        COUNT(CASE WHEN a.status IN ('present', 'late') THEN 1 END)::int AS present,
        COUNT(CASE WHEN a.status = 'absent' THEN 1 END)::int AS absent,
        COUNT(CASE WHEN a.status = 'late' THEN 1 END)::int AS late,
        ROUND(COALESCE(SUM(a.working_hours), 0)::numeric, 2) AS "totalHours",
        COALESCE(MAX(perm.permission_hours), 0) AS "permissionHours"
       FROM employees e
       LEFT JOIN attendance a ON a.employee_id = e.id AND a.date >= $1::date AND a.date <= $2::date
       LEFT JOIN (
         SELECT employee_id, SUM(hours) AS permission_hours
           FROM leaves
          WHERE leave_type = 'permission' AND status = 'approved'
            AND start_date >= $1::date AND start_date <= $2::date
          GROUP BY employee_id
       ) perm ON perm.employee_id = e.id
       WHERE e.status = 'active'${reportsScope(req.user, 'e', 3).clause}
       GROUP BY e.id, e.first_name, e.last_name, e.department
       ORDER BY e.first_name ASC`,
      [start, end, ...reportsScope(req.user, 'e', 3).params]
    );

    const results = result.rows.map(r => ({
      employee: { _id: r._id, firstName: r.firstName, lastName: r.lastName, department: r.department },
      present: r.present,
      absent: r.absent,
      late: r.late,
      totalHours: parseFloat(r.totalHours),
      permissionHours: parseFloat(r.permissionHours) || 0
    }));

    // Attendance % needs one shared denominator (actual working days that
    // have elapsed so far), not each employee's own present+absent count —
    // otherwise two people with a different number of recorded days can
    // both land on "100%". Reuses the same weekend-rules/holidays-aware
    // working-day calendar Payroll's LOP calculation already relies on.
    const today = new Date().toLocaleDateString('en-CA');
    const elapsedEnd = end < today ? end : today;
    const [totalWorkingDays, elapsedWorkingDays] = await Promise.all([
      countWorkingDays(start, end),
      start <= elapsedEnd ? countWorkingDays(start, elapsedEnd) : Promise.resolve(0),
    ]);

    res.json({ success: true, data: results, workingDays: { total: totalWorkingDays, elapsed: elapsedWorkingDays } });
  } catch (err) { serverError(res, err); }
});

// Single-day snapshot for the Daily Report pie chart: how many employees are
// present (broken down into currently checked-in vs. already checked out),
// absent, or on approved leave for one specific date.
router.get('/daily', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const date = req.query.date || new Date().toLocaleDateString('en-CA');
    const { department } = req.query;

    let empQuery = "WHERE e.status = 'active'";
    let empParams = [];
    let empIdx = 1;
    if (department) { empQuery += ` AND e.department = $${empIdx++}`; empParams.push(department); }
    if (!isFullAccess(req.user.role)) {
      if (isManager(req.user.role)) {
        empQuery += ` AND (e.reporting_manager_id = $${empIdx} OR e.approving_authority_id = $${empIdx})`;
        empParams.push(req.user._id); empIdx++;
      } else {
        empQuery += ` AND e.id = $${empIdx++}`; empParams.push(req.user._id);
      }
    }
    const dateIdx = empIdx;

    const r = await pool.query(
      `SELECT e.id as "_id", e.first_name as "firstName", e.last_name as "lastName", e.department,
              a.status as "attStatus", a.check_in as "checkIn", a.check_out as "checkOut",
              l.id as "leaveId"
         FROM employees e
         LEFT JOIN attendance a ON a.employee_id = e.id AND a.date = $${dateIdx}::date
         LEFT JOIN leaves l ON l.employee_id = e.id AND l.status = 'approved'
                            AND l.start_date <= $${dateIdx}::date AND l.end_date >= $${dateIdx}::date
         ${empQuery}
        ORDER BY e.employee_id`,
      [...empParams, date]
    );

    // A day that hasn't ended yet (today or a future date) can't have real
    // "absents" — nobody with no record on file has failed to show up, they
    // just haven't checked in yet. Only a past date's no-record employees
    // are counted as Absent.
    const isOpenDay = date >= new Date().toLocaleDateString('en-CA');

    const counts = { checkedIn: 0, checkedOut: 0, leave: 0, absent: 0, yetToCheckIn: 0 };
    const data = r.rows.map(row => {
      let status;
      if (row.leaveId) { status = 'leave'; counts.leave++; }
      else if (row.attStatus === 'absent') { status = 'absent'; counts.absent++; }
      else if (row.checkIn && !row.checkOut) { status = 'checked-in'; counts.checkedIn++; }
      else if (row.checkIn && row.checkOut) { status = 'checked-out'; counts.checkedOut++; }
      else if (isOpenDay) { status = 'yet-to-check-in'; counts.yetToCheckIn++; }
      // Past date, no attendance row and no leave on file — same "absent"
      // convention the dashboard headcount widget already uses
      // (dashboard.js: a.id IS NULL).
      else { status = 'absent'; counts.absent++; }
      return { _id: row._id, firstName: row.firstName, lastName: row.lastName, department: row.department, status, checkIn: row.checkIn, checkOut: row.checkOut };
    });

    res.json({ success: true, date, counts, data });
  } catch (err) { serverError(res, err); }
});

// ══════════════════════ Employee Information reports ══════════════════════

// null-safe % growth — avoids Infinity/NaN when the baseline is 0.
const pctGrowth = (curr, prev) => (prev ? parseFloat((((curr - prev) / prev) * 100).toFixed(2)) : null);

router.get('/employee/dashboard', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString('en-CA');
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0).toLocaleDateString('en-CA');
    const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).toLocaleDateString('en-CA');
    const prevMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0).toLocaleDateString('en-CA');
    const sameMonthLastYearStart = new Date(now.getFullYear() - 1, now.getMonth(), 1).toLocaleDateString('en-CA');
    const sameMonthLastYearEnd = new Date(now.getFullYear() - 1, now.getMonth() + 1, 0).toLocaleDateString('en-CA');
    const sameDayLastYear = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()).toLocaleDateString('en-CA');
    // Extra two periods needed for the "Last Year" row of the dashboard's
    // 2-year comparison table: last year's same month needs its own MoM
    // baseline (the month before it, in that same year), and its own YoY
    // baseline (the same month two years ago).
    const prevYearPrevMonthStart = new Date(now.getFullYear() - 1, now.getMonth() - 1, 1).toLocaleDateString('en-CA');
    const prevYearPrevMonthEnd = new Date(now.getFullYear() - 1, now.getMonth(), 0).toLocaleDateString('en-CA');
    const twoYearsAgoSameMonthStart = new Date(now.getFullYear() - 2, now.getMonth(), 1).toLocaleDateString('en-CA');
    const twoYearsAgoSameMonthEnd = new Date(now.getFullYear() - 2, now.getMonth() + 1, 0).toLocaleDateString('en-CA');
    const sameDayTwoYearsAgo = new Date(now.getFullYear() - 2, now.getMonth(), now.getDate()).toLocaleDateString('en-CA');

    const statsParams = [
      monthStart, monthEnd, prevMonthStart, prevMonthEnd, sameMonthLastYearStart, sameMonthLastYearEnd, sameDayLastYear,
      prevYearPrevMonthStart, prevYearPrevMonthEnd, twoYearsAgoSameMonthStart, twoYearsAgoSameMonthEnd, sameDayTwoYearsAgo,
    ];

    const [statsRes, deptRes, designationRes, locationRes, genderRes, additionSeries, attritionSeries, ageRows, experienceRows, experienceExitRes] = await Promise.all([
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE e.status='active')::int AS active,
           COUNT(*) FILTER (WHERE e.status != 'active')::int AS inactive,
           COUNT(*) FILTER (WHERE e.status='active' AND e.joining_date >= $1::date AND e.joining_date <= $2::date)::int AS "newThisMonth",
           COUNT(*) FILTER (WHERE e.exit_date >= $1::date AND e.exit_date <= $2::date)::int AS "exitsThisMonth",
           COUNT(*) FILTER (WHERE e.status='active' AND e.joining_date >= $3::date AND e.joining_date <= $4::date)::int AS "newLastMonth",
           COUNT(*) FILTER (WHERE e.exit_date >= $3::date AND e.exit_date <= $4::date)::int AS "exitsLastMonth",
           COUNT(*) FILTER (WHERE e.status='active' AND e.joining_date >= $5::date AND e.joining_date <= $6::date)::int AS "newSameMonthLastYear",
           COUNT(*) FILTER (WHERE e.exit_date >= $5::date AND e.exit_date <= $6::date)::int AS "exitsSameMonthLastYear",
           COUNT(*) FILTER (WHERE e.joining_date <= $4::date AND (e.exit_date IS NULL OR e.exit_date > $4::date))::int AS "headcountLastMonth",
           COUNT(*) FILTER (WHERE e.joining_date <= $7::date AND (e.exit_date IS NULL OR e.exit_date > $7::date))::int AS "headcountSameMonthLastYear",
           COUNT(*) FILTER (WHERE e.status='active' AND e.joining_date >= $8::date AND e.joining_date <= $9::date)::int AS "newPrevYearPrevMonth",
           COUNT(*) FILTER (WHERE e.exit_date >= $8::date AND e.exit_date <= $9::date)::int AS "exitsPrevYearPrevMonth",
           COUNT(*) FILTER (WHERE e.status='active' AND e.joining_date >= $10::date AND e.joining_date <= $11::date)::int AS "newTwoYearsAgoSameMonth",
           COUNT(*) FILTER (WHERE e.exit_date >= $10::date AND e.exit_date <= $11::date)::int AS "exitsTwoYearsAgoSameMonth",
           COUNT(*) FILTER (WHERE e.joining_date <= $9::date AND (e.exit_date IS NULL OR e.exit_date > $9::date))::int AS "headcountPrevYearPrevMonth",
           COUNT(*) FILTER (WHERE e.joining_date <= $12::date AND (e.exit_date IS NULL OR e.exit_date > $12::date))::int AS "headcountTwoYearsAgoSameMonth"
         FROM employees e WHERE 1=1${reportsScope(req.user, 'e', 13).clause}`,
        [...statsParams, ...reportsScope(req.user, 'e', 13).params]
      ),
      pool.query(
        `SELECT COALESCE(e.department,'Unassigned') AS label, COUNT(*)::int AS count
           FROM employees e WHERE e.status='active'${reportsScope(req.user, 'e', 1).clause}
          GROUP BY e.department ORDER BY count DESC LIMIT 10`,
        reportsScope(req.user, 'e', 1).params
      ),
      pool.query(
        `SELECT COALESCE(e.designation,'Unassigned') AS label, COUNT(*)::int AS count
           FROM employees e WHERE e.status='active'${reportsScope(req.user, 'e', 1).clause}
          GROUP BY e.designation ORDER BY count DESC LIMIT 10`,
        reportsScope(req.user, 'e', 1).params
      ),
      pool.query(
        `SELECT COALESCE(e.work_location,'Unassigned') AS label, COUNT(*)::int AS count
           FROM employees e WHERE e.status='active'${reportsScope(req.user, 'e', 1).clause}
          GROUP BY e.work_location ORDER BY count DESC LIMIT 10`,
        reportsScope(req.user, 'e', 1).params
      ),
      pool.query(
        `SELECT COALESCE(e.gender,'Unspecified') AS label, COUNT(*)::int AS count
           FROM employees e WHERE e.status='active'${reportsScope(req.user, 'e', 1).clause}
          GROUP BY e.gender ORDER BY count DESC`,
        reportsScope(req.user, 'e', 1).params
      ),
      // Last 6 months addition/attrition, with month-over-month growth —
      // feeds the two mini combo charts, which deep-link to the full
      // Addition/Attrition Trend reports.
      monthlySeriesWithGrowth('joining_date', 5, req.user),
      monthlySeriesWithGrowth('exit_date', 5, req.user),
      ageOrTenureBuckets('date_of_birth', req.user),
      experienceTenureBuckets(req.user),
      experienceExitBuckets(req.user),
    ]);

    const s = statsRes.rows[0];
    // Each metric's dashboard card is a 2-row (This Year / Last Year) x
    // 2-col (Month(<current month>) / YoY) table, matching Zoho's structure.
    // "Month" = that year's value for the current month, with growth vs the
    // month before it (within that same year). "YoY" = the same month one
    // year before that row's year, with growth vs the row's own value.
    const metricTable = (thisMonth, lastMonth, sameMonthLastYear, prevYearPrevMonth, twoYearsAgoSameMonth) => ({
      thisYear: {
        year: now.getFullYear(),
        month: { value: thisMonth, growth: pctGrowth(thisMonth, lastMonth) },
        yoy: { value: sameMonthLastYear, growth: pctGrowth(thisMonth, sameMonthLastYear) },
      },
      lastYear: {
        year: now.getFullYear() - 1,
        month: { value: sameMonthLastYear, growth: pctGrowth(sameMonthLastYear, prevYearPrevMonth) },
        yoy: { value: twoYearsAgoSameMonth, growth: pctGrowth(sameMonthLastYear, twoYearsAgoSameMonth) },
      },
    });

    // Addition and attrition cards show a RATE — the month's count as a share
    // of the headcount at that point — not a month-over-month delta, matching
    // the Percentage series on the trend charts. The delta form turned an
    // empty month into "-100%", which read as a catastrophic drop when it
    // only ever meant "nobody joined/left". Headcount keeps the delta, since
    // there "growth rate" genuinely is the change in the count.
    const rate = (count, headcount) =>
      headcount ? parseFloat(((count / headcount) * 100).toFixed(2)) : 0;
    const rateTable = (thisMonth, sameMonthLastYear, twoYearsAgoSameMonth, hcNow, hcLastYear, hcTwoYearsAgo) => ({
      thisYear: {
        year: now.getFullYear(),
        month: { value: thisMonth, growth: rate(thisMonth, hcNow) },
        yoy: { value: sameMonthLastYear, growth: rate(sameMonthLastYear, hcLastYear) },
      },
      lastYear: {
        year: now.getFullYear() - 1,
        month: { value: sameMonthLastYear, growth: rate(sameMonthLastYear, hcLastYear) },
        yoy: { value: twoYearsAgoSameMonth, growth: rate(twoYearsAgoSameMonth, hcTwoYearsAgo) },
      },
    });

    res.json({
      success: true,
      data: {
        ...s,
        totalActive: s.active,
        headcount: metricTable(s.active, s.headcountLastMonth, s.headcountSameMonthLastYear, s.headcountPrevYearPrevMonth, s.headcountTwoYearsAgoSameMonth),
        addition: rateTable(s.newThisMonth, s.newSameMonthLastYear, s.newTwoYearsAgoSameMonth, s.active, s.headcountSameMonthLastYear, s.headcountTwoYearsAgoSameMonth),
        attrition: rateTable(s.exitsThisMonth, s.exitsSameMonthLastYear, s.exitsTwoYearsAgoSameMonth, s.active, s.headcountSameMonthLastYear, s.headcountTwoYearsAgoSameMonth),
        byDepartment: deptRes.rows,
        byDesignation: designationRes.rows,
        byLocation: locationRes.rows,
        byGender: genderRes.rows,
        byAge: ageRows,
        byExperience: experienceRows,
        experienceExit: experienceExitRes,
        last6MonthsAddition: additionSeries,
        last6MonthsAttrition: attritionSeries,
      },
    });
  } catch (err) { serverError(res, err); }
});

// Year-over-year headcount trend: how many employees were active as of the
// end of each year (or "as of today" for the current year), plus % growth
// vs. the prior year. Point-in-time reconstruction — an employee counts for
// year Y if they'd joined by then and hadn't exited yet — not just today's
// active count repeated across years.
// Distinct values for the secondary filter row (used by both Employee
// Information and Leave Tracker pages) — Department, Designation, Company,
// Division, Location, Employment Type, Role. Scoped the same way as
// everything else in this file (a manager only sees values that exist
// among their own reports).
router.get('/employee/filter-options', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const scope = reportsScope(req.user, 'e', 1);
    // A blank value is offered as "Not Specified" rather than dropped. Without
    // it the employees carrying that gap are unreachable from the filter row —
    // they match no option, so no combination of filters can surface them, and
    // the gap stays invisible. The reference lists it the same way.
    const distinctCol = async (col) => {
      const r = await pool.query(
        `SELECT DISTINCT e.${col} AS v FROM employees e WHERE e.${col} IS NOT NULL AND e.${col} != ''${scope.clause} ORDER BY v`,
        scope.params
      );
      const values = r.rows.map(row => row.v);
      const blanks = await pool.query(
        `SELECT 1 FROM employees e WHERE (e.${col} IS NULL OR e.${col} = '')${scope.clause} LIMIT 1`,
        scope.params
      );
      return blanks.rows.length ? [...values, { value: NOT_SPECIFIED, label: 'Not Specified' }] : values;
    };
    const [department, designation, company, division, workLocation, employmentType, role, gender, shiftRes, expRes] = await Promise.all([
      distinctCol('department'), distinctCol('designation'), distinctCol('company'),
      distinctCol('division'), distinctCol('work_location'), distinctCol('employment_type'), distinctCol('role'),
      distinctCol('gender'),
      // Shifts come from their own table, so they're {value: id, label: name}
      // objects rather than bare strings — the filter has to send shift_id.
      pool.query('SELECT id, name FROM shifts ORDER BY name'),
      // Experience is a tenure band rather than a column, so its options are
      // the bands that actually have people in them.
      pool.query(
        `SELECT DISTINCT
            CASE WHEN yrs < 1 THEN '<1' WHEN yrs <= 3 THEN yrs::text
                 WHEN yrs <= 5 THEN '4-5' WHEN yrs <= 7 THEN '6-7'
                 WHEN yrs <= 9 THEN '8-9' ELSE '10+' END AS label,
            CASE WHEN yrs < 1 THEN 0 WHEN yrs <= 3 THEN yrs
                 WHEN yrs <= 5 THEN 4 WHEN yrs <= 7 THEN 6
                 WHEN yrs <= 9 THEN 8 ELSE 10 END AS sort_key
           FROM (SELECT FLOOR(EXTRACT(YEAR FROM AGE(CURRENT_DATE, e.joining_date)))::int AS yrs
                   FROM employees e WHERE e.joining_date IS NOT NULL${scope.clause}) t
          ORDER BY sort_key`,
        scope.params
      ),
    ]);
    const shiftId = shiftRes.rows.map(r => ({ value: r.id, label: r.name }));
    const experience = expRes.rows.map(r => r.label);
    // Business Unit is in Zoho's filter row but has no column in this schema,
    // so it's returned empty rather than omitted — the chip renders, and its
    // list is empty exactly as Zoho shows it when none are configured.
    res.json({
      success: true,
      data: { department, designation, company, division, workLocation, employmentType, role, gender, shiftId, experience, businessUnit: [] },
    });
  } catch (err) { serverError(res, err); }
});

router.get('/employee/headcount-trend', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const yearsBack = Math.min(15, Math.max(1, parseInt(req.query.years, 10) || 10));
    const currentYear = new Date().getFullYear();
    const startYear = currentYear - yearsBack + 1;
    const today = new Date().toLocaleDateString('en-CA');

    const extra = extraEmployeeFilters(req.query, 'e', 2);
    const scope = reportsScope(req.user, 'e', 2 + extra.params.length);

    const counts = [];
    for (let y = startYear; y <= currentYear; y++) {
      const asOf = y === currentYear ? today : `${y}-12-31`;
      // eslint-disable-next-line no-await-in-loop
      const r = await pool.query(
        `SELECT COUNT(*)::int AS count FROM employees e
          WHERE e.joining_date <= $1::date AND (e.exit_date IS NULL OR e.exit_date > $1::date)${extra.clause}${scope.clause}`,
        [asOf, ...extra.params, ...scope.params]
      );
      counts.push({ year: y, count: r.rows[0].count });
    }

    const data = counts.map((row, i) => {
      const prev = i > 0 ? counts[i - 1].count : null;
      const growth = prev ? parseFloat((((row.count - prev) / prev) * 100).toFixed(2)) : null;
      return { ...row, growth };
    });
    res.json({ success: true, data });
  } catch (err) { serverError(res, err); }
});

// Employee-level rows behind the Headcount export. A headcount is a
// point-in-time snapshot, not a date range, so this reuses the exact asOf
// rule /employee/headcount-trend applies per year (year-end, or today for
// the current year) — endDate becomes that asOf date, capped at today so a
// future custom end date still reads as "headcount as of now".
router.get('/employee/headcount-export', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { endDate } = req.query;
    const today = new Date().toLocaleDateString('en-CA');
    const asOf = (!endDate || endDate > today) ? today : endDate;

    const extra = extraEmployeeFilters(req.query, 'e', 2);
    const scope = reportsScope(req.user, 'e', 2 + extra.params.length);
    const r = await pool.query(
      `SELECT e.employee_id AS "employeeCode",
              TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS "employeeName",
              e.department, e.designation, e.joining_date AS "joiningDate",
              CASE WHEN e.status = 'active' THEN 'Active' ELSE 'Inactive' END AS "employmentStatus"
         FROM employees e
        WHERE e.joining_date <= $1::date AND (e.exit_date IS NULL OR e.exit_date > $1::date)${extra.clause}${scope.clause}
        ORDER BY e.employee_id`,
      [asOf, ...extra.params, ...scope.params]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

// Dense month-by-month series (zero-count months included, matching Zoho's
// continuous axis) with month-over-month % growth. Fetches one extra
// leading month purely as the growth baseline for the first displayed bar,
// then drops it from the returned series. dateColumn is always a fixed
// literal from this file, never user input. employmentType (optional) is
// only ever passed by Attrition Trend, matching Zoho — Addition Trend has
// no such filter in Zoho's own UI either.
// `query` (optional) is the raw req.query, so the dimension filter chips
// narrow both the monthly counts and the headcount denominator identically.
async function monthlySeriesWithGrowth(dateColumn, months, user, employmentType, query = {}) {
  const dims = extraEmployeeFilters({ ...query, employmentType: employmentType || query.employmentType }, 'e', 2);
  const params = [months + 1, ...dims.params];
  const extraClause = dims.clause;
  const scope = reportsScope(user, 'e', params.length + 1);
  const r = await pool.query(
    `SELECT to_char(date_trunc('month', e.${dateColumn}), 'YYYY-MM') AS ym, COUNT(*)::int AS count
       FROM employees e
      WHERE e.${dateColumn} >= (date_trunc('month', CURRENT_DATE) - ($1 || ' months')::interval)${extraClause}${scope.clause}
      GROUP BY 1`,
    [...params, ...scope.params]
  );
  const countMap = new Map(r.rows.map(row => [row.ym, row.count]));
  const now = new Date();
  const today = now.toLocaleDateString('en-CA');
  const series = [];
  for (let i = months; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const asOf = i === 0 ? today : new Date(d.getFullYear(), d.getMonth() + 1, 0).toLocaleDateString('en-CA');
    series.push({ year: d.getFullYear(), month: d.toLocaleDateString('en-US', { month: 'short' }), count: countMap.get(ym) || 0, asOf });
  }

  // Percentage = this month's count as a share of the active headcount at
  // that month's end (point-in-time reconstruction, same technique as
  // /employee/headcount-trend) — matches Zoho's "Percentage" series, which
  // is an addition/attrition RATE, not a month-over-month change in the
  // raw count. A month-over-month delta is wildly unstable on small counts
  // (one extra hire on a base of 1 reads as "1000%"), which is why the
  // line used to look like it was jumping around independent of the data.
  const hcDims = extraEmployeeFilters({ ...query, employmentType: employmentType || query.employmentType }, 'e', 2);
  const hcParams = hcDims.params;
  const hcClause = hcDims.clause;
  const hcScope = reportsScope(user, 'e', hcParams.length + 2);

  const withPercentage = [];
  for (const row of series.slice(1)) {
    // eslint-disable-next-line no-await-in-loop
    const hcRes = await pool.query(
      `SELECT COUNT(*)::int AS count FROM employees e
        WHERE e.joining_date <= $1::date AND (e.exit_date IS NULL OR e.exit_date > $1::date)${hcClause}${hcScope.clause}`,
      [row.asOf, ...hcParams, ...hcScope.params]
    );
    const headcount = hcRes.rows[0].count;
    const growth = headcount > 0 ? parseFloat(((row.count / headcount) * 100).toFixed(2)) : null;
    withPercentage.push({ month: row.month, year: row.year, count: row.count, growth });
  }
  return withPercentage;
}

// Shared narrowing filters for the secondary filter row — Department,
// Designation, Company, Division, Location, Employment Type, Role. All
// seven are real, populated columns on `employees`. Business Unit has no
// equivalent column in this schema, so it's deliberately not offered here
// (see catalogData.js / the frontend filter row for the same note) rather
// than wired up to nothing. Returns {clause, params} in the same shape
// reportsScope() uses.
// Each dimension accepts MULTIPLE values (Zoho's filter chips are
// checkbox lists, not single-select), so every clause is `= ANY($n)` over a
// text[]. A query string can deliver one value as a bare string and several
// as an array, so both shapes are normalised to an array here.
function extraEmployeeFilters(query, alias, paramIndex) {
  const FIELDS = [
    ['department', 'department'], ['designation', 'designation'], ['company', 'company'],
    ['division', 'division'], ['workLocation', 'work_location'], ['employmentType', 'employment_type'],
    ['role', 'role'], ['shiftId', 'shift_id'], ['gender', 'gender'],
  ];
  let clause = '';
  const params = [];
  let idx = paramIndex;
  for (const [q, col] of FIELDS) {
    const all = [].concat(query[q] || []).filter(v => v !== '' && v !== undefined && v !== null);
    if (!all.length) continue;
    // "Not Specified" is a sentinel, not a stored value — it has to become an
    // IS NULL test. Ticking it alongside real values means "these, or blank",
    // so the two halves are OR'd inside one bracket rather than AND'd.
    const wantsBlank = all.includes(NOT_SPECIFIED);
    const values = all.filter(v => v !== NOT_SPECIFIED);
    // shift_id is a uuid column — the text[] has to be cast to match it.
    const cast = col === 'shift_id' ? '::uuid[]' : '';

    const parts = [];
    if (values.length) {
      parts.push(`${alias}.${col} = ANY($${idx}${cast})`);
      params.push(values);
      idx++;
    }
    if (wantsBlank) parts.push(`(${alias}.${col} IS NULL OR ${alias}.${col}::text = '')`);
    if (parts.length) clause += ` AND (${parts.join(' OR ')})`;
  }

  // Experience is a numeric comparator, not a band list: Zoho's chip reads
  // "Experience : Greater than 3 Year(s)". Bands are how the chart groups
  // people; the filter works on raw years, so a threshold doesn't have to
  // land on a band boundary. Operator is whitelisted — it reaches SQL.
  const OPS = { is: '=', lt: '<', gt: '>' };
  const expOp = query.experienceOp;
  const expFrom = query.experienceFrom;
  if ((OPS[expOp] || expOp === 'between') && expFrom !== undefined && expFrom !== '') {
    const yrsExpr = `FLOOR(EXTRACT(YEAR FROM AGE(CURRENT_DATE, ${alias}.joining_date)))`;
    if (expOp === 'between') {
      const expTo = query.experienceTo;
      if (expTo !== undefined && expTo !== '') {
        clause += ` AND ${yrsExpr} BETWEEN $${idx} AND $${idx + 1}`;
        params.push(Number(expFrom), Number(expTo));
        idx += 2;
      }
    } else {
      clause += ` AND ${yrsExpr} ${OPS[expOp]} $${idx}`;
      params.push(Number(expFrom));
      idx++;
    }
  }

  return { clause, params };
}

router.get('/employee/addition-trend', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const months = Math.min(24, Math.max(1, parseInt(req.query.months, 10) || 12));
    const data = await monthlySeriesWithGrowth('joining_date', months, req.user, null, req.query);
    res.json({ success: true, data });
  } catch (err) { serverError(res, err); }
});

// Employees who joined within [startDate, endDate] — the employee-level
// list behind the Addition Trend export.
router.get('/employee/addition-trend-export', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    if (!startDate || !endDate) return res.status(400).json({ success: false, message: 'startDate and endDate are required' });
    const params = [startDate, endDate];
    const extra = extraEmployeeFilters(req.query, 'e', params.length + 1);
    params.push(...extra.params);
    const scope = reportsScope(req.user, 'e', params.length + 1);
    const r = await pool.query(
      `SELECT e.employee_id AS "employeeCode",
              TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS "employeeName",
              e.department, e.designation, e.joining_date AS "joiningDate"
         FROM employees e
        WHERE e.joining_date >= $1::date AND e.joining_date <= $2::date${extra.clause}${scope.clause}
        ORDER BY e.joining_date`,
      [...params, ...scope.params]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.get('/employee/attrition-trend', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const months = Math.min(24, Math.max(1, parseInt(req.query.months, 10) || 12));
    const data = await monthlySeriesWithGrowth('exit_date', months, req.user, req.query.employmentType, req.query);
    res.json({ success: true, data });
  } catch (err) { serverError(res, err); }
});

// Employees whose relieving (exit) date falls within [startDate, endDate] —
// the employee-level list behind the Attrition Trend export. employmentType
// is optional, matching the chart's own Employment Type filter.
router.get('/employee/attrition-trend-export', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { startDate, endDate, employmentType } = req.query;
    if (!startDate || !endDate) return res.status(400).json({ success: false, message: 'startDate and endDate are required' });
    const params = [startDate, endDate];
    let clause = '';
    if (employmentType) { params.push(employmentType); clause += ` AND e.employment_type = $${params.length}`; }
    const extra = extraEmployeeFilters(req.query, 'e', params.length + 1);
    params.push(...extra.params);
    clause += extra.clause;
    const scope = reportsScope(req.user, 'e', params.length + 1);
    const r = await pool.query(
      `SELECT e.employee_id AS "employeeCode",
              TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS "employeeName",
              e.department, e.designation, e.joining_date AS "joiningDate", e.exit_date AS "relievingDate"
         FROM employees e
        WHERE e.exit_date >= $1::date AND e.exit_date <= $2::date${clause}${scope.clause}
        ORDER BY e.exit_date`,
      [...params, ...scope.params]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.get('/employee/distribution', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    // Whitelisted before interpolation — never accept the column name straight from req.query.
    const col = req.query.by === 'designation' ? 'e.designation' : req.query.by === 'location' ? 'e.work_location' : 'e.department';
    const extra = extraEmployeeFilters(req.query, 'e', 1);
    const scope = reportsScope(req.user, 'e', 1 + extra.params.length);
    // Employees with the field blank are reported separately as "Employees
    // without <dimension>" (as Zoho does) rather than folded into the chart
    // as an "Unassigned" slice — otherwise they inflate "Total no. of
    // Departments" by one for a category that isn't a real department.
    const r = await pool.query(
      `SELECT ${col} AS label, COUNT(*)::int AS count
         FROM employees e
        WHERE e.status='active' AND ${col} IS NOT NULL AND ${col} != ''${extra.clause}${scope.clause}
        GROUP BY ${col} ORDER BY count DESC`,
      [...extra.params, ...scope.params]
    );
    const totalRes = await pool.query(
      `SELECT COUNT(*)::int AS count FROM employees e
        WHERE e.status='active'${extra.clause}${scope.clause}`,
      [...extra.params, ...scope.params]
    );
    const totalActive = totalRes.rows[0]?.count || 0;
    const assigned = r.rows.reduce((s, row) => s + row.count, 0);
    res.json({ success: true, data: r.rows, totalActive, without: totalActive - assigned });
  } catch (err) { serverError(res, err); }
});

// Employees behind one slice of a Distribution/Diversity chart — clicking a
// slice should answer "who are these three people?", which the chart alone
// can't. Only plain columns are drillable; the age and tenure charts group by
// a computed band, so a value there wouldn't map back to a column.
const DRILL_COLUMNS = {
  department: 'e.department',
  designation: 'e.designation',
  location: 'e.work_location',
  gender: 'e.gender',
};

router.get('/employee/drilldown', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const col = DRILL_COLUMNS[req.query.by];
    if (!col) return res.status(400).json({ success: false, message: 'Unsupported drilldown dimension' });
    const value = req.query.value;
    if (!value) return res.status(400).json({ success: false, message: 'value is required' });

    const extra = extraEmployeeFilters(req.query, 'e', 2);
    const scope = reportsScope(req.user, 'e', 2 + extra.params.length);
    const r = await pool.query(
      `SELECT e.id AS "_id", e.first_name AS "firstName", e.last_name AS "lastName",
              e.employee_id AS "employeeCode", e.email, e.department, e.designation,
              e.employment_type AS "employmentType", e.work_location AS "workLocation"
         FROM employees e
        WHERE e.status='active' AND ${col} = $1${extra.clause}${scope.clause}
        ORDER BY e.employee_id`,
      [value, ...extra.params, ...scope.params]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

// 5-year-wide buckets for age (date_of_birth) or current tenure
// (joining_date) among active employees. Shared by /employee/diversity's
// age/experience types and the Dashboard's mini widgets, so both always
// agree on the same bucketing. `extra` (optional) is the same
// {clause, params} shape extraEmployeeFilters() returns.
async function ageOrTenureBuckets(dateColumn, user, extra = { clause: '', params: [] }) {
  const scope = reportsScope(user, 'e', 1 + extra.params.length);
  const r = await pool.query(
    `SELECT (FLOOR(EXTRACT(YEAR FROM AGE(CURRENT_DATE, e.${dateColumn})) / 5) * 5)::int AS bucket_start, COUNT(*)::int AS count
       FROM employees e
      WHERE e.status='active' AND e.${dateColumn} IS NOT NULL${extra.clause}${scope.clause}
      GROUP BY bucket_start ORDER BY bucket_start`,
    [...extra.params, ...scope.params]
  );
  return r.rows.map(row => ({ label: `${row.bucket_start}-${row.bucket_start + 4}`, count: row.count }));
}

// Per-year tenure buckets (<1, 1, 2, 3, ... 10+) for active employees —
// gives meaningful diversity breakdown for experience even in young
// companies where everyone has < 5 years tenure. Used by Diversity
// (type=experience) and the Dashboard's Experience mini-donut.
async function experienceTenureBuckets(user, extra = { clause: '', params: [] }) {
  const scope = reportsScope(user, 'e', 1 + extra.params.length);
  const r = await pool.query(
    `SELECT
       -- Single years up to 3, then two-year bands, matching Zoho's tenure
       -- banding (its chart reads "<1, 1, 2, 3, 4-5"). Banding the tail keeps
       -- a handful of long tenures from producing dozens of empty buckets.
       CASE
         WHEN yrs < 1 THEN '<1'
         WHEN yrs <= 3 THEN yrs::text
         WHEN yrs <= 5 THEN '4-5'
         WHEN yrs <= 7 THEN '6-7'
         WHEN yrs <= 9 THEN '8-9'
         ELSE '10+'
       END AS label,
       -- Sort by the band's first year, not the raw year: otherwise 4 and 5
       -- keep distinct sort keys and GROUP BY emits "4-5" twice.
       CASE
         WHEN yrs < 1 THEN 0
         WHEN yrs <= 3 THEN yrs
         WHEN yrs <= 5 THEN 4
         WHEN yrs <= 7 THEN 6
         WHEN yrs <= 9 THEN 8
         ELSE 10
       END AS sort_key,
       COUNT(*)::int AS count
      FROM (
        SELECT FLOOR(EXTRACT(YEAR FROM AGE(CURRENT_DATE, e.joining_date)))::int AS yrs
          FROM employees e
         WHERE e.status='active' AND e.joining_date IS NOT NULL${extra.clause}${scope.clause}
      ) ranked
     GROUP BY label, sort_key
     ORDER BY sort_key`,
    [...extra.params, ...scope.params]
  );
  return r.rows.map(({ label, count }) => ({ label, count }));
}

// Diversity covers three switchable views, matching Zoho's "Type" selector:
// gender (default), age (date_of_birth), and experience (current tenure).
router.get('/employee/diversity', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const type = ['age', 'experience'].includes(req.query.type) ? req.query.type : 'gender';
    const extra = extraEmployeeFilters(req.query, 'e', 1);
    if (type === 'age' || type === 'experience') {
      const scope = reportsScope(req.user, 'e', 1 + extra.params.length);
      const totalRes = await pool.query(
        `SELECT COUNT(*)::int AS count FROM employees e WHERE e.status='active'${extra.clause}${scope.clause}`,
        [...extra.params, ...scope.params]
      );
      const totalActive = totalRes.rows[0]?.count || 0;
      const data = type === 'age'
        ? await ageOrTenureBuckets('date_of_birth', req.user, extra)
        : await experienceTenureBuckets(req.user, extra);
      return res.json({ success: true, type, data, totalActive });
    }
    const scope = reportsScope(req.user, 'e', 1 + extra.params.length);
    const r = await pool.query(
      `SELECT COALESCE(e.gender,'Unspecified') AS label, COUNT(*)::int AS count
         FROM employees e WHERE e.status='active'${extra.clause}${scope.clause}
        GROUP BY e.gender ORDER BY count DESC`,
      [...extra.params, ...scope.params]
    );
    res.json({ success: true, type, data: r.rows });
  } catch (err) { serverError(res, err); }
});

// Per-year buckets (<1, 1, 2, 3, ...) rather than wide bands, matching
// Zoho's granularity — banded at 10+ so a handful of very long tenures
// don't produce a chart with dozens of near-empty buckets.
// Shared by the Dashboard widget (no filters, all-time) and the full
// Experience Wise Exit report page (optional exit-date range + employment
// type). startDate/endDate/employmentType are all optional.
async function experienceExitBuckets(user, { startDate, endDate, employmentType, query = {} } = {}) {
  const params = [];
  let extraClause = '';
  if (startDate) { params.push(startDate); extraClause += ` AND e.exit_date >= $${params.length}::date`; }
  if (endDate) { params.push(endDate); extraClause += ` AND e.exit_date <= $${params.length}::date`; }
  if (employmentType) { params.push(employmentType); extraClause += ` AND e.employment_type = $${params.length}`; }
  // Dimension chips. employmentType is handled above as its own dedicated
  // filter, so it's stripped here to avoid applying the same clause twice.
  const { employmentType: _omit, experience: _omitExp, ...dimQuery } = query;
  const dims = extraEmployeeFilters(dimQuery, 'e', params.length + 1);
  params.push(...dims.params);
  extraClause += dims.clause;
  const scope = reportsScope(user, 'e', params.length + 1);
  const r = await pool.query(
    `SELECT
       -- Single years up to 3, then two-year bands, matching Zoho's tenure
       -- banding (its chart reads "<1, 1, 2, 3, 4-5"). Banding the tail keeps
       -- a handful of long tenures from producing dozens of empty buckets.
       CASE
         WHEN yrs < 1 THEN '<1'
         WHEN yrs <= 3 THEN yrs::text
         WHEN yrs <= 5 THEN '4-5'
         WHEN yrs <= 7 THEN '6-7'
         WHEN yrs <= 9 THEN '8-9'
         ELSE '10+'
       END AS label,
       -- Sort by the band's first year, not the raw year: otherwise 4 and 5
       -- keep distinct sort keys and GROUP BY emits "4-5" twice.
       CASE
         WHEN yrs < 1 THEN 0
         WHEN yrs <= 3 THEN yrs
         WHEN yrs <= 5 THEN 4
         WHEN yrs <= 7 THEN 6
         WHEN yrs <= 9 THEN 8
         ELSE 10
       END AS sort_key,
       COUNT(*)::int AS count
      FROM (
        SELECT FLOOR(EXTRACT(YEAR FROM AGE(e.exit_date, e.joining_date)))::int AS yrs
          FROM employees e
         WHERE e.exit_date IS NOT NULL AND e.joining_date IS NOT NULL${extraClause}${scope.clause}
      ) ranked
     GROUP BY label, sort_key
     ORDER BY sort_key`,
    [...params, ...scope.params]
  );
  return r.rows.map(({ label, count }) => ({ label, count }));
}

router.get('/employee/experience-exit', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { startDate, endDate, employmentType } = req.query;
    const data = await experienceExitBuckets(req.user, { startDate, endDate, employmentType, query: req.query });
    res.json({ success: true, data });
  } catch (err) { serverError(res, err); }
});

// Employees relieved within the currently selected date range — the
// employee-level list behind the Experience Wise Exit export. Mirrors
// experienceExitBuckets()'s own WHERE-building exactly, so the export always
// lines up with whichever band the chart grouped each of these people into.
router.get('/employee/experience-exit-export', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { startDate, endDate, employmentType } = req.query;
    const params = [];
    let clause = '';
    if (startDate) { params.push(startDate); clause += ` AND e.exit_date >= $${params.length}::date`; }
    if (endDate) { params.push(endDate); clause += ` AND e.exit_date <= $${params.length}::date`; }
    if (employmentType) { params.push(employmentType); clause += ` AND e.employment_type = $${params.length}`; }
    const { employmentType: _omit, experience: _omitExp, ...dimQuery } = req.query;
    const dims = extraEmployeeFilters(dimQuery, 'e', params.length + 1);
    params.push(...dims.params);
    clause += dims.clause;
    const scope = reportsScope(req.user, 'e', params.length + 1);
    const r = await pool.query(
      `SELECT e.employee_id AS "employeeCode",
              TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS "employeeName",
              e.department, e.designation, e.joining_date AS "joiningDate", e.exit_date AS "relievingDate",
              FLOOR(EXTRACT(YEAR FROM AGE(e.exit_date, e.joining_date)))::int AS "experienceYears"
         FROM employees e
        WHERE e.exit_date IS NOT NULL AND e.joining_date IS NOT NULL${clause}${scope.clause}
        ORDER BY e.exit_date`,
      [...params, ...scope.params]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

// ══════════════════════════ Leave Tracker reports ══════════════════════════

// Pie-by-leave-type for the day, plus the underlying employee list for the
// "list" view toggle — Zoho's Daily Leave Status is a type breakdown, not
// a flat name list.
const LEAVE_CATEGORY = { casual: 'Paid', comp_off: 'Paid', permission: 'Paid', unpaid: 'Unpaid' };

// Approved AND pending requests both count here — Zoho's Daily Leave Status
// tracks who's requested/booked leave for the day, not just confirmed
// leave, and shows an Approval Status column so the distinction is visible
// rather than hidden.
router.get('/leave/daily-status', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const date = req.query.date || new Date().toLocaleDateString('en-CA');
    const leaveTypeFilter = ['casual', 'comp_off', 'unpaid', 'permission'].includes(req.query.leaveType) ? req.query.leaveType : null;

    // Running-index composition: each clause builder is handed the next
    // free $N and reports back how many params it consumed, so the next
    // builder always starts in the right place — avoids hand-computed
    // index arithmetic (a real off-by-one risk once 3+ filters combine).
    let idx = 2; // $1 is always `date`
    const extra = extraEmployeeFilters(req.query, 'e', idx); idx += extra.params.length;
    const directReports = directReportsClause(req, 'e', idx); idx += directReports.params.length;
    let leaveTypeClause = '', leaveTypeParams = [];
    if (leaveTypeFilter) { leaveTypeParams = [leaveTypeFilter]; leaveTypeClause = ` AND l.leave_type = $${idx}`; idx += 1; }
    const scope = reportsScope(req.user, 'e', idx);

    const baseParams = [date, ...extra.params, ...directReports.params, ...leaveTypeParams, ...scope.params];
    // Employee Profiles are not tracked for leave either.
    const whereTail = `${employeeStatusClause(req)}${extra.clause}${directReports.clause}${leaveTypeClause}${scope.clause}${trackedOnly('e')}`;

    const [typeRes, listRes] = await Promise.all([
      pool.query(
        `SELECT l.leave_type AS "leaveType", COUNT(*)::int AS count
           FROM leaves l JOIN employees e ON l.employee_id = e.id
          WHERE l.status IN ('approved','pending') AND l.start_date <= $1::date AND l.end_date >= $1::date${whereTail}
          GROUP BY l.leave_type`,
        baseParams
      ),
      pool.query(
        `SELECT l.id AS "_id", e.first_name AS "firstName", e.last_name AS "lastName", e.department, e.employee_id AS "employeeCode",
                l.leave_type AS "leaveType", l.is_half_day AS "isHalfDay", l.reason, l.status AS "approvalStatus"
           FROM leaves l JOIN employees e ON l.employee_id = e.id
          WHERE l.status IN ('approved','pending') AND l.start_date <= $1::date AND l.end_date >= $1::date${whereTail}
          ORDER BY e.employee_id`,
        baseParams
      ),
    ]);
    const employees = listRes.rows.map(row => ({ ...row, category: LEAVE_CATEGORY[row.leaveType] || null }));
    res.json({ success: true, date, byType: typeRes.rows, employees });
  } catch (err) { serverError(res, err); }
});

// Day-by-day leave calendar grid across a date range — same walk pattern as
// Attendance's Muster Roll, but cells carry a leave-type code (CL/CO/LWP/PM)
// instead of a present/absent code. Includes exited employees (annotated
// with their exit date) since Zoho's own report does too.
router.get('/leave/resource-availability', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const start = req.query.startDate || new Date(new Date().setDate(1)).toLocaleDateString('en-CA');
    const end = req.query.endDate || new Date().toLocaleDateString('en-CA');
    const startD = new Date(start), endD = new Date(end);
    const { holMap, rules } = await loadHolidaysAndRulesRange(startD, endD);

    let empIdx = 1;
    const extra = extraEmployeeFilters(req.query, 'e', empIdx); empIdx += extra.params.length;
    const directReports = directReportsClause(req, 'e', empIdx); empIdx += directReports.params.length;
    const scope = reportsScope(req.user, 'e', empIdx); empIdx += scope.params.length;
    const access = resourceAccessClause(req.user, (await leaveReportsConfig()).resourceAccess, 'e', empIdx);
    const empParams = [...extra.params, ...directReports.params, ...scope.params, ...access.params];
    // Employee Profiles are not tracked, so they are never "available".
    const empWhereTail = `${employeeStatusClause(req)}${extra.clause}${directReports.clause}${scope.clause}${access.clause}${trackedOnly('e')}`;

    const leaveTypeFilter = ['casual', 'comp_off', 'unpaid', 'permission'].includes(req.query.leaveType) ? req.query.leaveType : null;
    const leaveParams = [start, end];
    let leaveTypeClause = '';
    if (leaveTypeFilter) { leaveParams.push(leaveTypeFilter); leaveTypeClause = ` AND leave_type = $3`; }

    const [empRes, leaveRes, absentRes] = await Promise.all([
      pool.query(
        `SELECT id AS "_id", first_name AS "firstName", last_name AS "lastName", department, employee_id AS "employeeCode", exit_date AS "exitDate"
           FROM employees e WHERE 1=1${empWhereTail} ORDER BY first_name`,
        empParams
      ),
      pool.query(
        `SELECT employee_id, leave_type, start_date, end_date, is_half_day
           FROM leaves WHERE status='approved' AND start_date <= $2::date AND end_date >= $1::date${leaveTypeClause}`,
        leaveParams
      ),
      // Plain attendance-marked absences (no approved leave covering the day)
      // get their own 'A' code — Zoho's calendar marks these too, not just
      // approved-leave days.
      pool.query(
        `SELECT employee_id, date FROM attendance WHERE status='absent' AND date >= $1::date AND date <= $2::date`,
        [start, end]
      ),
    ]);

    const LEAVE_CODE = { casual: 'CL', comp_off: 'CO', unpaid: 'LWP', permission: 'PM' };
    const leavesByEmp = new Map();
    leaveRes.rows.forEach(l => {
      if (!leavesByEmp.has(l.employee_id)) leavesByEmp.set(l.employee_id, []);
      leavesByEmp.get(l.employee_id).push({ code: LEAVE_CODE[l.leave_type] || l.leave_type, start: new Date(l.start_date), end: new Date(l.end_date), isHalfDay: l.is_half_day });
    });
    const absentByEmp = new Set(absentRes.rows.map(r => `${r.employee_id}|${new Date(r.date).toLocaleDateString('en-CA')}`));

    const days = [];
    for (const d = new Date(startD); d <= endD; d.setDate(d.getDate() + 1)) days.push(new Date(d));

    const data = empRes.rows.map(emp => {
      const cells = days.map(day => {
        const key = `${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`;
        const holType = holidayTypeFor(holMap, key, emp);
        if (holidayClosesOffice(holType)) return 'H';
        if (holType !== 'working_day' && rules.some(rule => ruleMatchesDate(rule, day))) return 'WO';
        const leave = (leavesByEmp.get(emp._id) || []).find(l => day >= l.start && day <= l.end);
        if (leave) return `${leave.code}${leave.isHalfDay ? '½' : ''}`;
        if (absentByEmp.has(`${emp._id}|${day.toLocaleDateString('en-CA')}`)) return 'A';
        return '';
      });
      return { ...emp, days: cells };
    });

    res.json({ success: true, data, dayLabels: days.map(d => d.toLocaleDateString('en-CA')), startDate: start, endDate: end });
  } catch (err) { serverError(res, err); }
});

// Per-employee balance (pick one employee, see their figures) — matches
// Zoho's picker-driven Employee Leave Balance rather than an all-employees
// table. Every leave type reports both a days figure and an hours figure
// (blank/0 for whichever unit doesn't apply to that type) instead of a
// Day/Hour toggle that hides one or the other.
// Deliberately limited to casual/comp-off/unpaid/permission — those are the
// only leave types with a real, wired-up balance concept anywhere in this
// app's leave flow (see /leaves/balance). employees.sick_leave/earned_leave
// exist as columns but no application flow ever reads/writes them for a
// real balance, so showing them would just be fake numbers.
// How much accrues, when, and for which types is read from the Leave Policy
// table (leave_types.accrual_mode / accrual_amount) via utils/leavePolicy —
// see that file for the modes. Seeded so the behaviour is unchanged: casual
// is annual, permission accrues 4 hours a month, comp-off is earned, unpaid
// has no entitlement. Shared by all three balance endpoints below, so the
// summary, the monthly drilldown and the ledger cannot disagree about what
// was granted.
router.get('/leave/balance-user', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { employeeId } = req.query;
    if (!employeeId) return res.status(400).json({ success: false, message: 'employeeId is required' });
    const year = parseInt(req.query.year, 10) || new Date().getFullYear();

    const empRes = await pool.query(
      // joiningDate prefers date_of_joining over joining_date — see the
      // booked-balance report above for why: joining_date defaults to
      // row-creation time for most existing employees and reads as
      // "joined today" for them, which would make both the accrual
      // calculation below and the eligibility check wrongly reject every
      // historical year for anyone whose join predates that column.
      `SELECT id AS "_id", first_name AS "firstName", last_name AS "lastName", employee_id AS "employeeCode", department, exit_date::text AS "exitDate", COALESCE(date_of_joining, joining_date)::text AS "joiningDate", COALESCE(casual_leave,0) AS "casualAllocated"
         FROM employees WHERE id = $1`, [employeeId]
    );
    const emp = empRes.rows[0];
    if (!emp) return res.status(404).json({ success: false, message: 'Employee not found' });
    if (!eligibleForYear(emp, year)) {
      return res.status(400).json({ success: false, message: `${emp.firstName} ${emp.lastName} was not employed during ${year}.` });
    }

    const [leaveRes, compRes, absentRes] = await Promise.all([
      pool.query(
        `SELECT leave_type AS "leaveType", COALESCE(SUM(total_days),0) AS days, COALESCE(SUM(hours),0) AS hours
           FROM leaves WHERE employee_id = $1 AND status = 'approved' AND EXTRACT(YEAR FROM start_date) = $2
           GROUP BY leave_type`,
        [employeeId, year]
      ),
      pool.query(
        `SELECT COALESCE(SUM(days_earned),0) AS earned, COALESCE(SUM(days_used),0) AS used
           FROM comp_offs WHERE employee_id = $1 AND status = 'approved' AND EXTRACT(YEAR FROM worked_date) = $2`,
        [employeeId, year]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS count FROM attendance WHERE employee_id = $1 AND status = 'absent' AND EXTRACT(YEAR FROM date) = $2`,
        [employeeId, year]
      ),
    ]);

    const policies = await getLeavePolicies();
    const joiningRule = await getJoiningRule();
    const byType = new Map(leaveRes.rows.map(r => [r.leaveType, r]));
    const casualBooked = parseFloat(byType.get('casual')?.days) || 0;
    const casualAllocated = parseFloat(emp.casualAllocated) || 0;
    const unpaidBooked = parseFloat(byType.get('unpaid')?.days) || 0;
    const permissionHours = parseFloat(byType.get('permission')?.hours) || 0;
    const compEarned = parseFloat(compRes.rows[0].earned) || 0;
    const compUsed = parseFloat(compRes.rows[0].used) || 0;
    const absentCount = absentRes.rows[0].count;

    // The whole year's accruals, as the reference grants them — see
    // utils/leavePolicy.js. Bounding this at the current month read 32 hours of
    // permission in August where Zoho reads 48, for the same employee and the
    // same policy.
    const granted = (code, opts = {}) =>
      grantedToDate(policies.get(code), { year, joiningDate: emp.joiningDate, joiningRule, ...opts });

    /* Casual takes its amount from the policy now, not from
     * employees.casual_leave. That column was a running balance approval
     * subtracted from, so feeding it back in as an allocation reported
     * somebody's remaining days as though they were their entitlement, and the
     * report shrank every time they took a day. */
    const casualGranted = granted('casual');
    const compGranted = granted('comp_off', { earnedAmount: compEarned });
    const unpaidGranted = granted('unpaid');
    const absentGranted = granted('absent');
    // A null granted means the type has no entitlement to draw down, so its
    // Current Balance is 0 rather than a negative running total.
    const balanceOf = (g, booked) => (g === null ? 0 : round2(Math.max(0, g - booked)));

    // Split by unit like Zoho's Day/Hour toggle — Day mode never shows
    // Permission (it's hour-only) and Hour mode shows nothing else, rather
    // than merging both units into one row per type.
    const dayData = [
      // Absent is a count of attendance-marked absences with no grant behind
      // it. Leave Without Pay is the same shape: unlimited by definition,
      // nothing to draw down.
      { leaveType: 'absent', label: 'Absent', granted: absentGranted, booked: absentCount, balance: balanceOf(absentGranted, absentCount) },
      { leaveType: 'casual', label: 'Casual Leave', granted: casualGranted, booked: casualBooked, balance: balanceOf(casualGranted, casualBooked) },
      { leaveType: 'comp_off', label: 'Compensatory Off', granted: compGranted, booked: compUsed, balance: balanceOf(compGranted, compUsed) },
      { leaveType: 'unpaid', label: 'Leave Without Pay', granted: unpaidGranted, booked: unpaidBooked, balance: balanceOf(unpaidGranted, unpaidBooked) },
    ];
    // Permission does have a balance: what accrues and isn't taken stays.
    // It is not clamped at 0 — permission can be booked past the accrual and
    // the report should show that rather than hide it.
    const permissionGranted = granted('permission') || 0;
    const hourData = [
      {
        leaveType: 'permission', label: 'Permission',
        granted: permissionGranted,
        booked: permissionHours,
        balance: round2(permissionGranted - permissionHours),
      },
    ];
    res.json({ success: true, employee: emp, year, dayData, hourData });
  } catch (err) { serverError(res, err); }
});

// Month-by-month drilldown for one employee + one leave type — the modal
// Zoho opens when you click a leave type row. Granted follows the type's
// configured accrual mode: an annual policy puts the whole allocation in the
// entitlement month and 0 after (this system has no schedule to spread it
// over, so spreading it would be fabricated data), a monthly policy repeats
// its amount, an earned policy (Comp-Off) sums what its own worked_date
// events credited that month, and a type with no accrual keeps
// granted/balance null every month, same as the summary table.
//
// "absent" is not a leave type — it's days marked absent on the attendance
// register, with no grant or balance behind it. It's drillable all the same,
// because the row is on the report and a row you can't open reads as broken;
// its Booked column is the count of absences and Granted/Balance stay null.
router.get('/leave/balance-user-detail', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { employeeId, leaveType } = req.query;
    if (!employeeId || !['casual', 'comp_off', 'unpaid', 'permission', 'absent'].includes(leaveType)) {
      return res.status(400).json({ success: false, message: 'employeeId and a valid leaveType are required' });
    }
    const now = new Date();
    const year = parseInt(req.query.year, 10) || now.getFullYear();
    // Twelve, not the month we are in: the accruals are granted for the whole
    // year, so the month-by-month breakdown has to show all of them or its
    // rows will not add up to the balance on the chart above it.
    const monthsCount = 12;

    const empRes = await pool.query('SELECT COALESCE(date_of_joining, joining_date)::text AS "joiningDate", exit_date::text AS "exitDate", COALESCE(casual_leave,0) AS "casualAllocated" FROM employees WHERE id = $1', [employeeId]);
    if (!empRes.rows[0]) return res.status(404).json({ success: false, message: 'Employee not found' });
    if (!eligibleForYear(empRes.rows[0], year)) {
      return res.status(400).json({ success: false, message: `Employee was not employed during ${year}.` });
    }
    const { joiningDate } = empRes.rows[0];
    const casualAllocated = parseFloat(empRes.rows[0].casualAllocated) || 0;
    const startIso = entitlementStart(year, joiningDate);
    // Nothing accrues before someone joins, so the ledger opens in their
    // joining month rather than listing months they weren't employed for.
    const firstMonth = Number(startIso.slice(5, 7));

    const policy = (await getLeavePolicies()).get(leaveType);
    const grantedByMonth = new Map();
    accrualEvents(policy, {
      year, upToMonth: monthsCount, joiningDate,
      annualAmount: leaveType === 'casual' ? casualAllocated : null,
    }).forEach(a => grantedByMonth.set(a.month, (grantedByMonth.get(a.month) || 0) + a.amount));

    const bookedRes = leaveType === 'absent'
      ? await pool.query(
          `SELECT EXTRACT(MONTH FROM date)::int AS month, COUNT(*)::float AS days, 0 AS hours
             FROM attendance WHERE employee_id = $1 AND status = 'absent' AND EXTRACT(YEAR FROM date) = $2
             GROUP BY month`,
          [employeeId, year]
        )
      : await pool.query(
          `SELECT EXTRACT(MONTH FROM start_date)::int AS month, COALESCE(SUM(total_days),0) AS days, COALESCE(SUM(hours),0) AS hours
             FROM leaves WHERE employee_id = $1 AND leave_type = $2 AND status = 'approved' AND EXTRACT(YEAR FROM start_date) = $3
             GROUP BY month`,
          [employeeId, leaveType, year]
        );
    const bookedByMonth = new Map(bookedRes.rows.map(r => [r.month, r]));

    // An earned policy has no schedule — what it granted in a month is
    // whatever its own events credited there.
    let compOffGrantedByMonth = new Map();
    if (policy.accrualMode === 'earned' && leaveType === 'comp_off') {
      const g = await pool.query(
        `SELECT EXTRACT(MONTH FROM worked_date)::int AS month, COALESCE(SUM(days_earned),0) AS earned
           FROM comp_offs WHERE employee_id = $1 AND status = 'approved' AND EXTRACT(YEAR FROM worked_date) = $2
           GROUP BY month`,
        [employeeId, year]
      );
      compOffGrantedByMonth = new Map(g.rows.map(r => [r.month, parseFloat(r.earned) || 0]));
    }

    const data = [];
    let cumGranted = 0, cumBooked = 0;
    for (let m = firstMonth; m <= monthsCount; m++) {
      const bookedRow = bookedByMonth.get(m);
      const bookedDays = bookedRow ? parseFloat(bookedRow.days) || 0 : 0;
      const bookedHours = bookedRow ? parseFloat(bookedRow.hours) || 0 : 0;

      let granted = null;
      if (policy.accrualMode === 'earned') granted = compOffGrantedByMonth.get(m) || 0;
      else if (policy.accrualMode !== 'none') granted = grantedByMonth.get(m) || 0;

      let balance = null;
      if (granted !== null) {
        cumGranted += granted;
        cumBooked += leaveType === 'permission' ? bookedHours : bookedDays;
        balance = Math.round(Math.max(0, cumGranted - cumBooked) * 100) / 100;
      }

      data.push({
        month: m,
        monthLabel: new Date(year, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
        granted, bookedDays, bookedHours, balance, lapsed: 0,
      });
    }

    res.json({ success: true, data, leaveType, year, unit: leaveType === 'permission' ? 'hours' : 'days' });
  } catch (err) { serverError(res, err); }
});

// Transaction-level ledger behind the monthly summary above — the reference's
// "History" view. Each row moves the running balance: an opening marker, the
// accruals, and every booking.
//
// This is derived rather than stored: there is no accrual-history table. It
// replays the type's current accrual policy over the year. That is exact
// rather than a reconstruction only because leave_types holds one policy with
// no history — editing a policy rewrites the past ledger as well as the
// future. If per-year or dated policies are ever introduced, this derivation
// stops being faithful and needs a real ledger table.
//
// "absent" is included so every row on the report opens. It has no accrual,
// so Added is empty throughout and the running figure counts absences rather
// than draining an entitlement — the same number the report's Current Balance
// column shows for that row.
router.get('/leave/balance-user-history', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { employeeId, leaveType } = req.query;
    if (!employeeId || !['casual', 'comp_off', 'unpaid', 'permission', 'absent'].includes(leaveType)) {
      return res.status(400).json({ success: false, message: 'employeeId and a valid leaveType are required' });
    }
    const now = new Date();
    const year = parseInt(req.query.year, 10) || now.getFullYear();
    const upToMonth = 12;
    const isHours = leaveType === 'permission';

    const [empRes, takenRes, compRes] = await Promise.all([
      pool.query('SELECT COALESCE(date_of_joining, joining_date)::text AS "joiningDate", exit_date::text AS "exitDate", COALESCE(casual_leave,0) AS "casualAllocated" FROM employees WHERE id = $1', [employeeId]),
      leaveType === 'absent'
        ? pool.query(
            `SELECT date::text AS date, 1 AS days, 0 AS hours
               FROM attendance WHERE employee_id = $1 AND status = 'absent' AND EXTRACT(YEAR FROM date) = $2
              ORDER BY date`,
            [employeeId, year]
          )
        : pool.query(
            `SELECT start_date::text AS date, COALESCE(total_days,0) AS days, COALESCE(hours,0) AS hours
               FROM leaves
              WHERE employee_id = $1 AND leave_type = $2 AND status = 'approved'
                AND EXTRACT(YEAR FROM start_date) = $3
              ORDER BY start_date`,
            [employeeId, leaveType, year]
          ),
      leaveType === 'comp_off'
        ? pool.query(
            `SELECT worked_date::text AS date, COALESCE(days_earned,0) AS earned
               FROM comp_offs WHERE employee_id = $1 AND status='approved' AND EXTRACT(YEAR FROM worked_date) = $2
              ORDER BY worked_date`,
            [employeeId, year]
          )
        : Promise.resolve({ rows: [] }),
    ]);
    if (!empRes.rows[0]) return res.status(404).json({ success: false, message: 'Employee not found' });
    if (!eligibleForYear(empRes.rows[0], year)) {
      return res.status(400).json({ success: false, message: `Employee was not employed during ${year}.` });
    }

    const policy = (await getLeavePolicies()).get(leaveType);
    const events = [];
    if (policy.accrualMode === 'earned') {
      compRes.rows.forEach(r => events.push({ date: r.date, type: 'Accrual', added: parseFloat(r.earned) || 0 }));
    } else {
      // Scheduled accruals, dated where the entitlement actually arrived — a
      // mid-year joiner's annual allocation lands on their joining date, not
      // the preceding January.
      accrualEvents(policy, {
        year, upToMonth, joiningDate: empRes.rows[0].joiningDate,
        joiningRule: await getJoiningRule(),
      }).forEach(a => events.push({ date: a.date, type: 'Accrual', added: a.amount }));
    }
    takenRes.rows.forEach(r => events.push({
      date: r.date, type: leaveType === 'absent' ? 'Absent' : 'Leave Taken',
      booked: isHours ? (parseFloat(r.hours) || 0) : (parseFloat(r.days) || 0),
    }));

    // Accruals settle before bookings on the same date, so a same-day grant is
    // available to spend rather than pushing the balance negative.
    events.sort((a, b) => (a.date === b.date
      ? (a.type === 'Accrual' ? -1 : 1)
      : a.date.localeCompare(b.date)));

    // Absent has no entitlement behind it, so it carries no balance at all —
    // neither draining one (which would run negative) nor counting up, which
    // would contradict the 0 the report shows for that row.
    const hasBalance = leaveType !== 'absent';
    let balance = 0;
    const data = [{ date: `${year}-01-01`, type: 'Report Initiated', added: null, booked: null, balance: hasBalance ? 0 : null }];
    events.forEach(e => {
      balance += (e.added || 0) - (e.booked || 0);
      data.push({
        date: e.date, type: e.type,
        added: e.added ?? null, booked: e.booked ?? null,
        balance: hasBalance ? parseFloat(balance.toFixed(4)) : null,
      });
    });

    res.json({ success: true, data, leaveType, year, unit: isHours ? 'hours' : 'days' });
  } catch (err) { serverError(res, err); }
});

router.get('/leave/booked-balance', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const start = req.query.startDate || new Date(new Date().setDate(1)).toLocaleDateString('en-CA');
    const end = req.query.endDate || new Date().toLocaleDateString('en-CA');
    const unit = req.query.unit === 'hour' ? 'hour' : 'day';
    const filters = standardEmployeeFilters(req, 'e', 3, { trackedOnly: true });

    if (unit === 'hour') {
      // Hour mode shows only Permission — the only hour-based leave type —
      // same convention as Zoho's Hour toggle, which drops the day-based
      // Casual/Unpaid/Comp-Off columns entirely rather than mixing units.
      // Permission's real rule is 4h per CALENDAR MONTH with no carry-over
      // (see leaves.js), so the allocation for an arbitrary range is
      // 4h x (number of distinct calendar months the range touches) —
      // "touches" kept exactly as before (any day of the month inside the
      // range counts the whole month, not clipped to the day the range
      // starts/ends on). What this used to leave out is the OTHER side of
      // "touches": a month the employee had not joined yet. Every month was
      // counted for every employee regardless of when they joined, so a
      // March joiner was credited allocation for January and February too.
      // Fixed by intersecting the touched months with the policy's own
      // accrualEvents() for each employee — the same monthly-accrual engine
      // Casual Leave's allocation already goes through below, so a month
      // before joining (or short-month-skipped, if that rule is ever turned
      // on) correctly contributes nothing.
      const monthsTouchedSet = (() => {
        const s = new Date(start), e = new Date(end);
        const set = new Set();
        for (const d = new Date(s.getFullYear(), s.getMonth(), 1); d <= e; d.setMonth(d.getMonth() + 1)) {
          set.add(`${d.getFullYear()}-${d.getMonth()}`); // 0-based month
        }
        return set;
      })();
      const touchedYears = [...new Set([...monthsTouchedSet].map(k => Number(k.split('-')[0])))];

      const r = await pool.query(
        `SELECT e.id AS "_id", e.first_name AS "firstName", e.last_name AS "lastName", e.department, e.employee_id AS "employeeCode", e.exit_date AS "exitDate", e.work_location_id AS "workLocationId", e.shift_id AS "shiftId",
                COALESCE(e.date_of_joining, e.joining_date)::text AS "joiningDate",
                COALESCE(perm.hours, 0) AS "permissionBooked"
           FROM employees e
           LEFT JOIN (SELECT employee_id, SUM(hours) AS hours FROM leaves WHERE status='approved' AND leave_type='permission' AND start_date <= $2::date AND end_date >= $1::date GROUP BY employee_id) perm ON perm.employee_id = e.id
          WHERE 1=1${filters.clause}
          ORDER BY e.employee_id`,
        [start, end, ...filters.params]
      );
      const [policies, joiningRule] = await Promise.all([getLeavePolicies(), getJoiningRule()]);
      const permissionPolicy = policies.get('permission');

      const data = r.rows.map(row => {
        const permissionBooked = parseFloat(row.permissionBooked) || 0;
        let permissionAllocated = 0;
        if (['monthly', 'annual'].includes(permissionPolicy.accrualMode)) {
          for (const y of touchedYears) {
            for (const ev of accrualEvents(permissionPolicy, { year: y, joiningDate: row.joiningDate, joiningRule })) {
              const [ey, em] = ev.date.split('-').map(Number); // em is 1-based
              if (monthsTouchedSet.has(`${ey}-${em - 1}`)) permissionAllocated += ev.amount;
            }
          }
        }
        permissionAllocated = round2(permissionAllocated);
        return { ...row, permissionBooked, permissionAllocated, permissionBalance: Math.max(0, round2(permissionAllocated - permissionBooked)) };
      });
      return res.json({ success: true, data, unit, startDate: start, endDate: end });
    }

    // joiningDate prefers date_of_joining (what the bulk employee importer
    // writes) over joining_date (a separate column that defaults to the
    // row's creation time when nothing sets it, and has since been touched
    // by something else for most of this org — it now reads "today" for
    // 54 of 59 active employees). Reading the raw column alone was feeding
    // grantedToDate() a near-future "joining date" for almost everyone,
    // producing a tiny prorated entitlement instead of the real one. Same
    // precedence hr-attendance-dashboard.js's getScope() already uses for
    // exactly this reason.
    const r = await pool.query(
      `SELECT e.id AS "_id", e.first_name AS "firstName", e.last_name AS "lastName", e.department, e.employee_id AS "employeeCode", e.exit_date AS "exitDate", e.work_location_id AS "workLocationId", e.shift_id AS "shiftId",
              COALESCE(e.date_of_joining, e.joining_date)::text AS "joiningDate",
              COALESCE(casual.days, 0) AS "casualBooked",
              COALESCE(absent.cnt, 0) AS "absentBooked",
              COALESCE(lwp.days, 0) AS "lwpBooked",
              COALESCE(co.earned, 0) - COALESCE(co.used, 0) AS "compOffBalance",
              COALESCE(co_range.used, 0) AS "compOffBooked"
         FROM employees e
         LEFT JOIN (SELECT employee_id, SUM(total_days) AS days FROM leaves WHERE status='approved' AND leave_type='casual' AND start_date <= $2::date AND end_date >= $1::date GROUP BY employee_id) casual ON casual.employee_id = e.id
         LEFT JOIN (SELECT employee_id, SUM(total_days) AS days FROM leaves WHERE status='approved' AND leave_type='unpaid' AND start_date <= $2::date AND end_date >= $1::date GROUP BY employee_id) lwp ON lwp.employee_id = e.id
         LEFT JOIN (SELECT employee_id, COUNT(*)::int AS cnt FROM attendance WHERE status='absent' AND date >= $1::date AND date <= $2::date GROUP BY employee_id) absent ON absent.employee_id = e.id
         LEFT JOIN (SELECT employee_id, SUM(days_earned) AS earned, SUM(days_used) AS used FROM comp_offs WHERE status='approved' GROUP BY employee_id) co ON co.employee_id = e.id
         LEFT JOIN (SELECT employee_id, SUM(days_used) AS used FROM comp_offs WHERE status='approved' AND comp_off_date >= $1::date AND comp_off_date <= $2::date GROUP BY employee_id) co_range ON co_range.employee_id = e.id
        WHERE 1=1${filters.clause}
        ORDER BY e.employee_id`,
      [start, end, ...filters.params]
    );

    /* Casual's Balance column used to be e.casual_leave (a legacy column
     * nothing has written to since debitOnApproval stopped double-counting
     * against it) minus bookings inside just this report's date window —
     * so early in a month almost everyone showed "Booked 0" against a frozen
     * 12, no matter what they had actually taken across the year. A balance
     * is a running total, not a windowed one, and this is the third
     * independent place that used to compute it instead of asking the one
     * function everything else already agrees with.
     *
     * Same precedence as availableFor(), batched: a leave_balances row (an
     * import or an admin override) wins when one exists; otherwise the
     * policy grant to date, less approved-and-pending leave this year. */
    const reportYear = new Date(end).getFullYear();
    const [lbRes, takenRes, policies, joiningRule] = await Promise.all([
      pool.query(
        `SELECT lb.employee_id, lb.available, lb.booked
           FROM leave_balances lb JOIN leave_types lt ON lb.leave_type_id = lt.id
          WHERE lt.code = 'casual' AND lb.year = $1`,
        [reportYear]),
      pool.query(
        `SELECT employee_id, COALESCE(SUM(total_days), 0) AS taken FROM leaves
          WHERE leave_type = 'casual' AND status IN ('approved','pending')
            AND EXTRACT(YEAR FROM start_date) = $1
          GROUP BY employee_id`,
        [reportYear]),
      getLeavePolicies(),
      getJoiningRule(),
    ]);
    const overrideMap = new Map(lbRes.rows.map(x => [x.employee_id, x]));
    const takenMap = new Map(takenRes.rows.map(x => [x.employee_id, parseFloat(x.taken) || 0]));
    const casualPolicy = policies.get('casual');

    const data = r.rows.map(row => {
      const casualBooked = parseFloat(row.casualBooked) || 0;
      const absentBooked = parseFloat(row.absentBooked) || 0;
      const lwpBooked = parseFloat(row.lwpBooked) || 0;

      /* Allocated is ALWAYS the clean policy grant — never reconstructed
       * from a balance that carries years of history in it. That
       * reconstruction is what put 12.75 in a "Granted" column next to a
       * real Booked of 3 on Leave Type Wise Summary; not displayed here
       * today, but kept to the same meaning so the two reports never drift
       * back into disagreeing about what "Allocated"/"Granted" means. */
      const granted = grantedToDate(casualPolicy, {
        year: reportYear, joiningDate: row.joiningDate, joiningRule,
      });
      const casualAllocated = granted === null ? null : round2(granted);

      const override = overrideMap.get(row._id);
      let casualBalance;
      if (override) {
        // available IS the current balance, already net of everything taken
        // across every year on file — authoritative, unchanged.
        casualBalance = round2(parseFloat(override.available) || 0);
      } else {
        casualBalance = granted === null ? null : Math.max(0, round2(granted - (takenMap.get(row._id) || 0)));
      }

      return {
        ...row,
        casualAllocated,
        casualBooked: casualAllocated === null ? null : casualBooked,
        casualBalance,
        absentBooked, lwpBooked,
        unpaidTotalBooked: absentBooked + lwpBooked,
        compOffBooked: parseFloat(row.compOffBooked) || 0,
        compOffBalance: parseFloat(row.compOffBalance) || 0,
      };
    });
    res.json({ success: true, data, unit, startDate: start, endDate: end });
  } catch (err) { serverError(res, err); }
});

// Per-request detail for Leave Booked and Balance's export — one row per
// individual leave/permission application in range, with its own stored
// reason, rather than the main table's per-employee totals. The main table
// intentionally stays request-less (it answers "how many days", not "which
// requests"); this is only pulled when the export dialog needs it, so the
// normal page load carries none of this extra weight.
//
// Same employee scope and date-overlap convention as the main endpoint
// above (approved only — matches what that endpoint counts as "Booked").
// `reason` is an optional case-insensitive substring filter — requirement 4
// — applied in SQL so the export only contains the matching rows, not the
// unfiltered set.
router.get('/leave/booked-balance/detail', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const start = req.query.startDate || new Date(new Date().setDate(1)).toLocaleDateString('en-CA');
    const end = req.query.endDate || new Date().toLocaleDateString('en-CA');
    const filters = standardEmployeeFilters(req, 'e', 3, { trackedOnly: true });
    const reason = (req.query.reason || '').trim();
    const reasonClause = reason ? ` AND l.reason ILIKE $${3 + filters.params.length}` : '';

    const r = await pool.query(
      `SELECT e.employee_id AS "employeeCode", e.first_name AS "firstName", e.last_name AS "lastName",
              l.leave_type AS "leaveType", l.start_date::text AS "startDate", l.end_date::text AS "endDate",
              l.total_days AS "totalDays", l.hours, l.status, l.reason
         FROM leaves l
         JOIN employees e ON e.id = l.employee_id
        WHERE l.status = 'approved' AND l.start_date <= $2::date AND l.end_date >= $1::date
          ${filters.clause}${reasonClause}
        ORDER BY e.employee_id, l.start_date`,
      reason ? [start, end, ...filters.params, `%${reason}%`] : [start, end, ...filters.params]
    );

    const LEAVE_TYPE_LABEL = { casual: 'Casual Leave', unpaid: 'Leave Without Pay', permission: 'Permission', comp_off: 'Compensatory Off' };
    const data = r.rows.map(row => ({
      employeeCode: row.employeeCode,
      employeeName: `${row.firstName || ''} ${row.lastName || ''}`.trim(),
      leaveType: LEAVE_TYPE_LABEL[row.leaveType] || row.leaveType,
      startDate: row.startDate,
      endDate: row.endDate,
      amount: row.leaveType === 'permission' ? parseFloat(row.hours) || 0 : parseFloat(row.totalDays) || 0,
      unit: row.leaveType === 'permission' ? 'hours' : 'days',
      status: row.status,
      reason: row.reason || '',
    }));
    res.json({ success: true, data });
  } catch (err) { serverError(res, err); }
});

// Leave types + years that actually have data — feeds the "Leave type"
// dropdown on Leave Type Wise Summary, so it only ever shows real years
// (matching how Zoho's dropdown accumulates a "Casual Leave 2023/2024/2025"
// entry per year it's actually been used) instead of a hardcoded list.
router.get('/leave/types-available', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT DISTINCT leave_type AS "leaveType", EXTRACT(YEAR FROM start_date)::int AS year
         FROM leaves ORDER BY leave_type, year DESC`
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

// Per-employee ledger for ONE leave type + year. lapsed is always 0 — this
// system has no lapse-policy tracking, so rather than fabricate a number that
// column honestly shows 0. openingBalance is 0 for anyone computed fresh from
// policy (nothing carries forward there); for a casual leave_balances
// override it is back-calculated — see the comment below.
router.get('/leave/type-summary', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const leaveType = ['casual', 'comp_off', 'unpaid', 'permission'].includes(req.query.leaveType) ? req.query.leaveType : 'casual';
    const year = parseInt(req.query.year, 10) || new Date().getFullYear();
    const filters = standardEmployeeFilters(req, 'e', 3, { trackedOnly: true });
    const r = await pool.query(
      `SELECT e.id AS "_id", e.first_name AS "firstName", e.last_name AS "lastName", e.department, e.employee_id AS "employeeCode", e.exit_date AS "exitDate", e.work_location_id AS "workLocationId", e.shift_id AS "shiftId",
              e.joining_date::text AS "joiningDate",
              COALESCE(SUM(l.total_days) FILTER (WHERE l.status='approved'), 0) AS booked,
              COALESCE(SUM(l.hours) FILTER (WHERE l.status='approved'), 0) AS "bookedHours"
         FROM employees e
         LEFT JOIN leaves l ON l.employee_id = e.id AND l.leave_type = $1 AND EXTRACT(YEAR FROM l.start_date) = $2
        WHERE 1=1${filters.clause}
        GROUP BY e.id, e.first_name, e.last_name, e.department, e.employee_id, e.exit_date, e.joining_date
        ORDER BY e.employee_id`,
      [leaveType, year, ...filters.params]
    );

    /* Casual's Granted/Closing columns read e.casual_leave — a legacy column
     * frozen since debitOnApproval stopped writing to it. It looked right only
     * because it still reads 12 for anyone nothing has touched; the moment a
     * real override exists (an import, an admin correction) this disagreed
     * with the balance card and the booked-balance report both, three
     * independent answers to "how much casual leave does this person have".
     *
     * A leave_balances override, when one exists, already reflects everything
     * taken — it is the closing balance, not a fresh grant to subtract this
     * period's booking from. Only employees with no override get the granted
     * minus taken arithmetic this report always did. */
    let overrideMap = new Map();
    let policies = null, joiningRule = null;
    if (leaveType === 'casual') {
      const [lbRes, pol, jr] = await Promise.all([
        pool.query(
          `SELECT lb.employee_id, lb.available, lb.booked
             FROM leave_balances lb JOIN leave_types lt ON lb.leave_type_id = lt.id
            WHERE lt.code = 'casual' AND lb.year = $1`,
          [year]),
        getLeavePolicies(), getJoiningRule(),
      ]);
      overrideMap = new Map(lbRes.rows.map(x => [x.employee_id, x]));
      policies = pol; joiningRule = jr;
    }

    const data = r.rows.map(row => {
      const booked = parseFloat(row.booked) || 0;
      let granted = null, closingBalance = null, openingBalance = 0;

      if (leaveType === 'casual') {
        /* Granted is ALWAYS the clean policy figure — 12 for a full year,
         * less for a partial one — never reconstructed from a balance that
         * has years of carry-forward or manual adjustment folded into it.
         * Reconstructing it that way is what put 12.75 in this column next
         * to a real Booked of 3: the .75 was history, not a grant, and
         * showing it as "Granted" answered a question nobody asked while
         * hiding the one they did — where did the balance actually come
         * from. Traced for one person against Zoho's real leave ledger
         * (every year, not just this one): a flat 12/year less what she had
         * actually taken predicted 8.5, the stored balance was 12.75, and
         * nothing in this year's leave explains the remaining 4.25 — it is
         * carried-forward balance or a manual credit, not a grant. */
        const g = grantedToDate(policies.get('casual'), {
          year, joiningDate: row.joiningDate, joiningRule,
        });
        granted = g === null ? null : round2(g);

        const override = overrideMap.get(row._id);
        if (override) {
          // available IS the current balance, already net of everything
          // taken across every year on file — authoritative, unchanged.
          closingBalance = round2(parseFloat(override.available) || 0);
          // What must have carried in from before this year for a clean
          // Granted, this year's real Booked, and the authoritative Closing
          // to all agree: Opening + Granted - Booked = Closing.
          openingBalance = granted === null ? 0 : round2(closingBalance - granted + booked);
        } else {
          closingBalance = granted === null ? null : Math.max(0, round2(granted - booked));
        }
      }

      return {
        ...row, granted, booked,
        bookedHours: parseFloat(row.bookedHours) || 0,
        openingBalance,
        closingBalance,
        lapsed: 0,
      };
    });
    res.json({ success: true, data, leaveType, year });
  } catch (err) { serverError(res, err); }
});

// Leave encashment eligibility for a pay cycle: how many days (or hours) each
// employee could encash, derived from the leave policy entitlement, less what
// they have already taken and already encashed.
//
// This is what the reference's report is — "the number of days that each
// employee has per pay period for leave encashment, based on the entitlement
// as defined in the leave policy" — and its API returns one `encash` figure
// per employee with a Day/Hour unit. It is NOT a list of encashment requests,
// which is what this endpoint used to return.
//
// No money is computed. Neither the reference's leave policy nor its pay
// period carries a rate or a cap — the payout is priced downstream in payroll,
// so this report stops at the number of days.
router.get('/leave/encashment', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const unit = req.query.unit === 'hour' ? 'hour' : 'day';
    const end = req.query.endDate || new Date().toLocaleDateString('en-CA');
    const year = Number(end.slice(0, 4));
    const upToMonth = Number(end.slice(5, 7));

    // Only an annual entitlement can be left unspent at year end and bought
    // back, so that is what qualifies. It rules out the rest for real reasons
    // rather than by a hardcoded list: comp-off is earned against a worked day,
    // permission is a flat monthly grant that does not carry, unpaid leave and
    // absence have no entitlement at all, and a type switched off is not in use.
    const typeRes = await pool.query(
      `SELECT code FROM leave_types
        WHERE is_active = TRUE AND accrual_mode = 'annual' AND unit = $1
        ORDER BY code`,
      [unit === 'hour' ? 'hours' : 'days']
    );
    const types = typeRes.rows.map(r => r.code);
    if (!types.length) return res.json({ success: true, data: [], unit, year });

    const filters = standardEmployeeFilters(req, 'e', 1, { trackedOnly: true });
    const [empRes, policies, joiningRule] = await Promise.all([
      pool.query(
        `SELECT e.id AS "_id", e.first_name AS "firstName", e.last_name AS "lastName", e.department,
                e.employee_id AS "employeeCode", e.exit_date AS "exitDate", e.work_location_id AS "workLocationId", e.shift_id AS "shiftId", e.joining_date::text AS "joiningDate",
                COALESCE(e.casual_leave, 0) AS "casualAllocated"
           FROM employees e WHERE 1=1${filters.clause} ORDER BY e.employee_id`,
        filters.params
      ),
      getLeavePolicies(),
      getJoiningRule(),
    ]);
    if (!empRes.rows.length) return res.json({ success: true, data: [], unit });

    const ids = empRes.rows.map(e => e._id);
    const [takenRes, encashedRes] = await Promise.all([
      pool.query(
        `SELECT employee_id, leave_type AS "leaveType",
                COALESCE(SUM(total_days), 0) AS days, COALESCE(SUM(hours), 0) AS hours
           FROM leaves
          WHERE employee_id = ANY($1::uuid[]) AND status = 'approved'
            AND EXTRACT(YEAR FROM start_date) = $2
          GROUP BY employee_id, leave_type`,
        [ids, year]
      ),
      pool.query(
        `SELECT employee_id, leave_type AS "leaveType", COALESCE(SUM(days), 0) AS days
           FROM leave_encashments
          WHERE employee_id = ANY($1::uuid[]) AND status = 'approved'
            AND EXTRACT(YEAR FROM created_at) = $2
          GROUP BY employee_id, leave_type`,
        [ids, year]
      ),
    ]);
    const key = (id, t) => `${id}|${t}`;
    const taken = new Map(takenRes.rows.map(r => [key(r.employee_id, r.leaveType), r]));
    const encashed = new Map(encashedRes.rows.map(r => [key(r.employee_id, r.leaveType), parseFloat(r.days) || 0]));

    const data = [];
    for (const emp of empRes.rows) {
      for (const code of types) {
        const policy = policies.get(code);
        if (!policy) continue;
        const allocated = grantedToDate(policy, {
          year, upToMonth, joiningDate: emp.joiningDate, joiningRule,
        });
        // A type with no entitlement in this system has nothing to encash —
        // that is N/A, not zero, so the row is left out rather than shown at 0.
        if (allocated === null) continue;

        const t = taken.get(key(emp._id, code));
        const availed = round2(unit === 'hour' ? parseFloat(t?.hours) || 0 : parseFloat(t?.days) || 0);
        const already = encashed.get(key(emp._id, code)) || 0;
        const balance = round2(allocated - availed);
        // You cannot encash the same day twice, and a negative balance means
        // leave was taken beyond entitlement — there is nothing left to buy.
        const encashable = round2(Math.max(0, balance - already));

        data.push({
          _id: `${emp._id}|${code}`, employeeId: emp._id,
          firstName: emp.firstName, lastName: emp.lastName, department: emp.department,
          employeeCode: emp.employeeCode, exitDate: emp.exitDate,
          leaveType: code, allocated, availed, balance, encashed: already, encashable,
        });
      }
    }

    res.json({ success: true, data, unit, year });
  } catch (err) { serverError(res, err); }
});

// Consecutive calendar dates collapsed into ranges — "20-09-2026 to
// 25-09-2026, 5 days" instead of five separate rows. Dates are deduplicated
// and sorted first since callers hand this whatever order a query returned.
function collapseDateRuns(dates) {
  const sorted = [...new Set(dates)].sort();
  const runs = [];
  for (const d of sorted) {
    const prev = runs[runs.length - 1];
    if (prev) {
      const nextDay = new Date(`${prev.end}T00:00:00`);
      nextDay.setDate(nextDay.getDate() + 1);
      if (nextDay.toLocaleDateString('en-CA') === d) { prev.end = d; continue; }
    }
    runs.push({ start: d, end: d });
  }
  return runs.map(r => ({
    ...r,
    days: Math.round((new Date(`${r.end}T00:00:00`) - new Date(`${r.start}T00:00:00`)) / 86400000) + 1,
  }));
}

// Reuses the exact same lopDaysForRange() Payroll Run computes with, so
// this report can never disagree with what actually gets deducted.
// previousPeriodBalance/waivedOff/carryOver/reason are always 0/blank —
// this system doesn't track LOP adjustments or carry-over between pay
// periods, so those columns are honestly empty rather than invented.
router.get('/leave/lop', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const startDate = req.query.startDate ? new Date(req.query.startDate) : new Date(new Date().setDate(1));
    const endDate = req.query.endDate ? new Date(req.query.endDate) : new Date();
    const { holMap, rules } = await loadHolidaysAndRulesRange(startDate, endDate);
    const lopCfg = (await leaveReportsConfig()).lossOfPay || {};
    // Carrying only means something across pay periods, so the report has to
    // know whether the range it was handed IS one.
    const canCarry = lopCfg.unpaidLeave === 'carry_over';
    const payPeriod = canCarry ? await activePayPeriod(pool) : null;
    const periodCycle = payPeriod
      ? cycleFor(payPeriod, new Date(`${startDate.toLocaleDateString('en-CA')}T00:00:00Z`))
      : null;
    const isWholePeriod = !!periodCycle
      && periodCycle.startDate === startDate.toLocaleDateString('en-CA')
      && periodCycle.endDate === endDate.toLocaleDateString('en-CA');
    const maxLop = lopCfg.maxPerPeriod === null || lopCfg.maxPerPeriod === undefined || lopCfg.maxPerPeriod === ''
      ? null : Number(lopCfg.maxPerPeriod);

    const filters = standardEmployeeFilters(req, 'e', 1);
    const empRes = await pool.query(
      `SELECT id AS "_id", first_name AS "firstName", last_name AS "lastName", department, employee_id AS "employeeCode", exit_date AS "exitDate", email,
              joining_date AS "joiningDate", attendance_tracked AS "attendanceTracked"
         FROM employees e WHERE 1=1${filters.clause} ORDER BY first_name`,
      filters.params
    );

    const data = [];
    for (const emp of empRes.rows) {
      // Clamp the range to this employee's own on-rolls window — the same
      // joining/exit clamp computeDraftPayslip() already applies before
      // calling lopDaysForRange for the real payroll run. This report called
      // these functions with the raw report range for every employee, so
      // someone who joined mid-range had every working day BEFORE they
      // joined (when they could not possibly have punched, applied for leave,
      // or been on duty) counted as Unmarked Absence.
      const joining = emp.joiningDate ? new Date(emp.joiningDate) : null;
      const exit = emp.exitDate ? new Date(emp.exitDate) : null;
      let empStart = startDate, empEnd = endDate;
      if (joining && joining > empStart) empStart = joining;
      if (exit && exit < empEnd) empEnd = exit;

      // Someone whose attendance isn't tracked at all (a Founder/Super Admin
      // style account) was never expected to punch, apply for leave, or be
      // on duty — every single day reading as Unmarked Absence for them is
      // the wrong number, not a real figure. Skip the computation entirely
      // rather than ask functions built around "a missing punch means
      // something" to answer for someone they were never meant to judge.
      if (emp.attendanceTracked === false) {
        data.push({ ...emp,
          previousPeriodBalance: canCarry ? 0 : null, booked: 0, total: 0, waivedOff: 0,
          carryOver: canCarry ? 0 : null, expired: null,
          reason: 'Attendance not tracked for this account', lopDays: 0, lopHours: 0,
          absentDays: 0, unregularizedDays: 0, totalUnpayable: 0,
          lopRanges: [], absentRanges: [] });
        continue;
      }

      const rawLop = await lopDaysForRange(emp._id, empStart, empEnd, holMap, rules, pool);
      // Unpaid leave and unmarked absence are both unpaid, and the reference
      // reports them in separate columns rather than choosing between them.
      // Reporting only the first is why this report said nobody lost pay while
      // the Muster Roll showed the same people with unpayable days.
      const absentDays = await absentDaysForRange(emp._id, empStart, empEnd, holMap, rules, pool);
      // Of those absences, the ones whose regularization window has already
      // shut. A subset of absentDays, never added to it — the same day shown
      // twice in a total is how a figure gets double counted downstream.
      const unregularizedDays = await unregularizedDaysForRange(emp._id, empStart, empEnd);

      // The actual applications behind rawLop, and the actual dates behind
      // absentDays — for the export's LOP/Absent detail sheets, which exist
      // because the totals above answer "how many" but not "which days".
      // LOP is read straight from the leave applications themselves (their
      // own stored start/end/total_days) rather than reconstructed day by
      // day, so a range shown here can never disagree with what total_days
      // already says. Absence has no single application to read from, so
      // its dates are walked the same way absentDaysForRange() counts them,
      // then collapsed into runs the same way LOP's ranges already are.
      const lopLeaveRes = await pool.query(
        `SELECT start_date::text AS s, end_date::text AS e, total_days AS d,
                is_half_day AS half, half_day_type AS half_type
           FROM leaves
          WHERE employee_id = $1 AND status = 'approved' AND leave_type = 'unpaid'
            AND start_date <= $3::date AND end_date >= $2::date
          ORDER BY start_date`,
        [emp._id, startDate.toLocaleDateString('en-CA'), endDate.toLocaleDateString('en-CA')]
      );
      // Half-day only means anything for a single-day application — the flag
      // never applies to a multi-day range, so a run's "day 1 of 5" can't
      // secretly be half of anything.
      const lopRanges = lopLeaveRes.rows.map(r => ({
        start: r.s, end: r.e, days: Number(r.d) || 0,
        isHalfDay: !!r.half && r.s === r.e, halfDayType: r.half_type || null,
      }));
      const absentRanges = collapseDateRuns(await absentDatesForRange(emp._id, empStart, empEnd, holMap, rules, pool));

      // "The maximum number of LOP allowed per pay period". Blank means no cap
      // — which is not the same as a cap of zero, so the check is on null
      // rather than on falsiness.
      // Carry-over, when the org has switched it on AND the range asked for is
      // exactly one pay period. Over an arbitrary range "carried in from the
      // previous period" has no meaning, so those columns stay null rather
      // than being filled with a plausible zero.
      let carry = null;
      if (payPeriod && isWholePeriod) {
        carry = await lopForPeriod(pool, {
          employeeId: emp._id, on: periodCycle.startDate, cfg: { lossOfPay: lopCfg },
          period: payPeriod,
          rawFor: (s2, e2) => lopDaysForRange(emp._id, new Date(s2), new Date(e2), holMap, rules, pool),
        });
      }

      const lopDays = carry ? carry.charged
        : (maxLop === null ? rawLop : Math.min(rawLop, maxLop));
      // Every employee is listed, including those with no loss of pay. This
      // report is read to confirm a payroll figure, and "nobody had LOP" and
      // "the report failed to load" look identical if the rows are dropped —
      // a table of zeros is the answer, not an empty state.
      data.push({ ...emp,
        // Null, not zero, when the range is not a pay period — "no balance
        // carried" and "carrying is not a question here" are different facts.
        previousPeriodBalance: carry ? carry.carriedIn : (canCarry ? 0 : null),
        booked: rawLop,
        total: carry ? round2(rawLop + carry.carriedIn) : rawLop,
        waivedOff: carry ? carry.waived : Math.max(0, rawLop - lopDays),
        carryOver: carry ? carry.carriedOut : (canCarry ? 0 : null),
        expired: carry ? carry.expired : null,
        reason: null, lopDays, lopHours: 0,
        // Only lopDays is deducted automatically. absentDays is surfaced for HR
        // to regularize or convert — a missing punch is not proof of absence.
        absentDays, unregularizedDays,
        // Deliberately excludes unregularizedDays: it is part of absentDays
        // already, and nothing here deducts pay for it. The column is for
        // seeing who is letting the window close, not for charging them.
        totalUnpayable: round2(lopDays + absentDays),
        // Not shown in the on-screen table — only consumed by the export's
        // LOP/Absent detail sheets.
        lopRanges, absentRanges });
    }
    res.json({ success: true, data });
  } catch (err) { serverError(res, err); }
});

// Per-employee payroll-period summary — Total days / Loss of Pay / Paid
// days, matching Zoho's actual Leave Data for Payroll report (not a raw
// list of leave applications, which is a different report). "Total days"
// is the days the employee was actually on rolls within the period —
// capped by joining_date/exit_date on either end — so a mid-period
// joiner/exit shows their real partial-period day count, not the full
// period length.
router.get('/leave/payroll-export', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const start = req.query.startDate || new Date(new Date().setDate(1)).toLocaleDateString('en-CA');
    const end = req.query.endDate || new Date().toLocaleDateString('en-CA');
    const startD = new Date(start), endD = new Date(end);
    const reportType = req.query.reportType === 'detailed' ? 'detailed' : 'default';
    const unit = req.query.unit === 'hour' ? 'hour' : 'day';
    // Hour mode is a flat 8-hours-per-day conversion of the day figures —
    // this app doesn't track shift-specific hour totals for payroll days,
    // so a standard workday is the only non-fabricated basis available.
    const HOURS_PER_DAY = 8;
    const { holMap, rules } = await loadHolidaysAndRulesRange(startD, endD);
    const payableCfg = (await leaveReportsConfig()).payrollReport || {};

    const filters = standardEmployeeFilters(req, 'e', 1);
    const empRes = await pool.query(
      `SELECT id AS "_id", first_name AS "firstName", last_name AS "lastName", employee_id AS "employeeCode", department,
              exit_date AS "exitDate", joining_date AS "joiningDate"
         FROM employees e WHERE 1=1${filters.clause} ORDER BY first_name`,
      filters.params
    );

    const data = [];
    for (const emp of empRes.rows) {
      const effStart = emp.joiningDate && new Date(emp.joiningDate) > startD ? new Date(emp.joiningDate) : startD;
      const effEnd = emp.exitDate && new Date(emp.exitDate) < endD ? new Date(emp.exitDate) : endD;
      if (effEnd < effStart) continue; // not on rolls at any point in this period
      const totalDays = Math.round((effEnd - effStart) / 86400000) + 1;
      // eslint-disable-next-line no-await-in-loop
      const lopDays = await lopDaysForRange(emp._id, effStart, effEnd, holMap, rules, pool);

      // Counted for every row now, because the two payable-days settings need
      // them whether or not the detailed layout was asked for.
      let weekendCount = 0, holidayCount = 0;
      for (const d = new Date(effStart); d <= effEnd; d.setDate(d.getDate() + 1)) {
        const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
        const holType = holidayTypeFor(holMap, key, emp);
        if (holidayClosesOffice(holType)) holidayCount++;
        else if (holType !== 'working_day' && rules.some(rule => ruleMatchesDate(rule, d))) weekendCount++;
      }

      // "Include weekends / holidays as payable days". On, they are inside the
      // calendar-day total already and get no column of their own. Off, they
      // come out of the payable figure and are reported separately — which is
      // the whole point of the setting, and did nothing until now.
      const nonPayable = (payableCfg.includeWeekendsAsPayable === false ? weekendCount : 0)
                       + (payableCfg.includeHolidaysAsPayable === false ? holidayCount : 0);
      const paidDays = Math.max(0, totalDays - lopDays - nonPayable);
      // payableDays is set on the base row, not only inside the detailed
      // branch. The simple layout's third column reads it, so in that mode it
      // was undefined and "Payable Days" exported blank.
      const row = { ...emp, totalDays, lopDays, paidDays, payableDays: paidDays };
      if (payableCfg.includeWeekendsAsPayable === false) row.nonPayableWeekends = weekendCount;
      if (payableCfg.includeHolidaysAsPayable === false) row.nonPayableHolidays = holidayCount;

      if (reportType === 'detailed') {
        // eslint-disable-next-line no-await-in-loop
        const leaveRes = await pool.query(
          `SELECT leave_type, COALESCE(SUM(total_days), 0) AS days
             FROM leaves WHERE employee_id = $1 AND status = 'approved' AND leave_type IN ('casual','unpaid','comp_off')
               AND start_date <= $3::date AND end_date >= $2::date
             GROUP BY leave_type`,
          [emp._id, effStart.toLocaleDateString('en-CA'), effEnd.toLocaleDateString('en-CA')]
        );
        const byType = Object.fromEntries(leaveRes.rows.map(r => [r.leave_type, parseFloat(r.days) || 0]));
        const leavePaid = byType.casual || 0, leaveUnpaid = byType.unpaid || 0, leaveComp = byType.comp_off || 0;
        // On Duty is always 0 — that leave type doesn't exist in this
        // system yet (no application flow writes it), so the column is
        // honestly empty rather than a fabricated figure. Kept in the
        // response now so the report's structure matches Zoho's and needs
        // no rework once On Duty is actually built.
        Object.assign(row, {
          weekendCount, holidayCount, payableDays: paidDays, onDutyDays: 0,
          leavePaid, leaveUnpaid, leaveComp, leaveTotal: leavePaid + leaveUnpaid + leaveComp,
        });
      }
      data.push(row);
    }

    const numericKeys = ['totalDays', 'lopDays', 'paidDays', 'weekendCount', 'holidayCount', 'payableDays', 'onDutyDays', 'leavePaid', 'leaveUnpaid', 'leaveComp', 'leaveTotal'];
    const finalData = unit === 'hour'
      ? data.map(row => {
          const converted = { ...row };
          for (const k of numericKeys) if (k in converted) converted[k] = converted[k] * HOURS_PER_DAY;
          return converted;
        })
      : data;

    res.json({ success: true, data: finalData, reportType, unit, startDate: start, endDate: end,
      payable: { weekendsPayable: payableCfg.includeWeekendsAsPayable !== false,
                 holidaysPayable: payableCfg.includeHolidaysAsPayable !== false } });
  } catch (err) { serverError(res, err); }
});

// ══════════════════════════ Attendance reports ═════════════════════════════

// The identity block every employee-level export opens with. Kept as one
// fragment so a report can't drift into exporting a different set of columns
// than its siblings — "Reporting To" in particular needs a self-join that's
// easy to get subtly wrong per query.
const EMP_IDENTITY_SQL = `e.email,
  e.designation, e.work_location AS "workLocation", e.role,
  (SELECT TRIM(COALESCE(m.first_name,'') || ' ' || COALESCE(m.last_name,''))
     FROM employees m WHERE m.id = e.reporting_manager_id) AS "reportingTo"`;

// Leave-type → grid code, matching the Leave Tracker calendar so the same
// leave reads identically in both report families.
const ATT_LEAVE_CODE = { casual: 'CL', comp_off: 'CO', unpaid: 'LWP', permission: 'PM' };
const ATT_STATUS_LABEL = {
  present: 'Present', onDuty: 'On Duty', paidLeave: 'Paid Leave', permission: 'Permission',
  absent: 'Absent', unpaidLeave: 'Unpaid Leave', holiday: 'Holidays', weekend: 'Weekend',
  notTracked: 'Not Tracked',
};

// Full leave names for the Status column. The bucket label ("Paid Leave") is
// what the pie counts; the column itself names the actual record, the way the
// reference reads "Casual Leave(Second Half)" rather than "Paid Leave".
const ATT_LEAVE_NAME = {
  casual: 'Casual Leave', comp_off: 'Comp-Off', unpaid: 'Leave Without Pay', permission: 'Permission',
};
const HALF_DAY_LABEL = { first_half: 'First Half', second_half: 'Second Half' };

const hhmm = h => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

// "Casual Leave(Second Half)", "Permission(01:00 hours)", comma-joined when a
// day carries more than one record. A permission is hours off inside a working
// day, so it is qualified by its duration rather than by a half-day marker.
//
// A leave still waiting on an approver is named the same way but carries
// "Pending" in the brackets — "Casual Leave(First Half, Pending)". Without it
// an applied-for day and a granted one read identically in the column, which
// is the difference that decides whether anybody still has to act.
function leaveStatusText(leaves, { pending = false } = {}) {
  return leaves.map(l => {
    const name = ATT_LEAVE_NAME[l.leaveType] || l.leaveType;
    const parts = [];
    if (l.leaveType === 'permission') {
      const hrs = parseFloat(l.hours);
      if (hrs > 0) parts.push(`${hhmm(hrs)} hours`);
    } else if (l.isHalfDay && HALF_DAY_LABEL[l.halfDayType]) {
      parts.push(HALF_DAY_LABEL[l.halfDayType]);
    }
    if (pending) parts.push('Pending');
    return parts.length ? `${name}(${parts.join(', ')})` : name;
  }).join(', ');
}

// Shift length in hours. Falls back to a standard 8h day when an employee has
// no shift assigned — this app has no per-employee hour contract, so a
// standard workday is the only non-fabricated basis available.
function shiftHoursOf(startTime, endTime, fallback = 8) {
  if (!startTime || !endTime) return fallback;
  const [sh, sm] = String(startTime).split(':').map(Number);
  const [eh, em] = String(endTime).split(':').map(Number);
  if ([sh, eh].some(Number.isNaN)) return fallback;
  let h = ((eh * 60 + (em || 0)) - (sh * 60 + (sm || 0))) / 60;
  if (h <= 0) h += 24; // overnight shift
  return h;
}

// Minutes past midnight for a 'HH:MM' shift boundary.
function shiftMinutes(t) {
  if (!t) return null;
  const [h, m] = String(t).split(':').map(Number);
  return Number.isNaN(h) ? null : h * 60 + (m || 0);
}

// Picks the day's governing leave — the same rule classifyAttendanceDay's
// callers have always used, first non-permission approved row for the day —
// plus, when that leave is a half day, whichever OTHER approved leave covers
// the opposite half. Two complementary half-day leaves of different types
// (a paid first half + an unpaid second half) is a normal way to split a
// day; without this, the governing leave is the only one any caller ever
// saw, and the second one disappeared before classifyAttendanceDay could
// read it.
function resolveDayLeave(dayLeaves) {
  const leave = dayLeaves.find(l => l.leaveType !== 'permission') || dayLeaves[0];
  const complementLeave = leave?.isHalfDay
    ? dayLeaves.find(l => l !== leave && l.leaveType !== 'permission' && l.isHalfDay && l.halfDayType && l.halfDayType !== leave.halfDayType)
    : undefined;
  return { leave, complementLeave };
}

// Single source of truth for "what happened on this day for this employee",
// shared by every calendar/summary attendance report so Muster Roll, Present/
// Absent Status, Presence Hours Break-up and Attendance Data for Payroll can
// never disagree about whether a day was a holiday, a weekend, leave, or an
// absence. `kind` drives the numeric summaries; `code` is the grid cell text.
// On Duty is work done elsewhere — a client visit, or a day worked from home —
// so it outranks a plain absence but never a holiday, a weekend or approved
// leave: those say the day was not worked at all.
function classifyAttendanceDay({ date, holMap, rules, attStatus, leave, complementLeave, onDuty, isFuture, isToday, employee }) {
  // Holiday, weekend, and approved leave are all known ahead of time, so a
  // future date still shows them — only Present/Absent is a verdict about
  // what actually happened, which cannot be known before the day is over.
  const holType = holidayTypeFor(holMap, `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`, employee);
  if (holidayClosesOffice(holType)) return { code: 'H', kind: 'holiday' };
  if (holType !== 'working_day' && rules.some(rule => ruleMatchesDate(rule, date))) return { code: 'W', kind: 'weekend' };
  if (onDuty) return { code: 'OD', kind: 'onDuty' };
  if (leave) {
    const code = ATT_LEAVE_CODE[leave.leaveType] || 'L';
    // Half a day of leave says nothing about the other half on its own. This
    // used to render every half-day leave as "0.5CL/0.5P" from the leave
    // record alone, so somebody who took the morning off and then did not
    // come in at all was credited half a day present they never worked —
    // fixed by falling back to Absent when nothing says otherwise.
    //
    // But a second approved half-day leave of a DIFFERENT type on the OTHER
    // half (a paid first-half + an unpaid second-half is a normal way to
    // split a day) is not "nothing" — it is the most direct answer there is
    // for what the other half was, more direct than attendance status, which
    // is why complementLeave is checked before falling back to it. Without
    // this, the second leave was invisible to this function entirely (the
    // caller only ever passed the single governing leave) and a fully-leave
    // day read as half Absent.
    const otherCode = complementLeave
      ? (ATT_LEAVE_CODE[complementLeave.leaveType] || 'L')
      : ((attStatus === 'present' || attStatus === 'late' || attStatus === 'half-day') ? 'P' : 'A');
    return {
      code: leave.isHalfDay ? `0.5${code}/0.5${otherCode}` : code,
      kind: leave.leaveType === 'unpaid' ? 'unpaidLeave' : 'paidLeave',
      fraction: leave.isHalfDay ? 0.5 : 1,
    };
  }
  if (isFuture) return { code: '-', kind: 'future' };
  if (isToday) return { code: '-', kind: 'today' };
  if (attStatus === 'present' || attStatus === 'late') return { code: 'P', kind: 'present' };
  if (attStatus === 'half-day') return { code: 'HD', kind: 'present', fraction: 0.5 };
  return { code: 'A', kind: 'absent' };
}

// Loads everything the day-grid attendance reports need for a range in one
// place: filtered employees (with their shift), their attendance rows, their
// approved leaves, and the holiday/weekend rule set.
// `opts.trackedOnly` drops Employee Profiles. The attendance reports pass it;
// the two payroll exports deliberately do not, because those people are still
// paid even though nothing is expected of them day to day.
async function loadAttendanceContext(req, start, end, opts = {}) {
  const filters = standardEmployeeFilters(req, 'e', 1, opts);
  const [empRes, attRes, leaveRes, pendingLeaveRes, odRes, cal] = await Promise.all([
    pool.query(
      `SELECT e.id AS "_id", e.first_name AS "firstName", e.last_name AS "lastName", e.department,
              e.employee_id AS "employeeCode", e.exit_date AS "exitDate", e.work_location_id AS "workLocationId", e.shift_id AS "shiftId", e.joining_date AS "joiningDate",
              e.attendance_tracked AS "attendanceTracked",
              ${EMP_IDENTITY_SQL},
              s.name AS "shiftName", s.start_time AS "shiftStart", s.end_time AS "shiftEnd"
         FROM employees e
         LEFT JOIN shifts s ON e.shift_id = s.id
        WHERE 1=1${filters.clause}
        ORDER BY e.employee_id`,
      filters.params
    ),
    pool.query(
      `SELECT employee_id, date::text AS date, check_in AS "checkIn", check_out AS "checkOut",
              working_hours AS "workingHours", status, late_minutes AS "lateMinutes",
              work_mode AS "workMode", work_location_resolved_id AS "workLocationId"
         FROM attendance WHERE date >= $1::date AND date <= $2::date`,
      [start, end]
    ),
    pool.query(
      `SELECT employee_id, leave_type AS "leaveType", start_date, end_date,
              start_date::text AS "startYmd", end_date::text AS "endYmd",
              is_half_day AS "isHalfDay", half_day_type AS "halfDayType", hours
         FROM leaves WHERE status='approved' AND start_date <= $2::date AND end_date >= $1::date
        ORDER BY start_date, leave_type`,
      [start, end]
    ),
    /* Leaves still waiting on an approver, kept in a SEPARATE set from the
     * approved ones on purpose. They are allowed to name the day in the Status
     * column and to say the person is not standing at a desk, but they must
     * never reach classifyAttendanceDay — an unapproved application deciding
     * the day's classification would move people into the Paid Leave bucket,
     * and that bucket is what the day's hours and the leave counts are read
     * from. Applying for a day off cannot be the thing that grants it. */
    pool.query(
      `SELECT employee_id, leave_type AS "leaveType", start_date, end_date,
              start_date::text AS "startYmd", end_date::text AS "endYmd",
              is_half_day AS "isHalfDay", half_day_type AS "halfDayType", hours
         FROM leaves WHERE status='pending' AND start_date <= $2::date AND end_date >= $1::date
        ORDER BY start_date, leave_type`,
      [start, end]
    ),
    pool.query(
      `SELECT employee_id, start_date::text AS "startYmd", end_date::text AS "endYmd",
              request_type AS "requestType", unit, hours
         FROM on_duty_requests
        WHERE status='approved' AND start_date <= $2::date AND end_date >= $1::date`,
      [start, end]
    ),
    loadHolidaysAndRulesRange(new Date(start), new Date(end)),
  ]);

  const attByKey = new Map(attRes.rows.map(r => [`${r.employee_id}|${r.date}`, r]));
  const leavesByEmp = new Map();
  leaveRes.rows.forEach(l => {
    if (!leavesByEmp.has(l.employee_id)) leavesByEmp.set(l.employee_id, []);
    leavesByEmp.get(l.employee_id).push({ ...l, start: new Date(l.start_date), end: new Date(l.end_date) });
  });
  // Match on the calendar date as a string, never on Date objects. A DATE
  // column comes back as local midnight while the day being tested is built
  // from `new Date('YYYY-MM-DD')` — UTC midnight — so east of Greenwich the
  // day sat hours *after* the leave's end and every single-day leave was
  // silently missed. Same date-vs-timezone trap as isFuture.
  const covers = (l, ymd) => ymd >= l.startYmd && ymd <= l.endYmd;
  const leaveOn = (empId, date) => (leavesByEmp.get(empId) || []).find(l => covers(l, date.toLocaleDateString('en-CA')));
  // Every record on the day, not just the first — a person can hold a
  // permission and a half-day leave at once, and the Status column names both.
  const leavesOn = (empId, date) => (leavesByEmp.get(empId) || []).filter(l => covers(l, date.toLocaleDateString('en-CA')));

  // The pending set, looked up the same way and kept apart from the approved
  // one. Nothing that classifies a day may read this.
  const pendingByEmp = new Map();
  pendingLeaveRes.rows.forEach(l => {
    if (!pendingByEmp.has(l.employee_id)) pendingByEmp.set(l.employee_id, []);
    pendingByEmp.get(l.employee_id).push({ ...l, start: new Date(l.start_date), end: new Date(l.end_date) });
  });
  const pendingLeavesOn = (empId, date) =>
    (pendingByEmp.get(empId) || []).filter(l => covers(l, date.toLocaleDateString('en-CA')));

  // Approved on-duty, matched the same way. Only whole-day requests decide the
  // day's status: an hours request is a few hours spent elsewhere inside a day
  // that was otherwise worked normally, and calling that whole day On Duty
  // would overstate it.
  const odByEmp = new Map();
  odRes.rows.forEach(o => {
    if (o.unit === 'hours') return;
    if (!odByEmp.has(o.employee_id)) odByEmp.set(o.employee_id, []);
    odByEmp.get(o.employee_id).push(o);
  });
  const onDutyOn = (empId, date) => (odByEmp.get(empId) || []).find(o => covers(o, date.toLocaleDateString('en-CA')));

  const days = [];
  const endD = new Date(end);
  for (const d = new Date(start); d <= endD; d.setDate(d.getDate() + 1)) days.push(new Date(d));

  const today = new Date(); today.setHours(0, 0, 0, 0);
  // An employee only "has" days between joining and exit — outside that range
  // they aren't absent, they simply weren't on rolls.
  const onRolls = (emp, date) =>
    !(emp.joiningDate && new Date(emp.joiningDate) > date) &&
    !(emp.exitDate && new Date(emp.exitDate) < date);

  return { employees: empRes.rows, attByKey, leaveOn, leavesOn, pendingLeavesOn, onDutyOn, days, today, onRolls, holMap: cal.holMap, rules: cal.rules };
}

// Local clock minutes for a timestamp — used to compare an actual punch
// against the shift's HH:MM boundary.
// Minutes past midnight *in the organisation's timezone*, not the server's.
//
// A shift boundary like 09:30 is a wall-clock time in Coimbatore. A punch is an
// absolute instant. Reading that instant with getHours() gives the server's
// wall clock, which is only the same thing when the server happens to run in
// the org's zone — on a UTC host every punch read five and a half hours early,
// so a 10:09 arrival was reported as arriving 04:51 *before* a 09:30 shift.
// Converting the instant into the org's zone is what the employee, and the
// browser rendering the same timestamp, actually sees.
const clockMinutes = (ts, tz) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ts));
  const h = Number(parts.find(p => p.type === 'hour')?.value);
  const m = Number(parts.find(p => p.type === 'minute')?.value);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};

// settings.timezone and the expected-hours policy, read together and cached for
// a minute so a 150-row report doesn't re-read them per employee.
let cfgCache = { value: null, at: 0, gen: -1 };
// Leave Tracker > Configuration > Reports. Read per request rather than cached:
// these are report endpoints, one small query is nothing next to the work they
// already do, and a cached copy would make an admin's saved change appear not
// to take for a minute.
async function leaveReportsConfig() {
  const r = await pool.query(`SELECT leave_reports_config AS c FROM settings LIMIT 1`)
    .catch(() => ({ rows: [] }));
  return r.rows[0]?.c || {};
}

async function orgConfig() {
  // Expires on time OR when the Attendance configuration is saved. Time alone
  // meant a policy change took up to a minute to show in any report, which is
  // indistinguishable from the setting not working.
  const gen = attendanceConfig.currentGeneration();
  if (cfgCache.value && cfgCache.gen === gen && Date.now() - cfgCache.at < 60000) return cfgCache.value;
  let cfg = { tz: DEFAULT_TZ, expectedMode: 'manual', expectedHours: 8, policy: null };
  try {
    const r = await pool.query(
      `SELECT timezone, expected_hours_mode AS mode, expected_hours_per_day AS hours,
              attendance_policy_config AS policy
         FROM settings LIMIT 1`
    );
    const s = r.rows[0];
    if (s?.timezone) cfg.tz = s.timezone;
    if (s?.mode) cfg.expectedMode = s.mode;
    if (s?.hours != null) cfg.expectedHours = parseFloat(s.hours);
    if (s?.policy) cfg.policy = s.policy;
  } catch { /* settings unreadable — the defaults above are still correct */ }
  cfgCache = { value: cfg, at: Date.now(), gen };
  return cfg;
}
const orgTimezone = async () => (await orgConfig()).tz;

// How many hours a day is counted as having been worked. Attendance → Configuration
// → Attendance Policy decides two things about that figure:
//
//   calculateHoursFrom  'every'      sum of each check-in/check-out pair, which
//                                    is what attendance.working_hours accumulates
//                       'first_last' first check-in to last check-out, gaps and all
//   maxHours            a ceiling, so an unusually long day cannot inflate a
//                       payable total beyond what the policy allows
//
// Anything without both punches is zero — measuring from a check-in alone is
// what once reported everyone still at work as -08:30.
//
// `cap` defaults on for every existing caller (Payable, the ledger, Early/Late
// exports — all of them want the policy's ceiling applied). Expected vs
// Worked's own Worked Hours column passes `cap: false`: that figure is defined
// as the literal logged duration on a Present day, uncapped, so a 9-hour day
// reports as 9 and a 7-hour day as 7 rather than being clipped to the policy's
// maximum full-day figure.
function workedHoursOf(att, cfg, { cap = true } = {}) {
  const policy = cfg?.policy || {};
  let worked;
  if (policy.calculateHoursFrom === 'first_last') {
    const ci = att?.checkIn ? new Date(att.checkIn) : null;
    const co = att?.checkOut ? new Date(att.checkOut) : null;
    worked = ci && co && co > ci ? (co - ci) / 3600000 : 0;
  } else {
    worked = parseFloat(att?.workingHours) || 0;
  }
  const max = policy.maxHours;
  if (cap && max?.enabled && Number.isFinite(Number(max.fullDay))) worked = Math.min(worked, Number(max.fullDay));
  // Capping first, then rounding: rounding up past a configured maximum would
  // report more hours than the cap the same screen sets.
  worked = roundHours(worked, policy);
  if (cap && max?.enabled && Number.isFinite(Number(max.fullDay))) worked = Math.min(worked, Number(max.fullDay));
  return Math.round(worked * 100) / 100;
}


// What one full working day is worth in payable hours.
//
// Not the shift span. The span says when you are expected to be there; this
// says how many hours the day is worth once you were. The reference keeps them
// as separate settings and this org has them at 08:30 and 08:00 respectively,
// so deriving one from the other overstated every payable figure by half an
// hour a day. 'shift' mode restores the old behaviour for orgs that want it.
const expectedDayHours = (emp, cfg) =>
  (cfg.expectedMode === 'shift' ? shiftHoursOf(emp.shiftStart, emp.shiftEnd) : cfg.expectedHours);

// Which non-working days still count as paid. Attendance → Configuration →
// Attendance Policy → "Select the options to be included in payroll" decides,
// and an org that pays only for days actually worked turns all three off.
// 'present' and 'onDuty' are not listed there because they are worked days.
function paidOffKinds(cfg) {
  const p = cfg?.policy?.payDays || {};
  const kinds = new Set();
  // Absent when the policy has never been saved: the reference ships all three
  // on, and dropping them silently would cut every payable total.
  if (p.weekends !== false) kinds.add('weekend');
  if (p.holidays !== false) kinds.add('holiday');
  if (p.leave !== false) kinds.add('paidLeave');
  return kinds;
}

// Applies the "Total Hours: All / Lesser than / Greater than N" comparator
// that Zoho puts on several attendance reports.
// Punch-time filter for Early/late check-in and check-out.
//
// Six modes, matching the reference. Two are relative to the shift and take a
// duration in minutes ("before shift by 30"); two are absolute and take a
// clock time ("before 09:30"); the other two take nothing.
//
// A mode that needs a value but has none is treated as no filter rather than
// as "matches nothing" — a half-set filter should show everything, not an
// empty table that looks like missing data.
function punchMatches(mode, rawValue, punchMin, earlyBy, lateBy) {
  if (!mode) return true;
  if (mode === 'not_recorded') return punchMin === null;
  // Every remaining mode describes a punch, so a missing one cannot match.
  if (punchMin === null) return false;

  if (mode === 'before_shift') return earlyBy !== null;
  if (mode === 'after_shift') return lateBy !== null;

  if (mode === 'before_shift_by' || mode === 'after_shift_by') {
    const mins = Number(rawValue);
    if (!Number.isFinite(mins) || mins < 0) return true;
    const delta = mode === 'before_shift_by' ? earlyBy : lateBy;
    return delta !== null && delta >= mins;
  }

  if (mode === 'before' || mode === 'after') {
    // "HH:MM" — anything else is an unset filter, not a match of nothing.
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(rawValue || ''));
    if (!m) return true;
    const at = Number(m[1]) * 60 + Number(m[2]);
    return mode === 'before' ? punchMin < at : punchMin > at;
  }
  return true;
}

function totalHoursMatches(query, hours) {
  const mode = query.totalHours;
  if (mode !== 'lt' && mode !== 'gt') return true;
  const threshold = parseFloat(query.totalHoursValue);
  if (Number.isNaN(threshold)) return true;
  return mode === 'lt' ? hours < threshold : hours > threshold;
}

// Pie of attendance status for one date + the separate current-day presence
// donut (In / Out / Yet to check-in), plus the underlying employee list —
// matching Zoho's Daily Attendance Status, which shows those as two distinct
// charts rather than one mixed pie.
router.get('/attendance/daily-status', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const date = req.query.date || new Date().toLocaleDateString('en-CA');
    // includeUntracked: this one report's headcount should match the rest of
    // the app (e.g. Home's employee count) — someone like the Founder, who
    // has a login but is deliberately never expected to punch, is still staff
    // and belongs in "Total Users". They're handled as their own `untracked`
    // case below: kept out of the Present/Absent pie and presence donut
    // (there is no "late" or "absent" for a day nobody asked them to work),
    // but still counted and still listed.
    const [ctx, cfg] = await Promise.all([loadAttendanceContext(req, date, date, { trackedOnly: true, includeUntracked: true }), orgConfig()]);
    const day = new Date(date);
    // Compare calendar dates as strings, not Date objects. `new Date('2026-08-13')`
    // is UTC midnight while ctx.today is local midnight, so east of Greenwich the
    // Date comparison made today itself look like the future and the whole report
    // came back empty. ISO date strings sort correctly and carry no zone.
    const todayStr = ctx.today.toLocaleDateString('en-CA');
    const isFuture = date > todayStr;
    const isToday = date === todayStr;
    const statusFilter = [].concat(req.query.status || []).filter(Boolean);

    const counts = { present: 0, onDuty: 0, paidLeave: 0, permission: 0, absent: 0, unpaidLeave: 0, holiday: 0, weekend: 0 };
    const presence = { in: 0, out: 0, yetToCheckIn: 0, notTracked: 0 };
    /* Where the people who ARE working are working from.
     *
     * Counted over everybody with a punch today, checked out or not: the
     * question "how many are working from home" is about the day, not about
     * who happens to be mid-session at the moment the page loads.
     *
     * `unknown` is its own count and is never folded into either side. A punch
     * the geofence could not place is not evidence of working from home, and
     * a dashboard that quietly rounded it into one column would be inventing
     * a number somebody might act on.
     *
     * And `notClassified` is kept apart from `unknown`, because they are not
     * the same failure and do not have the same answer. A row with NO mode was
     * punched before classification was switched on — nothing was ever
     * attempted, and tomorrow it resolves itself. A row marked 'unknown' WAS
     * attempted and could not be placed, which is the one worth acting on.
     * Folding them together told the whole company its desktops had no GPS on
     * the afternoon the feature was turned on. */
    const workMode = { office: 0, wfh: 0, unknown: 0, notClassified: 0 };
    let employees = [];

    /* Staff whose attendance is marked for them — Operations -> Attendance
     * Marking — cannot check in at all, so counting them as "yet to check in"
     * measures nothing but the marking not having been done yet, and puts
     * housekeeping at the top of a list HR reads as people who are late.
     * Marking them is the admin's job, not theirs.
     *
     * They stay in `employees`, so the export still carries them and their day
     * is still visible; they are only kept out of the presence donut and the
     * "Yet to check-in" drill-down.
     *
     * Employee Profiles need no handling here — loadAttendanceContext is asked
     * for trackedOnly, which already excludes anybody who is not a user. */
    const markedForThem = new Set((await pool.query(
      `SELECT DISTINCT employee_id FROM manual_attendance_assignments`)).rows.map(r => r.employee_id));

    for (const emp of ctx.employees) {
      if (!ctx.onRolls(emp, day)) continue;
      const att = ctx.attByKey.get(`${emp._id}|${date}`);
      const dayLeaves = ctx.leavesOn(emp._id, day);
      // Only consulted where an approved leave has not already answered — an
      // approved record always names the day ahead of an application for it.
      const pendingLeaves = dayLeaves.length ? [] : ctx.pendingLeavesOn(emp._id, day);
      const { leave: dayLeave, complementLeave } = resolveDayLeave(dayLeaves);
      const cls = classifyAttendanceDay({
        date: day, holMap: ctx.holMap, rules: ctx.rules,
        employee: emp,
        // A permission is hours off inside a working day, so when it sits
        // alongside a real leave the leave is what classifies the day.
        attStatus: att?.status,
        leave: dayLeave, complementLeave,
        onDuty: ctx.onDutyOn(emp._id, day),
        isFuture,
      });

      /* An absence is only settled once the day is over. On the current date
       * someone with no punch and no leave has not failed to attend yet — they
       * are still pending a check-in, so they stay out of the status pie and
       * show only in the presence donut. Past dates settle normally.
       *
       * The punch is what was missing from that test. Sweeping anybody marked
       * absent into 'pending' dropped them out of the pie entirely while the
       * donut beside it still counted their punch — which is how the two charts
       * came to disagree by exactly one person, with nothing on screen to say
       * which was right.
       *
       * On today, an 'absent' row means one of three different things:
       *   no punch          nothing has happened yet — still pending
       *   punched, still in  the day is in progress and has no verdict; they
       *                      are here, whatever a previous closed session left
       *                      in the status column
       *   punched and out    settled — they worked too few hours, and that is
       *                      a real absence even though the day is today
       */
      const kind = cls.kind === 'absent' && isToday
        ? (!att?.checkIn ? 'pending' : (att?.checkOut ? 'absent' : 'present'))
        : cls.kind;
      // A permission-only day classifies as 'paidLeave' (see resolveDayLeave's
      // comment) but is really its own, separate bucket for this report's
      // pie/legend/filter — not a day off, just a few hours out of a worked
      // day. `kind` itself stays 'paidLeave' below, unchanged, because the
      // workMode check further down keys off that exact value.
      const isPermissionOnly = kind === 'paidLeave' && dayLeave?.leaveType === 'permission';
      // includeUntracked (above) keeps someone like the Founder in this
      // report at all, but they still have no shift and no expectation to
      // punch — every single day would otherwise resolve to 'absent' here,
      // which is exactly the wrong number this report must never show for
      // them. Their own bucket, excluded from the pie the same way
      // 'pending'/'future' already are, so they're counted in Total Users
      // without ever being flagged late or absent.
      const untracked = emp.attendanceTracked === false;
      const bucketKind = untracked ? 'notTracked' : isPermissionOnly ? 'permission' : kind;
      if (bucketKind !== 'future' && bucketKind !== 'pending' && bucketKind !== 'notTracked') counts[bucketKind] = (counts[bucketKind] || 0) + 1;

      /* `notTracked` covers the whole donut for these people, not just the
       * yet-to-check-in slice: a housekeeper HR has marked present did not
       * punch either, so showing them as checked "out" would be just as wrong
       * as showing them as late. The donut answers who is at their desk right
       * now, and it cannot answer that for somebody who never punches. */
      const managed = markedForThem.has(emp._id);
      /* One presence answer, and the drill-down below now filters on this very
       * value rather than working it out again.
       *
       * They used to disagree. The tally skipped anyone whose day was already
       * explained — on leave, a holiday, a weekend — while the filter had no
       * such guard, so "Yet to check-in: 4" opened a list of 7: the 4 it meant
       * plus 3 people on approved leave it had deliberately not counted.
       *
       * A day off is not a missing punch. Somebody on leave — approved, or
       * applied for and still waiting — is Out, which is where they are, and
       * nobody is waiting on them to arrive. Holidays, weekends and on-duty
       * days are explained too, but on those a person is neither in nor out,
       * so they sit outside the donut entirely rather than inflating a slice. */
      const notAWorkingDay = kind === 'holiday' || kind === 'weekend' || kind === 'onDuty';
      // A permission is a couple of hours off inside a day that is otherwise
      // worked, so it never makes somebody Out — they are still expected, and
      // still owe a punch.
      const dayOff = !notAWorkingDay
        && [...dayLeaves, ...pendingLeaves].some(l => l.leaveType !== 'permission');
      const presenceKey = (managed || untracked) ? 'notTracked'
        : att?.checkIn && !att?.checkOut ? 'in'
        : att?.checkIn ? 'out'
        : dayOff ? 'out'
        : (kind === 'present' || kind === 'absent' || kind === 'pending') ? 'yetToCheckIn'
        : null;
      if (presenceKey) presence[presenceKey]++;

      /* Only somebody who actually punched can be placed. A person on leave is
       * not "working from home", and counting them there would double-count
       * them against the leave slice beside it. Also gated on kind === 'present'
       * now, to match exactly who counts.present counts: this tally used to
       * fire for anyone who had checked in at all, including someone who later
       * checked out too early and was settled 'absent' for the day — so this
       * donut's total and the Present/Absent pie's total disagreed by however
       * many people landed in that gap, same shape as the presenceKey bug this
       * function already fixed once (see the comment above).
       *
       * One deliberate exception: a permission-only day resolves to kind
       * 'paidLeave' (resolveDayLeave falls back to the permission row itself
       * when it's the only leave-table entry that day — see its own comment),
       * which would otherwise drop someone who took a 15-minute permission
       * and worked the rest of the day out of this donut entirely. A short
       * permission doesn't change where they worked from, so they still
       * belong here even though they don't belong in counts.present — this
       * reintroduces a small, now-understood gap between the two totals
       * rather than erasing these people from the "where did people work"
       * picture. */
      if (att?.checkIn && !managed && !untracked && (kind === 'present' || isPermissionOnly)) {
        const m = att.workMode;
        workMode[m === 'office' ? 'office'
          : m === 'wfh' ? 'wfh'
          : m ? 'unknown'          // attempted and failed — 'unknown', or whatever
          : 'notClassified']++;    // the org configured it to count as
      }

      // Hours are N/A, not zero, on a day nobody was expected to work and
      // nothing was punched — a full day of leave, a holiday, a weekend, or
      // (same reasoning) someone whose attendance isn't tracked at all.
      const hoursApply = !untracked && (!!att || kind === 'present' || kind === 'absent' || kind === 'pending');

      employees.push({
        _id: emp._id, firstName: emp.firstName, lastName: emp.lastName,
        employeeCode: emp.employeeCode, department: emp.department, exitDate: emp.exitDate,
        firstIn: att?.checkIn || null, lastOut: att?.checkOut || null,
        totalHours: hoursApply ? workedHoursOf(att, cfg) : null,
        statusKey: bucketKind,
        // The column names the actual leave records when there are any, and
        // falls back to the bucket label otherwise.
        status: dayLeaves.length ? leaveStatusText(dayLeaves)
          : pendingLeaves.length ? leaveStatusText(pendingLeaves, { pending: true })
          : (ATT_STATUS_LABEL[bucketKind] || null),
        presenceKey, shiftName: emp.shiftName || null,
        /* On the row too, so the list and the export can say where each
         * person worked rather than only how many did. Passed through
         * as-is now — the DB can store a real 'unknown' (classification
         * ran and genuinely couldn't place the punch) distinct from a bare
         * NULL (classification never ran at all), and the table's own
         * render logic already expects exactly that distinction. Forcing
         * null to the string 'unknown' here, as this used to do, is what
         * made every "never classified" row display identically to a
         * "tried and failed" one. */
        workMode: att?.checkIn ? (att.workMode || null) : null,
        // Named on the row so the export can say why this person has no punch,
        // rather than leaving a blank that reads as a missing check-in.
        attendanceMarkedByAdmin: managed,
      });
    }

    const totalUsers = employees.length;
    if (statusFilter.length) {
      /* One filter serving three questions. `status` already carried both the
       * day's classification and the presence bucket, so where-people-work
       * joins it rather than growing a fourth parameter the caller has to
       * know about — the keys do not collide. */
      employees = employees.filter(r => statusFilter.includes(r.statusKey)
        || statusFilter.includes(r.presenceKey)
        || (r.workMode && statusFilter.includes(r.workMode))
        || (statusFilter.includes('notClassified') && r.firstIn && !r.workMode));
    }
    employees = employees.filter(r => totalHoursMatches(req.query, r.totalHours));

    const byStatus = Object.entries(counts).map(([key, count]) => ({ key, label: ATT_STATUS_LABEL[key], count }));

    /* Whether these numbers mean anything yet. With classification off every
     * punch is unclassified, and a chart reading "Working from home: 0" would
     * state something the system does not know. The flag lets the screen say
     * so instead of drawing a confident zero. */
    const geoCfg = await geofenceConfig().catch(() => ({ classifyEnabled: false }));
    res.json({
      success: true, date, totalUsers, byStatus, presence, employees,
      workMode: { ...workMode, classifyEnabled: !!geoCfg.classifyEnabled },
    });
  } catch (err) { serverError(res, err); }
});

// Entry (Early | Late) and Exit (Early | Late) against each employee's shift,
// plus net hours vs the shift length — Zoho's Early/Late Check-in and
// Check-out. One row per employee per day in range, so "Not recorded" days
// are visible rather than silently dropped.
router.get('/attendance/early-late', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const start = req.query.startDate || new Date().toLocaleDateString('en-CA');
    const end = req.query.endDate || start;
    const [ctx, cfg] = await Promise.all([loadAttendanceContext(req, start, end, { trackedOnly: true }), orgConfig()]);
    const tz = cfg.tz;
    /* Whether the org measures overtime and deviation at all. The response has
     * always claimed to return this, but the name was only ever declared inside
     * a DIFFERENT route's handler — so the reference threw on the last line of
     * the try, after every row had been built, and the catch turned it into a
     * bare 500. The report was correct and unreachable. */
    const deviationTracked = cfg.policy?.allowOvertimeAndDeviation === true;
    const { firstCheckIn, lastCheckOut } = req.query;

    const data = [];
    for (const emp of ctx.employees) {
      const baseStartMin = shiftMinutes(emp.shiftStart);
      const shiftEndMin = shiftMinutes(emp.shiftEnd);
      const baseShiftHours = shiftHoursOf(emp.shiftStart, emp.shiftEnd);

      for (const d of ctx.days) {
        if (d > ctx.today || !ctx.onRolls(emp, d)) continue;
        const ymd = d.toLocaleDateString('en-CA');
        const dayLeaves = ctx.leavesOn(emp._id, d);
        const { leave: dayLeave, complementLeave } = resolveDayLeave(dayLeaves);
        const cls = classifyAttendanceDay({
          date: d, holMap: ctx.holMap, rules: ctx.rules,
          employee: emp,
          attStatus: ctx.attByKey.get(`${emp._id}|${ymd}`)?.status,
          leave: dayLeave, complementLeave,
          onDuty: ctx.onDutyOn(emp._id, d),
          isFuture: false,
        });
        // Non-working days have no shift to be early or late against.
        if (cls.kind === 'holiday' || cls.kind === 'weekend') continue;

        // A permission taken that day reduces what the day owes — it comes
        // off the expected hours below, same as it does everywhere else this
        // report counts a day's shortfall. It must NOT move the entry-late
        // boundary: this report's own job is the raw punch-versus-shift
        // delta ("Entry and exit deltas against each employee's shift"), and
        // a permission taken at 3pm has nothing to say about a 9:30 shift
        // start — shifting the boundary by its hours regardless of when it
        // fell used to turn a 64-minute-late arrival into "-00:04" the
        // moment any permission existed that day, whatever time it was for.
        const permHours = dayLeaves
          .filter(l => l.leaveType === 'permission')
          .reduce((s, l) => s + (parseFloat(l.hours) || 0), 0);
        const shiftHours = baseShiftHours - permHours;

        const att = ctx.attByKey.get(`${emp._id}|${ymd}`);
        const inMin = att?.checkIn ? clockMinutes(att.checkIn, tz) : null;
        const outMin = att?.checkOut ? clockMinutes(att.checkOut, tz) : null;
        const totalHours = workedHoursOf(att, cfg);

        const entryEarly = inMin !== null && baseStartMin !== null && inMin < baseStartMin ? baseStartMin - inMin : null;
        const entryLate = inMin !== null && baseStartMin !== null && inMin > baseStartMin ? inMin - baseStartMin : null;
        const exitEarly = outMin !== null && shiftEndMin !== null && outMin < shiftEndMin ? shiftEndMin - outMin : null;
        const exitLate = outMin !== null && shiftEndMin !== null && outMin > shiftEndMin ? outMin - shiftEndMin : null;

        if (!punchMatches(firstCheckIn, req.query.firstCheckInValue, inMin, entryEarly, entryLate)) continue;
        if (!punchMatches(lastCheckOut, req.query.lastCheckOutValue, outMin, exitEarly, exitLate)) continue;
        if (!totalHoursMatches(req.query, totalHours)) continue;

        data.push({
          _id: `${emp._id}|${ymd}`, employeeId: emp._id,
          firstName: emp.firstName, lastName: emp.lastName, employeeCode: emp.employeeCode,
          department: emp.department, exitDate: emp.exitDate, date: ymd,
          firstIn: att?.checkIn || null, lastOut: att?.checkOut || null,
          totalHours, entryEarly, entryLate, exitEarly, exitLate,
          // Net hours is worked-versus-expected, so it needs a finished day to
          // measure. Someone who has checked in but not out has worked an
          // unknown amount so far, and reporting that as a full shift's
          // shortfall — everyone mid-morning showing -08:30 — states a
          // deficit that has not happened. Both punches, or nothing.
          netMinutes: att?.checkIn && att?.checkOut && baseStartMin !== null && shiftEndMin !== null
            ? Math.round((totalHours - shiftHours) * 60)
            : null,
          shiftName: emp.shiftName || null,
        });
      }
    }
    res.json({ success: true, data, startDate: start, endDate: end, deviationTracked });
  } catch (err) {
    // A catch that says nothing is how a one-word bug survived in here: the
    // screen showed "An internal server error occurred" and the server kept
    // the reason to itself. Log it.
    logger.error({ err: err?.message, stack: err?.stack }, 'early-late report failed');
    serverError(res, err);
  }
});

// Employee × date calendar grid of attendance codes — Zoho's Employee
// Present/Absent Status. Same shape as Leave Tracker's Resource Availability
// but attendance-first (P/A dominate, leave codes layer on top).
router.get('/attendance/present-absent', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const now = new Date();
    const start = req.query.startDate || new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString('en-CA');
    const end = req.query.endDate || new Date(now.getFullYear(), now.getMonth() + 1, 0).toLocaleDateString('en-CA');
    const [ctx, cfg] = await Promise.all([loadAttendanceContext(req, start, end, { trackedOnly: true }), orgConfig()]);

    const todayYmd = ctx.today.toLocaleDateString('en-CA');

    // Two readings of the same grid. `days` carries the status code, `hours`
    // the time actually punched — null where there is no attendance row at
    // all, because hours don't apply to a day nobody recorded, whereas 00:00
    // means a day that was recorded and came to nothing.
    const data = ctx.employees.map(emp => {
      const shiftHours = shiftHoursOf(emp.shiftStart, emp.shiftEnd);
      const days = [], hours = [];

      for (const d of ctx.days) {
        if (!ctx.onRolls(emp, d)) { days.push('-'); hours.push(null); continue; }
        const ymd = d.toLocaleDateString('en-CA');
        const att = ctx.attByKey.get(`${emp._id}|${ymd}`);
        const dayLeaves = ctx.leavesOn(emp._id, d);
        const { leave: dayLeave, complementLeave } = resolveDayLeave(dayLeaves);
        const cls = classifyAttendanceDay({
          date: d, holMap: ctx.holMap, rules: ctx.rules,
          employee: emp,
          attStatus: att?.status,
          leave: dayLeave, complementLeave,
          onDuty: ctx.onDutyOn(emp._id, d),
          isFuture: ymd > todayYmd,
        });

        const worked = workedHoursOf(att, cfg);
        const permHours = dayLeaves
          .filter(l => l.leaveType === 'permission')
          .reduce((s, l) => s + (parseFloat(l.hours) || 0), 0);

        // A permission taken on a day that was also worked is not the whole
        // story of that day, so the cell tells both halves — the reference
        // splits it the same way ("0.06PM/0.94P", "00:30(PM)/07:30(P)").
        if (permHours > 0 && att?.checkIn) {
          const frac = Math.min(1, permHours / (shiftHours || 8));
          days.push(`${frac.toFixed(2)}PM/${(1 - frac).toFixed(2)}P`);
          hours.push(`${hhmm(permHours)}(PM)/${hhmm(worked)}(P)`);
        } else {
          days.push(cls.code);
          hours.push(att ? hhmm(worked) : null);
        }
      }

      return {
        _id: emp._id, firstName: emp.firstName, lastName: emp.lastName,
        employeeCode: emp.employeeCode, department: emp.department, exitDate: emp.exitDate,
        days, hours,
      };
    });

    const showTypes = (await leaveReportsConfig()).showLeaveTypes !== false;
    if (!showTypes) {
      // A parallel array, never a rewrite of `days`: the roll-ups weigh each
      // day by its real code, and collapsing LWP into L would move unpaid days
      // into the paid bucket.
      data.forEach(emp => { emp.displayDays = (emp.days || []).map(collapseLeaveCode); });
    }

    res.json({ success: true, data, showLeaveTypes: showTypes,
      dayLabels: ctx.days.map(d => d.toLocaleDateString('en-CA')), startDate: start, endDate: end });
  } catch (err) { serverError(res, err); }
});

/* One cell of the Present/Absent grid, explained.
 *
 * The grid has room for a code or a duration and nothing else, so a cell
 * reading "0.15PM/0.85P" can say a permission happened but never when it ran
 * or why. This answers that for a single employee-day: the punches, each
 * session, every leave record on the day with its own clock times, and the
 * on-duty hours if there were any.
 *
 * Deliberately a separate request rather than more fields on the grid: the
 * grid is employees × days, and hanging this much on every cell would carry a
 * month of detail nobody has asked to see yet. */
router.get('/attendance/present-absent/cell', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { employeeId, date } = req.query;
    if (!employeeId || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
      return res.status(400).json({ success: false, message: 'employeeId and a yyyy-mm-dd date are required' });
    }

    const empRes = await pool.query(
      `SELECT e.id AS "_id", e.first_name AS "firstName", e.last_name AS "lastName",
              e.employee_id AS "employeeCode", e.department,
              s.name AS "shiftName", s.start_time AS "shiftStart", s.end_time AS "shiftEnd"
         FROM employees e LEFT JOIN shifts s ON e.shift_id = s.id
        WHERE e.id = $1`,
      [employeeId]
    );
    const emp = empRes.rows[0];
    if (!emp) return res.status(404).json({ success: false, message: 'Employee not found' });

    const [attRes, sessRes, leaveRes, odRes, holRes, cal, cfg] = await Promise.all([
      pool.query(
        `SELECT check_in AS "checkIn", check_out AS "checkOut", working_hours AS "workingHours",
                status, late_minutes AS "lateMinutes", work_mode AS "workMode",
                check_in_location AS "checkInLocation"
           FROM attendance WHERE employee_id = $1 AND date = $2::date`,
        [employeeId, date]
      ),
      // Every stretch of the day, not just first-in/last-out — a day broken by
      // a permission is exactly the day this view exists to explain.
      pool.query(
        `SELECT check_in AS "checkIn", check_out AS "checkOut", session_hours AS "sessionHours"
           FROM attendance_sessions WHERE employee_id = $1 AND date = $2::date
          ORDER BY check_in`,
        [employeeId, date]
      ),
      // Pending records come too, flagged by their own status — a day can be
      // explained by an application nobody has approved yet, and hiding that
      // makes the cell look unexplained.
      pool.query(
        `SELECT leave_type AS "leaveType", status, is_half_day AS "isHalfDay",
                half_day_type AS "halfDayType", hours, reason,
                start_time AS "startTime", end_time AS "endTime",
                start_date::text AS "startYmd", end_date::text AS "endYmd"
           FROM leaves
          WHERE employee_id = $1 AND status IN ('approved', 'pending')
            AND start_date <= $2::date AND end_date >= $2::date
          ORDER BY (status <> 'approved'), leave_type`,
        [employeeId, date]
      ),
      pool.query(
        `SELECT request_type AS "requestType", unit, hours, reason,
                start_time AS "startTime", end_time AS "endTime"
           FROM on_duty_requests
          WHERE employee_id = $1 AND status = 'approved'
            AND start_date <= $2::date AND end_date >= $2::date`,
        [employeeId, date]
      ),
      pool.query(`SELECT name FROM holidays WHERE date = $1::date LIMIT 1`, [date]),
      loadHolidaysAndRulesRange(new Date(date), new Date(date)),
      orgConfig(),
    ]);

    const att = attRes.rows[0] || null;
    const approved = leaveRes.rows.filter(l => l.status === 'approved');
    const pending = leaveRes.rows.filter(l => l.status !== 'approved');
    const { leave: dayLeave, complementLeave } = resolveDayLeave(approved);
    const day = new Date(`${date}T00:00:00`);
    const todayYmd = new Date().toLocaleDateString('en-CA');

    // Same classifier the grid itself uses, so the detail can never name a
    // different day than the cell that opened it.
    const cls = classifyAttendanceDay({
      date: day, holMap: cal.holMap, rules: cal.rules,
      employee: emp,
      attStatus: att?.status,
      leave: dayLeave, complementLeave,
      onDuty: odRes.rows.find(o => o.unit !== 'hours') || null,
      isFuture: date > todayYmd,
    });

    const worked = workedHoursOf(att, cfg);
    const permissions = approved.filter(l => l.leaveType === 'permission');
    const permissionHours = permissions
      .reduce((s, l) => s + (parseFloat(l.hours) || 0), 0);

    /* Lateness against the deadline approved permission actually leaves, not
     * the bare shift start — the stored late_minutes may predate that rule.
     * See utils/lateness.js. Only recomputed when both the shift start and
     * the punch are known; otherwise the stored figure stands. */
    const checkInMins = att?.checkIn
      ? (() => {
          const t = new Date(att.checkIn).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: DEFAULT_TZ });
          return toMinutes(t);
        })()
      : null;
    const shiftStartMins = toMinutes(emp.shiftStart);
    const lateMinutes = (checkInMins !== null && shiftStartMins !== null)
      ? lateMinutesFor({ checkInMins, shiftStartMins, permissions })
      : (att?.lateMinutes ?? null);

    res.json({
      success: true,
      data: {
        date,
        employee: {
          _id: emp._id, firstName: emp.firstName, lastName: emp.lastName,
          employeeCode: emp.employeeCode, department: emp.department,
          shiftName: emp.shiftName, shiftStart: emp.shiftStart, shiftEnd: emp.shiftEnd,
        },
        code: cls.code,
        kind: cls.kind,
        holidayName: holRes.rows[0]?.name || null,
        attendance: att ? { ...att, lateMinutes } : null,
        sessions: sessRes.rows,
        leaves: approved,
        pendingLeaves: pending,
        onDuty: odRes.rows,
        workedHours: worked,
        permissionHours,
        shiftHours: shiftHoursOf(emp.shiftStart, emp.shiftEnd),
      },
    });
  } catch (err) { serverError(res, err); }
});

// Per-employee day-by-day presence ledger + a Day/Hour summary — Zoho's
// Presence Hours Break-up is a single-employee drilldown, not an
// all-employees aggregate. Payable hours = the shift length on any day the
// company pays for (worked, paid leave, holiday, weekend); 0 on absence and
// unpaid leave.
router.get('/attendance/hours-breakup', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { employeeId } = req.query;
    if (!employeeId) return res.status(400).json({ success: false, message: 'employeeId is required' });
    const now = new Date();
    const start = req.query.startDate || new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString('en-CA');
    const end = req.query.endDate || new Date().toLocaleDateString('en-CA');

    const empRes = await pool.query(
      `SELECT e.id AS "_id", e.first_name AS "firstName", e.last_name AS "lastName", e.department,
              e.employee_id AS "employeeCode", e.exit_date AS "exitDate", e.work_location_id AS "workLocationId", e.shift_id AS "shiftId", e.joining_date AS "joiningDate",
              ${EMP_IDENTITY_SQL},
              s.name AS "shiftName", s.start_time AS "shiftStart", s.end_time AS "shiftEnd"
         FROM employees e LEFT JOIN shifts s ON e.shift_id = s.id WHERE e.id = $1`,
      [employeeId]
    );
    const emp = empRes.rows[0];
    if (!emp) return res.status(404).json({ success: false, message: 'Employee not found' });

    const [attRes, leaveRes, cal] = await Promise.all([
      pool.query(
        `SELECT date::text AS date, check_in AS "checkIn", check_out AS "checkOut",
                working_hours AS "workingHours", status
           FROM attendance WHERE employee_id = $1 AND date >= $2::date AND date <= $3::date`,
        [employeeId, start, end]
      ),
      pool.query(
        `SELECT leave_type AS "leaveType", start_date::text AS "startYmd", end_date::text AS "endYmd",
                is_half_day AS "isHalfDay", half_day_type AS "halfDayType", hours
           FROM leaves WHERE employee_id = $1 AND status='approved' AND start_date <= $3::date AND end_date >= $2::date
          ORDER BY start_date, leave_type`,
        [employeeId, start, end]
      ),
      loadHolidaysAndRulesRange(new Date(start), new Date(end)),
    ]);

    // The Status column names the holiday, not the category — the reference
    // reads "India Independence Day", not "Holidays". holMap only carries the
    // type (it drives whether the office closes), so the names come separately.
    const [holNameRes, odRes] = await Promise.all([
      pool.query(
        `SELECT date::text AS ymd, name FROM holidays WHERE date >= $1::date AND date <= $2::date`,
        [start, end]
      ),
      // Whole-day on-duty only; an hours request sits inside a normal day.
      pool.query(
        `SELECT start_date::text AS "startYmd", end_date::text AS "endYmd", request_type AS "requestType"
           FROM on_duty_requests
          WHERE employee_id = $1 AND status = 'approved' AND unit = 'days'
            AND start_date <= $3::date AND end_date >= $2::date`,
        [employeeId, start, end]
      ),
    ]);
    const holNames = new Map(holNameRes.rows.map(r => [r.ymd, r.name]));
    const onDutyOnDay = ymd => odRes.rows.find(o => ymd >= o.startYmd && ymd <= o.endYmd);

    const cfg = await orgConfig();
    const attByDate = new Map(attRes.rows.map(r => [r.date, r]));
    // Match leaves on the calendar date as a string. Comparing Date objects
    // dropped every single-day leave east of Greenwich, which is why a day of
    // casual leave was reading as an absence here.
    const leaves = leaveRes.rows;
    const leavesOnDay = ymd => leaves.filter(l => ymd >= l.startYmd && ymd <= l.endYmd);
    // What a paid day is worth, per the org's expected-hours policy.
    const shiftHours = expectedDayHours(emp, cfg);
    const todayYmd = new Date().toLocaleDateString('en-CA');

    const summaryDays = { payableDays: 0, present: 0, onDuty: 0, paidLeave: 0, holiday: 0, weekend: 0, absent: 0, unpaidLeave: 0 };
    const rows = [];
    const endD = new Date(end);
    for (const d = new Date(start); d <= endD; d.setDate(d.getDate() + 1)) {
      const day = new Date(d);
      if (emp.joiningDate && new Date(emp.joiningDate) > day) continue;
      if (emp.exitDate && new Date(emp.exitDate) < day) continue;
      const ymd = day.toLocaleDateString('en-CA');
      const att = attByDate.get(ymd);
      const dayLeaves = leavesOnDay(ymd);
      const { leave: dayLeave, complementLeave } = resolveDayLeave(dayLeaves);
      // Classify the day on its own terms first. A holiday or a weekend is
      // known in advance and is paid whether or not it has happened yet, so
      // "future" is not asked here — it only decides what an ordinary working
      // day means.
      const cls = classifyAttendanceDay({
        date: day, holMap: cal.holMap, rules: cal.rules,
        employee: emp,
        attStatus: att?.status,
        leave: dayLeave, complementLeave,
        onDuty: onDutyOnDay(ymd),
        isFuture: false,
      });

      // A working day still to come is not an absence — nobody has failed to
      // attend yet. The reference shows it as a row with no status and nothing
      // payable, and leaves it out of every count. Same for today.
      const pending = ymd >= todayYmd && cls.kind === 'absent';
      const kind = pending ? null : cls.kind;

      // On Duty is worked time, so it is payable like a present day.
      const paidOff = paidOffKinds(cfg);
      const isPayable = kind === 'present' || kind === 'onDuty' || paidOff.has(kind);
      if (kind) summaryDays[kind] = (summaryDays[kind] || 0) + 1;
      if (isPayable) summaryDays.payableDays += 1;

      rows.push({
        date: ymd, firstIn: att?.checkIn || null, lastOut: att?.checkOut || null,
        totalHours: workedHoursOf(att, cfg),
        payableHours: isPayable ? shiftHours : 0,
        // "Hours within this period are tracked separately for pay
        // calculations" — reported, not deducted from anything. It is a
        // premium band, and what a company pays for it is a payroll decision
        // this report has no business making.
        lateNightHours: parseFloat(
          (lateNightMinutes(att?.checkIn, att?.checkOut, cfg?.policy?.lateNightHours) / 60).toFixed(2)),
        statusKey: kind,
        // Name the actual thing: the leave records if there are any, else the
        // holiday's own name, else the bucket label.
        status: dayLeaves.length ? leaveStatusText(dayLeaves)
          : kind === 'holiday' ? (holNames.get(ymd) || ATT_STATUS_LABEL.holiday)
          : (kind ? ATT_STATUS_LABEL[kind] : null),
        code: cls.code,
        shiftName: emp.shiftName || null,
      });
    }

    const filtered = rows.filter(r => totalHoursMatches(req.query, r.totalHours));
    // Hour summary is the day summary × the shift length — this app has no
    // per-category hour tracking, so the shift is the only honest basis.
    const summaryHours = Object.fromEntries(Object.entries(summaryDays).map(([k, v]) => [k, parseFloat((v * shiftHours).toFixed(2))]));
    // Every other figure is a day count scaled by the shift length, which
    // makes them expectations rather than measurements. Total Hours is the
    // one real number here: what the employee actually clocked. Without it
    // the Hour tab shows only what was owed, never what was worked.
    summaryHours.totalHours = parseFloat(
      filtered.reduce((s, r) => s + (Number(r.totalHours) || 0), 0).toFixed(2)
    );

    res.json({ success: true, employee: emp, data: filtered, summaryDays, summaryHours, shiftHours, startDate: start, endDate: end });
  } catch (err) { serverError(res, err); }
});

// Grouped payroll summary per employee — Payable / Expected / Worked / Paid
// Off / Unpaid Off, in Day or Hour mode, matching Zoho's Attendance Data for
// Payroll. `simple=true` collapses it to the headline columns only.
// On Duty is always 0 (that leave type isn't modelled yet) and hour figures
// are day figures × the employee's shift length, since this app tracks no
// per-category hour totals.
router.get('/attendance/payroll-export', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const now = new Date();
    const start = req.query.startDate || new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString('en-CA');
    const end = req.query.endDate || new Date().toLocaleDateString('en-CA');
    const unit = req.query.unit === 'hour' ? 'hour' : 'day';
    const simple = req.query.simple === 'true';
    const [ctx, cfg] = await Promise.all([loadAttendanceContext(req, start, end), orgConfig()]);

    const todayYmd = ctx.today.toLocaleDateString('en-CA');

    const paidOff = paidOffKinds(cfg);

    // "Expected Payable Days" can be pinned to a fixed number per calendar
    // month (Settings -> Attendance Policy -> Pay days / hours calculation)
    // instead of following the calendar — some orgs plan around a flat
    // "26-day month" regardless of how many weekends/holidays it actually
    // has. Only takes effect when the range IS exactly one calendar month;
    // a custom or multi-month range has no single "standard month" to apply
    // it to, so it falls back to the real calendar count either way. This
    // changes only what THIS REPORT shows — Payroll Run's own proration
    // still runs on the real working days in the month, untouched by it.
    const isFullMonthRange = (() => {
      const s = new Date(`${start}T00:00:00`);
      const monthEnd = new Date(s.getFullYear(), s.getMonth() + 1, 0).toLocaleDateString('en-CA');
      return s.getDate() === 1 && end === monthEnd;
    })();
    const payableDaysOverride = isFullMonthRange ? Number(cfg.policy?.payDays?.expectedPayableDaysOverride) : NaN;
    const hasPayableDaysOverride = Number.isFinite(payableDaysOverride) && payableDaysOverride > 0;

    const data = ctx.employees.map(emp => {
      const shiftHours = expectedDayHours(emp, cfg);
      const c = { present: 0, onDuty: 0, paidLeave: 0, holiday: 0, weekend: 0, absent: 0, unpaidLeave: 0 };
      let totalWorkedHours = 0;
      // The two "Expected" figures come from the calendar, not from the
      // outcome: every day on rolls could be paid, and every one of those that
      // is neither a weekend nor a holiday is a day work was expected. Adding
      // up the outcome columns instead — as this did — made them shrink
      // whenever a day had not been settled yet.
      let expectedPayableDays = 0;
      let expectedWorkingDays = 0;
      let onRollsCount = 0;

      for (const d of ctx.days) {
        if (!ctx.onRolls(emp, d)) continue;
        onRollsCount += 1;
        const ymd = d.toLocaleDateString('en-CA');
        const att = ctx.attByKey.get(`${emp._id}|${ymd}`);
        const { leave: dayLeave, complementLeave } = resolveDayLeave(ctx.leavesOn(emp._id, d));
        const cls = classifyAttendanceDay({
          date: d, holMap: ctx.holMap, rules: ctx.rules,
          employee: emp,
          attStatus: att?.status, leave: dayLeave, complementLeave,
          onDuty: ctx.onDutyOn(emp._id, d), isFuture: false,
        });

        // A day only counts towards what could be paid if the policy pays for
        // its kind. With Weekends unticked, a Sunday is expected of nobody and
        // payable to nobody.
        if (cls.kind === 'present' || cls.kind === 'onDuty' || cls.kind === 'absent'
            || cls.kind === 'unpaidLeave' || paidOff.has(cls.kind)) {
          expectedPayableDays += 1;
        }
        if (cls.kind !== 'weekend' && cls.kind !== 'holiday') expectedWorkingDays += 1;

        // A working day still to come is not an absence, so it counts towards
        // what was expected but towards none of the outcomes.
        const pending = ymd >= todayYmd && cls.kind === 'absent';
        if (!pending) c[cls.kind] = (c[cls.kind] || 0) + 1;
        totalWorkedHours += workedHoursOf(att, cfg);
      }

      // Someone who joined or left partway through the month was never going
      // to be worth the full standard figure — scaled by how much of the
      // range they were actually on rolls for, the same way a partial
      // month's pay is scaled everywhere else in this system.
      if (hasPayableDaysOverride && ctx.days.length > 0) {
        expectedPayableDays = round2(payableDaysOverride * onRollsCount / ctx.days.length);
      }

      // Each column is headed "paid", so a kind the policy does not pay for
      // reads zero rather than reporting days that earn nothing as paid.
      const paidLeaveDays = paidOff.has('paidLeave') ? c.paidLeave : 0;
      const paidHolidayDays = paidOff.has('holiday') ? c.holiday : 0;
      const paidWeekendDays = paidOff.has('weekend') ? c.weekend : 0;

      const workedTotal = c.present + c.onDuty;
      const paidOffTotal = paidLeaveDays + paidHolidayDays + paidWeekendDays;
      const unpaidTotal = c.unpaidLeave + c.absent;
      const payableTotal = workedTotal + paidOffTotal;

      const days = {
        expectedPayableDays, payableWorked: workedTotal, payablePaidOff: paidOffTotal, payableTotal,
        expectedWorkingDays, workedPresent: c.present, workedOnDuty: c.onDuty, workedTotal,
        paidLeave: paidLeaveDays, paidHolidays: paidHolidayDays, paidWeekend: paidWeekendDays, paidOffTotal,
        unpaidLeave: c.unpaidLeave, unpaidAbsent: c.absent, unpaidTotal,
      };
      const scaled = unit === 'hour'
        ? Object.fromEntries(Object.entries(days).map(([k, v]) => [k, parseFloat((v * shiftHours).toFixed(2))]))
        : days;

      return {
        _id: emp._id, firstName: emp.firstName, lastName: emp.lastName,
        employeeCode: emp.employeeCode, department: emp.department, exitDate: emp.exitDate,
        totalWorkedHours: parseFloat(totalWorkedHours.toFixed(2)), shiftHours, ...scaled,
      };
    });

    res.json({ success: true, data, unit, simple, startDate: start, endDate: end });
  } catch (err) { serverError(res, err); }
});

// Day-by-day grid showing BOTH the rostered shift and the resulting status
// per date, over an arbitrary range — Zoho's Muster Roll pairs the two under
// each date rather than showing status alone.
router.get('/attendance/muster-roll', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const now = new Date();
    const start = req.query.startDate || new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString('en-CA');
    const end = req.query.endDate || new Date(now.getFullYear(), now.getMonth() + 1, 0).toLocaleDateString('en-CA');
    const [ctx, cfg] = await Promise.all([loadAttendanceContext(req, start, end, { trackedOnly: true }), orgConfig()]);

    const todayYmd = ctx.today.toLocaleDateString('en-CA');

    // Each cell carries the rostered shift, the status code for the Day view,
    // and the time actually punched for the Hour view — null where there is no
    // attendance row at all, because hours do not apply to a day nobody
    // recorded, whereas 00:00 means recorded and came to nothing.
    const data = ctx.employees.map(emp => {
      const shiftHours = shiftHoursOf(emp.shiftStart, emp.shiftEnd);
      return {
        _id: emp._id, firstName: emp.firstName, lastName: emp.lastName,
        employeeCode: emp.employeeCode, department: emp.department, exitDate: emp.exitDate,
        shiftName: emp.shiftName || null,
        days: ctx.days.map(d => {
          if (!ctx.onRolls(emp, d)) return { shift: null, code: '-', hours: null };
          const ymd = d.toLocaleDateString('en-CA');
          const att = ctx.attByKey.get(`${emp._id}|${ymd}`);
          const dayLeaves = ctx.leavesOn(emp._id, d);
          const { leave: dayLeave, complementLeave } = resolveDayLeave(dayLeaves);
          const cls = classifyAttendanceDay({
            date: d, holMap: ctx.holMap, rules: ctx.rules,
            employee: emp,
            attStatus: att?.status,
            leave: dayLeave, complementLeave,
            onDuty: ctx.onDutyOn(emp._id, d),
            isFuture: ymd > todayYmd,
            isToday: ymd === todayYmd,
          });

          const worked = workedHoursOf(att, cfg);
          const permHours = dayLeaves
            .filter(l => l.leaveType === 'permission')
            .reduce((s, l) => s + (parseFloat(l.hours) || 0), 0);

          // A permission on a day that was also worked is two things at once,
          // and the cell says both — as it does on Present/Absent Status.
          if (permHours > 0 && att?.checkIn) {
            const frac = Math.min(1, permHours / (shiftHours || 8));
            return {
              shift: emp.shiftName || null,
              code: `${frac.toFixed(2)}PM/${(1 - frac).toFixed(2)}P`,
              hours: `${hhmm(permHours)}(PM)/${hhmm(worked)}(P)`,
            };
          }
          return { shift: emp.shiftName || null, code: cls.code, hours: att ? hhmm(worked) : null };
        }),
      };
    });

    const showTypes = (await leaveReportsConfig()).showLeaveTypes !== false;
    if (!showTypes) {
      // Beside the real code, never instead of it — same reason as the grid.
      data.forEach(emp => emp.days.forEach(d => { d.displayCode = collapseLeaveCode(d.code); }));
    }

    res.json({ success: true, data, showLeaveTypes: showTypes,
      dayLabels: ctx.days.map(d => d.toLocaleDateString('en-CA')), startDate: start, endDate: end });
  } catch (err) { serverError(res, err); }
});

// Unbroken runs of absence per employee. Absence is derived here exactly as it
// is everywhere else — a working day with no punch and no leave — rather than
// read from a stored status. This used to select attendance rows with
// status='absent', and since nothing in this system ever writes such a row the
// report was permanently empty.
//
// A run is broken by any day that is not an absence, non-working days
// included: a weekend between two absences ends the first run and starts a
// second rather than joining them, which is what the reference does.
router.get('/attendance/consecutive-absences', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const start = req.query.startDate || new Date(new Date().setDate(1)).toLocaleDateString('en-CA');
    const end = req.query.endDate || new Date().toLocaleDateString('en-CA');
    // "Absent consecutively for more than N days" — the threshold is exclusive,
    // as in the reference, so N=3 lists runs of 4 and up.
    /* `parseInt(x) || 3` cannot express zero: parseInt('0') is 0, which is
     * falsy, so asking for every run however short silently became a run of
     * four. Nothing could request a threshold below 1, and the screen's own
     * field could not either. */
    const asked = parseInt(req.query.minDays, 10);
    const minDays = Number.isFinite(asked) && asked >= 0 ? asked : 3;
    const ctx = await loadAttendanceContext(req, start, end, { trackedOnly: true });
    const todayYmd = ctx.today.toLocaleDateString('en-CA');

    const data = [];
    for (const emp of ctx.employees) {
      let run = null;
      const close = () => {
        if (run && run.count > minDays) {
          data.push({
            _id: emp._id, firstName: emp.firstName, lastName: emp.lastName,
            department: emp.department, employeeCode: emp.employeeCode, exitDate: emp.exitDate,
            startDate: run.startDate, endDate: run.endDate, count: run.count,
          });
        }
        run = null;
      };

      for (const d of ctx.days) {
        const ymd = d.toLocaleDateString('en-CA');
        if (!ctx.onRolls(emp, d)) { close(); continue; }
        const dayLeaves = ctx.leavesOn(emp._id, d);
        const { leave: dayLeave, complementLeave } = resolveDayLeave(dayLeaves);
        const cls = classifyAttendanceDay({
          date: d, holMap: ctx.holMap, rules: ctx.rules,
          employee: emp,
          attStatus: ctx.attByKey.get(`${emp._id}|${ymd}`)?.status,
          leave: dayLeave, complementLeave,
          onDuty: ctx.onDutyOn(emp._id, d),
          isFuture: false,
        });
        // A working day still to come is not an absence yet, and neither is
        // today — nobody has failed to attend until the day is over.
        const absent = cls.kind === 'absent' && ymd < todayYmd;
        if (!absent) { close(); continue; }
        if (run) { run.endDate = ymd; run.count += 1; }
        else run = { startDate: ymd, endDate: ymd, count: 1 };
      }
      close();
    }

    res.json({ success: true, data, minDays, startDate: start, endDate: end });
  } catch (err) { serverError(res, err); }
});

// A running hour ledger per employee, as in the reference: what the period
// owed, what it paid for, and the balance that carries in and out.
//
//   Expected Hours = every day the employee was on rolls x their shift length
//   Payable Hours  = per day, the greater of the hours actually clocked and
//                    the shift length on a day paid without work (leave,
//                    holiday, weekend); nothing on an absence
//   Balance Hours  = Previous Balance + Payable - Expected
//
// Payable has to be the real punch, not a flat shift length per worked day.
// A flat length pays exactly what the day owes, so the balance could only ever
// sit at zero or fall — and banking overtime is the whole point of it. The
// reference agrees: its system account, absent all fortnight bar four
// non-working days, shows payable 32:00 on a 112:00 expectation, which is
// four days of credit and no worked hours at all.
//
// Expected counts every day rather than only working days, matching Attendance
// Data for Payroll's Expected Payable column — the two reports would otherwise
// disagree about the same period.
//
// This system stores no carried-forward hour bank, so Previous Balance is the
// same Payable - Expected sum run from that employee's first attendance record
// up to the day before the period. It is therefore derived from our own
// attendance rather than migrated from anywhere, and will not match a balance
// accumulated in another system.
router.get('/attendance/expected-vs-worked', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const start = req.query.startDate || new Date(new Date().setDate(1)).toLocaleDateString('en-CA');
    const end = req.query.endDate || new Date().toLocaleDateString('en-CA');

    // How far back the ledger runs, per employee: each one's history begins at
    // their own first attendance record.
    //
    // Neither the joining date nor a company-wide earliest record works here.
    // Before a person has any attendance at all there is no evidence about
    // them either way, and counting those days as absences fabricates a
    // deficit — with a global start, one stray record belonging to a colleague
    // put everybody else on the hook for every day since.
    const firstRes = await pool.query(
      `SELECT employee_id, MIN(date)::text AS "first" FROM attendance GROUP BY employee_id`
    );
    const firstSeen = new Map(firstRes.rows.map(r => [r.employee_id, r.first]));
    const earliest = firstRes.rows.reduce((min, r) => (!min || r.first < min ? r.first : min), null);
    const ledgerStart = earliest && earliest < start ? earliest : start;

    const [ctx, cfg] = await Promise.all([loadAttendanceContext(req, ledgerStart, end, { trackedOnly: true }), orgConfig()]);
    const todayYmd = ctx.today.toLocaleDateString('en-CA');
    const PAID_OFF = paidOffKinds(cfg);
    // The switch on Attendance Policy that decides whether extra and deficit
    // time are measured at all.
    const deviationTracked = cfg.policy?.allowOvertimeAndDeviation === true;

    // Narrows to one person's row rather than the whole org's — the request
    // is already role-scoped by loadAttendanceContext above (a manager only
    // ever sees their own reportees in ctx.employees), so this can only ever
    // narrow further, never widen who a caller is allowed to see.
    const employees = req.query.employeeId
      ? ctx.employees.filter(e => e._id === req.query.employeeId)
      : ctx.employees;

    const data = employees.map(emp => {
      const shiftHours = expectedDayHours(emp, cfg);
      // Nothing recorded for this person ever: their history is unknown, not
      // zero, so the ledger opens at the period itself.
      const since = firstSeen.get(emp._id) || start;
      let expected = 0, payable = 0;
      // What the LEDGER owes: every day on the rolls, as the reference's own
      // ledger does (Jan = 31 x 8h = 248:00). `expected` above is only what the
      // Expected Hours column shows (working days). The balance must be paid
      // against the same days it is owed on: payable includes the flat credit
      // for a paid weekly off / holiday, so subtracting only working-day hours
      // would bank that credit as phantom overtime and carry it forward.
      let ledgerExpected = 0;
      // The report's own "Worked Hours" column: the literal logged duration on
      // Present days only, uncapped. Kept apart from `payable` above, which
      // still feeds Paid/Balance/Previous Balance for the per-employee ledger
      // view (Ops → employee → Expected vs Worked) — that figure means "hours
      // the org owes pay for", on purpose including a flat shift credit for a
      // paid weekly off or holiday even though nothing was clocked, and that
      // meaning must not change here.
      let actualWorked = 0;
      /* Everything before this period, kept PER MONTH rather than as one
       * total. The opening balance is a running figure that is floored at
       * each month's close (see below), and a floor cannot be applied to a
       * sum after the fact — it has to be applied as the months go by. */
      const priorMonths = new Map();
      // Kept apart from the balance on purpose. A balance nets them off, so
      // three hours short on Monday and three hours over on Tuesday reads as a
      // quiet zero — which is exactly the pattern somebody would want to see.
      let overtime = 0, deficit = 0;

      for (const d of ctx.days) {
        if (!ctx.onRolls(emp, d)) continue;
        const ymd = d.toLocaleDateString('en-CA');
        if (ymd < since) continue;
        // A day that has not happened yet owes nothing and pays nothing.
        if (ymd > todayYmd) continue;
        const att = ctx.attByKey.get(`${emp._id}|${ymd}`);
        const dayLeaves = ctx.leavesOn(emp._id, d);
        const { leave: dayLeave, complementLeave } = resolveDayLeave(dayLeaves);
        const cls = classifyAttendanceDay({
          date: d, holMap: ctx.holMap, rules: ctx.rules,
          employee: emp,
          attStatus: att?.status,
          leave: dayLeave, complementLeave,
          onDuty: ctx.onDutyOn(emp._id, d),
          isFuture: false,
        });

        // Payable is the hours actually clocked, or the shift length on a day
        // the company pays for without work — whichever is greater.
        //
        // Counting a worked day as a flat shift length instead, as this did,
        // made the balance incapable of ever rising: every day paid exactly
        // what it owed or less, so the ledger could only sit at zero or fall.
        // Overtime is precisely what a balance like this is meant to bank, and
        // it only appears if the real punch is what counts.
        const worked = workedHoursOf(att, cfg);
        const credit = PAID_OFF.has(cls.kind) ? shiftHours : 0;
        const dayPayable = Math.max(worked, credit);
        // Expected Hours counts working days only. A weekly off or public
        // holiday is not owed, even on the kind this org still pays for —
        // that credit lands in payable, not in what was expected of the day.
        const isWorkingDay = cls.kind !== 'holiday' && cls.kind !== 'weekend';

        if (ymd < start) {
          const key = ymd.slice(0, 7);
          const bucket = priorMonths.get(key) || { expected: 0, payable: 0 };
          bucket.expected += shiftHours;
          bucket.payable += dayPayable;
          priorMonths.set(key, bucket);
        } else {
          ledgerExpected += shiftHours;
          if (isWorkingDay) {
            expected += shiftHours;
            overtime += Math.max(0, dayPayable - shiftHours);
            deficit += Math.max(0, shiftHours - dayPayable);
          }
          payable += dayPayable;
          // Present only — a weekly off/holiday/paid leave day is 0 here even
          // when `payable` above counts it, and a long day is counted in full
          // rather than clipped to the configured maximum.
          if (cls.kind === 'present') actualWorked += workedHoursOf(att, cfg, { cap: false });
        }
      }

      const round = n => parseFloat(n.toFixed(2));

      /* THE LEDGER RULE.
       *
       * This was `payable - expected`, carried forward without a floor, so a
       * month somebody worked less than their shift became a debt that never
       * went away: January short by 150 hours still dragged September down,
       * and the screen read -129:-2 where the reference read +31:02 for the
       * same person.
       *
       * That is not how an hours balance works. Overtime BANKS; a shortfall
       * is simply not paid, and the ledger reopens at zero. So the balance is
       * floored at each close, and because a floor cannot be applied to a sum
       * after the fact, the opening balance is folded month by month.
       *
       *   paid    = min(payable, expected)   what the period actually pays
       *   balance = max(0, opening + payable - expected)
       *
       * Verified against the reference's own ledger for one employee across
       * nine months: Jan 97:14 worked against 248:00 expected closes at 00:00
       * rather than -150:46, and every later month then agrees to the minute. */
      let previousBalance = 0;
      for (const key of [...priorMonths.keys()].sort()) {
        const b = priorMonths.get(key);
        previousBalance = Math.max(0, previousBalance + b.payable - b.expected);
      }
      previousBalance = round(previousBalance);

      /* Paid is what the period hands over: the hours worked, capped at the
       * hours owed. A period still running has paid nothing yet — payroll has
       * not processed it — which is why the current month reads 00:00 rather
       * than a figure that will change tomorrow. */
      const periodClosed = end < todayYmd;
      const paidHours = periodClosed ? Math.min(payable, ledgerExpected) : 0;

      return {
        _id: emp._id, firstName: emp.firstName, lastName: emp.lastName, department: emp.department,
        employeeCode: emp.employeeCode, exitDate: emp.exitDate, shiftName: emp.shiftName,
        previousBalance,
        expectedHours: round(expected),
        payableHours: round(payable),
        actualWorkedHours: round(actualWorked),
        paidHours: round(paidHours),
        /* No manual adjustment facility exists, so this is always zero. It is
         * reported rather than omitted because the column is part of the
         * ledger's arithmetic, and a missing column reads as a missing term. */
        adjustmentHours: 0,
        balanceHours: round(Math.max(0, previousBalance + payable - ledgerExpected)),
        // "Allow overtime and deviation" off means the organization does not
        // measure this. Null rather than zero — not measured and worked their
        // hours exactly are different facts, and a column of zeros would claim
        // the second.
        overtimeHours: deviationTracked ? round(overtime) : null,
        deficitHours: deviationTracked ? round(deficit) : null,
      };
    });

    res.json({ success: true, data, startDate: start, endDate: end });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
// Exposed so routes/external.js can build the attendance-summary endpoint on
// the exact same holiday/weekend resolution leave/payroll-export uses,
// rather than a second copy of the same range-merging logic.
module.exports.loadHolidaysAndRulesRange = loadHolidaysAndRulesRange;
