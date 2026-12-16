/**
 * routes/project-hours.js — project hours set against attendance.
 *
 * Time logged on projects (time_logs) and hours actually attended
 * (attendance.working_hours) are kept in different places, so nothing said
 * whether a person's project hours made sense. This joins them:
 *   - per project: hours and billable hours
 *   - per person: attended vs logged, how much of the day is unaccounted for
 *   - flagged days: more logged than attended, or time logged on a day with no
 *     attendance at all
 * It only reports; it never edits a log. Mounted at /api/project-hours.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { isFullAccess, reportsScope } = require('../utils/roles');
const { serverError } = require('../utils/serverError');

router.use(protect);

const TOLERANCE = 0.5; // hours — rounding, breaks and a forgotten timer stop are normal
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

function range(q) {
  const now = new Date();
  const from = isDate(q.from) ? q.from : new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString('en-CA');
  const to = isDate(q.to) ? q.to : now.toLocaleDateString('en-CA');
  return { from, to };
}

/** The flag for one person-day, or null. */
function flagFor(logged, attended) {
  if (logged <= 0) return null;
  if (attended <= 0) return 'No attendance that day';
  if (logged > attended + TOLERANCE) return `Logged ${round1(logged)} h but attended ${round1(attended)} h`;
  return null;
}

router.get('/', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    const { from, to } = range(req.query);
    const projectId = req.query.projectId || null;
    if (projectId && !/^[0-9a-f-]{36}$/i.test(projectId)) return res.status(400).json({ success: false, message: 'Invalid project' });

    // Who may be seen: everyone for HR, otherwise the manager's own reports and themselves.
    const sc = reportsScope(req.user, 'e', 4, 'direct');
    const params = [from, to, projectId];
    let scopeSql = '';
    if (!isFullAccess(req.user.role)) {
      params.push(...sc.params); // $4
      params.push(req.user._id); // $5
      scopeSql = `AND ((TRUE ${sc.clause}) OR e.id = $5)`;
    }

    // Everyone in scope who logged something in the range (on the chosen project, if any).
    const people = (await pool.query(
      `SELECT DISTINCT e.id, e.first_name, e.last_name, e.department, e.employee_id AS code
         FROM time_logs tl JOIN employees e ON e.id = tl.employee_id
        WHERE tl.date BETWEEN $1::date AND $2::date AND ($3::uuid IS NULL OR tl.project_id = $3::uuid)
          AND e.deleted_at IS NULL ${scopeSql}`, params)).rows;
    const ids = people.map(p => p.id);

    const byDay = ids.length ? (await pool.query(
      `SELECT employee_id, date::text AS d, SUM(hours)::float AS logged,
              SUM(CASE WHEN project_id IS NOT DISTINCT FROM $4::uuid THEN hours ELSE 0 END)::float AS on_project
         FROM time_logs WHERE employee_id = ANY($1::uuid[]) AND date BETWEEN $2::date AND $3::date
        GROUP BY employee_id, date`, [ids, from, to, projectId])).rows : [];
    const att = ids.length ? (await pool.query(
      `SELECT employee_id, date::text AS d, SUM(COALESCE(working_hours,0))::float AS attended
         FROM attendance WHERE employee_id = ANY($1::uuid[]) AND date BETWEEN $2::date AND $3::date
        GROUP BY employee_id, date`, [ids, from, to])).rows : [];
    const attMap = new Map(att.map(a => [`${a.employee_id}|${a.d}`, a.attended]));

    const flags = [];
    const per = new Map(people.map(p => [p.id, {
      employeeId: p.id, name: `${p.first_name || ''} ${p.last_name || ''}`.trim(), code: p.code, department: p.department,
      attended: 0, logged: 0, onProject: 0, flaggedDays: 0,
    }]));
    for (const row of byDay) {
      const P = per.get(row.employee_id);
      const attended = attMap.get(`${row.employee_id}|${row.d}`) || 0;
      P.logged += row.logged;
      P.onProject += projectId ? row.on_project : row.logged;
      const why = flagFor(row.logged, attended);
      if (why) { P.flaggedDays++; flags.push({ employeeId: P.employeeId, name: P.name, date: row.d, logged: round1(row.logged), attended: round1(attended), reason: why }); }
    }
    // Attended hours over the whole range, for the same people (days with no log count too).
    const attAll = ids.length ? (await pool.query(
      `SELECT employee_id, SUM(COALESCE(working_hours,0))::float AS h FROM attendance
        WHERE employee_id = ANY($1::uuid[]) AND date BETWEEN $2::date AND $3::date GROUP BY employee_id`, [ids, from, to])).rows : [];
    for (const a of attAll) per.get(a.employee_id).attended = a.h;

    const persons = [...per.values()].map(p => ({
      ...p, attended: round1(p.attended), logged: round1(p.logged), onProject: round1(p.onProject),
      utilisation: p.attended > 0 ? Math.round((p.logged / p.attended) * 100) : null,
      unlogged: round1(Math.max(0, p.attended - p.logged)),
    })).sort((a, b) => b.logged - a.logged);

    const projects = ids.length ? (await pool.query(
      `SELECT p.id, p.name, SUM(tl.hours)::float AS hours, SUM(CASE WHEN tl.billable THEN tl.hours ELSE 0 END)::float AS billable,
              COUNT(DISTINCT tl.employee_id)::int AS people
         FROM time_logs tl LEFT JOIN projects p ON p.id = tl.project_id
        WHERE tl.employee_id = ANY($1::uuid[]) AND tl.date BETWEEN $2::date AND $3::date
          AND ($4::uuid IS NULL OR tl.project_id = $4::uuid)
        GROUP BY p.id, p.name ORDER BY hours DESC`, [ids, from, to, projectId])).rows : [];

    const totalLogged = persons.reduce((s, p) => s + p.logged, 0);
    const totalAtt = persons.reduce((s, p) => s + p.attended, 0);
    flags.sort((a, b) => (a.date < b.date ? 1 : -1));
    res.json({
      success: true,
      data: {
        range: { from, to },
        summary: {
          people: persons.length, logged: round1(totalLogged), attended: round1(totalAtt),
          utilisation: totalAtt > 0 ? Math.round((totalLogged / totalAtt) * 100) : null,
          billable: round1(projects.reduce((s, p) => s + p.billable, 0)), flaggedDays: flags.length,
        },
        projects: projects.map(p => ({ id: p.id, name: p.name || 'No project', hours: round1(p.hours), billable: round1(p.billable), people: p.people })),
        persons, flags: flags.slice(0, 200),
      },
    });
  } catch (err) { serverError(res, err); }
});

/** A person's own week: what they logged each day against what they attended. */
router.get('/my', async (req, res) => {
  try {
    const { from, to } = range(req.query);
    const rows = (await pool.query(
      `WITH d AS (SELECT generate_series($2::date, $3::date, '1 day')::date AS day)
       SELECT d.day::text AS date,
              COALESCE((SELECT SUM(hours) FROM time_logs WHERE employee_id = $1 AND date = d.day), 0)::float AS logged,
              COALESCE((SELECT SUM(COALESCE(working_hours,0)) FROM attendance WHERE employee_id = $1 AND date = d.day), 0)::float AS attended
         FROM d ORDER BY d.day`, [req.user._id, from, to])).rows;
    res.json({ success: true, data: rows.map(r => ({ ...r, logged: round1(r.logged), attended: round1(r.attended), flag: flagFor(r.logged, r.attended) })) });
  } catch (err) { serverError(res, err); }
});

/** Shared with time-logs.js: a gentle warning when a day's log does not fit attendance. */
async function dayWarning(employeeId, date) {
  const r = (await pool.query(
    `SELECT COALESCE((SELECT SUM(hours) FROM time_logs WHERE employee_id = $1 AND date = $2::date), 0)::float AS logged,
            COALESCE((SELECT SUM(COALESCE(working_hours,0)) FROM attendance WHERE employee_id = $1 AND date = $2::date), 0)::float AS attended`,
    [employeeId, date])).rows[0];
  const why = flagFor(r.logged, r.attended);
  if (!why) return null;
  return r.attended <= 0
    ? `You have logged ${round1(r.logged)} h for this day, but there is no attendance for it.`
    : `You have logged ${round1(r.logged)} h for this day but attended ${round1(r.attended)} h. Check the entries.`;
}

module.exports = router;
module.exports.dayWarning = dayWarning;
