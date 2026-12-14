import React, { useCallback, useEffect, useState } from 'react';
import { Repeat, Loader2, Check, X, Send, ArrowLeftRight } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, Avatar, btnPrimary, btnGhost, seg } from '../../components/page/Kit';
import Modal, { Field, inputCls, areaCls, errMsg, fmtDate } from '../../components/page/Modal';

/* Shift swap — trade a shift with a colleague for one day. They agree first,
 * then your manager confirms, and only then does the roster change. */

const APPROVERS = ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'];
const t12 = (s) => { if (!s) return ''; const [h, m] = s.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
const fullName = (p) => `${p.firstName} ${p.lastName || ''}`.trim();
const PILL = { pending_partner: ['Waiting for colleague', 'bg-[#fff3dc] text-[#9a6208]'], pending_manager: ['Waiting for manager', 'bg-[#eae6ff] text-[#4a3a9a]'], approved: ['Approved', 'bg-[#e8f5ec] text-[#1f5a35]'], rejected: ['Not approved', 'bg-[#fdeaea] text-[#a02c2c]'], declined: ['Declined', 'bg-[#fdeaea] text-[#a02c2c]'], cancelled: ['Withdrawn', 'bg-[#f1f1f6] text-[#8a8a98]'] };
const Pill = ({ s }) => <span className={`text-[11.5px] font-semibold px-2 py-0.5 rounded-full ${PILL[s]?.[1] || ''}`}>{PILL[s]?.[0] || s}</span>;
const Spin = () => <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>;
const ShiftTag = ({ s }) => <span className="text-[12.5px] text-[#4a4a5a]"><b>{s.name}</b> <span className="text-[#8a8a98]">{t12(s.startTime)}–{t12(s.endTime)}</span></span>;

function AskModal({ onClose, onDone }) {
  const [date, setDate] = useState(''); const [data, setData] = useState(null); const [pick, setPick] = useState(null);
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false);
  const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString('en-CA');
  useEffect(() => {
    if (!date) return;
    setData(null); setPick(null);
    api.get(`/shift-swap/colleagues?date=${date}`).then(r => setData(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load colleagues')); setData({ colleagues: [] }); });
  }, [date]);
  const options = (data?.colleagues || []).filter(c => c.shiftId && c.shiftId !== data.myShiftId);
  const go = async () => {
    setBusy(true);
    try { const r = await api.post('/shift-swap', { partnerId: pick, date, reason }); toast.success(r.data.message); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not send')); } finally { setBusy(false); }
  };
  return (
    <Modal title="Ask for a shift swap" sub="You take their shift that day and they take yours." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button>
        <button onClick={go} disabled={busy || !pick || !date} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send request</button></>}>
      <div className="space-y-3">
        <Field label="Which day?"><input type="date" min={tomorrow} value={date} onChange={e => setDate(e.target.value)} className={inputCls} /></Field>
        {date && (!data ? <Spin /> : options.length === 0
          ? <p className="text-[13px] text-[#8a8a98] bg-[#f6f7fa] rounded-xl p-3">Nobody in your department is on a different shift that day, so there is nothing to swap.</p>
          : <Field label="Swap with">
            <ul className="max-h-[220px] overflow-y-auto -mx-1">
              {options.map(c => (
                <li key={c._id}><button type="button" onClick={() => setPick(c._id)} className={`w-full flex items-center gap-3 px-2 py-1.5 rounded-xl text-left ${pick === c._id ? 'bg-[#ecebf6]' : 'hover:bg-[#f4f4f8]'}`}>
                  <Avatar first={c.firstName} last={c.lastName} size={30} />
                  <span className="min-w-0 mr-auto"><b className="block text-[13.5px] font-semibold text-[#17113d] truncate">{fullName(c)}</b>
                    <small className="block text-[12px] text-[#8a8a98]">{c.shiftName} · {t12(c.startTime)}–{t12(c.endTime)}</small></span>
                  {pick === c._id && <Check size={15} className="text-[#5b3fd0]" />}
                </button></li>))}
            </ul></Field>)}
        <Field label="Reason" hint="(optional)"><textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} className={areaCls} maxLength={500} /></Field>
      </div>
    </Modal>
  );
}

function Mine({ meId }) {
  const [rows, setRows] = useState(null); const [ask, setAsk] = useState(false);
  const load = useCallback(() => { setRows(null); api.get('/shift-swap/my').then(r => setRows(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setRows([]); }); }, []);
  useEffect(load, [load]);
  const act = async (fn, ok) => { try { const r = await fn(); toast.success(ok || r.data.message); load(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } };
  return (
    <>
      <Panel title="My swaps" right={<button onClick={() => setAsk(true)} className={`${btnPrimary} h-9`}><ArrowLeftRight size={14} /> Ask for a swap</button>}>
        {!rows ? <Spin /> : rows.length === 0 ? <Empty icon={Repeat} title="No swaps yet" text="Need a different shift for a day? Ask a colleague to trade with you." />
          : <ul className="divide-y divide-[#f0f0f5]">
            {rows.map(x => {
              const mineIsRequester = x.requesterId === meId; const other = mineIsRequester ? x.partner : x.requester;
              return (
                <li key={x._id} className="flex items-center gap-3 px-5 py-3.5 flex-wrap">
                  <div className="mr-auto min-w-0">
                    <p className="text-[13.5px] font-semibold text-[#17113d]">{fmtDate(x.date)} · {mineIsRequester ? 'You ↔ ' : ''}{fullName(other)}{!mineIsRequester ? ' asked you' : ''}</p>
                    <p className="text-[12.5px] text-[#8a8a98] flex gap-1.5 flex-wrap items-center">
                      <ShiftTag s={mineIsRequester ? x.requesterShift : x.partnerShift} /> → <ShiftTag s={mineIsRequester ? x.partnerShift : x.requesterShift} />
                    </p>
                    {x.status === 'rejected' && x.decisionNote && <p className="text-[12.5px] text-[#a02c2c] mt-0.5">{x.decisionNote}</p>}
                  </div>
                  <Pill s={x.status} />
                  {!mineIsRequester && x.status === 'pending_partner' && <>
                    <button onClick={() => act(() => api.put(`/shift-swap/${x._id}/respond`, { accept: true }))} className={`${btnPrimary} h-8`}><Check size={13} /> Agree</button>
                    <button onClick={() => act(() => api.put(`/shift-swap/${x._id}/respond`, { accept: false }))} className={`${btnGhost} h-8`}>Decline</button></>}
                  {mineIsRequester && ['pending_partner', 'pending_manager'].includes(x.status) &&
                    <button onClick={() => act(() => api.delete(`/shift-swap/${x._id}`))} className={`${btnGhost} h-8`}>Withdraw</button>}
                </li>);
            })}
          </ul>}
      </Panel>
      {ask && <AskModal onClose={() => setAsk(false)} onDone={() => { setAsk(false); load(); }} />}
    </>
  );
}

function Approvals() {
  const [rows, setRows] = useState(null); const [pick, setPick] = useState(null);
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setRows(null); api.get('/shift-swap/team').then(r => setRows(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setRows([]); }); }, []);
  useEffect(load, [load]);
  const decide = async (action) => {
    setBusy(true);
    try { const r = await api.put(`/shift-swap/${pick._id}/decide`, { action, note }); toast.success(r.data.message); setPick(null); setNote(''); load(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <>
      <Panel title="Swaps to approve" subtitle="Both colleagues have already agreed.">
        {!rows ? <Spin /> : rows.length === 0 ? <Empty icon={Repeat} tone="green" title="Nothing waiting" text="Agreed swaps from your team will show up here." />
          : <ul className="divide-y divide-[#f0f0f5]">
            {rows.map(x => (
              <li key={x._id} className="flex items-center gap-3 px-5 py-3.5">
                <div className="mr-auto min-w-0">
                  <p className="text-[13.5px] font-semibold text-[#17113d]">{fullName(x.requester)} ↔ {fullName(x.partner)} · {fmtDate(x.date)}</p>
                  <p className="text-[12.5px] text-[#8a8a98] flex gap-1.5 flex-wrap items-center"><ShiftTag s={x.requesterShift} /> ⇄ <ShiftTag s={x.partnerShift} />{x.reason ? ` · ${x.reason}` : ''}</p>
                </div>
                <button onClick={() => { setPick(x); setNote(''); }} className={`${btnPrimary} h-8`}>Review</button>
              </li>))}
          </ul>}
      </Panel>
      {pick && (
        <Modal title="Shift swap" sub={`${fullName(pick.requester)} ↔ ${fullName(pick.partner)} · ${fmtDate(pick.date)}`} onClose={() => setPick(null)}
          footer={<><button onClick={() => decide('reject')} disabled={busy || note.trim().length < 3} className={btnGhost}><X size={14} /> Reject</button>
            <button onClick={() => decide('approve')} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Approve</button></>}>
          <p className="text-[13px] text-[#4a4a5a] mb-3">Approving swaps their roster for that day right away.</p>
          <Field label="Note" hint="(needed to reject)"><textarea rows={2} value={note} onChange={e => setNote(e.target.value)} className={areaCls} maxLength={500} /></Field>
        </Modal>)}
    </>
  );
}

export default function ShiftSwap() {
  const { user } = useAuth();
  const meId = user?._id || user?.id;
  const canApprove = APPROVERS.includes(user?.role);
  const [tab, setTab] = useState('mine');
  return (
    <Page>
      <PageHeader eyebrow="Attendance" title="Shift swap" subtitle="Trade a shift with a colleague for a day. They agree, your manager confirms."
        actions={canApprove && <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1">{[['mine', 'My swaps'], ['team', 'To approve']].map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={seg(tab === k)}>{l}</button>)}</div>} />
      {tab === 'mine' ? <Mine meId={meId} /> : <Approvals />}
    </Page>
  );
}
