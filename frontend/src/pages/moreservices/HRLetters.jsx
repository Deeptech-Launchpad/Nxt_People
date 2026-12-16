/**
 * HRLetters — request an official letter, track it, download it.
 *
 * Clean, professional layout in the app's palette: a status strip that doubles
 * as the filter, the requests list with a three-step tracker per letter, and a
 * side rail to request a new letter (or, for HR, the queue by letter type).
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Plus, FileCheck, X, Download, Trash2, FileText, Check, BadgeCheck, Banknote, Home, ScrollText, Award,
  ShieldCheck, DoorOpen, ChevronRight, Inbox, Hourglass, Loader2, CircleSlash, Layers, UploadCloud, Send,
} from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { isApprover, isFullAccess } from '../../utils/roles';
import { useNavigate } from 'react-router-dom';
import LetterViewer from '../../components/letters/LetterViewer';
import { Portal } from '../../components/celebrate/Celebrate';

const LETTER_TYPES = [
  { value: 'employment_verification', label: 'Employment Verification' },
  { value: 'salary_certificate',      label: 'Salary Certificate' },
  { value: 'address_proof',           label: 'Address Proof' },
  { value: 'bonafide',                label: 'Bonafide Letter' },
  { value: 'experience',              label: 'Experience Letter' },
  { value: 'noc',                     label: 'No Objection Certificate' },
  { value: 'relieving',               label: 'Relieving Letter' },
  { value: 'other',                   label: 'Other' },
];
const labelFor = (v) => LETTER_TYPES.find(l => l.value === v)?.label || v;
const LOOK = {
  employment_verification: [BadgeCheck, '#ecebf6', '#2a2260', 'Proof that you work here'],
  salary_certificate:      [Banknote, '#e8f5ec', '#2f8f4e', 'For loans and visas'],
  address_proof:           [Home, '#e6f6fc', '#1b7fa6', 'Your address, on letterhead'],
  bonafide:                [ScrollText, '#fdf4e3', '#a06a0a', 'General-purpose bonafide'],
  experience:              [Award, '#f4eefb', '#6b4ba8', 'Your time with us, on record'],
  noc:                     [ShieldCheck, '#e6f6fc', '#1b7fa6', 'Permission for outside work'],
  relieving:               [DoorOpen, '#fdeeee', '#b84a4a', 'Issued when you leave'],
  other:                   [FileText, '#f1f1f5', '#4a4a5a', 'Anything else you need'],
};
const STATUS = {
  requested:   { label: 'Requested',   fg: '#a06a0a', bg: '#fdf1d8' },
  in_progress: { label: 'In progress', fg: '#2f6fc0', bg: '#e6f0fc' },
  issued:      { label: 'Issued',      fg: '#2f8f4e', bg: '#e8f5ec' },
  rejected:    { label: 'Not issued',  fg: '#b84a4a', bg: '#fdeeee' },
};
const STEPS = ['requested', 'in_progress', 'issued'];
const PURPOSES = ['Bank loan', 'Visa application', 'Rental agreement', 'Higher studies', 'Address change'];
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const ago = (iso) => {
  if (!iso) return '';
  const d = Math.floor((Date.now() - new Date(iso)) / 86400000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : fmtDate(iso);
};

function Tracker({ status }) {
  if (status === 'rejected') return <span className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-md text-[11.5px] font-semibold" style={{ color: STATUS.rejected.fg, background: STATUS.rejected.bg }}><CircleSlash size={12} /> Not issued</span>;
  const at = STEPS.indexOf(status);
  return (
    <div className="flex items-center gap-1.5 w-full">
      {STEPS.map((st, i) => {
        const doneStep = i < at || (i === at && st === 'issued');
        const current = i === at && !doneStep;
        return (
          <React.Fragment key={st}>
            <span className="flex items-center gap-1.5 flex-shrink-0">
              <span className={`hl-step ${doneStep ? 'is-done' : current ? 'is-now' : ''}`}>{doneStep ? <Check size={10} strokeWidth={3} /> : i + 1}</span>
              <span className={`text-[11.5px] font-medium ${i <= at ? 'text-[#17113d]' : 'text-[#a3a3b0]'}`}>{STATUS[st].label}</span>
            </span>
            {i < STEPS.length - 1 && <span className={`flex-1 min-w-[12px] h-[2px] rounded-full ${i < at ? 'bg-[#2f8f4e]' : 'bg-[#ececf2]'}`} />}
          </React.Fragment>
        );
      })}
    </div>
  );
}

export default function HRLetters() {
  const { user } = useAuth();
  const isAdmin = isApprover(user);

  const [view, setView] = useState('mine');
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');

  const [modal, setModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ letterType: 'employment_verification', purpose: '' });
  const [confirmCancel, setConfirmCancel] = useState(null);
  const [processing, setProcessing] = useState(null);
  const [processForm, setProcessForm] = useState({ status: 'in_progress', rejectionReason: '', letter: null, mode: 'upload', templateId: '', extra: {} });
  const [viewing, setViewing] = useState(null);
  const [templates, setTemplates] = useState([]);
  const canTemplate = isFullAccess(user);
  const navigate = useNavigate();
  useEffect(() => {
    if (canTemplate) api.get('/letters/templates').then(r => setTemplates(r.data.data || [])).catch(() => {});
  }, [canTemplate]);

  const allView = isAdmin && view === 'all';
  const load = useCallback(() => {
    setLoading(true);
    api.get(allView ? '/hr-letters' : '/hr-letters/my')
      .then(r => setRecords(r.data.data || []))
      .catch(err => toast.error(err.response?.data?.message || 'Failed to load'))
      .finally(() => setLoading(false));
  }, [allView]);
  useEffect(load, [load]);
  useEffect(() => { setFilter('all'); }, [view]);

  const ask = (type) => { setForm({ letterType: type, purpose: '' }); setModal(true); };
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/hr-letters', form);
      toast.success('Request sent to HR');
      setModal(false);
      if (allView) setView('mine'); else load();
    } catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
    finally { setSaving(false); }
  };
  const cancel = async (r) => {
    try { await api.delete(`/hr-letters/${r._id}`); toast.success('Request cancelled'); setConfirmCancel(null); load(); }
    catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
  };
  const openProcess = (r) => {
    // A template whose kind matches the request is the likely choice.
    const match = templates.find(t => t.category === r.letterType);
    setProcessing(r);
    setProcessForm({
      status: r.status === 'issued' || r.status === 'rejected' ? r.status : 'in_progress', rejectionReason: r.rejectionReason || '', letter: null,
      mode: canTemplate && templates.length ? 'template' : 'upload', templateId: match?.id || '', extra: {},
    });
  };
  const process = async (e) => {
    e.preventDefault();
    const fromTemplate = processForm.status === 'issued' && processForm.mode === 'template';
    if (fromTemplate && !processForm.templateId) { toast.error('Choose a template'); return; }
    if (processForm.status === 'issued' && !fromTemplate && !processForm.letter) { toast.error('Attach the signed letter before marking it issued'); return; }
    setSaving(true);
    try {
      if (fromTemplate) {
        const r = await api.post(`/letters/requests/${processing._id}/fulfil`, { templateId: processForm.templateId, extra: processForm.extra });
        toast.success(r.data.message);
        setProcessing(null);
        load();
        return;
      }
      const fd = new FormData();
      fd.append('status', processForm.status);
      if (processForm.status === 'rejected' && processForm.rejectionReason) fd.append('rejectionReason', processForm.rejectionReason);
      if (processForm.letter) fd.append('letter', processForm.letter);
      await api.put(`/hr-letters/${processing._id}/process`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success(`Marked ${STATUS[processForm.status].label.toLowerCase()}`);
      setProcessing(null);
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
    finally { setSaving(false); }
  };

  const count = (s) => records.filter(r => r.status === s).length;
  const strip = [
    { key: 'all', label: allView ? 'All requests' : 'My requests', value: records.length, icon: Layers, tone: '#2a2260' },
    { key: 'requested', label: 'Requested', value: count('requested'), icon: Inbox, tone: STATUS.requested.fg },
    { key: 'in_progress', label: 'In progress', value: count('in_progress'), icon: Hourglass, tone: STATUS.in_progress.fg },
    { key: 'issued', label: 'Issued', value: count('issued'), icon: Check, tone: STATUS.issued.fg },
    { key: 'rejected', label: 'Not issued', value: count('rejected'), icon: CircleSlash, tone: STATUS.rejected.fg },
  ];
  const shown = records
    .filter(r => filter === 'all' || r.status === filter)
    .sort((a, b) => (allView ? (STEPS.indexOf(a.status) + 1 || 9) - (STEPS.indexOf(b.status) + 1 || 9) : 0) || new Date(b.createdAt) - new Date(a.createdAt));
  const field = 'w-full px-3 rounded-xl border border-[#e4e4ec] text-[13.5px] text-[#17113d] outline-none focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10 bg-white';

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto min-w-0">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">HR letters</h1>
          <p className="text-[12.5px] text-[#6b6b7b] mt-1.5">{allView ? 'Every letter request from the team, oldest open first.' : 'Request an official letter — HR prepares it and you download it here.'}</p>
        </div>
        {isAdmin && (
          <div className="inline-flex rounded-xl bg-[#ecebf3] p-1">
            {[['mine', 'My requests'], ['all', 'Team queue']].map(([v, l]) => (
              <button key={v} onClick={() => setView(v)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium ${view === v ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>{l}</button>
            ))}
          </div>
        )}
        <button onClick={() => ask('employment_verification')} className="pro-btn is-primary !h-10 !px-4"><Plus size={15} /> Request a letter</button>
      </div>

      {/* Status strip = filter */}
      <section className="pro-card grid grid-cols-2 lg:grid-cols-5">
        {strip.map(s => (
          <button key={s.key} onClick={() => setFilter(s.key)} className={`pro-metric text-left ${filter === s.key ? 'is-active' : ''}`}>
            <span className="flex items-center gap-2 text-[12.5px] text-[#6b6b7b]"><s.icon size={15} style={{ color: s.tone }} /> {s.label}</span>
            <span className="block text-[26px] font-semibold text-[#17113d] leading-none tabular-nums mt-2.5">{loading ? '–' : s.value}</span>
          </button>
        ))}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
        {/* ── Requests ────────────────────────────────────────────────────── */}
        <section className="pro-card overflow-hidden">
          <div className="px-5 py-4 border-b border-[#efeff4] flex items-center justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-[#17113d]">{allView ? 'Team queue' : 'My requests'}</h2>
              <p className="text-[12.5px] text-[#8a8a98] mt-0.5">{shown.length} {shown.length === 1 ? 'request' : 'requests'}{filter !== 'all' ? ` · ${strip.find(s => s.key === filter)?.label.toLowerCase()}` : ''}</p>
            </div>
            {filter !== 'all' && <button onClick={() => setFilter('all')} className="pro-btn is-sm">Show all</button>}
          </div>

          {loading ? (
            <div className="p-5 space-y-3">{[0, 1, 2].map(i => <div key={i} className="h-16 rounded-xl bg-[#f4f4f8] animate-pulse" />)}</div>
          ) : records.length === 0 ? (
            allView ? (
              <div className="text-center py-14 px-6"><Inbox size={28} className="mx-auto text-[#c4c4cf]" /><p className="text-[14px] font-semibold text-[#17113d] mt-2">The queue is empty</p><p className="text-[12.5px] text-[#8a8a98] mt-1">Letter requests from the team will appear here.</p></div>
            ) : (
              <div className="p-8 text-center">
                <span className="w-14 h-14 mx-auto rounded-2xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center"><FileCheck size={26} /></span>
                <h3 className="text-[17px] font-semibold text-[#17113d] mt-4">No letter requests yet</h3>
                <p className="text-[13px] text-[#8a8a98] mt-1">Here's how it works — usually just a few clicks.</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-6 text-left max-w-[680px] mx-auto">
                  {[[Send, 'Request', 'Pick a letter type and tell HR what it\'s for.'], [Hourglass, 'HR prepares', 'HR drafts, signs and uploads your letter.'], [Download, 'Download', 'It appears here, ready to download.']].map(([I, t, d], i) => (
                    <div key={t} className="p-4 rounded-xl border border-[#ececf2] bg-[#fafafc]">
                      <div className="flex items-center gap-2"><span className="pro-step">{i + 1}</span><I size={15} className="text-[#2a2260]" /></div>
                      <p className="text-[13.5px] font-semibold text-[#17113d] mt-3">{t}</p>
                      <p className="text-[12px] text-[#8a8a98] mt-0.5">{d}</p>
                    </div>
                  ))}
                </div>
              </div>
            )
          ) : shown.length === 0 ? (
            <div className="text-center py-14 px-6"><p className="text-[14px] font-semibold text-[#17113d]">Nothing here</p><p className="text-[12.5px] text-[#8a8a98] mt-1">No requests with this status.</p></div>
          ) : (
            <ul>
              {shown.map(r => {
                const [I, bg, fg] = LOOK[r.letterType] || LOOK.other;
                return (
                  <li key={r._id} className="hl-row pro-item">
                    <span className="flex items-center gap-3 min-w-0">
                      <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: bg, color: fg }}><I size={18} /></span>
                      <span className="min-w-0">
                        {allView && <span className="block text-[12px] text-[#8a8a98] truncate"><b className="font-semibold text-[#17113d]">{r.employee?.firstName} {r.employee?.lastName}</b>{r.employee?.department ? ` · ${r.employee.department}` : ''}</span>}
                        <span className="block text-[13.5px] font-semibold text-[#17113d] truncate">{labelFor(r.letterType)}</span>
                        <span className="block text-[12px] text-[#8a8a98] truncate" title={r.purpose}>{r.purpose || 'No purpose given'} · {ago(r.createdAt)}</span>
                        {r.status === 'rejected' && r.rejectionReason && <span className="block text-[12px] text-[#b84a4a] truncate" title={r.rejectionReason}>Reason: {r.rejectionReason}</span>}
                      </span>
                    </span>
                    <span className="min-w-0">
                      <Tracker status={r.status} />
                      {r.processedBy && <span className="block text-[11px] text-[#9a9aa8] mt-1.5">by {r.processedBy.firstName} · {fmtDate(r.processedAt)}</span>}
                    </span>
                    <span className="flex items-center gap-1.5 md:justify-end">
                      {r.letterUrl && <a href={r.letterUrl} target="_blank" rel="noreferrer" className="pro-btn is-primary is-sm"><Download size={13} /> Download</a>}
                      {r.generatedLetterId && (
                        <button onClick={() => (allView ? setViewing({ id: r.generatedLetterId, title: labelFor(r.letterType), refNo: '', status: 'issued', employeeName: `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim() }) : navigate('/more-services/hr-letters/my-letters'))}
                          className="pro-btn is-primary is-sm"><FileText size={13} /> Open letter</button>
                      )}
                      {allView ? (
                        <button onClick={() => openProcess(r)} className="pro-btn is-sm">{r.status === 'issued' || r.status === 'rejected' ? 'Re-process' : 'Process'}</button>
                      ) : r.status === 'requested' ? (
                        <button onClick={() => setConfirmCancel(r)} title="Cancel request" className="pro-icon hover:!text-[#b84a4a] hover:!border-[#f1c9c9]"><Trash2 size={14} /></button>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* ── Side rail ───────────────────────────────────────────────────── */}
        <aside className="pro-card overflow-hidden xl:sticky xl:top-4">
          <div className="px-5 py-4 border-b border-[#efeff4]">
            <h2 className="text-[14px] font-semibold text-[#17113d]">{allView ? 'Open by letter type' : 'Request a letter'}</h2>
            <p className="text-[12px] text-[#8a8a98] mt-0.5">{allView ? 'Requested and in progress' : 'Pick one to start a request'}</p>
          </div>
          <ul className="p-2">
            {LETTER_TYPES.map(t => {
              const [I, bg, fg, hint] = LOOK[t.value];
              const open = records.filter(r => r.letterType === t.value && (r.status === 'requested' || r.status === 'in_progress')).length;
              return (
                <li key={t.value}>
                  <button onClick={() => !allView && ask(t.value)} className={`co-service group ${allView ? '!cursor-default hover:!bg-transparent' : ''}`}>
                    <span className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 transition-transform group-hover:scale-105" style={{ background: bg, color: fg }}><I size={17} /></span>
                    <span className="flex-1 min-w-0 text-left">
                      <span className="block text-[13px] font-medium text-[#17113d] truncate">{t.label}</span>
                      <span className="block text-[11.5px] text-[#8a8a98] truncate">{hint}</span>
                    </span>
                    {allView
                      ? <span className={`dv-count ${open ? 'is-on' : ''}`}>{open}</span>
                      : <ChevronRight size={15} className="text-[#d0d0da] group-hover:text-[#2a2260] group-hover:translate-x-0.5 transition-all flex-shrink-0" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>
      </div>

      {/* Request modal */}
      {modal && (
        <Portal><div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && setModal(false)}>
          <form onSubmit={submit} className="bd-modal w-full max-w-[560px] overflow-hidden">
            <div className="px-6 py-4 border-b border-[#efeff4] flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[#17113d]">Request a letter</h3>
              <button type="button" onClick={() => setModal(false)} aria-label="Close" className="w-8 h-8 rounded-lg hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
            </div>
            <div className="p-6 space-y-5">
              <div>
                <p className="text-[12.5px] font-medium text-[#4a4a5a] mb-2">Letter type</p>
                <div className="grid grid-cols-2 gap-2">
                  {LETTER_TYPES.map(t => {
                    const [I, bg, fg] = LOOK[t.value];
                    const on = form.letterType === t.value;
                    return (
                      <button type="button" key={t.value} onClick={() => setForm(f => ({ ...f, letterType: t.value }))} className={`hl-type ${on ? 'is-on' : ''}`}>
                        <span className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: bg, color: fg }}><I size={14} /></span>
                        <span className="text-[12.5px] font-medium text-[#17113d] truncate text-left flex-1">{t.label}</span>
                        {on && <Check size={14} className="text-[#2a2260] flex-shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="block">
                <span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">What is it for?</span>
                <textarea rows={3} value={form.purpose} onChange={e => setForm({ ...form, purpose: e.target.value })} placeholder="e.g. bank loan application, visa, address change…" className={`${field} py-2.5 resize-none`} />
                <span className="flex flex-wrap gap-1.5 mt-2">
                  {PURPOSES.map(p => <button type="button" key={p} onClick={() => setForm(f => ({ ...f, purpose: p }))} className="hc-chip !h-7 !text-[12px]">{p}</button>)}
                </span>
              </label>
            </div>
            <div className="px-6 py-4 border-t border-[#efeff4] flex justify-end gap-2 bg-[#fafafc]">
              <button type="button" onClick={() => setModal(false)} className="pro-btn">Cancel</button>
              <button type="submit" disabled={saving} className="pro-btn is-primary disabled:opacity-50">{saving ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send to HR</button>
            </div>
          </form>
        </div></Portal>
      )}

      {/* Cancel confirmation */}
      {confirmCancel && (
        <Portal><div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && setConfirmCancel(null)}>
          <div className="bd-modal w-full max-w-[400px] p-6">
            <span className="w-11 h-11 rounded-xl bg-[#fdeeee] text-[#b84a4a] flex items-center justify-center"><Trash2 size={20} /></span>
            <h3 className="text-[16px] font-semibold text-[#17113d] mt-4">Cancel this request?</h3>
            <p className="text-[13px] text-[#6b6b7b] mt-1">Your <b className="text-[#17113d] font-medium">{labelFor(confirmCancel.letterType)}</b> request will be withdrawn.</p>
            <div className="flex justify-end gap-2 mt-6">
              <button onClick={() => setConfirmCancel(null)} className="pro-btn">Keep it</button>
              <button onClick={() => cancel(confirmCancel)} className="pro-btn !bg-[#b84a4a] !border-[#b84a4a] !text-white hover:!bg-[#9e3d3d]">Cancel request</button>
            </div>
          </div>
        </div></Portal>
      )}

      {viewing && <LetterViewer letter={viewing} onClose={() => setViewing(null)} />}

      {/* HR process modal */}
      {processing && (
        <Portal><div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && setProcessing(null)}>
          <form onSubmit={process} className="bd-modal w-full max-w-[480px] overflow-hidden">
            <div className="px-6 py-4 border-b border-[#efeff4] flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[#17113d]">Process request</h3>
              <button type="button" onClick={() => setProcessing(null)} aria-label="Close" className="w-8 h-8 rounded-lg hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
            </div>
            <div className="p-6 space-y-4">
              <div className="p-3.5 rounded-xl bg-[#fafafc] border border-[#efeff4] text-[13px]">
                <p className="font-semibold text-[#17113d]">{processing.employee?.firstName} {processing.employee?.lastName}</p>
                <p className="text-[#6b6b7b]">{labelFor(processing.letterType)} · requested {ago(processing.createdAt)}</p>
                {processing.purpose && <p className="text-[#4a4a5a] mt-1.5 italic">“{processing.purpose}”</p>}
              </div>
              <div>
                <p className="text-[12.5px] font-medium text-[#4a4a5a] mb-2">Set status</p>
                <div className="grid grid-cols-3 gap-2">
                  {['in_progress', 'issued', 'rejected'].map(s => (
                    <button type="button" key={s} onClick={() => setProcessForm(f => ({ ...f, status: s }))} className={`hl-type !justify-center ${processForm.status === s ? 'is-on' : ''}`}>
                      <span className="w-2 h-2 rounded-full" style={{ background: STATUS[s].fg }} /><span className="text-[12.5px] font-medium text-[#17113d]">{STATUS[s].label}</span>
                    </button>
                  ))}
                </div>
              </div>
              {processForm.status === 'rejected' && (
                <label className="block">
                  <span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">Reason (shown to the employee)</span>
                  <textarea rows={2} required value={processForm.rejectionReason} onChange={e => setProcessForm({ ...processForm, rejectionReason: e.target.value })} className={`${field} py-2.5 resize-none`} />
                </label>
              )}
              {processForm.status === 'issued' && canTemplate && templates.length > 0 && (
                <div className="inline-flex rounded-xl bg-[#ecebf3] p-1">
                  {[['template', 'Make from a template'], ['upload', 'Upload a file']].map(([v, l]) => (
                    <button type="button" key={v} onClick={() => setProcessForm(f => ({ ...f, mode: v }))} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium ${processForm.mode === v ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b]'}`}>{l}</button>
                  ))}
                </div>
              )}
              {processForm.status === 'issued' && processForm.mode === 'template' && canTemplate && (() => {
                const t = templates.find(x => x.id === processForm.templateId);
                return (
                  <div className="space-y-3">
                    <label className="block">
                      <span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">Template</span>
                      <select value={processForm.templateId} onChange={e => setProcessForm(f => ({ ...f, templateId: e.target.value, extra: {} }))} className={`${field} h-10`}>
                        <option value="">Choose…</option>
                        {templates.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    </label>
                    {(t?.inputs || []).filter(k => k !== 'purpose').map(k => (
                      <label key={k} className="block">
                        <span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">{k}</span>
                        <input type={/date/i.test(k) ? 'date' : 'text'} value={processForm.extra[k] || ''} onChange={e => setProcessForm(f => ({ ...f, extra: { ...f.extra, [k]: e.target.value } }))} className={`${field} h-10`} />
                      </label>
                    ))}
                    <p className="text-[12px] text-[#8a8a98]">The letter is made with the details on the employee's record{t?.inputs?.includes('purpose') ? ' and the purpose they gave' : ''}, saved to their documents, and the request is marked issued.</p>
                  </div>
                );
              })()}
              {processForm.status === 'issued' && !(processForm.mode === 'template' && canTemplate && templates.length > 0) && (
                <label className={`dc-drop !py-6 cursor-pointer ${processForm.letter ? '!border-solid !border-[#cfe9d7] !bg-[#f6fbf8]' : ''}`}>
                  {processForm.letter ? (
                    <span className="flex items-center gap-3 text-left"><FileText size={20} className="text-[#2f8f4e]" /><span className="flex-1 min-w-0 text-[13.5px] font-medium text-[#17113d] truncate">{processForm.letter.name}</span><Check size={16} className="text-[#2f8f4e]" /></span>
                  ) : (
                    <><UploadCloud size={24} className="mx-auto text-[#2a2260]" /><span className="block text-[13px] font-semibold text-[#17113d] mt-2">Attach the signed letter</span><span className="block text-[12px] text-[#8a8a98]">PDF or Word · up to 10 MB</span></>
                  )}
                  <input type="file" className="hidden" accept=".pdf,.doc,.docx" onChange={e => setProcessForm({ ...processForm, letter: e.target.files[0] })} />
                </label>
              )}
            </div>
            <div className="px-6 py-4 border-t border-[#efeff4] flex justify-end gap-2 bg-[#fafafc]">
              <button type="button" onClick={() => setProcessing(null)} className="pro-btn">Cancel</button>
              <button type="submit" disabled={saving} className="pro-btn is-primary disabled:opacity-50">{saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button>
            </div>
          </form>
        </div></Portal>
      )}
    </div>
  );
}
