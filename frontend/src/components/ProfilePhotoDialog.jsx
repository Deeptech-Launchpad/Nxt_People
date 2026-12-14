import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Upload, Trash2, X, ImagePlus, Check, SwitchCamera, Circle, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';

/* Your profile photo — a proper little studio instead of a plain preview.
 *
 *  - big photo with a living ring, name and role underneath
 *  - change it three ways: pick a file, drag a picture onto the card, paste
 *    one (Ctrl+V), or take one with the camera
 *  - remove it (asks first, inline — no browser pop-up)
 *
 * It never uploads anything itself. Whatever you choose is handed to
 * `onPickFile` / `onPickDataUrl`, which opens the crop step; the parent owns
 * validation and the upload, exactly as before. */

const ACCEPT = 'image/jpeg,image/jpg,image/png,image/webp,image/gif';

function Camera_({ onShot, onBack }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [err, setErr] = useState('');
  const [ready, setReady] = useState(false);
  const [facing, setFacing] = useState('user');
  const [count, setCount] = useState(0);

  const stop = () => { streamRef.current?.getTracks().forEach(t => t.stop()); streamRef.current = null; };
  useEffect(() => {
    let dead = false;
    setReady(false); setErr('');
    if (!navigator.mediaDevices?.getUserMedia) { setErr('This browser cannot open the camera.'); return undefined; }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false })
      .then(s => {
        if (dead) { s.getTracks().forEach(t => t.stop()); return; }
        stop(); streamRef.current = s;
        if (videoRef.current) { videoRef.current.srcObject = s; videoRef.current.play().catch(() => {}); }
        setReady(true);
      })
      .catch(e => setErr(e?.name === 'NotAllowedError' ? 'Camera access is blocked. Allow it in the address bar, or upload a photo instead.' : 'No camera was found on this device.'));
    return () => { dead = true; stop(); };
  }, [facing]);

  const snap = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const side = Math.min(v.videoWidth, v.videoHeight);
    const c = document.createElement('canvas');
    c.width = c.height = Math.min(side, 1024);
    const ctx = c.getContext('2d');
    if (facing === 'user') { ctx.translate(c.width, 0); ctx.scale(-1, 1); } // un-mirror what the person sees
    ctx.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, c.width, c.height);
    stop();
    onShot(c.toDataURL('image/jpeg', 0.92));
  };
  const shoot = () => { setCount(3); };
  useEffect(() => {
    if (!count) return undefined;
    const t = setTimeout(() => (count === 1 ? (setCount(0), snap()) : setCount(count - 1)), 800);
    return () => clearTimeout(t);
  }, [count]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="px-7 pb-7 pt-2">
      <div className="relative mx-auto w-[260px] h-[260px] rounded-full overflow-hidden bg-[#0e0a26] ring-4 ring-white shadow-[0_20px_50px_-20px_rgba(42,34,96,.7)]">
        <video ref={videoRef} playsInline muted className={`w-full h-full object-cover ${facing === 'user' ? '-scale-x-100' : ''}`} />
        {!ready && !err && <div className="absolute inset-0 flex items-center justify-center text-[13px] text-white/70">Starting camera…</div>}
        {err && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-[13px] text-white/85">{err}</div>}
        {count > 0 && <div className="absolute inset-0 flex items-center justify-center bg-black/30 text-white text-[72px] font-bold" key={count} style={{ animation: 'pp-pop .8s ease both' }}>{count}</div>}
        <span className="pointer-events-none absolute inset-3 rounded-full border border-dashed border-white/40" />
      </div>
      <p className="text-center text-[12.5px] text-[#8a8a98] mt-3">Face in the circle, good light in front of you.</p>
      <div className="flex items-center justify-center gap-3 mt-4">
        <button onClick={() => { stop(); onBack(); }} className="h-10 px-4 rounded-xl border border-[#e2e2ea] text-[13px] font-semibold text-[#4a4a5a] hover:bg-[#f4f4f8]">Back</button>
        <button onClick={shoot} disabled={!ready || count > 0} className="h-12 w-12 rounded-full bg-white ring-4 ring-[#2a2260] flex items-center justify-center disabled:opacity-40 hover:scale-105 transition-transform" aria-label="Take photo">
          <Circle size={26} fill="#2a2260" className="text-[#2a2260]" />
        </button>
        <button onClick={() => setFacing(f => (f === 'user' ? 'environment' : 'user'))} className="h-10 w-10 rounded-xl border border-[#e2e2ea] text-[#4a4a5a] hover:bg-[#f4f4f8] flex items-center justify-center" aria-label="Switch camera"><SwitchCamera size={16} /></button>
      </div>
    </div>
  );
}

export default function ProfilePhotoDialog({ open, user, uploading, canChange = true, onClose, onPickFile, onPickDataUrl, onRemove }) {
  const fileRef = useRef(null);
  const [drag, setDrag] = useState(false);
  const [mode, setMode] = useState('view'); // view | camera
  const [confirmRemove, setConfirmRemove] = useState(false);
  const has = !!user?.photoUrl;
  const initials = `${user?.firstName?.[0] || ''}${user?.lastName?.[0] || ''}`.toUpperCase();

  useEffect(() => { if (open) { setMode('view'); setConfirmRemove(false); setDrag(false); } }, [open]);

  // Ctrl+V with an image on the clipboard.
  useEffect(() => {
    if (!open || !canChange) return undefined;
    const onPaste = (e) => {
      const f = [...(e.clipboardData?.files || [])].find(x => /^image\//.test(x.type));
      if (f) { e.preventDefault(); onPickFile(f); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, canChange, onPickFile]);

  const drop = useCallback((e) => {
    e.preventDefault(); setDrag(false);
    if (!canChange) return;
    const f = [...(e.dataTransfer?.files || [])].find(x => /^image\//.test(x.type));
    if (f) onPickFile(f); else toast.error('Drop an image file (JPG, PNG or WebP)');
  }, [canChange, onPickFile]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[#0b0820]/60 backdrop-blur-md"
      style={{ animation: 'pp-fade .2s ease both' }} onClick={onClose} role="dialog" aria-modal="true" aria-label="Profile photo">
      <style>{`
        @keyframes pp-fade{from{opacity:0}to{opacity:1}}
        @keyframes pp-in{from{opacity:0;transform:translateY(18px) scale(.96)}to{opacity:1;transform:none}}
        @keyframes pp-spin{to{transform:rotate(360deg)}}
        @keyframes pp-pop{from{transform:scale(1.6);opacity:0}to{transform:scale(1);opacity:1}}
        @keyframes pp-drift{0%{transform:translate(0,0)}100%{transform:translate(30px,18px)}}
        .pp-ring{background:conic-gradient(from 0deg,#b0c838,#30c0e8,#9b7cf0,#e68ab8,#b0c838);animation:pp-spin 9s linear infinite}
        @media (prefers-reduced-motion:reduce){.pp-ring,.pp-blob{animation:none!important}}
      `}</style>
      <div className="relative w-full max-w-[440px] rounded-[28px] bg-white shadow-[0_40px_90px_-30px_rgba(14,10,38,.8)] overflow-hidden"
        style={{ animation: 'pp-in .35s cubic-bezier(.2,.9,.25,1.05) both' }}
        onClick={e => e.stopPropagation()}
        onDragOver={e => { e.preventDefault(); if (canChange) setDrag(true); }}
        onDragLeave={e => { if (e.currentTarget === e.target) setDrag(false); }}
        onDrop={drop}>

        {/* living header */}
        <div className="relative h-[132px] bg-[linear-gradient(135deg,#1c1450,#2a2260_45%,#1b5fa0)] overflow-hidden">
          <span className="pp-blob absolute -top-10 -left-6 w-56 h-56 rounded-full bg-[#b0c838]/35 blur-3xl" style={{ animation: 'pp-drift 9s ease-in-out infinite alternate' }} />
          <span className="pp-blob absolute -bottom-16 right-0 w-64 h-64 rounded-full bg-[#9b7cf0]/45 blur-3xl" style={{ animation: 'pp-drift 11s ease-in-out infinite alternate-reverse' }} />
          <button onClick={onClose} aria-label="Close" className="absolute top-3.5 right-3.5 w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center backdrop-blur transition-colors"><X size={17} /></button>
          <span className="absolute top-4 left-5 text-[11px] font-semibold uppercase tracking-[.18em] text-white/70 flex items-center gap-1.5"><Sparkles size={12} /> Profile photo</span>
        </div>

        {mode === 'camera' ? (
          <div className="-mt-6 relative"><div className="h-6" /><Camera_ onBack={() => setMode('view')} onShot={(url) => { setMode('view'); onPickDataUrl(url); }} /></div>
        ) : (
          <div className="px-7 pb-7 -mt-[84px] relative">
            <div className="relative mx-auto w-[172px] h-[172px]">
              <span className="pp-ring absolute -inset-[5px] rounded-full opacity-90" />
              <span className="absolute -inset-[5px] rounded-full bg-white scale-[.955]" />
              <div className="absolute inset-0 rounded-full overflow-hidden bg-[#ecebf3] ring-[5px] ring-white group">
                {has ? <img src={user.photoUrl} alt="" className="w-full h-full object-cover" />
                  : <div className="w-full h-full flex items-center justify-center text-[56px] font-bold text-[#2a2260] bg-[linear-gradient(135deg,#e8e6f6,#d3e6f6)]">{initials || '·'}</div>}
                {canChange && (
                  <button onClick={() => fileRef.current?.click()} disabled={uploading}
                    className="absolute inset-0 bg-[#140f3a]/55 text-white opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1 text-[12px] font-semibold">
                    <Camera size={22} /> {has ? 'Change' : 'Add photo'}
                  </button>)}
              </div>
            </div>

            <div className="text-center mt-4">
              <h3 className="text-[21px] font-bold text-[#17113d] leading-tight">{user?.firstName} {user?.lastName}</h3>
              <p className="text-[13px] text-[#6b6b7b] mt-0.5">{user?.designation || 'Employee'}{user?.department ? ` · ${user.department}` : ''}</p>
              {user?.employeeId && <span className="inline-block mt-2 px-2.5 py-1 rounded-full bg-[#f1f0f8] text-[11.5px] font-semibold text-[#2a2260] tracking-wide">{user.employeeId}</span>}
            </div>

            {canChange ? (
              <>
                <div className="grid grid-cols-2 gap-2.5 mt-6">
                  <button onClick={() => fileRef.current?.click()} disabled={uploading}
                    className="h-12 rounded-2xl bg-[#2a2260] hover:bg-[#1f184d] text-white text-[14px] font-semibold flex items-center justify-center gap-2 shadow-[0_14px_26px_-14px_rgba(42,34,96,.9)] transition-colors disabled:opacity-60">
                    <Upload size={16} /> {uploading ? 'Uploading…' : 'Upload photo'}
                  </button>
                  <button onClick={() => setMode('camera')} disabled={uploading}
                    className="h-12 rounded-2xl border border-[#d9d6ee] bg-white hover:bg-[#f6f5fc] text-[#2a2260] text-[14px] font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60">
                    <Camera size={16} /> Take photo
                  </button>
                </div>

                <div className="mt-3.5 rounded-2xl border border-dashed border-[#d9d6ee] bg-[#faf9fe] px-4 py-3 flex items-center gap-3 text-[12.5px] text-[#6b6b7b]">
                  <ImagePlus size={18} className="text-[#7a6fd0] flex-shrink-0" />
                  <span><b className="text-[#2a2260]">Drag a picture here</b> or paste it with Ctrl+V. JPG, PNG or WebP, up to 10 MB.</span>
                </div>

                <ul className="mt-3.5 grid grid-cols-3 gap-2 text-[11.5px] text-[#6b6b7b]">
                  {['Face centred', 'Good light', 'Plain background'].map(t => (
                    <li key={t} className="flex items-center gap-1 justify-center rounded-lg bg-[#f4f9ec] text-[#4a6a14] py-1.5"><Check size={12} /> {t}</li>))}
                </ul>

                {has && (
                  <div className="mt-4 text-center">
                    {!confirmRemove
                      ? <button onClick={() => setConfirmRemove(true)} className="text-[12.5px] font-semibold text-[#b04040] hover:underline inline-flex items-center gap-1"><Trash2 size={13} /> Remove photo</button>
                      : <div className="inline-flex items-center gap-2 text-[12.5px] bg-[#fdf0f0] border border-[#f3cfcf] rounded-xl px-3 py-2">
                          <span className="text-[#8a2a2a]">Go back to your initials?</span>
                          <button onClick={() => { setConfirmRemove(false); onRemove(); }} className="font-semibold text-white bg-[#c04545] hover:bg-[#a83a3a] rounded-lg px-2.5 py-1">Remove</button>
                          <button onClick={() => setConfirmRemove(false)} className="font-semibold text-[#6b6b7b] px-1.5">Keep</button>
                        </div>}
                  </div>)}
              </>
            ) : (
              <p className="mt-6 text-center text-[12.5px] text-[#8a8a98] bg-[#f7f7fa] rounded-xl px-4 py-3">Your organisation has switched off changing the profile picture. Ask HR if you need it updated.</p>
            )}
          </div>
        )}

        {drag && canChange && (
          <div className="absolute inset-0 z-10 bg-[#2a2260]/85 backdrop-blur-sm flex flex-col items-center justify-center text-white pointer-events-none" style={{ animation: 'pp-fade .15s ease both' }}>
            <span className="w-20 h-20 rounded-full border-2 border-dashed border-white/70 flex items-center justify-center mb-3"><ImagePlus size={32} /></span>
            <b className="text-[17px]">Drop to use as your photo</b>
            <span className="text-[12.5px] text-white/70 mt-1">You will be able to position it next</span>
          </div>)}
        <input ref={fileRef} type="file" accept={ACCEPT} className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) onPickFile(f); e.target.value = ''; }} />
      </div>
    </div>,
    document.body
  );
}
