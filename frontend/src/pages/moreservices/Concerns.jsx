import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ShieldAlert, MessageCircle, Eye, PencilLine, Trash2, Lock, Send, Loader2, X, Check, Clock, AlertTriangle, Plus, Inbox, UserRound, EyeOff,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, Avatar, btnPrimary, btnGhost, seg } from '../../components/page/Kit';

/* ─────────────────────────────────────────────────────────────────────────
 *  Concerns & my data — a private line to HR.
 *  Raise a workplace concern or a harassment complaint, or ask what personal
 *  data the company holds about you, to correct it, or to delete it.
 *  Only you and HR can ever see a case. Your manager cannot.
 * ──────────────────────────────────────────────────────────────────────── */

const KINDS = {
  grievance:       ['Workplace concern', MessageCircle, '#fdf4e3', '#a06a0a', 'Something at work isn’t right — a policy, a decision, a working condition.'],
  harassment:      ['Harassment complaint', ShieldAlert, '#fdeeee', '#b84a4a', 'Unwelcome behaviour toward you or someone else. Handled in strict confidence.'],
  data_access:     ['See my data', Eye, '#e6f6fc', '#1b7fa6', 'Ask for a copy of the personal data the company holds about you.'],
  data_correction: ['Correct my data', PencilLine, '#e8f5ec', '#2f8f4e', 'Something about you is wrong or out of date and you can’t fix it yourself.'],
  data_erasure:    ['Delete my data', Trash2, '#f4eefb', '#6b4ba8', 'Ask for personal data to be erased, where the law allows it.'],
};
const STATUS = {
  open: ['Received', 'bg-[#fdf4e3] text-[#a06a0a]'], in_review: ['Being looked at', 'bg-[#e6f6fc] text-[#1b7fa6]'],
  resolved: ['Resolved', 'bg-[#e8f5ec] text-[#2f8f4e]'], closed: ['Closed', 'bg-[#eeeef4] text-[#6b6b7b]'],
};
const nm = (p) => `${p?.firstName || ''} ${p?.lastName || ''}`.trim();
const errMsg = (e, f) => e?.response?.data?.message || f;
const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const fmtTime = (d) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const inputCls = 'w-full h-10 px-3 rounded-xl border border-[#e2e2ea] text-[13.5px] bg-white outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10';
const areaCls = 'w-full p-3 rounded-xl border border-[#e2e2ea] text-[13.5px] bg-white outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10 resize-none';
const dueDays = (c) => (c.dueDate && ['open', 'in_review'].includes(c.status) ? Math.ceil((new Date(`${c.dueDate}T00:00:00`) - new Date().setHours(0, 0, 0, 0)) / 86400000) : null);

const Pill = ({ s }) => <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-[11px] font-semibold ${STATUS[s][1]}`}>{STATUS[s][0]}</span>;

function Modal({ title, sub, onClose, children, footer, wide }) {
  useEffect(() => { const h = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[9000] bg-[#17113d]/40 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? 'max-w-[700px]' : 'max-w-[520px]'} max-h-[90vh] flex flex-col bg-white rounded-3xl shadow-2xl overflow-hidden`} onClick={e => e.stopPropagation()}>
        <div className="px-6 pt-5 pb-3 flex items-start gap-3">
          <div className="mr-auto min-w-0"><h2 className="text-[18px] font-semibold text-[#17113d]">{title}</h2>{sub && <div className="text-[12.5px] text-[#8a8a98] mt-0.5">{sub}</div>}</div>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b] shrink-0"><X size={16} /></button>
        </div>
        <div className="px-6 pb-4 space-y-3 overflow-y-auto">{children}</div>
        {footer && <div className="px-6 py-4 flex justify-end gap-2 border-t border-[#efeff4]">{footer}</div>}
      </div>
    </div>, document.body);
}

function NewCase({ kind: initial, onClose, onDone }) {
  const [kind, setKind] = useState(initial); const [subject, setSubject] = useState(''); const [body, setBody] = useState(''); const [busy, setBusy] = useState(false);
  const [label, I, bg, fg, help] = KINDS[kind];
  const submit = async () => {
    setBusy(true);
    try { const r = await api.post('/cases', { kind, subject, body }); toast.success(r.data.message); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not send')); } finally { setBusy(false); }
  };
  return (
    <Modal title={label} onClose={onClose} sub={<span className="flex items-center gap-1.5"><Lock size={12} /> Only you and HR can see this. Your manager cannot.</span>}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={submit} disabled={busy || !subject.trim() || body.trim().length < 10} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send to HR</button></>}>
      <div className="flex items-start gap-3 p-3 rounded-2xl" style={{ background: bg }}><I size={18} style={{ color: fg }} className="mt-0.5 shrink-0" /><p className="text-[12.5px]" style={{ color: fg }}>{help}</p></div>
      {(kind === 'grievance' || kind === 'harassment') && (
        <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]">{['grievance', 'harassment'].map(k => <button key={k} type="button" className={seg(kind === k)} onClick={() => setKind(k)}>{KINDS[k][0]}</button>)}</div>
      )}
      <input value={subject} onChange={e => setSubject(e.target.value)} maxLength={160} placeholder="A short title" aria-label="Title" className={inputCls} autoFocus />
      <textarea value={body} onChange={e => setBody(e.target.value)} rows={6} maxLength={4000} aria-label="Details" className={areaCls}
        placeholder={kind === 'harassment' ? 'What happened, when, where, and who was involved? Share as much as you are comfortable with.' : kind.startsWith('data_') ? 'Tell us exactly what you need — for example which details, or which record.' : 'What is the concern, and what would a good outcome look like?'} />
    </Modal>
  );
}

function CaseView({ id, onClose, onChanged }) {
  const [c, setC] = useState(null); const [text, setText] = useState(''); const [internal, setInternal] = useState(false); const [busy, setBusy] = useState(false);
  const [resolution, setResolution] = useState('');
  const load = useCallback(() => api.get(`/cases/${id}`).then(r => { setC(r.data.data); setResolution(r.data.data.resolution || ''); }).catch(() => { toast.error('Could not open this case'); onClose(); }), [id]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  if (!c) return null;
  const [label, I, bg, fg] = KINDS[c.kind]; const left = dueDays(c); const closed = c.status === 'closed';
  const send = async () => {
    setBusy(true);
    try { await api.post(`/cases/${id}/notes`, { body: text, internal }); setText(''); await load(); onChanged(); }
    catch (e) { toast.error(errMsg(e, 'Could not send')); } finally { setBusy(false); }
  };
  const setStatus = async (status) => {
    setBusy(true);
    try { await api.patch(`/cases/${id}`, { status, resolution: resolution || undefined }); toast.success('Case updated'); await load(); onChanged(); }
    catch (e) { toast.error(errMsg(e, 'Could not update')); } finally { setBusy(false); }
  };
  return (
    <Modal wide onClose={onClose} title={c.subject}
      sub={<span className="flex flex-wrap items-center gap-2"><span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: fg }}><I size={13} />{label}</span><span>· Case #{c.caseNo}</span><span>· {fmt(c.createdAt)}</span><Pill s={c.status} />
        {left !== null && <span className={`font-semibold ${left < 0 ? 'text-[#c43b3b]' : 'text-[#6b6b7b]'}`}>{left < 0 ? `${-left} days overdue` : left === 0 ? 'Due today' : `Reply due in ${left} days`}</span>}</span>}
      footer={null}>
      {c.canManage && <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#f6f7fa]"><Avatar first={c.employee.firstName} last={c.employee.lastName} photo={c.employee.photoUrl} size={34} /><div className="min-w-0"><p className="text-[13.5px] font-semibold text-[#17113d]">{nm(c.employee)}</p><p className="text-[12px] text-[#8a8a98]">{c.employee.employeeId} · {c.employee.designation || c.employee.department || '—'}</p></div></div>}
      <div className="p-4 rounded-2xl border border-[#ececf2]"><p className="text-[11px] font-bold uppercase tracking-wider text-[#9a9aa8] mb-1.5">{c.canManage ? 'What they wrote' : 'What you wrote'}</p><p className="text-[13.5px] text-[#2d2a45] whitespace-pre-wrap leading-relaxed">{c.body}</p></div>

      {c.notes.map(n => (
        <div key={n._id} className={`flex gap-2.5 ${n.fromEmployee ? 'flex-row-reverse' : ''}`}>
          <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 ${n.internal ? 'bg-[#fdf4e3] border border-dashed border-[#e8cf9a]' : n.fromEmployee ? 'bg-[#ecebf6]' : 'bg-[#f6f7fa]'}`}>
            <p className="text-[11.5px] font-semibold text-[#6b6b7b] flex items-center gap-1.5">{n.internal && <EyeOff size={11} />}{n.fromEmployee ? (c.canManage ? nm(c.employee) : 'You') : (n.author ? `${nm(n.author)} · HR` : 'HR')}{n.internal && ' · internal note, hidden from them'} <span className="font-normal text-[#9a9aa8]">· {fmtTime(n.createdAt)}</span></p>
            <p className="text-[13.5px] text-[#2d2a45] whitespace-pre-wrap mt-0.5">{n.body}</p>
          </div>
        </div>
      ))}
      {c.resolution && <div className="p-4 rounded-2xl bg-[#e8f5ec] border border-[#cfe8d6]"><p className="text-[11px] font-bold uppercase tracking-wider text-[#2f8f4e] mb-1">Outcome</p><p className="text-[13.5px] text-[#1f5a35] whitespace-pre-wrap">{c.resolution}</p></div>}

      {!closed && (
        <div className="pt-1 space-y-2">
          <textarea value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={3000} aria-label="Write a message" className={areaCls} placeholder={c.canManage ? (internal ? 'Private note for HR only…' : 'Reply to the employee…') : 'Add a message for HR…'} />
          <div className="flex items-center gap-3">
            {c.canManage && <label className="flex items-center gap-2 text-[12.5px] text-[#6b6b7b]"><input type="checkbox" checked={internal} onChange={e => setInternal(e.target.checked)} className="w-4 h-4 accent-[#a06a0a]" /> Internal note (employee can’t see)</label>}
            <button onClick={send} disabled={busy || !text.trim()} className={`${btnPrimary} ml-auto`}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} {internal ? 'Save note' : 'Send'}</button>
          </div>
        </div>
      )}

      {c.canManage && !closed && (
        <div className="p-4 rounded-2xl border border-[#ececf2] space-y-2.5">
          <p className="text-[13px] font-semibold text-[#17113d]">Decision</p>
          <textarea value={resolution} onChange={e => setResolution(e.target.value)} rows={2} maxLength={3000} aria-label="Outcome" className={areaCls} placeholder="What was decided or done? The employee will see this." />
          <div className="flex flex-wrap gap-2">
            {c.status === 'open' && <button onClick={() => setStatus('in_review')} disabled={busy} className={btnGhost}>Start review</button>}
            <button onClick={() => setStatus('resolved')} disabled={busy || !resolution.trim()} className={btnPrimary}><Check size={14} /> Mark resolved</button>
            {c.status === 'resolved' && <button onClick={() => setStatus('closed')} disabled={busy} className={btnGhost}>Close case</button>}
          </div>
        </div>
      )}
    </Modal>
  );
}

function CaseRow({ c, hr, onOpen, i }) {
  const [label, I, bg, fg] = KINDS[c.kind]; const left = dueDays(c);
  return (
    <li style={{ animation: `obUp .4s ${Math.min(i, 8) * 40}ms cubic-bezier(.2,.8,.2,1) both` }}>
      <button onClick={() => onOpen(c._id)} className="w-full text-left flex flex-wrap items-center gap-3 px-5 py-3.5 hover:bg-[#fafafd] transition-colors">
        <span className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: bg, color: fg }}><I size={18} /></span>
        <div className="min-w-0 mr-auto basis-[220px]"><p className="text-[13.5px] font-semibold text-[#17113d] truncate">{c.subject}</p>
          <p className="text-[12px] text-[#8a8a98] truncate">#{c.caseNo} · {label}{hr ? ` · ${nm(c.employee)}` : ''} · {fmt(c.createdAt)}</p></div>
        {left !== null && <span className={`text-[12px] font-semibold flex items-center gap-1 ${left < 0 ? 'text-[#c43b3b]' : 'text-[#8a8a98]'}`}>{left < 0 ? <AlertTriangle size={12} /> : <Clock size={12} />}{left < 0 ? `${-left}d overdue` : `${left}d left`}</span>}
        <Pill s={c.status} />
      </button>
    </li>
  );
}

export default function Concerns() {
  const { user } = useAuth(); const hr = isFullAccess(user);
  const [tab, setTab] = useState(hr ? 'inbox' : 'mine');
  const [mine, setMine] = useState(null); const [inbox, setInbox] = useState(null); const [status, setStatus] = useState('active');
  const [modal, setModal] = useState(null);
  const loadMine = useCallback(() => api.get('/cases/mine').then(r => setMine(r.data.data || [])).catch(() => { setMine([]); toast.error('Could not load your cases'); }), []);
  const loadInbox = useCallback(() => hr && api.get('/cases').then(r => setInbox(r.data.data || [])).catch(() => { setInbox([]); toast.error('Could not load the inbox'); }), [hr]);
  useEffect(() => { loadMine(); loadInbox(); }, [loadMine, loadInbox]);
  const refresh = () => { loadMine(); loadInbox(); };

  const openCount = (inbox || []).filter(c => ['open', 'in_review'].includes(c.status)).length;
  const inboxList = (inbox || []).filter(c => status === 'all' || (status === 'active' ? ['open', 'in_review'].includes(c.status) : c.status === status));

  return (
    <Page>
      <PageHeader eyebrow="Services" title="Concerns & my data" subtitle="A private line to HR — for something that isn’t right, or about your personal information."
        actions={hr && <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]"><button className={seg(tab === 'inbox')} onClick={() => setTab('inbox')}><Inbox size={13} />Inbox{openCount > 0 && <span className="ml-1 text-[11px] bg-[#c43b3b] text-white rounded-full px-1.5">{openCount}</span>}</button><button className={seg(tab === 'mine')} onClick={() => setTab('mine')}><UserRound size={13} />Mine</button></div>} />

      {tab === 'inbox' && hr ? (
        <Panel title="Cases" subtitle="Harassment complaints and data requests need a reply — data requests are due within 30 days."
          right={<div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]">{[['active', 'Active'], ['resolved', 'Resolved'], ['closed', 'Closed'], ['all', 'All']].map(([k, l]) => <button key={k} className={seg(status === k)} onClick={() => setStatus(k)}>{l}</button>)}</div>}>
          {inbox === null ? <div className="p-12 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div>
            : inboxList.length === 0 ? <Empty icon={Inbox} tone="green" title="Nothing waiting" text="No cases match this filter." />
            : <ul className="divide-y divide-[#f0f0f5]">{inboxList.map((c, i) => <CaseRow key={c._id} c={c} hr i={i} onOpen={(id) => setModal({ t: 'view', id })} />)}</ul>}
        </Panel>
      ) : (
        <>
          <div className="grid sm:grid-cols-2 xl:grid-cols-5 gap-3">
            {Object.entries(KINDS).map(([k, [label, I, bg, fg, help]], i) => (
              <button key={k} onClick={() => setModal({ t: 'new', kind: k })} className="text-left p-4 rounded-2xl bg-white border border-[#ececf2] hover:border-[#cfcfe0] hover:-translate-y-0.5 hover:shadow-[0_14px_28px_-20px_rgba(23,17,61,.4)] transition-all group"
                style={{ animation: `obUp .45s ${i * 50}ms cubic-bezier(.2,.8,.2,1) both` }}>
                <span className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: bg, color: fg }}><I size={18} /></span>
                <p className="text-[13.5px] font-semibold text-[#17113d] mt-3">{label}</p>
                <p className="text-[12px] text-[#8a8a98] mt-1 leading-snug">{help}</p>
                <span className="mt-3 text-[12.5px] font-semibold inline-flex items-center gap-1" style={{ color: fg }}><Plus size={13} /> Start</span>
              </button>
            ))}
          </div>
          <p className="flex items-center gap-2 text-[12.5px] text-[#6b6b7b]"><Lock size={13} /> Only you and HR can see what you send here. Your manager cannot.</p>
          <Panel title="My cases" subtitle="Everything you have raised, and where it stands.">
            {mine === null ? <div className="p-12 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div>
              : mine.length === 0 ? <Empty icon={ShieldAlert} title="You haven’t raised anything" text="If something is wrong, or you want to know what data we hold about you, start above." />
              : <ul className="divide-y divide-[#f0f0f5]">{mine.map((c, i) => <CaseRow key={c._id} c={c} i={i} onOpen={(id) => setModal({ t: 'view', id })} />)}</ul>}
          </Panel>
        </>
      )}

      {modal?.t === 'new' && <NewCase kind={modal.kind} onClose={() => setModal(null)} onDone={() => { setModal(null); refresh(); }} />}
      {modal?.t === 'view' && <CaseView id={modal.id} onClose={() => setModal(null)} onChanged={refresh} />}
    </Page>
  );
}
