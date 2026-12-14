/**
 * Payroll → Wage Rules (admin)
 * Code on Wages settings: the half-of-pay rule (and whether PF follows the
 * deemed wage), the minimum wage table per state and skill level, and a list
 * of every active employee whose current salary breaks a rule.
 */
import React, { useEffect, useState } from 'react';
import { Scale, Plus, Trash2, AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { fmtINR } from './_shared';
import { askConfirm } from '../../utils/confirm';

const SKILL_LABEL = { unskilled: 'Unskilled', semi_skilled: 'Semi-skilled', skilled: 'Skilled', highly_skilled: 'Highly skilled' };

export default function WageRules() {
  const [data, setData] = useState(null);
  const [rules, setRules] = useState({ minWageShare: 0.5, applyToPf: false, daNames: 'DA, Dearness Allowance' });
  const [rate, setRate] = useState({ state: '', skillLevel: 'skilled', monthlyAmount: '', effectiveFrom: '', notes: '' });
  const [check, setCheck] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = () => {
    api.get('/payroll/wage-rules').then(r => {
      const d = r.data.data; setData(d);
      if (d.rules) setRules({ minWageShare: Number(d.rules.minWageShare), applyToPf: d.rules.applyToPf, daNames: (d.rules.daComponentNames || []).join(', ') });
      if (!rate.state && d.employeeStates?.[0]) setRate(x => ({ ...x, state: d.employeeStates[0] }));
    }).catch(err => toast.error(err.response?.data?.message || 'Could not load wage rules'));
    api.get('/payroll/wage-rules/check').then(r => setCheck(r.data)).catch(() => setCheck(null));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const saveRules = async () => {
    setSaving(true);
    try {
      const r = await api.put('/payroll/wage-rules', {
        minWageShare: Number(rules.minWageShare), applyToPf: rules.applyToPf,
        daComponentNames: rules.daNames.split(',').map(s => s.trim()).filter(Boolean),
      });
      toast.success(r.data.message); load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save'); }
    finally { setSaving(false); }
  };

  const addRate = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/payroll/wage-rules/minimum-wages', { ...rate, monthlyAmount: Number(rate.monthlyAmount) });
      toast.success(r.data.message); setRate(x => ({ ...x, monthlyAmount: '', notes: '' })); load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save the rate'); }
  };

  const removeRate = async (id) => {
    if (!await askConfirm('Remove this minimum wage rate?')) return;
    try { await api.delete(`/payroll/wage-rules/minimum-wages/${id}`); toast.success('Rate removed'); load(); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not remove'); }
  };

  const input = 'mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-[15px] bg-white';

  return (
    <div className="pay-page min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div>
        <h1 className="text-[20px] font-bold text-slate-800 flex items-center gap-2"><Scale size={20} className="text-indigo-500" /> Wage Rules</h1>
        <p className="text-[15px] text-slate-500 mt-1">Code on Wages checks run every time a salary is saved. Confirm the rates with your CA.</p>
      </div>

      {/* Half-of-pay rule */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <p className="text-[16px] font-bold text-slate-800">Half-of-pay rule</p>
        <p className="text-[14px] text-slate-500">
          Basic + DA should be at least this share of total pay. Allowances above the rest count as wages for gratuity
          {rules.applyToPf ? ' and PF' : ''}.
        </p>
        <div className="grid md:grid-cols-3 gap-3">
          <label className="block"><span className="text-[13px] font-semibold text-slate-600">Minimum share of basic + DA</span>
            <input type="number" step="0.05" min="0.1" max="1" value={rules.minWageShare} onChange={e => setRules(x => ({ ...x, minWageShare: e.target.value }))} className={input} />
            <span className="text-[12px] text-slate-400">0.5 = 50%</span></label>
          <label className="block md:col-span-2"><span className="text-[13px] font-semibold text-slate-600">Salary components that are DA</span>
            <input value={rules.daNames} onChange={e => setRules(x => ({ ...x, daNames: e.target.value }))} className={input} />
            <span className="text-[12px] text-slate-400">Comma-separated names, matched exactly</span></label>
        </div>
        <label className="flex items-start gap-2 text-[14px] text-slate-700">
          <input type="checkbox" className="mt-1" checked={rules.applyToPf} onChange={e => setRules(x => ({ ...x, applyToPf: e.target.checked }))} />
          <span>Charge PF on the deemed wage too. <span className="text-slate-500">This raises PF for anyone below the share. It applies from the next payroll run.</span></span>
        </label>
        <button onClick={saveRules} disabled={saving} className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-[14px] font-semibold disabled:opacity-60">{saving ? 'Saving…' : 'Save rule'}</button>
      </section>

      {/* Minimum wages */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
        <div>
          <p className="text-[16px] font-bold text-slate-800">Minimum wages</p>
          <p className="text-[14px] text-slate-500">Monthly basic + DA notified for each state and skill level. A salary below the rate cannot be saved.</p>
        </div>
        <form onSubmit={addRate} className="grid md:grid-cols-6 gap-3 items-end">
          <label className="block md:col-span-2"><span className="text-[13px] font-semibold text-slate-600">State</span>
            <input list="wage-states" value={rate.state} onChange={e => setRate(x => ({ ...x, state: e.target.value }))} className={input} required />
            <datalist id="wage-states">{(data?.employeeStates || []).map(s => <option key={s} value={s} />)}</datalist></label>
          <label className="block"><span className="text-[13px] font-semibold text-slate-600">Skill level</span>
            <select value={rate.skillLevel} onChange={e => setRate(x => ({ ...x, skillLevel: e.target.value }))} className={input}>
              {Object.entries(SKILL_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
          <label className="block"><span className="text-[13px] font-semibold text-slate-600">Monthly (₹)</span>
            <input type="number" min="1" value={rate.monthlyAmount} onChange={e => setRate(x => ({ ...x, monthlyAmount: e.target.value }))} className={input} required /></label>
          <label className="block"><span className="text-[13px] font-semibold text-slate-600">From</span>
            <input type="date" value={rate.effectiveFrom} onChange={e => setRate(x => ({ ...x, effectiveFrom: e.target.value }))} className={input} required /></label>
          <button className="h-[42px] px-4 rounded-lg bg-indigo-600 text-white text-[14px] font-semibold inline-flex items-center justify-center gap-1"><Plus size={15} /> Add rate</button>
        </form>
        <table className="w-full text-[14px]">
          <thead><tr className="text-left text-[12px] uppercase tracking-wider text-slate-500 border-b border-slate-100">
            <th className="py-2">State</th><th>Skill level</th><th className="text-right">Monthly</th><th>From</th><th></th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {(data?.minimumWages || []).length === 0
              ? <tr><td colSpan={5} className="py-6 text-center text-slate-400">No rates yet. Until a rate is added, salaries are only warned, not blocked.</td></tr>
              : data.minimumWages.map(w => (
                <tr key={w.id}><td className="py-2 font-semibold text-slate-700">{w.state}</td><td>{SKILL_LABEL[w.skillLevel]}</td>
                  <td className="text-right tabular-nums">{fmtINR(w.monthlyAmount)}</td><td>{w.effectiveFrom}</td>
                  <td className="text-right"><button onClick={() => removeRate(w.id)} className="p-1.5 text-slate-400 hover:text-rose-600" aria-label="Remove rate"><Trash2 size={15} /></button></td></tr>))}
          </tbody>
        </table>
      </section>

      <FnfRulesCard />

      {/* Employees with issues */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <p className="text-[16px] font-bold text-slate-800">Employees to review</p>
        {!check ? <p className="text-slate-400 text-[14px]">Checking…</p>
          : check.data.length === 0
            ? <p className="text-emerald-700 text-[14px] flex items-center gap-2"><CheckCircle2 size={16} /> All {check.checked} salaries pass every rule.</p>
            : (
              <ul className="divide-y divide-slate-100">
                {check.data.map(e => (
                  <li key={e.id} className="py-2.5">
                    <p className="font-semibold text-slate-800 text-[14px]">{e.name} <span className="text-slate-400 font-normal">· {e.employeeId} · {e.state || 'no state'} · {SKILL_LABEL[e.skillCategory] || e.skillCategory}</span></p>
                    {e.issues.map(i => (
                      <p key={i.code} className={`text-[13px] flex items-start gap-1.5 mt-0.5 ${i.level === 'block' ? 'text-rose-700' : 'text-amber-700'}`}>
                        {i.level === 'block' ? <ShieldAlert size={14} className="mt-0.5 flex-shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />}{i.message}
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
            )}
      </section>
    </div>
  );
}

/* Full & final settlement settings and the settlements still to pay. */
function FnfRulesCard() {
  const [f, setF] = useState(null);
  const [types, setTypes] = useState([]);
  const [due, setDue] = useState([]);
  const [saving, setSaving] = useState(false);
  const input = 'mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 text-[15px] bg-white';

  useEffect(() => {
    api.get('/exit-fnf/rules').then(r => { setF(r.data.data.rules); setTypes(r.data.data.leaveTypes); })
      .catch(() => toast.error('Could not load F&F settings'));
    api.get('/exit-fnf/due').then(r => setDue(r.data.data)).catch(() => {});
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put('/exit-fnf/rules', {
        ...f, deadlineWorkingDays: Number(f.deadlineWorkingDays),
        encashDivisor: Number(f.encashDivisor), noticeDivisor: Number(f.noticeDivisor),
      });
      setF(r.data.data); toast.success('F&F settings saved');
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save'); }
    finally { setSaving(false); }
  };

  if (!f) return null;
  const toggle = (code) => setF(x => ({ ...x, encashLeaveCodes: x.encashLeaveCodes.includes(code) ? x.encashLeaveCodes.filter(c => c !== code) : [...x.encashLeaveCodes, code] }));
  const basisSelect = (key) => (
    <select value={f[key]} onChange={e => setF(x => ({ ...x, [key]: e.target.value }))} className={input}>
      <option value="basic_da">Basic + DA</option><option value="gross">Gross pay</option>
    </select>
  );

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
      <div>
        <p className="text-[16px] font-bold text-slate-800">Final settlement (F&amp;F)</p>
        <p className="text-[14px] text-slate-500">Used by the Calculate button on an exit report. HR is alerted every morning when a settlement is due or late.</p>
      </div>
      <div className="grid md:grid-cols-3 gap-3">
        <label className="block"><span className="text-[13px] font-semibold text-slate-600">Pay within (working days)</span>
          <input type="number" min="0" max="60" value={f.deadlineWorkingDays} onChange={e => setF(x => ({ ...x, deadlineWorkingDays: e.target.value }))} className={input} />
          <span className="text-[12px] text-slate-400">Code on Wages: 2 after the last day</span></label>
        <label className="block"><span className="text-[13px] font-semibold text-slate-600">Leave payout per day</span>{basisSelect('encashBasis')}</label>
        <label className="block"><span className="text-[13px] font-semibold text-slate-600">… divided by</span>
          <input type="number" min="1" step="0.5" value={f.encashDivisor} onChange={e => setF(x => ({ ...x, encashDivisor: e.target.value }))} className={input} /></label>
        <label className="block"><span className="text-[13px] font-semibold text-slate-600">Leave types paid out</span>
          <div className="mt-2 flex flex-wrap gap-3">
            {types.map(t => (
              <span key={t.code} className="inline-flex items-center gap-1.5 text-[14px] text-slate-700">
                <input type="checkbox" checked={f.encashLeaveCodes.includes(t.code)} onChange={() => toggle(t.code)} /> {t.name}
              </span>
            ))}
          </div></label>
        <label className="block"><span className="text-[13px] font-semibold text-slate-600">Notice recovery per day</span>{basisSelect('noticeBasis')}</label>
        <label className="block"><span className="text-[13px] font-semibold text-slate-600">… divided by</span>
          <input type="number" min="1" step="0.5" value={f.noticeDivisor} onChange={e => setF(x => ({ ...x, noticeDivisor: e.target.value }))} className={input} /></label>
      </div>
      <label className="flex items-center gap-2 text-[14px] text-slate-700">
        <input type="checkbox" checked={f.includeGratuity} onChange={e => setF(x => ({ ...x, includeGratuity: e.target.checked }))} />
        Include gratuity in the settlement
      </label>
      <button onClick={save} disabled={saving} className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-[14px] font-semibold disabled:opacity-60">{saving ? 'Saving…' : 'Save settings'}</button>

      <div className="pt-2 border-t border-slate-100">
        <p className="text-[14px] font-semibold text-slate-700 mb-2">Settlements not yet paid</p>
        {due.length === 0 ? <p className="text-[14px] text-emerald-700 flex items-center gap-2"><CheckCircle2 size={16} /> Nothing pending.</p> : (
          <table className="w-full text-[14px]">
            <thead><tr className="text-left text-[12px] uppercase tracking-wider text-slate-500 border-b border-slate-100">
              <th className="py-2">Employee</th><th>Last day</th><th>Pay by</th><th>Status</th><th className="text-right">Net</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {due.map(d => (
                <tr key={d.reportId}>
                  <td className="py-2 font-semibold text-slate-700">{d.employeeName} <span className="text-slate-400 font-normal">· {d.employeeCode}</span></td>
                  <td>{d.lastWorkingDay}</td>
                  <td className={d.overdue ? 'text-rose-700 font-semibold' : ''}>{d.dueBy || 'Not calculated'}{d.overdue ? ' · late' : ''}</td>
                  <td>{String(d.fnfStatus || '').replace('_', ' ').toLowerCase()}</td>
                  <td className="text-right tabular-nums">{d.netAmount != null ? fmtINR(d.netAmount) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
