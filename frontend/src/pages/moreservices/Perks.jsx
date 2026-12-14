import React, { useCallback, useEffect, useState } from 'react';
import { Gift, Plus, Loader2, Check, X, Pencil, Inbox, Sparkles, Info, Undo2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, Avatar, btnPrimary, btnGhost, seg } from '../../components/page/Kit';
import Modal, { Field, inputCls, areaCls, errMsg, fmtDate } from '../../components/page/Modal';

/* Perks & benefits — what the company offers beyond salary, and a way to ask for it. */

const CATS = ['General', 'Health', 'Food', 'Travel', 'Learning', 'Family', 'Fitness', 'Shopping'];
const ST = { requested: ['Waiting for HR', 'bg-[#fdf4e3] text-[#a06a0a]'], approved: ['Approved', 'bg-[#e8f5ec] text-[#2f8f4e]'], rejected: ['Declined', 'bg-[#fdeeee] text-[#b84a4a]'], fulfilled: ['Used', 'bg-[#eeeef4] text-[#6b6b7b]'] };
const Pill = ({ s }) => <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-[11px] font-semibold ${ST[s][1]}`}>{ST[s][0]}</span>;

function PerkForm({ perk, onClose, onDone }) {
  const [f, setF] = useState({ title: perk?.title || '', category: perk?.category || 'General', partner: perk?.partner || '', description: perk?.description || '', howTo: perk?.howTo || '', needsApproval: perk ? perk.needsApproval : true, validTill: perk?.validTill || '', active: perk ? perk.active : true });
  const [busy, setBusy] = useState(false); const set = (k, v) => setF(s => ({ ...s, [k]: v }));
  const save = async () => { setBusy(true); try { const r = perk ? await api.patch(`/perks/${perk._id}`, f) : await api.post('/perks', f); toast.success(r.data.message); onDone(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); } };
  return (
    <Modal wide title={perk ? 'Edit perk' : 'Add a perk'} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={save} disabled={busy || !f.title.trim()} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button></>}>
      <Field label="Title"><input value={f.title} onChange={e => set('title', e.target.value)} maxLength={160} className={inputCls} autoFocus placeholder="e.g. Gym membership" /></Field>
      <div className="grid sm:grid-cols-3 gap-3">
        <Field label="Category"><input list="pc" value={f.category} onChange={e => set('category', e.target.value)} className={inputCls} /><datalist id="pc">{CATS.map(c => <option key={c} value={c} />)}</datalist></Field>
        <Field label="Partner" hint="(optional)"><input value={f.partner} onChange={e => set('partner', e.target.value)} className={inputCls} /></Field>
        <Field label="Valid till" hint="(optional)"><input type="date" value={f.validTill} onChange={e => set('validTill', e.target.value)} className={inputCls} /></Field>
      </div>
      <Field label="What it is"><textarea rows={3} value={f.description} onChange={e => set('description', e.target.value)} className={areaCls} maxLength={2000} /></Field>
      <Field label="How to use it" hint="(shown once it’s approved)"><textarea rows={2} value={f.howTo} onChange={e => set('howTo', e.target.value)} className={areaCls} maxLength={2000} placeholder="Coupon code, link, who to contact…" /></Field>
      <div className="flex flex-wrap gap-5">
        <label className="flex items-center gap-2 text-[13px] text-[#2d2a45]"><input type="checkbox" checked={f.needsApproval} onChange={e => set('needsApproval', e.target.checked)} className="w-4 h-4 accent-[#5b3fd0]" /> HR approves each request</label>
        {perk && <label className="flex items-center gap-2 text-[13px] text-[#2d2a45]"><input type="checkbox" checked={f.active} onChange={e => set('active', e.target.checked)} className="w-4 h-4 accent-[#5b3fd0]" /> Visible to employees</label>}
      </div>
    </Modal>
  );
}

function Ask({ perk, onClose, onDone }) {
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { const r = await api.post(`/perks/${perk._id}/request`, { note }); toast.success(r.data.message); onDone(); } catch (e) { toast.error(errMsg(e, 'Could not send')); } finally { setBusy(false); } };
  return (
    <Modal title={perk.needsApproval ? 'Request this perk' : 'Get this perk'} sub={perk.title} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {perk.needsApproval ? 'Send request' : 'Get it'}</button></>}>
      {perk.description && <p className="text-[13.5px] text-[#4a4a5a]">{perk.description}</p>}
      <Field label="Anything HR should know?" hint="(optional)"><textarea rows={3} value={note} onChange={e => setNote(e.target.value)} className={areaCls} maxLength={500} /></Field>
    </Modal>
  );
}

function Decide({ r, onClose, onDone }) {
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const go = async (status) => { setBusy(true); try { const x = await api.patch(`/perks/requests/${r._id}`, { status, note }); toast.success(x.data.message); onDone(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); } };
  return (
    <Modal title={r.perkTitle} sub={`${r.employee.firstName} ${r.employee.lastName} · ${r.employee.department || ''}`} onClose={onClose}
      footer={<><button onClick={() => go('rejected')} disabled={busy || !note.trim()} title={note.trim() ? '' : 'Write a reason first'} className="h-10 px-4 rounded-xl border border-[#f0c9c9] text-[13px] font-semibold text-[#b84a4a] hover:bg-[#fdeeee] disabled:opacity-40">Decline</button><button onClick={() => go('approved')} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Approve</button></>}>
      {r.note && <p className="text-[13.5px] text-[#2d2a45] bg-[#f6f7fa] rounded-xl p-3">“{r.note}”</p>}
      <Field label="Message to them" hint="(required to decline)"><textarea rows={3} value={note} onChange={e => setNote(e.target.value)} className={areaCls} maxLength={500} /></Field>
    </Modal>
  );
}

export default function Perks() {
  const { user } = useAuth(); const hr = isFullAccess(user);
  const [tab, setTab] = useState('perks'); const [list, setList] = useState(null); const [reqs, setReqs] = useState(null); const [modal, setModal] = useState(null); const [cat, setCat] = useState('all');
  const load = useCallback(() => {
    api.get('/perks', { params: hr ? { all: 1 } : {} }).then(r => setList(r.data.data || [])).catch(() => { setList([]); toast.error('Could not load perks'); });
    if (hr) api.get('/perks/requests').then(r => setReqs(r.data.data || [])).catch(() => setReqs([]));
  }, [hr]);
  useEffect(() => { load(); }, [load]);
  const done = () => { setModal(null); load(); };
  const waiting = (reqs || []).filter(r => r.status === 'requested').length;
  const cats = [...new Set((list || []).filter(p => p.active).map(p => p.category))];
  const shown = (list || []).filter(p => tab === 'manage' ? true : p.active && (cat === 'all' || p.category === cat));
  const withdraw = async (p) => { try { const r = await api.post(`/perks/requests/${p.requestId}/withdraw`); toast.success(r.data.message); load(); } catch (e) { toast.error(errMsg(e, 'Could not withdraw')); } };

  return (
    <Page>
      <PageHeader eyebrow="Services" title="Perks & benefits" subtitle="What the company offers beyond your salary — and how to use it."
        actions={hr && <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]">{[['perks', 'Perks'], ['inbox', `Requests${waiting ? ` (${waiting})` : ''}`], ['manage', 'Manage']].map(([k, l]) => <button key={k} className={seg(tab === k)} onClick={() => setTab(k)}>{l}</button>)}</div>} />

      {list === null ? <div className="p-16 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div> : <>
        {tab === 'perks' && (<>
          {cats.length > 1 && <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6] overflow-x-auto max-w-full">{['all', ...cats].map(c => <button key={c} className={seg(cat === c)} onClick={() => setCat(c)}>{c === 'all' ? 'All' : c}</button>)}</div>}
          {shown.length === 0 ? <Panel><Empty icon={Gift} title="No perks yet" text={hr ? 'Add the first one from Manage.' : 'HR hasn’t added any perks yet.'} /></Panel> :
            <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{shown.map((p, i) => {
              const open = ['requested', 'approved'].includes(p.myStatus);
              return (
                <div key={p._id} className="rounded-2xl bg-white border border-[#ececf2] p-5 flex flex-col hover:border-[#cfcfe0] transition-colors" style={{ animation: `obUp .4s ${Math.min(i, 8) * 40}ms both` }}>
                  <div className="flex items-start gap-3"><span className="w-10 h-10 rounded-xl bg-[#f4eefb] text-[#6b4ba8] flex items-center justify-center shrink-0"><Gift size={18} /></span>
                    <div className="min-w-0 mr-auto"><p className="text-[14px] font-semibold text-[#17113d]">{p.title}</p><p className="text-[12px] text-[#8a8a98]">{p.category}{p.partner ? ` · ${p.partner}` : ''}{p.validTill ? ` · till ${fmtDate(p.validTill)}` : ''}</p></div></div>
                  {p.description && <p className="text-[12.5px] text-[#6b6b7b] mt-3 line-clamp-3">{p.description}</p>}
                  {p.myStatus === 'approved' && p.howTo && <div className="mt-3 p-3 rounded-xl bg-[#e8f5ec] text-[12.5px] text-[#1f5a35] flex gap-2"><Info size={14} className="shrink-0 mt-0.5" /><span><b>How to use:</b> {p.howTo}</span></div>}
                  {p.myStatus === 'rejected' && p.decisionNote && <p className="mt-3 text-[12.5px] text-[#b84a4a]">HR: {p.decisionNote}</p>}
                  <div className="mt-auto pt-4 flex items-center gap-2">
                    {p.myStatus && <Pill s={p.myStatus} />}
                    {p.myStatus === 'requested' && <button onClick={() => withdraw(p)} className="text-[12px] font-semibold text-[#8a8a98] hover:text-[#b84a4a] flex items-center gap-1"><Undo2 size={12} /> Withdraw</button>}
                    {!open && <button onClick={() => setModal({ t: 'ask', p })} className="ml-auto h-8 px-3 rounded-lg bg-[#2a2260] text-white text-[12.5px] font-semibold hover:bg-[#1f184d]">{p.myStatus ? 'Ask again' : p.needsApproval ? 'Request' : 'Get it'}</button>}
                  </div>
                </div>); })}</div>}
        </>)}

        {tab === 'inbox' && hr && (
          <Panel title="Requests" subtitle="Approve or decline — they’re told either way.">
            {(reqs || []).length === 0 ? <Empty icon={Inbox} tone="green" title="No requests" text="Nothing has been requested yet." /> :
              <ul className="divide-y divide-[#f0f0f5]">{reqs.map(r => (
                <li key={r._id} className="flex flex-wrap items-center gap-3 px-5 py-3.5"><Avatar first={r.employee.firstName} last={r.employee.lastName} photo={r.employee.photoUrl} size={34} />
                  <div className="mr-auto min-w-0 basis-[200px]"><p className="text-[13.5px] font-semibold text-[#17113d] truncate">{r.perkTitle}</p><p className="text-[12px] text-[#8a8a98] truncate">{r.employee.firstName} {r.employee.lastName} · {fmtDate(r.createdAt)}</p></div>
                  <Pill s={r.status} />
                  {r.status === 'requested' && <button onClick={() => setModal({ t: 'decide', r })} className="h-8 px-3 rounded-lg bg-[#2a2260] text-white text-[12.5px] font-semibold hover:bg-[#1f184d]">Review</button>}
                  {r.status === 'approved' && <button onClick={async () => { try { await api.patch(`/perks/requests/${r._id}`, { status: 'fulfilled' }); toast.success('Marked used'); load(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } }} className="h-8 px-3 rounded-lg border border-[#e2e2ea] text-[12.5px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8]">Mark used</button>}
                </li>))}</ul>}
          </Panel>)}

        {tab === 'manage' && hr && (
          <Panel title="All perks" right={<button onClick={() => setModal({ t: 'form' })} className={btnPrimary}><Plus size={14} /> Add perk</button>}>
            {list.length === 0 ? <Empty icon={Sparkles} title="No perks yet" text="Add the first one." /> :
              <ul className="divide-y divide-[#f0f0f5]">{list.map(p => (
                <li key={p._id} className="flex items-center gap-3 px-5 py-3.5"><span className="w-9 h-9 rounded-xl bg-[#f4eefb] text-[#6b4ba8] flex items-center justify-center"><Gift size={16} /></span>
                  <div className="mr-auto min-w-0"><p className="text-[13.5px] font-semibold text-[#17113d] truncate">{p.title}{!p.active && <span className="ml-2 text-[11px] text-[#9a9aa8]">hidden</span>}</p><p className="text-[12px] text-[#8a8a98]">{p.category} · {p.needsApproval ? 'needs approval' : 'instant'}</p></div>
                  <button onClick={() => setModal({ t: 'form', p })} className="h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#6b6b7b] hover:bg-[#f4f4f8] flex items-center gap-1"><Pencil size={12} /> Edit</button></li>))}</ul>}
          </Panel>)}
      </>}

      {modal?.t === 'form' && <PerkForm perk={modal.p} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'ask' && <Ask perk={modal.p} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'decide' && <Decide r={modal.r} onClose={() => setModal(null)} onDone={done} />}
    </Page>
  );
}
