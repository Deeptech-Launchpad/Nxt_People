import React, { useCallback, useEffect, useState } from 'react';
import { Clock3, ChevronLeft, ChevronRight, Loader2, Plus, Check, X, Send, Settings2, Wallet, Trash2, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, btnGhost, seg } from '../../components/page/Kit';
import Modal, { Field, inputCls, areaCls, errMsg, fmtDate } from '../../components/page/Modal';

/* Overtime — claim the extra hours you worked, get them approved, and HR sends
 * the approved hours (and any shift allowance) to payroll. */

const HR = ['admin', 'director', 'hr_admin'];
const APPROVERS = [...HR, 'manager', 'team_incharge'];
const inr = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const curMonth = () => new Date().toLocaleDateString('en-CA').slice(0, 7);
const shiftMonth = (m, d) => { const dt = new Date(`${m}-01T00:00:00`); dt.setMonth(dt.getMonth() + d); return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`; };
const monthName = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const PILL = { pending: 'bg-[#fff3dc] text-[#9a6208]', approved: 'bg-[#e8f5ec] text-[#1f5a35]', paid: 'bg-[#eae6ff] text-[#4a3a9a]', rejected: 'bg-[#fdeaea] text-[#a02c2c]' };
const Pill = ({ s }) => <span className={`text-[11.5px] font-semibold px-2 py-0.5 rounded-full capitalize ${PILL[s] || ''}`}>{s === 'paid' ? 'Sent to payroll' : s}</span>;
const Spin = () => <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>;

function MonthBar({ month, setMonth }) {
  return (
    <div className="flex items-center gap-1">
      <button onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month" className="w-8 h-8 rounded-lg border border-[#e2e2ea] flex items-center justify-center hover:bg-[#f4f4f8]"><ChevronLeft size={15} /></button>
      <span className="text-[13px] font-semibold text-[#17113d] w-32 text-center">{monthName(month)}</span>
      <button onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month" className="w-8 h-8 rounded-lg border border-[#e2e2ea] flex items-center justify-center hover:bg-[#f4f4f8]"><ChevronRight size={15} /></button>
    </div>
  );
}

/* ── Claim modal ── */
function ClaimModal({ pre, onClose, onDone }) {
  const [date, setDate] = useState(pre?.date || '');
  const [hours, setHours] = useState(pre?.extra ? String(pre.extra) : '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { const r = await api.post('/overtime', { date, hours: Number(hours), reason }); toast.success(r.data.message); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not send the claim')); } finally { setBusy(false); }
  };
  return (
    <Modal title="Claim overtime" sub="Your manager approves it, then HR adds it to your salary." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button>
        <button onClick={go} disabled={busy || !date || !(Number(hours) > 0)} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send for approval</button></>}>
      <div className="space-y-3">
        <Field label="Day you worked extra"><input type="date" value={date} max={new Date().toLocaleDateString('en-CA')} onChange={e => setDate(e.target.value)} className={inputCls} /></Field>
        <Field label="Extra hours" hint="e.g. 1.5"><input type="number" step="0.25" min="0.25" value={hours} onChange={e => setHours(e.target.value)} className={inputCls} /></Field>
        <Field label="What was it for?" hint="(optional)"><textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} className={areaCls} maxLength={500} placeholder="e.g. Month-end release support" /></Field>
        <p className="text-[12px] text-[#8a8a98]">You can only claim up to the extra hours your attendance shows for that day.</p>
      </div>
    </Modal>
  );
}

/* ── My overtime ── */
function Mine({ month, setMonth }) {
  const [data, setData] = useState(null); const [claim, setClaim] = useState(null);
  const load = useCallback(() => { setData(null); api.get(`/overtime/my?month=${month}`).then(r => setData(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setData({ entries: [], suggestions: [], settings: {} }); }); }, [month]);
  useEffect(load, [load]);
  const withdraw = async (id) => { try { await api.delete(`/overtime/${id}`); toast.success('Claim withdrawn'); load(); } catch (e) { toast.error(errMsg(e, 'Could not withdraw')); } };
  const on = data?.settings?.enabled;
  return (
    <>
      {data && on && data.suggestions.length > 0 && (
        <Panel title="You worked extra on these days" subtitle="Your attendance shows more than your shift. One tap to claim.">
          <ul className="divide-y divide-[#f0f0f5]">
            {data.suggestions.map(s => (
              <li key={s.date} className="flex items-center gap-3 px-5 py-3">
                <Sparkles size={15} className="text-[#a06a0a]" />
                <span className="text-[13.5px] text-[#2d2a45] mr-auto"><b>{fmtDate(s.date)}</b> · worked {s.worked.toFixed(1)}h of {s.expected}h</span>
                <b className="text-[13.5px] text-[#17113d]">+{s.extra}h</b>
                <button onClick={() => setClaim(s)} className={`${btnGhost} h-8`}><Plus size={13} /> Claim</button>
              </li>))}
          </ul>
        </Panel>)}
      <Panel title="My overtime" right={<div className="flex items-center gap-2"><MonthBar month={month} setMonth={setMonth} />
        {on && <button onClick={() => setClaim({})} className={`${btnPrimary} h-9`}><Plus size={14} /> Claim</button>}</div>}>
        {!data ? <Spin /> : !on ? <Empty icon={Clock3} title="Overtime isn’t switched on" text="Your organization hasn’t started tracking overtime yet. HR can turn it on from the Settings tab." />
          : data.entries.length === 0 ? <Empty icon={Clock3} tone="green" title="Nothing claimed this month" text="When you work beyond your shift, claim it here." />
          : <ul className="divide-y divide-[#f0f0f5]">
            {data.entries.map(x => (
              <li key={x._id} className="flex items-center gap-3 px-5 py-3.5">
                <div className="mr-auto min-w-0">
                  <p className="text-[13.5px] font-semibold text-[#17113d]">{fmtDate(x.date)} · {x.hours}h</p>
                  <p className="text-[12.5px] text-[#8a8a98] truncate">{x.status === 'rejected' && x.decisionNote ? `Not approved: ${x.decisionNote}` : x.reason || 'No note'}{x.decidedBy && x.status !== 'pending' ? ` · ${x.decidedBy}` : ''}</p>
                </div>
                <Pill s={x.status} />
                {x.status === 'pending' && <button onClick={() => withdraw(x._id)} aria-label="Withdraw claim" className="w-8 h-8 rounded-lg text-[#8a8a98] hover:bg-[#fdeaea] hover:text-[#a02c2c] flex items-center justify-center"><Trash2 size={14} /></button>}
              </li>))}
          </ul>}
      </Panel>
      {claim && <ClaimModal pre={claim} onClose={() => setClaim(null)} onDone={() => { setClaim(null); load(); }} />}
    </>
  );
}

/* ── Approvals ── */
function DecideModal({ row, onClose, onDone }) {
  const [action, setAction] = useState('approve'); const [note, setNote] = useState(''); const [hours, setHours] = useState(String(row.hours)); const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { const r = await api.put(`/overtime/${row._id}/decide`, { action, note, hours: action === 'approve' ? Number(hours) : undefined }); toast.success(r.data.message); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Modal title={`${row.employee.firstName} · ${fmtDate(row.date)}`} sub={row.reason || 'No note given'} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button>
        <button onClick={go} disabled={busy || (action === 'reject' && note.trim().length < 3)} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : action === 'approve' ? <Check size={14} /> : <X size={14} />} {action === 'approve' ? 'Approve' : 'Reject'}</button></>}>
      <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1 mb-3">
        <button onClick={() => setAction('approve')} className={seg(action === 'approve')}>Approve</button>
        <button onClick={() => setAction('reject')} className={seg(action === 'reject')}>Reject</button>
      </div>
      {action === 'approve'
        ? <Field label="Approved hours" hint={`(claimed ${row.hours}h — you can only lower it)`}><input type="number" step="0.25" min="0.25" max={row.hours} value={hours} onChange={e => setHours(e.target.value)} className={inputCls} /></Field>
        : <Field label="Reason" hint="(they will see this)"><textarea rows={3} value={note} onChange={e => setNote(e.target.value)} className={areaCls} maxLength={500} autoFocus /></Field>}
    </Modal>
  );
}

function Approvals({ month, setMonth }) {
  const [status, setStatus] = useState('pending'); const [rows, setRows] = useState(null); const [pick, setPick] = useState(null);
  const load = useCallback(() => { setRows(null); api.get(`/overtime/team?status=${status}&month=${month}`).then(r => setRows(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setRows([]); }); }, [status, month]);
  useEffect(load, [load]);
  return (
    <>
      <Panel title="Team overtime" right={<div className="flex items-center gap-2"><MonthBar month={month} setMonth={setMonth} />
        <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1">{[['pending', 'To approve'], ['approved', 'Approved'], ['rejected', 'Rejected']].map(([v, l]) => <button key={v} onClick={() => setStatus(v)} className={seg(status === v)}>{l}</button>)}</div></div>}>
        {!rows ? <Spin /> : rows.length === 0 ? <Empty icon={Clock3} tone="green" title={status === 'pending' ? 'Nothing waiting for you' : 'Nothing here'} text={status === 'pending' ? 'New claims from your team will show up here.' : undefined} />
          : <ul className="divide-y divide-[#f0f0f5]">
            {rows.map(x => (
              <li key={x._id} className="flex items-center gap-3 px-5 py-3.5">
                <div className="mr-auto min-w-0">
                  <p className="text-[13.5px] font-semibold text-[#17113d]">{x.employee.firstName} {x.employee.lastName} · {fmtDate(x.date)} · {x.hours}h</p>
                  <p className="text-[12.5px] text-[#8a8a98] truncate">{x.reason || 'No note'}</p>
                </div>
                {x.status === 'pending' ? <button onClick={() => setPick(x)} className={`${btnPrimary} h-8`}>Review</button> : <Pill s={x.status} />}
              </li>))}
          </ul>}
      </Panel>
      {pick && <DecideModal row={pick} onClose={() => setPick(null)} onDone={() => { setPick(null); load(); }} />}
    </>
  );
}

/* ── Payroll (HR) ── */
function Payroll({ month, setMonth }) {
  const [d, setD] = useState(null); const [busy, setBusy] = useState('');
  const load = useCallback(() => { setD(null); api.get(`/overtime/payroll?month=${month}`).then(r => setD(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setD({ overtime: [], allowance: [], alreadySent: {}, pendingApproval: 0, settings: {} }); }); }, [month]);
  useEffect(load, [load]);
  const send = async (kind) => {
    setBusy(kind);
    try { const r = await api.post('/overtime/payroll/send', { month, kind }); toast.success(r.data.message, { duration: 6000 }); load(); }
    catch (e) { toast.error(errMsg(e, 'Could not send')); } finally { setBusy(''); }
  };
  const Block = ({ kind, title, hint, rows, cols }) => {
    const ready = rows.filter(r => !r.blocked && r.amount > 0);
    const total = ready.reduce((s, r) => s + r.amount, 0);
    return (
      <Panel title={title} subtitle={hint} right={ready.length > 0 && <button onClick={() => send(kind)} disabled={!!busy} className={`${btnPrimary} h-9`}>{busy === kind ? <Loader2 size={14} className="animate-spin" /> : <Wallet size={14} />} Add {inr(total)} to payroll</button>}>
        {rows.length === 0 ? <Empty icon={Wallet} tone="green" title="Nothing waiting" text={kind === 'overtime' ? 'Approved overtime for this month will list here.' : 'Set an amount on a shift (Settings → Shifts) and days worked on it will list here.'} />
          : <div className="overflow-x-auto"><table className="w-full text-[13px]">
            <thead><tr className="text-left text-[11.5px] uppercase tracking-wide text-[#9a9aa8]"><th className="px-5 py-2.5 font-semibold">Employee</th>{cols.map(c => <th key={c} className="px-3 py-2.5 font-semibold text-right">{c}</th>)}<th className="px-5 py-2.5 font-semibold text-right">Amount</th></tr></thead>
            <tbody className="divide-y divide-[#f0f0f5]">
              {rows.map(r => (
                <tr key={r.employeeId} className={r.blocked ? 'bg-[#fffaf0]' : ''}>
                  <td className="px-5 py-2.5"><p className="font-semibold text-[#17113d]">{r.name}</p><p className="text-[11.5px] text-[#8a8a98]">{r.blocked || r.code}</p></td>
                  {kind === 'overtime' ? <><td className="px-3 text-right">{r.hours}h</td><td className="px-3 text-right text-[#8a8a98]">{inr(r.rate)}/h</td></> : <td className="px-3 text-right">{r.days} days</td>}
                  <td className="px-5 text-right font-semibold text-[#17113d]">{inr(r.amount)}</td>
                </tr>))}
            </tbody></table></div>}
      </Panel>
    );
  };
  return (
    <>
      <div className="flex items-center justify-between flex-wrap gap-2"><MonthBar month={month} setMonth={setMonth} />
        {d?.pendingApproval > 0 && <span className="text-[12.5px] font-semibold px-3 py-1.5 rounded-full bg-[#fff3dc] text-[#9a6208]">{d.pendingApproval} claim{d.pendingApproval === 1 ? '' : 's'} still waiting for approval</span>}</div>
      {!d ? <Spin /> : <>
        <Block kind="overtime" title="Approved overtime" hint={`${d.settings.multiplier}× the hourly rate (${d.settings.rateBasis === 'gross' ? 'gross' : 'basic'} ÷ ${d.settings.divisorDays} days ÷ ${d.settings.hoursPerDay}h).`} rows={d.overtime} cols={['Hours', 'Rate']} />
        <Block kind="allowance" title="Shift allowance" hint="Paid per day worked on a shift that has an allowance." rows={d.allowance} cols={['Days']} />
        <p className="text-[12.5px] text-[#8a8a98] px-1">After adding, go to Payroll and regenerate the draft payslips so these amounts appear. Payslips already locked or paid are never changed.
          {(d.alreadySent.ot > 0 || d.alreadySent.sa > 0) && <> Already sent this month: {d.alreadySent.ot} overtime entr{d.alreadySent.ot === 1 ? 'y' : 'ies'}, {d.alreadySent.sa} allowance payout{d.alreadySent.sa === 1 ? '' : 's'}.</>}</p>
      </>}
    </>
  );
}

/* ── Settings (HR) ── */
function Settings() {
  const [f, setF] = useState(null); const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/overtime/settings').then(r => setF({ ...r.data.data, maxHoursPerDay: r.data.data.maxHoursPerDay ?? '' })).catch(() => toast.error('Could not load')); }, []);
  if (!f) return <Spin />;
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const save = async () => {
    setBusy(true);
    try { const r = await api.put('/overtime/settings', f); toast.success(r.data.message); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Panel title="Overtime rules" subtitle="Nothing is paid until you add approved hours to payroll.">
      <div className="p-5 space-y-5 max-w-[640px]">
        <label className="flex items-center gap-3 cursor-pointer">
          <input type="checkbox" checked={f.enabled} onChange={e => set('enabled', e.target.checked)} className="w-4 h-4 accent-[#2a2260]" />
          <span className="text-[14px] font-semibold text-[#17113d]">Track overtime</span>
          <span className="text-[12.5px] text-[#8a8a98]">Employees can claim hours beyond their shift.</span>
        </label>
        <div className={`grid sm:grid-cols-2 gap-4 ${f.enabled ? '' : 'opacity-50 pointer-events-none'}`}>
          <Field label="Pay rate multiplier" hint="(1.5 = time and a half)"><input type="number" step="0.25" min="1" max="5" value={f.multiplier} onChange={e => set('multiplier', e.target.value)} className={inputCls} /></Field>
          <Field label="Smallest claim" hint="(minutes)"><input type="number" min="0" max="480" value={f.minMinutes} onChange={e => set('minMinutes', e.target.value)} className={inputCls} /></Field>
          <Field label="Most hours per day" hint="(empty = no limit)"><input type="number" step="0.5" min="0.25" max="16" value={f.maxHoursPerDay} onChange={e => set('maxHoursPerDay', e.target.value)} className={inputCls} /></Field>
          <Field label="Hourly rate is based on"><select value={f.rateBasis} onChange={e => set('rateBasis', e.target.value)} className={inputCls}><option value="basic">Basic salary</option><option value="gross">Gross salary</option></select></Field>
          <Field label="Days in a pay month" hint="(rate = salary ÷ this ÷ hours)"><input type="number" min="20" max="31" value={f.divisorDays} onChange={e => set('divisorDays', e.target.value)} className={inputCls} /></Field>
          <Field label="Hours in a working day"><input type="number" step="0.5" min="1" max="16" value={f.hoursPerDay} onChange={e => set('hoursPerDay', e.target.value)} className={inputCls} /></Field>
        </div>
        <p className="text-[12px] text-[#8a8a98]">Check the multiplier and rate basis against your policy and local labour rules before you start paying.</p>
        <button onClick={save} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button>
      </div>
    </Panel>
  );
}

export default function Overtime() {
  const { user } = useAuth();
  const isHr = HR.includes(user?.role); const canApprove = APPROVERS.includes(user?.role);
  const tabs = [['mine', 'My overtime'], ...(canApprove ? [['team', 'Approvals']] : []), ...(isHr ? [['payroll', 'Payroll'], ['settings', 'Settings']] : [])];
  const [tab, setTab] = useState('mine'); const [month, setMonth] = useState(curMonth());
  return (
    <Page>
      <PageHeader eyebrow="Attendance" title="Overtime" subtitle="Claim the extra hours you worked, and see them reach your salary."
        actions={tabs.length > 1 && <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1">{tabs.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={seg(tab === k)}>{k === 'settings' && <Settings2 size={13} />}{l}</button>)}</div>} />
      {tab === 'mine' && <Mine month={month} setMonth={setMonth} />}
      {tab === 'team' && <Approvals month={month} setMonth={setMonth} />}
      {tab === 'payroll' && <Payroll month={month} setMonth={setMonth} />}
      {tab === 'settings' && <Settings />}
    </Page>
  );
}
