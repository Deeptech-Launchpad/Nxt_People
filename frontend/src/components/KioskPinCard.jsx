import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Tablet } from 'lucide-react';
import api from '../utils/api';

/* Profile → the personal PIN used at the entrance tablet. Needs the account
 * password to set or change, so a borrowed session cannot create one. */
export default function KioskPinCard({ onSaved }) {
  const [st, setSt] = useState(null);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ pin: '', again: '', currentPassword: '' });
  const [busy, setBusy] = useState(false);
  const load = () => api.get('/attendance-methods/my-pin').then(r => setSt(r.data.data)).catch(() => setSt(null));
  useEffect(() => { load(); }, []);
  if (!st) return null;
  const save = async () => {
    if (f.pin !== f.again) return toast.error('The two PINs do not match');
    setBusy(true);
    try { const r = await api.put('/attendance-methods/my-pin', { pin: f.pin, currentPassword: f.currentPassword }); toast.success(r.data.message); setOpen(false); setF({ pin: '', again: '', currentPassword: '' }); load(); onSaved?.(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save the PIN'); } finally { setBusy(false); }
  };
  const inp = 'w-full h-10 px-3 rounded-lg border border-slate-300 text-[14px] outline-none focus:border-blue-500';
  return (
    <div className="bg-white border border-slate-200 rounded-xl px-6 py-5">
      <div className="flex items-center gap-3">
        <span className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center"><Tablet size={17} className="text-slate-600" /></span>
        <div className="mr-auto"><h3 className="text-[15px] font-semibold text-slate-800">Entrance tablet PIN</h3>
          <p className="text-[13px] text-slate-500">Check in or out at the office tablet with your employee ID <b>{st.employeeCode}</b> and this PIN. {st.hasPin ? 'A PIN is set.' : 'No PIN yet.'}</p></div>
        <button onClick={() => setOpen(o => !o)} className="text-[14px] font-semibold text-blue-600">{st.hasPin ? 'Change' : 'Set PIN'}</button>
      </div>
      {open && (
        <div className="mt-4 grid sm:grid-cols-3 gap-3 max-w-[640px]">
          <input type="password" inputMode="numeric" maxLength={6} placeholder="New PIN (4–6 digits)" className={inp} value={f.pin} onChange={e => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} />
          <input type="password" inputMode="numeric" maxLength={6} placeholder="Repeat PIN" className={inp} value={f.again} onChange={e => setF({ ...f, again: e.target.value.replace(/\D/g, '') })} />
          <input type="password" placeholder="Your account password" className={inp} value={f.currentPassword} onChange={e => setF({ ...f, currentPassword: e.target.value })} />
          <button disabled={busy || f.pin.length < 4 || !f.currentPassword} onClick={save} className="h-10 px-4 rounded-lg bg-blue-600 text-white text-[14px] font-semibold disabled:opacity-50 sm:col-span-3 sm:w-40">{busy ? 'Saving…' : 'Save PIN'}</button>
        </div>)}
    </div>
  );
}
