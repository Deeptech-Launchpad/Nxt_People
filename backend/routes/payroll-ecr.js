/**
 * routes/payroll-ecr.js — the monthly PF return file (ECR) built from finalised
 * payslips, ready to upload on the EPFO employer portal, plus the challan totals.
 *
 * Layout used (EPFO ECR text file, one member per line, fields joined by "#~#"):
 *   UAN · member name · gross wages · EPF wages · EPS wages · EDLI wages ·
 *   EPF contribution (member 12%) · EPS contribution (8.33%) ·
 *   EPF–EPS difference (employer 3.67%) · NCP days · refund of advances
 *
 * NOT yet confirmed by the accountant against a file the portal accepted. It is a
 * working draft: check the preview and one upload on the portal's own validator
 * before relying on it. Mounted at /api/payroll-ecr. HR only.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');

router.use(protect, authorize('admin', 'director', 'hr_admin'));
const bad = (res, msg, code = 400) => res.status(code).json({ success: false, message: msg });

const EPS_WAGE_CEILING = 15000; // statutory ceiling for EPS and EDLI wages
const r0 = (n) => Math.round(Number(n) || 0);

/** Wages the contribution was actually charged on: member share ÷ the rate in force. */
async function pfRate() {
  const r = await pool.query(`SELECT pf_rate::float AS rate, pf_wage_ceiling::float AS ceiling FROM payroll_compliance_settings ORDER BY effective_from DESC NULLS LAST, created_at DESC LIMIT 1`);
  const rate = r.rows[0]?.rate;
  return { rate: rate > 1 ? rate / 100 : rate || 0.12, ceiling: r.rows[0]?.ceiling || 15000 };
}

async function build(month, year) {
  const { rate } = await pfRate();
  const rows = (await pool.query(
    `SELECT p.employee_id AS "employeeId", e.employee_id AS code, TRIM(e.first_name || ' ' || COALESCE(e.last_name, '')) AS name, e.uan_number AS uan,
            p.gross_earnings::float AS gross, p.basic::float AS basic, p.pf_employee::float AS "pfEmployee",
            p.employer_epf::float AS "employerEpf", p.employer_eps::float AS "employerEps", p.employer_epf_admin::float AS admin, p.employer_edli::float AS edli,
            p.lop_days::float AS "lopDays"
       FROM payroll_payslips p JOIN employees e ON e.id = p.employee_id
      WHERE p.pay_month = $1 AND p.pay_year = $2 AND p.status IN ('locked','paid') AND p.superseded_by IS NULL
      ORDER BY e.first_name`, [month, year])).rows;

  const lines = [], skipped = [], warnings = [];
  const tot = { members: 0, gross: 0, epfWages: 0, epsWages: 0, edliWages: 0, epf: 0, eps: 0, diff: 0, admin: 0, edli: 0 };
  for (const p of rows) {
    if (!(p.pfEmployee > 0)) continue; // not on PF this month
    const uan = String(p.uan || '').replace(/\s/g, '');
    if (!/^\d{12}$/.test(uan)) { skipped.push({ name: p.name, code: p.code, reason: uan ? 'UAN is not 12 digits' : 'No UAN on file' }); continue; }
    const epfWages = r0(p.pfEmployee / rate);
    const epsWages = Math.min(epfWages, EPS_WAGE_CEILING);
    const edliWages = Math.min(epfWages, EPS_WAGE_CEILING);
    const epf = r0(p.pfEmployee), eps = r0(p.employerEps), diff = r0(p.employerEpf);
    // The employer's total should match the member's share; a mismatch is worth a look before filing.
    if (Math.abs((diff + eps) - epf) > 1) warnings.push(`${p.name}: employer share (${diff + eps}) differs from member share (${epf}).`);
    const line = { uan, name: p.name, code: p.code, gross: r0(p.gross), epfWages, epsWages, edliWages, epf, eps, diff, ncp: Math.round(p.lopDays || 0), refund: 0 };
    lines.push(line);
    tot.members++; tot.gross += line.gross; tot.epfWages += epfWages; tot.epsWages += epsWages; tot.edliWages += edliWages;
    tot.epf += epf; tot.eps += eps; tot.diff += diff; tot.admin += r0(p.admin); tot.edli += r0(p.edli);
  }
  const text = lines.map(l => [l.uan, l.name.toUpperCase().replace(/[^A-Z .]/g, '').slice(0, 85), l.gross, l.epfWages, l.epsWages, l.edliWages, l.epf, l.eps, l.diff, l.ncp, l.refund].join('#~#')).join('\n');
  // Challan: account 01 = member + employer EPF, 10 = pension, 02 = admin charges, 21 = EDLI.
  const challan = { acc01: tot.epf + tot.diff, acc10: tot.eps, acc02: tot.admin, acc21: tot.edli };
  challan.total = challan.acc01 + challan.acc10 + challan.acc02 + challan.acc21;
  return { lines, skipped, warnings, totals: tot, challan, text, payslips: rows.length };
}

const parseMY = (q) => {
  const month = Number(q.month), year = Number(q.year);
  return Number.isInteger(month) && month >= 1 && month <= 12 && Number.isInteger(year) && year >= 2000 && year <= 2100 ? { month, year } : null;
};

router.get('/', async (req, res) => {
  try {
    const my = parseMY(req.query);
    if (!my) return bad(res, 'Choose a month and year.');
    const d = await build(my.month, my.year);
    res.json({ success: true, data: { month: my.month, year: my.year, ...d, text: undefined } });
  } catch (e) { serverError(res, e); }
});

router.get('/download', async (req, res) => {
  try {
    const my = parseMY(req.query);
    if (!my) return bad(res, 'Choose a month and year.');
    const d = await build(my.month, my.year);
    if (!d.lines.length) return bad(res, 'No PF members with a valid UAN in finalised payslips for that month.');
    await logAudit(req, { action: 'EXPORT', resource: 'pf_ecr', resourceId: `${my.year}-${my.month}`, changes: { summary: `ECR ${String(my.month).padStart(2, '0')}/${my.year}: ${d.lines.length} members, ${d.skipped.length} skipped` } });
    res.set('Content-Type', 'text/plain; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="ECR_${String(my.month).padStart(2, '0')}${my.year}.txt"`);
    res.send(d.text + '\n');
  } catch (e) { serverError(res, e); }
});

module.exports = router;
