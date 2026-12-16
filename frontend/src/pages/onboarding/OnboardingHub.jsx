import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import {
  UserPlus, Search, X, Check, CheckCircle2, Circle, Clock, AlertTriangle, FileText, Download, Plus, Star,
  ClipboardList, ShieldCheck, Mail, Laptop, Building2, UserCog, User, ChevronRight, BadgeCheck, Loader2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';
import './onboarding.css';
import { Page, PageHeader, Panel, Empty, Avatar, btnPrimary, btnGhost, seg } from '../../components/page/Kit';
import { askConfirm } from '../../utils/confirm';

/* ─────────────────────────────────────────────────────────────────────────
 *  Onboarding — the joiner's first weeks, in one place.
 *  Checklist (HR / IT / admin / manager / the joiner), document status,
 *  offer & appointment letters, and the probation review → confirmation.
 *  HR sees everyone; a manager sees their reportees; a joiner sees their own.
 * ──────────────────────────────────────────────────────────────────────── */

const CATS = {
  hr:       { label: 'HR',        icon: UserCog,   tint: ['#ecebf6', '#2a2260'] },
  it:       { label: 'IT',        icon: Laptop,    tint: ['#e6f6fc', '#1b7fa6'] },
  admin:    { label: 'Admin',     icon: Building2, tint: ['#fdf4e3', '#a06a0a'] },
  manager:  { label: 'Manager',   icon: ClipboardList, tint: ['#f4eefb', '#6b4ba8'] },
  employee: { label: 'The joiner', icon: User,     tint: ['#e8f5ec', '#2f8f4e'] },
};
const PLAN_STATUS = {
  preboarding: ['Before joining', 'bg-[#fdf4e3] text-[#a06a0a]'],
  in_progress: ['In progress',    'bg-[#e6f6fc] text-[#1b7fa6]'],
  completed:   ['Completed',      'bg-[#e8f5ec] text-[#2f8f4e]'],
  cancelled:   ['Cancelled',      'bg-[#eeeef4] text-[#6b6b7b]'],
};
const PROB = {
  not_started:    ['Probation running', 'bg-[#eeeef4] text-[#4a4a5a]'],
  pending_review: ['Review due', 'bg-[#fdf4e3] text-[#a06a0a]'],
  reviewed:  ['Review sent to HR', 'bg-[#fdf4e3] text-[#a06a0a]'],
  confirmed: ['Confirmed',         'bg-[#e8f5ec] text-[#2f8f4e]'],
  extended:  ['Probation extended', 'bg-[#f4eefb] text-[#6b4ba8]'],
};
const LETTERS = [
  ['offer', 'Offer letter'], ['appointment', 'Appointment letter'],
  ['confirmation', 'Confirmation letter'], ['probation_extension', 'Probation extension'],
];
const DOC_STATUS = {
  verified: ['Verified', 'bg-[#e8f5ec] text-[#2f8f4e]'],
  rejected: ['Needs re-upload', 'bg-[#fdeeee] text-[#b84a4a]'],
  pending:  ['Waiting for HR', 'bg-[#fdf4e3] text-[#a06a0a]'],
};

const dayStart = (d) => { const t = d ? new Date(`${String(d).slice(0, 10)}T00:00:00`) : null; return t && !Number.isNaN(t.getTime()) ? t : null; };
const today = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; };
const fmt = (d) => { const t = dayStart(d); return t ? t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'; };
const nm = (p) => `${p?.firstName || ''} ${p?.lastName || ''}`.trim();
const errMsg = (e, fallback) => e?.response?.data?.message || fallback;
const pct = (p) => (p.taskCount ? Math.round((p.completedTaskCount / p.taskCount) * 100) : 0);

function Pill({ tone, children }) {
  return <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-[11px] font-semibold ${tone}`}>{children}</span>;
}

function Ring({ value, size = 52 }) {
  const r = (size - 8) / 2, c = 2 * Math.PI * r;
  return (
    <span className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#efeff4" strokeWidth="6" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={value === 100 ? '#2f8f4e' : '#5b3fd0'} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} style={{ transition: 'stroke-dashoffset .8s cubic-bezier(.2,.8,.2,1)' }} />
      </svg>
      <b className="absolute text-[12px] font-bold text-[#17113d] tabular-nums">{value}%</b>
    </span>
  );
}

/* ── Start onboarding (HR) ─────────────────────────────────────────────── */
function StartModal({ onClose, onDone, existing }) {
  const [people, setPeople] = useState([]);
  const [q, setQ] = useState('');
  const [pick, setPick] = useState(null);
  const [joining, setJoining] = useState('');
  const [probEnd, setProbEnd] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get('/employees?limit=1000&status=active').then(r => setPeople(r.data.data || [])).catch(() => toast.error('Could not load employees'));
  }, []);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return people.filter(p => !existing.has(String(p._id || p.id)))
      .filter(p => !t || `${p.firstName} ${p.lastName} ${p.employeeId} ${p.designation || ''}`.toLowerCase().includes(t)).slice(0, 40);
  }, [people, q, existing]);

  const choose = (p) => { setPick(p); setJoining(String(p.joiningDate || '').slice(0, 10)); };
  const submit = async () => {
    if (!pick) return toast.error('Choose an employee');
    setBusy(true);
    try {
      const r = await api.post('/onboarding/plans', { employeeId: pick._id || pick.id, joiningDate: joining || undefined, probationEndDate: probEnd || undefined });
      toast.success(r.data.message || 'Onboarding started');
      onDone(r.data.data?._id);
    } catch (e) { toast.error(errMsg(e, 'Could not start onboarding')); } finally { setBusy(false); }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9000] bg-[#17113d]/40 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div className="w-full max-w-[520px] bg-white rounded-3xl shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Start onboarding">
        <div className="px-6 pt-5 pb-3 flex items-start gap-3">
          <div className="mr-auto">
            <h2 className="text-[18px] font-semibold text-[#17113d]">Start onboarding</h2>
            <p className="text-[12.5px] text-[#8a8a98] mt-0.5">We’ll set up the standard joining checklist for them.</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]" aria-label="Close"><X size={16} /></button>
        </div>
        <div className="px-6 pb-2">
          {pick ? (
            <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#f6f7fa] border border-[#ececf2]">
              <Avatar first={pick.firstName} last={pick.lastName} photo={pick.photoUrl} size={40} />
              <div className="min-w-0 mr-auto"><p className="text-[14px] font-semibold text-[#17113d] truncate">{nm(pick)}</p><p className="text-[12px] text-[#8a8a98] truncate">{pick.designation || pick.department || pick.employeeId}</p></div>
              <button onClick={() => setPick(null)} className="text-[12px] font-semibold text-[#5b3fd0]">Change</button>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
                <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name or employee ID"
                  className="w-full h-11 pl-9 pr-3 rounded-xl border border-[#e2e2ea] text-[14px] outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10" />
              </div>
              <ul className="mt-2 max-h-[240px] overflow-y-auto -mx-1">
                {shown.map(p => (
                  <li key={p._id || p.id}>
                    <button onClick={() => choose(p)} className="w-full flex items-center gap-3 px-2 py-2 rounded-xl hover:bg-[#f4f4f8] text-left">
                      <Avatar first={p.firstName} last={p.lastName} photo={p.photoUrl} size={34} />
                      <span className="min-w-0"><b className="block text-[13.5px] font-semibold text-[#17113d] truncate">{nm(p)}</b><small className="block text-[12px] text-[#8a8a98] truncate">{p.employeeId} · {p.designation || p.department || '—'}</small></span>
                    </button>
                  </li>
                ))}
                {!shown.length && <li className="text-center text-[13px] text-[#8a8a98] py-6">No one to show. Everyone found already has a plan.</li>}
              </ul>
            </>
          )}
          <div className="grid grid-cols-2 gap-3 mt-4">
            <label className="text-[12px] font-semibold text-[#4a4a5a]">Joining date
              <input type="date" value={joining} onChange={e => setJoining(e.target.value)} className="mt-1 w-full h-10 px-3 rounded-xl border border-[#e2e2ea] text-[13.5px] font-normal" /></label>
            <label className="text-[12px] font-semibold text-[#4a4a5a]">Probation ends <span className="font-normal text-[#9a9aa8]">(optional)</span>
              <input type="date" value={probEnd} onChange={e => setProbEnd(e.target.value)} className="mt-1 w-full h-10 px-3 rounded-xl border border-[#e2e2ea] text-[13.5px] font-normal" /></label>
          </div>
        </div>
        <div className="px-6 py-4 mt-2 flex justify-end gap-2 border-t border-[#efeff4]">
          <button onClick={onClose} className={btnGhost}>Cancel</button>
          <button onClick={submit} disabled={!pick || busy} className={btnPrimary}>{busy ? <Loader2 size={15} className="animate-spin" /> : <UserPlus size={15} />} Start onboarding</button>
        </div>
      </div>
    </div>, document.body);
}

/* ── Checklist ─────────────────────────────────────────────────────────── */
function Checklist({ plan, reload }) {
  const { permissions: perm } = plan;
  const [busyId, setBusyId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ title: '', category: 'hr', dueDate: '' });
  const t0 = today();

  const setStatus = async (task, status) => {
    setBusyId(task._id);
    try { await api.patch(`/onboarding/plans/${plan._id}/tasks/${task._id}`, { status }); await reload(); }
    catch (e) { toast.error(errMsg(e, 'Could not update the task')); } finally { setBusyId(null); }
  };
  const addTask = async () => {
    if (!draft.title.trim()) return toast.error('Give the task a title');
    try {
      await api.post(`/onboarding/plans/${plan._id}/tasks`, { title: draft.title.trim(), category: draft.category, dueDate: draft.dueDate || undefined });
      setDraft({ title: '', category: 'hr', dueDate: '' }); setAdding(false); await reload();
    } catch (e) { toast.error(errMsg(e, 'Could not add the task')); }
  };

  const groups = Object.keys(CATS).map(k => ({ k, tasks: plan.tasks.filter(t => t.category === k) })).filter(g => g.tasks.length);
  return (
    <div className="p-5 space-y-5">
      {groups.map(({ k, tasks }) => {
        const C = CATS[k]; const I = C.icon;
        return (
          <div key={k}>
            <div className="flex items-center gap-2 mb-2">
              <span className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: C.tint[0], color: C.tint[1] }}><I size={14} /></span>
              <h3 className="text-[13px] font-semibold text-[#17113d]">{C.label}</h3>
              <span className="text-[12px] text-[#9a9aa8]">{tasks.filter(t => t.status === 'completed').length}/{tasks.length} done</span>
            </div>
            <ul className="space-y-1.5">
              {tasks.map(t => {
                const done = t.status === 'completed' || t.status === 'waived';
                const due = dayStart(t.dueDate);
                const overdue = !done && due && due < t0;
                const mine = String(t.owner?._id) === String(perm.taskOwnerId);
                const can = perm.manage || mine;
                return (
                  <li key={t._id} className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl border transition-colors ${done ? 'bg-[#f7faf8] border-[#e3efe7]' : overdue ? 'bg-[#fff8f7] border-[#f6d9d6]' : 'bg-white border-[#ececf2]'}`}>
                    <button disabled={!can || busyId === t._id} onClick={() => setStatus(t, t.status === 'completed' ? 'pending' : 'completed')}
                      aria-label={t.status === 'completed' ? 'Mark as not done' : 'Mark as done'} title={can ? (t.status === 'completed' ? 'Mark as not done' : 'Mark as done') : 'Only the owner or HR can update this'}
                      className="shrink-0 disabled:cursor-not-allowed">
                      {busyId === t._id ? <Loader2 size={20} className="animate-spin text-[#9a9aa8]" />
                        : t.status === 'completed' ? <CheckCircle2 size={21} className="text-[#2f8f4e]" /> : <Circle size={21} className={can ? 'text-[#c4c4d0] hover:text-[#5b3fd0]' : 'text-[#e0e0e8]'} />}
                    </button>
                    <div className="min-w-0 mr-auto">
                      <p className={`text-[13.5px] font-medium ${done ? 'text-[#8a8a98] line-through decoration-[#c4c4d0]' : 'text-[#17113d]'}`}>{t.title}</p>
                      <p className="text-[11.5px] text-[#9a9aa8] mt-0.5">
                        {t.owner ? `Owner: ${nm(t.owner)}` : 'Not assigned yet'}
                        {t.status === 'waived' && ' · Not needed'}{t.status === 'blocked' && ' · Blocked'}
                      </p>
                    </div>
                    {due && <span className={`text-[11.5px] font-semibold flex items-center gap-1 shrink-0 ${overdue ? 'text-[#c43b3b]' : 'text-[#8a8a98]'}`}>{overdue ? <AlertTriangle size={12} /> : <Clock size={12} />}{fmt(t.dueDate)}</span>}
                    {can && !done && (
                      <select aria-label="Task status" value={t.status} disabled={busyId === t._id} onChange={e => setStatus(t, e.target.value)}
                        className="h-8 rounded-lg border border-[#e2e2ea] text-[11.5px] text-[#4a4a5a] bg-white px-1.5 shrink-0">
                        <option value="pending">To do</option><option value="in_progress">Doing</option><option value="blocked">Blocked</option><option value="waived">Not needed</option>
                      </select>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      {!groups.length && <Empty icon={ClipboardList} title="No tasks yet" text="HR can add the first task below." />}

      {perm.hr && (adding ? (
        <div className="flex flex-wrap items-center gap-2 p-3 rounded-2xl bg-[#f6f7fa] border border-[#ececf2]">
          <input autoFocus value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} onKeyDown={e => e.key === 'Enter' && addTask()} placeholder="What needs to happen?"
            className="flex-1 min-w-[200px] h-10 px-3 rounded-xl border border-[#e2e2ea] text-[13.5px] bg-white" />
          <select value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value })} className="h-10 rounded-xl border border-[#e2e2ea] text-[13px] bg-white px-2">
            {Object.entries(CATS).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
          </select>
          <input type="date" value={draft.dueDate} onChange={e => setDraft({ ...draft, dueDate: e.target.value })} className="h-10 rounded-xl border border-[#e2e2ea] text-[13px] bg-white px-2" />
          <button onClick={addTask} className={btnPrimary}><Check size={15} /> Add</button>
          <button onClick={() => setAdding(false)} className={btnGhost}>Cancel</button>
        </div>
      ) : (
        <button onClick={() => setAdding(true)} className={btnGhost}><Plus size={15} /> Add a task</button>
      ))}
    </div>
  );
}

/* ── Documents (read-only status; HR verifies in Employees → Documents) ── */
function Documents({ plan }) {
  const docs = plan.documents || [];
  if (!docs.length) return <Empty icon={FileText} title="No documents uploaded yet" text="Joining documents appear here once they are uploaded to Files." />;
  return (
    <ul className="p-5 space-y-1.5">
      {docs.map(d => {
        const [label, tone] = DOC_STATUS[d.verificationStatus] || DOC_STATUS.pending;
        return (
          <li key={d._id} className="flex items-center gap-3 px-3.5 py-3 rounded-xl border border-[#ececf2]">
            <span className="w-9 h-9 rounded-xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center shrink-0"><FileText size={16} /></span>
            <div className="min-w-0 mr-auto">
              <p className="text-[13.5px] font-medium text-[#17113d] truncate">{d.name}</p>
              <p className="text-[11.5px] text-[#9a9aa8]">{d.type || 'Document'} · added {fmt(d.createdAt)}{d.verificationNote ? ` · ${d.verificationNote}` : ''}</p>
            </div>
            <Pill tone={tone}>{d.verificationStatus === 'verified' && <BadgeCheck size={12} className="mr-1" />}{label}</Pill>
          </li>
        );
      })}
    </ul>
  );
}

/* ── Letters ───────────────────────────────────────────────────────────── */
function Letters({ plan, reload }) {
  const [busy, setBusy] = useState('');
  const issue = async (type) => {
    setBusy(type);
    try { const r = await api.post(`/onboarding/plans/${plan._id}/letters`, { letterType: type }); toast.success(r.data.message || 'Letter generated'); await reload(); }
    catch (e) { toast.error(errMsg(e, 'Could not generate the letter')); } finally { setBusy(''); }
  };
  const download = async (l) => {
    try {
      const r = await api.get(`/onboarding/plans/${plan._id}/letters/${l._id}/file`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }));
      const a = document.createElement('a'); a.href = url; a.download = `${l.letterType}-letter.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast.error('Could not download the letter'); }
  };
  const label = (t) => (LETTERS.find(x => x[0] === t) || [, t])[1];
  return (
    <div className="p-5 space-y-4">
      {plan.permissions.hr && (
        <div className="flex flex-wrap gap-2">
          {LETTERS.map(([k, l]) => (
            <button key={k} onClick={() => issue(k)} disabled={!!busy} className={btnGhost}>
              {busy === k ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} {l}
            </button>
          ))}
        </div>
      )}
      {plan.letters.length ? (
        <ul className="space-y-1.5">
          {plan.letters.map(l => (
            <li key={l._id} className="flex items-center gap-3 px-3.5 py-3 rounded-xl border border-[#ececf2]">
              <span className="w-9 h-9 rounded-xl bg-[#f4eefb] text-[#6b4ba8] flex items-center justify-center shrink-0"><Mail size={16} /></span>
              <div className="min-w-0 mr-auto"><p className="text-[13.5px] font-medium text-[#17113d]">{l.templateName || label(l.letterType)}</p><p className="text-[11.5px] text-[#9a9aa8]">Issued {fmt(l.generatedAt)}</p></div>
              <button onClick={() => download(l)} className={btnGhost}><Download size={14} /> PDF</button>
            </li>
          ))}
        </ul>
      ) : <Empty icon={Mail} title="No letters yet" text={plan.permissions.hr ? 'Generate an offer or appointment letter from the buttons above.' : 'Letters from HR will appear here.'} />}
    </div>
  );
}

/* ── Probation ─────────────────────────────────────────────────────────── */
function Probation({ plan, reload }) {
  const perm = plan.permissions;
  const rev = plan.probationReview;
  const [form, setForm] = useState({ rating: 0, recommendation: 'confirm', comments: '' });
  const [decision, setDecision] = useState({ extendedTo: '', comment: '' });
  const [busy, setBusy] = useState(false);
  const prob = PROB[plan.probationStatus] || PROB.not_started;
  const closed = plan.probationStatus === 'confirmed';
  const end = plan.probationExtendedTo || plan.probationEndDate;

  const sendReview = async () => {
    if (!form.rating || !form.comments.trim()) return toast.error('Add a rating and a few words about how it went');
    setBusy(true);
    try { const r = await api.post(`/onboarding/plans/${plan._id}/probation/review`, form); toast.success(r.data.message); await reload(); }
    catch (e) { toast.error(errMsg(e, 'Could not send the review')); } finally { setBusy(false); }
  };
  const decide = async (d) => {
    if (d === 'extended' && !decision.extendedTo) return toast.error('Choose the new probation end date');
    setBusy(true);
    try { const r = await api.post(`/onboarding/plans/${plan._id}/probation/decision`, { decision: d, ...decision }); toast.success(r.data.message); await reload(); }
    catch (e) { toast.error(errMsg(e, 'Could not save the decision')); } finally { setBusy(false); }
  };

  return (
    <div className="p-5 space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Pill tone={prob[1]}>{prob[0]}</Pill>
        <span className="text-[13px] text-[#6b6b7b]">{end ? <>Probation {closed ? 'ended' : 'ends'} on <b className="text-[#17113d]">{fmt(end)}</b></> : 'No probation end date set yet'}</span>
      </div>

      {rev && (
        <div className="p-4 rounded-2xl bg-[#f6f7fa] border border-[#ececf2]">
          <p className="text-[12px] font-bold uppercase tracking-wider text-[#9a9aa8]">Manager’s review</p>
          <div className="flex items-center gap-1 mt-1.5">{[1, 2, 3, 4, 5].map(n => <Star key={n} size={16} className={n <= rev.rating ? 'fill-[#f2a516] text-[#f2a516]' : 'text-[#d4d4de]'} />)}
            <span className="ml-2 text-[12.5px] font-semibold text-[#17113d]">Recommends to {rev.recommendation === 'confirm' ? 'confirm' : 'extend'}</span></div>
          <p className="text-[13px] text-[#4a4a5a] mt-2 leading-relaxed">{rev.comments}</p>
          {rev.decisionComment && <p className="text-[12.5px] text-[#6b6b7b] mt-2 pt-2 border-t border-[#e8e8ef]">HR note: {rev.decisionComment}</p>}
        </div>
      )}

      {perm.manage && !closed && (
        <div className="p-4 rounded-2xl border border-[#ececf2] space-y-3">
          <p className="text-[13.5px] font-semibold text-[#17113d]">{rev ? 'Update your review' : 'Write the probation review'}</p>
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map(n => (
              <button key={n} type="button" role="radio" aria-checked={form.rating === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => setForm({ ...form, rating: n })}>
                <Star size={24} className={n <= form.rating ? 'fill-[#f2a516] text-[#f2a516]' : 'text-[#d4d4de] hover:text-[#f2a516]'} />
              </button>
            ))}
          </div>
          <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]">
            <button type="button" className={seg(form.recommendation === 'confirm')} onClick={() => setForm({ ...form, recommendation: 'confirm' })}>Confirm</button>
            <button type="button" className={seg(form.recommendation === 'extend')} onClick={() => setForm({ ...form, recommendation: 'extend' })}>Extend probation</button>
          </div>
          <textarea value={form.comments} onChange={e => setForm({ ...form, comments: e.target.value })} rows={3} placeholder="How have the first months gone? Strengths, gaps, anything HR should know."
            className="w-full p-3 rounded-xl border border-[#e2e2ea] text-[13.5px] outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10" />
          <button onClick={sendReview} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />} Send to HR</button>
        </div>
      )}

      {perm.hr && !closed && (
        <div className="p-4 rounded-2xl border border-[#ececf2] space-y-3">
          <p className="text-[13.5px] font-semibold text-[#17113d]">HR decision</p>
          <input value={decision.comment} onChange={e => setDecision({ ...decision, comment: e.target.value })} placeholder="Note for the record (optional)" className="w-full h-10 px-3 rounded-xl border border-[#e2e2ea] text-[13.5px]" />
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => decide('confirmed')} disabled={busy} className={btnPrimary}><CheckCircle2 size={15} /> Confirm employment</button>
            <span className="text-[12px] text-[#9a9aa8]">or</span>
            <input type="date" value={decision.extendedTo} onChange={e => setDecision({ ...decision, extendedTo: e.target.value })} aria-label="New probation end date" className="h-10 px-2 rounded-xl border border-[#e2e2ea] text-[13px]" />
            <button onClick={() => decide('extended')} disabled={busy} className={btnGhost}>Extend probation</button>
          </div>
        </div>
      )}
      {closed && <p className="text-[13px] text-[#2f8f4e] font-medium flex items-center gap-1.5"><CheckCircle2 size={15} /> Employment confirmed. You can issue the confirmation letter from the Letters tab.</p>}
    </div>
  );
}

/* ── Plan detail ───────────────────────────────────────────────────────── */
function PlanDetail({ id, onChanged }) {
  const [plan, setPlan] = useState(null);
  const [tab, setTab] = useState('tasks');
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try { const r = await api.get(`/onboarding/plans/${id}`); setPlan(r.data.data); setErr(''); onChanged?.(); }
    catch (e) { setErr(errMsg(e, 'Could not load this plan')); }
  }, [id, onChanged]);
  useEffect(() => { setPlan(null); setTab('tasks'); load(); }, [id]); // eslint-disable-line

  if (err) return <Panel><Empty icon={AlertTriangle} tone="amber" title="Can’t open this plan" text={err} /></Panel>;
  if (!plan) return <Panel><div className="p-10 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div></Panel>;

  const e = plan.employee; const p = pct(plan);
  const open = plan.tasks.filter(t => t.status !== 'completed' && t.status !== 'waived');
  const overdue = open.filter(t => dayStart(t.dueDate) && dayStart(t.dueDate) < today()).length;
  const tabs = [['tasks', 'Checklist', plan.taskCount], ['docs', 'Documents', plan.documentCount], ['letters', 'Letters', plan.letterCount], ['probation', 'Probation']];

  const setStatus = async (status) => {
    try { await api.patch(`/onboarding/plans/${id}`, { status, buddyId: plan.buddy?._id || null }); toast.success('Plan updated'); await load(); }
    catch (er) { toast.error(errMsg(er, 'Could not update the plan')); }
  };

  return (
    <Panel>
      <div className="p-5 flex flex-wrap items-center gap-4 border-b border-[#efeff4]">
        <Avatar first={e.firstName} last={e.lastName} photo={e.photoUrl} size={56} />
        <div className="min-w-0 mr-auto">
          <h2 className="text-[18px] font-semibold text-[#17113d] truncate">{nm(e)}</h2>
          <p className="text-[12.5px] text-[#8a8a98] truncate">{[e.designation, e.department].filter(Boolean).join(' · ') || e.employeeId}</p>
          <p className="text-[12px] text-[#9a9aa8] mt-1">Joining {fmt(plan.joiningDate)}{plan.buddy ? ` · Buddy: ${nm(plan.buddy)}` : ''}</p>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right"><p className="text-[12px] text-[#9a9aa8]">Open tasks</p><p className="text-[16px] font-bold text-[#17113d] tabular-nums">{open.length}{overdue > 0 && <span className="ml-1.5 text-[12px] font-semibold text-[#c43b3b]">{overdue} overdue</span>}</p></div>
          <Ring value={p} />
        </div>
        {plan.permissions.hr ? (
          <select value={plan.status} onChange={ev => setStatus(ev.target.value)} aria-label="Plan status" className="h-9 rounded-xl border border-[#e2e2ea] text-[12.5px] font-semibold text-[#2a2260] bg-white px-2.5">
            {Object.entries(PLAN_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
        ) : <Pill tone={(PLAN_STATUS[plan.status] || PLAN_STATUS.in_progress)[1]}>{(PLAN_STATUS[plan.status] || PLAN_STATUS.in_progress)[0]}</Pill>}
      </div>
      <div className="px-5 pt-3">
        <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]" role="tablist">
          {tabs.map(([k, l, n]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={seg(tab === k)} onClick={() => setTab(k)}>
              {l}{n > 0 && <span className="ml-0.5 text-[11px] text-[#9a9aa8] tabular-nums">{n}</span>}
            </button>
          ))}
        </div>
      </div>
      {tab === 'tasks' && <Checklist plan={plan} reload={load} />}
      {tab === 'docs' && <Documents plan={plan} />}
      {tab === 'letters' && <Letters plan={plan} reload={load} />}
      {tab === 'probation' && <Probation plan={plan} reload={load} />}
    </Panel>
  );
}

/* ── Letter templates (HR) ─────────────────────────────────────────────── */
const FIELDS = [['employeeName', 'Employee name'], ['designation', 'Designation'], ['department', 'Department'], ['joiningDate', 'Joining date'], ['probationEndDate', 'Probation end'], ['effectiveDate', 'Effective date']];
const SAMPLE = { employeeName: 'Asha Raman', designation: 'Senior Associate', department: 'Product Data Services', joiningDate: '01 January 2027', probationEndDate: '30 June 2027', effectiveDate: '01 July 2027' };
const fill = (body) => String(body || '').replace(/{{\s*([A-Za-z]+)\s*}}/g, (a, k) => SAMPLE[k] ?? a);

function TemplatesModal({ onClose }) {
  const [rows, setRows] = useState(null); const [id, setId] = useState(null); const [draft, setDraft] = useState({ name: '', body: '' }); const [busy, setBusy] = useState(false);
  const taRef = React.useRef(null);
  const load = useCallback(() => api.get('/onboarding/templates').then(r => { setRows(r.data.data || []); return r.data.data || []; }).catch(() => { toast.error('Could not load templates'); setRows([]); return []; }), []);
  useEffect(() => { load().then(list => { if (list[0]) { setId(list[0]._id); setDraft({ name: list[0].name, body: list[0].body }); } }); }, [load]);
  useEffect(() => { const h = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  const cur = rows?.find(r => r._id === id);
  const dirty = cur && (cur.name !== draft.name || cur.body !== draft.body);
  const choose = async (r) => { if (dirty && !await askConfirm('Discard your unsaved changes?')) return; setId(r._id); setDraft({ name: r.name, body: r.body }); };
  const insert = (k) => {
    const el = taRef.current; const tag = `{{${k}}}`;
    if (!el) return setDraft(d => ({ ...d, body: d.body + tag }));
    const a = el.selectionStart, b = el.selectionEnd;
    setDraft(d => ({ ...d, body: d.body.slice(0, a) + tag + d.body.slice(b) }));
    setTimeout(() => { el.focus(); el.setSelectionRange(a + tag.length, a + tag.length); }, 0);
  };
  const save = async () => {
    setBusy(true);
    try { await api.put(`/onboarding/templates/${id}`, draft); toast.success('Template saved'); await load(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return createPortal(
    <div className="fixed inset-0 z-[9000] bg-[#17113d]/40 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Letter templates" className="w-full max-w-[1000px] h-[min(86vh,720px)] bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="px-6 pt-5 pb-3 flex items-start gap-3 border-b border-[#efeff4]">
          <div className="mr-auto"><h2 className="text-[18px] font-semibold text-[#17113d]">Letter templates</h2><p className="text-[12.5px] text-[#8a8a98] mt-0.5">Write the wording once. Names and dates are filled in for each person.</p></div>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
        </div>
        {!rows ? <div className="flex-1 flex items-center justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div> : (
          <div className="flex-1 min-h-0 grid md:grid-cols-[220px_minmax(0,1fr)]">
            <ul className="border-r border-[#efeff4] p-3 space-y-1 overflow-y-auto">
              {rows.map(r => <li key={r._id}><button onClick={() => choose(r)} className={`w-full text-left px-3 py-2.5 rounded-xl text-[13px] font-medium flex items-center gap-2 ${r._id === id ? 'bg-[#ecebf6] text-[#2a2260]' : 'text-[#4a4a5a] hover:bg-[#f4f4f8]'}`}><FileText size={14} />{r.name}</button></li>)}
            </ul>
            {cur && (
              <div className="grid lg:grid-cols-2 min-h-0">
                <div className="p-5 space-y-3 overflow-y-auto">
                  <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} aria-label="Template name" className="w-full h-10 px-3 rounded-xl border border-[#e2e2ea] text-[14px] font-semibold" />
                  <div className="flex flex-wrap gap-1.5">{FIELDS.map(([k, l]) => <button key={k} type="button" onClick={() => insert(k)} className="h-7 px-2.5 rounded-full bg-[#f4eefb] text-[#6b4ba8] text-[11.5px] font-semibold hover:bg-[#ebddfa]">+ {l}</button>)}</div>
                  <textarea ref={taRef} value={draft.body} onChange={e => setDraft({ ...draft, body: e.target.value })} aria-label="Letter wording" rows={14} className="w-full p-3 rounded-xl border border-[#e2e2ea] text-[13px] leading-relaxed font-mono outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10 resize-none" />
                </div>
                <div className="p-5 bg-[#f6f7fa] overflow-y-auto border-l border-[#efeff4]">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#9a9aa8] mb-2">Preview with sample details</p>
                  <div className="bg-white rounded-2xl border border-[#ececf2] p-6 shadow-sm"><p className="text-center text-[15px] font-semibold text-[#17113d] mb-4">{draft.name}</p><p className="text-[12.5px] text-[#2d2a45] leading-[1.8] whitespace-pre-wrap">{fill(draft.body)}</p></div>
                </div>
              </div>
            )}
          </div>
        )}
        <div className="px-6 py-3.5 border-t border-[#efeff4] flex items-center justify-end gap-2">
          {dirty && <span className="text-[12px] text-[#a06a0a] mr-auto">Unsaved changes</span>}
          <button onClick={onClose} className={btnGhost}>Close</button>
          <button onClick={save} disabled={!dirty || busy || !draft.name.trim() || !draft.body.trim()} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save template</button>
        </div>
      </div>
    </div>, document.body);
}

/* ── Page ──────────────────────────────────────────────────────────────── */
export default function OnboardingHub() {
  const { user } = useAuth();
  const hr = isFullAccess(user);
  const [params, setParams] = useSearchParams();
  const [plans, setPlans] = useState(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('active');
  const [starting, setStarting] = useState(false);
  const [templates, setTemplates] = useState(false);
  const sel = params.get('plan');

  const load = useCallback(() => api.get('/onboarding/plans').then(r => setPlans(r.data.data || [])).catch(e => { toast.error(errMsg(e, 'Could not load onboarding')); setPlans([]); }), []);
  useEffect(() => { load(); }, [load]);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (plans || []).filter(p => (filter === 'all' || (filter === 'active' ? ['preboarding', 'in_progress'].includes(p.status) : p.status === filter)))
      .filter(p => !t || `${nm(p.employee)} ${p.employee.employeeId} ${p.employee.designation || ''}`.toLowerCase().includes(t));
  }, [plans, q, filter]);

  // Open the first plan by default — a joiner has exactly one, so they land straight on it.
  useEffect(() => { if (!sel && list.length) setParams({ plan: list[0]._id }, { replace: true }); }, [sel, list, setParams]);

  const stats = useMemo(() => {
    const a = plans || [];
    return [
      ['Active joiners', a.filter(p => ['preboarding', 'in_progress'].includes(p.status)).length, 'bg-[#e6f6fc] text-[#1b7fa6]', UserPlus],
      ['Tasks still open', a.reduce((n, p) => n + (p.status === 'completed' || p.status === 'cancelled' ? 0 : p.taskCount - p.completedTaskCount), 0), 'bg-[#fdf4e3] text-[#a06a0a]', ClipboardList],
      ['Reviews waiting for HR', a.filter(p => p.probationStatus === 'reviewed').length, 'bg-[#f4eefb] text-[#6b4ba8]', ShieldCheck],
      ['Completed', a.filter(p => p.status === 'completed').length, 'bg-[#e8f5ec] text-[#2f8f4e]', CheckCircle2],
    ];
  }, [plans]);

  return (
    <Page>
      <PageHeader eyebrow="People" title="Onboarding"
        subtitle={hr ? 'Every joiner’s checklist, documents, letters and probation in one place.' : 'Your joining checklist and the people you are helping settle in.'}
        actions={hr && <><button onClick={() => setTemplates(true)} className={btnGhost}><FileText size={15} /> Letter templates</button><button onClick={() => setStarting(true)} className={btnPrimary}><UserPlus size={15} /> Start onboarding</button></>} />

      {plans && plans.length > 0 && (hr || plans.length > 1) && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {stats.map(([l, v, tone, I], i) => (
            <div key={l} className="bg-white rounded-2xl border border-[#ececf2] p-4 flex items-center gap-3" style={{ animation: `obUp .5s ${i * 60}ms cubic-bezier(.2,.8,.2,1) both` }}>
              <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${tone}`}><I size={18} /></span>
              <div><p className="text-[22px] font-bold text-[#17113d] leading-none tabular-nums">{v}</p><p className="text-[12px] text-[#8a8a98] mt-1">{l}</p></div>
            </div>
          ))}
        </div>
      )}

      {plans === null ? (
        <Panel><div className="p-14 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div></Panel>
      ) : plans.length === 0 ? (
        <Panel><Empty icon={UserPlus} title={hr ? 'No one is being onboarded yet' : 'Nothing to onboard right now'}
          text={hr ? 'Start onboarding for a new joiner and we’ll set up the standard checklist — documents, accounts, equipment and induction.' : 'When you have a joining plan, or a new hire reports to you, it shows up here.'}
          action={hr && <button onClick={() => setStarting(true)} className={btnPrimary}><UserPlus size={15} /> Start onboarding</button>} /></Panel>
      ) : (
        <div className="grid lg:grid-cols-[340px_minmax(0,1fr)] gap-4 items-start">
          <div className="space-y-3 lg:sticky lg:top-3">
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search joiners" aria-label="Search joiners"
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#e2e2ea] bg-white text-[13.5px] outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10" />
            </div>
            <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]">
              {[['active', 'Active'], ['completed', 'Done'], ['all', 'All']].map(([k, l]) => <button key={k} className={seg(filter === k)} onClick={() => setFilter(k)}>{l}</button>)}
            </div>
            <ul className="space-y-2">
              {list.map((p, i) => {
                const on = p._id === sel; const v = pct(p);
                return (
                  <li key={p._id} style={{ animation: `obUp .45s ${i * 40}ms cubic-bezier(.2,.8,.2,1) both` }}>
                    <button onClick={() => setParams({ plan: p._id })} aria-current={on}
                      className={`w-full text-left p-3.5 rounded-2xl border transition-all ${on ? 'bg-white border-[#5b3fd0] shadow-[0_12px_28px_-18px_rgba(91,63,208,.6)]' : 'bg-white border-[#ececf2] hover:border-[#cfcfe0]'}`}>
                      <div className="flex items-center gap-3">
                        <Avatar first={p.employee.firstName} last={p.employee.lastName} photo={p.employee.photoUrl} size={40} />
                        <div className="min-w-0 mr-auto">
                          <p className="text-[13.5px] font-semibold text-[#17113d] truncate">{nm(p.employee)}</p>
                          <p className="text-[11.5px] text-[#8a8a98] truncate">{p.employee.designation || p.employee.department || p.employee.employeeId} · {fmt(p.joiningDate)}</p>
                        </div>
                        <ChevronRight size={15} className={on ? 'text-[#5b3fd0]' : 'text-[#c4c4d0]'} />
                      </div>
                      <div className="mt-3 flex items-center gap-2">
                        <span className="flex-1 h-1.5 rounded-full bg-[#efeff4] overflow-hidden"><i className="block h-full rounded-full" style={{ width: `${v}%`, background: v === 100 ? '#2f8f4e' : '#5b3fd0', transition: 'width .8s cubic-bezier(.2,.8,.2,1)' }} /></span>
                        <span className="text-[11px] font-semibold text-[#6b6b7b] tabular-nums">{p.completedTaskCount}/{p.taskCount}</span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Pill tone={(PLAN_STATUS[p.status] || PLAN_STATUS.in_progress)[1]}>{(PLAN_STATUS[p.status] || PLAN_STATUS.in_progress)[0]}</Pill>
                        {p.probationStatus === 'reviewed' && <Pill tone={PROB.reviewed[1]}>{PROB.reviewed[0]}</Pill>}
                      </div>
                    </button>
                  </li>
                );
              })}
              {!list.length && <li className="text-center text-[13px] text-[#8a8a98] py-8 bg-white rounded-2xl border border-dashed border-[#e2e2ea]">No one matches. Try another filter.</li>}
            </ul>
          </div>
          <div style={{ animation: 'obUp .5s cubic-bezier(.2,.8,.2,1) both' }}>
            {sel ? <PlanDetail id={sel} onChanged={load} /> : <Panel><Empty icon={ClipboardList} title="Pick a joiner" text="Choose someone on the left to see their checklist." /></Panel>}
          </div>
        </div>
      )}

      {templates && <TemplatesModal onClose={() => setTemplates(false)} />}
      {starting && <StartModal existing={new Set((plans || []).map(p => String(p.employee._id)))} onClose={() => setStarting(false)}
        onDone={async (id) => { setStarting(false); await load(); if (id) setParams({ plan: id }); }} />}
    </Page>
  );
}
