import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardList, Plus, Loader2, Save, Send, Trash2, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, Avatar, btnPrimary, btnGhost, Loading } from '../../components/page/Kit';
import Modal, { Field, inputCls, errMsg, fmtDate } from '../../components/page/Modal';
import { fmtINR } from './_shared';
import { askConfirm } from '../../utils/confirm';

/* Increment planning — decide the round before any proposal exists.
 * Pick a budget, give people a percentage, watch the total against the
 * budget, then submit. Submitting creates ordinary PENDING proposals, which
 * another admin approves exactly as before (and which issue the revision
 * letter on approval). Nothing here changes anyone's salary. */

const Spin = () => <Loading cards={0} />;
const smallInp = 'h-10 px-3 rounded-xl border border-[#e2e2ea] text-[13.5px] bg-white outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10';
const r0 = (n) => Math.round(n || 0);

function NewPlan({ onClose, onCreated }) {
  const year = new Date().getFullYear();
  const [f, setF] = useState({ name: `Increment round ${year}`, effectiveDate: `${year + 1}-04-01`, budgetPercent: '8' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try { const r = await api.post('/increment-planning/plans', { ...f, budgetPercent: Number(f.budgetPercent) }); onCreated(r.data.id); }
    catch (e) { toast.error(errMsg(e, 'Could not create the plan')); } finally { setBusy(false); }
  };
  return (
    <Modal title="New increment plan" onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={save} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Create</button></>}>
      <div className="space-y-3">
        <Field label="Name"><input className={inputCls} value={f.name} onChange={set('name')} /></Field>
        <Field label="Effective from" hint="The date the new pay starts. A date in a month already paid will create arrears."><input type="date" className={inputCls} value={f.effectiveDate} onChange={set('effectiveDate')} /></Field>
        <Field label="Budget (% of current monthly pay)" hint="The total raise you plan to give. The page shows how much of it you have used."><input type="number" min="0" max="100" step="0.5" className={inputCls} value={f.budgetPercent} onChange={set('budgetPercent')} /></Field>
      </div>
    </Modal>
  );
}

export default function IncrementPlanning() {
  const [plans, setPlans] = useState(null);
  const [planId, setPlanId] = useState(null);
  const [data, setData] = useState(null);
  const [vals, setVals] = useState({}); // employeeId -> { percent, note }
  const [dirty, setDirty] = useState(false);
  const [budget, setBudget] = useState('0');
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [bulk, setBulk] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadPlans = useCallback(() => api.get('/increment-planning/plans').then(r => { setPlans(r.data.data); return r.data.data; }).catch(e => { toast.error(errMsg(e, 'Could not load plans')); setPlans([]); return []; }), []);
  useEffect(() => { loadPlans().then(p => { if (p[0]) setPlanId(p[0].id); }); }, [loadPlans]);

  const loadPlan = useCallback((id) => {
    setData(null);
    api.get(`/increment-planning/plans/${id}`).then(r => {
      const d = r.data.data; setData(d);
      setVals(Object.fromEntries(d.people.filter(p => p.percent > 0).map(p => [p.employeeId, { percent: String(p.percent), note: p.note || '' }])));
      setBudget(String(d.plan.budgetPercent)); setDirty(false);
    }).catch(e => toast.error(errMsg(e, 'Could not load the plan')));
  }, []);
  useEffect(() => { if (planId) loadPlan(planId); else setData(null); }, [planId, loadPlan]);

  const draft = data?.plan.status === 'draft';
  const depts = useMemo(() => [...new Set((data?.people || []).map(p => p.department).filter(Boolean))].sort(), [data]);
  const eligible = (p) => p.currentGross != null && !p.hasPending;

  const totals = useMemo(() => {
    const people = data?.people || [];
    const base = people.filter(p => p.currentGross != null).reduce((s, p) => s + p.currentGross, 0);
    let add = 0, n = 0;
    for (const p of people) {
      const pc = Number(vals[p.employeeId]?.percent) || 0;
      if (pc > 0 && p.currentGross != null) { add += p.currentGross * pc / 100; n++; }
    }
    const bud = base * (Number(budget) || 0) / 100;
    return { base, add, n, bud, used: bud > 0 ? add / bud : 0, pct: base > 0 ? add / base * 100 : 0 };
  }, [data, vals, budget]);

  const setPct = (id, percent) => { setVals(v => ({ ...v, [id]: { ...(v[id] || { note: '' }), percent } })); setDirty(true); };
  const setNote = (id, note) => { setVals(v => ({ ...v, [id]: { ...(v[id] || { percent: '' }), note } })); setDirty(true); };
  const applyBulk = () => {
    const n = Number(bulk);
    if (!Number.isFinite(n) || n < 0) return toast.error('Enter a percentage');
    const next = { ...vals };
    for (const p of data.people) if (eligible(p) && (!dept || p.department === dept)) next[p.employeeId] = { ...(next[p.employeeId] || { note: '' }), percent: String(n) };
    setVals(next); setDirty(true);
    toast.success(`${n}% applied to ${dept || 'everyone'} who can be given an increment`);
  };

  const save = async (quiet) => {
    const items = Object.entries(vals).filter(([, v]) => Number(v.percent) > 0).map(([employeeId, v]) => ({ employeeId, percent: Number(v.percent), note: v.note }));
    try { await api.put(`/increment-planning/plans/${planId}/items`, { items, budgetPercent: Number(budget) }); setDirty(false); if (!quiet) toast.success('Plan saved'); return true; }
    catch (e) { toast.error(errMsg(e, 'Could not save')); return false; }
  };
  const submit = async () => {
    if (totals.n === 0) return toast.error('Give at least one person an increment first.');
    const over = totals.add > totals.bud && totals.bud > 0;
    if (!await askConfirm(`Create ${totals.n} increment proposal${totals.n === 1 ? '' : 's'}${over ? ` — this is ${fmtINR(r0(totals.add - totals.bud))}/month OVER the budget` : ''}? Another admin will then approve or reject each one.`)) return;
    setBusy(true);
    try {
      if (!(await save(true))) return;
      const r = await api.post(`/increment-planning/plans/${planId}/submit`);
      toast.success(r.data.message, { duration: 6000 }); loadPlan(planId); loadPlans();
    } catch (e) { toast.error(errMsg(e, 'Could not submit')); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!await askConfirm('Delete this draft plan?')) return;
    try { await api.delete(`/increment-planning/plans/${planId}`); const p = await loadPlans(); setPlanId(p[0]?.id || null); }
    catch (e) { toast.error(errMsg(e, 'Could not delete')); }
  };

  const rows = (data?.people || []).filter(p => (!dept || p.department === dept) && (!q || `${p.name} ${p.code || ''}`.toLowerCase().includes(q.toLowerCase())));
  const over = totals.bud > 0 && totals.add > totals.bud;

  return (
    <Page>
      <PageHeader eyebrow="Payroll" title="Increment planning" subtitle="Plan the yearly raise against a budget, then send it for approval."
        actions={<div className="flex items-center gap-2">
          {plans?.length > 0 && (
            <select value={planId || ''} onChange={e => setPlanId(e.target.value)} className="h-10 rounded-xl border border-[#e6e6ee] px-3 text-[13px] bg-white max-w-[260px]">
              {plans.map(p => <option key={p.id} value={p.id}>{p.name}{p.status === 'submitted' ? ' · submitted' : ''}</option>)}
            </select>)}
          <button onClick={() => setCreating(true)} className={btnPrimary}><Plus size={14} /> New plan</button>
        </div>} />

      {plans === null ? <Spin />
        : !planId ? <Empty icon={ClipboardList} title="No increment plan yet" text="Create a plan to set a budget and give each person a percentage." action={<button onClick={() => setCreating(true)} className={btnPrimary}><Plus size={14} /> New plan</button>} />
        : !data ? <Spin /> : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl bg-white border border-[#ececf3] p-4"><span className="text-[12px] text-[#8a8a98]">Current monthly pay (with salary set)</span><b className="block text-[22px] text-[#17113d]">{fmtINR(r0(totals.base))}</b></div>
              <div className="rounded-2xl bg-white border border-[#ececf3] p-4"><span className="text-[12px] text-[#8a8a98]">Budget · {budget || 0}%</span><b className="block text-[22px] text-[#17113d]">{fmtINR(r0(totals.bud))}</b></div>
              <div className={`rounded-2xl border p-4 ${over ? 'bg-[#fdecec] border-[#f6c9c9]' : 'bg-[#e8f5ec] border-[#cfe8d6]'}`}><span className={`text-[12px] ${over ? 'text-[#a02828]' : 'text-[#1f5a35]'}`}>Planned · {totals.n} people · {totals.pct.toFixed(1)}%</span><b className={`block text-[22px] ${over ? 'text-[#a02828]' : 'text-[#1f5a35]'}`}>{fmtINR(r0(totals.add))}</b></div>
              <div className="rounded-2xl bg-white border border-[#ececf3] p-4"><span className="text-[12px] text-[#8a8a98]">{over ? 'Over budget by' : 'Left in budget'}</span><b className={`block text-[22px] ${over ? 'text-[#a02828]' : 'text-[#17113d]'}`}>{fmtINR(r0(Math.abs(totals.bud - totals.add)))}</b>
                <div className="h-1.5 rounded-full bg-[#eeeef4] mt-2 overflow-hidden"><div className={`h-full ${over ? 'bg-[#d94a4a]' : 'bg-[#2f8f4e]'}`} style={{ width: `${Math.min(100, totals.used * 100)}%` }} /></div></div>
            </div>
            <p className="text-[12px] text-[#8a8a98] -mt-2">All amounts are per month. A raise of {fmtINR(r0(totals.add))}/month is {fmtINR(r0(totals.add * 12))} a year.</p>

            <Panel title={data.plan.name} subtitle={`Effective ${fmtDate(data.plan.effectiveDate)} · ${draft ? 'Draft — nothing is sent until you submit' : 'Submitted — proposals are with the approvers'}`}
              right={draft && <div className="flex items-center gap-2">
                <button onClick={remove} className={btnGhost}><Trash2 size={14} /></button>
                <button onClick={() => save()} disabled={!dirty} className={btnGhost}><Save size={14} /> Save</button>
                <button onClick={submit} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Submit for approval</button>
              </div>}>
              <div className="px-5 pt-1 pb-3 flex flex-wrap items-center gap-2.5">
                <div className="relative"><Search size={14} className="absolute left-3 top-3 text-[#9a9aa8]" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name or ID" className={`${smallInp} pl-8 w-[220px]`} /></div>
                <select value={dept} onChange={e => setDept(e.target.value)} className="h-10 rounded-xl border border-[#e2e2ea] px-3 text-[13px] bg-white"><option value="">All departments</option>{depts.map(d => <option key={d}>{d}</option>)}</select>
                {draft && <>
                  <span className="text-[12px] text-[#8a8a98] ml-2">Budget %</span>
                  <input type="number" min="0" max="100" step="0.5" value={budget} onChange={e => { setBudget(e.target.value); setDirty(true); }} className={`${smallInp} w-[84px]`} />
                  <span className="text-[12px] text-[#8a8a98] ml-2">Give</span>
                  <input type="number" min="0" step="0.5" value={bulk} onChange={e => setBulk(e.target.value)} placeholder="%" className={`${smallInp} w-[84px]`} />
                  <button onClick={applyBulk} className={btnGhost}>Apply to {dept || 'everyone'}</button>
                  <button onClick={() => { setVals({}); setDirty(true); }} className="text-[12.5px] text-[#8a8a98] hover:text-[#17113d] underline">Clear all</button>
                </>}
              </div>
              <div className="overflow-x-auto">
                <table className="stack-table w-full text-[13px]">
                  <thead><tr className="text-left text-[#8a8a98] border-y border-[#f0f0f5]">
                    <th className="px-5 py-2 font-medium">Person</th><th className="px-3 py-2 font-medium">Rating</th><th className="px-3 py-2 font-medium">Last increment</th>
                    <th className="px-3 py-2 font-medium text-right">Current / mo</th><th className="px-3 py-2 font-medium w-[110px]">Raise %</th><th className="px-3 py-2 font-medium text-right">New / mo</th><th className="px-3 py-2 pr-5 font-medium">Note</th>
                  </tr></thead>
                  <tbody className="divide-y divide-[#f0f0f5]">
                    {rows.map(p => {
                      const v = vals[p.employeeId]; const pc = Number(v?.percent) || 0; const ok = eligible(p);
                      const nw = p.currentGross != null ? p.currentGross * (1 + pc / 100) : null;
                      return (
                        <tr key={p.employeeId} className={ok ? '' : 'bg-[#fafafc]'}>
                          <td className="px-5 py-2.5"><div className="flex items-center gap-2.5"><Avatar first={p.name.split(' ')[0]} last={p.name.split(' ')[1] || ''} size={30} />
                            <div><b className="text-[#17113d]">{p.name}</b><span className="block text-[11.5px] text-[#8a8a98]">{p.code} · {p.department || '—'}</span></div></div></td>
                          <td className="px-3 py-2.5 text-[#4a4a5a]">{p.rating != null ? p.rating : '—'}</td>
                          <td className="px-3 py-2.5 text-[#4a4a5a]">{p.lastIncrement ? fmtDate(p.lastIncrement) : '—'}</td>
                          <td className="px-3 py-2.5 text-right">{p.currentGross != null ? fmtINR(r0(p.currentGross)) : <span className="text-[#b08a2a] text-[12px]">No salary set</span>}</td>
                          <td className="px-3 py-2.5">
                            {draft ? (ok
                              ? <input type="number" min="0" max="200" step="0.5" value={v?.percent ?? ''} onChange={e => setPct(p.employeeId, e.target.value)} placeholder="0" className="w-[84px] h-9 px-2.5 rounded-lg border border-[#e2e2ea] text-right text-[13px] outline-none focus:border-[#5b3fd0]" />
                              : <span className="text-[11.5px] text-[#8a8a98]">{p.hasPending ? 'Has pending raise' : '—'}</span>)
                              : <span className="font-semibold">{p.percent ? `${p.percent}%` : '—'}</span>}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-[#17113d]">{pc > 0 && nw ? fmtINR(r0(nw)) : '—'}</td>
                          <td className="px-3 py-2.5 pr-5">
                            {draft ? (ok && <input value={v?.note || ''} onChange={e => setNote(p.employeeId, e.target.value)} placeholder="Optional" className="w-full min-w-[120px] h-9 px-2.5 rounded-lg border border-transparent hover:border-[#e2e2ea] text-[12.5px] outline-none focus:border-[#5b3fd0]" />)
                              : p.skipReason ? <span className="text-[12px] text-[#a02828]">Skipped: {p.skipReason}</span> : p.incrementId ? <span className="text-[12px] text-[#1f5a35]">Proposal created</span> : null}
                          </td>
                        </tr>);
                    })}
                  </tbody>
                </table>
                {rows.length === 0 && <p className="py-8 text-center text-[13px] text-[#8a8a98]">No one matches.</p>}
              </div>
            </Panel>
          </>)}
      {creating && <NewPlan onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); loadPlans().then(() => setPlanId(id)); }} />}
    </Page>
  );
}
