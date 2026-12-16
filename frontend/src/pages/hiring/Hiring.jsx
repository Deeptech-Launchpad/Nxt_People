import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Briefcase, MapPin, Plus, Loader2, Check, UserPlus, Pencil, ArrowLeft, Send, ExternalLink, Mail, Phone, Trophy, Users, ChevronRight, Banknote, UserCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, btnGhost, seg } from '../../components/page/Kit';
import Modal, { Field, inputCls, areaCls, errMsg, fmtDate } from '../../components/page/Modal';

/* Hiring — open positions everyone can refer people to, plus the pipeline HR and
 * hiring managers work. Candidate details and interview notes never reach
 * anyone but HR and that position's hiring manager. */

const STAGES = [['applied', 'Applied', '#6b6b7b'], ['screening', 'Screening', '#1b7fa6'], ['interview', 'Interview', '#6b4ba8'], ['offer', 'Offer', '#a06a0a'], ['hired', 'Hired', '#2f8f4e'], ['rejected', 'Rejected', '#b84a4a']];
const STAGE = Object.fromEntries(STAGES.map(([k, l, c]) => [k, { l, c }]));
const TYPE = { full_time: 'Full-time', part_time: 'Part-time', contract: 'Contract', intern: 'Intern' };
const OSTATUS = { draft: 'Draft', open: 'Open', on_hold: 'On hold', closed: 'Closed' };
const money = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const nm = (p) => `${p?.firstName || ''} ${p?.lastName || ''}`.trim();
const age = (d) => { const n = Math.floor((Date.now() - new Date(d)) / 864e5); return n <= 0 ? 'today' : `${n}d`; };
const SRC = { referral: 'Referral', direct: 'Direct', portal: 'Portal', agency: 'Agency' };

function Refer({ o, onClose, onDone }) {
  const [f, setF] = useState({ name: '', email: '', phone: '', resumeUrl: '', note: '' }); const [busy, setBusy] = useState(false); const set = (k, v) => setF(s => ({ ...s, [k]: v }));
  const go = async () => { setBusy(true); try { const r = await api.post(`/hiring/openings/${o._id}/refer`, f); toast.success(r.data.message); onDone(); } catch (e) { toast.error(errMsg(e, 'Could not send')); } finally { setBusy(false); } };
  return (
    <Modal title="Refer someone" sub={o.title} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy || !f.name.trim() || !f.email.trim()} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send referral</button></>}>
      {o.referralBonus != null && <p className="flex items-center gap-2 text-[13px] p-3 rounded-xl bg-[#e8f5ec] text-[#1f5a35]"><Trophy size={15} /> If they’re hired you earn <b>{money(o.referralBonus)}</b>.</p>}
      <Field label="Their name"><input value={f.name} onChange={e => set('name', e.target.value)} className={inputCls} maxLength={120} autoFocus /></Field>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Email"><input type="email" value={f.email} onChange={e => set('email', e.target.value)} className={inputCls} /></Field>
        <Field label="Phone" hint="(optional)"><input value={f.phone} onChange={e => set('phone', e.target.value)} className={inputCls} maxLength={30} /></Field>
      </div>
      <Field label="Resume link" hint="(optional — Drive, LinkedIn…)"><input value={f.resumeUrl} onChange={e => set('resumeUrl', e.target.value)} className={inputCls} placeholder="https://…" /></Field>
      <Field label="Why are they a good fit?" hint="(optional)"><textarea rows={3} value={f.note} onChange={e => set('note', e.target.value)} className={areaCls} maxLength={1000} /></Field>
      <p className="text-[12px] text-[#8a8a98]">Only HR and the hiring manager see their details. You’ll see where they are in the process.</p>
    </Modal>
  );
}

function OpeningForm({ o, onClose, onDone }) {
  const [f, setF] = useState({ title: o?.title || '', department: o?.department || '', location: o?.location || '', employmentType: o?.employmentType || 'full_time', experience: o?.experience || '', description: o?.description || '', positions: o?.positions || 1, status: o?.status || 'open', referralBonus: o?.referralBonus ?? '', hiringManagerId: o?.hiringManagerId || '' });
  const [people, setPeople] = useState([]); const [busy, setBusy] = useState(false); const set = (k, v) => setF(s => ({ ...s, [k]: v }));
  useEffect(() => { api.get('/employees?limit=1000&status=active').then(r => setPeople(r.data.data || [])).catch(() => {}); }, []);
  const save = async () => { setBusy(true); try { const r = o ? await api.patch(`/hiring/openings/${o._id}`, f) : await api.post('/hiring/openings', f); toast.success(r.data.message); onDone(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); } };
  return (
    <Modal wide title={o ? 'Edit position' : 'New position'} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={save} disabled={busy || !f.title.trim()} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button></>}>
      <Field label="Job title"><input value={f.title} onChange={e => set('title', e.target.value)} className={inputCls} maxLength={160} autoFocus /></Field>
      <div className="grid sm:grid-cols-3 gap-3">
        <Field label="Department"><input value={f.department} onChange={e => set('department', e.target.value)} className={inputCls} /></Field>
        <Field label="Location"><input value={f.location} onChange={e => set('location', e.target.value)} className={inputCls} /></Field>
        <Field label="Experience"><input value={f.experience} onChange={e => set('experience', e.target.value)} className={inputCls} placeholder="3–5 years" /></Field>
      </div>
      <div className="grid sm:grid-cols-4 gap-3">
        <Field label="Type"><select value={f.employmentType} onChange={e => set('employmentType', e.target.value)} className={inputCls}>{Object.entries(TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Positions"><input type="number" min={1} value={f.positions} onChange={e => set('positions', e.target.value)} className={inputCls} /></Field>
        <Field label="Status"><select value={f.status} onChange={e => set('status', e.target.value)} className={inputCls}>{Object.entries(OSTATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Referral bonus ₹"><input type="number" min={0} value={f.referralBonus} onChange={e => set('referralBonus', e.target.value)} className={inputCls} placeholder="none" /></Field>
      </div>
      <Field label="Hiring manager" hint="(sees this position’s candidates)"><select value={f.hiringManagerId} onChange={e => set('hiringManagerId', e.target.value)} className={inputCls}><option value="">— HR only —</option>{people.map(p => <option key={p._id || p.id} value={p._id || p.id}>{nm(p)} · {p.department || p.employeeId}</option>)}</select></Field>
      <Field label="About the role"><textarea rows={5} value={f.description} onChange={e => set('description', e.target.value)} className={areaCls} maxLength={6000} /></Field>
      <p className="text-[12px] text-[#8a8a98]">Only “Open” positions are visible to employees. Set the referral bonus to let people refer for a reward.</p>
    </Modal>
  );
}

function AddCandidate({ o, onClose, onDone }) {
  const [f, setF] = useState({ name: '', email: '', phone: '', resumeUrl: '', source: 'direct' }); const [busy, setBusy] = useState(false); const set = (k, v) => setF(s => ({ ...s, [k]: v }));
  const go = async () => { setBusy(true); try { const r = await api.post(`/hiring/openings/${o._id}/candidates`, f); toast.success(r.data.message); onDone(); } catch (e) { toast.error(errMsg(e, 'Could not add')); } finally { setBusy(false); } };
  return (
    <Modal title="Add a candidate" sub={o.title} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy || !f.name.trim() || !f.email.trim()} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <UserPlus size={14} />} Add</button></>}>
      <Field label="Name"><input value={f.name} onChange={e => set('name', e.target.value)} className={inputCls} autoFocus /></Field>
      <div className="grid sm:grid-cols-2 gap-3"><Field label="Email"><input type="email" value={f.email} onChange={e => set('email', e.target.value)} className={inputCls} /></Field><Field label="Phone"><input value={f.phone} onChange={e => set('phone', e.target.value)} className={inputCls} /></Field></div>
      <div className="grid sm:grid-cols-2 gap-3"><Field label="Resume link"><input value={f.resumeUrl} onChange={e => set('resumeUrl', e.target.value)} className={inputCls} placeholder="https://…" /></Field>
        <Field label="Source"><select value={f.source} onChange={e => set('source', e.target.value)} className={inputCls}>{['direct', 'portal', 'agency'].map(k => <option key={k} value={k}>{SRC[k]}</option>)}</select></Field></div>
    </Modal>
  );
}

function Candidate({ id, hr, onClose, onChanged }) {
  const nav = useNavigate(); const [joinOn, setJoinOn] = useState('');
  const [c, setC] = useState(null); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); const [reject, setReject] = useState(''); const [rejecting, setRejecting] = useState(false);
  const load = useCallback(() => api.get(`/hiring/candidates/${id}`).then(r => setC(r.data.data)).catch(() => { toast.error('Could not open'); onClose(); }), [id]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  if (!c) return null;
  const move = async (stage, reason) => { setBusy(true); try { await api.patch(`/hiring/candidates/${id}/stage`, { stage, reason }); toast.success(`Moved to ${STAGE[stage].l}`); setRejecting(false); await load(); onChanged(); } catch (e) { toast.error(errMsg(e, 'Could not move')); } finally { setBusy(false); } };
  const addNote = async () => { setBusy(true); try { await api.post(`/hiring/candidates/${id}/notes`, { body: note }); setNote(''); await load(); } catch (e) { toast.error(errMsg(e, 'Could not add')); } finally { setBusy(false); } };
  const pay = async () => { try { const r = await api.patch(`/hiring/candidates/${id}/bonus`); toast.success(r.data.message); await load(); onChanged(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } };
  // Offer accepted → create the employee, then the onboarding checklist, in one go.
  const hire = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/hiring/candidates/${id}/convert`, { joiningDate: joinOn });
      try { await api.post('/onboarding/plans', { employeeId: r.data.data._id, joiningDate: joinOn }); toast.success(`${r.data.message} — onboarding checklist is ready`); }
      catch (e) { toast.success(r.data.message); toast.error('Employee created, but the onboarding checklist could not be made — add it from Onboarding.'); }
      await load(); onChanged();
    } catch (e) { toast.error(errMsg(e, 'Could not convert')); } finally { setBusy(false); }
  };
  const idx = STAGES.findIndex(s => s[0] === c.stage);
  return (
    <Modal wide title={c.name} sub={<span className="flex flex-wrap items-center gap-2"><b style={{ color: STAGE[c.stage].c }}>{STAGE[c.stage].l}</b><span>· {SRC[c.source]}</span><span>· added {fmtDate(c.createdAt)}</span></span>}
      footer={null} onClose={onClose}>
      <div className="grid sm:grid-cols-2 gap-2 text-[13px] text-[#2d2a45]">
        <a href={`mailto:${c.email}`} className="flex items-center gap-2 p-3 rounded-xl bg-[#f6f7fa] hover:bg-[#eeeef4]"><Mail size={14} className="text-[#8a8a98]" />{c.email}</a>
        {c.phone ? <span className="flex items-center gap-2 p-3 rounded-xl bg-[#f6f7fa]"><Phone size={14} className="text-[#8a8a98]" />{c.phone}</span> : <span />}
        {c.resumeUrl && <a href={c.resumeUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 p-3 rounded-xl bg-[#f6f7fa] hover:bg-[#eeeef4] text-[#5b3fd0] font-semibold"><ExternalLink size={14} /> Open resume</a>}
        {c.referrer && <span className="flex items-center gap-2 p-3 rounded-xl bg-[#e8f5ec] text-[#1f5a35]"><Trophy size={14} /> Referred by {nm(c.referrer)}</span>}
      </div>
      {c.referralNote && <p className="text-[13px] text-[#4a4a5a] bg-[#f6f7fa] rounded-xl p-3">“{c.referralNote}”</p>}

      <div>
        <p className="text-[12px] font-bold uppercase tracking-wider text-[#9a9aa8] mb-2">Move to</p>
        <div className="flex flex-wrap gap-1.5">{STAGES.filter(s => s[0] !== 'rejected').map(([k, l, col], i) => (
          <button key={k} disabled={busy || k === c.stage} onClick={() => move(k)} className={`h-8 px-3 rounded-lg text-[12.5px] font-semibold border transition-all ${k === c.stage ? 'text-white border-transparent' : 'bg-white border-[#e2e2ea] hover:bg-[#f4f4f8]'} ${i < idx && c.stage !== 'rejected' ? 'opacity-60' : ''}`} style={k === c.stage ? { background: col } : { color: col }}>{l}</button>))}
          <button disabled={busy || c.stage === 'rejected'} onClick={() => setRejecting(v => !v)} className="h-8 px-3 rounded-lg text-[12.5px] font-semibold border border-[#f0c9c9] text-[#b84a4a] hover:bg-[#fdeeee] ml-auto">Reject</button></div>
        {rejecting && <div className="mt-2 flex gap-2"><input value={reject} onChange={e => setReject(e.target.value)} placeholder="Why? (kept for the next hiring round)" aria-label="Rejection reason" className={inputCls} autoFocus /><button onClick={() => move('rejected', reject)} disabled={busy || !reject.trim()} className="h-10 px-4 rounded-xl bg-[#b84a4a] text-white text-[13px] font-semibold disabled:opacity-40">Confirm</button></div>}
        {c.stage === 'rejected' && c.rejectReason && <p className="mt-2 text-[12.5px] text-[#b84a4a]">Reason: {c.rejectReason}</p>}
      </div>

      {c.convertedEmployeeId ? (
        <div className="flex items-center gap-3 p-3 rounded-xl bg-[#e8f5ec] text-[#1f5a35]"><UserCheck size={16} />
          <span className="mr-auto text-[13px]"><b>Now an employee.</b> Their onboarding checklist is in Onboarding.</span>
          {hr && <button onClick={() => { onClose(); nav('/team/onboarding'); }} className="h-8 px-3 rounded-lg bg-[#2f8f4e] text-white text-[12.5px] font-semibold">Open onboarding</button>}</div>
      ) : hr && ['offer', 'hired'].includes(c.stage) && (
        <div className="p-3 rounded-xl border border-[#d9d0ff] bg-[#f6f3ff] space-y-2">
          <p className="text-[13px] font-semibold text-[#2a2260] flex items-center gap-2"><UserCheck size={15} /> Offer accepted? Start their joining</p>
          <p className="text-[12.5px] text-[#6b6b7b]">Creates the employee record and the onboarding checklist from this candidate’s details. They can then be invited to set up their account.</p>
          <div className="flex gap-2 items-end">
            <div className="flex-1"><Field label="Joining date"><input type="date" value={joinOn} onChange={e => setJoinOn(e.target.value)} className={inputCls} /></Field></div>
            <button onClick={hire} disabled={busy || !joinOn} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Hire &amp; start onboarding</button>
          </div>
        </div>)}

      {c.referrer && c.bonusAmount != null && (
        <div className="flex items-center gap-3 p-3 rounded-xl border border-[#ececf2]"><Banknote size={16} className="text-[#2f8f4e]" />
          <span className="mr-auto text-[13px] text-[#2d2a45]">Referral bonus <b>{money(c.bonusAmount)}</b> — {c.bonusStatus === 'paid' ? 'paid' : c.bonusStatus === 'eligible' ? 'due now (they’re hired)' : 'payable once hired'}</span>
          {hr && c.bonusStatus === 'eligible' && <button onClick={pay} className="h-8 px-3 rounded-lg bg-[#2f8f4e] text-white text-[12.5px] font-semibold">Mark paid</button>}</div>)}

      <div>
        <p className="text-[12px] font-bold uppercase tracking-wider text-[#9a9aa8] mb-2">Notes &amp; interview feedback</p>
        <div className="space-y-2">{c.notes.map(n => <div key={n._id} className="rounded-xl bg-[#f6f7fa] px-4 py-2.5"><p className="text-[11.5px] font-semibold text-[#6b6b7b]">{n.firstName} {n.lastName} <span className="font-normal text-[#9a9aa8]">· {fmtDate(n.createdAt, { day: 'numeric', month: 'short' })}</span></p><p className="text-[13.5px] text-[#2d2a45] whitespace-pre-wrap">{n.body}</p></div>)}
          {c.notes.length === 0 && <p className="text-[12.5px] text-[#9a9aa8]">No notes yet.</p>}</div>
        <div className="mt-2 flex gap-2"><textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="Add feedback…" aria-label="Add a note" className={areaCls} maxLength={3000} /><button onClick={addNote} disabled={busy || !note.trim()} className={`${btnPrimary} self-end`}>Add</button></div>
      </div>
    </Modal>
  );
}

function Board({ o, hr, onBack, onEdit }) {
  const [list, setList] = useState(null); const [open, setOpen] = useState(null); const [adding, setAdding] = useState(false); const [show, setShow] = useState(false);
  const load = useCallback(() => api.get(`/hiring/openings/${o._id}/candidates`).then(r => setList(r.data.data || [])).catch(() => { setList([]); toast.error('Could not load candidates'); }), [o._id]);
  useEffect(() => { load(); }, [load]);
  const cols = STAGES.filter(s => show || s[0] !== 'rejected');
  return (<>
    <div className="flex flex-wrap items-center gap-3">
      <button onClick={onBack} className="h-9 px-3 rounded-xl hover:bg-[#f1f1f6] text-[13px] font-semibold text-[#6b6b7b] flex items-center gap-1.5"><ArrowLeft size={14} /> All positions</button>
      <div className="mr-auto"><p className="text-[16px] font-semibold text-[#17113d]">{o.title}</p><p className="text-[12px] text-[#8a8a98]">{o.hired} of {o.positions} filled · {OSTATUS[o.status]}</p></div>
      <label className="flex items-center gap-2 text-[12.5px] text-[#6b6b7b]"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} className="w-4 h-4 accent-[#5b3fd0]" /> Show rejected</label>
      {hr && <button onClick={onEdit} className={btnGhost}><Pencil size={13} /> Edit position</button>}
      <button onClick={() => setAdding(true)} className={btnPrimary}><UserPlus size={14} /> Add candidate</button>
    </div>
    {list === null ? <div className="p-16 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div> :
      <div className="grid gap-3 overflow-x-auto pb-2" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(190px, 1fr))` }}>
        {cols.map(([k, l, col]) => { const items = list.filter(c => c.stage === k); return (
          <div key={k} className="rounded-2xl bg-[#f6f7fa] p-2.5 min-h-[180px]">
            <p className="px-1.5 pb-2 pt-1 text-[12px] font-bold uppercase tracking-wider flex items-center gap-2" style={{ color: col }}>{l}<span className="ml-auto text-[11px] bg-white rounded-full px-2 py-0.5 text-[#6b6b7b]">{items.length}</span></p>
            <div className="space-y-2">{items.map(c => (
              <button key={c._id} onClick={() => setOpen(c._id)} className="w-full text-left bg-white rounded-xl border border-[#ececf2] p-3 hover:border-[#cfcfe0] hover:-translate-y-0.5 transition-all">
                <p className="text-[13px] font-semibold text-[#17113d] truncate">{c.name}</p>
                <p className="text-[11.5px] text-[#8a8a98] flex items-center gap-1.5 mt-0.5">{c.referrer ? <><Trophy size={10} className="text-[#2f8f4e]" /> {c.referrer.firstName}</> : SRC[c.source]}<span className="ml-auto">{age(c.stageChangedAt)}</span></p>
              </button>))}</div>
          </div>); })}
      </div>}
    {open && <Candidate id={open} hr={hr} onClose={() => setOpen(null)} onChanged={load} />}
    {adding && <AddCandidate o={o} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
  </>);
}

export default function Hiring() {
  const { user } = useAuth(); const hr = isFullAccess(user);
  const [tab, setTab] = useState('open'); const [list, setList] = useState(null); const [mine, setMine] = useState(null); const [modal, setModal] = useState(null); const [board, setBoard] = useState(null);
  const load = useCallback(() => {
    api.get('/hiring/openings', { params: hr ? { all: 1 } : {} }).then(r => setList(r.data.data || [])).catch(() => { setList([]); toast.error('Could not load positions'); });
    api.get('/hiring/referrals/mine').then(r => setMine(r.data.data || [])).catch(() => setMine([]));
  }, [hr]);
  useEffect(() => { load(); }, [load]);
  const managed = (list || []).filter(o => o.canManage); const canPipeline = hr || managed.length > 0;
  const openOnes = (list || []).filter(o => o.status === 'open');
  const boardOpening = board && (list || []).find(o => o._id === board);
  const done = () => { setModal(null); load(); };
  const eligible = (mine || []).filter(m => m.bonusStatus === 'eligible').length;

  return (
    <Page>
      <PageHeader eyebrow="People" title="Hiring & referrals" subtitle="See who we’re hiring for, refer someone you trust, and follow how they get on."
        actions={<div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]">{[['open', `Open positions${openOnes.length ? ` (${openOnes.length})` : ''}`], ['mine', `My referrals${mine?.length ? ` (${mine.length})` : ''}`], ...(canPipeline ? [['pipeline', 'Pipeline']] : [])].map(([k, l]) => <button key={k} className={seg(tab === k)} onClick={() => { setTab(k); setBoard(null); }}>{l}</button>)}</div>} />

      {list === null ? <div className="p-16 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div> : <>
        {tab === 'open' && (openOnes.length === 0 ? <Panel><Empty icon={Briefcase} title="No open positions right now" text="When we start hiring, the roles will show up here — and you can refer people for them." /></Panel> :
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{openOnes.map((o, i) => (
            <div key={o._id} className="rounded-2xl bg-white border border-[#ececf2] p-5 flex flex-col hover:border-[#cfcfe0] transition-colors" style={{ animation: `obUp .4s ${Math.min(i, 8) * 40}ms both` }}>
              <div className="flex items-start gap-3"><span className="w-10 h-10 rounded-xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center shrink-0"><Briefcase size={18} /></span>
                <div className="min-w-0 mr-auto"><p className="text-[14px] font-semibold text-[#17113d]">{o.title}</p><p className="text-[12px] text-[#8a8a98]">{[o.department, TYPE[o.employmentType], o.experience].filter(Boolean).join(' · ')}</p></div></div>
              {o.location && <p className="text-[12px] text-[#8a8a98] mt-2 flex items-center gap-1"><MapPin size={11} /> {o.location}</p>}
              {o.description && <p className="text-[12.5px] text-[#6b6b7b] mt-3 line-clamp-3 whitespace-pre-line">{o.description}</p>}
              <div className="mt-auto pt-4 flex flex-wrap items-center gap-2">
                {o.referralBonus != null && <span className="h-6 px-2.5 rounded-full text-[11px] font-semibold bg-[#e8f5ec] text-[#2f8f4e] inline-flex items-center gap-1"><Trophy size={11} /> Earn {money(o.referralBonus)}</span>}
                {o.myReferrals > 0 && <span className="text-[11.5px] text-[#8a8a98]">You referred {o.myReferrals}</span>}
                <button onClick={() => setModal({ t: 'refer', o })} className="ml-auto h-8 px-3 rounded-lg bg-[#2a2260] text-white text-[12.5px] font-semibold hover:bg-[#1f184d] flex items-center gap-1"><UserPlus size={13} /> Refer someone</button>
              </div>
            </div>))}</div>)}

        {tab === 'mine' && (<>
          {eligible > 0 && <div className="rounded-2xl p-4 flex items-center gap-3 bg-[#e8f5ec] border border-[#cfe8d6] text-[13.5px] text-[#1f5a35]"><Trophy size={18} /> {eligible === 1 ? 'A referral of yours was hired — your bonus is with HR to pay out.' : `${eligible} of your referrals were hired — your bonuses are with HR to pay out.`}</div>}
          <Panel title="People I referred" subtitle="You see how far each one has got — not what was said about them.">
            {mine === null ? <div className="p-12 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div> : mine.length === 0 ? <Empty icon={Users} title="No referrals yet" text="Know someone great? Pick an open position and refer them." action={<button onClick={() => setTab('open')} className={btnPrimary}>See open positions</button>} /> :
              <ul className="divide-y divide-[#f0f0f5]">{mine.map(m => { const st = STAGE[m.stage]; const steps = STAGES.filter(s => s[0] !== 'rejected'); const at = steps.findIndex(s => s[0] === m.stage); return (
                <li key={m._id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                  <div className="mr-auto min-w-0 basis-[200px]"><p className="text-[13.5px] font-semibold text-[#17113d] truncate">{m.name}</p><p className="text-[12px] text-[#8a8a98] truncate">{m.openingTitle} · referred {fmtDate(m.createdAt)}</p></div>
                  {m.stage === 'rejected' ? <span className="text-[12px] font-semibold text-[#8a8a98]">Not moving forward this time</span> :
                    <div className="flex items-center gap-1" aria-label={`Stage: ${st.l}`}>{steps.map((s, i) => <span key={s[0]} title={s[1]} className="h-2 w-8 rounded-full" style={{ background: i <= at ? st.c : '#e6e6ee' }} />)}</div>}
                  <span className="h-6 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center" style={{ background: `${st.c}1a`, color: st.c }}>{st.l}</span>
                  {m.bonusAmount != null && m.stage !== 'rejected' && <span className="text-[12px] text-[#6b6b7b]">{m.bonusStatus === 'paid' ? `${money(m.bonusAmount)} paid` : m.bonusStatus === 'eligible' ? `${money(m.bonusAmount)} due` : `${money(m.bonusAmount)} if hired`}</span>}
                </li>); })}</ul>}
          </Panel></>)}

        {tab === 'pipeline' && canPipeline && (boardOpening ? <Board o={boardOpening} hr={hr} onBack={() => setBoard(null)} onEdit={() => setModal({ t: 'form', o: boardOpening })} /> :
          <Panel title={hr ? 'All positions' : 'Positions you hire for'} right={hr && <button onClick={() => setModal({ t: 'form' })} className={btnPrimary}><Plus size={14} /> New position</button>}>
            {(hr ? list : managed).length === 0 ? <Empty icon={Briefcase} title="No positions yet" text="Add the first one." /> :
              <ul className="divide-y divide-[#f0f0f5]">{(hr ? list : managed).map(o => (
                <li key={o._id}><button onClick={() => setBoard(o._id)} className="w-full text-left flex flex-wrap items-center gap-3 px-5 py-3.5 hover:bg-[#fafafd]">
                  <div className="mr-auto min-w-0 basis-[220px]"><p className="text-[13.5px] font-semibold text-[#17113d] truncate">{o.title}</p><p className="text-[12px] text-[#8a8a98]">{[o.department, o.location].filter(Boolean).join(' · ') || '—'} · {o.hired}/{o.positions} filled</p></div>
                  <div className="flex gap-1.5">{STAGES.filter(s => (o.counts?.[s[0]] || 0) > 0 && s[0] !== 'rejected').map(([k, l, col]) => <span key={k} className="h-6 px-2 rounded-full text-[11px] font-semibold inline-flex items-center" style={{ background: `${col}1a`, color: col }}>{l} {o.counts[k]}</span>)}</div>
                  <span className={`h-6 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center ${o.status === 'open' ? 'bg-[#e8f5ec] text-[#2f8f4e]' : 'bg-[#eeeef4] text-[#6b6b7b]'}`}>{OSTATUS[o.status]}</span>
                  <ChevronRight size={15} className="text-[#b0b0be]" /></button></li>))}</ul>}
          </Panel>)}
      </>}

      {modal?.t === 'refer' && <Refer o={modal.o} onClose={() => setModal(null)} onDone={() => { done(); setTab('mine'); }} />}
      {modal?.t === 'form' && <OpeningForm o={modal.o} onClose={() => setModal(null)} onDone={done} />}
    </Page>
  );
}
