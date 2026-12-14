import React, { useCallback, useEffect, useState } from 'react';
import { Moon, Loader2, Plus, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, Avatar, btnPrimary, btnGhost } from '../../components/page/Kit';
import Modal, { Field, inputCls, areaCls, errMsg, fmtDate } from '../../components/page/Modal';

/* Night-shift safety — consent and transport records for women rostered on
 * night shifts. HR chooses whether a missing record only warns or blocks. */

const MODES = [['off', 'Off', 'No check is made.'], ['warn', 'Warn', 'Assigning a night shift works, but HR is told a record is missing.'], ['require', 'Require', 'A night shift cannot be assigned until a safety record exists.']];
const Spin = () => <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>;
const fullName = (p) => `${p.firstName} ${p.lastName || ''}`.trim();

function AddModal({ preset, people, onClose, onDone }) {
  const [f, setF] = useState({ employeeId: preset || '', consentOn: new Date().toLocaleDateString('en-CA'), transportNote: '', validUntil: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF(s => ({ ...s, [k]: e.target.value }));
  const go = async () => {
    setBusy(true);
    try { const r = await api.post('/night-safety/records', f); toast.success(r.data.message); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Modal title="Add safety record" sub="Her written consent and the transport arranged for night shifts." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button>
        <button onClick={go} disabled={busy || !f.employeeId || f.transportNote.trim().length < 3} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />} Save</button></>}>
      <div className="space-y-3">
        <Field label="Employee">
          <select value={f.employeeId} onChange={set('employeeId')} className={inputCls}>
            <option value="">Choose…</option>
            {people.map(p => <option key={p.id} value={p.id}>{fullName(p)}</option>)}
          </select>
        </Field>
        <Field label="Consent given on"><input type="date" value={f.consentOn} onChange={set('consentOn')} className={inputCls} /></Field>
        <Field label="Transport arranged"><textarea rows={2} value={f.transportNote} onChange={set('transportNote')} className={areaCls} maxLength={500} placeholder="e.g. Company cab, drop at home gate, escort till 6 AM" /></Field>
        <Field label="Valid until" hint="(optional — leave empty for no end)"><input type="date" value={f.validUntil} onChange={set('validUntil')} className={inputCls} /></Field>
      </div>
    </Modal>
  );
}

export default function NightSafety() {
  const [data, setData] = useState(null);
  const [add, setAdd] = useState(null);
  const load = useCallback(() => { api.get('/night-safety').then(r => setData(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setData({ settings: { mode: 'off' }, records: [], missing: [] }); }); }, []);
  useEffect(load, [load]);
  const save = async (patch) => { try { await api.put('/night-safety/settings', patch); toast.success('Saved'); load(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } };
  const revoke = async (id) => { try { await api.put(`/night-safety/records/${id}/revoke`); toast.success('Record withdrawn'); load(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } };
  if (!data) return <Page><PageHeader eyebrow="Attendance" title="Night shift safety" /><Spin /></Page>;
  const s = data.settings;
  const active = data.records.filter(r => !r.revokedAt);
  return (
    <Page>
      <PageHeader eyebrow="Attendance" title="Night shift safety" subtitle="Consent and transport for women on night shifts."
        actions={<button onClick={() => setAdd('')} className={`${btnPrimary} h-9`}><Plus size={14} /> Add record</button>} />
      <Panel title="Rule" subtitle="Which shifts count as night shifts depends on your state's law — set the window to suit.">
        <div className="px-5 py-4 space-y-4">
          <div className="grid sm:grid-cols-3 gap-2">
            {MODES.map(([k, l, d]) => (
              <button key={k} onClick={() => save({ mode: k })} className={`text-left rounded-xl border p-3 ${s.mode === k ? 'border-[#5b3fd0] bg-[#f3f0ff]' : 'border-[#e6e6ee] hover:bg-[#f9f9fc]'}`}>
                <b className="block text-[13.5px] text-[#17113d]">{l}</b><small className="text-[12px] text-[#8a8a98]">{d}</small>
              </button>))}
          </div>
          <div className="flex items-center gap-3 flex-wrap text-[13px] text-[#4a4a5a]">
            <Moon size={15} className="text-[#5b3fd0]" /> Night window
            <input type="time" defaultValue={s.nightFrom || '20:00'} key={`f${s.nightFrom}`} onBlur={e => e.target.value !== (s.nightFrom || '20:00') && save({ nightFrom: e.target.value })} className={`${inputCls} !w-[120px]`} />
            to
            <input type="time" defaultValue={s.nightTo || '06:00'} key={`t${s.nightTo}`} onBlur={e => e.target.value !== (s.nightTo || '06:00') && save({ nightTo: e.target.value })} className={`${inputCls} !w-[120px]`} />
          </div>
        </div>
      </Panel>

      {s.mode !== 'off' && data.missing.length > 0 && (
        <Panel title={`${data.missing.length} on a night shift without a record`} subtitle="Their usual shift is a night shift.">
          <ul className="divide-y divide-[#f0f0f5]">
            {data.missing.map(m => (
              <li key={m.id} className="flex items-center gap-3 px-5 py-3">
                <span className="mr-auto"><b className="text-[13.5px] text-[#17113d]">{m.name}</b> <small className="text-[#8a8a98]">{m.shiftName}</small></span>
                <button onClick={() => setAdd(m.id)} className={`${btnPrimary} h-8`}>Add record</button>
              </li>))}
          </ul>
        </Panel>)}

      <Panel title="Safety records" subtitle={`${active.length} active`}>
        {data.records.length === 0 ? <Empty icon={ShieldCheck} title="No records yet" text="Add one when a woman agrees to work night shifts." />
          : <ul className="divide-y divide-[#f0f0f5]">
            {data.records.map(r => (
              <li key={r.id} className={`flex items-center gap-3 px-5 py-3 ${r.revokedAt ? 'opacity-50' : ''}`}>
                <Avatar first={r.firstName} last={r.lastName} size={32} />
                <div className="mr-auto min-w-0">
                  <p className="text-[13.5px] font-semibold text-[#17113d]">{fullName(r)} <small className="font-normal text-[#8a8a98]">{r.employeeCode}</small></p>
                  <p className="text-[12.5px] text-[#8a8a98]">Consent {fmtDate(r.consentOn)}{r.validUntil ? ` · until ${fmtDate(r.validUntil)}` : ''} · {r.transportNote}</p>
                </div>
                {r.revokedAt ? <span className="text-[11.5px] text-[#8a8a98]">Withdrawn</span> : <button onClick={() => revoke(r.id)} className={`${btnGhost} h-8`}>Withdraw</button>}
              </li>))}
          </ul>}
      </Panel>
      {add !== null && <AddModal preset={add} people={data.women || []} onClose={() => setAdd(null)} onDone={() => { setAdd(null); load(); }} />}
    </Page>
  );
}
