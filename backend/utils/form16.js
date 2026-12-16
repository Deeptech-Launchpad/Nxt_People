/* Yearly salary statement and Form 16 Part B, built from the payslips that
 * were actually released (locked or paid, not superseded) in a financial
 * year, plus the employee's approved tax declaration.
 *
 * Part B follows the computation the monthly TDS uses (utils/payroll-calc):
 * same tax rules per year and regime, same HRA formula, same caps, verified
 * proof amounts when HR has verified them. Reimbursements are left out of
 * salary: they repay expenses and are not income. */

const {
  getTaxParams, hraExemption, DEFAULT_LIMITS,
} = require('./payroll-calc');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const MONTHS = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fyRange(fy) {
  const start = Number(String(fy).slice(0, 4));
  if (!/^\d{4}-\d{2}$/.test(String(fy)) || !start) throw Object.assign(new Error('Use a financial year like 2026-27'), { status: 400 });
  return { start, end: start + 1 };
}

/** Month-by-month pay for a financial year (April to March). */
async function yearlyStatement(db, employeeId, fy) {
  const { start, end } = fyRange(fy);
  const r = await db.query(
    `SELECT pay_month, pay_year, basic, hra, conveyance, other_components, bonus, overtime, arrears_amount,
            reimbursement, gross_earnings, pf_employee, esi_employee, professional_tax, tds, arrears_extra_tds,
            loan_recovery, lop_amount, total_deductions, net_pay, status, paid_at, slip_number
       FROM payroll_payslips
      WHERE employee_id = $1 AND status IN ('locked','paid') AND superseded_by IS NULL
        AND ((pay_year = $2 AND pay_month >= 4) OR (pay_year = $3 AND pay_month <= 3))
      ORDER BY pay_year, pay_month`, [employeeId, start, end]);
  const rows = r.rows.map(p => {
    const other = (Array.isArray(p.other_components) ? p.other_components : []).reduce((s, c) => s + (Number(c.value) || 0), 0);
    return {
      month: p.pay_month, year: p.pay_year, label: `${MONTHS[p.pay_month]} ${p.pay_year}`, slipNumber: p.slip_number,
      status: p.status, paidAt: p.paid_at,
      basic: round2(p.basic), hra: round2(p.hra), conveyance: round2(p.conveyance), other: round2(other),
      bonus: round2(p.bonus), overtime: round2(p.overtime), arrears: round2(p.arrears_amount),
      reimbursement: round2(p.reimbursement), gross: round2(p.gross_earnings),
      pf: round2(p.pf_employee), esi: round2(p.esi_employee), pt: round2(p.professional_tax),
      tds: round2(Number(p.tds || 0) + Number(p.arrears_extra_tds || 0)), loan: round2(p.loan_recovery),
      deductions: round2(p.total_deductions), net: round2(p.net_pay),
    };
  });
  const keys = ['basic', 'hra', 'conveyance', 'other', 'bonus', 'overtime', 'arrears', 'reimbursement', 'gross', 'pf', 'esi', 'pt', 'tds', 'loan', 'deductions', 'net'];
  const totals = Object.fromEntries(keys.map(k => [k, round2(rows.reduce((s, x) => s + x[k], 0))]));
  return { financialYear: fy, months: rows, totals };
}

function slabTax(taxable, slabs) {
  let t = 0;
  for (const s of slabs) {
    const from = Number(s.threshold_from);
    const to = s.threshold_to === null ? Infinity : Number(s.threshold_to);
    if (taxable <= from) break;
    const slice = Math.min(taxable, to) - from;
    if (slice > 0) t += slice * (Number(s.rate_percent) / 100);
  }
  return t;
}

/** Form 16 Part B figures for one employee and year. */
async function form16PartB(db, employeeId, fy) {
  const st = await yearlyStatement(db, employeeId, fy);
  const emp = (await db.query(
    `SELECT employee_id AS code, first_name, last_name, pan_number, designation, department,
            COALESCE(date_of_joining, joining_date)::text AS joined, exit_date::text AS exit_date
       FROM employees WHERE id = $1`, [employeeId])).rows[0] || {};
  const decl = (await db.query(
    `SELECT * FROM payroll_tax_declarations WHERE employee_id = $1 AND financial_year = $2`, [employeeId, fy])).rows[0];
  const approved = decl?.status === 'approved';
  const regime = approved && decl.regime ? decl.regime : 'new';
  const params = await getTaxParams(db, fy, regime);
  const L = params.limits || DEFAULT_LIMITS;
  const v = (approved && decl.proof_status === 'verified' && decl.verified_amounts) || null;
  const amt = (key, col) => Number(v && v[key] != null ? v[key] : decl?.[col]) || 0;
  const t = st.totals;
  const months = st.months.length;

  const salaryHere = round2(t.gross - t.reimbursement);
  const prevGross = approved ? round2(decl.prev_gross) : 0;
  const prevTds = approved ? round2(decl.prev_tds) : 0;
  const grossSalary = round2(salaryHere + prevGross);

  // Section 10 exemptions
  let hra = { exempt: 0 };
  if (regime === 'old' && approved && amt('hra', 'hra_annual_rent') > 0 && months > 0) {
    hra = hraExemption({
      hraReceived: t.hra, rentPaid: amt('hra', 'hra_annual_rent') * (months / 12),
      basic: t.basic, metro: !!decl.metro_city,
    }, L);
  }
  const netSalary = round2(grossSalary - hra.exempt);

  // Section 16 deductions
  const standardDeduction = Math.min(params.standardDeduction, netSalary);
  const professionalTax = regime === 'old' ? round2(t.pt + (approved ? Number(decl.prev_pt) || 0 : 0)) : 0;
  const incomeFromSalary = round2(Math.max(0, netSalary - standardDeduction - professionalTax));

  // Chapter VI-A (old regime only)
  const chapter6a = [];
  if (regime === 'old' && approved) {
    const add = (section, claimed, cap) => {
      const allowed = cap == null ? claimed : Math.min(claimed, cap);
      if (claimed > 0) chapter6a.push({ section, claimed: round2(claimed), allowed: round2(allowed) });
    };
    add('80C', amt('80c', 'section_80c'), L.sec80c);
    add('80D', amt('80d', 'section_80d'), L.sec80d);
    add('80E', amt('80e', 'section_80e'), null);
    add('24(b) Home loan interest', amt('home_loan', 'home_loan_interest'), L.homeLoan);
    add('Other', amt('other', 'other_deductions'), null);
  }
  const chapter6aTotal = round2(chapter6a.reduce((s, x) => s + x.allowed, 0));
  const taxableIncome = Math.max(0, Math.round(incomeFromSalary - chapter6aTotal));

  const slabs = (await db.query(
    `SELECT threshold_from, threshold_to, rate_percent FROM payroll_tax_slabs
      WHERE financial_year = $1 AND regime = $2 ORDER BY seq`, [fy, regime])).rows;
  const taxOnIncome = round2(slabTax(taxableIncome, slabs));
  let rebate = 0, marginalRelief = 0;
  if (taxableIncome <= params.rebateIncomeLimit) rebate = Math.min(taxOnIncome, params.rebateMax);
  else if (params.marginalRelief) marginalRelief = Math.max(0, taxOnIncome - (taxableIncome - params.rebateIncomeLimit));
  const taxAfterRebate = round2(taxOnIncome - rebate - marginalRelief);
  const cess = round2(taxAfterRebate * params.cessRate);
  const totalTax = Math.round(taxAfterRebate + cess);
  const tdsHere = round2(t.tds);
  const tdsTotal = round2(tdsHere + prevTds);

  return {
    financialYear: fy, regime, slabsConfigured: slabs.length > 0,
    declarationApproved: approved, usingVerifiedProofs: !!v,
    employee: {
      name: [emp.first_name, emp.last_name].filter(Boolean).join(' '), code: emp.code, pan: emp.pan_number,
      designation: emp.designation, department: emp.department, joined: emp.joined, exitDate: emp.exit_date,
    },
    employer: {
      name: process.env.COMPANY_NAME || 'AltiusNxt',
      tan: process.env.COMPANY_TAN || null, pan: process.env.COMPANY_PAN || null,
      address: process.env.COMPANY_ADDRESS || null,
    },
    monthsPaid: months,
    salary: {
      here: salaryHere, previousEmployer: prevGross, previousEmployerName: approved ? decl.prev_employer_name : null,
      gross: grossSalary, reimbursementExcluded: t.reimbursement,
    },
    exemptions: { hra: hra.exempt, hraDetail: hra.exempt ? hra : null },
    netSalary, standardDeduction, professionalTax, incomeFromSalary,
    chapter6a, chapter6aTotal, taxableIncome,
    tax: { onIncome: taxOnIncome, rebate87A: round2(rebate), marginalRelief: round2(marginalRelief), afterRebate: taxAfterRebate, cess, total: totalTax },
    tds: { here: tdsHere, previousEmployer: prevTds, total: tdsTotal },
    balance: round2(totalTax - tdsTotal), // positive: still payable; negative: refundable
    statement: st,
  };
}

module.exports = { yearlyStatement, form16PartB, fyRange };
