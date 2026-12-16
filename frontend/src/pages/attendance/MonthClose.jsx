import React, { useCallback, useEffect, useState } from 'react';
import { Lock, Unlock, ChevronLeft, ChevronRight, Loader2, ShieldCheck, AlertTriangle, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, btnPrimary, btnGhost } from '../../components/page/Kit';
import Modal, { Field, areaCls, errMsg, fmtDate } from '../../components/page/Modal';

/* Month close — HR locks a finished month so its attendance can't change any
 * more (payroll then reads frozen numbers). Reopening needs a reason. */

const ITEM_LABELS = [['regularizations', 'Regularization requests waiting'], ['onDuty', 'On-duty requests waiting'], ['leaves', 'Leave requests waiting'], ['openPunches', 'Days with a check-in but no check-out']];

function CloseModal({ m, onClose, onDone }) {
  const [items, setItems] = useState(null); const [busy, setBusy] = useState(false);
  useEffect(() => { api.get(`/attendance-lock/${m.month}/check`).then(r => setItems(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not check')); onClose(); }); }, [m.month]); // eslint-disable-line
  const go = async () => {
    setBusy(true);
    try { const r = await api.post(`/attendance-lock/${m.month}/lock`, { force: items.total > 0 }); toast.success(r.data.message); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not close')); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Close ${m.label}`} sub="Nobody will be able to change attendance for this month until you reopen it." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button>
        <button onClick={go} disabled={busy || !items} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Lock size={14} />} {items?.total ? 'Close anyway' : 'Close month'}</button></>}>
      {!items ? <div className="py-8 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div> : (
        <>
          <div className={`rounded-xl p-3 flex gap-2 text-[13px] ${items.total ? 'bg-[#fff6e5] text-[#8a5a0a]' : 'bg-[#e8f5ec] text-[#1f5a35]'}`}>
            {items.total ? <AlertTriangle size={16} className="shrink-0 mt-0.5" /> : <Check size={16} className="shrink-0 mt-0.5" />}
            <span>{items.total ? 'These are still open. Clear them first, or close anyway and they will stay as they are.' : 'Everything for this month is cleared.'}</span>
          </div>
          <ul className="divide-y divide-[#f0f0f5]">
            {ITEM_LABELS.map(([k, l]) => <li key={k} className="flex items-center py-2 text-[13.5px] text-[#2d2a45]"><span className="mr-auto">{l}</span><b className={items[k] ? 'text-[#b4690e]' : 'text-[#2f8f4e]'}>{items[k]}</b></li>)}
          </ul>
        </>)}
    </Modal>
  );
}

function ReopenModal({ m, onClose, onDone }) {
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { const r = await api.post(`/attendance-lock/${m.month}/reopen`, { reason }); toast.success(r.data.message); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not reopen')); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Reopen ${m.label}`} sub="Corrections will be possible again. This is recorded in the audit log." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy || reason.trim().length < 5} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Unlock size={14} />} Reopen</button></>}>
      <Field label="Why are you reopening it?"><textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} className={areaCls} maxLength={500} autoFocus placeholder="e.g. Missed check-out corrections for the Chennai team" /></Field>
    </Modal>
  );
}

export default function MonthClose() {
  const [year, setYear] = useState(new Date().getFullYear()); const [data, setData] = useState(null); const [modal, setModal] = useState(null);
  const load = useCallback(() => api.get('/attendance-lock', { params: { year } }).then(r => setData(r.data.data)).catch(e => toast.error(errMsg(e, 'Could not load'))), [year]);
  useEffect(() => { setData(null); load(); }, [load]);
  const done = () => { setModal(null); load(); };
  return (
    <Page>
      <PageHeader eyebrow="Attendance" title="Month close" subtitle="Lock a finished month so no one can change its attendance. Payroll then works from fixed numbers." />
      <Panel title={String(year)} right={<div className="flex gap-1">
        <button onClick={() => setYear(y => y - 1)} aria-label="Previous year" className="w-8 h-8 rounded-lg border border-[#e2e2ea] flex items-center justify-center hover:bg-[#f4f4f8]"><ChevronLeft size={15} /></button>
        <button onClick={() => setYear(y => y + 1)} aria-label="Next year" className="w-8 h-8 rounded-lg border border-[#e2e2ea] flex items-center justify-center hover:bg-[#f4f4f8]"><ChevronRight size={15} /></button></div>}>
        {!data ? <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div> : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.months.map((m, i) => (
              <div key={m.month} className="rounded-2xl border border-[#ececf2] bg-white p-4 flex flex-col gap-2" style={{ animation: `obUp .4s ${i * 25}ms both` }}>
                <div className="flex items-center gap-2">
                  <span className="text-[15px] font-semibold text-[#17113d] mr-auto">{m.label.split(' ')[0]}</span>
                  {m.isLocked ? <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-[#eae6ff] text-[#4a3a9a]"><Lock size={11} /> Closed</span>
                    : m.canLock ? <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-[#e8f5ec] text-[#1f5a35]">Open</span>
                    : <span className="text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-[#f1f1f6] text-[#8a8a98]">Not ended</span>}
                </div>
                <p className="text-[12.5px] text-[#8a8a98] min-h-[34px]">
                  {m.isLocked ? <>Closed {fmtDate(m.lockedAt)}{m.lockedBy ? ` by ${m.lockedBy}` : ''}</>
                    : m.reopenedAt ? <>Reopened {fmtDate(m.reopenedAt)}: “{m.reopenReason}”</>
                    : m.canLock ? 'Ready to close once requests are cleared.' : 'Can be closed after the month ends.'}
                </p>
                {m.isLocked ? <button onClick={() => setModal({ t: 'reopen', m })} className={`${btnGhost} h-9 self-start`}><Unlock size={13} /> Reopen</button>
                  : m.canLock ? <button onClick={() => setModal({ t: 'close', m })} className={`${btnPrimary} h-9 self-start`}><ShieldCheck size={13} /> Close month</button> : null}
              </div>))}
          </div>)}
      </Panel>
      {modal?.t === 'close' && <CloseModal m={modal.m} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'reopen' && <ReopenModal m={modal.m} onClose={() => setModal(null)} onDone={done} />}
    </Page>
  );
}
