/* Full & final settlement, worked out from what the system already knows.
 *
 *   + salary from the last payslip up to the last working day (prorated on
 *     calendar days, less approved unpaid leave)
 *   + leave encashment: the closing balance of each paid-out leave type ×
 *     (basic + DA, or gross) ÷ divisor
 *   + gratuity (utils/gratuity.js)
 *   − notice shortfall, when HR chose to recover it or take a buyout
 *   − outstanding loans
 *
 * Every rate is a setting in fnf_rules. The result is a proposal: HR applies
 * it to the exit report and can still change any figure before paying.
 *
 * The Code on Wages wants the settlement paid within `deadline_working_days`
 * (2) working days of the last day; dueBy is that date, skipping holidays and
 * weekends the way the rest of the system counts them. */

const { codeWage, getWageRules } = require('./wageRules');
const { gratuityForEmployee } = require('./gratuity');
const { availableFor } = require('./leaveBalance');
const { isNonWorkingDay } = require('./workingDays');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ymd = (d) => (d instanceof Date ? d.toLocaleDateString('en-CA') : String(d).slice(0, 10));
const at = (s) => new Date(ymd(s) + 'T00:00:00');
const dayDiff = (a, b) => Math.round((at(b) - at(a)) / 86400000);

const DEFAULT_RULES = {
  deadlineWorkingDays: 2, encashLeaveCodes: ['casual'], encashBasis: 'basic_da', encashDivisor: 30,
  noticeBasis: 'gross', noticeDivisor: 30, includeGratuity: true,
};

async function getFnfRules(db) {
  const r = await db.query(`SELECT * FROM fnf_rules WHERE id = 1`).catch(() => ({ rows: [] }));
  const f = r.rows[0];
  if (!f) return DEFAULT_RULES;
  return {
    deadlineWorkingDays: Number(f.deadline_working_days),
    encashLeaveCodes: f.encash_leave_codes || [],
    encashBasis: f.encash_basis, encashDivisor: Number(f.encash_divisor),
    noticeBasis: f.notice_basis, noticeDivisor: Number(f.notice_divisor),
    includeGratuity: f.include_gratuity,
    updatedAt: f.updated_at,
  };
}

/** The date `n` working days after `from`. */
async function addWorkingDays(from, n) {
  const d = at(from);
  let left = n;
  let guard = 0;
  while (left > 0 && guard++ < 60) {
    d.setDate(d.getDate() + 1);
    if (!(await isNonWorkingDay(new Date(d)))) left -= 1;
  }
  return ymd(d);
}

/** Approved unpaid-leave days falling inside [from, to]. */
async function unpaidDaysIn(db, employeeId, from, to) {
  const r = await db.query(
    `SELECT start_date::text AS s, end_date::text AS e, total_days, is_half_day FROM leaves
      WHERE employee_id = $1 AND leave_type = 'unpaid' AND status = 'approved'
        AND start_date <= $3::date AND end_date >= $2::date`, [employeeId, from, to]);
  let days = 0;
  for (const l of r.rows) {
    if (l.is_half_day) { days += 0.5; continue; }
    const s = l.s > from ? l.s : from;
    const e = l.e < to ? l.e : to;
    const span = dayDiff(s, e) + 1;
    const full = dayDiff(l.s, l.e) + 1;
    // total_days already excludes weekends/holidays; scale it to the overlap.
    days += full > 0 ? (Number(l.total_days) || full) * (span / full) : 0;
  }
  return round2(days);
}

/** Salary owed for each month not yet on a payslip, up to the last day. */
async function salaryDue(db, employeeId, joined, lwd, gross) {
  const last = at(lwd);
  const months = [];
  // The last month, and the month before it when that has no payslip yet
  // (someone leaving on the 3rd is usually still owed last month too).
  const prev = new Date(last.getFullYear(), last.getMonth() - 1, 1);
  for (const m of [prev, new Date(last.getFullYear(), last.getMonth(), 1)]) {
    const month = m.getMonth() + 1, year = m.getFullYear();
    const monthEnd = new Date(year, month, 0);
    const from = ymd(joined && at(joined) > m ? at(joined) : m);
    const to = ymd(monthEnd < last ? monthEnd : last);
    if (from > to) continue;
    const slip = (await db.query(
      `SELECT status, net_pay FROM payroll_payslips
        WHERE employee_id = $1 AND pay_month = $2 AND pay_year = $3 AND superseded_by IS NULL
        ORDER BY generated_at DESC NULLS LAST LIMIT 1`, [employeeId, month, year])).rows[0];
    const daysInMonth = monthEnd.getDate();
    const daysWorked = dayDiff(from, to) + 1;
    const lop = await unpaidDaysIn(db, employeeId, from, to);
    const payDays = Math.max(0, daysWorked - lop);
    const label = m.toLocaleString('en-IN', { month: 'short', year: 'numeric' });
    if (slip && slip.status !== 'draft') {
      months.push({ month, year, label, from, to, daysInMonth, payDays, amount: 0, onPayslip: slip.status });
      continue;
    }
    months.push({
      month, year, label, from, to, daysInMonth, daysWorked, lopDays: lop, payDays,
      amount: round2(gross * payDays / daysInMonth),
      onPayslip: slip ? 'draft' : null,
    });
  }
  return months;
}

/** Notice shortfall in days and how HR decided to treat it. */
async function noticeShortfall(db, employeeId, report, lwd) {
  const req = (await db.query(
    `SELECT notice_days_required, notice_shortfall_days, shortfall_decision, resignation_date::text AS res
       FROM exit_requests WHERE employee_id = $1 AND status = 'approved'
      ORDER BY approved_at DESC NULLS LAST LIMIT 1`, [employeeId])).rows[0];
  if (req) {
    const days = Number(req.notice_shortfall_days) || 0;
    return {
      days, required: req.notice_days_required, decision: req.shortfall_decision || (days ? 'undecided' : null),
      recover: days > 0 && ['recover', 'buyout'].includes(req.shortfall_decision), source: 'resignation',
    };
  }
  if (report.separation_type !== 'RESIGNATION' || !report.resignation_date) {
    return { days: 0, required: null, decision: null, recover: false, source: 'not_applicable' };
  }
  const policy = (await db.query(`SELECT notice_days FROM exit_policy WHERE id = 1`).catch(() => ({ rows: [] }))).rows[0];
  const required = policy?.notice_days;
  if (required == null) return { days: 0, required: null, decision: null, recover: false, source: 'no_policy' };
  const served = dayDiff(report.resignation_date, lwd);
  const days = Math.max(0, required - served);
  // No recorded decision: propose recovery and let HR waive it.
  return { days, required, served, decision: days ? 'undecided' : null, recover: days > 0, source: 'computed' };
}

/** Works out the settlement for an exit report. Read-only. */
async function computeFnf(db, reportId) {
  const report = (await db.query(
    `SELECT id, employee_id, separation_type, fnf_status,
            resignation_date::text AS resignation_date,
            COALESCE(final_relieving_date, proposed_relieving_date)::text AS lwd,
            (final_relieving_date IS NOT NULL) AS lwd_final
       FROM exit_interview_reports WHERE id = $1`, [reportId])).rows[0];
  if (!report) { const e = new Error('Exit report not found'); e.status = 404; throw e; }
  if (!report.lwd) { const e = new Error('Set the last working day first'); e.status = 422; throw e; }

  const rules = await getFnfRules(db);
  const emp = (await db.query(
    `SELECT first_name, last_name, COALESCE(date_of_joining, joining_date)::text AS joined, employment_type
       FROM employees WHERE id = $1`, [report.employee_id])).rows[0] || {};
  const s = (await db.query(
    `SELECT basic, hra, conveyance, other_components FROM salary_structures
      WHERE employee_id = $1 AND effective_from <= $2::date ORDER BY effective_from DESC LIMIT 1`,
    [report.employee_id, report.lwd])).rows[0];

  const notes = [];
  if (!report.lwd_final) notes.push('Using the proposed relieving date; the final one is not set yet.');
  if (!s) notes.push('No salary structure on record, so salary, leave and notice amounts are zero.');

  const pay = s ? { basic: s.basic, hra: s.hra, conveyance: s.conveyance, components: s.other_components } : {};
  const wage = s ? codeWage(pay, await getWageRules(db)) : { wage: 0, total: 0 };
  const gross = wage.total;
  const basis = (b) => (b === 'gross' ? gross : wage.wage);

  // 1. Salary to the last day
  const salaryMonths = s ? await salaryDue(db, report.employee_id, emp.joined, report.lwd, gross) : [];
  const salaryAmount = round2(salaryMonths.reduce((t, m) => t + m.amount, 0));
  const lwdMonth = at(report.lwd).getMonth() + 1;
  for (const m of salaryMonths) {
    if (m.month !== lwdMonth && m.amount > 0) notes.push(`${m.label} has no payslip yet, so its salary is included here. Do not run payroll for this employee for ${m.label}.`);
  }
  if (salaryMonths.some(m => m.onPayslip === 'draft')) {
    notes.push('A draft payslip exists for a settled month. Delete or skip it in the payroll run so the salary is not paid twice.');
  }

  // 2. Leave encashment
  const year = at(report.lwd).getFullYear();
  const encashRate = round2(basis(rules.encashBasis) / rules.encashDivisor);
  const leaves = [];
  for (const code of rules.encashLeaveCodes) {
    const type = code === 'compoff' ? 'comp_off' : code;
    const bal = await availableFor(db, report.employee_id, type, year).catch(() => ({ available: null }));
    const days = Math.max(0, Number(bal.available) || 0);
    leaves.push({ code, days, rate: encashRate, amount: round2(days * encashRate) });
  }
  const leaveAmount = round2(leaves.reduce((t, l) => t + l.amount, 0));

  // 3. Gratuity
  let gratuity = { eligible: false, amount: 0, reasonNotEligible: 'Turned off in F&F settings.' };
  if (rules.includeGratuity) {
    gratuity = await gratuityForEmployee(db, report.employee_id, report.lwd,
      report.separation_type === 'DEATH' ? 'death' : null);
  }

  // 4. Notice shortfall
  const notice = await noticeShortfall(db, report.employee_id, report, report.lwd);
  const noticeRate = round2(basis(rules.noticeBasis) / rules.noticeDivisor);
  const noticeAmount = notice.recover ? round2(notice.days * noticeRate) : 0;
  if (notice.decision === 'undecided') notes.push(`Notice is ${notice.days} day(s) short with no recorded decision; recovery is proposed. Set it to 0 to waive.`);

  // 5. Loans
  const loanRows = (await db.query(
    `SELECT id, principal, recovered, issued_at::text AS issued_at FROM payroll_loans
      WHERE employee_id = $1 AND status = 'active'`, [report.employee_id])).rows;
  const loans = loanRows.map(l => ({
    id: l.id, issuedAt: l.issued_at, principal: Number(l.principal),
    outstanding: round2(Math.max(0, Number(l.principal) - Number(l.recovered || 0))),
  }));
  const loanAmount = round2(loans.reduce((t, l) => t + l.outstanding, 0));

  const duesPayable = round2(salaryAmount + (gratuity.amount || 0));
  const net = round2(duesPayable + leaveAmount - loanAmount - noticeAmount);
  const dueBy = await addWorkingDays(report.lwd, rules.deadlineWorkingDays);

  return {
    reportId: report.id, employeeId: report.employee_id,
    employeeName: [emp.first_name, emp.last_name].filter(Boolean).join(' '),
    lastWorkingDay: report.lwd, lastWorkingDayFinal: report.lwd_final, dueBy,
    deadlineWorkingDays: rules.deadlineWorkingDays,
    monthlyGross: round2(gross), monthlyWage: round2(wage.wage),
    salary: { amount: salaryAmount, months: salaryMonths },
    leaveEncashment: { amount: leaveAmount, basis: rules.encashBasis, divisor: rules.encashDivisor, leaves },
    gratuity,
    notice: { ...notice, rate: noticeRate, basis: rules.noticeBasis, amount: noticeAmount },
    loans: { amount: loanAmount, items: loans },
    totals: {
      duesPayable, leaveEncashment: leaveAmount, recoveries: loanAmount,
      noticeShortfallRecovery: noticeAmount, net,
    },
    notes,
  };
}

/** Writes a computed settlement onto the exit report. Refuses once paid. */
async function applyFnf(db, reportId, userId) {
  const cur = (await db.query(`SELECT fnf_status FROM exit_interview_reports WHERE id = $1`, [reportId])).rows[0];
  if (!cur) { const e = new Error('Exit report not found'); e.status = 404; throw e; }
  if (cur.fnf_status === 'PAID') { const e = new Error('F&F is already paid; it cannot be recomputed.'); e.status = 409; throw e; }
  const f = await computeFnf(db, reportId);
  const t = f.totals;
  await db.query(
    `UPDATE exit_interview_reports SET
        fnf_dues_payable = $2, fnf_leave_encashment = $3, fnf_recoveries = $4,
        fnf_notice_shortfall_recovery = $5, fnf_net_amount = $6,
        fnf_salary_due = $7, fnf_gratuity = $8, fnf_breakdown = $9::jsonb,
        fnf_computed_at = NOW(), fnf_due_by = $10,
        fnf_status = CASE WHEN fnf_status = 'NOT_STARTED' THEN 'INITIATED' ELSE fnf_status END,
        updated_at = NOW()
      WHERE id = $1`,
    [reportId, t.duesPayable, t.leaveEncashment, t.recoveries, t.noticeShortfallRecovery, t.net,
      f.salary.amount, f.gratuity.amount || 0, JSON.stringify({ ...f, computedBy: userId }), f.dueBy]);
  return f;
}

module.exports = { getFnfRules, computeFnf, applyFnf, addWorkingDays, DEFAULT_RULES };
