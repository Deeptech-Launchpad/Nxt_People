/**
 * routes/exit-fnf.js — full & final settlement, mounted at /api/exit-fnf.
 *
 *   GET  /rules              F&F settings (deadline, encashment, notice rates)
 *   PUT  /rules              update them
 *   GET  /due                exits whose settlement is not paid, with due dates
 *   GET  /:reportId          compute the settlement (preview, writes nothing)
 *   POST /:reportId/apply    compute and save it onto the exit report
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { getFnfRules, computeFnf, applyFnf } = require('../utils/finalSettlement');

const HR = ['admin', 'director', 'hr_admin'];
const BASES = ['basic_da', 'gross'];

router.use(protect, authorize(...HR));

router.get('/rules', async (req, res) => {
  try {
    const codes = (await pool.query(
      `SELECT code, name FROM leave_types WHERE is_active AND pay_type IN ('paid','comp_off') AND code <> 'permission' ORDER BY sort_order NULLS LAST, name`)).rows;
    res.json({ success: true, data: { rules: await getFnfRules(pool), leaveTypes: codes } });
  } catch (err) { serverError(res, err); }
});

router.put('/rules', async (req, res) => {
  try {
    const b = req.body || {};
    const days = Number(b.deadlineWorkingDays);
    const encDiv = Number(b.encashDivisor);
    const notDiv = Number(b.noticeDivisor);
    if (!Number.isInteger(days) || days < 0 || days > 60) return res.status(400).json({ success: false, message: 'Deadline must be 0–60 working days.' });
    if (!(encDiv > 0) || !(notDiv > 0)) return res.status(400).json({ success: false, message: 'Divisors must be above zero.' });
    if (!BASES.includes(b.encashBasis) || !BASES.includes(b.noticeBasis)) return res.status(400).json({ success: false, message: 'Basis must be basic_da or gross.' });
    const codes = Array.isArray(b.encashLeaveCodes) ? b.encashLeaveCodes.map(String).filter(Boolean) : [];
    const r = await pool.query(
      `UPDATE fnf_rules SET deadline_working_days = $1, encash_leave_codes = $2, encash_basis = $3, encash_divisor = $4,
              notice_basis = $5, notice_divisor = $6, include_gratuity = $7, updated_by = $8, updated_at = NOW()
        WHERE id = 1 RETURNING *`,
      [days, codes, b.encashBasis, encDiv, b.noticeBasis, notDiv, b.includeGratuity !== false, req.user._id]);
    await logAudit(req, { action: 'exit.fnf_rules', resource: 'fnf_rules', resourceId: '1', changes: r.rows[0] });
    res.json({ success: true, data: await getFnfRules(pool), message: 'F&F settings saved' });
  } catch (err) { serverError(res, err); }
});

router.get('/due', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT r.id AS "reportId", r.employee_id AS "employeeId", e.employee_id AS "employeeCode",
              TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS "employeeName",
              COALESCE(r.final_relieving_date, r.proposed_relieving_date)::text AS "lastWorkingDay",
              r.fnf_status AS "fnfStatus", r.fnf_net_amount AS "netAmount", r.fnf_due_by::text AS "dueBy",
              r.fnf_computed_at AS "computedAt"
         FROM exit_interview_reports r JOIN employees e ON e.id = r.employee_id
        WHERE r.overall_status <> 'cancelled' AND r.fnf_status <> 'PAID'
          AND COALESCE(r.final_relieving_date, r.proposed_relieving_date) IS NOT NULL
        ORDER BY COALESCE(r.fnf_due_by, r.final_relieving_date, r.proposed_relieving_date)`);
    const today = new Date().toLocaleDateString('en-CA');
    const data = r.rows.map(x => ({ ...x, overdue: !!x.dueBy && x.dueBy < today }));
    res.json({ success: true, data });
  } catch (err) { serverError(res, err); }
});

router.get('/:reportId', async (req, res) => {
  try {
    res.json({ success: true, data: await computeFnf(pool, req.params.reportId) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    serverError(res, err);
  }
});

router.post('/:reportId/apply', async (req, res) => {
  try {
    const f = await applyFnf(pool, req.params.reportId, req.user._id);
    await logAudit(req, { action: 'exit.fnf_computed', resource: 'exit_interview_reports', resourceId: req.params.reportId, changes: f.totals });
    res.json({ success: true, data: f, message: 'Settlement saved to the exit report' });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    serverError(res, err);
  }
});

module.exports = router;
