const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { isFullAccess, reportsScope } = require('../utils/roles');
const { approvalLevelsJson } = require('../utils/leaveApproval');
const { serverError } = require('../utils/serverError');
const { DEFAULT_TZ } = require('../utils/timezone');
router.use(protect);

/* ── What the approval queue shows ─────────────────────────────────────────
 *  Pending queues are NOT filtered by month.
 *
 *  They were, briefly, with a Backlog tab beside them holding what fell
 *  behind. The years of unactioned requests the Zoho import brought over have
 *  since been settled, so there is nothing to hide any more — and filtering
 *  with no backlog tab to catch the remainder would make anything that slips
 *  past its month vanish silently, which is worse than the clutter it was
 *  meant to remove. A queue you cannot see is a queue nobody clears.
 *
 *  Soft-deleted employees are still excluded everywhere. Employment status is
 *  filtered only on Approved / Rejected, which are reports rather than work.
 * ───────────────────────────────────────────────────────────────────────── */
// Hierarchy approval chain as JSON for the timeline, per request type/table.
const LEAVE_LEVELS_JSON = approvalLevelsJson('leave', 'l');
const REG_LEVELS_JSON   = approvalLevelsJson('regularization', 'r');
const COMPOFF_LEVELS_JSON = approvalLevelsJson('comp_off', 'c');
const WFH_LEVELS_JSON   = approvalLevelsJson('wfh', 'w');
const OD_LEVELS_JSON    = approvalLevelsJson('on_duty', 'o');

router.get('/pending', authorize('admin', 'director', 'hr_admin', 'manager', 'team_incharge'), async (req, res) => {
  try {
    const userId = req.user._id;
    // Full-access (Super Admin / HR) sees the entire org's pending queue;
    // everyone else sees pending leaves where they are an assigned approver of a
    // still-pending hierarchy level. canAct mirrors that (the per-level
    // "top not first" gate is enforced at action time).
    const full = isFullAccess(req.user.role);

    /* The Approved/Rejected history respects the month switcher in the UI;
     * the five pending queues below never do (see the comment there) — a
     * request that's still pending is live work regardless of what month
     * happens to be showing in the history tabs beside it. Defaults to the
     * current month so a plain GET with no params behaves exactly as it
     * always has.
     *
     * Scoped by each request's OWN date (confirmed business rule), the same
     * definition /approvals/summary uses for its tiles, so the two always
     * agree. This page briefly scoped Approved/Rejected by approved_at
     * instead (when it was decided, not what it was for) — that read as a
     * bug from the list side: a request for one month, decided in another,
     * showed up under the wrong month's history. Reverted back to the
     * request's own date, which is what both the tile and the list below it
     * use again now. */
    const now = new Date();
    const qMonth = parseInt(req.query.month, 10);
    const qYear = parseInt(req.query.year, 10);
    const histMonth = Number.isInteger(qMonth) && qMonth >= 1 && qMonth <= 12 ? qMonth : now.getMonth() + 1;
    const histYear = Number.isInteger(qYear) ? qYear : now.getFullYear();

    /* Every one of these joins employees and none of them excluded a
     * soft-deleted one, so `e.deleted_at IS NULL` now appears on all of them.
     *
     * Employment status is filtered only on the Approved / Rejected query.
     * A PENDING request from somebody who has left is still work to clear,
     * and hiding it would leave it pending for ever; a finished one is a
     * report, and last year's leave for people who have gone does not
     * belong on this month's. */
    // Order here must match the order of the queries below, exactly.
    const [leavesRes, regRes, wfhRes, onDutyRes, compOffRes, approvedLeavesRes,
           approvedRegRes, approvedWfhRes, approvedOnDutyRes, approvedCompOffRes] = await Promise.all([
      pool.query(`
        SELECT l.id as "_id", l.leave_type as "leaveType", TO_CHAR(l.start_date, 'YYYY-MM-DD') as "startDate", TO_CHAR(l.end_date, 'YYYY-MM-DD') as "endDate",
               l.total_days as "totalDays", l.hours, l.start_time as "startTime", l.end_time as "endTime",
               l.reason, l.status, l.is_half_day as "isHalfDay", l.half_day_type as "halfDayType", l.created_at as "createdAt",
               json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                 'department', e.department, 'employeeId', e.employee_id) as employee,
               ${LEAVE_LEVELS_JSON} as "approvalLevels",
               ($2::boolean OR EXISTS (
                  SELECT 1 FROM approval_levels x
                   WHERE x.request_type = 'leave' AND x.request_id = l.id AND x.approver_id = $1 AND x.status = 'pending'
               )) as "canAct"
        FROM leaves l
        JOIN employees e ON l.employee_id = e.id
        WHERE l.status = 'pending'
          AND e.deleted_at IS NULL
          AND ($2::boolean OR EXISTS (
               SELECT 1 FROM approval_levels x
                WHERE x.request_type = 'leave' AND x.request_id = l.id AND x.approver_id = $1 AND x.status = 'pending'
          ))
        ORDER BY l.created_at DESC
      `, [userId, full]),

      // Regularizations now flow through the same hierarchy engine as leaves.
      pool.query(`
        SELECT r.id as "_id", r.date, r.check_in as "checkIn", r.check_out as "checkOut",
               CASE WHEN r.check_in IS NOT NULL AND r.check_out IS NOT NULL AND r.check_out > r.check_in
                    THEN ROUND(EXTRACT(EPOCH FROM (r.check_out - r.check_in)) / 3600.0, 2)
                    ELSE NULL END AS "requestedHours",
               r.reason, r.status, r.created_at as "createdAt",
               json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                 'department', e.department, 'employeeId', e.employee_id) as employee,
               ${REG_LEVELS_JSON} as "approvalLevels",
               ($2::boolean OR EXISTS (
                  SELECT 1 FROM approval_levels x
                   WHERE x.request_type = 'regularization' AND x.request_id = r.id AND x.approver_id = $1 AND x.status = 'pending'
               )) as "canAct"
        FROM attendance_regularizations r JOIN employees e ON r.employee_id = e.id
        WHERE r.status = 'pending'
          AND e.deleted_at IS NULL
          AND ($2::boolean OR EXISTS (
               SELECT 1 FROM approval_levels x
                WHERE x.request_type = 'regularization' AND x.request_id = r.id AND x.approver_id = $1 AND x.status = 'pending'
          ))
        ORDER BY r.date DESC
      `, [userId, full]),

      pool.query(`
        SELECT w.id as "_id", w.date, w.reason, w.status, w.rejection_reason as "rejectionReason", w.created_at as "createdAt",
               json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                 'department', e.department, 'employeeId', e.employee_id) as employee,
               ${WFH_LEVELS_JSON} as "approvalLevels",
               ($2::boolean OR EXISTS (
                  SELECT 1 FROM approval_levels x
                   WHERE x.request_type = 'wfh' AND x.request_id = w.id AND x.approver_id = $1 AND x.status = 'pending'
               )) as "canAct"
        FROM wfh_requests w JOIN employees e ON w.employee_id = e.id
        WHERE w.status = 'pending'
          AND e.deleted_at IS NULL
          AND ($2::boolean OR EXISTS (
               SELECT 1 FROM approval_levels x
                WHERE x.request_type = 'wfh' AND x.request_id = w.id AND x.approver_id = $1 AND x.status = 'pending'
          ))
        ORDER BY w.date DESC
      `, [userId, full]),

      pool.query(`
        SELECT o.id as "_id", o.start_date::text as "startDate", o.end_date::text as "endDate",
               o.unit, o.start_time as "startTime", o.end_time as "endTime", o.hours,
               o.request_type as "requestType", o.reason, o.status,
               o.rejection_reason as "rejectionReason", o.created_at as "createdAt",
               json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                 'department', e.department, 'employeeId', e.employee_id) as employee,
               ${OD_LEVELS_JSON} as "approvalLevels",
               ($2::boolean OR EXISTS (
                  SELECT 1 FROM approval_levels x
                   WHERE x.request_type = 'on_duty' AND x.request_id = o.id AND x.approver_id = $1 AND x.status = 'pending'
               )) as "canAct"
        FROM on_duty_requests o JOIN employees e ON o.employee_id = e.id
        WHERE o.status = 'pending'
          AND e.deleted_at IS NULL
          AND ($2::boolean OR EXISTS (
               SELECT 1 FROM approval_levels x
                WHERE x.request_type = 'on_duty' AND x.request_id = o.id AND x.approver_id = $1 AND x.status = 'pending'
          ))
        ORDER BY o.start_date DESC
      `, [userId, full]),

      // Comp-Offs now flow through the same hierarchy engine as leaves.
      pool.query(`
        SELECT c.id as "_id", c.worked_date as "workedDate", c.comp_off_date as "compOffDate",
               c.reason, c.days_earned as "daysEarned", c.expires_at as "expiresAt",
               c.status, c.created_at as "createdAt",
               json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                 'department', e.department, 'employeeId', e.employee_id) as employee,
               ${COMPOFF_LEVELS_JSON} as "approvalLevels",
               ($2::boolean OR EXISTS (
                  SELECT 1 FROM approval_levels x
                   WHERE x.request_type = 'comp_off' AND x.request_id = c.id AND x.approver_id = $1 AND x.status = 'pending'
               )) as "canAct"
        FROM comp_offs c JOIN employees e ON c.employee_id = e.id
        WHERE c.status = 'pending'
          AND e.deleted_at IS NULL
          AND ($2::boolean OR EXISTS (
               SELECT 1 FROM approval_levels x
                WHERE x.request_type = 'comp_off' AND x.request_id = c.id AND x.approver_id = $1 AND x.status = 'pending'
          ))
        ORDER BY c.worked_date DESC
      `, [userId, full]),

      pool.query(`
        SELECT l.id as "_id", l.leave_type as "leaveType", TO_CHAR(l.start_date, 'YYYY-MM-DD') as "startDate", TO_CHAR(l.end_date, 'YYYY-MM-DD') as "endDate",
               l.total_days as "totalDays", l.hours, l.start_time as "startTime", l.end_time as "endTime",
               l.reason, l.status, l.is_half_day as "isHalfDay", l.half_day_type as "halfDayType", l.created_at as "createdAt",
               l.rejection_reason as "rejectionReason",
               json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                 'department', e.department, 'employeeId', e.employee_id) as employee,
               l.approved_by as "approvedById",
               ${LEAVE_LEVELS_JSON} as "approvalLevels",
               COALESCE(dcd.name, NULLIF(TRIM(CONCAT(ab.first_name, ' ', ab.last_name)), '')) as "decidedByName",
               COALESCE(lv.on_your_behalf, false) as "onYourBehalf",
               (SELECT NULLIF(TRIM(CONCAT(be.first_name, ' ', be.last_name)), '')
                  FROM approval_levels bl JOIN employees be ON be.id = bl.acted_by
                 WHERE bl.request_type = 'leave' AND bl.request_id = l.id AND bl.approver_id = $1
                   AND (COALESCE(bl.on_behalf, false) OR COALESCE(bl.by_hr, false)) AND bl.acted_by <> $1
                 ORDER BY bl.level LIMIT 1) as "behalfByName",
               COALESCE(lv.your_level_acted, false) as "yourLevelActed",
               COALESCE(dcd.acted_by = $1, false) as "decidedByYou",
               CASE WHEN lv.level_count = 0 AND l.approved_by IS NULL THEN 'zoho' ELSE 'app' END as source,
               ml.status as "myLevelStatus"
        FROM leaves l
        JOIN employees e ON l.employee_id = e.id
        LEFT JOIN employees ab ON l.approved_by = ab.id
        LEFT JOIN LATERAL (
          SELECT COUNT(*) AS level_count,
                 bool_or(al.approver_id = $1 AND (COALESCE(al.on_behalf, false) OR COALESCE(al.by_hr, false))
                         AND al.acted_by IS NOT NULL AND al.acted_by <> $1) AS on_your_behalf,
                 bool_or(al.acted_by = $1) AS your_level_acted
            FROM approval_levels al
           WHERE al.request_type = 'leave' AND al.request_id = l.id
        ) lv ON TRUE
        LEFT JOIN LATERAL (
          SELECT NULLIF(TRIM(CONCAT(ae.first_name, ' ', ae.last_name)), '') AS name, al.acted_by
            FROM approval_levels al
            JOIN employees ae ON al.acted_by = ae.id
           WHERE al.request_type = 'leave' AND al.request_id = l.id
             AND al.status IN ('approved', 'rejected')
           ORDER BY al.level DESC LIMIT 1
        ) dcd ON TRUE
        -- The viewer's own level in THIS request's chain, if they have one —
        -- distinct from the "lv" join above (which aggregates across every level).
        -- Lets a designated approver whose own level is already decided show
        -- up here even while the request as a whole is still pending one or
        -- more levels above them (see the WHERE clause below).
        LEFT JOIN LATERAL (
          SELECT al.status, al.acted_at
            FROM approval_levels al
           WHERE al.request_type = 'leave' AND al.request_id = l.id AND al.approver_id = $1
           LIMIT 1
        ) ml ON TRUE
        WHERE ${full ? 'TRUE' : `(EXISTS (SELECT 1 FROM approval_levels x WHERE x.request_type = 'leave' AND x.request_id = l.id AND x.approver_id = $1)
               OR (TRUE${reportsScope(req.user, 'e', 1).clause}))`}
          /* The selected month only (defaults to current), scoped by the
           * LEAVE'S OWN DATE RANGE overlapping the month — confirmed
           * business rule: a request belongs to the month it is actually
           * FOR, never the month it was applied for or decided in. A
           * multi-day leave crossing a month boundary (e.g. Aug 30 - Sep 2)
           * correctly appears under both August and September.
           *
           * "Decided" (which rows count as Approved/Rejected at all) still
           * comes from either the whole request (l.status) or the viewer's
           * own already-acted level (ml.status) — that visibility rule is
           * unchanged, just no longer tied to a date of its own. A
           * rejection always rejects the whole request immediately
           * (applyRejection in utils/leaveApproval.js), so l.status already
           * covers every rejected case; ml.status only ever adds mid-chain
           * APPROVED rows. */
          AND (l.status IN ('approved', 'rejected') OR ml.status IN ('approved', 'rejected'))
          AND l.start_date <= (make_date($2::int, $3::int, 1) + INTERVAL '1 month - 1 day')::date
          AND l.end_date   >= make_date($2::int, $3::int, 1)
          /* People, not records. Deleted rows were never excluded here at all.
           *
           * Somebody whose last working day falls inside this month is still
           * this month's business — they were an employee for part of it and
           * their leave belongs on the report. It is only once their last day
           * is behind the month that they drop off. */
          AND e.deleted_at IS NULL
          AND (
            e.status = 'active'
            OR e.exit_date >= make_date($2::int, $3::int, 1)
          )
        ORDER BY COALESCE(l.approved_at, ml.acted_at) DESC LIMIT 500
      `, [userId, histYear, histMonth]),

      // Approved/Rejected Regularizations — same "this month" and visibility
      // rules as the leaves query above. Regularization/WFH/On-Duty/Comp-Off
      // only ever had a PENDING query here; nothing fed an Approved/Rejected
      // history for any of them, so Approved Leaves was really "Approved
      // Leaves (and nothing else)".
      pool.query(`
        SELECT r.id as "_id", r.date, r.check_in as "checkIn", r.check_out as "checkOut",
               CASE WHEN r.check_in IS NOT NULL AND r.check_out IS NOT NULL AND r.check_out > r.check_in
                    THEN ROUND(EXTRACT(EPOCH FROM (r.check_out - r.check_in)) / 3600.0, 2)
                    ELSE NULL END AS "requestedHours",
               r.reason, r.status, r.rejection_reason as "rejectionReason", r.created_at as "createdAt",
               json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                 'department', e.department, 'employeeId', e.employee_id) as employee,
               ${REG_LEVELS_JSON} as "approvalLevels"
        FROM attendance_regularizations r JOIN employees e ON r.employee_id = e.id
        WHERE r.status IN ('approved', 'rejected')
          AND ($2::boolean OR EXISTS (SELECT 1 FROM approval_levels x WHERE x.request_type = 'regularization' AND x.request_id = r.id AND x.approver_id = $1)
               OR (TRUE${reportsScope(req.user, 'e', 1).clause}))
          -- Scoped by the regularization's own date, not when it was decided (confirmed business rule).
          AND r.date BETWEEN make_date($3::int, $4::int, 1) AND (make_date($3::int, $4::int, 1) + INTERVAL '1 month - 1 day')::date
          AND e.deleted_at IS NULL
          AND (e.status = 'active' OR e.exit_date >= make_date($3::int, $4::int, 1))
        ORDER BY r.approved_at DESC LIMIT 500
      `, [userId, full, histYear, histMonth]),

      // Approved/Rejected WFH
      pool.query(`
        SELECT w.id as "_id", w.date, w.reason, w.status, w.rejection_reason as "rejectionReason", w.created_at as "createdAt",
               json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                 'department', e.department, 'employeeId', e.employee_id) as employee,
               ${WFH_LEVELS_JSON} as "approvalLevels"
        FROM wfh_requests w JOIN employees e ON w.employee_id = e.id
        WHERE w.status IN ('approved', 'rejected')
          AND ($2::boolean OR EXISTS (SELECT 1 FROM approval_levels x WHERE x.request_type = 'wfh' AND x.request_id = w.id AND x.approver_id = $1)
               OR (TRUE${reportsScope(req.user, 'e', 1).clause}))
          -- Scoped by the WFH day itself, not when it was decided (confirmed business rule).
          AND w.date BETWEEN make_date($3::int, $4::int, 1) AND (make_date($3::int, $4::int, 1) + INTERVAL '1 month - 1 day')::date
          AND e.deleted_at IS NULL
          AND (e.status = 'active' OR e.exit_date >= make_date($3::int, $4::int, 1))
        ORDER BY w.approved_at DESC LIMIT 500
      `, [userId, full, histYear, histMonth]),

      // Approved/Rejected On-Duty
      pool.query(`
        SELECT o.id as "_id", o.start_date::text as "startDate", o.end_date::text as "endDate",
               o.unit, o.start_time as "startTime", o.end_time as "endTime", o.hours,
               o.request_type as "requestType", o.reason, o.status,
               o.rejection_reason as "rejectionReason", o.created_at as "createdAt",
               json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                 'department', e.department, 'employeeId', e.employee_id) as employee,
               ${OD_LEVELS_JSON} as "approvalLevels"
        FROM on_duty_requests o JOIN employees e ON o.employee_id = e.id
        WHERE o.status IN ('approved', 'rejected')
          AND ($2::boolean OR EXISTS (SELECT 1 FROM approval_levels x WHERE x.request_type = 'on_duty' AND x.request_id = o.id AND x.approver_id = $1)
               OR (TRUE${reportsScope(req.user, 'e', 1).clause}))
          -- Scoped by the on-duty request's own date range overlapping the
          -- month, not when it was decided (confirmed business rule) —
          -- a multi-day on-duty request crossing a month boundary correctly
          -- appears under both months.
          AND o.start_date <= (make_date($3::int, $4::int, 1) + INTERVAL '1 month - 1 day')::date
          AND o.end_date   >= make_date($3::int, $4::int, 1)
          AND e.deleted_at IS NULL
          AND (e.status = 'active' OR e.exit_date >= make_date($3::int, $4::int, 1))
        ORDER BY o.approved_at DESC LIMIT 500
      `, [userId, full, histYear, histMonth]),

      // Approved/Rejected Comp-Off
      pool.query(`
        SELECT c.id as "_id", c.worked_date as "workedDate", c.comp_off_date as "compOffDate",
               c.reason, c.days_earned as "daysEarned", c.expires_at as "expiresAt",
               c.status, c.rejection_reason as "rejectionReason", c.created_at as "createdAt",
               json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                 'department', e.department, 'employeeId', e.employee_id) as employee,
               ${COMPOFF_LEVELS_JSON} as "approvalLevels"
        FROM comp_offs c JOIN employees e ON c.employee_id = e.id
        WHERE c.status IN ('approved', 'rejected')
          AND ($2::boolean OR EXISTS (SELECT 1 FROM approval_levels x WHERE x.request_type = 'comp_off' AND x.request_id = c.id AND x.approver_id = $1)
               OR (TRUE${reportsScope(req.user, 'e', 1).clause}))
          -- Scoped by the day actually worked (comp_off_date can be null —
          -- not yet redeemed), not when it was decided (confirmed business rule).
          AND c.worked_date BETWEEN make_date($3::int, $4::int, 1) AND (make_date($3::int, $4::int, 1) + INTERVAL '1 month - 1 day')::date
          AND e.deleted_at IS NULL
          AND (e.status = 'active' OR e.exit_date >= make_date($3::int, $4::int, 1))
        ORDER BY c.approved_at DESC LIMIT 500
      `, [userId, full, histYear, histMonth]),
    ]);

    const leaves = leavesRes.rows;
    const regularizations = regRes.rows;
    const wfhRequests = wfhRes.rows;
    const compOffs = compOffRes.rows;
    const onDuty = onDutyRes.rows;
    const approvedLeaves = approvedLeavesRes.rows;
    const approvedRegularizations = approvedRegRes.rows;
    const approvedWfh = approvedWfhRes.rows;
    const approvedOnDuty = approvedOnDutyRes.rows;
    const approvedCompOffs = approvedCompOffRes.rows;
    const total = leaves.length + regularizations.length + wfhRequests.length + compOffs.length + onDuty.length;

    res.json({
      success: true,
      data: {
        leaves, regularizations, wfhRequests, compOffs, onDuty, approvedLeaves,
        approvedRegularizations, approvedWfh, approvedOnDuty, approvedCompOffs, total,
      }
    });
  } catch (err) { serverError(res, err); }
});

/* ── Approvals done in a month ─────────────────────────────────────────────
 *  Only ever counts status = 'approved' rows (this card is "___ Approved",
 *  not a combined approved+rejected count) — unchanged.
 *
 *  Scoped the way the Approved Requests list above is: by each request's OWN
 *  date (overlapping the month for a range — leaves, on-duty — or falling in
 *  it for a single date), never by when it was decided (confirmed business
 *  rule, same change as GET /pending above, so the tile and the list below
 *  it always agree). Date columns here are plain DATE, not TIMESTAMP[TZ],
 *  so no org-timezone conversion is needed for this comparison.
 *
 *  Scoped the way the Approved Requests list above is otherwise too: full
 *  access sees the org, everyone else sees requests they were an approver on
 *  at any level. The pending queries' "still-pending level" test cannot
 *  apply to finished work.
 * ───────────────────────────────────────────────────────────────────────── */
router.get('/summary', authorize('admin', 'director', 'hr_admin', 'manager', 'team_incharge'), async (req, res) => {
  try {
    const s = await pool.query(`SELECT timezone FROM settings LIMIT 1`).catch(() => ({ rows: [] }));
    const tz = s.rows[0]?.timezone || DEFAULT_TZ;

    const [curYear, curMonth] = new Date().toLocaleDateString('en-CA', { timeZone: tz }).split('-').map(Number);
    const month = req.query.month === undefined ? curMonth : Number(req.query.month);
    const year = req.query.year === undefined ? curYear : Number(req.query.year);
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      return res.status(400).json({ success: false, message: 'month must be 1-12' });
    }
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ success: false, message: 'Invalid year' });
    }

    const full = isFullAccess(req.user.role);
    const scope = (type, alias) => full
      ? 'TRUE'
      : `EXISTS (SELECT 1 FROM approval_levels x WHERE x.request_type = '${type}' AND x.request_id = ${alias}.id AND x.approver_id = $3)`;
    const people = `e.deleted_at IS NULL AND (e.status = 'active' OR e.exit_date >= make_date($1::int, $2::int, 1))`;
    // Scoped by each request's OWN date, not when it was approved (confirmed
    // business rule — same change as GET /pending above). A range table
    // (leaves, on-duty) overlaps the month; a single-date table falls inside it.
    const monthStart = `make_date($1::int, $2::int, 1)`;
    const monthEnd = `(make_date($1::int, $2::int, 1) + INTERVAL '1 month - 1 day')::date`;
    const inMonthRange = (alias, startCol, endCol) => `${alias}.status = 'approved'
          AND ${alias}.${startCol} <= ${monthEnd} AND ${alias}.${endCol} >= ${monthStart}`;
    const inMonthSingle = (alias, col) => `${alias}.status = 'approved' AND ${alias}.${col} BETWEEN ${monthStart} AND ${monthEnd}`;
    const leaveCount = (leaveType) => `(SELECT COUNT(*)::int FROM leaves l JOIN employees e ON l.employee_id = e.id
        WHERE l.leave_type = '${leaveType}' AND ${inMonthRange('l', 'start_date', 'end_date')} AND ${people} AND ${scope('leave', 'l')})`;
    const tableCountSingle = (table, alias, type, col) => `(SELECT COUNT(*)::int FROM ${table} ${alias} JOIN employees e ON ${alias}.employee_id = e.id
        WHERE ${inMonthSingle(alias, col)} AND ${people} AND ${scope(type, alias)})`;
    const tableCountRange = (table, alias, type, startCol, endCol) => `(SELECT COUNT(*)::int FROM ${table} ${alias} JOIN employees e ON ${alias}.employee_id = e.id
        WHERE ${inMonthRange(alias, startCol, endCol)} AND ${people} AND ${scope(type, alias)})`;

    const r = await pool.query(`
      SELECT ${leaveCount('casual')} AS casual,
             ${leaveCount('permission')} AS permissions,
             ${leaveCount('unpaid')} AS lop,
             ${tableCountSingle('attendance_regularizations', 'r', 'regularization', 'date')} AS regularizations,
             ${tableCountSingle('wfh_requests', 'w', 'wfh', 'date')} AS wfh,
             ${tableCountSingle('comp_offs', 'c', 'comp_off', 'worked_date')} AS "compOff",
             ${tableCountRange('on_duty_requests', 'o', 'on_duty', 'start_date', 'end_date')} AS "onDuty"
    `, full ? [year, month] : [year, month, req.user._id]);

    res.json({ success: true, data: { month, year, ...r.rows[0] } });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
