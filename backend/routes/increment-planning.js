/**
 * routes/increment-planning.js — plan the yearly increment round before any
 * proposal exists: set a budget, give each person a percentage, see the total
 * against the budget, then submit. Submitting creates ordinary PENDING
 * proposals, so the existing approve/reject (and arrears, and revision-letter)
 * flow applies unchanged — a plan never changes anyone's salary by itself.
 * Mounted at /api/increment-planning.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { resolveSalaryStructure } = require('../utils/payroll-calc');
const { serverError } = require('../utils/serverError');
const { proposeIncrement, grossOf } = require('./payroll-increments');

router.use(protect, authorize('admin', 'director', 'hr_admin'));
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

/** Everyone who could be given an increment, with what HR needs to decide. */
async function candidates(effectiveDate) {
  const eff = new Date(`${effectiveDate}T00:00:00`);
  const emps = (await pool.query(
    `SELECT e.id, e.employee_id AS code, e.first_name, e.last_name, e.department, e.designation,
            COALESCE(e.date_of_joining, e.joining_date::date)::text AS joined,
            (SELECT MAX(i.effective_date)::text FROM payroll_increments i WHERE i.employee_id = e.id AND i.status = 'approved') AS "lastIncrement",
            (SELECT r.overall_rating FROM performance_reviews r WHERE r.employee_id = e.id AND r.overall_rating IS NOT NULL
               ORDER BY r.period_end DESC NULLS LAST, r.created_at DESC LIMIT 1) AS rating,
            EXISTS (SELECT 1 FROM payroll_increments i WHERE i.employee_id = e.id AND i.status = 'pending') AS "hasPending"
       FROM employees e
      WHERE e.status = 'active' AND e.deleted_at IS NULL
      ORDER BY e.first_name, e.last_name`)).rows;
  const out = [];
  for (const e of emps) {
    const st = await resolveSalaryStructure(pool, e.id, eff);
    out.push({
      employeeId: e.id, code: e.code, name: `${e.first_name || ''} ${e.last_name || ''}`.trim(),
      department: e.department, designation: e.designation, joined: e.joined,
      lastIncrement: e.lastIncrement, rating: e.rating, hasPending: e.hasPending,
      currentGross: st ? grossOf(st) : null,
    });
  }
  return out;
}

router.get('/plans', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT p.id, p.name, p.effective_date::text AS "effectiveDate", p.budget_percent AS "budgetPercent", p.status,
              p.submitted_at AS "submittedAt", p.created_at AS "createdAt",
              (SELECT COUNT(*) FROM increment_plan_items i WHERE i.plan_id = p.id AND i.percent > 0)::int AS people
         FROM increment_plans p ORDER BY p.created_at DESC`);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.post('/plans', async (req, res) => {
  try {
    const { name, effectiveDate, budgetPercent } = req.body || {};
    if (!String(name || '').trim()) return res.status(400).json({ success: false, message: 'Give the plan a name.' });
    if (!isDate(effectiveDate)) return res.status(400).json({ success: false, message: 'Choose the effective date.' });
    const b = Number(budgetPercent);
    if (!Number.isFinite(b) || b < 0 || b > 100) return res.status(400).json({ success: false, message: 'Budget must be between 0 and 100 percent.' });
    const r = await pool.query(
      `INSERT INTO increment_plans (name, effective_date, budget_percent, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
      [String(name).trim().slice(0, 120), effectiveDate, b, req.user._id]);
    await logAudit(req, { action: 'CREATE', resource: 'increment_plan', resourceId: r.rows[0].id, changes: { name, effectiveDate, budgetPercent: b } });
    res.status(201).json({ success: true, id: r.rows[0].id });
  } catch (err) { serverError(res, err); }
});

router.get('/plans/:id', async (req, res) => {
  try {
    const p = (await pool.query(
      `SELECT id, name, effective_date::text AS "effectiveDate", budget_percent AS "budgetPercent", status FROM increment_plans WHERE id = $1`, [req.params.id])).rows[0];
    if (!p) return res.status(404).json({ success: false, message: 'Plan not found' });
    const items = (await pool.query(
      `SELECT employee_id AS "employeeId", percent, note, increment_id AS "incrementId", skip_reason AS "skipReason" FROM increment_plan_items WHERE plan_id = $1`, [p.id])).rows;
    const byEmp = new Map(items.map(i => [i.employeeId, i]));
    const people = (await candidates(p.effectiveDate)).map(c => {
      const it = byEmp.get(c.employeeId);
      return { ...c, percent: it ? Number(it.percent) : 0, note: it?.note || '', incrementId: it?.incrementId || null, skipReason: it?.skipReason || null };
    });
    res.json({ success: true, data: { plan: p, people } });
  } catch (err) { serverError(res, err); }
});

/** Replace the percentages. Anyone not listed (or at 0) is out of the plan. */
router.put('/plans/:id/items', async (req, res) => {
  const client = await pool.connect();
  try {
    const p = (await client.query(`SELECT status FROM increment_plans WHERE id = $1`, [req.params.id])).rows[0];
    if (!p) return res.status(404).json({ success: false, message: 'Plan not found' });
    if (p.status !== 'draft') return res.status(400).json({ success: false, message: 'This plan was already submitted.' });
    const rows = Array.isArray(req.body.items) ? req.body.items : [];
    for (const r of rows) {
      const pc = Number(r.percent);
      if (!r.employeeId || !Number.isFinite(pc) || pc < 0 || pc > 200) return res.status(400).json({ success: false, message: 'Each percentage must be between 0 and 200.' });
    }
    await client.query('BEGIN');
    await client.query(`DELETE FROM increment_plan_items WHERE plan_id = $1`, [req.params.id]);
    for (const r of rows) {
      if (Number(r.percent) > 0) {
        await client.query(`INSERT INTO increment_plan_items (plan_id, employee_id, percent, note) VALUES ($1,$2,$3,$4)`,
          [req.params.id, r.employeeId, round2(r.percent), String(r.note || '').slice(0, 300) || null]);
      }
    }
    if (req.body.budgetPercent !== undefined) {
      const b = Number(req.body.budgetPercent);
      if (Number.isFinite(b) && b >= 0 && b <= 100) await client.query(`UPDATE increment_plans SET budget_percent = $1 WHERE id = $2`, [b, req.params.id]);
    }
    await client.query('COMMIT');
    res.json({ success: true });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23503' || err.code === '22P02') return res.status(400).json({ success: false, message: 'One of the employees in the list does not exist.' });
    serverError(res, err);
  } finally { client.release(); }
});

/** Turn the plan into pending proposals. Someone who cannot be proposed is skipped with a reason. */
router.post('/plans/:id/submit', async (req, res) => {
  try {
    const claim = (await pool.query(
      `UPDATE increment_plans SET status = 'submitted', submitted_at = NOW() WHERE id = $1 AND status = 'draft'
       RETURNING id, effective_date::text AS eff`, [req.params.id])).rows[0];
    if (!claim) return res.status(400).json({ success: false, message: 'This plan is missing or was already submitted.' });
    const items = (await pool.query(
      `SELECT i.employee_id, i.percent, e.status FROM increment_plan_items i JOIN employees e ON e.id = i.employee_id
        WHERE i.plan_id = $1 AND i.percent > 0`, [claim.id])).rows;
    const eff = new Date(`${claim.eff}T00:00:00`);
    let created = 0; const skipped = [];
    for (const it of items) {
      const skip = async (reason) => {
        await pool.query(`UPDATE increment_plan_items SET skip_reason = $1 WHERE plan_id = $2 AND employee_id = $3`, [reason, claim.id, it.employee_id]);
        skipped.push({ employeeId: it.employee_id, reason });
      };
      if (it.status !== 'active') { await skip('No longer active'); continue; }
      const st = await resolveSalaryStructure(pool, it.employee_id, eff);
      if (!st) { await skip('No salary structure'); continue; }
      const proposed = round2(grossOf(st) * (1 + Number(it.percent) / 100));
      try {
        const out = await proposeIncrement(pool, { employeeId: it.employee_id, proposedGross: proposed, effectiveDate: claim.eff, proposedBy: req.user._id, planId: claim.id });
        await pool.query(`UPDATE increment_plan_items SET increment_id = $1 WHERE plan_id = $2 AND employee_id = $3`, [out.id, claim.id, it.employee_id]);
        created++;
      } catch (err) {
        await skip(err.code === '23505' ? 'Already has a pending increment' : (err.message || 'Could not propose').slice(0, 200));
      }
    }
    await logAudit(req, { action: 'SUBMIT', resource: 'increment_plan', resourceId: claim.id, changes: { created, skipped: skipped.length } });
    res.json({ success: true, created, skipped, message: `${created} proposal${created === 1 ? '' : 's'} created${skipped.length ? `, ${skipped.length} skipped` : ''}. They now wait for approval.` });
  } catch (err) { serverError(res, err); }
});

router.delete('/plans/:id', async (req, res) => {
  try {
    const r = await pool.query(`DELETE FROM increment_plans WHERE id = $1 AND status = 'draft' RETURNING id`, [req.params.id]);
    if (!r.rows[0]) return res.status(400).json({ success: false, message: 'Only a draft plan can be deleted.' });
    await logAudit(req, { action: 'DELETE', resource: 'increment_plan', resourceId: req.params.id });
    res.json({ success: true });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
