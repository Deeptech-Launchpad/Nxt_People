import React, { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Delete, LogIn, LogOut, Loader2, CheckCircle2, XCircle, Clock } from 'lucide-react';
import { useCamera } from '../components/SelfieCapture';

/* The entrance tablet. Not signed in as anybody: it carries a device token HR
 * created (kept in this browser's localStorage), and each person types their
 * employee ID and personal PIN. The punch goes through the normal attendance
 * rules on the server. Opened once as /kiosk?token=… to set the tablet up. */

const KEY = 'nxt-kiosk-token';
const http = axios.create({ baseURL: '/api' });

export default function Kiosk() {
  const [token, setToken] = useState(() => localStorage.getItem(KEY) || '');
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState('');
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [field, setField] = useState('code');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { ok, text }
  const [now, setNow] = useState(new Date());
  const timer = useRef(null);

  // First open with ?token=… stores it and removes it from the address bar.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('token');
    if (t) { localStorage.setItem(KEY, t); setToken(t); window.history.replaceState({}, '', '/kiosk'); }
  }, []);
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(i); }, []);

  const headers = { 'x-kiosk-token': token };
  useEffect(() => {
    if (!token) return;
    http.get('/kiosk/ping', { headers: { 'x-kiosk-token': token } })
      .then(r => { setInfo(r.data.data); setErr(''); })
      .catch(e => setErr(e.response?.data?.message || 'Cannot reach the server.'));
  }, [token]);

  const needCamera = info && info.selfieMode !== 'off';
  const { videoRef, state: cam, snap } = useCamera(!!needCamera);

  const reset = useCallback(() => { setCode(''); setPin(''); setField('code'); }, []);
  const press = (d) => {
    if (busy || result) return;
    if (field === 'code') setCode(c => (c + d).slice(0, 20));
    else setPin(p => (p + d).slice(0, 6));
  };
  const back = () => (field === 'code' ? setCode(c => c.slice(0, -1)) : setPin(p => p.slice(0, -1)));

  const punch = async (action) => {
    if (!code || pin.length < 4) { setResult({ ok: false, text: 'Enter your employee ID and a PIN of 4 to 6 digits.' }); return; }
    setBusy(true);
    try {
      const selfie = action === 'in' && needCamera ? snap() : undefined;
      const r = await http.post('/kiosk/punch', { code, pin, action, selfie }, { headers });
      setResult({ ok: true, text: `${action === 'in' ? 'Welcome' : 'Goodbye'}, ${r.data.data.name}`, sub: r.data.data.message });
    } catch (e) {
      setResult({ ok: false, text: e.response?.data?.message || 'Could not record that. Please try again.' });
    } finally { setBusy(false); reset(); }
  };
  useEffect(() => {
    if (!result) return undefined;
    timer.current = setTimeout(() => setResult(null), result.ok ? 4000 : 6000);
    return () => clearTimeout(timer.current);
  }, [result]);

  if (!token || err) {
    return (
      <div className="min-h-screen bg-[#13102e] text-white flex items-center justify-center p-6 text-center">
        <div><h1 className="text-[26px] font-bold">Entrance tablet</h1>
          <p className="mt-3 text-white/70 max-w-md">{err || 'This tablet is not set up yet. HR can create a tablet in Settings → Attendance → Methods and open the link it gives.'}</p>
          {token && <button onClick={() => { localStorage.removeItem(KEY); setToken(''); setErr(''); }} className="mt-5 px-4 h-10 rounded-xl border border-white/30 text-[13px]">Forget this tablet</button>}
        </div>
      </div>);
  }

  const shown = field === 'code' ? code : '•'.repeat(pin.length);
  return (
    <div className="min-h-screen bg-[linear-gradient(160deg,#1b1650,#0f0c28)] text-white flex flex-col items-center justify-center p-4 select-none">
      <div className="text-center mb-5">
        <p className="text-[13px] tracking-[.2em] uppercase text-white/50">{info?.location || info?.name || 'Entrance'}</p>
        <p className="text-[48px] font-bold leading-none mt-1">{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</p>
        <p className="text-[14px] text-white/60 mt-1">{now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </div>

      {result ? (
        <div className={`w-full max-w-[420px] rounded-3xl p-8 text-center ${result.ok ? 'bg-[#e8f5ec] text-[#1f5a35]' : 'bg-[#fdecec] text-[#a02828]'}`}>
          {result.ok ? <CheckCircle2 size={56} className="mx-auto" /> : <XCircle size={56} className="mx-auto" />}
          <p className="text-[22px] font-bold mt-3">{result.text}</p>
          {result.sub && <p className="text-[14px] mt-1 opacity-80">{result.sub}</p>}
        </div>
      ) : (
        <div className="w-full max-w-[420px]">
          {needCamera && (
            <div className="mx-auto mb-4 w-28 h-28 rounded-full overflow-hidden bg-black/30 border-2 border-white/20">
              <video ref={videoRef} playsInline muted className="w-full h-full object-cover" style={{ transform: 'scaleX(-1)' }} />
            </div>)}
          {needCamera && cam !== 'ready' && <p className="text-center text-[12px] text-[#f5c26b] mb-2">{cam === 'starting' ? 'Starting camera…' : 'Camera is not available — allow it for this page.'}</p>}
          <div className="grid grid-cols-2 gap-2.5 mb-3">
            {[['code', 'Employee ID', code], ['pin', 'PIN', '•'.repeat(pin.length)]].map(([k, l, v]) => (
              <button key={k} onClick={() => setField(k)} className={`rounded-2xl px-4 py-3 text-left border ${field === k ? 'border-[#b0c838] bg-white/10' : 'border-white/15 bg-white/5'}`}>
                <span className="text-[11px] uppercase tracking-wider text-white/50">{l}</span>
                <span className="block text-[22px] font-semibold h-8 truncate">{v || <span className="text-white/25">—</span>}</span>
              </button>))}
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <button key={d} onClick={() => press(d)} className="h-16 rounded-2xl bg-white/10 active:bg-white/25 text-[26px] font-semibold">{d}</button>)}
            <button onClick={() => { setField(f => (f === 'code' ? 'pin' : 'code')); }} className="h-16 rounded-2xl bg-white/5 text-[12px] text-white/70">{field === 'code' ? 'Next: PIN' : 'Back: ID'}</button>
            <button onClick={() => press('0')} className="h-16 rounded-2xl bg-white/10 active:bg-white/25 text-[26px] font-semibold">0</button>
            <button onClick={back} aria-label="Delete" className="h-16 rounded-2xl bg-white/5 flex items-center justify-center"><Delete size={22} /></button>
          </div>
          <div className="grid grid-cols-2 gap-2.5 mt-3">
            <button disabled={busy} onClick={() => punch('in')} className="h-14 rounded-2xl bg-[#b0c838] text-[#1a2306] font-bold text-[16px] flex items-center justify-center gap-2 disabled:opacity-60">{busy ? <Loader2 className="animate-spin" size={18} /> : <LogIn size={18} />} Check in</button>
            <button disabled={busy} onClick={() => punch('out')} className="h-14 rounded-2xl bg-white text-[#17113d] font-bold text-[16px] flex items-center justify-center gap-2 disabled:opacity-60"><LogOut size={18} /> Check out</button>
          </div>
          <p className="text-center text-[11.5px] text-white/40 mt-4 flex items-center justify-center gap-1"><Clock size={12} /> Set or change your PIN in Nxt People → Profile → Security</p>
        </div>)}
    </div>
  );
}
