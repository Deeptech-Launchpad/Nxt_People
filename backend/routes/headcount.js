/**
 * routes/headcount.js — headcount plan: how many people each department should
 * have this year, against how many it has, who joined and left, and how many
 * openings are already being hired for. Mounted at /api/headcount. HR only.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');

router.use(protect, authorize('admin', 'director', 'hr_admin'));
const bad = (res, msg, code = 400) => res.status(code).json({ success: false, message: msg });
const isUuid = (v) => /^[0-9a-f-]{36}$/i.test(String(v || ''));
const yearOf = (q) => { const y = Number(q); return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : new Date().getFullYear(); };

const JOINED = `COALESCE(e.date_of_joining, e.joining_date::date, DATE '1900-01-01')`;

router.get('/', async (req, res) => {
  try {
    const year = yearOf(req.query.year);
    const start = `${year}-01-01`, end = `${year}-12-31`;
    const people = (await pool.query(
      `SELECT COALESCE(NULLIF(TRIM(e.department), ''), 'Unassigned') AS department,
              COUNT(*) FILTER (WHERE e.status = 'active')::int AS current,
              COUNT(*) FILTER (WHERE ${JOINED} BETWEEN $1::date AND $2::date)::int AS joined,
              COUNT(*) FILTER (WHERE e.exit_date BETWEEN $1::date AND $2::date)::int AS left
         FROM employees e WHERE e.deleted_at IS NULL GROUP BY 1`, [start, end])).rows;
    const open = (await pool.query(
      `SELECT COALESCE(NULLIF(TRIM(department), ''), 'Unassigned') AS department, COALESCE(SUM(positions), 0)::int AS openings
         FROM job_openings WHERE status = 'open' GROUP BY 1`)).rows;
    const plans = (await pool.query(`SELECT id, department, planned, budget::float AS budget, notes FROM headcount_plans WHERE year = $1`, [year])).rows;

    const map = new Map();
    const row = (d) => { if (!map.has(d)) map.set(d, { department: d, current: 0, joined: 0, left: 0, openings: 0, planned: null, budget: null, notes: null, planId: null }); return map.get(d); };
    people.forEach(p => Object.assign(row(p.department), { current: p.current, joined: p.joined, left: p.left }));
    open.forEach(o => { row(o.department).openings = o.openings; });
    plans.forEach(p => Object.assign(row(p.department), { planned: p.planned, budget: p.budget, notes: p.notes, planId: p.id }));
    const rows = [...map.values()]
      .filter(r => r.current > 0 || r.planned != null || r.openings > 0)
      .map(r => {
        const gap = r.planned == null ? null : r.planned - r.current;
        return { ...r, gap, toHire: gap == null ? null : Math.max(0, gap - r.openings) };
      })
      .sort((a, b) => b.current - a.current || a.department.localeCompare(b.department));

    // Headcount at the end of each month — people who had joined and not yet left.
    const trend = (await pool.query(
      `SELECT to_char(m, 'YYYY-MM') AS month,
              (SELECT COUNT(*) FROM employees e WHERE e.deleted_at IS NULL AND ${JOINED} <= (m + interval '1 month - 1 day')::date
                  AND (e.exit_date IS NULL OR e.exit_date > (m + interval '1 month - 1 day')::date))::int AS headcount
         FROM generate_series($1::date, $2::date, interval '1 month') m
        WHERE m <= date_trunc('month', CURRENT_DATE) OR $3::int > EXTRACT(YEAR FROM CURRENT_DATE)::int
        ORDER BY m`, [start, end, year])).rows;

    const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
    res.json({ success: true, data: {
      year, rows, trend,
      totals: { current: sum('current'), planned: rows.some(r => r.planned != null) ? sum('planned') : null, joined: sum('joined'), left: sum('left'), openings: sum('openings'), toHire: sum('toHire') },
    } });
  } catch (e) { serverError(res, e); }
});

router.put('/plans', async (req, res) => {
  try {
    const { department, planned, budget, notes } = req.body || {};
    const year = Number(req.body.year);
    const p = Number(planned);
    const dept = String(department || '').trim().slice(0, 120);
    if (!dept) return bad(res, 'Choose a department.');
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return bad(res, 'Year is not valid.');
    if (!Number.isInteger(p) || p < 0 || p > 5000) return bad(res, 'Planned headcount must be a whole number from 0 to 5000.');
    const b = budget === '' || budget == null ? null : Number(budget);
    if (b != null && (!Number.isFinite(b) || b < 0)) return bad(res, 'Budget is not valid.');
    const r = await pool.query(
      `INSERT INTO headcount_plans (department, year, planned, budget, notes, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (department, year) DO UPDATE SET planned=$3, budget=$4, notes=$5, updated_by=$6, updated_at=NOW() RETURNING id`,
      [dept, year, p, b, String(notes || '').trim().slice(0, 400) || null, req.user._id]);
    await logAudit(req, { action: 'UPDATE', resource: 'headcount_plan', resourceId: r.rows[0].id, changes: { summary: `${dept} ${year}: planned ${p}` } });
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});

router.delete('/plans/:id', async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const r = await pool.query(`DELETE FROM headcount_plans WHERE id = $1 RETURNING department, year`, [req.params.id]);
    if (!r.rows[0]) return bad(res, 'Not found', 404);
    await logAudit(req, { action: 'DELETE', resource: 'headcount_plan', resourceId: req.params.id, changes: { summary: `${r.rows[0].department} ${r.rows[0].year} plan removed` } });
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});

module.exports = router;
