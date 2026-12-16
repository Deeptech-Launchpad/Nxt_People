/* Payroll safety layer (plan #90–93). Advisory checks plus two optional
 * controls; nothing here changes how payroll is calculated.
 *
 *   GET  /api/payroll-safety/settings                    PUT same   {bigChangePct, requireTwoPerson}
 *   GET  /api/payroll-safety/:year/:month/checklist      what to confirm before running payroll
 *   GET  /api/payroll-safety/:year/:month/changes        pay that moved a lot since last month
 *   GET  /api/payroll-safety/:year/:month/signoff        who prepared / approved the run
 *   POST /api/payroll-safety/:year/:month/signoff/prepare|approve|reopen
 *   GET  /api/payroll-safety/:year/:month/holds          POST /holds   POST /holds/:id/release
 *
 * Two-person rule (when switched on): payslips for a month cannot be locked
 * until someone OTHER than the person who prepared the run has approved it.
 * A hold stops that one employee's payslip being locked or marked paid.
 * HR roles only; every change is audited.
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { openItems } = require('./attendance-lock');

const router = express.Router();
router.use(protect, authorize('admin', 'director', 'hr_admin'));
const bad = (res, m, c = 400) => res.status(c).json({ success: false, message: m });
const monthLabel = (y, m) => new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const nm = (r) => `${r.first_name || ''} ${r.last_name || ''}`.trim();

function parsePeriod(req, res) {
  const year = Number(req.params.year), month = Number(req.params.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) { bad(res, 'Choose a valid month'); return null; }
  return { year, month, mm: `${year}-${String(month).padStart(2, '0')}` };
}
const settings = async () => (await pool.query('SELECT big_change_pct AS "bigChangePct", require_two_person AS "requireTwoPerson" FROM payroll_safety_settings WHERE id=1')).rows[0];

router.get('/settings', async (_req, res) => { try { res.json({ success: true, data: await settings() }); } catch (e) { serverError(res, e); } });
router.put('/settings', async (req, res) => {
  try {
    const cur = await settings();
    const pct = req.body?.bigChangePct === undefined ? cur.bigChangePct : Number(req.body.bigChangePct);
    if (!Number.isInteger(pct) || pct < 1 || pct > 500) return bad(res, 'Alert threshold must be a whole number from 1 to 500 (%)');
    const two = req.body?.requireTwoPerson === undefined ? cur.requireTwoPerson : !!req.body.requireTwoPerson;
    await pool.query('UPDATE payroll_safety_settings SET big_change_pct=$1, require_two_person=$2, updated_by=$3, updated_at=NOW() WHERE id=1', [pct, two, req.user._id]);
    await logAudit(req, { action: 'payroll.safety_settings', resource: 'payroll_safety', resourceId: '1', changes: { from: cur, to: { bigChangePct: pct, requireTwoPerson: two } } });
    res.json({ success: true, data: { bigChangePct: pct, requireTwoPerson: two }, message: 'Saved' });
  } catch (e) { serverError(res, e); }
});

/* ── #90 checklist ───────────────────────────────────────────────────── */
router.get('/:year/:month/checklist', async (req, res) => {
  try {
    const P = parsePeriod(req, res); if (!P) return;
    const monthStart = `${P.mm}-01`;
    const next = P.month === 12 ? `${P.year + 1}-01-01` : `${P.year}-${String(P.month + 1).padStart(2, '0')}-01`;
    const checks = [];
    const add = (key, title, level, detail, link, sample) => checks.push({ key, title, level, detail, link: link || null, sample: sample || [] });

    const lock = (await pool.query('SELECT is_locked FROM attendance_month_locks WHERE month=$1', [P.mm])).rows[0];
    add('attendance', 'Attendance month is closed', lock?.is_locked ? 'ok' : 'warn',
      lock?.is_locked ? `${monthLabel(P.year, P.month)} attendance is locked, so pay will not shift.` : 'Attendance can still change. Close the month first so payroll uses fixed numbers.', '/attendance/month-close');

    const open = await openItems(P.mm);
    const waiting = open.regularizations + open.onDuty + open.leaves;
    add('pending', 'No requests waiting for this month', waiting ? 'warn' : 'ok',
      waiting ? `${open.regularizations} regularization, ${open.onDuty} on-duty and ${open.leaves} leave request(s) are still pending. They change loss-of-pay days.` : 'No regularization, on-duty or leave requests are pending.', '/team/inbox');

    // Active people with no salary structure in force this month.
    const noStruct = await pool.query(
      `SELECT e.first_name, e.last_name FROM employees e
        WHERE e.status='active' AND e.deleted_at IS NULL AND (e.joining_date IS NULL OR e.joining_date < $1::date)
          AND NOT EXISTS (SELECT 1 FROM salary_structures s WHERE s.employee_id=e.id AND s.effective_from < $1::date)
        ORDER BY e.first_name`, [next]);
    add('structure', 'Everyone has a salary structure', noStruct.rowCount ? 'warn' : 'ok',
      noStruct.rowCount ? `${noStruct.rowCount} active employee(s) have no salary structure and will not be paid.` : 'Every active employee has a salary structure.', '/payroll/setup', noStruct.rows.slice(0, 6).map(nm));

    const withStruct = `FROM employees e WHERE e.status='active' AND e.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM salary_structures s WHERE s.employee_id=e.id AND s.effective_from < $1::date)`;
    const noBank = await pool.query(`SELECT e.first_name, e.last_name ${withStruct} AND (COALESCE(TRIM(e.bank_account),'')='' OR COALESCE(TRIM(e.bank_ifsc),'')='') ORDER BY e.first_name`, [next]);
    add('bank', 'Bank details are complete', noBank.rowCount ? 'warn' : 'ok',
      noBank.rowCount ? `${noBank.rowCount} paid employee(s) are missing a bank account or IFSC.` : 'Everyone being paid has bank details.', '/employees', noBank.rows.slice(0, 6).map(nm));
    const noPan = await pool.query(`SELECT e.first_name, e.last_name ${withStruct} AND COALESCE(TRIM(e.pan_number),'')='' ORDER BY e.first_name`, [next]);
    add('pan', 'PAN is on file', noPan.rowCount ? 'warn' : 'ok',
      noPan.rowCount ? `${noPan.rowCount} paid employee(s) have no PAN. Tax may be deducted at a higher rate.` : 'Everyone being paid has a PAN.', '/employees', noPan.rows.slice(0, 6).map(nm));

    const decl = await pool.query(`SELECT COUNT(*)::int n FROM payroll_tax_declarations WHERE status='submitted'`);
    add('declarations', 'Tax declarations reviewed', decl.rows[0].n ? 'warn' : 'ok',
      decl.rows[0].n ? `${decl.rows[0].n} tax declaration(s) are waiting for review.` : 'No tax declarations are waiting.', '/payroll/declarations');

    const claims = await pool.query(`SELECT COUNT(*)::int n, COALESCE(SUM(amount),0)::float total FROM compensation_claims WHERE status='approved' AND claim_date < $1::date`, [next]);
    add('claims', 'Approved expense claims', 'info',
      claims.rows[0].n ? `${claims.rows[0].n} approved claim(s) worth ₹${Math.round(claims.rows[0].total).toLocaleString('en-IN')} will be paid with this run.` : 'No approved claims waiting to be paid.', '/more-services/compensation');

    const mv = await pool.query(
      `SELECT (SELECT COUNT(*) FROM employees WHERE joining_date >= $1::date AND joining_date < $2::date AND deleted_at IS NULL)::int AS joiners,
              (SELECT COUNT(*) FROM employees WHERE notice_period_end_date >= $1::date AND notice_period_end_date < $2::date AND status IN ('resigned','inactive'))::int AS leavers`, [monthStart, next]);
    add('movement', 'Joiners and leavers', 'info', `${mv.rows[0].joiners} joiner(s) and ${mv.rows[0].leavers} leaver(s) this month. Check their part-month pay.`, '/team/onboarding');

    const slips = await pool.query(`SELECT status, COUNT(*)::int n FROM payroll_payslips WHERE pay_year=$1 AND pay_month=$2 AND superseded_by IS NULL GROUP BY 1`, [P.year, P.month]);
    const total = slips.rows.reduce((a, r) => a + r.n, 0);
    add('drafts', 'Payslips generated', total ? 'ok' : 'warn',
      total ? `${total} payslip(s): ${slips.rows.map(r => `${r.n} ${r.status}`).join(', ')}.` : 'No payslips have been generated for this month yet.', '/payroll/run');

    const holds = await pool.query(`SELECT COUNT(*)::int n FROM payroll_holds WHERE pay_year=$1 AND pay_month=$2 AND released_at IS NULL`, [P.year, P.month]);
    add('holds', 'Salaries on hold', 'info', holds.rows[0].n ? `${holds.rows[0].n} salary(ies) are on hold and will not be locked or paid.` : 'No salaries are on hold.');

    const attention = checks.filter(c => c.level === 'warn').length;
    res.json({ success: true, data: { period: monthLabel(P.year, P.month), ready: attention === 0, attention, checks } });
  } catch (e) { serverError(res, e); }
});

/* ── #91 big-change alert ────────────────────────────────────────────── */
router.get('/:year/:month/changes', async (req, res) => {
  try {
    const P = parsePeriod(req, res); if (!P) return;
    const prevMonth = P.month === 1 ? 12 : P.month - 1, prevYear = P.month === 1 ? P.year - 1 : P.year;
    const { bigChangePct } = await settings();
    const q = (y, m) => pool.query(
      `SELECT p.employee_id, p.net_pay::float AS net, e.first_name, e.last_name, e.employee_id AS code
         FROM payroll_payslips p JOIN employees e ON e.id = p.employee_id
        WHERE p.pay_year=$1 AND p.pay_month=$2 AND p.superseded_by IS NULL`, [y, m]);
    const [cur, prev] = await Promise.all([q(P.year, P.month), q(prevYear, prevMonth)]);
    const before = new Map(prev.rows.map(r => [r.employee_id, r]));
    const now = new Map(cur.rows.map(r => [r.employee_id, r]));
    const flags = [];
    for (const r of cur.rows) {
      const b = before.get(r.employee_id);
      const base = { employeeId: r.employee_id, name: nm(r), code: r.code, current: r.net, previous: b ? b.net : null };
      if (r.net <= 0) flags.push({ ...base, kind: 'zero', note: 'Net pay is zero or negative', pct: null });
      else if (!b) flags.push({ ...base, kind: 'new', note: 'Not paid last month', pct: null });
      else if (b.net > 0) {
        const pct = ((r.net - b.net) / b.net) * 100;
        if (Math.abs(pct) >= bigChangePct) flags.push({ ...base, kind: pct > 0 ? 'up' : 'down', note: `${pct > 0 ? 'Up' : 'Down'} ${Math.abs(pct).toFixed(0)}% from last month`, pct: Math.round(pct * 10) / 10 });
      }
    }
    for (const b of prev.rows) if (!now.has(b.employee_id)) flags.push({ employeeId: b.employee_id, name: nm(b), code: b.code, current: null, previous: b.net, kind: 'missing', note: 'Paid last month, no payslip this month', pct: null });
    const order = { zero: 0, missing: 1, down: 2, up: 3, new: 4 };
    flags.sort((a, b) => order[a.kind] - order[b.kind] || Math.abs(b.pct || 0) - Math.abs(a.pct || 0));
    res.json({ success: true, data: { threshold: bigChangePct, compared: monthLabel(prevYear, prevMonth), payslips: cur.rowCount, flags } });
  } catch (e) { serverError(res, e); }
});

/* ── #92 two-person sign-off ─────────────────────────────────────────── */
const signoffRow = async (P) => (await pool.query(
  `SELECT s.status, s.prepared_at AS "preparedAt", s.approved_at AS "approvedAt", s.note, s.prepared_by AS "preparedById", s.approved_by AS "approvedById",
          TRIM(CONCAT(pb.first_name,' ',pb.last_name)) AS "preparedBy", TRIM(CONCAT(ab.first_name,' ',ab.last_name)) AS "approvedBy"
     FROM payroll_run_signoffs s LEFT JOIN employees pb ON pb.id=s.prepared_by LEFT JOIN employees ab ON ab.id=s.approved_by
    WHERE s.pay_year=$1 AND s.pay_month=$2`, [P.year, P.month])).rows[0] || null;

router.get('/:year/:month/signoff', async (req, res) => {
  try { const P = parsePeriod(req, res); if (!P) return; res.json({ success: true, data: { signoff: await signoffRow(P), ...(await settings()) } }); } catch (e) { serverError(res, e); }
});
router.post('/:year/:month/signoff/prepare', async (req, res) => {
  try {
    const P = parsePeriod(req, res); if (!P) return;
    const n = Number((await pool.query(`SELECT COUNT(*) n FROM payroll_payslips WHERE pay_year=$1 AND pay_month=$2 AND superseded_by IS NULL`, [P.year, P.month])).rows[0].n);
    if (!n) return bad(res, 'Generate this month’s payslips before sending them for approval');
    const ex = await signoffRow(P);
    if (ex?.status === 'approved') return bad(res, 'This month is already approved', 409);
    const note = String(req.body?.note || '').trim().slice(0, 500) || null;
    await pool.query(
      `INSERT INTO payroll_run_signoffs (pay_year, pay_month, status, prepared_by, prepared_at, note) VALUES ($1,$2,'prepared',$3,NOW(),$4)
       ON CONFLICT (pay_year, pay_month) DO UPDATE SET status='prepared', prepared_by=$3, prepared_at=NOW(), note=$4, approved_by=NULL, approved_at=NULL`,
      [P.year, P.month, req.user._id, note]);
    await logAudit(req, { action: 'payroll.signoff_prepare', resource: 'payroll_run', resourceId: P.mm, changes: { payslips: n } });
    res.json({ success: true, message: 'Sent for a second person to approve' });
  } catch (e) { serverError(res, e); }
});
router.post('/:year/:month/signoff/approve', async (req, res) => {
  try {
    const P = parsePeriod(req, res); if (!P) return;
    const ex = await signoffRow(P);
    if (!ex) return bad(res, 'Nothing has been sent for approval yet', 404);
    if (ex.status === 'approved') return bad(res, 'Already approved', 409);
    if (String(ex.preparedById) === String(req.user._id)) return bad(res, 'A different person must approve this. You prepared it.', 403);
    await pool.query(`UPDATE payroll_run_signoffs SET status='approved', approved_by=$3, approved_at=NOW() WHERE pay_year=$1 AND pay_month=$2`, [P.year, P.month, req.user._id]);
    await logAudit(req, { action: 'payroll.signoff_approve', resource: 'payroll_run', resourceId: P.mm, changes: { preparedBy: ex.preparedBy } });
    res.json({ success: true, message: 'Approved. Payslips can now be locked.' });
  } catch (e) { serverError(res, e); }
});
router.post('/:year/:month/signoff/reopen', async (req, res) => {
  try {
    const P = parsePeriod(req, res); if (!P) return;
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    if (reason.length < 5) return bad(res, 'Say why you are reopening it');
    const r = await pool.query('DELETE FROM payroll_run_signoffs WHERE pay_year=$1 AND pay_month=$2 RETURNING status', [P.year, P.month]);
    if (!r.rowCount) return bad(res, 'Nothing to reopen', 404);
    await logAudit(req, { action: 'payroll.signoff_reopen', resource: 'payroll_run', resourceId: P.mm, changes: { reason, was: r.rows[0].status } });
    res.json({ success: true, message: 'Sign-off cleared' });
  } catch (e) { serverError(res, e); }
});

/* ── #93 hold / release salary ───────────────────────────────────────── */
router.get('/:year/:month/holds', async (req, res) => {
  try {
    const P = parsePeriod(req, res); if (!P) return;
    const r = await pool.query(
      `SELECT h.id AS "_id", h.employee_id AS "employeeId", h.reason, h.held_at AS "heldAt", h.released_at AS "releasedAt", h.release_note AS "releaseNote",
              e.first_name AS "firstName", e.last_name AS "lastName", e.employee_id AS code,
              TRIM(CONCAT(hb.first_name,' ',hb.last_name)) AS "heldBy"
         FROM payroll_holds h JOIN employees e ON e.id=h.employee_id LEFT JOIN employees hb ON hb.id=h.held_by
        WHERE h.pay_year=$1 AND h.pay_month=$2 ORDER BY h.released_at IS NOT NULL, h.held_at DESC`, [P.year, P.month]);
    res.json({ success: true, data: r.rows });
  } catch (e) { serverError(res, e); }
});
router.post('/:year/:month/holds', async (req, res) => {
  try {
    const P = parsePeriod(req, res); if (!P) return;
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    if (reason.length < 3) return bad(res, 'Give a reason for holding the salary');
    const emp = (await pool.query('SELECT id FROM employees WHERE id=$1 AND deleted_at IS NULL', [req.body?.employeeId])).rows[0];
    if (!emp) return bad(res, 'Choose an employee', 404);
    const locked = (await pool.query(`SELECT 1 FROM payroll_payslips WHERE employee_id=$1 AND pay_year=$2 AND pay_month=$3 AND status IN ('paid') AND superseded_by IS NULL`, [emp.id, P.year, P.month])).rowCount;
    if (locked) return bad(res, 'This salary has already been paid', 409);
    try {
      const r = await pool.query('INSERT INTO payroll_holds (employee_id, pay_year, pay_month, reason, held_by) VALUES ($1,$2,$3,$4,$5) RETURNING id', [emp.id, P.year, P.month, reason, req.user._id]);
      await logAudit(req, { action: 'payroll.hold', resource: 'payroll_hold', resourceId: r.rows[0].id, changes: { employeeId: emp.id, period: P.mm, reason } });
      res.status(201).json({ success: true, message: 'Salary put on hold' });
    } catch (e) { if (e.code === '23505') return bad(res, 'This salary is already on hold', 409); throw e; }
  } catch (e) { serverError(res, e); }
});
router.post('/holds/:id/release', async (req, res) => {
  try {
    const note = String(req.body?.note || '').trim().slice(0, 500) || null;
    const r = await pool.query(`UPDATE payroll_holds SET released_at=NOW(), released_by=$2, release_note=$3 WHERE id=$1 AND released_at IS NULL RETURNING id, employee_id`, [req.params.id, req.user._id, note]);
    if (!r.rowCount) return bad(res, 'That hold is not active', 404);
    await logAudit(req, { action: 'payroll.release', resource: 'payroll_hold', resourceId: r.rows[0].id, changes: { employeeId: r.rows[0].employee_id, note } });
    res.json({ success: true, message: 'Hold released' });
  } catch (e) { serverError(res, e); }
});

module.exports = router;
