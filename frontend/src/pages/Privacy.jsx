import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Download, Loader2, Check, FilePlus2, AlertTriangle, Trash2, Send } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import './onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, btnGhost, seg } from '../components/page/Kit';
import Modal, { Field, inputCls, areaCls, errMsg, fmtDate } from '../components/page/Modal';

/* Privacy — what the company holds about you and what you can ask for.
 * HR also manages the notice, requests, clean-up, incidents and pay privacy. */

const HR = ['admin', 'director', 'hr_admin'];
const Spin = () => <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>;
const KIND = { access: 'See my data', correction: 'Correct my data', erasure: 'Delete my data', restrict: 'Limit how it is used' };
const STATUS = { open: ['Open', 'bg-[#fff3dc] text-[#9a6208]'], in_progress: ['In progress', 'bg-[#eae6ff] text-[#4a3a9a]'], completed: ['Answered', 'bg-[#e8f5ec] text-[#1f5a35]'], rejected: ['Declined', 'bg-[#fdeaea] text-[#a02c2c]'] };
const Pill = ({ s }) => <span className={`text-[11.5px] font-semibold px-2 py-0.5 rounded-full ${STATUS[s]?.[1] || ''}`}>{STATUS[s]?.[0] || s}</span>;
const dayDiff = (iso) => Math.ceil((new Date(iso) - Date.now()) / 864e5);

/* ── Mine ── */
function RequestModal({ onClose, onDone }) {
  const [kind, setKind] = useState('access'); const [details, setDetails] = useState(''); const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { const r = await api.post('/privacy/requests', { kind, details }); toast.success(r.data.message); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not send')); } finally { setBusy(false); }
  };
  return (
    <Modal title="Make a data request" sub="HR answers within 30 days." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send</button></>}>
      <div className="space-y-3">
        <Field label="What do you need?"><select value={kind} onChange={e => setKind(e.target.value)} className={inputCls}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Details" hint={kind === 'access' ? '(optional)' : ''}><textarea rows={4} value={details} onChange={e => setDetails(e.target.value)} className={areaCls} maxLength={2000}
          placeholder={kind === 'erasure' ? 'Which information, and why?' : kind === 'correction' ? 'What is wrong and what should it say?' : ''} /></Field>
        {kind === 'erasure' && <p className="text-[12px] text-[#8a5a08] bg-[#fdf6e7] rounded-xl p-3">Payroll, tax and attendance records must be kept for years by law, so HR may keep those and delete the rest.</p>}
      </div>
    </Modal>
  );
}

function Mine() {
  const [n, setN] = useState(null); const [reqs, setReqs] = useState(null); const [ask, setAsk] = useState(false); const [dl, setDl] = useState(false); const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api.get('/privacy/notice').then(r => setN(r.data.data)).catch(() => setN({ notice: null }));
    api.get('/privacy/requests/my').then(r => setReqs(r.data.data)).catch(() => setReqs([]));
  }, []);
  useEffect(load, [load]);
  const accept = async () => { setBusy(true); try { await api.post('/privacy/notice/accept'); toast.success('Your agreement is recorded.'); load(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); } };
  const download = async () => {
    setDl(true);
    try {
      const r = await api.get('/privacy/my-data', { responseType: 'blob' });
      const url = URL.createObjectURL(r.data); const a = document.createElement('a');
      a.href = url; a.download = `my-data-${new Date().toISOString().slice(0, 10)}.json`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    } catch (e) { toast.error(errMsg(e, 'Could not download')); } finally { setDl(false); }
  };
  return (
    <>
      <Panel title="Privacy notice" subtitle={n?.notice ? `Version ${n.notice.version} · ${fmtDate(n.notice.publishedAt)}` : undefined}
        right={n?.notice && (n.accepted ? <span className="inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1 rounded-full bg-[#e8f5ec] text-[#1f5a35]"><Check size={12} /> You agreed {fmtDate(n.acceptedAt)}</span>
          : <button onClick={accept} disabled={busy} className={`${btnPrimary} h-9`}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} I agree</button>)}>
        {!n ? <Spin /> : !n.notice ? <Empty icon={ShieldCheck} title="No notice published yet" text="When HR publishes a privacy notice, you will read and accept it here." />
          : <div className="p-5"><h3 className="text-[14.5px] font-semibold text-[#17113d] mb-2">{n.notice.title}</h3><div className="text-[13.5px] leading-relaxed text-[#2d2a45] whitespace-pre-wrap max-h-[320px] overflow-y-auto">{n.notice.body}</div></div>}
      </Panel>
      <Panel title="My data" subtitle="Everything the HR system holds about you, as a file you can keep.">
        <div className="p-5 flex items-center gap-3 flex-wrap">
          <p className="text-[13px] text-[#4a4a5a] mr-auto max-w-xl">Profile, leave, attendance, payslip totals, overtime and your privacy agreements. Passwords and security details are never included.</p>
          <button onClick={download} disabled={dl} className={btnGhost}>{dl ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Download my data</button>
        </div>
      </Panel>
      <Panel title="My requests" right={<button onClick={() => setAsk(true)} className={`${btnPrimary} h-9`}><FilePlus2 size={14} /> New request</button>}>
        {!reqs ? <Spin /> : reqs.length === 0 ? <Empty icon={ShieldCheck} tone="green" title="No requests" text="You can ask to see, correct, limit or delete your information." />
          : <ul className="divide-y divide-[#f0f0f5]">{reqs.map(r => (
            <li key={r._id} className="px-5 py-3.5">
              <div className="flex items-center gap-3"><p className="text-[13.5px] font-semibold text-[#17113d] mr-auto">{KIND[r.kind]} <span className="font-normal text-[#8a8a98]">· {fmtDate(r.createdAt)}</span></p><Pill s={r.status} /></div>
              {r.details && <p className="text-[12.5px] text-[#8a8a98] mt-0.5">{r.details}</p>}
              {r.responseNote && <p className="text-[13px] text-[#2d2a45] mt-1.5 bg-[#f6f7fa] rounded-xl px-3 py-2">{r.responseNote}</p>}
            </li>))}</ul>}
      </Panel>
      {ask && <RequestModal onClose={() => setAsk(false)} onDone={() => { setAsk(false); load(); }} />}
    </>
  );
}

/* ── HR: requests ── */
function Requests() {
  const [rows, setRows] = useState(null); const [pick, setPick] = useState(null); const [status, setStatus] = useState('completed'); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setRows(null); api.get('/privacy/requests').then(r => setRows(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setRows([]); }); }, []);
  useEffect(load, [load]);
  const go = async () => {
    setBusy(true);
    try { const r = await api.put(`/privacy/requests/${pick._id}`, { status, note }); toast.success(r.data.message); setPick(null); setNote(''); load(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <>
      <Panel title="Data requests" subtitle="Each one needs an answer within 30 days.">
        {!rows ? <Spin /> : rows.length === 0 ? <Empty icon={ShieldCheck} tone="green" title="No requests" />
          : <ul className="divide-y divide-[#f0f0f5]">{rows.map(r => {
            const open = ['open', 'in_progress'].includes(r.status); const left = dayDiff(r.dueAt);
            return (
              <li key={r._id} className="flex items-center gap-3 px-5 py-3.5">
                <div className="mr-auto min-w-0">
                  <p className="text-[13.5px] font-semibold text-[#17113d]">{r.employee.firstName} {r.employee.lastName} · {KIND[r.kind]}</p>
                  <p className="text-[12.5px] text-[#8a8a98] truncate">{r.details || 'No details'}{open ? ` · ${left < 0 ? `${-left} days overdue` : `${left} days left`}` : ''}</p>
                </div>
                <Pill s={r.status} />
                {open && <button onClick={() => { setPick(r); setStatus('completed'); setNote(''); }} className={`${btnPrimary} h-8`}>Respond</button>}
              </li>); })}</ul>}
      </Panel>
      {pick && (
        <Modal title={`${KIND[pick.kind]} — ${pick.employee.firstName}`} sub={pick.details || 'No details'} onClose={() => setPick(null)}
          footer={<><button onClick={() => setPick(null)} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button></>}>
          <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1 mb-3">{[['in_progress', 'Working on it'], ['completed', 'Answer'], ['rejected', 'Decline']].map(([k, l]) => <button key={k} onClick={() => setStatus(k)} className={seg(status === k)}>{l}</button>)}</div>
          <Field label={status === 'in_progress' ? 'Note (optional)' : 'Answer the employee will see'}><textarea rows={4} value={note} onChange={e => setNote(e.target.value)} className={areaCls} maxLength={2000} /></Field>
          {pick.kind === 'erasure' && <p className="text-[12px] text-[#8a5a08] bg-[#fdf6e7] rounded-xl p-3 mt-3">Nothing is deleted automatically. Do any deletion yourself, keep payroll, tax and attendance records the law requires, and say so in your answer.</p>}
        </Modal>)}
    </>
  );
}

/* ── HR: notice & consent ── */
function Notice() {
  const [c, setC] = useState(null); const [title, setTitle] = useState('How we use your information'); const [body, setBody] = useState(''); const [busy, setBusy] = useState(false); const [open, setOpen] = useState(false);
  const load = useCallback(() => api.get('/privacy/consents').then(r => setC(r.data.data)).catch(() => setC({ notice: null, pending: [] })), []);
  useEffect(() => { load(); }, [load]);
  const publish = async () => {
    setBusy(true);
    try { const r = await api.post('/privacy/notice/publish', { title, body }); toast.success(r.data.message); setOpen(false); setBody(''); load(); }
    catch (e) { toast.error(errMsg(e, 'Could not publish')); } finally { setBusy(false); }
  };
  return (
    <>
      <Panel title="Privacy notice and agreement" subtitle="Publishing a new version asks everyone to accept it again."
        right={<button onClick={() => setOpen(true)} className={`${btnPrimary} h-9`}><FilePlus2 size={14} /> {c?.notice ? 'Publish new version' : 'Write the notice'}</button>}>
        {!c ? <Spin /> : !c.notice ? <Empty icon={ShieldCheck} title="No notice yet" text="Write what you collect, why, how long you keep it and who can see it. Have your lawyer review it before publishing." />
          : <div className="p-5">
            <div className="flex items-baseline gap-3 flex-wrap"><b className="text-[22px] text-[#17113d]">{c.accepted} of {c.total}</b><span className="text-[13px] text-[#8a8a98]">have accepted “{c.notice.title}” (version {c.notice.version})</span></div>
            <div className="mt-2 h-2 rounded-full bg-[#f1f1f6] overflow-hidden"><div className="h-full bg-[#2f8f4e] rounded-full" style={{ width: `${c.total ? Math.round((c.accepted / c.total) * 100) : 0}%` }} /></div>
            {c.pending.length > 0 && <><p className="text-[12.5px] font-semibold text-[#2d2a45] mt-4 mb-1.5">Still to accept ({c.total - c.accepted})</p>
              <p className="text-[12.5px] text-[#6b6b7b] leading-relaxed">{c.pending.slice(0, 60).map(p => `${p.firstName} ${p.lastName || ''}`.trim()).join(', ')}{c.total - c.accepted > 60 ? '…' : ''}</p></>}
          </div>}
      </Panel>
      {open && (
        <Modal wide title="Publish privacy notice" sub="Plain language works best." onClose={() => setOpen(false)}
          footer={<><button onClick={() => setOpen(false)} className={btnGhost}>Cancel</button><button onClick={publish} disabled={busy || body.trim().length < 40} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Publish</button></>}>
          <div className="space-y-3">
            <Field label="Title"><input value={title} onChange={e => setTitle(e.target.value)} className={inputCls} maxLength={160} /></Field>
            <Field label="Notice"><textarea rows={12} value={body} onChange={e => setBody(e.target.value)} className={areaCls} maxLength={20000} placeholder={'What information we collect\nWhy we use it\nWho can see it\nHow long we keep it\nYour rights: see, correct, limit or delete (Privacy page)\nWho to contact'} /></Field>
          </div>
        </Modal>)}
    </>
  );
}

/* ── HR: clean-up & pay privacy ── */
function Rules() {
  const [s, setS] = useState(null); const [pv, setPv] = useState(null); const [busy, setBusy] = useState(false); const [run, setRun] = useState(false);
  const load = useCallback(() => {
    api.get('/privacy/settings').then(r => setS({ ...r.data.data, candidateRetentionMonths: r.data.data.candidateRetentionMonths ?? '' })).catch(() => toast.error('Could not load'));
    api.get('/privacy/retention/preview').then(r => setPv(r.data.data)).catch(() => setPv(null));
  }, []);
  useEffect(load, [load]);
  if (!s) return <Spin />;
  const save = async () => { setBusy(true); try { await api.put('/privacy/settings', s); toast.success('Saved'); load(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); } };
  const clean = async () => { setBusy(true); try { const r = await api.post('/privacy/retention/run', { confirm: true }); toast.success(r.data.message); setRun(false); load(); } catch (e) { toast.error(errMsg(e, 'Could not clean up')); } finally { setBusy(false); } };
  return (
    <>
      <Panel title="Pay privacy" subtitle="Who can see other people’s pay.">
        <div className="p-5 space-y-3 max-w-[640px]">
          <label className="flex items-start gap-3 cursor-pointer"><input type="checkbox" checked={s.managersSeeTeamPay} onChange={e => setS({ ...s, managersSeeTeamPay: e.target.checked })} className="w-4 h-4 accent-[#2a2260] mt-0.5" />
            <span><b className="block text-[13.5px] text-[#17113d]">Managers can see their team’s payslips</b><small className="text-[12.5px] text-[#8a8a98]">Turn off to keep pay amounts with HR only. Employees always see their own payslips.</small></span></label>
        </div>
      </Panel>
      <Panel title="Data clean-up" subtitle="Rejected job candidates are personal data too.">
        <div className="p-5 space-y-3 max-w-[640px]">
          <Field label="Keep rejected candidates for (months)" hint="(empty = keep forever)"><input type="number" min="1" max="120" value={s.candidateRetentionMonths} onChange={e => setS({ ...s, candidateRetentionMonths: e.target.value })} className={`${inputCls} !w-32`} /></Field>
          <div className="flex gap-2"><button onClick={save} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button></div>
          {pv?.months && (<div className="rounded-xl bg-[#f6f7fa] p-3.5 text-[13px] text-[#2d2a45]">
            <b>{pv.count}</b> rejected candidate record{pv.count === 1 ? '' : 's'} older than {pv.months} months.
            {pv.count > 0 && <> Name, email, phone, resume link and interview notes will be removed; the stage and reason stay for statistics.<div className="mt-2"><button onClick={() => setRun(true)} className={btnGhost}><Trash2 size={14} /> Clean up now</button></div></>}
          </div>)}
        </div>
      </Panel>
      {run && <Modal title="Clean up candidate data?" sub="This cannot be undone." onClose={() => setRun(false)}
        footer={<><button onClick={() => setRun(false)} className={btnGhost}>Cancel</button><button onClick={clean} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} Yes, clean up {pv.count}</button></>}>
        <p className="text-[13.5px] text-[#2d2a45]">{pv.count} candidate record{pv.count === 1 ? '' : 's'} will be anonymised. Hired candidates are never touched.</p></Modal>}
    </>
  );
}

/* ── HR: incidents ── */
function IncidentModal({ inc, onClose, onDone }) {
  const [f, setF] = useState(inc || { title: '', description: '', dataTypes: '', affectedCount: '', status: 'open', actions: '', authorityNotifiedOn: '', peopleNotifiedOn: '', discoveredOn: new Date().toLocaleDateString('en-CA') });
  const [busy, setBusy] = useState(false); const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const go = async () => {
    setBusy(true);
    try { const body = { ...f }; delete body._id; delete body.createdAt; inc ? await api.put(`/privacy/incidents/${inc._id}`, body) : await api.post('/privacy/incidents', body); toast.success('Saved'); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={inc ? 'Incident' : 'Log an incident'} sub="Record what happened and what you did about it, as it happens." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy || !f.title} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button></>}>
      <div className="grid sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2"><Field label="What happened (short)"><input value={f.title || ''} onChange={e => set('title', e.target.value)} className={inputCls} maxLength={160} /></Field></div>
        <div className="sm:col-span-2"><Field label="Details"><textarea rows={3} value={f.description || ''} onChange={e => set('description', e.target.value)} className={areaCls} maxLength={4000} /></Field></div>
        <Field label="Found on"><input type="date" value={f.discoveredOn || ''} onChange={e => set('discoveredOn', e.target.value)} className={inputCls} /></Field>
        <Field label="People affected" hint="(estimate)"><input type="number" min="0" value={f.affectedCount ?? ''} onChange={e => set('affectedCount', e.target.value)} className={inputCls} /></Field>
        <div className="sm:col-span-2"><Field label="What data was involved"><input value={f.dataTypes || ''} onChange={e => set('dataTypes', e.target.value)} className={inputCls} maxLength={400} placeholder="e.g. names, phone numbers, bank details" /></Field></div>
        <div className="sm:col-span-2"><Field label="What you did"><textarea rows={3} value={f.actions || ''} onChange={e => set('actions', e.target.value)} className={areaCls} maxLength={4000} /></Field></div>
        <Field label="Status"><select value={f.status} onChange={e => set('status', e.target.value)} className={inputCls}><option value="open">Open</option><option value="contained">Contained</option><option value="closed">Closed</option></select></Field>
        <Field label="Authority informed on"><input type="date" value={f.authorityNotifiedOn || ''} onChange={e => set('authorityNotifiedOn', e.target.value)} className={inputCls} /></Field>
      </div>
    </Modal>
  );
}

function NotifyModal({ inc, onClose, onDone }) {
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { const r = await api.post(`/privacy/incidents/${inc._id}/notify`, { message: msg, confirm: true }); toast.success(r.data.message); onDone(); } catch (e) { toast.error(errMsg(e, 'Could not send')); } finally { setBusy(false); } };
  return (
    <Modal title="Tell everyone" sub={`Sends a notification to every active employee about “${inc.title}”.`} onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy || msg.trim().length < 20} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send to everyone</button></>}>
      <Field label="Message" hint="(what happened, what they should do)"><textarea rows={4} value={msg} onChange={e => setMsg(e.target.value)} className={areaCls} maxLength={500} autoFocus /></Field>
    </Modal>
  );
}

function Incidents() {
  const [rows, setRows] = useState(null); const [edit, setEdit] = useState(null); const [notify, setNotify] = useState(null);
  const load = useCallback(() => { setRows(null); api.get('/privacy/incidents').then(r => setRows(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setRows([]); }); }, []);
  useEffect(load, [load]);
  const TONE = { open: 'bg-[#fdeaea] text-[#a02c2c]', contained: 'bg-[#fff3dc] text-[#9a6208]', closed: 'bg-[#e8f5ec] text-[#1f5a35]' };
  return (
    <>
      <Panel title="Incident register" subtitle="Lost laptop, wrong email, leaked file — log it, act on it, close it."
        right={<button onClick={() => setEdit({})} className={`${btnPrimary} h-9`}><AlertTriangle size={14} /> Log incident</button>}>
        {!rows ? <Spin /> : rows.length === 0 ? <Empty icon={ShieldCheck} tone="green" title="No incidents logged" />
          : <ul className="divide-y divide-[#f0f0f5]">{rows.map(i => (
            <li key={i._id} className="flex items-center gap-3 px-5 py-3.5 flex-wrap">
              <div className="mr-auto min-w-0">
                <p className="text-[13.5px] font-semibold text-[#17113d]">{i.title}</p>
                <p className="text-[12.5px] text-[#8a8a98]">{fmtDate(i.discoveredOn)}{i.affectedCount != null ? ` · ${i.affectedCount} people` : ''}{i.authorityNotifiedOn ? ` · authority informed ${fmtDate(i.authorityNotifiedOn)}` : ''}{i.peopleNotifiedOn ? ` · people told ${fmtDate(i.peopleNotifiedOn)}` : ''}</p>
              </div>
              <span className={`text-[11.5px] font-semibold px-2 py-0.5 rounded-full capitalize ${TONE[i.status]}`}>{i.status}</span>
              <button onClick={() => setEdit(i)} className={`${btnGhost} h-8`}>Open</button>
              {i.status !== 'closed' && <button onClick={() => setNotify(i)} className={`${btnGhost} h-8`}>Tell everyone</button>}
            </li>))}</ul>}
      </Panel>
      {edit && <IncidentModal inc={edit._id ? edit : null} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} />}
      {notify && <NotifyModal inc={notify} onClose={() => setNotify(null)} onDone={() => { setNotify(null); load(); }} />}
    </>
  );
}

export default function Privacy() {
  const { user } = useAuth(); const isHr = HR.includes(user?.role);
  const tabs = [['mine', 'My privacy'], ...(isHr ? [['requests', 'Requests'], ['notice', 'Notice & consent'], ['rules', 'Pay & clean-up'], ['incidents', 'Incidents']] : [])];
  const [tab, setTab] = useState('mine');
  return (
    <Page>
      <PageHeader eyebrow="People" title="Privacy" subtitle="See what is held about you, and ask for it to be corrected or removed."
        actions={tabs.length > 1 && <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1 flex-wrap">{tabs.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={seg(tab === k)}>{l}</button>)}</div>} />
      {tab === 'mine' && <Mine />}
      {tab === 'requests' && <Requests />}
      {tab === 'notice' && <Notice />}
      {tab === 'rules' && <Rules />}
      {tab === 'incidents' && <Incidents />}
    </Page>
  );
}
