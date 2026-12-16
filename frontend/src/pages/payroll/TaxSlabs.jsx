/**
 * Admin → Tax Slabs (slabs read-only; per-year rules editable below them)
 * Side-by-side view of the old- vs new-regime income-tax slabs that
 * the TDS engine uses for monthly deductions. Editing the slabs is
 * a DB-level operation (rare event — only when the FY rolls over);
 * this page just lets admin verify what's currently active.
 */
import React, { useEffect, useState } from 'react';
import { Scale, Info, Calculator } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { fmtINR, currentFY } from './_shared';

// Current FY + the two before it, derived rather than hardcoded so this
// list doesn't need a manual edit every April.
const FY_OPTIONS = (() => {
  const startYear = parseInt(currentFY().split('-')[0], 10);
  return [0, 1, 2].map(offset => {
    const y = startYear - offset;
    return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
  });
})();

/* Editable per-year rules beyond the slabs: standard deduction, 87A rebate
 * (income limit + maximum), marginal relief and cess. Saved per FY + regime. */
function TaxRulesCard({ fy, regime, rules, onSaved }) {
  const blank = { standardDeduction: '', rebateIncomeLimit: '', rebateMax: '', marginalRelief: regime === 'new', cessRate: 0.04 };
  const [f, setF] = useState(blank);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setF(rules ? { ...rules, cessRate: Number(rules.cessRate) } : blank); }, [rules, fy]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (e) => setF(x => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put(`/payroll/admin/tax-params/${fy}/${regime}`, {
        standardDeduction: Number(f.standardDeduction), rebateIncomeLimit: Number(f.rebateIncomeLimit),
        rebateMax: Number(f.rebateMax), marginalRelief: !!f.marginalRelief, cessRate: Number(f.cessRate) / (Number(f.cessRate) > 1 ? 100 : 1),
        ...(regime === 'old' && f.limits ? { limits: Object.fromEntries(Object.entries(f.limits).map(([k, v]) => [k, Number(v)])) } : {}),
      });
      toast.success(r.data.message || 'Saved');
      onSaved();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save tax rules'); }
    finally { setSaving(false); }
  };
  const field = (label, k, hint) => (
    <label className="block">
      <span className="text-[13px] font-semibold text-slate-600">{label}</span>
      <input type="number" min="0" value={f[k]} onChange={set(k)}
        className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-[15px]" />
      {hint && <span className="text-[12px] text-slate-400">{hint}</span>}
    </label>
  );
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[16px] font-bold text-slate-800">{regime === 'new' ? 'New' : 'Old'} regime rules · FY {fy}</p>
        {!rules && <span className="text-[12px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">Not set: pre-2025 defaults apply</span>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {field('Standard deduction (₹)', 'standardDeduction')}
        {field('Rebate income limit (₹)', 'rebateIncomeLimit', 'Section 87A: no tax at or below this taxable income')}
        {field('Maximum rebate (₹)', 'rebateMax')}
        <label className="block">
          <span className="text-[13px] font-semibold text-slate-600">Cess (fraction)</span>
          <input type="number" step="0.01" min="0" value={f.cessRate} onChange={set('cessRate')}
            className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-[15px]" />
          <span className="text-[12px] text-slate-400">0.04 = 4%</span>
        </label>
      </div>
      {regime === 'old' && (
        <div className="pt-2 border-t border-slate-100">
          <p className="text-[13px] font-bold uppercase tracking-wider text-slate-500 mb-2">Deduction limits and HRA rule</p>
          <div className="grid grid-cols-2 gap-3">
            {[
              ['sec80c', 'Section 80C cap (₹)'], ['sec80d', 'Section 80D cap (₹)'], ['homeLoan', 'Home loan interest cap (₹)'],
              ['landlordPanAboveRent', 'Landlord PAN needed above rent (₹/yr)'],
              ['hraMetroPct', 'HRA: share of basic, metro', '0.5 = 50%'], ['hraOtherPct', 'HRA: share of basic, other cities', '0.4 = 40%'],
              ['hraRentOverBasicPct', 'HRA: rent less this share of basic', '0.1 = 10%'],
            ].map(([k, label, hint]) => (
              <label key={k} className="block">
                <span className="text-[13px] font-semibold text-slate-600">{label}</span>
                <input type="number" min="0" step={hint ? '0.05' : '1'} value={f.limits?.[k] ?? ''}
                  onChange={e => setF(x => ({ ...x, limits: { ...(x.limits || {}), [k]: e.target.value } }))}
                  className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-[15px]" />
                {hint && <span className="text-[12px] text-slate-400">{hint}</span>}
              </label>
            ))}
          </div>
        </div>
      )}
      <label className="flex items-center gap-2 text-[14px] text-slate-700">
        <input type="checkbox" checked={!!f.marginalRelief} onChange={set('marginalRelief')} />
        Marginal relief just above the rebate limit
      </label>
      <button onClick={save} disabled={saving}
        className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-[14px] font-semibold disabled:opacity-60">
        {saving ? 'Saving…' : 'Save rules'}
      </button>
    </div>
  );
}

export default function TaxSlabs() {
  const [fy, setFy] = useState(currentFY());
  const [slabs, setSlabs] = useState({ old: [], new: [] });
  const [rules, setRules] = useState({ old: null, new: null });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const loadRules = () => api.get(`/payroll/admin/tax-params?fy=${fy}`)
    .then(r => setRules(r.data.data || { old: null, new: null }))
    .catch(() => setRules({ old: null, new: null }));

  const load = () => {
    setLoading(true);
    setLoadError(false);
    loadRules();
    api.get(`/payroll/admin/tax-slabs?fy=${fy}`)
      .then(r => setSlabs(r.data.data || { old: [], new: [] }))
      .catch(err => {
        setLoadError(true);
        toast.error(err.response?.data?.message || 'Failed to load tax slabs');
      })
      .finally(() => setLoading(false));
  };
  useEffect(load, [fy]);

  const SlabTable = ({ title, rows, palette }) => (
    <div className={`rounded-2xl border-2 ${palette.border} bg-white overflow-hidden`}>
      <div className={`px-5 py-4 ${palette.headerBg}`}>
        <p className={`text-[13px] uppercase tracking-wider font-bold ${palette.headerLabel}`}>{palette.tag}</p>
        <p className={`text-[18px] font-bold ${palette.headerText} mt-0.5`}>{title}</p>
        <p className={`text-[14px] ${palette.headerSub} mt-1`}>{palette.subtitle}</p>
      </div>
      <table className="w-full text-[15px]">
        <thead className={palette.thBg}>
          <tr className="text-[13px] uppercase tracking-wider text-slate-500">
            <th className="text-left px-4 py-2.5">Income Bracket</th>
            <th className="text-right px-4 py-2.5">Rate</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 ? (
            <tr><td colSpan={2} className="px-4 py-6 text-center text-slate-400">No slabs configured</td></tr>
          ) : rows.map((r, idx) => (
            <tr key={idx} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <p className="font-semibold text-slate-800">
                  {fmtINR(r.from)} {r.to === null ? '& above' : `– ${fmtINR(r.to)}`}
                </p>
              </td>
              <td className="text-right px-4 py-3">
                <span className={`px-2.5 py-1 rounded-full text-[14px] font-bold ${
                  Number(r.ratePercent) === 0 ? 'bg-emerald-50 text-emerald-700'
                  : Number(r.ratePercent) >= 30 ? 'bg-rose-50 text-rose-700'
                  : 'bg-amber-50 text-amber-700'
                }`}>
                  {Number(r.ratePercent).toFixed(0)}%
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="pay-page min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-[20px] font-bold text-slate-800 flex items-center gap-2">
            <Scale size={20} className="text-indigo-500" /> Income Tax Slabs
          </h1>
          <p className="text-[15px] text-slate-500 mt-1">
            The slab tables used to compute monthly TDS for each employee.
          </p>
        </div>
        <select value={fy} onChange={e => setFy(e.target.value)}
          className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-[15px] font-semibold">
          {FY_OPTIONS.map(f => <option key={f} value={f}>FY {f}</option>)}
        </select>
      </div>

      <div className="bg-indigo-50 border border-indigo-100 rounded-xl px-4 py-3 flex items-start gap-3">
        <Info size={16} className="text-indigo-500 flex-shrink-0 mt-0.5" />
        <div className="text-[14px] text-indigo-900 leading-relaxed">
          <strong>How TDS works:</strong> the engine projects the employee's annual gross from their current monthly
          pay, subtracts the standard deduction for the regime (set below) and any approved declaration exemptions, then
          applies the relevant slab table, the Section 87A rebate and marginal relief. The annual tax (plus cess) is divided by 12 and deducted
          each month. Employees on the <strong>new regime</strong> default to no exemptions; <strong>old regime</strong>
          requires an approved declaration to claim HRA / 80C / 80D / etc.
        </div>
      </div>

      {loading ? (
        <div className="py-20 text-center text-slate-400">Loading slabs…</div>
      ) : loadError ? (
        <div className="py-20 text-center text-slate-400">
          <p>Couldn't load tax slabs for FY {fy}.</p>
          <button onClick={load} className="mt-2 text-[14px] font-semibold text-blue-600 hover:text-blue-700">Retry</button>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-5">
          <SlabTable
            title="New Regime"
            rows={slabs.new}
            palette={{
              border: 'border-indigo-200',
              headerBg: 'bg-gradient-to-br from-indigo-500 to-blue-600',
              headerLabel: 'text-indigo-100',
              headerText: 'text-white',
              headerSub: 'text-indigo-100',
              thBg: 'bg-indigo-50',
              tag: 'Default · Simpler',
              subtitle: `Standard deduction ${rules.new ? fmtINR(rules.new.standardDeduction) : '(not set)'}, no other exemptions. Lower rates.`,
            }}
          />
          <SlabTable
            title="Old Regime"
            rows={slabs.old}
            palette={{
              border: 'border-amber-200',
              headerBg: 'bg-gradient-to-br from-amber-500 to-orange-600',
              headerLabel: 'text-amber-100',
              headerText: 'text-white',
              headerSub: 'text-amber-100',
              thBg: 'bg-amber-50',
              tag: 'Optional · Exemptions',
              subtitle: 'Higher rates but HRA, 80C, 80D, etc. deductible if declared.',
            }}
          />
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-5">
        <TaxRulesCard fy={fy} regime="new" rules={rules.new} onSaved={loadRules} />
        <TaxRulesCard fy={fy} regime="old" rules={rules.old} onSaved={loadRules} />
      </div>

      <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-[13px] text-slate-500 flex items-start gap-2">
        <Calculator size={14} className="flex-shrink-0 mt-0.5" />
        <div>
          <strong>Check every April and after each Budget:</strong> confirm these rules with your CA before the first payroll of
          the year. Changes apply to the next payroll run; past locked payslips are not recalculated.
        </div>
      </div>
    </div>
  );
}
