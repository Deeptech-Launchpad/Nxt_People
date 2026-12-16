import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { GraduationCap, Plus, Loader2, Check, ExternalLink, Clock, Pencil, UserPlus, Users, Star, AlertTriangle, Award, BookOpen } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, Avatar, btnPrimary, btnGhost, seg } from '../../components/page/Kit';
import Modal, { Field, inputCls, areaCls, errMsg, fmtDate } from '../../components/page/Modal';
import PeoplePicker from '../../components/page/PeoplePicker';

/* Learning — what you have been asked to learn, what you chose to learn, and a
 * catalogue to pick from. HR adds courses and assigns them (with a due date). */

const CATS = ['General', 'Compliance', 'Technical', 'Leadership', 'Soft skills', 'Product', 'Safety'];
const today = () => new Date().toISOString().slice(0, 10);
const overdue = (c) => c.dueDate && c.myStatus !== 'completed' && c.dueDate < today();

function CourseForm({ course, onClose, onDone }) {
  const [f, setF] = useState({ title: course?.title || '', provider: course?.provider || '', category: course?.category || 'General', description: course?.description || '', url: course?.url || '', durationHours: course?.durationHours ?? '', mandatory: !!course?.mandatory, active: course ? course.active : true });
  const [busy, setBusy] = useState(false); const set = (k, v) => setF(s => ({ ...s, [k]: v }));
  const save = async () => { setBusy(true); try { const r = course ? await api.patch(`/learning/courses/${course._id}`, f) : await api.post('/learning/courses', f); toast.success(r.data.message); onDone(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); } };
  return (
    <Modal wide title={course ? 'Edit course' : 'Add a course'} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={save} disabled={busy || !f.title.trim()} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button></>}>
      <Field label="Title"><input value={f.title} onChange={e => set('title', e.target.value)} maxLength={160} className={inputCls} autoFocus /></Field>
      <div className="grid sm:grid-cols-3 gap-3">
        <Field label="Category"><input list="lc" value={f.category} onChange={e => set('category', e.target.value)} className={inputCls} /><datalist id="lc">{CATS.map(c => <option key={c} value={c} />)}</datalist></Field>
        <Field label="Provider" hint="(optional)"><input value={f.provider} onChange={e => set('provider', e.target.value)} className={inputCls} placeholder="Coursera, internal…" /></Field>
        <Field label="Hours" hint="(optional)"><input type="number" min={0} step="0.5" value={f.durationHours} onChange={e => set('durationHours', e.target.value)} className={inputCls} /></Field>
      </div>
      <Field label="Link" hint="(where people take the course)"><input value={f.url} onChange={e => set('url', e.target.value)} className={inputCls} placeholder="https://…" /></Field>
      <Field label="About"><textarea rows={3} value={f.description} onChange={e => set('description', e.target.value)} className={areaCls} maxLength={2000} /></Field>
      <div className="flex flex-wrap gap-5">
        <label className="flex items-center gap-2 text-[13px] text-[#2d2a45]"><input type="checkbox" checked={f.mandatory} onChange={e => set('mandatory', e.target.checked)} className="w-4 h-4 accent-[#5b3fd0]" /> Mandatory</label>
        {course && <label className="flex items-center gap-2 text-[13px] text-[#2d2a45]"><input type="checkbox" checked={f.active} onChange={e => set('active', e.target.checked)} className="w-4 h-4 accent-[#5b3fd0]" /> Visible in the catalogue</label>}
      </div>
    </Modal>
  );
}

function Assign({ course, onClose, onDone }) {
  const [who, setWho] = useState({ all: false, ids: [] }); const [due, setDue] = useState(''); const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { const r = await api.post(`/learning/courses/${course._id}/assign`, { all: who.all, employeeIds: who.ids, dueDate: due || undefined }); toast.success(r.data.message); onDone(); } catch (e) { toast.error(errMsg(e, 'Could not assign')); } finally { setBusy(false); } };
  return (
    <Modal title="Assign course" sub={course.title} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy || (!who.all && !who.ids.length)} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <UserPlus size={14} />} Assign</button></>}>
      <PeoplePicker value={who} onChange={setWho} />
      <Field label="Finish by" hint="(optional)"><input type="date" min={today()} value={due} onChange={e => setDue(e.target.value)} className={inputCls} /></Field>
      <p className="text-[12.5px] text-[#8a8a98]">They get a notification. People already on the course are left as they are.</p>
    </Modal>
  );
}

function People({ course, onClose }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { api.get(`/learning/courses/${course._id}/people`).then(r => setRows(r.data.data)).catch(() => { toast.error('Could not load'); onClose(); }); }, [course._id]); // eslint-disable-line
  return (
    <Modal wide title="Who is taking this" sub={course.title} onClose={onClose}>
      {rows === null ? <div className="p-8 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div> : rows.length === 0 ? <p className="text-[13.5px] text-[#8a8a98] py-6 text-center">Nobody yet.</p> :
        <ul className="divide-y divide-[#f0f0f5]">{rows.map(x => (
          <li key={x._id} className="flex items-center gap-3 py-2.5"><Avatar first={x.firstName} last={x.lastName} photo={x.photoUrl} size={32} />
            <div className="mr-auto min-w-0"><p className="text-[13.5px] font-semibold text-[#17113d] truncate">{x.firstName} {x.lastName}</p><p className="text-[12px] text-[#8a8a98] truncate">{x.department || '—'}{x.dueDate ? ` · due ${fmtDate(x.dueDate)}` : ''}</p></div>
            <div className="w-28"><div className="h-1.5 rounded-full bg-[#eeeef4] overflow-hidden"><div className="h-full rounded-full bg-[#2f8f4e]" style={{ width: `${x.progress}%` }} /></div></div>
            <span className={`text-[12px] font-semibold w-20 text-right ${x.status === 'completed' ? 'text-[#2f8f4e]' : 'text-[#8a8a98]'}`}>{x.status === 'completed' ? 'Completed' : `${x.progress}%`}</span></li>))}</ul>}
    </Modal>
  );
}

function Mine({ c, onChanged }) {
  const [p, setP] = useState(c.myProgress); const [busy, setBusy] = useState(false);
  useEffect(() => setP(c.myProgress), [c.myProgress]);
  const save = async (val) => { setBusy(true); try { const r = await api.patch(`/learning/enrollments/${c.enrollmentId}`, { progress: val }); toast.success(r.data.message); onChanged(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); } };
  const done = c.myStatus === 'completed'; const late = overdue(c);
  return (
    <div className={`rounded-2xl bg-white border p-5 ${late ? 'border-[#f0c9c9]' : 'border-[#ececf2]'}`}>
      <div className="flex items-start gap-3">
        <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${done ? 'bg-[#e8f5ec] text-[#2f8f4e]' : 'bg-[#ecebf6] text-[#2a2260]'}`}>{done ? <Award size={18} /> : <GraduationCap size={18} />}</span>
        <div className="mr-auto min-w-0"><p className="text-[14px] font-semibold text-[#17113d]">{c.title}</p>
          <p className="text-[12px] text-[#8a8a98]">{c.category}{c.provider ? ` · ${c.provider}` : ''}{c.durationHours ? ` · ${c.durationHours}h` : ''}</p></div>
        {c.mandatory && <span className="h-6 px-2.5 rounded-full text-[11px] font-semibold bg-[#fdeeee] text-[#b84a4a] inline-flex items-center">Mandatory</span>}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <div className="flex-1 h-2 rounded-full bg-[#eeeef4] overflow-hidden"><div className={`h-full rounded-full transition-all ${done ? 'bg-[#2f8f4e]' : 'bg-[#5b3fd0]'}`} style={{ width: `${done ? 100 : p}%` }} /></div>
        <span className="text-[12.5px] font-semibold text-[#17113d] w-10 text-right">{done ? '100%' : `${p}%`}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {c.dueDate && !done && <span className={`text-[12px] font-semibold flex items-center gap-1 ${late ? 'text-[#c43b3b]' : 'text-[#8a8a98]'}`}>{late ? <AlertTriangle size={12} /> : <Clock size={12} />} {late ? 'Overdue — was due ' : 'Due '}{fmtDate(c.dueDate)}</span>}
        {done && <span className="text-[12px] text-[#2f8f4e] font-semibold">Completed {fmtDate(c.completedAt)}</span>}
        {c.url && <a href={c.url} target="_blank" rel="noopener noreferrer" className="ml-auto text-[12.5px] font-semibold text-[#5b3fd0] hover:underline inline-flex items-center gap-1">Open course <ExternalLink size={12} /></a>}
      </div>
      {!done && (
        <div className="mt-3 pt-3 border-t border-[#f0f0f5] flex items-center gap-3">
          <input type="range" min={0} max={100} step={5} value={p} onChange={e => setP(+e.target.value)} aria-label="Progress" className="flex-1 accent-[#5b3fd0]" />
          <button onClick={() => save(p)} disabled={busy || p === c.myProgress} className="h-8 px-3 rounded-lg border border-[#e2e2ea] text-[12px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] disabled:opacity-40">Save</button>
          <button onClick={() => save(100)} disabled={busy} className="h-8 px-3 rounded-lg bg-[#2f8f4e] text-white text-[12px] font-semibold hover:bg-[#287a43] flex items-center gap-1"><Check size={12} /> I finished</button>
        </div>)}
    </div>
  );
}

export default function Learning() {
  const { user } = useAuth(); const hr = isFullAccess(user);
  const [tab, setTab] = useState('mine'); const [all, setAll] = useState(null); const [cat, setCat] = useState('all'); const [modal, setModal] = useState(null);
  const load = useCallback(() => api.get('/learning/courses', { params: hr ? { all: 1 } : {} }).then(r => setAll(r.data.data || [])).catch(() => { setAll([]); toast.error('Could not load courses'); }), [hr]);
  useEffect(() => { load(); }, [load]);
  const mine = (all || []).filter(c => c.enrollmentId);
  const open = mine.filter(c => c.myStatus !== 'completed').sort((a, b) => (a.dueDate || '9') < (b.dueDate || '9') ? -1 : 1), finished = mine.filter(c => c.myStatus === 'completed');
  const catalog = (all || []).filter(c => c.active && (cat === 'all' || c.category === cat));
  const cats = useMemo(() => [...new Set((all || []).filter(c => c.active).map(c => c.category))], [all]);
  const enroll = async (c) => { try { const r = await api.post(`/learning/courses/${c._id}/enroll`); toast.success(r.data.message); load(); setTab('mine'); } catch (e) { toast.error(errMsg(e, 'Could not join')); } };
  const done = () => { setModal(null); load(); };

  return (
    <Page>
      <PageHeader eyebrow="Services" title="Learning" subtitle="Courses you’ve been asked to take, and ones you can pick up on your own."
        actions={<div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]">{[['mine', `My learning${open.length ? ` (${open.length})` : ''}`], ['catalog', 'Catalogue'], ...(hr ? [['manage', 'Manage']] : [])].map(([k, l]) => <button key={k} className={seg(tab === k)} onClick={() => setTab(k)}>{l}</button>)}</div>} />

      {all === null ? <div className="p-16 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div> : <>
        {tab === 'mine' && (<>
          <div className="grid grid-cols-3 gap-3">
            {[['To do', open.length, '#ecebf6', '#2a2260', BookOpen], ['Overdue', mine.filter(overdue).length, '#fdeeee', '#b84a4a', AlertTriangle], ['Completed', finished.length, '#e8f5ec', '#2f8f4e', Award]].map(([l, n, bg, fg, I]) => (
              <div key={l} className="rounded-2xl bg-white border border-[#ececf2] p-4 flex items-center gap-3"><span className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: bg, color: fg }}><I size={18} /></span><div><p className="text-[22px] font-semibold leading-none text-[#17113d]">{n}</p><p className="text-[12px] text-[#8a8a98] mt-1">{l}</p></div></div>))}
          </div>
          {mine.length === 0 ? <Panel><Empty icon={GraduationCap} title="Nothing on your list" text="Browse the catalogue and join a course, or wait for HR to assign one." action={<button onClick={() => setTab('catalog')} className={btnPrimary}>Browse courses</button>} /></Panel> : <>
            <div className="grid md:grid-cols-2 gap-4">{open.map(c => <Mine key={c._id} c={c} onChanged={load} />)}</div>
            {finished.length > 0 && <><h2 className="text-[12px] font-bold uppercase tracking-wider text-[#9a9aa8]">Completed</h2><div className="grid md:grid-cols-2 gap-4">{finished.map(c => <Mine key={c._id} c={c} onChanged={load} />)}</div></>}</>}
        </>)}

        {tab === 'catalog' && (<>
          <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6] overflow-x-auto max-w-full">{['all', ...cats].map(c => <button key={c} className={seg(cat === c)} onClick={() => setCat(c)}>{c === 'all' ? 'All' : c}</button>)}</div>
          {catalog.length === 0 ? <Panel><Empty icon={GraduationCap} title="No courses yet" text={hr ? 'Add one from the Manage tab.' : 'HR hasn’t added courses yet.'} /></Panel> :
            <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{catalog.map((c, i) => (
              <div key={c._id} className="rounded-2xl bg-white border border-[#ececf2] p-5 flex flex-col hover:border-[#cfcfe0] transition-colors" style={{ animation: `obUp .4s ${Math.min(i, 8) * 40}ms both` }}>
                <div className="flex items-start gap-3"><span className="w-10 h-10 rounded-xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center shrink-0"><GraduationCap size={18} /></span>
                  <div className="min-w-0 mr-auto"><p className="text-[14px] font-semibold text-[#17113d]">{c.title}</p><p className="text-[12px] text-[#8a8a98]">{c.category}{c.provider ? ` · ${c.provider}` : ''}{c.durationHours ? ` · ${c.durationHours}h` : ''}</p></div></div>
                {c.description && <p className="text-[12.5px] text-[#6b6b7b] mt-3 line-clamp-3">{c.description}</p>}
                <div className="mt-auto pt-4 flex items-center gap-2"><span className="text-[12px] text-[#8a8a98]">{c.enrolled} taking it</span>
                  {c.enrollmentId ? <span className="ml-auto text-[12.5px] font-semibold text-[#2f8f4e] flex items-center gap-1"><Check size={13} /> {c.myStatus === 'completed' ? 'Completed' : 'On your list'}</span> : <button onClick={() => enroll(c)} className="ml-auto h-8 px-3 rounded-lg bg-[#2a2260] text-white text-[12.5px] font-semibold hover:bg-[#1f184d]">Join</button>}</div>
              </div>))}</div>}
        </>)}

        {tab === 'manage' && hr && (
          <Panel title="All courses" subtitle="Add courses, assign them, and see who has finished." right={<button onClick={() => setModal({ t: 'form' })} className={btnPrimary}><Plus size={14} /> Add course</button>}>
            {all.length === 0 ? <Empty icon={GraduationCap} title="No courses yet" text="Add the first one." /> :
              <ul className="divide-y divide-[#f0f0f5]">{all.map(c => (
                <li key={c._id} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                  <div className="mr-auto min-w-0 basis-[220px]"><p className="text-[13.5px] font-semibold text-[#17113d] truncate">{c.title}{!c.active && <span className="ml-2 text-[11px] font-semibold text-[#9a9aa8]">hidden</span>}{c.mandatory && <span className="ml-2 text-[11px] font-semibold text-[#b84a4a]">mandatory</span>}</p>
                    <p className="text-[12px] text-[#8a8a98]">{c.category} · {c.completed} of {c.enrolled} completed</p></div>
                  <button onClick={() => setModal({ t: 'people', c })} className="h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#6b6b7b] hover:bg-[#f4f4f8] flex items-center gap-1"><Users size={12} /> Progress</button>
                  <button onClick={() => setModal({ t: 'assign', c })} disabled={!c.active} className="h-8 px-2.5 rounded-lg text-[12px] font-semibold text-[#2f8f4e] hover:bg-[#e8f5ec] flex items-center gap-1 disabled:opacity-40"><UserPlus size={12} /> Assign</button>
                  <button onClick={() => setModal({ t: 'form', c })} className="h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#6b6b7b] hover:bg-[#f4f4f8] flex items-center gap-1"><Pencil size={12} /> Edit</button>
                </li>))}</ul>}
          </Panel>)}
      </>}

      {modal?.t === 'form' && <CourseForm course={modal.c} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'assign' && <Assign course={modal.c} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'people' && <People course={modal.c} onClose={() => setModal(null)} />}
    </Page>
  );
}
