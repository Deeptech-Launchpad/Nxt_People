/* Payroll extras — HR / admin only.
 *
 *  Pay groups      GET/POST /groups · PUT/DELETE /groups/:id · GET /groups/:id/members · PUT /groups/:id/members
 *  Bank transfers  GET /transfers?month&year · PUT /transfers/:id/fail · PUT /transfers/:id/retry · GET /transfers/retry-file
 *  LOP correction  GET /lop-correction?month&year · POST /lop-correction/apply
 *  LWF             GET /lwf · PUT /lwf/:state · GET /lwf/register?month&year · POST /lwf/apply
 *  Opening bal.    GET /opening?fy · PUT /opening
 *  Parallel test   POST /parallel-test {month, year, rows:[{code, net}]}
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const payroll = require('./payroll');

const router = express.Router();
router.use(protect, authorize('admin', 'director', 'hr_admin'));

const bad = (res, m, c = 400) => res.status(c).json({ success: false, message: m });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FY = /^[0-9]{4}-[0-9]{2}$/;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const monthYear = (q) => {
  const m = Number(q.month) || new Date().getMonth() + 1, y = Number(q.year) || new Date().getFullYear();
  return m >= 1 && m <= 12 && y >= 2000 && y <= 2100 ? { m, y } : null;
};
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const nextMonth = (m, y) => (m === 12 ? { m: 1, y: y + 1 } : { m: m + 1, y });

/* ── Pay groups ───────────────────────────────────────────────────────── */
router.get('/groups', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT g.id, g.name, g.description, COUNT(e.id)::int AS members
         FROM pay_groups g LEFT JOIN employees e ON e.pay_group_id = g.id AND e.status = 'active'
        GROUP BY g.id ORDER BY g.name`);
    const un = Number((await pool.query(`SELECT COUNT(*) FROM employees WHERE status='active' AND pay_group_id IS NULL`)).rows[0].count);
    res.json({ success: true, data: { groups: r.rows, unassigned: un } });
  } catch (err) { serverError(res, err); }
});

router.post('/groups', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (name.length < 2) return bad(res, 'Give the group a name.');
    const dup = await pool.query(`SELECT 1 FROM pay_groups WHERE lower(name) = lower($1)`, [name]);
    if (dup.rowCount) return bad(res, 'A group with that name already exists.', 409);
    const r = await pool.query(`INSERT INTO pay_groups (name, description, created_by) VALUES ($1,$2,$3) RETURNING id`,
      [name.slice(0, 80), String(req.body?.description || '').slice(0, 300) || null, req.user._id]);
    await logAudit(req, { action: 'CREATE', resource: 'Pay group', resourceId: r.rows[0].id, changes: { summary: `pay group ${name}`, fields: [] } });
    res.status(201).json({ success: true, data: { id: r.rows[0].id }, message: 'Group created' });
  } catch (err) { serverError(res, err); }
});

router.put('/groups/:id', async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res, 'Not found', 404);
    const name = String(req.body?.name || '').trim();
    if (name.length < 2) return bad(res, 'Give the group a name.');
    const dup = await pool.query(`SELECT 1 FROM pay_groups WHERE lower(name) = lower($1) AND id <> $2`, [name, req.params.id]);
    if (dup.rowCount) return bad(res, 'A group with that name already exists.', 409);
    const r = await pool.query(`UPDATE pay_groups SET name=$1, description=$2 WHERE id=$3`, [name.slice(0, 80), String(req.body?.description || '').slice(0, 300) || null, req.params.id]);
    if (!r.rowCount) return bad(res, 'Not found', 404);
    res.json({ success: true, message: 'Saved' });
  } catch (err) { serverError(res, err); }
});

router.delete('/groups/:id', async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res, 'Not found', 404);
    await pool.query(`UPDATE employees SET pay_group_id = NULL WHERE pay_group_id = $1`, [req.params.id]);
    const r = await pool.query(`DELETE FROM pay_groups WHERE id = $1 RETURNING name`, [req.params.id]);
    if (!r.rowCount) return bad(res, 'Not found', 404);
    await logAudit(req, { action: 'DELETE', resource: 'Pay group', resourceId: req.params.id, changes: { summary: `pay group ${r.rows[0].name} removed`, fields: [] } });
    res.json({ success: true, message: 'Group removed. Its people are now unassigned.' });
  } catch (err) { serverError(res, err); }
});

router.get('/groups/:id/members', async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res, 'Not found', 404);
    const r = await pool.query(
      `SELECT e.id, e.employee_id AS code, e.first_name AS "firstName", e.last_name AS "lastName", e.department, e.pay_group_id AS "payGroupId",
              g.name AS "groupName"
         FROM employees e LEFT JOIN pay_groups g ON g.id = e.pay_group_id
        WHERE e.status = 'active' ORDER BY e.first_name`);
    res.json({ success: true, data: r.rows.map(x => ({ ...x, inGroup: x.payGroupId === req.params.id })) });
  } catch (err) { serverError(res, err); }
});

router.put('/groups/:id/members', async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res, 'Not found', 404);
    const ids = Array.isArray(req.body?.employeeIds) ? req.body.employeeIds.filter(x => UUID.test(String(x))) : [];
    if (!(await pool.query(`SELECT 1 FROM pay_groups WHERE id = $1`, [req.params.id])).rowCount) return bad(res, 'Not found', 404);
    await pool.query(`UPDATE employees SET pay_group_id = NULL WHERE pay_group_id = $1 AND NOT (id = ANY($2::uuid[]))`, [req.params.id, ids]);
    await pool.query(`UPDATE employees SET pay_group_id = $1 WHERE id = ANY($2::uuid[])`, [req.params.id, ids]);
    await logAudit(req, { action: 'UPDATE', resource: 'Pay group', resourceId: req.params.id, changes: { summary: `members set to ${ids.length}`, fields: [{ field: 'members', from: null, to: ids.length }] } });
    res.json({ success: true, message: `${ids.length} ${ids.length === 1 ? 'person' : 'people'} in this group` });
  } catch (err) { serverError(res, err); }
});

/* ── Failed bank transfers ────────────────────────────────────────────── */
const TRANSFER_SQL = `
  SELECT p.id, p.slip_number AS "slipNumber", p.net_pay AS "netPay", p.status,
         p.payment_exported_at AS "exportedAt", p.payment_status AS "paymentStatus",
         p.payment_failed_at AS "failedAt", p.payment_failure_reason AS "failureReason", p.payment_retry_count AS "retryCount",
         e.id AS "employeeId", e.employee_id AS code, e.first_name AS "firstName", e.last_name AS "lastName",
         e.bank_account AS "bankAccount", e.bank_ifsc AS "bankIfsc", e.bank_name AS "bankName"
    FROM payroll_payslips p JOIN employees e ON e.id = p.employee_id
   WHERE p.pay_month = $1 AND p.pay_year = $2 AND p.status IN ('locked','paid') AND p.superseded_by IS NULL`;

router.get('/transfers', async (req, res) => {
  try {
    const my = monthYear(req.query); if (!my) return bad(res, 'Pick a valid month.');
    const r = await pool.query(`${TRANSFER_SQL} ORDER BY e.first_name`, [my.m, my.y]);
    const rows = r.rows.map(x => ({ ...x, bankOk: !!(x.bankAccount && x.bankIfsc) }));
    res.json({ success: true, data: { rows, counts: {
      total: rows.length, failed: rows.filter(x => x.paymentStatus === 'failed').length,
      retry: rows.filter(x => x.paymentStatus === 'retry').length, notExported: rows.filter(x => !x.exportedAt).length,
    } } });
  } catch (err) { serverError(res, err); }
});

router.put('/transfers/:id/fail', async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res, 'Not found', 404);
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 3) return bad(res, 'Write why the bank rejected it (wrong account, closed account, …).');
    const r = await pool.query(
      `UPDATE payroll_payslips SET payment_status='failed', payment_failed_at=NOW(), payment_failure_reason=$2
        WHERE id=$1 AND status IN ('locked','paid') AND superseded_by IS NULL RETURNING pay_month, pay_year`, [req.params.id, reason.slice(0, 300)]);
    if (!r.rowCount) return bad(res, 'Payslip not found.', 404);
    await logAudit(req, { action: 'UPDATE', resource: 'Bank transfer', resourceId: req.params.id, changes: { summary: 'marked failed', fields: [{ field: 'paymentStatus', from: null, to: 'failed' }] } });
    res.json({ success: true, message: 'Marked as failed. Fix the bank details, then send it for retry.' });
  } catch (err) { serverError(res, err); }
});

router.put('/transfers/:id/retry', async (req, res) => {
  try {
    if (!UUID.test(req.params.id)) return bad(res, 'Not found', 404);
    const row = (await pool.query(
      `SELECT p.payment_status, e.bank_account, e.bank_ifsc FROM payroll_payslips p JOIN employees e ON e.id = p.employee_id
        WHERE p.id = $1 AND p.superseded_by IS NULL`, [req.params.id])).rows[0];
    if (!row) return bad(res, 'Payslip not found.', 404);
    if (row.payment_status !== 'failed') return bad(res, 'Only a failed transfer can be retried.', 409);
    if (!row.bank_account || !row.bank_ifsc) return bad(res, 'Add the account number and IFSC on the employee record first.');
    await pool.query(`UPDATE payroll_payslips SET payment_status='retry' WHERE id=$1`, [req.params.id]);
    res.json({ success: true, message: 'Ready for retry. It will be in the retry file.' });
  } catch (err) { serverError(res, err); }
});

router.get('/transfers/retry-file', async (req, res) => {
  try {
    const my = monthYear(req.query); if (!my) return bad(res, 'Pick a valid month.');
    const r = await pool.query(`${TRANSFER_SQL} AND p.payment_status = 'retry' ORDER BY e.first_name`, [my.m, my.y]);
    if (!r.rows.length) return bad(res, 'Nothing is marked for retry.', 404);
    await pool.query(`UPDATE payroll_payslips SET payment_status = NULL, payment_exported_at = NOW(), payment_retry_count = payment_retry_count + 1 WHERE id = ANY($1::uuid[])`, [r.rows.map(x => x.id)]);
    await logAudit(req, { action: 'EXPORT', resource: 'Bank transfer retry file', resourceId: `${my.y}-${my.m}`, changes: { summary: `${r.rows.length} retried`, fields: [] } });
    const lines = [['Beneficiary Name', 'Beneficiary A/c No', 'IFSC', 'Bank', 'Amount', 'Reference'].join(',')]
      .concat(r.rows.map(x => [`${x.firstName} ${x.lastName || ''}`.trim(), x.bankAccount, x.bankIfsc, x.bankName, x.netPay, x.slipNumber].map(csvCell).join(',')));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="neft-retry-${String(my.m).padStart(2, '0')}-${my.y}.csv"`);
    res.send(lines.join('\n'));
  } catch (err) { serverError(res, err); }
});

/* ── Last month's unpaid-days correction ──────────────────────────────── */
async function lopDifferences(m, y) {
  const ctx = await payroll.draftContext(m, y);
  const slips = (await pool.query(
    `SELECT p.id, p.employee_id, p.lop_days, p.lop_amount, p.working_days,
            e.employee_id AS code, e.first_name, e.last_name, e.joining_date, e.exit_date, e.status, e.state
       FROM payroll_payslips p JOIN employees e ON e.id = p.employee_id
      WHERE p.pay_month = $1 AND p.pay_year = $2 AND p.superseded_by IS NULL AND p.status IN ('locked','paid','draft')`, [m, y])).rows;
  const out = [];
  for (const s of slips) {
    const emp = { id: s.employee_id, first_name: s.first_name, last_name: s.last_name, joining_date: s.joining_date, exit_date: s.exit_date, status: s.status, state: s.state };
    const d = await payroll.computeDraftPayslip(pool, emp, ctx);
    if (!d || d.skip) continue;
    const oldDays = Number(s.lop_days) || 0, newDays = Number(d.lopDays) || 0;
    const diff = round2(oldDays - newDays);
    if (Math.abs(diff) < 0.01) continue;
    const perDay = oldDays > 0 ? Number(s.lop_amount) / oldDays : (newDays > 0 ? Number(d.lopAmount) / newDays : 0);
    out.push({ payslipId: s.id, employeeId: s.employee_id, code: s.code, name: `${s.first_name} ${s.last_name || ''}`.trim(),
      paidLopDays: oldDays, correctLopDays: newDays, differenceDays: diff, amount: round2(diff * perDay) });
  }
  return out;
}

router.get('/lop-correction', async (req, res) => {
  try {
    const my = monthYear(req.query); if (!my) return bad(res, 'Pick a valid month.');
    const rows = await lopDifferences(my.m, my.y);
    const nx = nextMonth(my.m, my.y);
    const tag = `LOP correction ${my.m}/${my.y}`;
    const done = new Set((await pool.query(`SELECT employee_id FROM payroll_adjustments WHERE pay_month=$1 AND pay_year=$2 AND reason LIKE $3`, [nx.m, nx.y, `${tag}%`])).rows.map(x => x.employee_id));
    res.json({ success: true, data: { month: my.m, year: my.y, appliesTo: nx, rows: rows.map(r => ({ ...r, applied: done.has(r.employeeId) })) } });
  } catch (err) { serverError(res, err); }
});

router.post('/lop-correction/apply', async (req, res) => {
  try {
    const my = monthYear(req.body || {}); if (!my) return bad(res, 'Pick a valid month.');
    const want = Array.isArray(req.body?.employeeIds) ? new Set(req.body.employeeIds.map(String)) : null;
    const rows = (await lopDifferences(my.m, my.y)).filter(r => !want || want.has(String(r.employeeId)));
    const nx = nextMonth(my.m, my.y);
    const tag = `LOP correction ${my.m}/${my.y}`;
    let made = 0, skipped = 0;
    for (const r of rows) {
      if (!r.amount) { skipped++; continue; }
      const dup = await pool.query(`SELECT 1 FROM payroll_adjustments WHERE employee_id=$1 AND pay_month=$2 AND pay_year=$3 AND reason LIKE $4`, [r.employeeId, nx.m, nx.y, `${tag}%`]);
      if (dup.rowCount) { skipped++; continue; }
      const refund = r.amount > 0; // fewer unpaid days than we deducted → pay it back
      await pool.query(`INSERT INTO payroll_adjustments (employee_id, pay_month, pay_year, type, amount, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [r.employeeId, nx.m, nx.y, refund ? 'bonus' : 'deduction', Math.abs(r.amount),
          `${tag}: ${r.paidLopDays} day(s) deducted, ${r.correctLopDays} correct`, req.user._id]);
      made++;
    }
    await logAudit(req, { action: 'CREATE', resource: 'LOP correction', resourceId: `${my.y}-${my.m}`, changes: { summary: `${made} adjustments for ${nx.m}/${nx.y}`, fields: [{ field: 'adjustments', from: null, to: made }] } });
    res.json({ success: true, message: `${made} adjustment${made === 1 ? '' : 's'} added to the ${nx.m}/${nx.y} payroll.${skipped ? ` ${skipped} skipped.` : ''}` });
  } catch (err) { serverError(res, err); }
});

/* ── Labour welfare fund ──────────────────────────────────────────────── */
router.get('/lwf', async (req, res) => {
  try {
    const states = (await pool.query(`SELECT state, COUNT(*)::int AS people FROM employees WHERE status='active' AND state IS NOT NULL AND state <> '' GROUP BY state ORDER BY state`)).rows;
    const rules = (await pool.query(`SELECT state, enabled, employee_amount AS "employeeAmount", employer_amount AS "employerAmount", months, note FROM lwf_rules`)).rows;
    const map = new Map(rules.map(r => [r.state.toLowerCase(), r]));
    const list = states.map(s => map.get(s.state.toLowerCase()) ? { ...map.get(s.state.toLowerCase()), people: s.people }
      : { state: s.state, enabled: false, employeeAmount: 0, employerAmount: 0, months: [], note: null, people: s.people });
    res.json({ success: true, data: list });
  } catch (err) { serverError(res, err); }
});

router.put('/lwf/:state', async (req, res) => {
  try {
    const state = String(req.params.state || '').trim();
    if (!state) return bad(res, 'State required.');
    const b = req.body || {};
    const emp = Number(b.employeeAmount), er = Number(b.employerAmount);
    if (!(emp >= 0) || !(er >= 0) || emp > 5000 || er > 5000) return bad(res, 'Amounts must be between 0 and 5000.');
    const months = Array.isArray(b.months) ? [...new Set(b.months.map(Number).filter(x => Number.isInteger(x) && x >= 1 && x <= 12))].sort((a, c) => a - c) : [];
    if (b.enabled && !months.length) return bad(res, 'Choose the month(s) it is collected in.');
    await pool.query(
      `INSERT INTO lwf_rules (state, enabled, employee_amount, employer_amount, months, note, updated_by) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)
       ON CONFLICT (state) DO UPDATE SET enabled=$2, employee_amount=$3, employer_amount=$4, months=$5::jsonb, note=$6, updated_by=$7, updated_at=NOW()`,
      [state, !!b.enabled, emp, er, JSON.stringify(months), String(b.note || '').slice(0, 300) || null, req.user._id]);
    await logAudit(req, { action: 'UPDATE', resource: 'LWF rule', resourceId: state, changes: { summary: `${state} LWF`, fields: [{ field: 'employeeAmount', from: null, to: emp }, { field: 'employerAmount', from: null, to: er }] } });
    res.json({ success: true, message: 'Saved' });
  } catch (err) { serverError(res, err); }
});

async function lwfRegister(m) {
  const r = await pool.query(
    `SELECT e.id, e.employee_id AS code, e.first_name, e.last_name, e.state, l.employee_amount, l.employer_amount
       FROM employees e JOIN lwf_rules l ON lower(l.state) = lower(e.state)
      WHERE e.status = 'active' AND l.enabled AND l.months @> to_jsonb($1::int) ORDER BY e.state, e.first_name`, [m]);
  return r.rows.map(x => ({ employeeId: x.id, code: x.code, name: `${x.first_name} ${x.last_name || ''}`.trim(), state: x.state,
    employeeAmount: Number(x.employee_amount), employerAmount: Number(x.employer_amount) }));
}

router.get('/lwf/register', async (req, res) => {
  try {
    const my = monthYear(req.query); if (!my) return bad(res, 'Pick a valid month.');
    const rows = await lwfRegister(my.m);
    const tag = `LWF ${my.m}/${my.y}`;
    const done = new Set((await pool.query(`SELECT employee_id FROM payroll_adjustments WHERE pay_month=$1 AND pay_year=$2 AND reason LIKE $3`, [my.m, my.y, `${tag}%`])).rows.map(x => x.employee_id));
    const out = rows.map(r => ({ ...r, applied: done.has(r.employeeId) }));
    res.json({ success: true, data: { rows: out, totals: { employee: round2(out.reduce((a, r) => a + r.employeeAmount, 0)), employer: round2(out.reduce((a, r) => a + r.employerAmount, 0)) } } });
  } catch (err) { serverError(res, err); }
});

router.post('/lwf/apply', async (req, res) => {
  try {
    const my = monthYear(req.body || {}); if (!my) return bad(res, 'Pick a valid month.');
    const rows = await lwfRegister(my.m);
    const tag = `LWF ${my.m}/${my.y}`;
    let made = 0;
    for (const r of rows) {
      if (!r.employeeAmount) continue;
      const dup = await pool.query(`SELECT 1 FROM payroll_adjustments WHERE employee_id=$1 AND pay_month=$2 AND pay_year=$3 AND reason LIKE $4`, [r.employeeId, my.m, my.y, `${tag}%`]);
      if (dup.rowCount) continue;
      await pool.query(`INSERT INTO payroll_adjustments (employee_id, pay_month, pay_year, type, amount, reason, created_by) VALUES ($1,$2,$3,'deduction',$4,$5,$6)`,
        [r.employeeId, my.m, my.y, r.employeeAmount, `${tag} (employee share)`, req.user._id]);
      made++;
    }
    await logAudit(req, { action: 'CREATE', resource: 'LWF deductions', resourceId: `${my.y}-${my.m}`, changes: { summary: `${made} deductions`, fields: [{ field: 'deductions', from: null, to: made }] } });
    res.json({ success: true, message: `${made} LWF deduction${made === 1 ? '' : 's'} added to the ${my.m}/${my.y} payroll. Run payroll after this.` });
  } catch (err) { serverError(res, err); }
});

/* ── Opening balances ─────────────────────────────────────────────────── */
router.get('/opening', async (req, res) => {
  try {
    const fy = String(req.query.fy || '');
    if (!FY.test(fy)) return bad(res, 'Give the financial year like 2026-27.');
    const r = await pool.query(
      `SELECT e.id AS "employeeId", e.employee_id AS code, e.first_name AS "firstName", e.last_name AS "lastName",
              o.gross, o.tds, o.pf, o.pt, o.esi, o.note, o.months_covered AS "monthsCovered"
         FROM employees e LEFT JOIN payroll_opening_balances o ON o.employee_id = e.id AND o.financial_year = $1
        WHERE e.status = 'active' ORDER BY e.first_name`, [fy]);
    res.json({ success: true, data: r.rows.map(x => ({ ...x, set: x.gross != null })) });
  } catch (err) { serverError(res, err); }
});

router.put('/opening', async (req, res) => {
  try {
    const fy = String(req.body?.fy || '');
    if (!FY.test(fy)) return bad(res, 'Give the financial year like 2026-27.');
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!rows.length || rows.length > 2000) return bad(res, 'Send between 1 and 2000 rows.');
    const codes = rows.filter(r => r.code).map(r => String(r.code).trim());
    const emps = (await pool.query(`SELECT id, employee_id FROM employees WHERE employee_id = ANY($1::text[])`, [codes])).rows;
    const byCode = new Map(emps.map(e => [e.employee_id, e.id]));
    let saved = 0; const unknown = [];
    for (const r of rows) {
      const id = r.employeeId && UUID.test(String(r.employeeId)) ? r.employeeId : byCode.get(String(r.code || '').trim());
      if (!id) { unknown.push(r.code || '?'); continue; }
      const n = (k) => { const v = Number(r[k]); return Number.isFinite(v) && v >= 0 ? round2(v) : 0; };
      const mc = r.monthsCovered === '' || r.monthsCovered == null ? null : Number(r.monthsCovered);
      if (mc !== null && (!Number.isInteger(mc) || mc < 0 || mc > 11)) { unknown.push(`${r.code || '?'} (months covered must be 0-11)`); continue; }
      await pool.query(
        `INSERT INTO payroll_opening_balances (employee_id, financial_year, gross, tds, pf, pt, esi, note, updated_by, months_covered) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::smallint)
         ON CONFLICT (employee_id, financial_year) DO UPDATE SET gross=$3, tds=$4, pf=$5, pt=$6, esi=$7, note=$8, updated_by=$9, months_covered=$10::smallint, updated_at=NOW()`,
        [id, fy, n('gross'), n('tds'), n('pf'), n('pt'), n('esi'), String(r.note || '').slice(0, 200) || null, req.user._id, mc]);
      saved++;
    }
    await logAudit(req, { action: 'UPDATE', resource: 'Opening balances', resourceId: fy, changes: { summary: `${saved} saved`, fields: [{ field: 'rows', from: null, to: saved }] } });
    res.json({ success: true, message: `${saved} saved.${unknown.length ? ` Not found: ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? '…' : ''}` : ''}`, data: { saved, unknown } });
  } catch (err) { serverError(res, err); }
});

/* ── Parallel-run comparison ──────────────────────────────────────────── */
router.post('/parallel-test', async (req, res) => {
  try {
    const my = monthYear(req.body || {}); if (!my) return bad(res, 'Pick a valid month.');
    const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 2000) : [];
    if (!rows.length) return bad(res, 'Upload the other system’s figures first.');
    const ctx = await payroll.draftContext(my.m, my.y);
    const emps = (await pool.query(
      `SELECT id, employee_id AS code, first_name, last_name, joining_date, exit_date, status, state FROM employees WHERE status = 'active'`)).rows;
    const byCode = new Map(emps.map(e => [String(e.code).trim().toLowerCase(), e]));
    const out = []; let matched = 0, differ = 0, missing = 0;
    for (const r of rows) {
      const e = byCode.get(String(r.code || '').trim().toLowerCase());
      const theirs = Number(r.net);
      if (!e) { out.push({ code: r.code, name: '', status: 'not_found', theirs }); missing++; continue; }
      const d = await payroll.computeDraftPayslip(pool, e, ctx);
      if (!d || d.skip) { out.push({ code: e.code, name: `${e.first_name} ${e.last_name || ''}`.trim(), status: 'no_structure', theirs }); missing++; continue; }
      const diff = round2(d.net - theirs);
      const ok = Math.abs(diff) <= 1;
      ok ? matched++ : differ++;
      out.push({ code: e.code, name: `${e.first_name} ${e.last_name || ''}`.trim(), status: ok ? 'match' : 'differs', ours: d.net, theirs, difference: diff,
        gross: d.gross, pf: d.pfE, esi: d.esiE, pt: d.pt, tds: d.tds, lopDays: d.lopDays });
    }
    res.json({ success: true, data: { month: my.m, year: my.y, matched, differ, missing, rows: out } });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
