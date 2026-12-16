import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Loader2, Check, Undo2, Settings2, AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, btnGhost } from '../../components/page/Kit';
import Modal, { Field, inputCls, errMsg, fmtDate } from '../../components/page/Modal';

/* Compliance calendar — what is due, when, and whether it has been done.
 * The dates are the usual Indian statutory ones, editable, and meant as a
 * reminder: confirm them with your accountant. */

const STATUS = {
  overdue: ['Overdue', 'bg-[#fdeaea] text-[#a02c2c]'],
  soon: ['Due soon', 'bg-[#fff3dc] text-[#9a6208]'],
  upcoming: ['Upcoming', 'bg-[#f1f1f6] text-[#6b6b7b]'],
  done: ['Done', 'bg-[#e8f5ec] text-[#1f5a35]'],
};
const Spin = () => <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>;
const when = (n) => (n === 0 ? 'today' : n > 0 ? `in ${n} day${n === 1 ? '' : 's'}` : `${-n} day${n === -1 ? '' : 's'} ago`);

function DoneModal({ item, onClose, onDone }) {
  const [reference, setReference] = useState(''); const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await api.post('/compliance-calendar/done', { key: item.key, period: item.period, reference }); toast.success('Marked as done'); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Modal title={item.name} sub={`${item.detail || ''} · due ${fmtDate(item.date)}`} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Mark as done</button></>}>
      <Field label="Challan / acknowledgement number" hint="(optional)"><input value={reference} onChange={e => setReference(e.target.value)} className={inputCls} maxLength={120} autoFocus /></Field>
    </Modal>
  );
}

function ScheduleModal({ onClose, onDone }) {
  const [rows, setRows] = useState(null); const [busy, setBusy] = useState('');
  useEffect(() => { api.get('/compliance-calendar/obligations').then(r => setRows(r.data.data)).catch(() => { toast.error('Could not load'); onClose(); }); }, []); // eslint-disable-line
  const patch = (key, p) => setRows(rs => rs.map(r => (r.key === key ? { ...r, ...p } : r)));
  const save = async (r) => {
    setBusy(r.key);
    try { await api.put(`/compliance-calendar/obligations/${r.key}`, { enabled: r.enabled, dueDay: r.dueDay, dueDates: r.dueDates }); toast.success(`${r.name} saved`); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(''); }
  };
  return (
    <Modal wide title="Edit due dates" sub="Switch items on or off and change the dates to match your state and your accountant’s advice." onClose={onClose}
      footer={<button onClick={onClose} className={btnGhost}>Close</button>}>
      {!rows ? <Spin /> : <ul className="divide-y divide-[#f0f0f5]">
        {rows.map(r => (
          <li key={r.key} className="py-3 flex items-center gap-3 flex-wrap">
            <label className="flex items-center gap-2.5 mr-auto min-w-[220px] cursor-pointer">
              <input type="checkbox" checked={r.enabled} onChange={e => patch(r.key, { enabled: e.target.checked })} className="w-4 h-4 accent-[#2a2260]" />
              <span><b className="block text-[13.5px] text-[#17113d]">{r.name}</b><small className="text-[12px] text-[#8a8a98]">{r.note}</small></span>
            </label>
            {r.frequency === 'monthly'
              ? <label className="text-[12.5px] text-[#4a4a5a] flex items-center gap-1.5">by day <input type="number" min="1" max="28" value={r.dueDay ?? ''} onChange={e => patch(r.key, { dueDay: Number(e.target.value) })} className={`${inputCls} !w-16 !h-9`} /> of next month</label>
              : <label className="text-[12.5px] text-[#4a4a5a] flex items-center gap-1.5">dates (MM-DD) <input value={(r.dueDates || []).join(', ')} onChange={e => patch(r.key, { dueDates: e.target.value.split(',').map(x => x.trim()).filter(Boolean) })} className={`${inputCls} !w-52 !h-9`} /></label>}
            <button onClick={() => save(r)} disabled={busy === r.key} className={`${btnGhost} h-9`}>{busy === r.key ? <Loader2 size={13} className="animate-spin" /> : 'Save'}</button>
          </li>))}
      </ul>}
    </Modal>
  );
}

export default function ComplianceCalendar() {
  const [d, setD] = useState(null); const [done, setDone] = useState(null); const [edit, setEdit] = useState(false);
  const load = useCallback(() => { api.get('/compliance-calendar?days=120').then(r => setD(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setD({ items: [], counts: {} }); }); }, []);
  useEffect(load, [load]);
  const undo = async (i) => { try { await api.delete('/compliance-calendar/done', { data: { key: i.key, period: i.period } }); toast.success('Marked as not done'); load(); } catch (e) { toast.error(errMsg(e, 'Could not undo')); } };
  const open = d?.items.filter(i => i.status !== 'done') || [];
  return (
    <Page>
      <PageHeader eyebrow="Payroll" title="Compliance calendar" subtitle="Salary, PF, ESI, TDS and returns — what is due and what is done."
        actions={<button onClick={() => setEdit(true)} className={btnGhost}><Settings2 size={14} /> Edit due dates</button>} />
      {d && d.counts.overdue > 0 && (
        <div className="rounded-2xl bg-[#fdeaea] text-[#8f2424] px-4 py-3 flex gap-2 items-start text-[13px]"><AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span><b>{d.counts.overdue} overdue.</b> If these were already filed, tick them as done so the list stays honest.</span></div>)}
      <Panel title="Coming up" subtitle="Dates are standard guidance. Confirm them with your accountant.">
        {!d ? <Spin /> : d.items.length === 0 ? <Empty icon={CalendarClock} tone="green" title="Nothing due" text="Switch items on under Edit due dates." />
          : <ul className="divide-y divide-[#f0f0f5]">
            {d.items.map(i => (
              <li key={`${i.key}|${i.period}`} className={`flex items-center gap-3 px-5 py-3.5 ${i.status === 'done' ? 'opacity-60' : ''}`}>
                <div className="w-14 text-center shrink-0"><b className="block text-[18px] leading-none text-[#17113d]">{Number(i.date.slice(8))}</b><small className="text-[11px] uppercase tracking-wide text-[#8a8a98]">{new Date(`${i.date}T00:00:00`).toLocaleDateString('en-GB', { month: 'short' })}</small></div>
                <div className="mr-auto min-w-0">
                  <p className="text-[13.5px] font-semibold text-[#17113d]">{i.name}</p>
                  <p className="text-[12.5px] text-[#8a8a98] truncate">{i.detail}{i.detail ? ' · ' : ''}{i.status === 'done' ? `done${i.done?.by ? ` by ${i.done.by}` : ''}${i.done?.reference ? ` · ${i.done.reference}` : ''}` : when(i.daysLeft)}</p>
                </div>
                <span className={`text-[11.5px] font-semibold px-2 py-0.5 rounded-full ${STATUS[i.status][1]}`}>{STATUS[i.status][0]}</span>
                {i.status === 'done'
                  ? <button onClick={() => undo(i)} aria-label="Mark as not done" className="w-8 h-8 rounded-lg text-[#8a8a98] hover:bg-[#f4f4f8] flex items-center justify-center"><Undo2 size={14} /></button>
                  : <button onClick={() => setDone(i)} className={`${btnGhost} h-8`}><Check size={13} /> Done</button>}
              </li>))}
          </ul>}
      </Panel>
      {d && open.length === 0 && d.items.length > 0 && <p className="text-[12.5px] text-[#8a8a98] px-1">All caught up.</p>}
      {done && <DoneModal item={done} onClose={() => setDone(null)} onDone={() => { setDone(null); load(); }} />}
      {edit && <ScheduleModal onClose={() => setEdit(false)} onDone={load} />}
    </Page>
  );
}
