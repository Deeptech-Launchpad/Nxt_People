import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, RefreshCcw, Check, X, VideoOff } from 'lucide-react';

/* Selfie at check-in.
 *  - useCamera(): starts the front camera and hands back a ref for a <video>
 *    plus snap(), which returns a small JPEG data URL (long side 480 px — enough
 *    to recognise a face, small enough to store cheaply and keep briefly).
 *  - SelfieCaptureModal: the screen the check-in flow shows. */

export function useCamera(active = true) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [state, setState] = useState('starting'); // starting | ready | denied | unsupported

  useEffect(() => {
    if (!active) return undefined;
    let dead = false;
    if (!navigator.mediaDevices?.getUserMedia) { setState('unsupported'); return undefined; }
    setState('starting');
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } }, audio: false })
      .then(stream => {
        if (dead) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) { videoRef.current.srcObject = stream; videoRef.current.play().catch(() => {}); }
        setState('ready');
      })
      .catch(() => { if (!dead) setState('denied'); });
    return () => { dead = true; streamRef.current?.getTracks().forEach(t => t.stop()); streamRef.current = null; };
  }, [active]);

  const snap = useCallback(() => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return null;
    const k = Math.min(1, 480 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  }, []);

  return { videoRef, state, snap };
}

export default function SelfieCaptureModal({ required, title = 'Take a selfie to check in', onDone, onCancel }) {
  const { videoRef, state, snap } = useCamera(true);
  const [shot, setShot] = useState(null);

  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onCancel]);

  const blocked = state === 'denied' || state === 'unsupported';
  return createPortal(
    <div className="fixed inset-0 z-[9500] bg-[#0b0820]/70 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-[380px] rounded-[24px] bg-white shadow-2xl overflow-hidden">
        <div className="px-5 pt-4 pb-2 flex items-start gap-2">
          <div className="mr-auto"><h3 className="text-[16px] font-bold text-[#17113d]">{title}</h3>
            <p className="text-[12px] text-[#8a8a98]">{required ? 'Your organisation needs a photo with each check-in.' : 'Optional — you can skip this.'}</p></div>
          <button onClick={onCancel} aria-label="Close" className="w-8 h-8 rounded-full hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
        </div>
        <div className="mx-5 aspect-square rounded-2xl overflow-hidden bg-[#13102e] relative flex items-center justify-center">
          {blocked ? (
            <div className="text-center px-6 text-white/80"><VideoOff className="mx-auto mb-2" />
              <p className="text-[13px]">{state === 'denied' ? 'Camera access is blocked. Allow the camera for this site in your browser, then try again.' : 'This device has no camera we can use.'}</p></div>
          ) : (
            <>
              <video ref={videoRef} playsInline muted className={`w-full h-full object-cover ${shot ? 'hidden' : ''}`} style={{ transform: 'scaleX(-1)' }} />
              {shot && <img src={shot} alt="Your selfie" className="w-full h-full object-cover" style={{ transform: 'scaleX(-1)' }} />}
              {state === 'starting' && <span className="absolute text-white/70 text-[13px]">Starting camera…</span>}
            </>)}
        </div>
        <div className="p-5 flex gap-2.5">
          {shot ? (
            <>
              <button onClick={() => setShot(null)} className="h-11 px-4 rounded-xl border border-[#e2e2ea] text-[13.5px] font-semibold text-[#2a2260] inline-flex items-center gap-1.5"><RefreshCcw size={14} /> Retake</button>
              <button onClick={() => onDone(shot)} className="flex-1 h-11 rounded-xl bg-[#2a2260] text-white text-[14px] font-semibold inline-flex items-center justify-center gap-1.5"><Check size={16} /> Use this & check in</button>
            </>
          ) : (
            <>
              {!required && <button onClick={() => onDone(null)} className="h-11 px-4 rounded-xl border border-[#e2e2ea] text-[13.5px] font-semibold text-[#2a2260]">Skip</button>}
              <button disabled={state !== 'ready'} onClick={() => setShot(snap())} className="flex-1 h-11 rounded-xl bg-[#2a2260] text-white text-[14px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"><Camera size={16} /> Take photo</button>
            </>)}
        </div>
      </div>
    </div>, document.body);
}
