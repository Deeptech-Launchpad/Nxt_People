import React, { useCallback, useEffect, useState } from 'react';
import { HeartPulse, Loader2, ShieldCheck, Stethoscope, Phone, Wallet, Car, Plus, Trash2, Check, X, Settings as Cog, Users, Smile } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../utils/api';
import './onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, btnGhost, seg, Loading } from '../components/page/Kit';
import Modal, { Field, inputCls, areaCls, errMsg, fmtDate } from '../components/page/Modal';
import { useAuth } from '../context/AuthContext';
import CheckinCard, { MOODS } from '../components/benefits/CheckinCard';

/* Benefits and wellbeing.
 * Everyone: their insurance and dependants, yearly health check-up, counselling
 * line, a weekly check-in, a flexible-benefit plan and night-shift cab requests.
 * HR: set it all up and decide requests.
 * Flexible-benefit choices are recorded here — they are NOT yet fed into payroll. */

const Spin = () => <Loading cards={0} />;
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const STATUS = { requested: 'bg-[#fff4dc] text-[#8a5a00]', scheduled: 'bg-[#e8f0ff] text-[#274690]', done: 'bg-[#e8f5ec] text-[#1f5a35]', approved: 'bg-[#e8f5ec] text-[#1f5a35]', rejected: 'bg-[#fdecec] text-[#a02828]', pending: 'bg-[#fff4dc] text-[#8a5a00]', active: 'bg-[#e8f5ec] text-[#1f5a35]' };
const Chip = ({ s }) => <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full capitalize ${STATUS[s] || 'bg-[#f0f0f5] text-[#4a4a5a]'}`}>{s}</span>;
const Note = ({ children }) => <p className="text-[12.5px] text-[#8a8a98] leading-relaxed">{children}</p>;

/* ───────────────────────── My benefits ───────────────────────── */

function Insurance({ data, reload }) {
  const [adding, setAdding] = useState(null);
  const [f, setF] = useState({ name: '', relation: 'spouse', dob: '' });
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  if (!data.insurance.length) return <Empty icon={ShieldCheck} title="No insurance policy yet" text="When HR enrols you in a group policy it will show up here, and you can add your dependants." />;
  const add = async () => {
    setTried(true);
    if (!f.name.trim()) return;
    setBusy(true);
    try { const r = await api.post('/benefits/my/dependants', { enrolmentId: adding, ...f, dob: f.dob || undefined }); toast.success(r.data.message); setAdding(null); setF({ name: '', relation: 'spouse', dob: '' }); reload(); }
    catch (e) { toast.error(errMsg(e, 'Could not add')); } finally { setBusy(false); }
  };
  const remove = async (id) => { try { await api.delete(`/benefits/my/dependants/${id}`); reload(); } catch (e) { toast.error(errMsg(e, 'Could not remove')); } };
  return (
    <div className="space-y-4">
      {data.insurance.map(p => (
        <Panel key={p.enrolmentId} title={p.name} subtitle={[p.provider, p.policyNo && `Policy ${p.policyNo}`].filter(Boolean).join(' · ')} right={<Chip s={p.status} />}>
          <div className="px-5 pb-5 space-y-4">
            <div className="grid sm:grid-cols-3 gap-3">
              {[['Cover', p.coverAmount ? inr(p.coverAmount) : '—'], ['Valid', p.validFrom || p.validTo ? `${fmtDate(p.validFrom)} – ${fmtDate(p.validTo)}` : '—'], ['Your member ID', p.memberId || 'HR will add it']].map(([l, v]) => (
                <div key={l} className="rounded-xl bg-[#f7f7fb] p-3"><span className="text-[11.5px] text-[#8a8a98]">{l}</span><b className="block text-[14px] text-[#17113d]">{v}</b></div>))}
            </div>
            {p.notes && <Note>{p.notes}</Note>}
            {p.coversDependants && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <b className="text-[13px] text-[#17113d]">Dependants <span className="font-normal text-[#8a8a98]">({p.dependants.length} of {p.maxDependants})</span></b>
                  {p.dependants.length < p.maxDependants && <button className={btnGhost} onClick={() => setAdding(p.enrolmentId)}><Plus size={14} /> Add</button>}
                </div>
                {p.dependants.length === 0 ? <Note>No dependants added.</Note> : (
                  <ul className="divide-y divide-[#f0f0f5] border border-[#f0f0f5] rounded-xl">
                    {p.dependants.map(d => (
                      <li key={d.id} className="px-4 py-2.5 flex items-center gap-3 text-[13px]">
                        <span className="mr-auto"><b className="text-[#17113d]">{d.name}</b> <span className="text-[#8a8a98] capitalize">· {d.relation}{d.dob ? ` · ${fmtDate(d.dob)}` : ''}</span></span>
                        {d.verified ? <Chip s="active" /> : <><Chip s="pending" /><button onClick={() => remove(d.id)} aria-label="Remove" className="text-[#a02828] p-1"><Trash2 size={14} /></button></>}
                      </li>))}
                  </ul>)}
              </div>)}
          </div>
        </Panel>))}
      {adding && <Modal title="Add a dependant" sub="HR checks the details before they are covered." onClose={() => setAdding(null)}
        footer={<><button className={btnGhost} onClick={() => setAdding(null)}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={add}>{busy ? 'Adding…' : 'Add'}</button></>}>
        <Field label="Full name" error={tried && !f.name.trim() ? 'Enter their full name.' : null}><input className={inputCls} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Relation"><select className={inputCls} value={f.relation} onChange={e => setF({ ...f, relation: e.target.value })}>
            {['spouse', 'child', 'father', 'mother', 'father-in-law', 'mother-in-law'].map(r => <option key={r} value={r}>{r}</option>)}</select></Field>
          <Field label="Date of birth" hint="(optional)"><input type="date" className={inputCls} value={f.dob} onChange={e => setF({ ...f, dob: e.target.value })} /></Field>
        </div>
      </Modal>}
    </div>
  );
}

function Health({ data, reload }) {
  const s = data.settings, c = data.checkup;
  const [f, setF] = useState({ preferredDate: '', preferredSlot: 'morning' });
  const [busy, setBusy] = useState(false);
  const req = async () => {
    setBusy(true);
    try { const r = await api.post('/benefits/my/checkup', { ...f, preferredDate: f.preferredDate || undefined }); toast.success(r.data.message); reload(); }
    catch (e) { toast.error(errMsg(e, 'Could not request')); } finally { setBusy(false); }
  };
  const cancel = async () => { try { await api.put(`/benefits/my/checkup/${c.id}/cancel`); reload(); } catch (e) { toast.error(errMsg(e, 'Could not cancel')); } };
  return (
    <div className="grid lg:grid-cols-2 gap-4 items-start">
      <Panel title="Yearly health check-up" right={<Stethoscope size={16} className="text-[#9a9aa8]" />}>
        <div className="px-5 pb-5 space-y-3">
          {!s.checkupEnabled ? <Note>Health check-ups are not offered right now.</Note> : c ? (
            <>
              <div className="flex items-center gap-2"><Chip s={c.status} /><span className="text-[13px] text-[#4a4a5a]">for {c.year}</span></div>
              {c.scheduledFor && <p className="text-[14px] font-semibold text-[#17113d]">{new Date(c.scheduledFor).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>}
              {c.note && <Note>{c.note}</Note>}
              {c.status !== 'done' && <button className={btnGhost} onClick={cancel}>Cancel request</button>}
            </>
          ) : (
            <>
              {s.checkupNote && <Note>{s.checkupNote}</Note>}
              <div className="grid grid-cols-2 gap-3">
                <Field label="Preferred date" hint="(optional)"><input type="date" className={inputCls} min={new Date().toLocaleDateString('en-CA')} value={f.preferredDate} onChange={e => setF({ ...f, preferredDate: e.target.value })} /></Field>
                <Field label="Slot"><select className={inputCls} value={f.preferredSlot} onChange={e => setF({ ...f, preferredSlot: e.target.value })}><option value="morning">Morning</option><option value="afternoon">Afternoon</option></select></Field>
              </div>
              <button className={btnPrimary} disabled={busy} onClick={req}>{busy ? 'Requesting…' : 'Request a check-up'}</button>
            </>)}
        </div>
      </Panel>
      <Panel title="Counselling" right={<Phone size={16} className="text-[#9a9aa8]" />}>
        <div className="px-5 pb-5 space-y-2">
          {!s.counsellingEnabled ? <Note>No counselling service has been set up yet.</Note> : (
            <>
              <b className="block text-[15px] text-[#17113d]">{s.counsellingName || 'Counselling line'}</b>
              {s.counsellingPhone && <a href={`tel:${s.counsellingPhone}`} className="inline-block text-[20px] font-bold text-[#2a2260]">{s.counsellingPhone}</a>}
              {s.counsellingHours && <p className="text-[13px] text-[#4a4a5a]">{s.counsellingHours}</p>}
              {s.counsellingNote && <Note>{s.counsellingNote}</Note>}
            </>)}
        </div>
      </Panel>
    </div>
  );
}

function Flex({ data, reload }) {
  const cat = data.flex.catalogue, pool = data.flex.pool;
  const [vals, setVals] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { setVals(Object.fromEntries(cat.map(b => [b.id, Number(b.amount) || 0]))); }, [data]); // eslint-disable-line
  if (!data.settings.flexEnabled) return <Empty icon={Wallet} title="Flexible benefits are not switched on" text="When HR turns this on you can choose how to spend a yearly allowance." />;
  const total = Object.values(vals).reduce((a, b) => a + (Number(b) || 0), 0);
  const over = total > pool;
  const save = async () => {
    setBusy(true);
    try { const r = await api.put('/benefits/my/flex', { selections: Object.entries(vals).map(([benefitId, amount]) => ({ benefitId, amount: Number(amount) || 0 })) }); toast.success(r.data.message); reload(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Panel title="Your flexible benefit plan" subtitle={`Spread ${inr(pool)} across the year however suits you`} right={<Wallet size={16} className="text-[#9a9aa8]" />}>
      <div className="px-5 pb-5 space-y-3">
        {cat.length === 0 ? <Note>HR has not added any options yet.</Note> : cat.map(b => (
          <div key={b.id} className="flex items-center gap-3">
            <div className="mr-auto min-w-0"><b className="text-[13.5px] text-[#17113d]">{b.name}</b><span className="block text-[11.5px] text-[#8a8a98]">{b.description ? `${b.description} · ` : ''}up to {inr(b.limit)}</span></div>
            <input type="number" min={0} max={Number(b.limit)} step={100} className="w-28 h-10 px-3 rounded-xl border border-[#e2e2ea] text-[13.5px] text-right" value={vals[b.id] ?? 0} onChange={e => setVals({ ...vals, [b.id]: e.target.value })} />
          </div>))}
        <div className="flex items-center justify-between pt-3 border-t border-[#f0f0f5]">
          <span className={`text-[13px] font-semibold ${over ? 'text-[#a02828]' : 'text-[#17113d]'}`}>{inr(total)} of {inr(pool)} · {inr(Math.max(0, pool - total))} left</span>
          <button className={btnPrimary} disabled={busy || over || !cat.length} onClick={save}>{busy ? 'Saving…' : 'Save plan'}</button>
        </div>
        <Note>Your choices are recorded for HR. They are not deducted from or added to your payslip automatically.</Note>
      </div>
    </Panel>
  );
}

function Cab({ data, reload }) {
  const [open, setOpen] = useState(false);
  const blank = { travelDate: '', direction: 'pickup', pickupTime: '', pickupAddress: '', dropAddress: '', shiftLabel: '', reason: '' };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  if (!data.settings.cabEnabled) return <Empty icon={Car} title="Cab booking is not switched on" text="Night-shift cab requests will appear here once HR enables them." />;
  const err = { date: !f.travelDate && 'Choose the date.', pick: !f.pickupAddress.trim() && 'Where should the cab pick up?', drop: !f.dropAddress.trim() && 'Where should it drop?' };
  const send = async () => {
    setTried(true);
    if (err.date || err.pick || err.drop) return;
    setBusy(true);
    try { const r = await api.post('/benefits/my/cab', Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''))); toast.success(r.data.message); setOpen(false); setF(blank); reload(); }
    catch (e) { toast.error(errMsg(e, 'Could not request')); } finally { setBusy(false); }
  };
  const cancel = async (id) => { try { await api.put(`/benefits/my/cab/${id}/cancel`); reload(); } catch (e) { toast.error(errMsg(e, 'Could not cancel')); } };
  return (
    <Panel title="Night-shift cab" subtitle={`Book at least ${data.settings.cabCutoffHours} hours ahead`} right={<button className={btnPrimary} onClick={() => setOpen(true)}><Plus size={14} /> Request a cab</button>}>
      {data.cab.length === 0 ? <p className="px-5 pb-5 text-[13px] text-[#8a8a98]">No recent or upcoming cab requests.</p> : (
        <ul className="divide-y divide-[#f0f0f5]">
          {data.cab.map(c => (
            <li key={c.id} className="px-5 py-3 flex items-start gap-3 text-[13px]">
              <div className="mr-auto min-w-0">
                <b className="text-[#17113d]">{fmtDate(c.travelDate, { weekday: 'short', day: 'numeric', month: 'short' })}</b> <span className="text-[#8a8a98]">· <span className="capitalize">{c.direction}</span>{c.pickupTime ? ` at ${c.pickupTime}` : ''}</span>
                <span className="block text-[12px] text-[#6b6b7b] truncate">{c.pickupAddress} → {c.dropAddress}</span>
                {c.status === 'approved' && <span className="block text-[12px] text-[#1f5a35]">{[c.vehicle, c.driverName, c.driverPhone].filter(Boolean).join(' · ')}</span>}
                {c.decisionNote && <span className="block text-[12px] text-[#a02828]">{c.decisionNote}</span>}
              </div>
              <Chip s={c.status} />
              {['requested', 'approved'].includes(c.status) && c.travelDate >= new Date().toLocaleDateString('en-CA') && <button onClick={() => cancel(c.id)} className="text-[12px] text-[#a02828] font-semibold">Cancel</button>}
            </li>))}
        </ul>)}
      {open && <Modal title="Request a cab" onClose={() => setOpen(false)}
        footer={<><button className={btnGhost} onClick={() => setOpen(false)}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={send}>{busy ? 'Sending…' : 'Send request'}</button></>}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date" error={tried && err.date}><input type="date" className={inputCls} min={new Date().toLocaleDateString('en-CA')} value={f.travelDate} onChange={e => setF({ ...f, travelDate: e.target.value })} /></Field>
          <Field label="Pickup time"><input type="time" className={inputCls} value={f.pickupTime} onChange={e => setF({ ...f, pickupTime: e.target.value })} /></Field>
        </div>
        <Field label="Trip"><select className={inputCls} value={f.direction} onChange={e => setF({ ...f, direction: e.target.value })}><option value="pickup">Pick me up (home → office)</option><option value="drop">Drop me (office → home)</option></select></Field>
        <Field label="Pickup address" error={tried && err.pick}><textarea rows={2} className={areaCls} value={f.pickupAddress} onChange={e => setF({ ...f, pickupAddress: e.target.value })} /></Field>
        <Field label="Drop address" error={tried && err.drop}><textarea rows={2} className={areaCls} value={f.dropAddress} onChange={e => setF({ ...f, dropAddress: e.target.value })} /></Field>
        <Field label="Shift" hint="(optional)"><input className={inputCls} value={f.shiftLabel} onChange={e => setF({ ...f, shiftLabel: e.target.value })} placeholder="e.g. Night 10pm–6am" /></Field>
      </Modal>}
    </Panel>
  );
}

function MyBenefits({ isHR, onManage }) {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('insurance');
  const load = useCallback(() => { api.get('/benefits/my').then(r => setData(r.data.data)).catch(e => toast.error(errMsg(e, 'Could not load benefits'))); }, []);
  useEffect(load, [load]);
  if (!data) return <Spin />;
  const st = data.settings;
  const on = { insurance: true, health: st.checkupEnabled || st.counsellingEnabled, checkin: st.checkinEnabled, flex: st.flexEnabled, cab: st.cabEnabled };
  // Employees only see what is switched on; HR sees everything, marked off, with a way to turn it on.
  const tabs = [['insurance', 'Insurance', ShieldCheck], ['health', 'Health & counselling', Stethoscope], ['checkin', 'Weekly check-in', Smile], ['flex', 'Flexible plan', Wallet], ['cab', 'Night cab', Car]]
    .filter(([k]) => on[k] || isHR);
  const offHint = (k) => (!on[k] && isHR ? (
    <div className="rounded-xl bg-[#fff8e6] border border-[#f1d9a0] px-4 py-3 text-[12.5px] text-[#7a5a10] flex items-center gap-3">
      <span className="mr-auto">This is switched off, so employees do not see it.</span><button className={btnGhost} onClick={onManage}>Turn it on</button></div>) : null);
  return (
    <>
      <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1 flex-wrap">{tabs.map(([k, l, I]) => <button key={k} onClick={() => setTab(k)} className={seg(tab === k)}><I size={14} />{l}{!on[k] && <span className="text-[10px] text-[#b08a2a]">off</span>}</button>)}</div>
      {offHint(tab)}
      {tab === 'insurance' && <Insurance data={data} reload={load} />}
      {tab === 'health' && <Health data={data} reload={load} />}
      {tab === 'checkin' && (data.settings.checkinEnabled
        ? <Panel title="How are you this week?" subtitle="A quick, private check-in" right={<HeartPulse size={16} className="text-[#9a9aa8]" />}><CheckinCard checkin={data.checkin} onSaved={load} /></Panel>
        : <Empty icon={Smile} title="Check-ins are switched off" text="" />)}
      {tab === 'flex' && <Flex data={data} reload={load} />}
      {tab === 'cab' && <Cab data={data} reload={load} />}
    </>
  );
}

/* ───────────────────────── HR ───────────────────────── */

function PolicyForm({ init, onClose, onSaved }) {
  const [f, setF] = useState(init || { name: '', provider: '', policyNo: '', coverAmount: '', validFrom: '', validTo: '', coversDependants: true, maxDependants: 4, notes: '', isActive: true });
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const save = async () => {
    setTried(true);
    if (!f.name.trim()) return;
    setBusy(true);
    try { const body = { ...f, maxDependants: Number(f.maxDependants), validFrom: f.validFrom || null, validTo: f.validTo || null };
      if (init?.id) await api.put(`/benefits/policies/${init.id}`, body); else await api.post('/benefits/policies', body);
      toast.success('Saved'); onSaved(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <Modal title={init?.id ? 'Edit policy' : 'New insurance policy'} onClose={onClose} wide
      footer={<><button className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Policy name" error={tried && !f.name.trim() ? 'Give the policy a name.' : null}><input className={inputCls} value={f.name} onChange={set('name')} /></Field>
        <Field label="Insurer"><input className={inputCls} value={f.provider || ''} onChange={set('provider')} /></Field>
        <Field label="Policy number"><input className={inputCls} value={f.policyNo || ''} onChange={set('policyNo')} /></Field>
        <Field label="Cover per person (₹)"><input type="number" min={0} className={inputCls} value={f.coverAmount ?? ''} onChange={set('coverAmount')} /></Field>
        <Field label="Valid from"><input type="date" className={inputCls} value={f.validFrom || ''} onChange={set('validFrom')} /></Field>
        <Field label="Valid to"><input type="date" className={inputCls} value={f.validTo || ''} onChange={set('validTo')} /></Field>
        <Field label="Max dependants"><input type="number" min={0} max={12} className={inputCls} value={f.maxDependants} onChange={set('maxDependants')} /></Field>
        <label className="flex items-center gap-2 text-[13px] mt-6"><input type="checkbox" checked={f.coversDependants} onChange={set('coversDependants')} /> Covers dependants</label>
      </div>
      <Field label="Notes shown to employees"><textarea rows={2} className={areaCls} value={f.notes || ''} onChange={set('notes')} /></Field>
      {init?.id && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={f.isActive} onChange={set('isActive')} /> Active</label>}
    </Modal>
  );
}

function PolicyPeople({ policy, onClose, onChanged }) {
  const [rows, setRows] = useState(null);
  const load = useCallback(() => api.get(`/benefits/policies/${policy.id}/enrolments`).then(r => setRows(r.data.data)).catch(() => setRows([])), [policy.id]);
  useEffect(() => { load(); }, [load]);
  const enrolAll = async () => { try { const r = await api.post(`/benefits/policies/${policy.id}/enrol`, { all: true }); toast.success(r.data.message); load(); onChanged(); } catch (e) { toast.error(errMsg(e, 'Failed')); } };
  const mid = async (id, memberId) => { try { await api.put(`/benefits/enrolments/${id}`, { memberId, status: 'active' }); toast.success('Saved'); } catch (e) { toast.error(errMsg(e, 'Failed')); } };
  const ver = async (id, remove) => { try { await api.put(`/benefits/dependants/${id}/verify`, { remove }); load(); onChanged(); } catch (e) { toast.error(errMsg(e, 'Failed')); } };
  return (
    <Modal title={policy.name} sub="Who is covered" wide onClose={onClose} footer={<button className={btnGhost} onClick={enrolAll}><Users size={14} /> Enrol all active employees</button>}>
      {!rows ? <Spin /> : rows.length === 0 ? <Note>Nobody is enrolled yet.</Note> : (
        <ul className="divide-y divide-[#f0f0f5]">
          {rows.map(r => (
            <li key={r.id} className="py-2.5 text-[13px]">
              <div className="flex items-center gap-3"><b className="mr-auto text-[#17113d]">{r.name} <span className="font-normal text-[#8a8a98]">{r.code}</span></b>
                <input defaultValue={r.memberId || ''} placeholder="Member ID" onBlur={e => e.target.value !== (r.memberId || '') && mid(r.id, e.target.value)} className="w-36 h-8 px-2 rounded-lg border border-[#e2e2ea] text-[12.5px]" /></div>
              {r.dependants.map(d => (
                <div key={d.id} className="ml-4 mt-1 flex items-center gap-2 text-[12.5px] text-[#4a4a5a]"><span className="mr-auto">{d.name} · <span className="capitalize">{d.relation}</span>{d.dob ? ` · ${fmtDate(d.dob)}` : ''}</span>
                  {d.verified ? <Chip s="active" /> : <><button onClick={() => ver(d.id, false)} className="text-[#1f5a35]" aria-label="Verify"><Check size={15} /></button><button onClick={() => ver(d.id, true)} className="text-[#a02828]" aria-label="Remove"><X size={15} /></button></>}</div>))}
            </li>))}
        </ul>)}
    </Modal>
  );
}

function AdminInsurance() {
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null);
  const [people, setPeople] = useState(null);
  const load = useCallback(() => api.get('/benefits/policies').then(r => setRows(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setRows([]); }), []);
  useEffect(() => { load(); }, [load]);
  if (!rows) return <Spin />;
  return (
    <Panel title="Insurance policies" right={<button className={btnPrimary} onClick={() => setForm({})}><Plus size={14} /> New policy</button>}>
      {rows.length === 0 ? <p className="px-5 pb-5 text-[13px] text-[#8a8a98]">No policies yet.</p> : (
        <ul className="divide-y divide-[#f0f0f5]">
          {rows.map(p => (
            <li key={p.id} className="px-5 py-3 flex items-center gap-3 text-[13px]">
              <div className="mr-auto min-w-0"><b className="text-[#17113d]">{p.name}</b> {!p.isActive && <Chip s="ended" />}
                <span className="block text-[12px] text-[#8a8a98]">{[p.provider, p.coverAmount && inr(p.coverAmount), `${p.enrolled} enrolled`, p.unverified ? `${p.unverified} dependants to verify` : null].filter(Boolean).join(' · ')}</span></div>
              <button className={btnGhost} onClick={() => setPeople(p)}>People</button>
              <button className={btnGhost} onClick={() => setForm(p)}>Edit</button>
            </li>))}
        </ul>)}
      {form && <PolicyForm init={form.id ? form : null} onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />}
      {people && <PolicyPeople policy={people} onClose={() => setPeople(null)} onChanged={load} />}
    </Panel>
  );
}

function AdminRequests() {
  const [checkups, setCheckups] = useState(null);
  const [cabs, setCabs] = useState(null);
  const [dlg, setDlg] = useState(null);
  const [f, setF] = useState({});
  const load = useCallback(() => {
    api.get('/benefits/checkups').then(r => setCheckups(r.data.data)).catch(() => setCheckups([]));
    api.get('/benefits/cab').then(r => setCabs(r.data.data)).catch(() => setCabs([]));
  }, []);
  useEffect(() => { load(); }, [load]);
  const go = async () => {
    try {
      if (dlg.kind === 'checkup') await api.put(`/benefits/checkups/${dlg.row.id}`, { status: f.status || 'scheduled', scheduledFor: f.scheduledFor || undefined, note: f.note });
      else await api.put(`/benefits/cab/${dlg.row.id}`, { status: f.status || 'approved', vehicle: f.vehicle, driverName: f.driverName, driverPhone: f.driverPhone, note: f.note });
      toast.success('Saved'); setDlg(null); load();
    } catch (e) { toast.error(errMsg(e, 'Failed')); }
  };
  const open = (kind, row, status) => { setF({ status }); setDlg({ kind, row }); };
  return (
    <div className="grid lg:grid-cols-2 gap-4 items-start">
      <Panel title="Health check-ups" right={<Stethoscope size={16} className="text-[#9a9aa8]" />}>
        {!checkups ? <Spin /> : checkups.length === 0 ? <p className="px-5 pb-5 text-[13px] text-[#8a8a98]">No requests.</p> : (
          <ul className="divide-y divide-[#f0f0f5] max-h-[420px] overflow-y-auto">
            {checkups.map(c => (
              <li key={c.id} className="px-5 py-2.5 flex items-center gap-3 text-[13px]">
                <div className="mr-auto min-w-0"><b className="text-[#17113d]">{c.name}</b><span className="block text-[12px] text-[#8a8a98]">{c.department || c.code}{c.preferredDate ? ` · prefers ${fmtDate(c.preferredDate)}` : ''}{c.preferredSlot ? ` ${c.preferredSlot}` : ''}</span></div>
                <Chip s={c.status} />
                {c.status !== 'done' && <button className={btnGhost} onClick={() => open('checkup', c, 'scheduled')}>Schedule</button>}
                {c.status === 'scheduled' && <button className={btnGhost} onClick={() => open('checkup', c, 'done')}>Done</button>}
              </li>))}
          </ul>)}
      </Panel>
      <Panel title="Cab requests" subtitle="Today onwards" right={<Car size={16} className="text-[#9a9aa8]" />}>
        {!cabs ? <Spin /> : cabs.length === 0 ? <p className="px-5 pb-5 text-[13px] text-[#8a8a98]">No requests.</p> : (
          <ul className="divide-y divide-[#f0f0f5] max-h-[420px] overflow-y-auto">
            {cabs.map(c => (
              <li key={c.id} className="px-5 py-2.5 flex items-center gap-3 text-[13px]">
                <div className="mr-auto min-w-0"><b className="text-[#17113d]">{c.name}</b> <span className="text-[#8a8a98] capitalize">· {fmtDate(c.travelDate, { day: 'numeric', month: 'short' })} {c.direction} {c.pickupTime || ''}</span>
                  <span className="block text-[12px] text-[#6b6b7b] truncate">{c.pickupAddress} → {c.dropAddress}</span>
                  {c.vehicle && <span className="block text-[12px] text-[#1f5a35]">{c.vehicle}{c.driverName ? ` · ${c.driverName}` : ''}</span>}</div>
                <Chip s={c.status} />
                <button className={btnGhost} onClick={() => open('cab', c, 'approved')}>{c.status === 'requested' ? 'Arrange' : 'Edit'}</button>
                {c.status === 'requested' && <button className="text-[#a02828]" aria-label="Reject" onClick={() => open('cab', c, 'rejected')}><X size={16} /></button>}
              </li>))}
          </ul>)}
      </Panel>
      {dlg && <Modal title={dlg.kind === 'checkup' ? 'Health check-up' : f.status === 'rejected' ? 'Cannot arrange this cab' : 'Arrange the cab'} sub={dlg.row.name} onClose={() => setDlg(null)}
        footer={<><button className={btnGhost} onClick={() => setDlg(null)}>Cancel</button><button className={btnPrimary} onClick={go}>Save</button></>}>
        {dlg.kind === 'checkup' && f.status === 'scheduled' && <Field label="Date and time"><input type="datetime-local" className={inputCls} value={f.scheduledFor || ''} onChange={e => setF({ ...f, scheduledFor: e.target.value })} /></Field>}
        {dlg.kind === 'cab' && f.status === 'approved' && <>
          <Field label="Vehicle / cab"><input className={inputCls} value={f.vehicle || ''} onChange={e => setF({ ...f, vehicle: e.target.value })} placeholder="e.g. KA01 AB 1234 · Swift" /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Driver"><input className={inputCls} value={f.driverName || ''} onChange={e => setF({ ...f, driverName: e.target.value })} /></Field>
            <Field label="Driver phone"><input className={inputCls} value={f.driverPhone || ''} onChange={e => setF({ ...f, driverPhone: e.target.value })} /></Field></div></>}
        <Field label={f.status === 'rejected' ? 'Reason (shown to the employee)' : 'Note'} hint={f.status === 'rejected' ? '' : '(optional)'}><textarea rows={2} className={areaCls} value={f.note || ''} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
      </Modal>}
    </div>
  );
}

function AdminWellbeing() {
  const [d, setD] = useState(null);
  useEffect(() => { api.get('/benefits/checkins/summary').then(r => setD(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setD({ weeks: [], departments: [], sharedNotes: [], active: 0 }); }); }, []);
  if (!d) return <Spin />;
  const last = d.weeks[d.weeks.length - 1];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[['This week', last ? `${last.responses} of ${d.active}` : '0', 'people checked in'], ['Average', last ? `${last.avg} / 5` : '—', 'this week'], ['Feeling low', last ? String(last.low) : '0', 'rated 1 or 2']].map(([l, v, s]) => (
          <div key={l} className="rounded-2xl border border-[#ececf3] bg-white p-4"><span className="text-[12px] text-[#8a8a98]">{l}</span><b className="block text-[24px] text-[#17113d]">{v}</b><span className="text-[11.5px] text-[#8a8a98]">{s}</span></div>))}
      </div>
      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <Panel title="Last 8 weeks" subtitle="Average mood, 1 to 5">
          <div className="px-5 pb-5 space-y-2">{d.weeks.length === 0 ? <Note>No check-ins yet.</Note> : d.weeks.map(w => (
            <div key={w.week} className="flex items-center gap-3 text-[12.5px]"><span className="w-20 text-[#8a8a98]">{fmtDate(w.week, { day: 'numeric', month: 'short' })}</span>
              <div className="flex-1 h-2 rounded-full bg-[#eeeef4] overflow-hidden"><div className="h-full bg-[linear-gradient(90deg,#e8a33a,#2f8f4e)]" style={{ width: `${(w.avg / 5) * 100}%` }} /></div>
              <span className="w-24 text-right text-[#4a4a5a]">{w.avg} · {w.responses} replies</span></div>))}</div>
        </Panel>
        <Panel title="By department" subtitle="Shown only where 5 or more answered, so nobody can be picked out">
          <div className="px-5 pb-5">{d.departments.length === 0 ? <Note>Not enough replies yet to show departments.</Note> : d.departments.map(x => (
            <div key={x.department} className="flex justify-between text-[13px] py-1"><span>{x.department}</span><b>{x.avg} <span className="font-normal text-[#8a8a98]">({x.responses})</span></b></div>))}</div>
        </Panel>
      </div>
      {d.sharedNotes.length > 0 && <Panel title="Notes people chose to share" subtitle="Last 4 weeks, lowest mood first">
        <ul className="divide-y divide-[#f0f0f5]">{d.sharedNotes.map(n => <li key={n.id} className="px-5 py-2.5 text-[13px]"><b>{n.name}</b> <span className="text-[#8a8a98]">· {MOODS[n.mood - 1][0]} {n.department || ''}</span><span className="block text-[#4a4a5a]">{n.note}</span></li>)}</ul></Panel>}
    </div>
  );
}

function AdminFlex() {
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get('/benefits/flex').then(r => setRows(r.data.data)).catch(() => setRows([])), []);
  useEffect(() => { load(); }, [load]);
  const save = async () => {
    setBusy(true);
    try { const b = { name: form.name, description: form.description, limit: Number(form.limit), isActive: form.isActive !== false };
      if (form.id) await api.put(`/benefits/flex/${form.id}`, b); else await api.post('/benefits/flex', b);
      setForm(null); load(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  const exportCsv = async () => {
    const r = await api.get('/benefits/flex/report');
    const rows2 = [['ID', 'Employee', 'Benefit', 'Amount']].concat(r.data.data.map(x => [x.code, x.name, x.benefit, x.amount]));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows2.map(r2 => r2.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = `flex-benefits-${new Date().getFullYear()}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  if (!rows) return <Spin />;
  return (
    <Panel title="Flexible benefit options" subtitle="What employees can choose to spend their allowance on" right={<div className="flex gap-2"><button className={btnGhost} onClick={exportCsv}>Choices CSV</button><button className={btnPrimary} onClick={() => setForm({ name: '', description: '', limit: '' })}><Plus size={14} /> Add option</button></div>}>
      {rows.length === 0 ? <p className="px-5 pb-5 text-[13px] text-[#8a8a98]">No options yet.</p> : (
        <ul className="divide-y divide-[#f0f0f5]">{rows.map(b => (
          <li key={b.id} className="px-5 py-3 flex items-center gap-3 text-[13px]">
            <div className="mr-auto"><b className="text-[#17113d]">{b.name}</b> {!b.isActive && <Chip s="ended" />}<span className="block text-[12px] text-[#8a8a98]">up to {inr(b.limit)} each · {b.people} chose · {inr(b.chosen)} this year</span></div>
            <button className={btnGhost} onClick={() => setForm(b)}>Edit</button></li>))}</ul>)}
      {form && <Modal title={form.id ? 'Edit option' : 'New option'} onClose={() => setForm(null)} footer={<><button className={btnGhost} onClick={() => setForm(null)}>Cancel</button><button className={btnPrimary} disabled={busy || !form.name.trim() || form.limit === ''} onClick={save}>Save</button></>}>
        <Field label="Name"><input className={inputCls} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Description" hint="(optional)"><input className={inputCls} value={form.description || ''} onChange={e => setForm({ ...form, description: e.target.value })} /></Field>
        <Field label="Yearly limit per person (₹)"><input type="number" min={0} className={inputCls} value={form.limit} onChange={e => setForm({ ...form, limit: e.target.value })} /></Field>
        {form.id && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={form.isActive !== false} onChange={e => setForm({ ...form, isActive: e.target.checked })} /> Active</label>}
      </Modal>}
    </Panel>
  );
}

function AdminSettings() {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/benefits/settings').then(r => setS({ ...r.data.data, flexPool: Number(r.data.data.flexPool) })).catch(e => toast.error(errMsg(e, 'Could not load'))); }, []);
  if (!s) return <Spin />;
  const set = (k) => (e) => setS({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async () => {
    setBusy(true);
    try { await api.put('/benefits/settings', { ...s, flexPool: Number(s.flexPool), cabCutoffHours: Number(s.cabCutoffHours) }); toast.success('Saved'); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  const Tg = ({ k, label }) => <label className="flex items-center gap-2 text-[13.5px] font-semibold text-[#17113d]"><input type="checkbox" checked={!!s[k]} onChange={set(k)} /> {label}</label>;
  return (
    <div className="grid lg:grid-cols-2 gap-4 items-start">
      <Panel title="Counselling"><div className="px-5 pb-5 space-y-3"><Tg k="counsellingEnabled" label="Show counselling details" />
        <Field label="Service name"><input className={inputCls} value={s.counsellingName || ''} onChange={set('counsellingName')} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Phone"><input className={inputCls} value={s.counsellingPhone || ''} onChange={set('counsellingPhone')} /></Field>
          <Field label="Hours"><input className={inputCls} value={s.counsellingHours || ''} onChange={set('counsellingHours')} placeholder="24x7, confidential" /></Field></div>
        <Field label="Note"><textarea rows={2} className={areaCls} value={s.counsellingNote || ''} onChange={set('counsellingNote')} /></Field></div></Panel>
      <Panel title="Other switches"><div className="px-5 pb-5 space-y-3">
        <Tg k="checkupEnabled" label="Yearly health check-up" /><Field label="Check-up note"><textarea rows={2} className={areaCls} value={s.checkupNote || ''} onChange={set('checkupNote')} /></Field>
        <Tg k="checkinEnabled" label="Weekly wellbeing check-in" />
        <Tg k="flexEnabled" label="Flexible benefits" /><Field label="Yearly allowance per person (₹)"><input type="number" min={0} className={inputCls} value={s.flexPool} onChange={set('flexPool')} /></Field>
        <Tg k="cabEnabled" label="Night-shift cab" /><Field label="Book at least … hours ahead"><input type="number" min={0} max={72} className={inputCls} value={s.cabCutoffHours} onChange={set('cabCutoffHours')} /></Field>
        <button className={btnPrimary} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save settings'}</button></div></Panel>
    </div>
  );
}

function Admin() {
  const [tab, setTab] = useState('insurance');
  const tabs = [['insurance', 'Insurance', ShieldCheck], ['requests', 'Check-ups & cabs', Car], ['wellbeing', 'Wellbeing', Smile], ['flex', 'Flexible options', Wallet], ['settings', 'Settings', Cog]];
  return (
    <>
      <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1 flex-wrap">{tabs.map(([k, l, I]) => <button key={k} onClick={() => setTab(k)} className={seg(tab === k)}><I size={14} />{l}</button>)}</div>
      {tab === 'insurance' && <AdminInsurance />}
      {tab === 'requests' && <AdminRequests />}
      {tab === 'wellbeing' && <AdminWellbeing />}
      {tab === 'flex' && <AdminFlex />}
      {tab === 'settings' && <AdminSettings />}
    </>
  );
}

export default function Benefits() {
  const { user } = useAuth();
  const isHR = ['admin', 'director', 'hr_admin'].includes(user?.role);
  const [mode, setMode] = useState('mine');
  return (
    <Page>
      <PageHeader eyebrow="More Services" title="Benefits & wellbeing" subtitle="Insurance, health, counselling, flexible benefits and cabs."
        actions={isHR && <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1"><button className={seg(mode === 'mine')} onClick={() => setMode('mine')}>My benefits</button><button className={seg(mode === 'admin')} onClick={() => setMode('admin')}>Manage (HR)</button></div>} />
      {mode === 'mine' ? <MyBenefits isHR={isHR} onManage={() => setMode('admin')} /> : <Admin />}
    </Page>
  );
}
