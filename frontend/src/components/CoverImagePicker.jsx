import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Upload, X, Check, Sparkles, Eye } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { isFullAccess } from '../utils/roles';
import { SMART_MODES, isSmart, resolveSmart } from '../utils/smartCover';

// Choosing the banner on My Space.
//
// Two sources: six banners shipped with the app, or a file from your own
// computer. The shipped ones are SVG drawn for this — a photograph would bring
// a licence question, and an SVG at a few kilobytes cannot fail to load.
//
// The two switches on Organization Policy govern what an EMPLOYEE may do here.
// An administrator always has access and lands on the organization banner —
// with both switches off there would otherwise be no way for anybody to set
// it at all.

// The banners the app offers, built from public/covers at build time. Fetched
// once and shared, so opening the dialog does not re-read a file that cannot
// have changed since the page loaded.
let manifestPromise = null;
export const loadCovers = () => {
  if (!manifestPromise) {
    manifestPromise = fetch('/covers/manifest.json')
      .then(r => (r.ok ? r.json() : []))
      .catch(() => []);
  }
  return manifestPromise;
};

// A cover is either one of those banners (preset:name) or a file somebody
// uploaded. Both end up as a background image; only the path differs.
const PHOTO_ALIAS = { 'day-morning': 'photo-kovai-hills', 'day-evening': 'photo-city', 'day-night': 'photo-city' };
export const coverUrl = (cover, covers, ctx) => {
  if (!cover) return null;
  if (isSmart(cover)) {
    const mode = cover.slice(6);
    const { key } = resolveSmart(mode === 'photo' ? 'auto' : mode, ctx || {});
    const find = (k) => (covers || []).find(c => c.key === k)?.url;
    // "photo" mode prefers a real photograph of the same theme, falling back to the drawn art.
    return (mode === 'photo' && (find(`photo-${key}`) || find(PHOTO_ALIAS[key]))) || find(key) || null;
  }
  if (cover.startsWith('preset:')) {
    const key = cover.slice(7);
    return (covers || []).find(c => c.key === key)?.url || null;
  }
  return cover;
};

/** A banner that is a video (loops silently) rather than an image or GIF.
 *  Saved uploads are known by extension; a local preview carries "#video",
 *  because a blob: URL has no extension to go by. */
export const isVideoCover = (u) => typeof u === 'string' && (/\.(mp4|webm)(\?|#|$)/i.test(u) || u.endsWith('#video'));

const MB = 1024 * 1024;
const UPLOAD_RULES = [
  { test: /\.(jpe?g|png|webp)$/i, max: 8, kind: 'image' },
  { test: /\.gif$/i, max: 10, kind: 'GIF' },
  { test: /\.(mp4|webm)$/i, max: 20, kind: 'video' },
];

/** Short chip for a smart banner on a personal day (birthday, anniversary…). */
export const coverBadge = (cover, ctx) => (isSmart(cover) ? resolveSmart(cover.slice(6) === 'photo' ? 'auto' : cover.slice(6), ctx || {}).badge : null);

export const coverStyle = (cover, covers) => {
  const url = coverUrl(cover, covers);
  if (!url) return { backgroundColor: '#1b2a4a' };
  return {
    backgroundImage: `url("${url}")`,
    backgroundSize: 'cover',
    backgroundPosition: 'center 45%',
  };
};

/** Whether this person has any reason to see the cover control at all. */
export function useCanChangeCover() {
  const { user } = useAuth();
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    if (isFullAccess(user)) { setAllowed(true); return () => { cancelled = true; }; }
    api.get('/cover-image')
      .then(r => {
        if (cancelled) return;
        const d = r.data.data || {};
        setAllowed(d.allowSystemOptions === true || d.allowCustomUpload === true);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [user]);
  return allowed;
}

export default function CoverImageDialog({ open, onClose, onChanged, onPreview, smartCtx }) {
  const { user } = useAuth();
  const admin = isFullAccess(user);
  const [state, setState] = useState(null);
  const [covers, setCovers] = useState([]);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState(admin ? 'org' : 'self');
  // The selection is only applied on "Apply".
  // undefined = untouched, null = animated default, string = preset/upload.
  const [pick, setPick] = useState(undefined);
  const [file, setFile] = useState(null);
  const [fileUrl, setFileUrl] = useState(null);
  const [drag, setDrag] = useState(false);
  // An administrator applying to everyone may still have a personal banner of
  // their own, which wins on their screen — so offer to clear it.
  const [alsoMine, setAlsoMine] = useState(true);
  const ownFile = useRef(null);

  const load = () => api.get('/cover-image')
    .then(r => setState(r.data.data))
    .catch(() => setState(null));

  useEffect(() => { if (open) { load(); setPick(undefined); setFile(null); } }, [open]);
  useEffect(() => { loadCovers().then(setCovers); }, []);
  useEffect(() => { setPick(undefined); setFile(null); }, [scope]);
  useEffect(() => {
    if (!file) { setFileUrl(null); return undefined; }
    const u = URL.createObjectURL(file);
    setFileUrl(/\.(mp4|webm)$/i.test(file.name) ? `${u}#video` : u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Live preview on the real banner; restored when the panel closes.
  const livePreview = !open || !state ? undefined
    : file ? fileUrl
    : pick !== undefined ? (pick === null ? null : coverUrl(pick, covers, smartCtx))
    : undefined;
  useEffect(() => { onPreview?.(livePreview); }, [livePreview]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onPreview?.(undefined), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) onPreview?.(undefined); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open || !state) return null;

  // Groups are derived from the file-name prefix (day-, fest-, team-, moment-), so new art needs no code change.
  const ANIMATED = new Set(['aurora-flow', 'neon-waves', 'ocean-waves', 'network-glow', 'city-lights', 'sunrise-hills', 'starfield', 'hex-tech', 'golden-bokeh', 'growth-lines', 'brand-float', 'liquid-gradient']);
  const QUOTED = new Set(['midnight-aurora', 'galaxy', 'deep-ocean', 'forest-night', 'city-night', 'dusk-glow', 'brand-night', 'neon-lines', 'ember']);
  const ART = new Set(['kovai-hills', 'people-network', 'career-path']);
  const pre = (p) => (c) => c.key.startsWith(p);
  const taken = (c) => /^(photo|day|fest|team|moment)-/.test(c.key) || ART.has(c.key);

  const canChange = state.allowSystemOptions || state.allowCustomUpload;
  const forOrg = admin && scope === 'org';
  const saved = (forOrg ? state.orgCover : state.own) || null;
  const selected = file ? '__file__' : pick !== undefined ? pick : saved;
  const dirty = !!file || (pick !== undefined && pick !== saved);
  const previewUrl = file ? fileUrl : coverUrl(selected, covers, smartCtx);
  const showPresets = state.allowSystemOptions || forOrg;
  const showUpload = state.allowCustomUpload || forOrg;

  const takeFile = (f) => {
    if (!f) return;
    const rule = UPLOAD_RULES.find(r => r.test.test(f.name));
    if (!rule) { toast.error('Use a JPG, PNG, WebP, GIF, MP4 or WebM file'); return; }
    if (f.size > rule.max * MB) { toast.error(`That ${rule.kind} is over ${rule.max}MB`); return; }
    setFile(f);
    setPick(undefined);
  };

  const apply = async () => {
    setBusy(true);
    try {
      if (file) {
        const form = new FormData();
        form.append('cover', file);
        await api.post(`/cover-image/upload${forOrg ? '?target=org' : ''}`, form,
          { headers: { 'Content-Type': 'multipart/form-data' } });
      } else {
        await api.put(forOrg ? '/cover-image/org' : '/cover-image', { cover: pick });
      }
      if (forOrg && state.own && alsoMine) await api.put('/cover-image', { cover: null });
      await load();
      onChanged?.();
      toast.success(forOrg ? 'Banner updated for everyone' : 'Your banner is updated');
      onClose();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not update the banner');
    } finally {
      setBusy(false);
      if (ownFile.current) ownFile.current.value = '';
    }
  };

  const Thumb = ({ value, label, children, style }) => {
    const on = selected === value;
    return (
      <button type="button" onClick={() => { setFile(null); setPick(value); }} disabled={busy}
        className="group text-left focus:outline-none" aria-pressed={on} title={label}>
        <span className={`relative block h-[78px] rounded-xl overflow-hidden transition-all duration-200 ${
          on ? 'ring-2 ring-[#2a2260] ring-offset-2' : 'ring-1 ring-[#e6e6ee] group-hover:ring-[#b9b6d6]'}`}>
          <span className="absolute inset-0 transition-transform duration-500 group-hover:scale-110" style={style}>{children}</span>
          {on && (
            <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-[#2a2260] text-white flex items-center justify-center shadow">
              <Check size={12} strokeWidth={3} />
            </span>
          )}
        </span>
        <span className={`block mt-1.5 text-[11.5px] truncate ${on ? 'text-[#17113d] font-semibold' : 'text-[#6b6b7b]'}`}>{label}</span>
      </button>
    );
  };

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex justify-end bg-[#0e0a26]/20"
      style={{ animation: 'hm-fade .2s ease both' }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white h-full w-full max-w-[440px] flex flex-col shadow-[-30px_0_60px_-30px_rgba(14,10,38,.45)]"
        style={{ animation: 'cover-slide .35s cubic-bezier(.2,.8,.2,1) both' }}>
        <style>{'@keyframes cover-slide{from{transform:translateX(40px);opacity:0}to{transform:none;opacity:1}}'}</style>

        <div className="flex items-start justify-between px-6 pt-6 pb-4 border-b border-[#efeff4]">
          <div>
            <h3 className="text-[17px] font-semibold text-[#17113d] flex items-center gap-2"><Sparkles size={17} className="text-[#2a2260]" /> Customize banner</h3>
            <p className="text-[12.5px] text-[#8a8a98] mt-0.5">Pick a design, or upload a photo, GIF or video. Nothing changes until you apply.</p>
          </div>
          <button onClick={onClose} aria-label="Close"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8a8a98] hover:bg-[#f4f4f8] hover:text-[#17113d] transition-colors"><X size={18} /></button>
        </div>

        <div className="flex-1 px-6 py-5 overflow-y-auto space-y-6">
          <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#f4f4f8] text-[12.5px] text-[#4a4a5a]">
            <Eye size={15} className="text-[#2a2260] flex-shrink-0" />
            Your selection is previewed on the banner behind this panel.
          </div>

          {admin && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1">
                {[['org', 'Everyone'], ['self', 'Just me']].map(([v, l]) => (
                  <button key={v} type="button" onClick={() => setScope(v)}
                    className={`px-4 h-8 rounded-lg text-[13px] font-medium transition-all ${
                      scope === v ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>{l}</button>
                ))}
              </div>
              <p className="text-[12px] text-[#8a8a98] w-full">
                {forOrg ? 'Company banner — seen by everyone who has not picked their own.' : 'Only you will see this banner.'}
              </p>
            </div>
          )}

          {forOrg && state.own && (
            <label className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#fdf6e7] border border-[#f3e2bb] text-[12.5px] text-[#6b4a08] cursor-pointer">
              <input type="checkbox" checked={alsoMine} onChange={e => setAlsoMine(e.target.checked)} className="mt-0.5 accent-[#2a2260]" />
              <span>You picked a personal banner earlier, which hides the company one on your screen. Remove it so you see this change too.</span>
            </label>
          )}

          {showPresets && (
            <div className="space-y-5">
              <div>
                <p className="text-[11.5px] font-semibold uppercase tracking-[.12em] text-[#9a9aa8] mb-3">Smart · changes by itself</p>
                <div className="grid grid-cols-2 gap-3">
                  {SMART_MODES.map(m => (
                    <Thumb key={m.value} value={m.value} label={m.label}
                      style={{ background: 'linear-gradient(135deg,#2a2260,#2b7cf0 55%,#f0a05a)' }}>
                      <span className="absolute inset-0 p-2 flex flex-col justify-end text-white">
                        {m.recommended && <span className="self-start mb-1 text-[9px] font-bold uppercase tracking-wider bg-white/25 px-1.5 py-0.5 rounded">Recommended</span>}
                        <span className="text-[10.5px] leading-tight opacity-90">{m.hint}</span>
                      </span>
                    </Thumb>
                  ))}
                </div>
              </div>
              {[
                ['Real photos', covers.filter(pre('photo-'))],
                ['Time of day', covers.filter(pre('day-'))],
                ['Festivals', covers.filter(pre('fest-'))],
                ['Team themes', covers.filter(c => pre('team-')(c) || c.key === 'people-network')],
                ['Our story', covers.filter(c => c.key === 'kovai-hills' || c.key === 'career-path')],
                ['Celebrations', covers.filter(pre('moment-'))],
                ['Animated', covers.filter(c => ANIMATED.has(c.key))],
                ['With a quote', [{ key: '__default__' }, ...covers.filter(c => QUOTED.has(c.key))]],
                ['Scenes', covers.filter(c => !QUOTED.has(c.key) && !ANIMATED.has(c.key) && !taken(c))],
              ].filter(([, list]) => list.length).map(([group, list]) => (
                <div key={group}>
                  <p className="text-[11.5px] font-semibold uppercase tracking-[.12em] text-[#9a9aa8] mb-3">{group}</p>
                  <div className="grid grid-cols-2 gap-3">
                    {list.map(c => c.key === '__default__' ? (
                      <Thumb key="default" value={null} label="Default · Animated"
                        style={{ background: 'radial-gradient(90px 50px at 30% 40%, rgba(43,224,160,.55), transparent 70%), radial-gradient(90px 50px at 75% 30%, rgba(155,124,240,.55), transparent 70%), #0b0f2a' }}>
                        <span className="absolute bottom-1.5 left-1.5 text-[9px] font-bold uppercase tracking-wider text-white bg-white/15 px-1.5 py-0.5 rounded">Daily quote · animated</span>
                      </Thumb>
                    ) : (
                      <Thumb key={c.key} value={`preset:${c.key}`} label={c.label || c.key}
                        style={{ background: `url("${c.url}") center / cover no-repeat` }}>
                        {['Animated', 'Time of day', 'Festivals', 'Team themes', 'Our story', 'Celebrations'].includes(group) && <span className="absolute bottom-1.5 left-1.5 text-[9px] font-bold uppercase tracking-wider text-white bg-white/15 px-1.5 py-0.5 rounded">Animated</span>}
                      </Thumb>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {showUpload && (
            <div>
              <p className="text-[11.5px] font-semibold uppercase tracking-[.12em] text-[#9a9aa8] mb-3">Your own photo, GIF or video</p>
              <input ref={ownFile} type="file" accept=".jpg,.jpeg,.png,.webp,.gif,.mp4,.webm" className="hidden"
                onChange={e => takeFile(e.target.files?.[0])} />
              <button type="button" onClick={() => ownFile.current?.click()} disabled={busy}
                onDragOver={e => { e.preventDefault(); setDrag(true); }}
                onDragLeave={() => setDrag(false)}
                onDrop={e => { e.preventDefault(); setDrag(false); takeFile(e.dataTransfer.files?.[0]); }}
                className={`w-full flex items-center gap-4 p-4 rounded-2xl border-2 border-dashed text-left transition-colors ${
                  drag ? 'border-[#2a2260] bg-[#f4f4f8]' : file ? 'border-[#2f8f4e] bg-[#f1f8f3]' : 'border-[#e2e2ea] hover:border-[#b9b6d6] hover:bg-[#fafafd]'}`}>
                <span className={`w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 ${file ? 'bg-[#2f8f4e] text-white' : 'bg-[#ecebf3] text-[#2a2260]'}`}>
                  {file ? <Check size={20} /> : <Upload size={19} />}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-semibold text-[#17113d] truncate">
                    {file ? file.name : drag ? 'Drop it here' : 'Drag a photo, GIF or video here, or click to browse'}
                  </span>
                  <span className="block text-[12px] text-[#8a8a98] mt-0.5">
                    {file ? `${(file.size / 1024 / 1024).toFixed(1)} MB · ${/\.(mp4|webm)$/i.test(file.name) ? 'loops silently on' : 'previewed on'} your banner`
                      : 'Photo (JPG, PNG, WebP) up to 8 MB · GIF up to 10 MB · Video (MP4, WebM) up to 20 MB, plays on a silent loop · wide (1600×400) looks best'}
                  </span>
                </span>
              </button>
            </div>
          )}

          {admin && !canChange && (
            <p className="text-[12px] text-[#8a5a08] bg-[#fdf6e7] border border-[#f3e2bb] rounded-xl px-3.5 py-2.5">
              Employees can't pick their own banner yet — turn it on under Settings → Organization Policy.
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-[#efeff4] bg-[#fafafc]">
          <span className="text-[12px] text-[#9a9aa8]">{dirty ? 'Unsaved change' : 'This is the current banner'}</span>
          <div className="flex gap-2">
            <button onClick={onClose} className="h-9 px-4 rounded-lg text-[13px] font-semibold text-[#4a4a5a] hover:bg-[#f0f0f5] transition-colors">Cancel</button>
            <button onClick={apply} disabled={!dirty || busy}
              className="h-9 px-5 rounded-lg text-[13px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
              {busy ? 'Saving…' : 'Apply'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
