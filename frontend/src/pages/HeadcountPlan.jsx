import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Users, Loader2, Pencil, Trash2, Download } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../utils/api';
import './onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, btnGhost, Loading } from '../components/page/Kit';
import Modal, { Field, inputCls, areaCls, errMsg } from '../components/page/Modal';
import { undoable } from '../utils/undo';

/* Headcount plan — what each department should have this year against what it
 * has, who joined and left, and openings already being hired for. HR only. */

const inr = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN')}`);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function HeadcountPlan() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [data, setData] = useState(null);
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setData(null);
    api.get('/headcount', { params: { year } }).then(r => setData(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setData({ rows: [], trend: [], totals: {} }); });
  }, [year]);
  useEffect(load, [load]);

  const save = async () => {
    setBusy(true);
    try {
      await api.put('/headcount/plans', { department: edit.department, year, planned: Number(edit.planned), budget: edit.budget === '' ? null : Number(edit.budget), notes: edit.notes || '' });
      toast.success('Saved'); setEdit(null); load();
    } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  const remove = (r) => {
    const before = data;
    // Show the row without its plan now; the delete itself waits for the Undo window.
    setData(d => ({ ...d, rows: d.rows.map(x => (x.planId === r.planId ? { ...x, planId: null, planned: null, gap: null, toHire: null, budget: null } : x)) }));
    undoable({
      message: `${year} plan for ${r.department} removed`,
      commit: async () => { await api.delete(`/headcount/plans/${r.planId}`); load(); },
      onUndo: () => setData(before),
      onFail: (e) => { toast.error(errMsg(e, 'Could not remove')); setData(before); },
    });
  };
  const maxT = useMemo(() => Math.max(1, ...(data?.trend || []).map(t => t.headcount)), [data]);
  const exportCsv = () => {
    const rows = [['Department', 'Current', 'Planned', 'Gap', 'Open positions', 'Still to plan hiring for', `Joined ${year}`, `Left ${year}`, 'Budget']]
      .concat(data.rows.map(r => [r.department, r.current, r.planned ?? '', r.gap ?? '', r.openings, r.toHire ?? '', r.joined, r.left, r.budget ?? '']));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = `headcount-plan-${year}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  const T = data?.totals || {};
  const thisYear = new Date().getFullYear();

  return (
    <Page>
      <PageHeader eyebrow="People" title="Headcount plan" subtitle="How many people each department should have, against how many it has."
        actions={<div className="flex gap-2 items-center">
          <select value={year} onChange={e => setYear(Number(e.target.value))} className="h-10 rounded-xl border border-[#e6e6ee] px-3 text-[13px] bg-white">
            {[thisYear - 1, thisYear, thisYear + 1].map(y => <option key={y} value={y}>{y}</option>)}</select>
          <button className={btnGhost} disabled={!data?.rows?.length} onClick={exportCsv}><Download size={14} /> CSV</button>
        </div>} />

      {!data ? <Loading cards={5} /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[['Current', T.current, 'active people'], ['Planned', T.planned ?? '—', T.planned == null ? 'no plan set yet' : 'across planned departments'],
              ['Joined', T.joined, `in ${year}`], ['Left', T.left, `in ${year}`], ['Open positions', T.openings, 'being hired for']].map(([l, v, s]) => (
              <div key={l} className="rounded-2xl border border-[#ececf3] bg-white p-4"><span className="text-[12px] text-[#8a8a98]">{l}</span><b className="block text-[24px] text-[#17113d]">{v}</b><span className="text-[11.5px] text-[#8a8a98]">{s}</span></div>))}
          </div>

          <div className="grid lg:grid-cols-[1fr_320px] gap-4 items-start">
            <Panel title="By department" subtitle="Click the pencil to set the planned number" right={<Users size={16} className="text-[#9a9aa8]" />}>
              {data.rows.length === 0 ? <Empty icon={Users} title="No departments yet" text="" /> : (
                <div className="overflow-x-auto"><table className="stack-table w-full text-[13px] min-w-[680px]">
                  <thead><tr className="text-left text-[#8a8a98] border-y border-[#f0f0f5]">
                    <th className="px-5 py-2 font-medium">Department</th><th className="px-3 py-2 font-medium text-right">Now</th><th className="px-3 py-2 font-medium text-right">Planned</th>
                    <th className="px-3 py-2 font-medium text-right">Gap</th><th className="px-3 py-2 font-medium text-right">Open</th><th className="px-3 py-2 font-medium text-right" title="Gap not yet covered by an open position">To plan</th><th className="px-3 py-2 font-medium text-right">+/−</th><th className="px-3 py-2 pr-5" /></tr></thead>
                  <tbody className="divide-y divide-[#f0f0f5]">
                    {data.rows.map(r => (
                      <tr key={r.department}>
                        <td className="px-5 py-2.5"><b className="text-[#17113d]">{r.department}</b>{r.budget != null && <span className="block text-[11.5px] text-[#8a8a98]">Budget {inr(r.budget)}</span>}{r.notes && <span className="block text-[11.5px] text-[#8a8a98] truncate max-w-[220px]">{r.notes}</span>}</td>
                        <td className="px-3 py-2.5 text-right font-semibold text-[#17113d]">{r.current}</td>
                        <td className="px-3 py-2.5 text-right">{r.planned ?? <span className="text-[#b0b0bd]">—</span>}</td>
                        <td className={`px-3 py-2.5 text-right font-semibold ${r.gap == null ? 'text-[#b0b0bd]' : r.gap > 0 ? 'text-[#a02828]' : r.gap < 0 ? 'text-[#b08a2a]' : 'text-[#1f5a35]'}`}>{r.gap == null ? '—' : r.gap > 0 ? `${r.gap} short` : r.gap < 0 ? `${-r.gap} over` : 'On plan'}</td>
                        <td className="px-3 py-2.5 text-right">{r.openings || '—'}</td>
                        <td className="px-3 py-2.5 text-right">{r.toHire || '—'}</td>
                        <td className="px-3 py-2.5 text-right text-[12px] text-[#6b6b7b]">+{r.joined} / −{r.left}</td>
                        <td className="px-3 py-2.5 pr-5 text-right whitespace-nowrap">
                          <button aria-label="Edit plan" onClick={() => setEdit({ department: r.department, planned: r.planned ?? r.current, budget: r.budget ?? '', notes: r.notes || '' })} className="p-1.5 text-[#2a2260]"><Pencil size={14} /></button>
                          {r.planId && <button aria-label="Remove plan" onClick={() => remove(r)} className="p-1.5 text-[#a02828]"><Trash2 size={14} /></button>}</td>
                      </tr>))}
                  </tbody>
                </table></div>)}
            </Panel>

            <Panel title={`Headcount through ${year}`} subtitle="People on the books at each month end">
              <div className="px-5 pb-5 space-y-1.5">
                {data.trend.map(t => (
                  <div key={t.month} className="flex items-center gap-2.5 text-[12px]"><span className="w-8 text-[#8a8a98]">{MON[Number(t.month.slice(5)) - 1]}</span>
                    <div className="flex-1 h-2 rounded-full bg-[#eeeef4] overflow-hidden"><div className="h-full rounded-full bg-[linear-gradient(90deg,#5b3fd0,#30c0e8)]" style={{ width: `${(t.headcount / maxT) * 100}%` }} /></div>
                    <span className="w-7 text-right text-[#4a4a5a]">{t.headcount}</span></div>))}
                <p className="text-[11.5px] text-[#8a8a98] pt-2">From joining and exit dates. Anyone with no joining date on file is counted as already here.</p>
              </div>
            </Panel>
          </div>
        </>)}

      {edit && <Modal title={`${edit.department} · ${year}`} sub="Plan for this department" onClose={() => setEdit(null)}
        footer={<><button className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button className={btnPrimary} disabled={busy || edit.planned === ''} onClick={save}>{busy ? 'Saving…' : 'Save plan'}</button></>}>
        <Field label="Planned headcount"><input type="number" min={0} className={inputCls} value={edit.planned} onChange={e => setEdit({ ...edit, planned: e.target.value })} /></Field>
        <Field label="Yearly people budget (₹)" hint="(optional)"><input type="number" min={0} className={inputCls} value={edit.budget} onChange={e => setEdit({ ...edit, budget: e.target.value })} /></Field>
        <Field label="Note" hint="(optional)"><textarea rows={2} className={areaCls} value={edit.notes} onChange={e => setEdit({ ...edit, notes: e.target.value })} /></Field>
      </Modal>}
    </Page>
  );
}
