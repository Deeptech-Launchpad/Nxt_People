/* Gratuity (Payment of Gratuity Act, as amended by the Code on Social
 * Security), with every number a setting in gratuity_rules:
 *
 *   gratuity = days_per_year / divisor × last monthly wage × years of service
 *            = 15 / 26 × (basic + DA, half-of-pay add-back included) × years
 *
 *  - Years: completed years, plus one more when the leftover is more than six
 *    months (the Act's rounding).
 *  - Eligible after min_years_permanent (5) for permanent staff and after
 *    min_years_fixed_term (1) for fixed-term staff. Death or disablement needs
 *    no minimum. Fixed-term staff are paid pro rata for the exact service.
 *  - Capped at `cap` (₹20 lakh by default). */

const { codeWage, getWageRules } = require('./wageRules');

const DEFAULTS = {
  daysPerYear: 15, divisor: 26, minYearsPermanent: 5, minYearsFixedTerm: 1,
  cap: 2000000, fixedTermTypes: ['On Contract', 'Fixed Term', 'Contract'],
};

async function getGratuityRules(db) {
  const r = await db.query(
    `SELECT days_per_year, divisor, min_years_permanent, min_years_fixed_term, cap, fixed_term_types
       FROM gratuity_rules WHERE id = 1`).catch(() => ({ rows: [] }));
  const g = r.rows[0];
  if (!g) return DEFAULTS;
  return {
    daysPerYear: Number(g.days_per_year), divisor: Number(g.divisor),
    minYearsPermanent: Number(g.min_years_permanent), minYearsFixedTerm: Number(g.min_years_fixed_term),
    cap: Number(g.cap), fixedTermTypes: g.fixed_term_types || DEFAULTS.fixedTermTypes,
  };
}

/** Service between two dates as { years, months, days, exactYears }. */
const dayOf = (d) => (d instanceof Date ? d.toLocaleDateString('en-CA') : String(d).slice(0, 10));

function serviceLength(from, to) {
  const a = new Date(dayOf(from) + 'T00:00:00');
  const b = new Date(dayOf(to) + 'T00:00:00');
  if (!(b >= a)) return { years: 0, months: 0, days: 0, exactYears: 0 };
  let years = b.getFullYear() - a.getFullYear();
  let months = b.getMonth() - a.getMonth();
  let days = b.getDate() - a.getDate();
  if (days < 0) { months -= 1; days += new Date(b.getFullYear(), b.getMonth(), 0).getDate(); }
  if (months < 0) { years -= 1; months += 12; }
  return { years, months, days, exactYears: (b - a) / (365.25 * 86400000) };
}

/** Pure calculation, for tests and previews. */
function computeGratuity({ monthlyWage, joiningDate, lastWorkingDate, employmentType, reason }, rules = DEFAULTS) {
  const svc = serviceLength(joiningDate, lastWorkingDate);
  const fixedTerm = rules.fixedTermTypes.some(t => t.toLowerCase() === String(employmentType || '').toLowerCase());
  const exempt = reason === 'death' || reason === 'disablement';
  const minYears = fixedTerm ? rules.minYearsFixedTerm : rules.minYearsPermanent;
  // Fixed-term: exact service, pro rata. Others: completed years, rounded up
  // when the leftover passes six months.
  const countedYears = fixedTerm
    ? Math.round(svc.exactYears * 100) / 100
    : svc.years + ((svc.months > 6 || (svc.months === 6 && svc.days > 0)) ? 1 : 0);
  const eligible = exempt || svc.exactYears >= minYears;
  const raw = (rules.daysPerYear / rules.divisor) * (Number(monthlyWage) || 0) * countedYears;
  const amount = eligible ? Math.min(Math.round(raw), rules.cap) : 0;
  return {
    eligible, amount, countedYears, service: svc, fixedTerm, minYears, monthlyWage: Number(monthlyWage) || 0,
    capped: eligible && raw > rules.cap,
    reasonNotEligible: eligible ? null : `Needs ${minYears} year(s) of service; has ${svc.years}y ${svc.months}m.`,
  };
}

/** Gratuity for one employee as of a last working date, from their current
 *  salary structure. */
async function gratuityForEmployee(db, employeeId, lastWorkingDate, reason) {
  const e = (await db.query(
    `SELECT COALESCE(date_of_joining, joining_date) AS joined, employment_type FROM employees WHERE id = $1`, [employeeId])).rows[0];
  if (!e?.joined) return { eligible: false, amount: 0, reasonNotEligible: 'No joining date on record.' };
  const s = (await db.query(
    `SELECT basic, hra, conveyance, other_components FROM salary_structures
      WHERE employee_id = $1 AND effective_from <= $2::date ORDER BY effective_from DESC LIMIT 1`,
    [employeeId, lastWorkingDate])).rows[0];
  if (!s) return { eligible: false, amount: 0, reasonNotEligible: 'No salary structure on record.' };
  const wage = codeWage({ basic: s.basic, hra: s.hra, conveyance: s.conveyance, components: s.other_components }, await getWageRules(db)).wage;
  return computeGratuity({ monthlyWage: wage, joiningDate: e.joined, lastWorkingDate, employmentType: e.employment_type, reason },
    await getGratuityRules(db));
}

module.exports = { getGratuityRules, serviceLength, computeGratuity, gratuityForEmployee, DEFAULTS };
