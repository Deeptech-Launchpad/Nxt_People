/**
 * routes/insights.js — people analytics for HR, and a morning brief for managers.
 *
 *   GET  /people-dashboard   HR   headcount, joiners, leavers, mix, birthdays
 *   GET  /alerts             HR   unusual attendance / leave patterns (rule based)
 *   GET  /leaving-risk       HR   who may be worth a conversation (transparent signals)
 *   GET  /manager-brief      managers  today for my team
 *   POST /ask                HR   plain-English question → one of a fixed set of reports
 *   GET  /builder/meta, POST /builder/run   HR   build your own employee report
 *
 * Everything here is a rule or a count over data already in the system — no
 * guessing model. Alerts and leaving-risk are conversation starters, never a verdict,
 * and say so. Mounted at /api/insights.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { createNotification } = require('./notifications');

router.use(protect);
const HR = authorize('admin', 'director', 'hr_admin');
const APPROVER = authorize('admin', 'director', 'hr_admin', 'manager', 'team_incharge');
const bad = (res, msg, code = 400) => res.status(code).json({ success: false, message: msg });
const NAME = `TRIM(e.first_name || ' ' || COALESCE(e.last_name, ''))`;
const JOINED = `COALESCE(e.date_of_joining, e.joining_date::date)`;
const BIRTH = `COALESCE(e.date_of_birth, e.birth_date)`;
const ACTIVE = `e.status = 'active' AND e.deleted_at IS NULL`;
const q = (sql, p = []) => pool.query(sql, p).then(r => r.rows);

/** Month-day of `col` falls in the next `n` days, including across New Year. */
const soon = (col, n) => `(to_char(${col}, 'MMDD') BETWEEN to_char(CURRENT_DATE, 'MMDD') AND to_char(CURRENT_DATE + ${n}, 'MMDD')
  OR (to_char(CURRENT_DATE + ${n}, 'MMDD') < to_char(CURRENT_DATE, 'MMDD') AND (to_char(${col}, 'MMDD') >= to_char(CURRENT_DATE, 'MMDD') OR to_char(${col}, 'MMDD') <= to_char(CURRENT_DATE + ${n}, 'MMDD'))))`;
const upNext = (col) => `(to_char(${col}, 'MMDD') < to_char(CURRENT_DATE, 'MMDD')), to_char(${col}, 'MMDD')`;

/* ── People dashboard ─────────────────────────────────────────────────── */
router.get('/people-dashboard', HR, async (req, res) => {
  try {
    const [t] = await q(
      `SELECT COUNT(*) FILTER (WHERE ${ACTIVE})::int AS active,
              COUNT(*) FILTER (WHERE ${ACTIVE} AND ${JOINED} >= date_trunc('month', CURRENT_DATE))::int AS "joinedThisMonth",
              COUNT(*) FILTER (WHERE e.deleted_at IS NULL AND e.exit_date >= date_trunc('month', CURRENT_DATE) AND e.exit_date <= CURRENT_DATE)::int AS "leftThisMonth",
              COUNT(*) FILTER (WHERE e.deleted_at IS NULL AND e.exit_date >= date_trunc('year', CURRENT_DATE) AND e.exit_date <= CURRENT_DATE)::int AS "leftThisYear",
              ROUND((AVG(CURRENT_DATE - ${JOINED}) FILTER (WHERE ${ACTIVE} AND ${JOINED} IS NOT NULL) / 365.25)::numeric, 1)::float AS "avgTenure"
         FROM employees e`);
    const [today] = await q(
      `SELECT COUNT(*) FILTER (WHERE a.status IN ('present','late','half-day'))::int AS "in",
              COUNT(*) FILTER (WHERE a.status = 'leave')::int AS "onLeave"
         FROM attendance a JOIN employees e ON e.id = a.employee_id WHERE a.date = CURRENT_DATE AND ${ACTIVE}`);
    const dept = await q(`SELECT COALESCE(NULLIF(TRIM(e.department), ''), 'Unassigned') AS label, COUNT(*)::int AS n FROM employees e WHERE ${ACTIVE} GROUP BY 1 ORDER BY n DESC LIMIT 12`);
    const gender = await q(`SELECT CASE WHEN LOWER(e.gender) IN ('male','female') THEN INITCAP(e.gender) ELSE 'Not stated' END AS label, COUNT(*)::int AS n FROM employees e WHERE ${ACTIVE} GROUP BY 1 ORDER BY n DESC`);
    const tenure = await q(
      `SELECT CASE WHEN d < 1 THEN 'Under 1 year' WHEN d < 2 THEN '1–2 years' WHEN d < 5 THEN '2–5 years' ELSE '5+ years' END AS label, COUNT(*)::int AS n
         FROM (SELECT (CURRENT_DATE - ${JOINED}) / 365.25 AS d FROM employees e WHERE ${ACTIVE} AND ${JOINED} IS NOT NULL) x GROUP BY 1 ORDER BY MIN(d)`);
    const type = await q(`SELECT COALESCE(NULLIF(INITCAP(REPLACE(COALESCE(e.employment_type, e.employee_type), '_', ' ')), ''), 'Not stated') AS label, COUNT(*)::int AS n FROM employees e WHERE ${ACTIVE} GROUP BY 1 ORDER BY n DESC`);
    const flow = await q(
      `SELECT to_char(m, 'YYYY-MM') AS month,
              (SELECT COUNT(*) FROM employees e WHERE e.deleted_at IS NULL AND ${JOINED} >= m AND ${JOINED} < m + interval '1 month')::int AS joined,
              (SELECT COUNT(*) FROM employees e WHERE e.deleted_at IS NULL AND e.exit_date >= m AND e.exit_date < m + interval '1 month')::int AS left
         FROM generate_series(date_trunc('month', CURRENT_DATE) - interval '11 months', date_trunc('month', CURRENT_DATE), interval '1 month') m ORDER BY m`);
    const birthdays = await q(
      `SELECT ${NAME} AS name, e.department, to_char(${BIRTH}, 'DD Mon') AS on,
              ((to_char(${BIRTH}, 'MMDD'))::int - (to_char(CURRENT_DATE, 'MMDD'))::int) AS ord
         FROM employees e WHERE ${ACTIVE} AND ${BIRTH} IS NOT NULL
          AND ${soon(BIRTH, 14)}
        ORDER BY ${upNext(BIRTH)} LIMIT 12`);
    const anniversaries = await q(
      `SELECT ${NAME} AS name, e.department, to_char(${JOINED}, 'DD Mon') AS on, (EXTRACT(YEAR FROM CURRENT_DATE) - EXTRACT(YEAR FROM ${JOINED}))::int AS years
         FROM employees e WHERE ${ACTIVE} AND ${JOINED} IS NOT NULL AND ${JOINED} < date_trunc('year', CURRENT_DATE)
          AND ${soon(JOINED, 14)}
        ORDER BY ${upNext(JOINED)} LIMIT 12`);
    res.json({ success: true, data: { totals: { ...t, ...today }, dept, gender, tenure, type, flow, birthdays, anniversaries } });
  } catch (e) { serverError(res, e); }
});

/* ── Unusual activity ─────────────────────────────────────────────────── */
async function computeAlerts() {
  const alerts = [];
  const push = (rows, type, severity, title, detail) => rows.forEach(r => alerts.push({ type, severity, title, employeeId: r.id, name: r.name, department: r.department, count: r.n, detail: detail(r) }));
  push(await q(
    `SELECT e.id, ${NAME} AS name, e.department, COUNT(*)::int AS n FROM attendance a JOIN employees e ON e.id = a.employee_id
      WHERE ${ACTIVE} AND a.date >= CURRENT_DATE - 30 AND a.status = 'late' GROUP BY e.id, e.first_name, e.last_name, e.department HAVING COUNT(*) >= 6 ORDER BY n DESC LIMIT 25`),
    'late', 'medium', 'Frequently late', r => `${r.n} late arrivals in the last 30 days.`);
  push(await q(
    `SELECT e.id, ${NAME} AS name, e.department, COUNT(*)::int AS n FROM attendance a JOIN employees e ON e.id = a.employee_id
      WHERE ${ACTIVE} AND e.attendance_tracked IS NOT FALSE AND a.date >= CURRENT_DATE - 14 AND a.status = 'absent'
        AND EXTRACT(ISODOW FROM a.date) < 6
        AND NOT EXISTS (SELECT 1 FROM leaves l WHERE l.employee_id = e.id AND l.status = 'approved' AND a.date BETWEEN l.start_date AND l.end_date)
      GROUP BY e.id, e.first_name, e.last_name, e.department HAVING COUNT(*) >= 4 ORDER BY n DESC LIMIT 25`),
    'absent', 'high', 'Absent without leave', r => `${r.n} weekdays marked absent in the last 14 days with no approved leave.`);
  push(await q(
    `SELECT e.id, ${NAME} AS name, e.department, COUNT(*)::int AS n FROM leaves l JOIN employees e ON e.id = l.employee_id
      WHERE ${ACTIVE} AND l.status = 'approved' AND l.start_date >= CURRENT_DATE - 90 AND EXTRACT(ISODOW FROM l.start_date) IN (1, 5)
      GROUP BY e.id, e.first_name, e.last_name, e.department HAVING COUNT(*) >= 4 ORDER BY n DESC LIMIT 25`),
    'leave-pattern', 'low', 'Leave often on a Monday or Friday', r => `${r.n} leaves starting on a Monday or Friday in the last 90 days.`);
  push(await q(
    `SELECT e.id, ${NAME} AS name, e.department, COUNT(*)::int AS n FROM attendance a JOIN employees e ON e.id = a.employee_id
      WHERE ${ACTIVE} AND a.date >= CURRENT_DATE - 30 AND a.status IN ('present','late') AND a.check_out IS NOT NULL AND a.working_hours IS NOT NULL AND a.working_hours < 4
      GROUP BY e.id, e.first_name, e.last_name, e.department HAVING COUNT(*) >= 5 ORDER BY n DESC LIMIT 25`),
    'short-days', 'medium', 'Many short days', r => `${r.n} days under 4 hours worked in the last 30 days.`);
  try {
    push(await q(
      `SELECT e.id, ${NAME} AS name, e.department, COUNT(*)::int AS n FROM kiosk_punches k JOIN employees e ON e.id = k.employee_id
        WHERE k.created_at > NOW() - interval '7 days' AND k.outcome IN ('denied','locked') GROUP BY e.id, e.first_name, e.last_name, e.department HAVING COUNT(*) >= 5 ORDER BY n DESC LIMIT 10`),
      'kiosk-pin', 'high', 'Repeated wrong PINs at the tablet', r => `${r.n} refused tablet attempts in the last 7 days — someone may be trying another person's ID.`);
  } catch { /* kiosk tables not there yet */ }
  const order = { high: 0, medium: 1, low: 2 };
  return alerts.sort((a, b) => order[a.severity] - order[b.severity] || b.count - a.count);
}
router.get('/alerts', HR, async (req, res) => {
  try { res.json({ success: true, data: await computeAlerts() }); } catch (e) { serverError(res, e); }
});

/** Daily: tell HR when there is something high-priority, once a day at most. */
async function sendAlertDigest() {
  const high = (await computeAlerts()).filter(a => a.severity === 'high');
  if (!high.length) return 0;
  const title = `${high.length} attendance alert${high.length > 1 ? 's' : ''} need a look`;
  const hr = await q(`SELECT id FROM employees WHERE role IN ('admin','director','hr_admin') AND status = 'active' AND deleted_at IS NULL`);
  let n = 0;
  for (const h of hr) {
    const done = await q(`SELECT 1 FROM notifications WHERE employee_id = $1 AND link = '/reports/insights?tab=alerts' AND created_at::date = CURRENT_DATE LIMIT 1`, [h.id]);
    if (done.length) continue;
    await createNotification(h.id, 'info', title, high.slice(0, 3).map(a => `${a.name}: ${a.title}`).join(' · '), '/reports/insights?tab=alerts');
    n++;
  }
  return n;
}

/* ── Leaving risk ─────────────────────────────────────────────────────── */
router.get('/leaving-risk', HR, async (req, res) => {
  try {
    const rows = await q(
      `WITH w AS (
         SELECT e.id, ${NAME} AS name, e.department, e.designation, ${JOINED} AS joined,
           COUNT(*) FILTER (WHERE a.date >= CURRENT_DATE - 60 AND a.status = 'late')::int AS late_now,
           COUNT(*) FILTER (WHERE a.date < CURRENT_DATE - 60 AND a.date >= CURRENT_DATE - 120 AND a.status = 'late')::int AS late_prev,
           AVG(a.working_hours) FILTER (WHERE a.date >= CURRENT_DATE - 60 AND a.working_hours > 0) AS hrs_now,
           AVG(a.working_hours) FILTER (WHERE a.date < CURRENT_DATE - 60 AND a.date >= CURRENT_DATE - 120 AND a.working_hours > 0) AS hrs_prev
         FROM employees e LEFT JOIN attendance a ON a.employee_id = e.id AND a.date >= CURRENT_DATE - 120
        WHERE ${ACTIVE} AND e.notice_period_end_date IS NULL GROUP BY e.id, e.first_name, e.last_name, e.department, e.designation, e.date_of_joining, e.joining_date),
       lv AS (
         SELECT employee_id,
           COALESCE(SUM(total_days) FILTER (WHERE start_date >= CURRENT_DATE - 60), 0) AS now_d,
           COALESCE(SUM(total_days) FILTER (WHERE start_date < CURRENT_DATE - 60 AND start_date >= CURRENT_DATE - 120), 0) AS prev_d
         FROM leaves WHERE status = 'approved' AND leave_type <> 'permission' AND start_date >= CURRENT_DATE - 120 GROUP BY employee_id),
       inc AS (SELECT employee_id, MAX(effective_date) AS last_inc FROM payroll_increments WHERE status = 'approved' GROUP BY employee_id),
       rv AS (SELECT DISTINCT ON (employee_id) employee_id, overall_rating FROM performance_reviews WHERE overall_rating IS NOT NULL ORDER BY employee_id, created_at DESC)
       SELECT w.*, COALESCE(lv.now_d, 0)::float AS leave_now, COALESCE(lv.prev_d, 0)::float AS leave_prev, inc.last_inc, rv.overall_rating AS rating
         FROM w LEFT JOIN lv ON lv.employee_id = w.id LEFT JOIN inc ON inc.employee_id = w.id LEFT JOIN rv ON rv.employee_id = w.id`);
    const out = [];
    for (const r of rows) {
      const reasons = []; let score = 0;
      if (r.late_now >= 4 && r.late_now >= r.late_prev * 1.5) { score += 2; reasons.push(`Late ${r.late_now} times in the last 2 months, up from ${r.late_prev}.`); }
      if (r.hrs_now && r.hrs_prev && r.hrs_now <= r.hrs_prev * 0.85 && r.hrs_prev - r.hrs_now >= 0.5) { score += 1; reasons.push(`Average hours down from ${(+r.hrs_prev).toFixed(1)} to ${(+r.hrs_now).toFixed(1)} a day.`); }
      if (r.leave_now >= 4 && r.leave_now >= r.leave_prev * 2) { score += 1; reasons.push(`${r.leave_now} days of leave in the last 2 months, up from ${r.leave_prev}.`); }
      const months = r.joined ? (Date.now() - new Date(r.joined)) / (30.44 * 864e5) : 0;
      const sinceInc = r.last_inc ? (Date.now() - new Date(r.last_inc)) / (30.44 * 864e5) : months;
      if (months >= 18 && sinceInc >= 18) { score += 1; reasons.push(r.last_inc ? `Last increment was ${Math.round(sinceInc)} months ago.` : 'No increment on record in 18+ months (records may be incomplete).'); }
      if (r.rating != null && Number(r.rating) <= 2) { score += 2; reasons.push(`Latest review rating is ${r.rating}.`); }
      if (score >= 2) out.push({ employeeId: r.id, name: r.name, department: r.department, designation: r.designation, score, level: score >= 4 ? 'high' : score === 3 ? 'medium' : 'low', reasons });
    }
    out.sort((a, b) => b.score - a.score);
    await logAudit(req, { action: 'VIEW', resource: 'leaving_risk', resourceId: 'list', changes: { summary: `Leaving-risk list opened (${out.length} people)` } });
    res.json({ success: true, data: out.slice(0, 60) });
  } catch (e) { serverError(res, e); }
});

/* ── Manager morning brief ────────────────────────────────────────────── */
router.get('/manager-brief', APPROVER, async (req, res) => {
  try {
    // Always "my own team" — an admin opening this sees their direct reports, not the company.
    const params = [req.user._id];
    const where = `AND (e.reporting_manager_id = $1 OR e.approving_authority_id = $1)`;
    const team = await q(`SELECT COUNT(*)::int AS n FROM employees e WHERE ${ACTIVE} ${where}`, params);
    const today = await q(
      `SELECT ${NAME} AS name, a.status, a.late_minutes AS late, to_char(a.check_in AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS "in"
         FROM employees e LEFT JOIN attendance a ON a.employee_id = e.id AND a.date = CURRENT_DATE WHERE ${ACTIVE} ${where} ORDER BY e.first_name`, params);
    // Not just "pending and on my team" — the leave stays 'pending' across every
    // approval level, so a request already cleared at my level and waiting on
    // someone else further up the chain must not count as waiting for me.
    // Mirrors the same approval_levels check the Approvals page's canAct uses.
    const pending = await q(
      `SELECT COUNT(*)::int AS n FROM leaves l JOIN employees e ON e.id = l.employee_id
        WHERE l.status = 'pending' ${where}
          AND EXISTS (SELECT 1 FROM approval_levels x
                       WHERE x.request_type = 'leave' AND x.request_id = l.id
                         AND x.approver_id = $1 AND x.status = 'pending')`,
      params
    );
    const upcoming = await q(
      `SELECT ${NAME} AS name, l.leave_type AS type, l.start_date::text AS start, l.end_date::text AS "end" FROM leaves l JOIN employees e ON e.id = l.employee_id
        WHERE ${ACTIVE} ${where} AND l.status = 'approved' AND l.end_date >= CURRENT_DATE AND l.start_date <= CURRENT_DATE + 7 AND l.leave_type <> 'permission' ORDER BY l.start_date LIMIT 12`, params);
    const specials = await q(
      `SELECT ${NAME} AS name, 'birthday' AS kind, to_char(${BIRTH}, 'DD Mon') AS on FROM employees e WHERE ${ACTIVE} ${where} AND ${BIRTH} IS NOT NULL
          AND ${soon(BIRTH, 7)}
       UNION ALL
       SELECT ${NAME}, 'anniversary', to_char(${JOINED}, 'DD Mon') FROM employees e WHERE ${ACTIVE} ${where} AND ${JOINED} < date_trunc('year', CURRENT_DATE)
          AND ${soon(JOINED, 7)}`, params);
    const by = (f) => today.filter(f).map(t => t.name);
    res.json({ success: true, data: {
      teamSize: team[0].n,
      in: today.filter(t => ['present', 'late', 'half-day'].includes(t.status)).length,
      onLeave: by(t => t.status === 'leave'),
      late: today.filter(t => t.status === 'late').map(t => ({ name: t.name, minutes: t.late })),
      notIn: by(t => !t.status),
      pendingApprovals: pending[0].n, upcomingLeave: upcoming, specials,
    } });
  } catch (e) { serverError(res, e); }
});

/* ── Ask in words — a fixed set of questions it understands ───────────── */
const SUGGESTIONS = ['How many employees are there?', 'Headcount by department', 'Who joined this month?', 'Who left this year?', 'Who was late this week?', 'Who is on leave today?',
  'Birthdays this month', 'Work anniversaries this month', 'How many people are in Content?'];
router.post('/ask', HR, async (req, res) => {
  try {
    const text = String(req.body.question || '').trim().slice(0, 200);
    if (!text) return bad(res, 'Type a question.');
    const s = text.toLowerCase();
    const depts = (await q(`SELECT DISTINCT TRIM(department) AS d FROM employees e WHERE ${ACTIVE} AND department IS NOT NULL AND TRIM(department) <> ''`)).map(r => r.d);
    const dept = depts.sort((a, b) => b.length - a.length).find(d => s.includes(d.toLowerCase()));
    const deptSql = dept ? `AND LOWER(TRIM(e.department)) = LOWER($1)` : '';
    const dp = dept ? [dept] : [];
    const period = /last month/.test(s) ? ['date_trunc(\'month\', CURRENT_DATE) - interval \'1 month\'', 'date_trunc(\'month\', CURRENT_DATE)', 'last month']
      : /this year|year/.test(s) ? ['date_trunc(\'year\', CURRENT_DATE)', 'CURRENT_DATE + 1', 'this year']
      : /week/.test(s) ? ['date_trunc(\'week\', CURRENT_DATE)', 'CURRENT_DATE + 1', 'this week']
      : /today/.test(s) ? ['CURRENT_DATE', 'CURRENT_DATE + 1', 'today']
      : ['date_trunc(\'month\', CURRENT_DATE)', 'CURRENT_DATE + 1', 'this month'];
    let out = null;
    if (/by department|per department|each department|department wise|departments?$/.test(s) && /(head ?count|employees|people|how many|strength)/.test(s)) {
      const rows = await q(`SELECT COALESCE(NULLIF(TRIM(e.department), ''), 'Unassigned') AS department, COUNT(*)::int AS people FROM employees e WHERE ${ACTIVE} GROUP BY 1 ORDER BY 2 DESC`);
      out = { title: 'Headcount by department', columns: ['department', 'people'], rows };
    } else if (/how many|count|head ?count|strength/.test(s) && /(employee|people|staff|headcount|head count|team)/.test(s)) {
      const rows = await q(`SELECT COUNT(*)::int AS people FROM employees e WHERE ${ACTIVE} ${deptSql}`, dp);
      out = { title: `Active people${dept ? ` in ${dept}` : ''}`, columns: ['people'], rows };
    } else if (/(join|new hire|hired|new employee)/.test(s)) {
      const rows = await q(`SELECT ${NAME} AS name, e.department, ${JOINED}::text AS joined FROM employees e WHERE e.deleted_at IS NULL ${deptSql} AND ${JOINED} >= ${period[0]} AND ${JOINED} < ${period[1]} ORDER BY ${JOINED} DESC`, dp);
      out = { title: `Joined ${period[2]}${dept ? ` in ${dept}` : ''}`, columns: ['name', 'department', 'joined'], rows };
    } else if (/(left|leav(?:er|ing)|exit|resign|attrition)/.test(s) && !/on leave/.test(s)) {
      const rows = await q(`SELECT ${NAME} AS name, e.department, e.exit_date::text AS "left on" FROM employees e WHERE e.deleted_at IS NULL ${deptSql} AND e.exit_date >= ${period[0]} AND e.exit_date < ${period[1]} ORDER BY e.exit_date DESC`, dp);
      out = { title: `Left ${period[2]}${dept ? ` from ${dept}` : ''}`, columns: ['name', 'department', 'left on'], rows };
    } else if (/late/.test(s)) {
      const rows = await q(`SELECT ${NAME} AS name, e.department, COUNT(*)::int AS "late days", SUM(a.late_minutes)::int AS "total minutes" FROM attendance a JOIN employees e ON e.id = a.employee_id
         WHERE ${ACTIVE} ${deptSql} AND a.status = 'late' AND a.date >= ${period[0]} AND a.date < ${period[1]} GROUP BY e.id, e.first_name, e.last_name, e.department ORDER BY 3 DESC LIMIT 100`, dp);
      out = { title: `Late arrivals ${period[2]}${dept ? ` in ${dept}` : ''}`, columns: ['name', 'department', 'late days', 'total minutes'], rows };
    } else if (/(on leave|leave today|absent|off today)/.test(s)) {
      const rows = await q(`SELECT ${NAME} AS name, e.department, l.leave_type AS "leave type", l.end_date::text AS "until" FROM leaves l JOIN employees e ON e.id = l.employee_id
         WHERE ${ACTIVE} ${deptSql} AND l.status = 'approved' AND CURRENT_DATE BETWEEN l.start_date AND l.end_date AND l.leave_type <> 'permission' ORDER BY e.first_name`, dp);
      out = { title: `On leave today${dept ? ` in ${dept}` : ''}`, columns: ['name', 'department', 'leave type', 'until'], rows };
    } else if (/birthday/.test(s)) {
      const rows = await q(`SELECT ${NAME} AS name, e.department, to_char(${BIRTH}, 'DD Mon') AS birthday FROM employees e WHERE ${ACTIVE} ${deptSql} AND ${BIRTH} IS NOT NULL
         AND ${/next 7|week/.test(s) ? soon(BIRTH, 7) : /today/.test(s) ? `to_char(${BIRTH}, 'MMDD') = to_char(CURRENT_DATE, 'MMDD')` : `EXTRACT(MONTH FROM ${BIRTH}) = EXTRACT(MONTH FROM CURRENT_DATE)`}
         ORDER BY to_char(${BIRTH}, 'MMDD')`, dp);
      out = { title: `Birthdays ${/next 7|week/.test(s) ? 'in the next 7 days' : /today/.test(s) ? 'today' : 'this month'}`, columns: ['name', 'department', 'birthday'], rows };
    } else if (/anniversar/.test(s)) {
      const rows = await q(`SELECT ${NAME} AS name, e.department, to_char(${JOINED}, 'DD Mon') AS "on", (EXTRACT(YEAR FROM CURRENT_DATE) - EXTRACT(YEAR FROM ${JOINED}))::int AS years FROM employees e
         WHERE ${ACTIVE} ${deptSql} AND ${JOINED} < date_trunc('year', CURRENT_DATE) AND EXTRACT(MONTH FROM ${JOINED}) = EXTRACT(MONTH FROM CURRENT_DATE) ORDER BY to_char(${JOINED}, 'MMDD')`, dp);
      out = { title: 'Work anniversaries this month', columns: ['name', 'department', 'on', 'years'], rows };
    } else if (/tenure|how long/.test(s)) {
      const rows = await q(`SELECT ROUND((AVG(CURRENT_DATE - ${JOINED}) / 365.25)::numeric, 1)::float AS "average years" FROM employees e WHERE ${ACTIVE} ${deptSql} AND ${JOINED} IS NOT NULL`, dp);
      out = { title: `Average tenure${dept ? ` in ${dept}` : ''}`, columns: ['average years'], rows };
    }
    if (!out) return res.json({ success: true, understood: false, message: "I can answer a fixed set of questions — try one of these.", suggestions: SUGGESTIONS });
    res.json({ success: true, understood: true, data: out });
  } catch (e) { serverError(res, e); }
});

/* ── Build your own employee report ───────────────────────────────────── */
// Only these columns can be chosen — no ID numbers, bank, medical or contact details.
const FIELDS = {
  code:        { label: 'Employee ID', sql: 'e.employee_id', type: 'text' },
  name:        { label: 'Name', sql: NAME, type: 'text' },
  department:  { label: 'Department', sql: `COALESCE(NULLIF(TRIM(e.department), ''), 'Unassigned')`, type: 'text', group: true },
  designation: { label: 'Designation', sql: `COALESCE(NULLIF(TRIM(e.designation), ''), 'Not stated')`, type: 'text', group: true },
  employmentType: { label: 'Employment type', sql: `COALESCE(NULLIF(COALESCE(e.employment_type, e.employee_type), ''), 'Not stated')`, type: 'text', group: true },
  status:      { label: 'Status', sql: 'e.status', type: 'text', group: true },
  gender:      { label: 'Gender', sql: `CASE WHEN LOWER(e.gender) IN ('male','female') THEN INITCAP(e.gender) ELSE 'Not stated' END`, type: 'text', group: true },
  location:    { label: 'Work location', sql: `COALESCE(NULLIF(e.work_location, ''), 'Not stated')`, type: 'text', group: true },
  manager:     { label: 'Reporting manager', sql: `(SELECT TRIM(m.first_name || ' ' || COALESCE(m.last_name, '')) FROM employees m WHERE m.id = e.reporting_manager_id)`, type: 'text', group: true },
  joined:      { label: 'Joining date', sql: `${JOINED}::text`, type: 'date', cmp: JOINED },
  joinYear:    { label: 'Joining year', sql: `EXTRACT(YEAR FROM ${JOINED})::int`, type: 'number', group: true },
  exitDate:    { label: 'Exit date', sql: 'e.exit_date::text', type: 'date', cmp: 'e.exit_date' },
  tenure:      { label: 'Tenure (years)', sql: `ROUND(((COALESCE(e.exit_date, CURRENT_DATE) - ${JOINED}) / 365.25)::numeric, 1)::float`, type: 'number', cmp: `((COALESCE(e.exit_date, CURRENT_DATE) - ${JOINED}) / 365.25)` },
  birthMonth:  { label: 'Birth month', sql: `EXTRACT(MONTH FROM ${BIRTH})::int`, type: 'number', group: true },
};
const OPS = { eq: '=', neq: '<>', gt: '>', lt: '<', gte: '>=', lte: '<=' };
router.get('/builder/meta', HR, (req, res) => {
  res.json({ success: true, data: { fields: Object.entries(FIELDS).map(([key, f]) => ({ key, label: f.label, type: f.type, groupable: !!f.group })), ops: ['eq', 'neq', 'contains', 'gt', 'lt', 'gte', 'lte'] } });
});
router.post('/builder/run', HR, async (req, res) => {
  try {
    const b = req.body || {};
    const params = [];
    const where = [`e.deleted_at IS NULL`];
    if (b.activeOnly !== false) where.push(`e.status = 'active'`);
    for (const f of Array.isArray(b.filters) ? b.filters.slice(0, 8) : []) {
      const def = FIELDS[f.field];
      if (!def || (!OPS[f.op] && f.op !== 'contains')) return bad(res, 'One of the filters is not valid.');
      const val = String(f.value ?? '').trim().slice(0, 80);
      if (val === '') return bad(res, 'Give every filter a value.');
      if (def.type === 'number' && !Number.isFinite(Number(val))) return bad(res, `${def.label} needs a number.`);
      if (def.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(val)) return bad(res, `${def.label} needs a date like 2026-04-01.`);
      params.push(f.op === 'contains' ? `%${val}%` : (def.type === 'number' ? Number(val) : val));
      const lhs = def.cmp || def.sql;
      if (f.op === 'contains') where.push(`${def.sql}::text ILIKE $${params.length}`);
      else if (def.type === 'date') where.push(`${lhs} ${OPS[f.op]} $${params.length}::date`);
      else if (def.type === 'text') where.push(`LOWER(${def.sql}) ${OPS[f.op]} LOWER($${params.length})`);
      else where.push(`${lhs} ${OPS[f.op]} $${params.length}`);
    }
    let sql, columns;
    if (b.groupBy) {
      const g = FIELDS[b.groupBy];
      if (!g || !g.group) return bad(res, 'That cannot be grouped.');
      columns = [g.label, 'People'];
      sql = `SELECT ${g.sql} AS "${g.label}", COUNT(*)::int AS "People" FROM employees e WHERE ${where.join(' AND ')} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 500`;
    } else {
      const cols = (Array.isArray(b.columns) ? b.columns : []).filter(c => FIELDS[c]).slice(0, 12);
      if (!cols.length) return bad(res, 'Choose at least one column.');
      columns = cols.map(c => FIELDS[c].label);
      const sort = FIELDS[b.sortBy] ? `${FIELDS[b.sortBy].cmp || FIELDS[b.sortBy].sql} ${b.sortDir === 'desc' ? 'DESC' : 'ASC'} NULLS LAST` : 'e.first_name';
      sql = `SELECT ${cols.map(c => `${FIELDS[c].sql} AS "${FIELDS[c].label}"`).join(', ')} FROM employees e WHERE ${where.join(' AND ')} ORDER BY ${sort} LIMIT 2000`;
    }
    const rows = await q(sql, params);
    await logAudit(req, { action: 'EXPORT', resource: 'custom_report', resourceId: 'builder', changes: { summary: `Custom report run: ${columns.join(', ')} (${rows.length} rows)` } });
    res.json({ success: true, data: { columns, rows, truncated: rows.length >= 2000 } });
  } catch (e) { serverError(res, e); }
});

module.exports = router;
module.exports.sendAlertDigest = sendAlertDigest;
