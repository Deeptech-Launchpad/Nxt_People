import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Camera, Tablet, Copy, RotateCw, Plus, Loader2 } from 'lucide-react';
import api from '../../../utils/api';
import Modal, { Field, inputCls, errMsg, fmtDate } from '../../../components/page/Modal';
import { btnPrimary, btnGhost } from '../../../components/page/Kit';
import { askConfirm } from '../../../utils/confirm';

/* Settings → Attendance → Methods: selfie at check-in and the entrance tablet. */

function SelfieImg({ id }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let url; let dead = false;
    api.get(`/attendance-methods/selfies/${id}/image`, { responseType: 'blob' }).then(r => { if (!dead) { url = URL.createObjectURL(r.data); setSrc(url); } }).catch(() => {});
    return () => { dead = true; if (url) URL.revokeObjectURL(url); };
  }, [id]);
  return src ? <img src={src} alt="" className="w-full h-full object-cover" /> : <span className="w-full h-full bg-slate-100 block" />;
}

export default function SelfieKioskSettings() {
  const [s, setS] = useState(null);
  const [kiosks, setKiosks] = useState([]);
  const [selfies, setSelfies] = useState(null);
  const [log, setLog] = useState([]);
  const [form, setForm] = useState(null);
  const [reveal, setReveal] = useState(null); // { name, token }
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.get('/attendance-methods/settings').then(r => setS(r.data.data)).catch(e => toast.error(errMsg(e, 'Could not load')));
    api.get('/attendance-methods/kiosks').then(r => setKiosks(r.data.data)).catch(() => {});
    api.get('/attendance-methods/selfies').then(r => setSelfies(r.data.data)).catch(() => setSelfies([]));
    api.get('/attendance-methods/kiosk-log').then(r => setLog(r.data.data)).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const save = async (next) => {
    setS(next);
    try { await api.put('/attendance-methods/settings', next); toast.success('Saved'); } catch (e) { toast.error(errMsg(e, 'Could not save')); load(); }
  };
  const linkFor = (t) => `${window.location.origin}/kiosk?token=${t}`;
  const saveKiosk = async () => {
    setBusy(true);
    try {
      const body = { ...form, latitude: form.latitude === '' ? null : form.latitude, longitude: form.longitude === '' ? null : form.longitude };
      if (form.id) { await api.put(`/attendance-methods/kiosks/${form.id}`, body); toast.success('Saved'); }
      else { const r = await api.post('/attendance-methods/kiosks', body); setReveal({ name: form.name, token: r.data.token }); }
      setForm(null); load();
    } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  const rotate = async (k) => {
    if (!await askConfirm(`Replace the link for "${k.name}"? The tablet using the old one stops working until you open the new link on it.`)) return;
    try { const r = await api.post(`/attendance-methods/kiosks/${k.id}/rotate`); setReveal({ name: k.name, token: r.data.token }); } catch (e) { toast.error(errMsg(e, 'Failed')); }
  };
  const here = () => navigator.geolocation?.getCurrentPosition(p => setForm(f => ({ ...f, latitude: +p.coords.latitude.toFixed(6), longitude: +p.coords.longitude.toFixed(6) })), () => toast.error('Could not read your location'));

  if (!s) return <div className="flex justify-center py-10"><Loader2 className="animate-spin text-slate-400" /></div>;
  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl px-6 py-5">
        <h2 className="text-[16px] font-semibold text-slate-800 flex items-center gap-2"><Camera size={17} /> Selfie at check-in</h2>
        <p className="text-[13.5px] text-slate-500 mt-1.5">A photo is taken with each check-in so HR can see who punched. It is kept only for the days below, then deleted, and only HR and the person in it can open it.</p>
        <div className="mt-4 grid sm:grid-cols-2 gap-4 max-w-[560px]">
          <Field label="Selfie"><select className={inputCls} value={s.selfieMode} onChange={e => save({ ...s, selfieMode: e.target.value })}>
            <option value="off">Off</option><option value="optional">Optional — employee can skip</option><option value="required">Required to check in</option></select></Field>
          <Field label="Keep photos for (days)"><input type="number" min={7} max={365} className={inputCls} value={s.retentionDays} onChange={e => setS({ ...s, retentionDays: e.target.value })} onBlur={() => save({ ...s, retentionDays: Number(s.retentionDays) })} /></Field>
        </div>
        <details className="mt-4"><summary className="text-[13px] font-semibold text-slate-700 cursor-pointer">Today's selfies ({selfies?.length ?? '…'})</summary>
          <div className="mt-3 grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-8 gap-3">
            {(selfies || []).map(x => (
              <div key={x.id} className="text-center"><div className="aspect-square rounded-xl overflow-hidden"><SelfieImg id={x.id} /></div>
                <p className="text-[11.5px] font-medium text-slate-700 truncate mt-1">{x.name}</p><p className="text-[10.5px] text-slate-400">{new Date(x.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}{x.source === 'kiosk' ? ' · tablet' : ''}</p></div>))}
            {selfies?.length === 0 && <p className="text-[13px] text-slate-400 col-span-full">No selfies today.</p>}
          </div></details>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl px-6 py-5">
        <div className="flex items-start gap-3">
          <div className="mr-auto"><h2 className="text-[16px] font-semibold text-slate-800 flex items-center gap-2"><Tablet size={17} /> Entrance tablet (kiosk)</h2>
            <p className="text-[13.5px] text-slate-500 mt-1.5">A tablet at the door where people check in or out with their employee ID and a personal PIN. It uses the same shift, late and location rules as the app.</p></div>
          <button role="switch" aria-checked={s.kioskEnabled} onClick={() => save({ ...s, kioskEnabled: !s.kioskEnabled })} className={`w-11 h-6 rounded-full relative flex-shrink-0 mt-1 ${s.kioskEnabled ? 'bg-blue-600' : 'bg-slate-300'}`}>
            <span className={`absolute top-0.5 w-5 h-5 bg-white rounded-full transition-all ${s.kioskEnabled ? 'left-[22px]' : 'left-0.5'}`} /></button>
        </div>
        <div className="mt-4">
          <button className={btnPrimary} onClick={() => setForm({ name: '', locationName: '', latitude: '', longitude: '' })}><Plus size={14} /> Add a tablet</button>
          {kiosks.length > 0 && (
            <ul className="mt-3 divide-y divide-slate-100 border border-slate-100 rounded-xl">
              {kiosks.map(k => (
                <li key={k.id} className="px-4 py-3 flex items-center gap-3 text-[13.5px]">
                  <div className="mr-auto min-w-0"><b className="text-slate-800">{k.name}</b> {!k.isActive && <span className="text-[11px] text-red-600">switched off</span>}
                    <span className="block text-[12px] text-slate-400">{k.locationName || 'No location name'} · {k.latitude != null ? 'position set' : 'no position (late/office check uses the network only)'} · last seen {k.lastSeenAt ? new Date(k.lastSeenAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never'}</span></div>
                  <button className={btnGhost} onClick={() => setForm({ ...k, latitude: k.latitude ?? '', longitude: k.longitude ?? '' })}>Edit</button>
                  <button className={btnGhost} onClick={() => rotate(k)} title="Replace link"><RotateCw size={14} /> New link</button>
                </li>))}
            </ul>)}
        </div>
        {log.length > 0 && <details className="mt-4"><summary className="text-[13px] font-semibold text-slate-700 cursor-pointer">Recent tablet activity</summary>
          <ul className="mt-2 divide-y divide-slate-100 text-[12.5px] max-h-64 overflow-y-auto">
            {log.map(l => <li key={l.id} className="py-1.5 flex gap-2"><span className="text-slate-400 w-28 shrink-0">{new Date(l.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
              <span className="w-28 shrink-0 truncate">{l.name || l.code || '—'}</span><span className={`w-14 shrink-0 font-semibold ${l.outcome === 'ok' ? 'text-emerald-600' : 'text-red-600'}`}>{l.outcome}</span><span className="text-slate-500 truncate">{l.action} · {l.detail}</span></li>)}</ul></details>}
      </div>

      {form && <Modal title={form.id ? 'Edit tablet' : 'Add a tablet'} onClose={() => setForm(null)}
        footer={<><button className={btnGhost} onClick={() => setForm(null)}>Cancel</button><button className={btnPrimary} disabled={busy || !form.name.trim()} onClick={saveKiosk}>{busy ? 'Saving…' : 'Save'}</button></>}>
        <Field label="Name"><input className={inputCls} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Main gate" /></Field>
        <Field label="Location name" hint="(shown on the tablet and in attendance)"><input className={inputCls} value={form.locationName || ''} onChange={e => setForm({ ...form, locationName: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Latitude"><input type="number" step="any" className={inputCls} value={form.latitude} onChange={e => setForm({ ...form, latitude: e.target.value })} /></Field>
          <Field label="Longitude"><input type="number" step="any" className={inputCls} value={form.longitude} onChange={e => setForm({ ...form, longitude: e.target.value })} /></Field></div>
        <button className={btnGhost} onClick={here} type="button">Use my current position</button>
        <p className="text-[12px] text-slate-400">The position lets the app know a tablet check-in happened at the office. Stand at the tablet's spot when you use the button.</p>
        {form.id && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={form.isActive !== false} onChange={e => setForm({ ...form, isActive: e.target.checked })} /> Active</label>}
      </Modal>}

      {reveal && <Modal title={`Set up "${reveal.name}"`} sub="Shown once — copy it now." onClose={() => setReveal(null)} footer={<button className={btnPrimary} onClick={() => setReveal(null)}>Done</button>}>
        <p className="text-[13px] text-slate-600">Open this link in the tablet's browser, once. It remembers the tablet after that.</p>
        <textarea readOnly rows={3} className="w-full p-3 rounded-xl border border-slate-200 text-[12px] font-mono" value={linkFor(reveal.token)} onFocus={e => e.target.select()} />
        <button className={btnGhost} onClick={() => { navigator.clipboard?.writeText(linkFor(reveal.token)); toast.success('Copied'); }}><Copy size={14} /> Copy link</button>
        <p className="text-[12px] text-amber-700">Anyone with this link can use the tablet's check-in screen (they still need a person's ID and PIN). If the tablet is lost, use "New link".</p>
      </Modal>}
    </div>
  );
}
