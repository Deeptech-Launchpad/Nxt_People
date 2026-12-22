import React, { useState, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Check, Loader2, RotateCw, ZoomIn, ZoomOut, RefreshCcw } from 'lucide-react';
import Cropper from 'react-easy-crop';
import toast from 'react-hot-toast';

/**
 * Position-your-photo step, shared by Home and Profile.
 *
 * Props:
 *   src        — data URL of the picked image. Renders only when truthy.
 *   uploading  — disables the buttons while the parent's upload is in flight
 *   onSave     — (blob) => void   the cropped JPEG, square
 *   onCancel   — () => void
 *
 * Beyond drag + zoom it can rotate in quarter turns, and it shows the photo
 * as it will really appear — the big banner circle, a people-list row and the
 * small top-bar avatar — so nobody has to save to find out it is cut off.
 * The saved picture is capped at 800 px: more is wasted on a 100 px circle.
 */
const MAX_OUT = 800;

const rad = (d) => (d * Math.PI) / 180;
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = src;
  });
}

/** Draw the image rotated, then cut the chosen square out of it. */
export async function getCroppedBlob(src, area, rotation) {
  const img = await loadImage(src);
  const r = rad(rotation);
  const w = Math.abs(Math.cos(r) * img.width) + Math.abs(Math.sin(r) * img.height);
  const h = Math.abs(Math.sin(r) * img.width) + Math.abs(Math.cos(r) * img.height);
  const base = document.createElement('canvas');
  base.width = w; base.height = h;
  const b = base.getContext('2d');
  b.translate(w / 2, h / 2); b.rotate(r); b.translate(-img.width / 2, -img.height / 2);
  b.drawImage(img, 0, 0);
  const out = Math.min(area.width, MAX_OUT);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.round(out);
  canvas.getContext('2d').drawImage(base, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(x => (x ? resolve(x) : reject(new Error('Crop failed'))), 'image/jpeg', 0.92));
}

/** The crop, shown at `size` px, using the same maths as the real output. */
function Live({ src, area, nat, rotation, size, ring }) {
  if (!area || !nat) return <span className="block rounded-full bg-[#2a2a3e]" style={{ width: size, height: size }} />;
  // Rotation is baked into the cropper's pixel area, so preview from a rotated copy.
  const k = size / area.width;
  return (
    <span className={`relative block rounded-full overflow-hidden bg-[#2a2a3e] flex-shrink-0 ${ring ? 'ring-[3px] ring-white/90' : ''}`} style={{ width: size, height: size }}>
      <img src={src} alt="" draggable={false} style={{
        position: 'absolute', maxWidth: 'none', width: nat.rw * k, height: nat.rh * k,
        left: -area.x * k, top: -area.y * k,
      }} />
    </span>
  );
}

export default function PhotoCropperModal({ src, uploading, onSave, onCancel }) {
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [areaPixels, setAreaPixels] = useState(null);
  const [rotSrc, setRotSrc] = useState(null); // the image as rotated, for the live previews
  const [nat, setNat] = useState(null);

  const onCropComplete = useCallback((_a, ap) => setAreaPixels(ap), []);

  // Fresh image → fresh state.
  useEffect(() => { setPos({ x: 0, y: 0 }); setZoom(1); setRotation(0); setAreaPixels(null); }, [src]);

  // Previews need the rotated bitmap (the cropper reports pixels of the rotated image).
  useEffect(() => {
    if (!src) { setRotSrc(null); setNat(null); return undefined; }
    let dead = false;
    loadImage(src).then(img => {
      if (dead) return;
      const r = rad(rotation);
      const rw = Math.abs(Math.cos(r) * img.width) + Math.abs(Math.sin(r) * img.height);
      const rh = Math.abs(Math.sin(r) * img.width) + Math.abs(Math.cos(r) * img.height);
      const c = document.createElement('canvas');
      const scale = Math.min(1, 1200 / Math.max(rw, rh));
      c.width = rw * scale; c.height = rh * scale;
      const x = c.getContext('2d');
      x.translate(c.width / 2, c.height / 2); x.rotate(r); x.scale(scale, scale); x.translate(-img.width / 2, -img.height / 2);
      x.drawImage(img, 0, 0);
      setRotSrc(c.toDataURL('image/jpeg', 0.8));
      setNat({ rw: rw * scale, rh: rh * scale, s: scale });
    }).catch(() => {});
    return () => { dead = true; };
  }, [src, rotation]);

  useEffect(() => {
    if (!src) return undefined;
    const k = (e) => { if (e.key === 'Escape' && !uploading) onCancel(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [src, uploading, onCancel]);

  const handleSave = async () => {
    if (!src || !areaPixels) return;
    try { onSave(await getCroppedBlob(src, areaPixels, rotation), { area: areaPixels, rotation }); }
    catch { toast.error("Couldn't process this image. Please try a different photo."); }
  };

  if (!src) return null;
  // Preview area in the rotated-copy's coordinates (the copy may be downscaled).
  const pa = areaPixels && nat ? { x: areaPixels.x * nat.s, y: areaPixels.y * nat.s, width: areaPixels.width * nat.s, height: areaPixels.height * nat.s } : null;
  const fit = zoom <= 1.02 ? 'Zoom in to frame your face' : 'Drag to move the photo';

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-6 bg-[#0b0820]/70 backdrop-blur-md" style={{ animation: 'pc-fade .2s ease both' }}>
      <style>{'@keyframes pc-fade{from{opacity:0}to{opacity:1}}@keyframes pc-in{from{opacity:0;transform:translateY(16px) scale(.97)}to{opacity:1;transform:none}}.pc-range{-webkit-appearance:none;appearance:none;height:6px;border-radius:99px;background:linear-gradient(90deg,#b0c838,#30c0e8);outline:none}.pc-range::-webkit-slider-thumb{-webkit-appearance:none;width:20px;height:20px;border-radius:50%;background:#fff;border:3px solid #2a2260;box-shadow:0 4px 10px rgba(0,0,0,.35);cursor:pointer}.pc-range::-moz-range-thumb{width:16px;height:16px;border-radius:50%;background:#fff;border:3px solid #2a2260;cursor:pointer}'}</style>
      <div className="w-full max-w-[820px] rounded-[26px] bg-[#13102e] text-white shadow-[0_50px_100px_-30px_rgba(0,0,0,.9)] overflow-hidden grid md:grid-cols-[1fr_300px]"
        style={{ animation: 'pc-in .35s cubic-bezier(.2,.9,.25,1.05) both' }}>

        {/* stage */}
        <div className="relative min-h-[360px] md:min-h-[480px] bg-[#0c0a22]">
          <Cropper image={src} crop={pos} zoom={zoom} rotation={rotation} aspect={1} cropShape="round" showGrid={false}
            minZoom={1} maxZoom={4} onCropChange={setPos} onZoomChange={setZoom} onCropComplete={onCropComplete}
            style={{ containerStyle: { background: 'transparent' }, cropAreaStyle: { border: '2px solid rgba(255,255,255,.9)', boxShadow: '0 0 0 9999px rgba(12,10,34,.72)' } }} />
          <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-4 px-3 py-1.5 rounded-full bg-black/45 backdrop-blur text-[12px] text-white/85">{fit}</span>
        </div>

        {/* side panel */}
        <div className="p-6 flex flex-col bg-[linear-gradient(180deg,#1b1650,#13102e)]">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="text-[18px] font-bold">Position your photo</h3>
              <p className="text-[12.5px] text-white/55 mt-0.5">Drag, zoom, rotate — then save.</p>
            </div>
            <button onClick={onCancel} disabled={uploading} aria-label="Close" className="w-8 h-8 -mr-1.5 rounded-full hover:bg-white/10 flex items-center justify-center text-white/70 disabled:opacity-40"><X size={17} /></button>
          </div>

          <div className="mt-5 rounded-2xl bg-white/[.06] border border-white/10 p-4">
            <p className="text-[10.5px] font-semibold uppercase tracking-[.16em] text-white/45 mb-3">How it will look</p>
            <div className="flex items-end gap-4">
              <Live src={rotSrc} area={pa} nat={nat} size={92} ring />
              <div className="flex-1 min-w-0 space-y-2.5">
                <div className="flex items-center gap-2.5 bg-white/[.07] rounded-xl px-2.5 py-2">
                  <Live src={rotSrc} area={pa} nat={nat} size={34} />
                  <span className="text-[12px] leading-tight min-w-0"><b className="block truncate">Your name</b><span className="text-white/50">In the team list</span></span>
                </div>
                <div className="flex items-center gap-2.5 px-1">
                  <Live src={rotSrc} area={pa} nat={nat} size={26} />
                  <span className="text-[11.5px] text-white/50">Top bar and chat</span>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-5 space-y-4">
            <div>
              <div className="flex items-center justify-between text-[12px] text-white/60 mb-2"><span>Zoom</span><span>{Math.round(zoom * 100)}%</span></div>
              <div className="flex items-center gap-2.5">
                <button onClick={() => setZoom(z => Math.max(1, +(z - 0.2).toFixed(2)))} aria-label="Zoom out" className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center"><ZoomOut size={15} /></button>
                <input type="range" min={1} max={4} step={0.02} value={zoom} onChange={e => setZoom(Number(e.target.value))} className="pc-range flex-1" aria-label="Zoom" />
                <button onClick={() => setZoom(z => Math.min(4, +(z + 0.2).toFixed(2)))} aria-label="Zoom in" className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center"><ZoomIn size={15} /></button>
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setRotation(r => (r + 90) % 360)} className="flex-1 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-[12.5px] font-semibold flex items-center justify-center gap-1.5"><RotateCw size={14} /> Rotate</button>
              <button onClick={() => { setZoom(1); setPos({ x: 0, y: 0 }); setRotation(0); }} className="flex-1 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-[12.5px] font-semibold flex items-center justify-center gap-1.5"><RefreshCcw size={14} /> Reset</button>
            </div>
          </div>

          <div className="mt-auto pt-6 flex gap-2.5">
            <button onClick={onCancel} disabled={uploading} className="h-11 px-5 rounded-xl border border-white/20 text-[13.5px] font-semibold hover:bg-white/10 disabled:opacity-50">Cancel</button>
            <button onClick={handleSave} disabled={uploading || !areaPixels}
              className="flex-1 h-11 rounded-xl bg-[#b0c838] hover:bg-[#c0d84a] text-[#1a2306] text-[14px] font-bold flex items-center justify-center gap-2 disabled:opacity-60 shadow-[0_12px_26px_-12px_rgba(176,200,56,.8)]">
              {uploading ? <><Loader2 size={16} className="animate-spin" /> Saving…</> : <><Check size={16} /> Save photo</>}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
