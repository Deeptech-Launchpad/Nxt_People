/**
 * routes/payroll-mypay.js — My Pay extras, mounted at /api/payroll/mypay.
 *
 * Employee
 *   GET    /statement?fy=             yearly salary statement (JSON)
 *   GET    /statement/pdf?fy=         same, as PDF
 *   GET    /form16?fy=                Form 16 Part B figures, and whether Part A is uploaded
 *   GET    /form16/pdf?fy=            Part B as PDF
 *   GET    /form16/part-a?fy=         Part A file uploaded by HR
 *   GET    /payslips/:id/explain      what each payslip line means
 *   GET    /advances                  my salary advances and the rules
 *   POST   /advances                  request an advance { amount, months, reason }
 *   POST   /advances/:id/cancel       cancel a pending request
 *
 * HR (admin, director, hr_admin)
 *   GET    /admin/form16/:employeeId/pdf?fy=   any employee's Part B
 *   POST   /admin/form16/:employeeId/part-a    upload Part A (multipart: file, financialYear)
 *   GET    /admin/form16?fy=                   who has Part A uploaded
 *   GET    /admin/advances?status=             advance requests
 *   PUT    /admin/advances/:id                 approve or reject { action, amount, months, note }
 *   GET    /admin/advance-rules, PUT /admin/advance-rules
 */
const express = require('express');
const path = require('path');
const multer = require('multer');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const store = require('../utils/documentStore');
const { yearlyStatement, form16PartB, fyRange } = require('../utils/form16');
const { statementPdf, form16Pdf } = require('../utils/payPdfs');
const { explainPayslip } = require('../utils/payslipExplain');
const { createNotification } = require('./notifications');

const HR = ['admin', 'director', 'hr_admin'];
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const currentFY = () => {
  const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
};
const fail = (res, err) => (err.status ? res.status(err.status).json({ success: false, message: err.message }) : serverError(res, err));

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, path.extname(file.originalname).toLowerCase() === '.pdf'),
});

router.use(protect);

async function empHeader(employeeId) {
  return (await pool.query(
    `SELECT TRIM(CONCAT(first_name, ' ', last_name)) AS name, employee_id AS code, pan_number AS pan FROM employees WHERE id = $1`,
    [employeeId])).rows[0] || {};
}
const sendPdf = (res, buf, name) => {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(buf);
};

/* ── Statement and Form 16 ───────────────────────────────────────────── */

router.get('/statement', async (req, res) => {
  try { res.json({ success: true, data: await yearlyStatement(pool, req.user._id, req.query.fy || currentFY()) }); }
  catch (err) { fail(res, err); }
});

router.get('/statement/pdf', async (req, res) => {
  try {
    const fy = req.query.fy || currentFY();
    const st = await yearlyStatement(pool, req.user._id, fy);
    if (!st.months.length) return res.status(404).json({ success: false, message: `No released payslips in FY ${fy}.` });
    sendPdf(res, await statementPdf(st, await empHeader(req.user._id)), `salary-statement-${fy}.pdf`);
  } catch (err) { fail(res, err); }
});

router.get('/form16', async (req, res) => {
  try {
    const fy = req.query.fy || currentFY();
    const data = await form16PartB(pool, req.user._id, fy);
    const a = (await pool.query(`SELECT uploaded_at FROM form16_part_a WHERE employee_id = $1 AND financial_year = $2`, [req.user._id, fy])).rows[0];
    res.json({ success: true, data: { ...data, partAUploadedAt: a?.uploaded_at || null } });
  } catch (err) { fail(res, err); }
});

router.get('/form16/pdf', async (req, res) => {
  try {
    const fy = req.query.fy || currentFY();
    const f = await form16PartB(pool, req.user._id, fy);
    if (!f.monthsPaid) return res.status(404).json({ success: false, message: `No released payslips in FY ${fy}.` });
    sendPdf(res, await form16Pdf(f), `form16-partB-${fy}.pdf`);
  } catch (err) { fail(res, err); }
});

async function sendPartA(res, employeeId, fy) {
  const a = (await pool.query(`SELECT * FROM form16_part_a WHERE employee_id = $1 AND financial_year = $2`, [employeeId, fy])).rows[0];
  if (!a) return res.status(404).json({ success: false, message: 'Part A is not uploaded yet.' });
  const buf = store.readDocument({ folder: a.folder, storedName: a.stored_name, encrypted: a.is_encrypted });
  if (!buf) return res.status(404).json({ success: false, message: 'The file is missing from the server.' });
  return sendPdf(res, buf, `form16-partA-${fy}.pdf`);
}

router.get('/form16/part-a', async (req, res) => {
  try { await sendPartA(res, req.user._id, req.query.fy || currentFY()); } catch (err) { fail(res, err); }
});

/* ── Payslip explanations ────────────────────────────────────────────── */

router.get('/payslips/:id/explain', async (req, res) => {
  try {
    const p = (await pool.query(`SELECT * FROM payroll_payslips WHERE id = $1`, [req.params.id])).rows[0];
    if (!p) return res.status(404).json({ success: false, message: 'Payslip not found' });
    const own = String(p.employee_id) === String(req.user._id);
    if (!own && !HR.includes(req.user.role)) return res.status(403).json({ success: false, message: 'Forbidden' });
    if (own && !['locked', 'paid'].includes(p.status)) return res.status(404).json({ success: false, message: 'Payslip not found' });
    res.json({ success: true, data: await explainPayslip(pool, p) });
  } catch (err) { fail(res, err); }
});

/* ── Salary advance ──────────────────────────────────────────────────── */

async function advanceRules() {
  const r = (await pool.query(`SELECT * FROM advance_rules WHERE id = 1`)).rows[0] || {};
  return {
    enabled: r.enabled !== false, maxTimesNet: Number(r.max_times_net ?? 1), maxMonths: Number(r.max_months ?? 3),
    minServiceDays: Number(r.min_service_days ?? 90), oneOpenAtATime: r.one_open_at_a_time !== false,
  };
}

/** The most an employee may borrow now, and why not if they cannot. */
async function advanceLimit(employeeId, rules) {
  const e = (await pool.query(
    `SELECT COALESCE(date_of_joining, joining_date)::date AS joined FROM employees WHERE id = $1`, [employeeId])).rows[0];
  const net = Number((await pool.query(
    `SELECT net_pay FROM payroll_payslips WHERE employee_id = $1 AND status IN ('locked','paid') AND superseded_by IS NULL
      ORDER BY pay_year DESC, pay_month DESC LIMIT 1`, [employeeId])).rows[0]?.net_pay || 0);
  const reasons = [];
  if (!rules.enabled) reasons.push('Salary advances are turned off.');
  const days = e?.joined ? Math.floor((Date.now() - new Date(e.joined).getTime()) / 86400000) : 0;
  if (days < rules.minServiceDays) reasons.push(`Available after ${rules.minServiceDays} days of service.`);
  if (!net) reasons.push('Available after your first payslip.');
  if (rules.oneOpenAtATime) {
    const open = (await pool.query(
      `SELECT 1 FROM salary_advances a LEFT JOIN payroll_loans l ON l.id = a.loan_id
        WHERE a.employee_id = $1 AND (a.status = 'pending' OR (a.status = 'approved' AND l.status = 'active')) LIMIT 1`, [employeeId])).rows[0];
    if (open) reasons.push('You already have an advance pending or being recovered.');
  }
  return { maxAmount: round2(net * rules.maxTimesNet), lastNet: net, reasons, eligible: reasons.length === 0 };
}

const ADV_COLS = `a.id, a.amount, a.months, a.reason, a.status, a.approved_amount AS "approvedAmount", a.approved_months AS "approvedMonths",
  a.review_note AS "reviewNote", a.reviewed_at AS "reviewedAt", a.created_at AS "createdAt",
  l.principal AS "loanPrincipal", l.recovered AS "loanRecovered", l.monthly_recovery AS "monthlyRecovery", l.status AS "loanStatus"`;

router.get('/advances', async (req, res) => {
  try {
    const rules = await advanceRules();
    const list = (await pool.query(
      `SELECT ${ADV_COLS} FROM salary_advances a LEFT JOIN payroll_loans l ON l.id = a.loan_id
        WHERE a.employee_id = $1 ORDER BY a.created_at DESC`, [req.user._id])).rows;
    res.json({ success: true, data: { rules, limit: await advanceLimit(req.user._id, rules), advances: list } });
  } catch (err) { fail(res, err); }
});

router.post('/advances', async (req, res) => {
  try {
    const rules = await advanceRules();
    const lim = await advanceLimit(req.user._id, rules);
    if (!lim.eligible) return res.status(400).json({ success: false, message: lim.reasons[0] });
    const amount = round2(req.body.amount);
    const months = Number(req.body.months);
    if (!(amount > 0)) return res.status(400).json({ success: false, message: 'Enter the amount you need.' });
    if (amount > lim.maxAmount) return res.status(400).json({ success: false, message: `You can ask for up to Rs. ${lim.maxAmount.toLocaleString('en-IN')}.` });
    if (!Number.isInteger(months) || months < 1 || months > rules.maxMonths) {
      return res.status(400).json({ success: false, message: `Repay over 1 to ${rules.maxMonths} months.` });
    }
    const reason = String(req.body.reason || '').trim().slice(0, 500);
    if (!reason) return res.status(400).json({ success: false, message: 'Say briefly what the advance is for.' });
    const r = await pool.query(
      `INSERT INTO salary_advances (employee_id, amount, months, reason) VALUES ($1,$2,$3,$4) RETURNING id`,
      [req.user._id, amount, months, reason]);
    const hr = (await pool.query(
      `SELECT id FROM employees WHERE role = ANY($1) AND deleted_at IS NULL AND status NOT IN ('inactive','resigned','terminated')`, [HR])).rows;
    const who = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || 'An employee';
    for (const h of hr) {
      if (String(h.id) !== String(req.user._id)) {
        await createNotification(h.id, 'info', 'Salary advance request', `${who} asked for an advance of Rs. ${amount.toLocaleString('en-IN')} over ${months} month(s).`, '/payroll/loans').catch(() => {});
      }
    }
    res.status(201).json({ success: true, id: r.rows[0].id, message: 'Request sent to HR' });
  } catch (err) { fail(res, err); }
});

router.post('/advances/:id/cancel', async (req, res) => {
  try {
    const r = await pool.query(
      `UPDATE salary_advances SET status = 'cancelled' WHERE id = $1 AND employee_id = $2 AND status = 'pending' RETURNING id`,
      [req.params.id, req.user._id]);
    if (!r.rows[0]) return res.status(400).json({ success: false, message: 'Only a pending request can be cancelled.' });
    res.json({ success: true, message: 'Request cancelled' });
  } catch (err) { fail(res, err); }
});

/* ── HR ──────────────────────────────────────────────────────────────── */

router.get('/admin/form16', authorize(...HR), async (req, res) => {
  try {
    const fy = req.query.fy || currentFY();
    const { start, end } = fyRange(fy);
    const r = await pool.query(
      `SELECT e.id, e.employee_id AS code, TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS name, e.pan_number AS pan,
              a.uploaded_at AS "partAUploadedAt", COUNT(p.id)::int AS "payslips"
         FROM employees e
         JOIN payroll_payslips p ON p.employee_id = e.id AND p.status IN ('locked','paid') AND p.superseded_by IS NULL
              AND ((p.pay_year = $2 AND p.pay_month >= 4) OR (p.pay_year = $3 AND p.pay_month <= 3))
         LEFT JOIN form16_part_a a ON a.employee_id = e.id AND a.financial_year = $1
        GROUP BY e.id, a.uploaded_at ORDER BY name`, [fy, start, end]);
    res.json({ success: true, data: r.rows, financialYear: fy });
  } catch (err) { fail(res, err); }
});

router.get('/admin/form16/:employeeId/pdf', authorize(...HR), async (req, res) => {
  try {
    const fy = req.query.fy || currentFY();
    const f = await form16PartB(pool, req.params.employeeId, fy);
    if (!f.monthsPaid) return res.status(404).json({ success: false, message: `No released payslips in FY ${fy}.` });
    sendPdf(res, await form16Pdf(f), `form16-partB-${f.employee.code || 'employee'}-${fy}.pdf`);
  } catch (err) { fail(res, err); }
});

router.get('/admin/form16/:employeeId/part-a', authorize(...HR), async (req, res) => {
  try { await sendPartA(res, req.params.employeeId, req.query.fy || currentFY()); } catch (err) { fail(res, err); }
});

router.post('/admin/form16/:employeeId/part-a', authorize(...HR), pdfUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'Attach the Part A PDF from TRACES (up to 5 MB).' });
    const fy = req.body.financialYear || currentFY();
    fyRange(fy);
    const emp = (await pool.query(
      `SELECT employee_id AS "employeeId", first_name AS "firstName", last_name AS "lastName", document_folder AS "folder"
         FROM employees WHERE id = $1`, [req.params.employeeId])).rows[0];
    if (!emp) return res.status(404).json({ success: false, message: 'Employee not found' });
    const old = (await pool.query(`SELECT folder, stored_name FROM form16_part_a WHERE employee_id = $1 AND financial_year = $2`, [req.params.employeeId, fy])).rows[0];
    const written = store.storeDocument({ employee: emp, folder: emp.folder, buffer: req.file.buffer, originalName: req.file.originalname, label: `form16-partA-${fy}` });
    try {
      await pool.query(
        `INSERT INTO form16_part_a (employee_id, financial_year, folder, stored_name, original_name, is_encrypted, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (employee_id, financial_year) DO UPDATE SET folder = EXCLUDED.folder, stored_name = EXCLUDED.stored_name,
           original_name = EXCLUDED.original_name, is_encrypted = EXCLUDED.is_encrypted, uploaded_by = EXCLUDED.uploaded_by, uploaded_at = NOW()`,
        [req.params.employeeId, fy, written.folder, written.storedName, req.file.originalname, written.encrypted, req.user._id]);
    } catch (err) {
      store.deleteDocument({ folder: written.folder, storedName: written.storedName });
      throw err;
    }
    if (old) store.deleteDocument({ folder: old.folder, storedName: old.stored_name });
    await logAudit(req, { action: 'payroll.form16_part_a', resource: 'form16_part_a', resourceId: `${req.params.employeeId}/${fy}`, changes: { file: req.file.originalname } });
    await createNotification(req.params.employeeId, 'info', 'Form 16 ready', `Your Form 16 for FY ${fy} is ready in My Pay.`, '/payroll/my').catch(() => {});
    res.json({ success: true, message: 'Part A uploaded' });
  } catch (err) {
    if (err.userFacing) return res.status(500).json({ success: false, message: err.message });
    fail(res, err);
  }
});

router.get('/admin/advances', authorize(...HR), async (req, res) => {
  try {
    const status = req.query.status || 'pending';
    const r = await pool.query(
      `SELECT ${ADV_COLS}, e.id AS "employeeId", e.employee_id AS "employeeCode", TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS "employeeName"
         FROM salary_advances a JOIN employees e ON e.id = a.employee_id LEFT JOIN payroll_loans l ON l.id = a.loan_id
        WHERE a.status = $1 ORDER BY a.created_at DESC`, [status]);
    res.json({ success: true, data: r.rows });
  } catch (err) { fail(res, err); }
});

router.put('/admin/advances/:id', authorize(...HR), async (req, res) => {
  const client = await pool.connect();
  try {
    const action = req.body.action;
    if (!['approve', 'reject'].includes(action)) return res.status(400).json({ success: false, message: 'Action must be approve or reject.' });
    await client.query('BEGIN');
    const a = (await client.query(`SELECT * FROM salary_advances WHERE id = $1 FOR UPDATE`, [req.params.id])).rows[0];
    if (!a || a.status !== 'pending') { await client.query('ROLLBACK'); return res.status(400).json({ success: false, message: 'Only a pending request can be decided.' }); }
    if (String(a.employee_id) === String(req.user._id)) { await client.query('ROLLBACK'); return res.status(403).json({ success: false, message: 'You cannot decide your own request.' }); }
    const note = String(req.body.note || '').trim() || null;
    let message;
    if (action === 'reject') {
      if (!note) { await client.query('ROLLBACK'); return res.status(400).json({ success: false, message: 'Give a reason; the employee sees it.' }); }
      await client.query(`UPDATE salary_advances SET status = 'rejected', review_note = $2, reviewed_by = $3, reviewed_at = NOW() WHERE id = $1`, [a.id, note, req.user._id]);
      message = `Your salary advance request was declined: ${note}`;
    } else {
      const amount = req.body.amount != null && req.body.amount !== '' ? round2(req.body.amount) : Number(a.amount);
      const months = req.body.months != null && req.body.months !== '' ? Number(req.body.months) : a.months;
      if (!(amount > 0) || !Number.isInteger(months) || months < 1) { await client.query('ROLLBACK'); return res.status(400).json({ success: false, message: 'Amount and months must be positive.' }); }
      const monthly = Math.ceil((amount / months) * 100) / 100;
      const loan = (await client.query(
        `INSERT INTO payroll_loans (employee_id, principal, monthly_recovery, notes, created_by, issued_at)
         VALUES ($1,$2,$3,$4,$5,CURRENT_DATE) RETURNING id`,
        [a.employee_id, amount, monthly, `Salary advance (${months} month${months === 1 ? '' : 's'})`, req.user._id])).rows[0];
      await client.query(
        `UPDATE salary_advances SET status = 'approved', approved_amount = $2, approved_months = $3, review_note = $4,
                reviewed_by = $5, reviewed_at = NOW(), loan_id = $6 WHERE id = $1`,
        [a.id, amount, months, note, req.user._id, loan.id]);
      message = `Your salary advance of Rs. ${amount.toLocaleString('en-IN')} is approved. Rs. ${monthly.toLocaleString('en-IN')} will be recovered from each of the next ${months} payslip(s).`;
    }
    await client.query('COMMIT');
    await logAudit(req, { action: `payroll.advance_${action}`, resource: 'salary_advances', resourceId: a.id, changes: req.body });
    await createNotification(a.employee_id, action === 'approve' ? 'info' : 'alert', action === 'approve' ? 'Salary advance approved' : 'Salary advance declined', message, '/payroll/my').catch(() => {});
    res.json({ success: true, message: action === 'approve' ? 'Approved. Recovery starts with the next payroll.' : 'Request declined' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    fail(res, err);
  } finally { client.release(); }
});

router.get('/admin/advance-rules', authorize(...HR), async (req, res) => {
  try { res.json({ success: true, data: await advanceRules() }); } catch (err) { fail(res, err); }
});

router.put('/admin/advance-rules', authorize(...HR), async (req, res) => {
  try {
    const b = req.body || {};
    const maxTimesNet = Number(b.maxTimesNet), maxMonths = Number(b.maxMonths), minServiceDays = Number(b.minServiceDays);
    if (!(maxTimesNet > 0 && maxTimesNet <= 12)) return res.status(400).json({ success: false, message: 'Maximum must be above 0 and at most 12 times net pay.' });
    if (!Number.isInteger(maxMonths) || maxMonths < 1 || maxMonths > 24) return res.status(400).json({ success: false, message: 'Months must be 1 to 24.' });
    if (!Number.isInteger(minServiceDays) || minServiceDays < 0) return res.status(400).json({ success: false, message: 'Service days must be zero or more.' });
    await pool.query(
      `UPDATE advance_rules SET enabled = $1, max_times_net = $2, max_months = $3, min_service_days = $4, one_open_at_a_time = $5,
              updated_by = $6, updated_at = NOW() WHERE id = 1`,
      [b.enabled !== false, maxTimesNet, maxMonths, minServiceDays, b.oneOpenAtATime !== false, req.user._id]);
    await logAudit(req, { action: 'payroll.advance_rules', resource: 'advance_rules', resourceId: '1', changes: b });
    res.json({ success: true, data: await advanceRules(), message: 'Advance rules saved' });
  } catch (err) { fail(res, err); }
});

module.exports = router;
