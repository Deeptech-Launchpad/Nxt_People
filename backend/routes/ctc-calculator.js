/* Salary offer calculator (#130): turn an annual CTC into the monthly breakup
 * and an estimated take-home, using the salary template and the live PF / ESI /
 * professional-tax settings. Read-only — it saves nothing and touches no
 * employee. Income tax (TDS) is left out because it depends on the person's
 * declarations; the answer says so. HR only.
 *
 *   POST /api/payroll/ctc-calculator   { templateId, ctcAnnual, state?, pfApplicable?, esiApplicable? }
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { serverError } = require('../utils/serverError');
const { checkStructure } = require('../utils/wageRules');
const {
  resolveComplianceSettings, splitCtcFromTemplate, computePF, computeEmployerPF,
  computeESIEmployee, computeEmployerESI, computePT, esiWageFor,
} = require('../utils/payroll-calc');

const router = express.Router();
router.use(protect, authorize('admin', 'director', 'hr_admin'));
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.post('/', async (req, res) => {
  try {
    const { templateId, state } = req.body || {};
    const ctc = Number(req.body?.ctcAnnual);
    if (!Number.isFinite(ctc) || ctc <= 0 || ctc > 1e9) return res.status(400).json({ success: false, message: 'Enter the yearly CTC.' });
    let split;
    if (templateId) {
      if (!UUID_RE.test(templateId)) return res.status(400).json({ success: false, message: 'Choose a valid salary template.' });
      const comps = (await pool.query(`SELECT name, type, value FROM salary_template_components WHERE template_id=$1 ORDER BY seq`, [templateId])).rows;
      if (!comps.length) return res.status(404).json({ success: false, message: 'That template has no components.' });
      split = splitCtcFromTemplate(ctc, comps);
    } else {
      // No template: a simple standard split — basic a share of CTC, HRA a
      // share of basic, and whatever remains as special allowance.
      const bp = Number(req.body.basicPercent ?? 40), hp = Number(req.body.hraPercentOfBasic ?? 50);
      if (!(bp >= 20 && bp <= 100) || !(hp >= 0 && hp <= 100)) return res.status(400).json({ success: false, message: 'Basic must be 20–100% of CTC and HRA 0–100% of basic.' });
      const ctcM = ctc / 12;
      const settings0 = await resolveComplianceSettings(pool, new Date());
      const pfOn0 = req.body.pfApplicable !== false, esiOn0 = req.body.esiApplicable !== false;
      const make = (g) => {
        const basic = r2(g * bp / 100), hra = r2(basic * hp / 100);
        return { basic, hra, conveyance: 0, otherComponents: [{ name: 'Special allowance', value: r2(Math.max(0, g - basic - hra)) }] };
      };
      // CTC includes what the employer pays on top (PF, ESI), so find the
      // gross whose gross + employer cost lands on the CTC.
      let g = ctcM;
      for (let i = 0; i < 8; i++) {
        const t = make(g);
        const ew = esiWageFor({ basic: t.basic, hra: t.hra, conveyance: 0, components: t.otherComponents }, settings0);
        const cost = computeEmployerPF(t.basic, settings0, pfOn0, {}).total + computeEmployerESI(ew, settings0, esiOn0);
        g = ctcM - cost;
      }
      split = make(g);
    }
    const { basic, hra, conveyance, otherComponents } = split;
    const other = otherComponents.reduce((s, c) => s + c.value, 0);
    const gross = r2(basic + hra + conveyance + other);
    const settings = await resolveComplianceSettings(pool, new Date());
    const pfOn = req.body.pfApplicable !== false, esiOn = req.body.esiApplicable !== false;
    const esiWage = esiWageFor({ basic, hra, conveyance, components: otherComponents }, settings);
    const pf = computePF(basic, settings, pfOn, null);
    const esi = computeESIEmployee(esiWage, settings, esiOn, null);
    const pt = computePT(gross, settings, state || null, null);
    const ePf = computeEmployerPF(basic, settings, pfOn, {});
    const eEsi = computeEmployerESI(esiWage, settings, esiOn);
    const deductions = r2(pf + esi + pt);
    const check = await checkStructure(pool, { basic, hra, conveyance, components: otherComponents }, { state: state || null, skillCategory: null }).catch(() => null);

    res.json({
      success: true,
      data: {
        ctcAnnual: ctc,
        monthly: {
          basic, hra, conveyance, other: otherComponents, gross,
          employeePf: r2(pf), employeeEsi: r2(esi), professionalTax: r2(pt), deductions,
          takeHome: r2(gross - deductions),
          employerPf: r2(ePf.total), employerEsi: r2(eEsi),
        },
        yearly: { gross: r2(gross * 12), takeHome: r2((gross - deductions) * 12) },
        employerCostMonthly: r2(ePf.total + eEsi),
        unallocated: r2(ctc / 12 - gross - ePf.total - eEsi),   // template CTC not placed in any component
        wageCheck: check,
        note: 'Estimate before income tax (TDS), which depends on the person’s declarations. Check PF, ESI and professional-tax settings under Compliance Settings.',
      },
    });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
