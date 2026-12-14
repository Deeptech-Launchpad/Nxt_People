/* Plain-language explanation of each line on a payslip, with the actual
 * numbers that produced it: the salary structure, the compliance settings in
 * force for that month, the paid days and the tax projection. */

const {
  resolveComplianceSettings, resolveSalaryStructure, resolveRegimeAndTaxableIncome, monthsInFy,
} = require('./payroll-calc');

const rs = (n) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const pct = (r) => `${Math.round(Number(r) * 10000) / 100}%`;

async function explainPayslip(db, p) {
  const monthEnd = new Date(p.pay_year, p.pay_month, 0);
  const [settings, structure] = await Promise.all([
    resolveComplianceSettings(db, monthEnd),
    resolveSalaryStructure(db, p.employee_id, monthEnd),
  ]);
  const wd = Number(p.working_days) || 0;
  const lop = Number(p.lop_days) || 0;
  const paid = wd - lop;
  const prorated = lop > 0 || (structure && Number(structure.basic) > 0 && Math.abs(Number(p.basic) - Number(structure.basic)) > 1);
  const part = (full) => (prorated && full
    ? `${rs(full)} a month in your salary structure, paid for ${paid} of ${wd} working days.`
    : 'The fixed monthly amount in your salary structure.');
  const out = {};

  out.Basic = part(structure?.basic);
  if (Number(p.hra) > 0) out.HRA = `House rent allowance. ${part(structure?.hra)}`;
  if (Number(p.conveyance) > 0) out.Conveyance = part(structure?.conveyance);
  for (const c of (Array.isArray(p.other_components) ? p.other_components : [])) {
    const full = (structure?.other_components || []).find(x => x.name === c.name)?.value;
    out[c.name] = part(full);
  }
  if (Number(p.bonus) > 0) out.Bonus = 'A one-time bonus HR added for this month.';
  if (Number(p.overtime) > 0) out.Overtime = 'Approved overtime for this month.';
  if (Number(p.arrears_amount) > 0) out.Arrears = 'Back pay from a salary increase dated before this month.';
  if (Number(p.reimbursement) > 0) out.Reimbursement = 'Approved expense claims repaid with salary. Not taxed.';

  if (Number(p.pf_employee) > 0) {
    const ceiling = Number(settings.pf_wage_ceiling) || 15000;
    const actual = structure?.pf_wage_basis === 'actual';
    out['Provident fund'] = `${pct(settings.pf_rate)} of your PF wage${actual ? ' (basic, at actual)' : `: basic, capped at ${rs(ceiling)}`}. `
      + 'It goes to your EPF account, and the company adds a matching share on top.';
  }
  if (Number(p.esi_employee) > 0) {
    out.ESI = `${pct(settings.esi_employee_rate)} of your ESI wage. ESI covers medical care for you and your family; it normally applies while monthly pay is up to ${rs(settings.esi_threshold)}.`;
  }
  if (Number(p.professional_tax) > 0) {
    out['Professional tax'] = 'A state tax set by slab on your monthly gross. It is deductible from income under the old regime.';
  }
  const tdsTotal = Number(p.tds || 0) + Number(p.arrears_extra_tds || 0);
  if (tdsTotal > 0) {
    const fy = p.pay_month >= 4 ? `${p.pay_year}-${String((p.pay_year + 1) % 100).padStart(2, '0')}` : `${p.pay_year - 1}-${String(p.pay_year % 100).padStart(2, '0')}`;
    let text = 'Income tax deducted at source.';
    try {
      const j = (await db.query(`SELECT COALESCE(date_of_joining, joining_date) AS joined FROM employees WHERE id = $1`, [p.employee_id])).rows[0];
      const months = monthsInFy(fy, j?.joined);
      const grossFull = structure
        ? Number(structure.basic || 0) + Number(structure.hra || 0) + Number(structure.conveyance || 0)
          + (structure.other_components || []).reduce((s, c) => s + (Number(c.value) || 0), 0)
        : 0;
      const r = await resolveRegimeAndTaxableIncome(db, p.employee_id, fy, grossFull * months, months);
      text = `Your yearly tax under the ${r.regime} regime, spread over ${r.remainingMonths || months} month(s). `
        + `Projected taxable income ${rs(r.taxableIncome)} (pay for the year${r.prevGross ? ' plus your previous employer' : ''}, less the standard deduction ${rs(r.params.standardDeduction)}${r.regime === 'old' ? ' and your approved deductions' : ''}).`
        + (Number(p.arrears_extra_tds) > 0 ? ` Includes ${rs(p.arrears_extra_tds)} extra tax on arrears paid this month.` : '');
    } catch { /* fall back to the short text */ }
    out['Income tax (TDS)'] = text;
  }
  if (Number(p.lop_amount) > 0) {
    out['Loss of pay'] = `${lop} day(s) without pay out of ${wd} working days (absent without approved leave, or unpaid leave). Pay is reduced in proportion.`;
  }
  if (Number(p.loan_recovery) > 0) out['Loan recovery'] = 'This month\'s instalment on your salary advance or loan.';
  out['Employer contribution'] = 'PF and ESI the company pays on top of your salary. It is not taken from your pay.';
  return out;
}

module.exports = { explainPayslip };
