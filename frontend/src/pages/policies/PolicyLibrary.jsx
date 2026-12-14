import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { BookOpen, CheckCircle2, Plus, Search, X, Loader2, Send, Pencil, Archive, Users, Bell, FileText, RefreshCw, ArrowDown, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, Avatar, btnPrimary, btnGhost, seg } from '../../components/page/Kit';
import { askConfirm } from '../../utils/confirm';

/* Policy library — policies HR writes and publishes. Everyone reads them here and
 * accepts them (read to the end, tick, accept); HR sees who still hasn't. */

const errMsg = (e, f) => e?.response?.data?.message || f;
const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const inputCls = 'w-full h-10 px-3 rounded-xl border border-[#e2e2ea] text-[13.5px] bg-white outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10';
const areaCls = 'w-full p-3 rounded-xl border border-[#e2e2ea] text-[13.5px] bg-white outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10';
const CATS = ['General', 'Conduct', 'Leave & attendance', 'IT & security', 'Health & safety', 'Travel & expenses', 'Data privacy'];

function Modal({ title, sub, onClose, children, footer, wide }) {
  useEffect(() => { const h = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[9000] bg-[#17113d]/40 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? 'max-w-[760px]' : 'max-w-[520px]'} max-h-[90vh] flex flex-col bg-white rounded-3xl shadow-2xl overflow-hidden`} onClick={e => e.stopPropagation()}>
        <div className="px-6 pt-5 pb-3 flex items-start gap-3">
          <div className="mr-auto min-w-0"><h2 className="text-[18px] font-semibold text-[#17113d]">{title}</h2>{sub && <div className="text-[12.5px] text-[#8a8a98] mt-0.5">{sub}</div>}</div>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b] shrink-0"><X size={16} /></button>
        </div>
        {children}
        {footer && <div className="px-6 py-4 flex items-center justify-end gap-2 border-t border-[#efeff4]">{footer}</div>}
      </div>
    </div>, document.body);
}

/* "# Heading" and "- bullet" lines get light formatting; everything else is text. */
function PolicyText({ text }) {
  return (
    <div className="space-y-2 text-[14px] leading-relaxed text-[#2d2a45]">
      {String(text).split('\n').map((l, i) => {
        if (/^#{1,3}\s/.test(l)) return <h3 key={i} className="text-[15px] font-semibold text-[#17113d] pt-2">{l.replace(/^#{1,3}\s/, '')}</h3>;
        if (/^[-*]\s/.test(l)) return <p key={i} className="pl-4 relative before:content-[''] before:absolute before:left-0 before:top-[9px] before:w-1.5 before:h-1.5 before:rounded-full before:bg-[#5b3fd0]">{l.replace(/^[-*]\s/, '')}</p>;
        return l.trim() ? <p key={i}>{l}</p> : null;
      })}
    </div>
  );
}

function Reader({ p, onClose, onAccepted }) {
  const box = useRef(null); const [end, setEnd] = useState(false); const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false);
  const check = useCallback(() => { const el = box.current; if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 24) setEnd(true); }, []);
  useEffect(() => { check(); }, [check, p]);
  const accept = async () => {
    setBusy(true);
    try { await api.post(`/policy-library/${p._id}/accept`); toast.success('Recorded — thank you'); onAccepted(); }
    catch (e) { toast.error(errMsg(e, 'Could not record')); } finally { setBusy(false); }
  };
  const needs = p.status === 'published' && p.requiresAck && !p.accepted;
  return (
    <Modal wide onClose={onClose} title={p.title}
      sub={<span>{p.category} · Version {p.version}{p.effectiveDate ? ` · Effective ${fmt(p.effectiveDate)}` : ''}{p.status !== 'published' ? ` · ${p.status}` : ''}</span>}
      footer={needs ? (<>
        {!end && <span className="mr-auto text-[12.5px] text-[#8a8a98] flex items-center gap-1.5"><ArrowDown size={13} /> Read to the end to accept</span>}
        {end && <label className="mr-auto flex items-center gap-2 text-[13px] text-[#2d2a45]"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} className="w-4 h-4 accent-[#5b3fd0]" /> I have read and understood this policy</label>}
        <button onClick={onClose} className={btnGhost}>Later</button>
        <button onClick={accept} disabled={!end || !ok || busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Accept</button>
      </>) : (p.accepted ? <span className="mr-auto text-[12.5px] text-[#2f8f4e] font-semibold flex items-center gap-1.5"><CheckCircle2 size={14} /> You accepted this on {fmt(p.acceptedAt)}</span> : null)}>
      <div ref={box} onScroll={check} className="px-6 pb-5 overflow-y-auto max-h-[58vh]">
        {p.summary && <p className="text-[13.5px] text-[#6b6b7b] bg-[#f6f7fa] rounded-xl px-4 py-3 mb-3">{p.summary}</p>}
        <PolicyText text={p.body} />
      </div>
    </Modal>
  );
}

function Editor({ p, onClose, onDone }) {
  const [f, setF] = useState({ title: p?.title || '', category: p?.category || 'General', summary: p?.summary || '', body: p?.body || '', requiresAck: p ? p.requiresAck : true, effectiveDate: p?.effectiveDate || '', newVersion: false });
  const [busy, setBusy] = useState(false); const set = (k, v) => setF(s => ({ ...s, [k]: v }));
  const live = p?.status === 'published';
  const save = async () => {
    setBusy(true);
    try {
      const r = p ? await api.patch(`/policy-library/${p._id}`, f) : await api.post('/policy-library', f);
      toast.success(r.data.message); onDone();
    } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Modal wide onClose={onClose} title={p ? 'Edit policy' : 'New policy'} sub="Employees see it only once you publish."
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={save} disabled={busy || !f.title.trim() || f.body.trim().length < 20} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {p ? 'Save' : 'Save draft'}</button></>}>
      <div className="px-6 pb-4 space-y-3 overflow-y-auto">
        <input value={f.title} onChange={e => set('title', e.target.value)} maxLength={160} placeholder="Policy title" aria-label="Title" className={inputCls} autoFocus />
        <div className="grid sm:grid-cols-2 gap-3">
          <div><input list="pl-cats" value={f.category} onChange={e => set('category', e.target.value)} placeholder="Category" aria-label="Category" className={inputCls} /><datalist id="pl-cats">{CATS.map(c => <option key={c} value={c} />)}</datalist></div>
          <input type="date" value={f.effectiveDate} onChange={e => set('effectiveDate', e.target.value)} aria-label="Effective date" className={inputCls} />
        </div>
        <input value={f.summary} onChange={e => set('summary', e.target.value)} maxLength={300} placeholder="One-line summary (shown on the card)" aria-label="Summary" className={inputCls} />
        <textarea value={f.body} onChange={e => set('body', e.target.value)} rows={12} aria-label="Policy text" className={`${areaCls} resize-y font-[inherit]`} placeholder={'Write the policy.\n\n# Use a line starting with # for a heading\n- and a line starting with - for a bullet'} />
        <label className="flex items-center gap-2 text-[13px] text-[#2d2a45]"><input type="checkbox" checked={f.requiresAck} onChange={e => set('requiresAck', e.target.checked)} className="w-4 h-4 accent-[#5b3fd0]" /> Everyone must read and accept this</label>
        {live && <label className="flex items-start gap-2 text-[13px] text-[#2d2a45] p-3 rounded-xl bg-[#fdf4e3]"><input type="checkbox" checked={f.newVersion} onChange={e => set('newVersion', e.target.checked)} className="w-4 h-4 mt-0.5 accent-[#a06a0a]" /><span><b>This is a significant change.</b> Publish it as version {p.version + 1} and ask everyone to accept it again.</span></label>}
      </div>
    </Modal>
  );
}

function Status({ p, onClose }) {
  const [d, setD] = useState(null); const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get(`/policy-library/${p._id}/status`).then(r => setD(r.data.data)).catch(() => { toast.error('Could not load'); onClose(); }), [p._id]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  const remind = async () => { setBusy(true); try { const r = await api.post(`/policy-library/${p._id}/remind`); toast.success(r.data.message); } catch (e) { toast.error(errMsg(e, 'Could not send')); } finally { setBusy(false); } };
  if (!d) return null;
  const pct = d.total ? Math.round(d.accepted / d.total * 100) : 0; const pending = d.total - d.accepted;
  return (
    <Modal wide onClose={onClose} title={`Who accepted: ${d.policy.title}`} sub={`Version ${d.policy.version}`}
      footer={<><span className="mr-auto text-[12.5px] text-[#8a8a98]">{d.accepted} of {d.total} active people</span><button onClick={remind} disabled={busy || pending === 0} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Bell size={14} />} Remind {pending} {pending === 1 ? 'person' : 'people'}</button></>}>
      <div className="px-6 pb-4 overflow-y-auto">
        <div className="h-2.5 rounded-full bg-[#eeeef4] overflow-hidden mb-4"><div className="h-full rounded-full bg-[#2f8f4e] transition-all" style={{ width: `${pct}%` }} /></div>
        <ul className="divide-y divide-[#f0f0f5]">
          {d.people.map(x => (
            <li key={x._id} className="flex items-center gap-3 py-2.5">
              <Avatar first={x.firstName} last={x.lastName} photo={x.photoUrl} size={32} />
              <div className="mr-auto min-w-0"><p className="text-[13.5px] font-semibold text-[#17113d] truncate">{x.firstName} {x.lastName}</p><p className="text-[12px] text-[#8a8a98] truncate">{x.department || x.employeeId}</p></div>
              {x.acceptedAt ? <span className="text-[12px] text-[#2f8f4e] font-semibold flex items-center gap-1"><CheckCircle2 size={13} />{fmt(x.acceptedAt)}</span> : <span className="text-[12px] text-[#a06a0a] font-semibold">Pending</span>}
            </li>))}
        </ul>
      </div>
    </Modal>
  );
}

function Card({ p, hr, i, onOpen, onEdit, onStatus, onPublish, onArchive }) {
  const state = p.status !== 'published' ? [p.status === 'draft' ? 'Draft' : 'Archived', 'bg-[#eeeef4] text-[#6b6b7b]']
    : !p.requiresAck ? ['For reference', 'bg-[#e6f6fc] text-[#1b7fa6]']
    : p.accepted ? ['Accepted', 'bg-[#e8f5ec] text-[#2f8f4e]']
    : [p.acceptedOlder ? 'Updated — accept again' : 'Needs your acceptance', 'bg-[#fdf4e3] text-[#a06a0a]'];
  return (
    <div className="rounded-2xl bg-white border border-[#ececf2] p-5 flex flex-col hover:border-[#cfcfe0] transition-colors" style={{ animation: `obUp .4s ${Math.min(i, 8) * 40}ms cubic-bezier(.2,.8,.2,1) both` }}>
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center shrink-0"><FileText size={18} /></span>
        <div className="min-w-0 mr-auto"><p className="text-[14px] font-semibold text-[#17113d]">{p.title}</p><p className="text-[12px] text-[#8a8a98]">{p.category} · v{p.version}{p.effectiveDate ? ` · from ${fmt(p.effectiveDate)}` : ''}</p></div>
      </div>
      {p.summary && <p className="text-[12.5px] text-[#6b6b7b] mt-3 line-clamp-2">{p.summary}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-[11px] font-semibold ${state[1]}`}>{state[0]}</span>
        <button onClick={() => onOpen(p)} className="ml-auto text-[12.5px] font-semibold text-[#5b3fd0] hover:underline">{p.status === 'published' && p.requiresAck && !p.accepted ? 'Read & accept' : 'Read'}</button>
      </div>
      {hr && (
        <div className="mt-3 pt-3 border-t border-[#f0f0f5] flex flex-wrap gap-1.5">
          <button onClick={() => onEdit(p)} className="h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#6b6b7b] hover:bg-[#f4f4f8] flex items-center gap-1"><Pencil size={12} /> Edit</button>
          {p.status === 'draft' && <button onClick={() => onPublish(p)} className="h-8 px-2.5 rounded-lg text-[12px] font-semibold text-[#2f8f4e] hover:bg-[#e8f5ec] flex items-center gap-1"><Send size={12} /> Publish</button>}
          {p.status === 'published' && p.requiresAck && <button onClick={() => onStatus(p)} className="h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#6b6b7b] hover:bg-[#f4f4f8] flex items-center gap-1"><Users size={12} /> Who accepted</button>}
          {p.status !== 'archived' && <button onClick={() => onArchive(p)} className="h-8 px-2.5 rounded-lg text-[12px] font-medium text-[#b84a4a] hover:bg-[#fdeeee] flex items-center gap-1 ml-auto"><Archive size={12} /> Archive</button>}
        </div>)}
    </div>
  );
}

export default function PolicyLibrary() {
  const { user } = useAuth(); const hr = isFullAccess(user);
  const [list, setList] = useState(null); const [q, setQ] = useState(''); const [view, setView] = useState('all');
  const [modal, setModal] = useState(null); const [params, setParams] = useSearchParams();
  const load = useCallback(() => api.get('/policy-library', { params: hr ? { all: 1, archived: 1 } : {} }).then(r => setList(r.data.data || [])).catch(() => { setList([]); toast.error('Could not load policies'); }), [hr]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const id = params.get('open'); if (id && list) { const p = list.find(x => x._id === id); if (p) { setModal({ t: 'read', p }); setParams({}, { replace: true }); } } }, [list, params, setParams]);

  const need = (list || []).filter(p => p.status === 'published' && p.requiresAck && !p.accepted);
  const required = (list || []).filter(p => p.status === 'published' && p.requiresAck);
  const shown = useMemo(() => (list || []).filter(p => (view === 'all' ? p.status !== 'archived' : (view === 'todo' ? need.includes(p) : p.status === view)) && (!q || `${p.title} ${p.category} ${p.summary || ''}`.toLowerCase().includes(q.toLowerCase()))), [list, view, q]); // eslint-disable-line
  const groups = useMemo(() => shown.reduce((m, p) => ((m[p.category] ||= []).push(p), m), {}), [shown]);

  const act = async (fn, ok) => { try { const r = await fn(); toast.success(ok || r.data.message); load(); } catch (e) { toast.error(errMsg(e, 'Something went wrong')); } };
  const done = () => { setModal(null); load(); };
  let n = 0;

  return (
    <Page>
      <PageHeader eyebrow="People" title="Policy library" subtitle="The company’s policies in one place — read them, accept them, and come back any time."
        actions={hr && <button onClick={() => setModal({ t: 'edit' })} className={btnPrimary}><Plus size={14} /> New policy</button>} />

      {list && need.length > 0 && (
        <div className="rounded-2xl p-5 flex flex-wrap items-center gap-4 bg-gradient-to-r from-[#2a2260] to-[#5b3fd0] text-white" style={{ animation: 'obUp .4s both' }}>
          <span className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center"><BookOpen size={20} /></span>
          <div className="mr-auto"><p className="text-[15px] font-semibold">{need.length} {need.length === 1 ? 'policy needs' : 'policies need'} your acceptance</p>
            <p className="text-[12.5px] text-white/75">{required.length - need.length} of {required.length} accepted so far.</p></div>
          <button onClick={() => setModal({ t: 'read', p: need[0] })} className="h-10 px-4 rounded-xl bg-white text-[#2a2260] text-[13px] font-semibold hover:bg-white/90">Start with “{need[0].title.length > 28 ? need[0].title.slice(0, 28) + '…' : need[0].title}”</button>
        </div>)}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search policies" aria-label="Search policies" className={`${inputCls} pl-9 w-[260px]`} /></div>
        <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]">
          {[['all', 'All'], ['todo', `To accept${need.length ? ` (${need.length})` : ''}`], ...(hr ? [['draft', 'Drafts'], ['archived', 'Archived']] : [])].map(([k, l]) => <button key={k} className={seg(view === k)} onClick={() => setView(k)}>{l}</button>)}
        </div>
        <button onClick={load} aria-label="Refresh" className="w-9 h-9 rounded-xl hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><RefreshCw size={14} /></button>
      </div>

      {list === null ? <div className="p-16 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div>
        : shown.length === 0 ? <Panel><Empty icon={BookOpen} tone={view === 'todo' ? 'green' : undefined} title={view === 'todo' ? 'You’re all caught up' : 'No policies here'} text={view === 'todo' ? 'Nothing is waiting for your acceptance.' : hr ? 'Write the first one with “New policy”.' : 'HR hasn’t published a policy yet.'} /></Panel>
        : Object.entries(groups).map(([cat, items]) => (
          <section key={cat}><h2 className="text-[12px] font-bold uppercase tracking-wider text-[#9a9aa8] mb-3">{cat}</h2>
            <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{items.map(p => <Card key={p._id} p={p} hr={hr} i={n++} onOpen={(x) => setModal({ t: 'read', p: x })} onEdit={(x) => setModal({ t: 'edit', p: x })} onStatus={(x) => setModal({ t: 'status', p: x })}
              onPublish={(x) => act(() => api.post(`/policy-library/${x._id}/publish`))} onArchive={async (x) => await askConfirm(`Archive “${x.title}”? Employees will no longer see it.`) && act(() => api.post(`/policy-library/${x._id}/archive`))} />)}</div></section>))}

      {modal?.t === 'read' && <Reader p={modal.p} onClose={() => setModal(null)} onAccepted={done} />}
      {modal?.t === 'edit' && <Editor p={modal.p} onClose={() => setModal(null)} onDone={done} />}
      {modal?.t === 'status' && <Status p={modal.p} onClose={() => setModal(null)} />}
    </Page>
  );
}
