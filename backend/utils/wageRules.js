/* Wage rules from the Code on Wages, kept as settings:
 *
 *  1. Half-of-pay rule. "Wages" are basic + dearness allowance (DA). If the
 *     excluded parts of pay (HRA, conveyance, other allowances) come to more
 *     than half of total pay, the excess counts as wages too. That deemed wage
 *     is what gratuity uses, and PF too when HR switches `apply_to_pf` on.
 *  2. Minimum wage. Monthly gross may not be below the rate set for the
 *     employee's state and skill level on that date.
 *
 *  Rates and component names live in payroll_wage_rules and minimum_wages;
 *  nothing legal is written into this file. */

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const DEFAULT_RULES = { minWageShare: 0.5, applyToPf: false, daNames: ['DA', 'Dearness Allowance'] };

async function getWageRules(db) {
  const r = await db.query(
    `SELECT min_wage_share, apply_to_pf, da_component_names FROM payroll_wage_rules WHERE id = 1`
  ).catch(() => ({ rows: [] }));
  const row = r.rows[0];
  if (!row) return DEFAULT_RULES;
  return {
    minWageShare: Number(row.min_wage_share),
    applyToPf: !!row.apply_to_pf,
    daNames: Array.isArray(row.da_component_names) && row.da_component_names.length ? row.da_component_names : DEFAULT_RULES.daNames,
  };
}

/** Basic + DA, total pay, and the deemed wage under the half-of-pay rule.
 *  `pay` = { basic, hra, conveyance, components: [{ name, value }] }. */
function codeWage(pay, rules = DEFAULT_RULES) {
  const isDa = (name) => rules.daNames.some(n => String(name || '').trim().toLowerCase() === n.trim().toLowerCase());
  const comps = Array.isArray(pay.components) ? pay.components : [];
  const basic = Number(pay.basic) || 0;
  const da = comps.filter(c => isDa(c.name)).reduce((s, c) => s + (Number(c.value) || 0), 0);
  const total = basic + (Number(pay.hra) || 0) + (Number(pay.conveyance) || 0)
    + comps.reduce((s, c) => s + (Number(c.value) || 0), 0);
  const baseWage = basic + da;
  const excluded = total - baseWage;
  const allowedExcluded = total * (1 - rules.minWageShare);
  const addBack = Math.max(0, excluded - allowedExcluded);
  return {
    basic: round2(basic), da: round2(da), total: round2(total),
    baseWage: round2(baseWage),
    wage: round2(baseWage + addBack),
    addBack: round2(addBack),
    share: total > 0 ? baseWage / total : 1,
    meetsRule: addBack === 0,
  };
}

/** The minimum monthly wage for a state + skill level on a date, or null when
 *  no rate is configured (the check then warns instead of blocking). */
async function minimumWageFor(db, state, skillLevel, onDate = new Date()) {
  if (!state) return null;
  const r = await db.query(
    `SELECT monthly_amount, effective_from::text AS "effectiveFrom", state, skill_level AS "skillLevel"
       FROM minimum_wages
      WHERE REPLACE(LOWER(state), ' ', '') = REPLACE(LOWER($1), ' ', '') AND skill_level = $2 AND effective_from <= $3::date
      ORDER BY effective_from DESC LIMIT 1`,
    [state, skillLevel || 'skilled', new Date(onDate).toLocaleDateString('en-CA')]
  ).catch(() => ({ rows: [] }));
  const row = r.rows[0];
  return row ? { amount: Number(row.monthly_amount), effectiveFrom: row.effectiveFrom, state: row.state, skillLevel: row.skillLevel } : null;
}

/** Every wage-rule finding for one salary structure. `level` is 'block' (the
 *  save is refused) or 'warn' (shown, save allowed). */
async function checkStructure(db, pay, employee, onDate = new Date()) {
  const rules = await getWageRules(db);
  const w = codeWage(pay, rules);
  const issues = [];
  if (!w.meetsRule) {
    issues.push({
      code: 'half_of_pay', level: 'warn',
      message: `Basic + DA is ${Math.round(w.share * 100)}% of total pay, below ${Math.round(rules.minWageShare * 100)}%. ` +
        `₹${w.addBack.toLocaleString('en-IN')} of allowances counts as wages, so the wage for gratuity${rules.applyToPf ? ' and PF' : ''} is ₹${w.wage.toLocaleString('en-IN')}.`,
    });
  }
  const state = employee?.state || null;
  const skill = employee?.skillCategory || 'skilled';
  const min = await minimumWageFor(db, state, skill, onDate);
  if (!state) {
    issues.push({ code: 'min_wage_no_state', level: 'warn', message: 'Employee has no work state, so the minimum wage could not be checked.' });
  } else if (!min) {
    issues.push({ code: 'min_wage_not_set', level: 'warn', message: `No minimum wage is set for ${state} (${skill}). Add it in Payroll > Settings > Wage rules.` });
  } else if (w.total > 0 && w.wage < min.amount) {
    // Minimum wage rates are notified as basic + DA, so HRA and other
    // allowances do not count towards it (beyond the half-of-pay add-back).
    issues.push({
      code: 'below_min_wage', level: 'block',
      message: `Wage (basic + DA) ₹${w.wage.toLocaleString('en-IN')} is below the minimum wage of ₹${min.amount.toLocaleString('en-IN')} a month for ${min.state} (${min.skillLevel}).`,
    });
  }
  return { wage: w, rules, minimumWage: min, issues, blocked: issues.some(i => i.level === 'block') };
}

module.exports = { getWageRules, codeWage, minimumWageFor, checkStructure, DEFAULT_RULES };
