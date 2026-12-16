import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, AlertTriangle, CheckCircle2, Info, ArrowRight, TrendingUp, TrendingDown, UserPlus, UserX, PauseCircle, PlayCircle, Loader2, Settings2, ChevronLeft, ChevronRight, Ban } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, btnGhost, seg } from '../../components/page/Kit';
import Modal, { Field, inputCls, areaCls, errMsg, fmtDate } from '../../components/page/Modal';

/* Run safety — what to check before payroll, what moved a lot, who must
 * approve, and which salaries are paused. Advisory except where the
 * two-person rule or a hold is switched on. */

const money = (n) => n == null ? '—' : `₹${Math.round(n).toLocaleString('en-IN')}`;
const LEVEL = {
  ok: { Icon: CheckCircle2, c: '#2f8f4e', bg: '#e8f5ec' },
  warn: { Icon: AlertTriangle, c: '#b4690e', bg: '#fdf1dc' },
  info: { Icon: Info, c: '#4a6fd0', bg: '#e8eefc' },
};
const KIND = {
  zero: { Icon: Ban, c: '#b84a4a', l: 'Zero pay' }, missing: { Icon: UserX, c: '#b84a4a', l: 'Missing' },
  down: { Icon: TrendingDown, c: '#b4690e', l: 'Dropped' }, up: { Icon: TrendingUp, c: '#2f8f4e', l: 'Jumped' }, new: { Icon: UserPlus, c: '#4a6fd0', l: 'New' },
};

function Checklist({ y, m }) {
  const nav = useNavigate(); const [d, setD] = useState(null);
  useEffect(() => { setD(null); api.get(`/payroll-safety/${y}/${m}/checklist`).then(r => setD(r.data.data)).catch(e => toast.error(errMsg(e, 'Could not load'))); }, [y, m]);
  if (!d) return <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>;
  return (<>
    <div className={`rounded-2xl p-4 mb-3 flex items-center gap-3 ${d.ready ? 'bg-[#e8f5ec] text-[#1f5a35]' : 'bg-[#fdf1dc] text-[#8a5a0a]'}`}>
      {d.ready ? <CheckCircle2 size={20} /> : <AlertTriangle size={20} />}
      <b className="text-[14.5px]">{d.ready ? `${d.period} looks ready to run.` : `${d.attention} thing${d.attention === 1 ? '' : 's'} to look at before running ${d.period}.`}</b>
    </div>
    <ul className="space-y-2">
      {d.checks.map(c => { const L = LEVEL[c.level]; return (
        <li key={c.key} className="rounded-2xl border border-[#ececf2] bg-white p-4 flex gap-3">
          <span className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: L.bg, color: L.c }}><L.Icon size={16} /></span>
          <div className="min-w-0 mr-auto">
            <p className="text-[14px] font-semibold text-[#17113d]">{c.title}</p>
            <p className="text-[13px] text-[#5a5a6a]">{c.detail}</p>
            {c.sample.length > 0 && <p className="text-[12px] text-[#8a8a98] mt-1">{c.sample.join(', ')}{c.sample.length >= 6 ? '…' : ''}</p>}
          </div>
          {c.link && c.level !== 'ok' && <button onClick={() => nav(c.link)} className={`${btnGhost} h-8 self-center`}>Open <ArrowRight size={13} /></button>}
        </li>); })}
    </ul></>);
}

function Changes({ y, m }) {
  const [d, setD] = useState(null);
  useEffect(() => { setD(null); api.get(`/payroll-safety/${y}/${m}/changes`).then(r => setD(r.data.data)).catch(e => toast.error(errMsg(e, 'Could not load'))); }, [y, m]);
  if (!d) return <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>;
  if (!d.payslips) return <Empty icon={Info} title="No payslips yet" text="Generate this month’s payslips in Run Payroll, then come back to review big changes." />;
  if (!d.flags.length) return <Empty icon={CheckCircle2} tone="green" title="No big changes" text={`Nobody’s pay moved by ${d.threshold}% or more compared with ${d.compared}.`} />;
  return (<>
    <p className="text-[13px] text-[#6b6b7b] mb-3">Compared with {d.compared} · alert at {d.threshold}% · {d.flags.length} to review</p>
    <div className="rounded-2xl border border-[#ececf2] bg-white overflow-hidden">
      {d.flags.map((f, i) => { const K = KIND[f.kind]; return (
        <div key={f.employeeId} className={`flex items-center gap-3 px-4 py-3 ${i ? 'border-t border-[#f0f0f5]' : ''}`}>
          <K.Icon size={16} style={{ color: K.c }} />
          <div className="mr-auto min-w-0"><p className="text-[13.5px] font-semibold text-[#17113d] truncate">{f.name} <span className="font-normal text-[#9a9aa8]">{f.code}</span></p><p className="text-[12.5px]" style={{ color: K.c }}>{f.note}</p></div>
          <div className="text-right text-[12.5px] text-[#6b6b7b]"><div>{money(f.previous)} → <b className="text-[#17113d]">{money(f.current)}</b></div></div>
        </div>); })}
    </div></>);
}

function Signoff({ y, m, me, onChange }) {
  const [d, setD] = useState(null); const [busy, setBusy] = useState(false); const [reopen, setReopen] = useState(null);
  const load = useCallback(() => api.get(`/payroll-safety/${y}/${m}/signoff`).then(r => setD(r.data.data)).catch(e => toast.error(errMsg(e, 'Could not load'))), [y, m]);
  useEffect(() => { setD(null); load(); }, [load]);
  const act = async (path, body) => { setBusy(true); try { const r = await api.post(`/payroll-safety/${y}/${m}/signoff/${path}`, body || {}); toast.success(r.data.message); setReopen(null); await load(); } catch (e) { toast.error(errMsg(e, 'Could not do that')); } finally { setBusy(false); } };
  if (!d) return <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>;
  const s = d.signoff; const mine = s && String(s.preparedById) === String(me);
  return (<div className="space-y-3">
    <div className={`rounded-2xl p-4 text-[13.5px] ${d.requireTwoPerson ? 'bg-[#eae6ff] text-[#3a2c85]' : 'bg-[#f6f7fa] text-[#5a5a6a]'}`}>
      {d.requireTwoPerson ? <><b>Two-person rule is on.</b> Payslips can’t be locked until someone other than the preparer approves.</> : <><b>Two-person rule is off.</b> You can still record a sign-off, but nothing is blocked. Turn the rule on in settings (gear icon) to enforce it.</>}
    </div>
    <div className="rounded-2xl border border-[#ececf2] bg-white p-5">
      {!s ? (<><p className="text-[14px] text-[#2d2a45] mb-3">This month hasn’t been sent for approval.</p>
        <button disabled={busy} onClick={() => act('prepare')} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />} I’ve checked it — send for approval</button></>)
        : (<>
          <p className="text-[14px] text-[#17113d]"><b>{s.status === 'approved' ? 'Approved' : 'Waiting for approval'}</b></p>
          <p className="text-[13px] text-[#6b6b7b] mt-1">Prepared by {s.preparedBy || '—'} on {fmtDate(s.preparedAt)}{s.status === 'approved' && <> · approved by {s.approvedBy || '—'} on {fmtDate(s.approvedAt)}</>}</p>
          {s.note && <p className="text-[13px] text-[#6b6b7b] mt-1">“{s.note}”</p>}
          <div className="flex gap-2 mt-3">
            {s.status === 'prepared' && (mine ? <span className="text-[12.5px] text-[#9a9aa8] self-center">A different person needs to approve this.</span>
              : <button disabled={busy} onClick={() => act('approve')} className={btnPrimary}><CheckCircle2 size={14} /> Approve</button>)}
            <button onClick={() => setReopen('')} className={btnGhost}>Clear sign-off</button>
          </div></>)}
    </div>
    {reopen !== null && <Modal title="Clear sign-off" sub="The month goes back to unapproved. This is recorded in the audit log." onClose={() => setReopen(null)}
      footer={<><button className={btnGhost} onClick={() => setReopen(null)}>Cancel</button><button className={btnPrimary} disabled={busy || reopen.trim().length < 5} onClick={() => act('reopen', { reason: reopen })}>Clear</button></>}>
      <Field label="Why?"><textarea rows={3} className={areaCls} value={reopen} onChange={e => setReopen(e.target.value)} maxLength={500} autoFocus /></Field></Modal>}
  </div>);
}

function Holds({ y, m }) {
  const [list, setList] = useState(null); const [adding, setAdding] = useState(false); const [people, setPeople] = useState([]); const [f, setF] = useState({ employeeId: '', reason: '' }); const [busy, setBusy] = useState(false); const [rel, setRel] = useState(null);
  const load = useCallback(() => api.get(`/payroll-safety/${y}/${m}/holds`).then(r => setList(r.data.data)).catch(e => toast.error(errMsg(e, 'Could not load'))), [y, m]);
  useEffect(() => { setList(null); load(); }, [load]);
  const openAdd = () => { setAdding(true); if (!people.length) api.get('/employees?limit=1000&status=active').then(r => setPeople(r.data.data || [])).catch(() => {}); };
  const hold = async () => { setBusy(true); try { const r = await api.post(`/payroll-safety/${y}/${m}/holds`, f); toast.success(r.data.message); setAdding(false); setF({ employeeId: '', reason: '' }); load(); } catch (e) { toast.error(errMsg(e, 'Could not hold')); } finally { setBusy(false); } };
  const release = async () => { setBusy(true); try { const r = await api.post(`/payroll-safety/holds/${rel.id}/release`, { note: rel.note }); toast.success(r.data.message); setRel(null); load(); } catch (e) { toast.error(errMsg(e, 'Could not release')); } finally { setBusy(false); } };
  if (!list) return <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>;
  return (<>
    <div className="flex mb-3"><button onClick={openAdd} className={`${btnPrimary} ml-auto`}><PauseCircle size={14} /> Hold a salary</button></div>
    {!list.length ? <Empty icon={PlayCircle} tone="green" title="No salaries on hold" text="Hold one when pay should be paused, for example for a pending investigation or missing documents." /> : (
      <div className="rounded-2xl border border-[#ececf2] bg-white overflow-hidden">
        {list.map((h, i) => (
          <div key={h._id} className={`flex items-center gap-3 px-4 py-3 ${i ? 'border-t border-[#f0f0f5]' : ''} ${h.releasedAt ? 'opacity-60' : ''}`}>
            {h.releasedAt ? <PlayCircle size={16} className="text-[#2f8f4e]" /> : <PauseCircle size={16} className="text-[#b4690e]" />}
            <div className="mr-auto min-w-0"><p className="text-[13.5px] font-semibold text-[#17113d]">{h.firstName} {h.lastName} <span className="font-normal text-[#9a9aa8]">{h.code}</span></p>
              <p className="text-[12.5px] text-[#6b6b7b]">{h.reason} · held by {h.heldBy || '—'} on {fmtDate(h.heldAt)}{h.releasedAt && <> · released {fmtDate(h.releasedAt)}{h.releaseNote ? `: ${h.releaseNote}` : ''}</>}</p></div>
            {!h.releasedAt && <button onClick={() => setRel({ id: h._id, note: '' })} className={`${btnGhost} h-8`}>Release</button>}
          </div>))}
      </div>)}
    {adding && <Modal title="Hold a salary" sub="Their payslip can’t be locked or marked paid until you release it." onClose={() => setAdding(false)}
      footer={<><button className={btnGhost} onClick={() => setAdding(false)}>Cancel</button><button className={btnPrimary} disabled={busy || !f.employeeId || f.reason.trim().length < 3} onClick={hold}>{busy && <Loader2 size={14} className="animate-spin" />} Hold salary</button></>}>
      <Field label="Employee"><select className={inputCls} value={f.employeeId} onChange={e => setF({ ...f, employeeId: e.target.value })}><option value="">Choose…</option>{people.map(p => <option key={p._id || p.id} value={p._id || p.id}>{p.firstName} {p.lastName} · {p.employeeId}</option>)}</select></Field>
      <Field label="Reason"><textarea rows={3} className={areaCls} value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} maxLength={500} /></Field></Modal>}
    {rel && <Modal title="Release hold" onClose={() => setRel(null)} footer={<><button className={btnGhost} onClick={() => setRel(null)}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={release}>Release</button></>}>
      <Field label="Note" hint="(optional)"><input className={inputCls} value={rel.note} onChange={e => setRel({ ...rel, note: e.target.value })} maxLength={500} /></Field></Modal>}
  </>);
}

function SettingsModal({ onClose, onSaved }) {
  const [s, setS] = useState(null); const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/payroll-safety/settings').then(r => setS(r.data.data)); }, []);
  const save = async () => { setBusy(true); try { await api.put('/payroll-safety/settings', { bigChangePct: Number(s.bigChangePct), requireTwoPerson: s.requireTwoPerson }); toast.success('Saved'); onSaved(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); } };
  return (<Modal title="Run safety settings" onClose={onClose} footer={<><button className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy || !s} onClick={save}>Save</button></>}>
    {s && <>
      <Field label="Alert when pay changes by" hint="% compared with last month"><input type="number" min={1} max={500} className={inputCls} value={s.bigChangePct} onChange={e => setS({ ...s, bigChangePct: e.target.value })} /></Field>
      <label className="flex items-start gap-2 p-3 rounded-xl bg-[#f6f7fa] text-[13px] text-[#2d2a45] cursor-pointer"><input type="checkbox" className="mt-0.5" checked={s.requireTwoPerson} onChange={e => setS({ ...s, requireTwoPerson: e.target.checked })} />
        <span><b>Require a second person’s approval</b><span className="block text-[12.5px] text-[#6b6b7b]">Payslips can’t be locked until someone other than the preparer approves the month.</span></span></label></>}
  </Modal>);
}

export default function RunSafety() {
  const { user } = useAuth(); const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() + 1 }); const [tab, setTab] = useState('checklist'); const [cfg, setCfg] = useState(false);
  const step = (d) => setYm(({ y, m }) => { const n = m + d; return n < 1 ? { y: y - 1, m: 12 } : n > 12 ? { y: y + 1, m: 1 } : { y, m: n }; });
  const label = new Date(ym.y, ym.m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const TABS = [['checklist', 'Before you run'], ['changes', 'Big changes'], ['signoff', 'Sign-off'], ['holds', 'Holds']];
  return (
    <Page>
      <PageHeader eyebrow="Payroll" title="Run safety" subtitle="Check, approve and pause pay before it goes out."
        actions={<button onClick={() => setCfg(true)} className={btnGhost}><Settings2 size={14} /> Settings</button>} />
      <Panel title={label} right={<div className="flex gap-1">
        <button onClick={() => step(-1)} aria-label="Previous month" className="w-8 h-8 rounded-lg border border-[#e2e2ea] flex items-center justify-center hover:bg-[#f4f4f8]"><ChevronLeft size={15} /></button>
        <button onClick={() => step(1)} aria-label="Next month" className="w-8 h-8 rounded-lg border border-[#e2e2ea] flex items-center justify-center hover:bg-[#f4f4f8]"><ChevronRight size={15} /></button></div>}>
        <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6] mb-4">{TABS.map(([k, l]) => <button key={k} className={seg(tab === k)} onClick={() => setTab(k)}>{l}</button>)}</div>
        {tab === 'checklist' && <Checklist {...ym} />}
        {tab === 'changes' && <Changes {...ym} />}
        {tab === 'signoff' && <Signoff {...ym} me={user?._id} />}
        {tab === 'holds' && <Holds {...ym} />}
      </Panel>
      {cfg && <SettingsModal onClose={() => setCfg(false)} onSaved={() => { setCfg(false); setTab(t => t); }} />}
    </Page>
  );
}
