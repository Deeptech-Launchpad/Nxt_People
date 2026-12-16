/**
 * routes/payroll-wage-rules.js — Code on Wages settings, mounted at
 * /api/payroll/wage-rules.
 *
 *   GET    /                       half-of-pay rule settings + minimum wage table
 *   PUT    /                       update the half-of-pay settings
 *   POST   /minimum-wages          add a minimum wage rate (state, skill level, date)
 *   DELETE /minimum-wages/:id      remove a rate entered by mistake
 *   PUT    /employees/:id/skill    set an employee's skill category
 *   GET    /check                  every active employee whose pay breaks a rule
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { checkStructure } = require('../utils/wageRules');

const PAYROLL_ADMIN = ['admin', 'director', 'hr_admin'];
const SKILLS = ['unskilled', 'semi_skilled', 'skilled', 'highly_skilled'];

router.use(protect, authorize(...PAYROLL_ADMIN));

router.get('/', async (req, res) => {
  try {
    const rules = (await pool.query(
      `SELECT min_wage_share AS "minWageShare", apply_to_pf AS "applyToPf",
              da_component_names AS "daComponentNames", updated_at AS "updatedAt"
         FROM payroll_wage_rules WHERE id = 1`)).rows[0] || null;
    const wages = (await pool.query(
      `SELECT id, state, skill_level AS "skillLevel", monthly_amount AS "monthlyAmount",
              effective_from::text AS "effectiveFrom", notes
         FROM minimum_wages ORDER BY state, skill_level, effective_from DESC`)).rows;
    const states = (await pool.query(
      `SELECT DISTINCT state FROM employees WHERE status = 'active' AND state IS NOT NULL AND state <> '' ORDER BY state`)).rows.map(r => r.state);
    res.json({ success: true, data: { rules, minimumWages: wages, employeeStates: states, skillLevels: SKILLS } });
  } catch (err) { serverError(res, err); }
});

router.put('/', async (req, res) => {
  try {
    const b = req.body || {};
    const share = Number(b.minWageShare ?? 0.5);
    if (!(share > 0 && share <= 1)) return res.status(400).json({ success: false, message: 'The share must be a fraction between 0 and 1, such as 0.5' });
    const names = Array.isArray(b.daComponentNames)
      ? b.daComponentNames.map(x => String(x).trim()).filter(Boolean)
      : ['DA', 'Dearness Allowance'];
    const r = await pool.query(
      `UPDATE payroll_wage_rules SET min_wage_share = $1, apply_to_pf = $2, da_component_names = $3,
              updated_by = $4, updated_at = NOW() WHERE id = 1
       RETURNING min_wage_share AS "minWageShare", apply_to_pf AS "applyToPf", da_component_names AS "daComponentNames"`,
      [share, !!b.applyToPf, names, req.user._id]);
    await logAudit(req, { action: 'payroll.wage_rules', resource: 'payroll_wage_rules', resourceId: '1', changes: r.rows[0] });
    res.json({ success: true, data: r.rows[0], message: 'Wage rules saved' });
  } catch (err) { serverError(res, err); }
});

router.post('/minimum-wages', async (req, res) => {
  try {
    const b = req.body || {};
    const state = String(b.state || '').trim();
    const amount = Number(b.monthlyAmount);
    if (!state) return res.status(400).json({ success: false, message: 'State is required' });
    if (!SKILLS.includes(b.skillLevel)) return res.status(400).json({ success: false, message: `Skill level must be one of ${SKILLS.join(', ')}` });
    if (!(amount > 0)) return res.status(400).json({ success: false, message: 'Monthly amount must be more than zero' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.effectiveFrom || '')) return res.status(400).json({ success: false, message: 'Effective date is required (YYYY-MM-DD)' });
    const r = await pool.query(
      `INSERT INTO minimum_wages (state, skill_level, monthly_amount, effective_from, notes, created_by)
       VALUES ($1,$2,$3,$4::date,$5,$6)
       ON CONFLICT (state, skill_level, effective_from) DO UPDATE SET monthly_amount = EXCLUDED.monthly_amount, notes = EXCLUDED.notes
       RETURNING id, state, skill_level AS "skillLevel", monthly_amount AS "monthlyAmount", effective_from::text AS "effectiveFrom", notes`,
      [state, b.skillLevel, amount, b.effectiveFrom, b.notes || null, req.user._id]);
    await logAudit(req, { action: 'payroll.minimum_wage', resource: 'minimum_wages', resourceId: r.rows[0].id, changes: r.rows[0] });
    res.status(201).json({ success: true, data: r.rows[0], message: 'Minimum wage saved' });
  } catch (err) { serverError(res, err); }
});

router.delete('/minimum-wages/:id', async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM minimum_wages WHERE id = $1 RETURNING id, state, skill_level, monthly_amount', [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ success: false, message: 'Rate not found' });
    await logAudit(req, { action: 'payroll.minimum_wage.delete', resource: 'minimum_wages', resourceId: req.params.id, changes: r.rows[0] });
    res.json({ success: true, message: 'Rate removed' });
  } catch (err) { serverError(res, err); }
});

router.put('/employees/:id/skill', async (req, res) => {
  try {
    const skill = req.body?.skillCategory;
    if (!SKILLS.includes(skill)) return res.status(400).json({ success: false, message: `Skill must be one of ${SKILLS.join(', ')}` });
    const r = await pool.query('UPDATE employees SET skill_category = $1 WHERE id = $2 RETURNING id', [skill, req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ success: false, message: 'Employee not found' });
    await logAudit(req, { action: 'employee.skill_category', resource: 'employees', resourceId: req.params.id, changes: { skillCategory: skill } });
    res.json({ success: true, message: 'Skill category saved' });
  } catch (err) { serverError(res, err); }
});

/* Every active employee whose current salary breaks a wage rule — the list
 * HR works through after entering minimum wages or changing the rules. */
router.get('/check', async (req, res) => {
  try {
    const today = new Date().toLocaleDateString('en-CA');
    const rows = (await pool.query(
      `SELECT e.id, e.employee_id AS "employeeId", e.first_name || ' ' || COALESCE(e.last_name,'') AS name,
              e.state, e.skill_category AS "skillCategory",
              s.basic, s.hra, s.conveyance, s.other_components AS "otherComponents"
         FROM employees e
         JOIN LATERAL (SELECT * FROM salary_structures ss WHERE ss.employee_id = e.id AND ss.effective_from <= $1::date
                        ORDER BY ss.effective_from DESC LIMIT 1) s ON TRUE
        WHERE e.status = 'active' ORDER BY e.first_name`, [today])).rows;
    const out = [];
    for (const r of rows) {
      const c = await checkStructure(pool, { basic: r.basic, hra: r.hra, conveyance: r.conveyance, components: r.otherComponents },
        { state: r.state, skillCategory: r.skillCategory });
      if (c.issues.length) out.push({ id: r.id, employeeId: r.employeeId, name: r.name.trim(), state: r.state, skillCategory: r.skillCategory, wage: c.wage, issues: c.issues });
    }
    res.json({ success: true, data: out, checked: rows.length });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
