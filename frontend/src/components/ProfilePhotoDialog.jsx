import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Cropper from 'react-easy-crop';
import { Camera, Upload, Trash2, X, Move, SwitchCamera, ZoomIn, ZoomOut, RotateCw, ChevronUp, ChevronDown, Check, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { getCroppedBlob } from './PhotoCropperModal';
import api from '../utils/api';

/* Profile photo: one small, quiet card.
 *
 *   view    the photo, name and three actions: Upload · Camera · Adjust
 *   adjust  the same circle becomes the editor: drag (or ▲▼ / arrow keys)
 *           to move it, zoom, rotate, then Save. A new picture lands here
 *           too, so there is no second dialog.
 *   camera  take one, with a 3-2-1
 *
 * Clicking the photo later reopens Adjust at the position you saved, on any
 * device: the uncropped original goes up with the photo and comes back from
 * GET /profile/photo/original (owner only). Photos saved before that, or
 * from elsewhere, have no original; Adjust then works within the photo itself.
 *
 * Uploading is the parent's job: `onSave(blob, extra)` resolves to the new
 * photo URL (or null). extra = { original?: Blob, keepOriginal?: true, crop }. */

const ACCEPT = 'image/jpeg,image/jpg,image/png,image/webp';
const MAX_MB = 10;
const STAGE = 280;      // editor square
const CIRCLE = 220;     // crop circle inside it

const readFile = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});
const ORIGINAL_MAX = 2000; // px, longest side: plenty to re-crop, light to keep

/** The picked picture as a JPEG no bigger than ORIGINAL_MAX: what is edited and kept. */
function shrink(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, ORIGINAL_MAX / Math.max(img.width, img.height));
      if (k === 1 && /^data:image\/jpeg/.test(dataUrl)) { resolve(dataUrl); return; }
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); // transparent PNGs → white, not black
      x.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.9));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
const toBlob = (dataUrl) => fetch(dataUrl).then(r => r.blob());

function CameraView({ onShot, onBack }) {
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
      .catch(e => setErr(e?.name === 'NotAllowedError' ? 'Camera access is blocked. Allow it in the address bar, or upload a photo.' : 'No camera was found on this device.'));
    return () => { dead = true; stop(); };
  }, [facing]);

  const snap = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const side = Math.min(v.videoWidth, v.videoHeight);
    const c = document.createElement('canvas');
    c.width = c.height = Math.min(side, 1024);
    const ctx = c.getContext('2d');
    if (facing === 'user') { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
    ctx.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, c.width, c.height);
    stop();
    onShot(c.toDataURL('image/jpeg', 0.92));
  };
  useEffect(() => {
    if (!count) return undefined;
    const t = setTimeout(() => (count === 1 ? (setCount(0), snap()) : setCount(count - 1)), 800);
    return () => clearTimeout(t);
  }, [count]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="pp-body">
      <div className="pp-stage" style={{ width: STAGE, height: STAGE }}>
        <video ref={videoRef} playsInline muted className={`w-full h-full object-cover ${facing === 'user' ? '-scale-x-100' : ''}`} />
        <span className="pp-mask" style={{ '--c': `${CIRCLE}px` }} />
        {!ready && !err && <div className="pp-cam-msg">Starting camera…</div>}
        {err && <div className="pp-cam-msg">{err}</div>}
        {count > 0 && <div key={count} className="pp-count">{count}</div>}
      </div>
      <p className="pp-hint">Face in the circle, light in front of you</p>
      <div className="flex items-center justify-center gap-3 mt-4">
        <button onClick={() => { stop(); onBack(); }} className="pp-ghost">Back</button>
        <button onClick={() => setCount(3)} disabled={!ready || count > 0} className="pp-shutter" aria-label="Take photo"><span /></button>
        <button onClick={() => setFacing(f => (f === 'user' ? 'environment' : 'user'))} className="pp-ghost w-10 !px-0" aria-label="Switch camera"><SwitchCamera size={16} /></button>
      </div>
    </div>
  );
}

function Editor({ src, start, saving, onCancel, onSave }) {
  // the saved spot is restored from its area in image pixels (independent of
  // the editor's size), so it lands where it was whichever editor saved it
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(start?.rotation || 0);
  const [area, setArea] = useState(null);
  const [moved, setMoved] = useState(false);
  const onComplete = useCallback((_a, px) => setArea(px), []);
  const nudge = (dy) => { setCrop(c => ({ ...c, y: c.y + dy })); setMoved(true); };

  return (
    <div className="pp-body">
      <div className={`pp-stage pp-edit ${moved ? '' : 'is-fresh'}`} style={{ width: STAGE, height: STAGE }}>
        <Cropper image={src} crop={crop} zoom={zoom} rotation={rotation} aspect={1} cropShape="round" showGrid={false}
          cropSize={{ width: CIRCLE, height: CIRCLE }} initialCroppedAreaPixels={start?.area || undefined} minZoom={1} maxZoom={4} keyboardStep={4}
          onCropChange={(c) => { setCrop(c); }} onZoomChange={setZoom} onCropComplete={onComplete}
          onInteractionStart={() => setMoved(true)}
          style={{ containerStyle: { background: '#f1f0f6' }, cropAreaStyle: { border: '2px solid #fff', boxShadow: '0 0 0 9999px rgba(246,245,250,.78)' } }} />
        {!moved && <span className="pp-drag-hint"><Move size={13} /> Drag to move</span>}
        <div className="pp-nudge">
          <button onClick={() => nudge(-12)} aria-label="Move up"><ChevronUp size={15} /></button>
          <button onClick={() => nudge(12)} aria-label="Move down"><ChevronDown size={15} /></button>
        </div>
      </div>

      <div className="pp-tools">
        <button onClick={() => setZoom(z => Math.max(1, +(z - 0.2).toFixed(2)))} aria-label="Zoom out"><ZoomOut size={15} /></button>
        <input type="range" min={1} max={4} step={0.01} value={zoom} onChange={e => setZoom(Number(e.target.value))} className="pp-range" aria-label="Zoom"
          style={{ '--p': `${((zoom - 1) / 3) * 100}%` }} />
        <button onClick={() => setZoom(z => Math.min(4, +(z + 0.2).toFixed(2)))} aria-label="Zoom in"><ZoomIn size={15} /></button>
        <span className="pp-sep" />
        <button onClick={() => setRotation(r => (r + 90) % 360)} aria-label="Rotate"><RotateCw size={15} /></button>
      </div>

      <div className="pp-foot">
        <button onClick={onCancel} disabled={saving} className="pp-ghost flex-1">Cancel</button>
        <button onClick={() => area && onSave({ area, rotation })} disabled={saving || !area} className="pp-primary flex-[2]">
          {saving ? <><Loader2 size={16} className="animate-spin" /> Saving…</> : <><Check size={16} /> Save</>}
        </button>
      </div>
    </div>
  );
}

export default function ProfilePhotoDialog({ open, user, uploading, canChange = true, onClose, onSave, onRemove }) {
  const fileRef = useRef(null);
  const [mode, setMode] = useState('view');          // view | adjust | camera
  const [edit, setEdit] = useState(null);            // { src, start:{area,rotation}, fresh, kept }
  const [opening, setOpening] = useState(false);
  const [drag, setDrag] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const has = !!user?.photoUrl;
  const initials = `${user?.firstName?.[0] || ''}${user?.lastName?.[0] || ''}`.toUpperCase();
  const busy = uploading || saving;

  useEffect(() => { if (open) { setMode('view'); setEdit(null); setConfirmRemove(false); setDrag(false); setJustSaved(false); } }, [open]);

  const startNew = useCallback(async (file) => {
    if (!file) return;
    if (!/^image\/(jpe?g|png|webp)$/i.test(file.type)) { toast.error('Use a JPG, PNG or WebP image'); return; }
    if (file.size > MAX_MB * 1024 * 1024) { toast.error(`Image must be ${MAX_MB} MB or smaller`); return; }
    try { setEdit({ src: await shrink(await readFile(file)), start: null, fresh: true }); setMode('adjust'); }
    catch { toast.error('Could not read that image'); }
  }, []);

  const startAdjust = async () => {
    if (!has || !canChange || opening) return;
    setOpening(true);
    try {
      // the server answers 404 when no original is kept, or it no longer matches the photo
      const r = await api.get('/profile/photo/original', { responseType: 'blob' });
      let start = null;
      try { start = JSON.parse(r.headers['x-photo-crop'] || 'null'); } catch { start = null; }
      setEdit({ src: await readFile(r.data), start: start?.area ? start : null, fresh: false, kept: true });
    } catch {
      setEdit({ src: user.photoUrl, start: null, fresh: false, kept: false });
    } finally { setOpening(false); }
    setMode('adjust');
  };

  const save = async ({ area, rotation }) => {
    setSaving(true);
    try {
      const blob = await getCroppedBlob(edit.src, area, rotation);
      const crop = { area, rotation };
      // send the whole picture with the crop, so the next Adjust (anywhere) has it
      const extra = edit.fresh ? { original: await toBlob(edit.src), crop } : edit.kept ? { keepOriginal: true, crop } : {};
      const url = await onSave(blob, extra);
      if (url) {
        setMode('view'); setEdit(null); setJustSaved(true);
        setTimeout(() => setJustSaved(false), 1600);
      }
    } catch { toast.error("Couldn't process this image. Try a different photo."); }
    finally { setSaving(false); }
  };

  // Ctrl+V with an image on the clipboard.
  useEffect(() => {
    if (!open || !canChange) return undefined;
    const onPaste = (e) => {
      const f = [...(e.clipboardData?.files || [])].find(x => /^image\//.test(x.type));
      if (f) { e.preventDefault(); startNew(f); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, canChange, startNew]);

  if (!open) return null;
  const title = mode === 'adjust' ? (edit?.fresh ? 'Position your photo' : 'Adjust your photo') : mode === 'camera' ? 'Take a photo' : 'Profile photo';

  return createPortal(
    <div className="pp-overlay" onClick={() => !busy && onClose()} role="dialog" aria-modal="true" aria-label="Profile photo">
      <style>{CSS}</style>
      <div className="pp-card" onClick={e => e.stopPropagation()}
        onDragOver={e => { e.preventDefault(); if (canChange && mode === 'view') setDrag(true); }}
        onDragLeave={e => { if (e.currentTarget === e.target) setDrag(false); }}
        onDrop={e => { e.preventDefault(); setDrag(false); if (canChange) startNew([...(e.dataTransfer?.files || [])].find(x => /^image\//.test(x.type))); }}>

        <div className="pp-head">
          <span>{title}</span>
          <button onClick={onClose} disabled={busy} aria-label="Close"><X size={16} /></button>
        </div>

        {mode === 'camera' && <CameraView onBack={() => setMode('view')} onShot={(url) => { setEdit({ src: url, start: null, fresh: true }); setMode('adjust'); }} />}

        {mode === 'adjust' && edit && (
          <Editor key={edit.src.slice(-40)} src={edit.src} start={edit.start} saving={busy}
            onCancel={() => { setMode('view'); setEdit(null); }} onSave={save} />
        )}

        {mode === 'view' && (
          <div className="pp-body">
            <button className={`pp-photo ${justSaved ? 'is-saved' : ''}`} onClick={has ? startAdjust : () => fileRef.current?.click()}
              disabled={!canChange || busy || opening} aria-label={has ? 'Adjust photo position' : 'Add a photo'}>
              {has ? <img src={user.photoUrl} alt="" /> : <span className="pp-initials">{initials || '·'}</span>}
              {canChange && <span className={`pp-photo-over ${opening ? 'is-on' : ''}`}>{opening ? <><Loader2 size={18} className="animate-spin" />Opening…</> : has ? <><Move size={18} />Adjust</> : <><Upload size={18} />Add photo</>}</span>}
              {justSaved && <span className="pp-saved"><Check size={18} strokeWidth={3} /></span>}
            </button>

            <h3 className="pp-name">{user?.firstName} {user?.lastName}</h3>
            <p className="pp-role">{user?.designation || 'Employee'}{user?.department ? ` · ${user.department}` : ''}</p>

            {canChange ? (
              <>
                <div className="pp-actions">
                  <button onClick={() => fileRef.current?.click()} disabled={busy}><Upload size={17} /><span>Upload</span></button>
                  <button onClick={() => setMode('camera')} disabled={busy}><Camera size={17} /><span>Camera</span></button>
                  <button onClick={startAdjust} disabled={!has || busy || opening}><Move size={17} /><span>Adjust</span></button>
                </div>
                <p className="pp-hint">or drop / paste an image here · JPG, PNG, WebP up to {MAX_MB} MB</p>
                {has && (
                  <div className="pp-remove">
                    {!confirmRemove
                      ? <button onClick={() => setConfirmRemove(true)}><Trash2 size={13} /> Remove photo</button>
                      : <span className="pp-confirm">Use initials instead?
                          <button className="is-yes" onClick={() => { setConfirmRemove(false); onRemove(); }}>Remove</button>
                          <button onClick={() => setConfirmRemove(false)}>Keep</button>
                        </span>}
                  </div>
                )}
              </>
            ) : (
              <p className="pp-locked">Changing the profile photo is switched off by your organisation. Ask HR to update it.</p>
            )}
          </div>
        )}

        {drag && (
          <div className="pp-drop"><Upload size={26} /><b>Drop to use this photo</b><span>You can position it next</span></div>
        )}
        <input ref={fileRef} type="file" accept={ACCEPT} className="hidden"
          onChange={e => { startNew(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
    </div>,
    document.body,
  );
}

const CSS = `
@keyframes pp-fade{from{opacity:0}to{opacity:1}}
@keyframes pp-in{from{opacity:0;transform:translateY(12px) scale(.97)}to{opacity:1;transform:none}}
@keyframes pp-pop{from{transform:scale(1.6);opacity:0}to{transform:scale(1);opacity:1}}
@keyframes pp-ok{0%{transform:scale(.4);opacity:0}40%{transform:scale(1.1);opacity:1}100%{transform:scale(1);opacity:1}}
@keyframes pp-hint{0%,100%{transform:translate(-50%,0)}50%{transform:translate(-50%,-4px)}}
.pp-overlay{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(15,12,38,.45);backdrop-filter:blur(6px);animation:pp-fade .2s ease both}
.pp-card{position:relative;width:100%;max-width:360px;border-radius:24px;background:#fff;box-shadow:0 30px 70px -28px rgba(15,12,38,.55);overflow:hidden;animation:pp-in .3s cubic-bezier(.2,.9,.25,1.05) both}
.pp-head{display:flex;align-items:center;justify-content:space-between;padding:16px 16px 0 22px}
.pp-head span{font-size:14px;font-weight:700;color:#17113d}
.pp-head button{width:32px;height:32px;border-radius:999px;display:flex;align-items:center;justify-content:center;color:#8a8a98;transition:background .15s,color .15s}
.pp-head button:hover{background:#f3f2f8;color:#17113d}
.pp-body{display:flex;flex-direction:column;align-items:center;padding:14px 22px 22px}
.pp-photo{position:relative;width:168px;height:168px;border-radius:999px;overflow:hidden;background:#f1f0f6;box-shadow:0 0 0 6px #f6f5fb,0 18px 36px -18px rgba(42,34,96,.55);transition:transform .2s}
.pp-photo:not(:disabled):hover{transform:scale(1.02)}
.pp-photo img{width:100%;height:100%;object-fit:cover}
.pp-initials{display:flex;width:100%;height:100%;align-items:center;justify-content:center;font-size:52px;font-weight:700;color:#2a2260;background:linear-gradient(135deg,#eeeafd,#e1ecf8)}
.pp-photo-over{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;font-size:12px;font-weight:600;color:#fff;background:rgba(23,17,61,.5);opacity:0;transition:opacity .2s}
.pp-photo:not(:disabled):hover .pp-photo-over,.pp-photo:focus-visible .pp-photo-over,.pp-photo-over.is-on{opacity:1}
.pp-photo.is-saved{box-shadow:0 0 0 6px #e3f4e8,0 18px 36px -18px rgba(47,143,78,.6)}
.pp-saved{position:absolute;right:14px;bottom:14px;width:34px;height:34px;border-radius:999px;display:flex;align-items:center;justify-content:center;color:#fff;background:#2f8f4e;box-shadow:0 0 0 3px #fff;animation:pp-ok .5s cubic-bezier(.2,1.3,.4,1) both}
.pp-name{margin-top:16px;font-size:18px;font-weight:700;color:#17113d;letter-spacing:-.01em}
.pp-role{margin-top:2px;font-size:12.5px;color:#8a8a98}
.pp-actions{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;width:100%;margin-top:20px;padding:5px;border-radius:16px;background:#f6f5fa}
.pp-actions button{height:54px;border-radius:12px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:12px;font-weight:600;color:#34324b;transition:background .15s,color .15s,box-shadow .15s}
.pp-actions button:not(:disabled):hover{background:#fff;color:#2a2260;box-shadow:0 4px 12px -6px rgba(42,34,96,.35)}
.pp-actions button:disabled{opacity:.4}
.pp-hint{margin-top:10px;font-size:11.5px;color:#a3a3b0;text-align:center}
.pp-remove{margin-top:14px}
.pp-remove > button{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:600;color:#b04545}
.pp-remove > button:hover{text-decoration:underline}
.pp-confirm{display:inline-flex;align-items:center;gap:8px;font-size:12px;color:#6b6b7b}
.pp-confirm button{font-weight:600;padding:4px 10px;border-radius:8px;color:#6b6b7b}
.pp-confirm .is-yes{color:#fff;background:#c04545}
.pp-locked{margin-top:18px;font-size:12px;color:#8a8a98;text-align:center;background:#f7f7fa;border-radius:12px;padding:10px 14px}
.pp-stage{position:relative;border-radius:20px;overflow:hidden;background:#f1f0f6}
.pp-edit .reactEasyCrop_Container{cursor:grab}
.pp-edit .reactEasyCrop_Container:active{cursor:grabbing}
.pp-drag-hint{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);display:flex;align-items:center;gap:5px;padding:5px 10px;border-radius:999px;font-size:11.5px;font-weight:600;color:#fff;background:rgba(23,17,61,.6);pointer-events:none;animation:pp-hint 1.6s ease-in-out infinite}
.pp-nudge{position:absolute;right:8px;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:4px;z-index:2}
.pp-nudge button{width:28px;height:28px;border-radius:9px;display:flex;align-items:center;justify-content:center;color:#34324b;background:rgba(255,255,255,.92);box-shadow:0 2px 8px -3px rgba(23,17,61,.35)}
.pp-nudge button:hover{color:#2a2260;background:#fff}
.pp-tools{display:flex;align-items:center;gap:8px;width:100%;margin-top:14px}
.pp-tools button{width:32px;height:32px;flex-shrink:0;border-radius:10px;display:flex;align-items:center;justify-content:center;color:#4a4860;background:#f4f3f8}
.pp-tools button:hover{background:#eceaf4;color:#2a2260}
.pp-sep{width:1px;height:20px;background:#e6e5ee}
.pp-range{flex:1;-webkit-appearance:none;appearance:none;height:4px;border-radius:99px;outline:none;background:linear-gradient(90deg,#2a2260 var(--p),#e4e3ed var(--p))}
.pp-range::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;border-radius:50%;background:#fff;border:2px solid #2a2260;box-shadow:0 2px 6px rgba(23,17,61,.3);cursor:pointer}
.pp-range::-moz-range-thumb{width:14px;height:14px;border-radius:50%;background:#fff;border:2px solid #2a2260;cursor:pointer}
.pp-foot{display:flex;gap:8px;width:100%;margin-top:16px}
.pp-ghost{height:42px;padding:0 16px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center;font-size:13.5px;font-weight:600;color:#4a4860;border:1px solid #e4e3ed;background:#fff}
.pp-ghost:hover{background:#f6f5fa}
.pp-primary{height:42px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center;gap:6px;font-size:14px;font-weight:700;color:#fff;background:#2a2260;box-shadow:0 10px 22px -12px rgba(42,34,96,.9)}
.pp-primary:hover{background:#1f184d}
.pp-primary:disabled,.pp-ghost:disabled{opacity:.55}
.pp-mask{position:absolute;inset:0;pointer-events:none;background:radial-gradient(circle at center,transparent calc(var(--c)/2),rgba(246,245,250,.78) calc(var(--c)/2 + 1px))}
.pp-cam-msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:28px;text-align:center;font-size:12.5px;color:#4a4860}
.pp-count{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:72px;font-weight:800;color:#fff;text-shadow:0 4px 20px rgba(0,0,0,.4);animation:pp-pop .8s ease both}
.pp-shutter{width:52px;height:52px;border-radius:999px;display:flex;align-items:center;justify-content:center;border:3px solid #2a2260;background:#fff;transition:transform .15s}
.pp-shutter span{width:36px;height:36px;border-radius:999px;background:#2a2260}
.pp-shutter:not(:disabled):hover{transform:scale(1.06)}
.pp-shutter:disabled{opacity:.4}
.pp-drop{position:absolute;inset:8px;z-index:5;border-radius:18px;border:2px dashed #b9b2e6;background:rgba(246,245,252,.96);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;color:#2a2260;pointer-events:none;animation:pp-fade .15s ease both}
.pp-drop b{margin-top:6px;font-size:15px}
.pp-drop span{font-size:12px;color:#8a83b8}
@media (prefers-reduced-motion:reduce){.pp-overlay,.pp-card,.pp-drag-hint,.pp-saved{animation:none!important}}
`;
