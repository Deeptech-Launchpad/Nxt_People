import React, { useEffect, useRef, useState } from 'react';
import { Paperclip, Image as ImageIcon, FileText, Mic, Square, Play, Pause, Download, X, Trash2, Search } from 'lucide-react';
import api from '../../utils/api';

/* Chat attachment pieces: authenticated media, voice player/recorder,
 * file chip and the attach menu. Files are fetched through the API (which
 * checks the caller is in the conversation) and shown from a blob URL. */

const blobCache = new Map();
export function useAttachmentUrl(id, enabled = true) {
  const [url, setUrl] = useState(() => blobCache.get(id) || null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (!enabled || !id || blobCache.get(id)) { if (blobCache.get(id)) setUrl(blobCache.get(id)); return undefined; }
    let alive = true;
    api.get(`/chat/attachments/${id}`, { responseType: 'blob' })
      .then(r => { const u = URL.createObjectURL(r.data); blobCache.set(id, u); if (alive) setUrl(u); })
      .catch(() => alive && setErr(true));
    return () => { alive = false; };
  }, [id, enabled]);
  return { url, err };
}

export const fmtSize = (b) => (!b ? '' : b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const fmtDur = (s) => { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function MediaBubble({ m, onOpen }) {
  const { url, err } = useAttachmentUrl(m.id);
  if (err) return <div className="ch-file-err">Couldn’t load this {m.kind === 'gif' ? 'GIF' : 'photo'}</div>;
  return (
    <button type="button" className={`ch-media ${m.kind === 'gif' ? 'is-gif' : ''}`} onClick={() => url && onOpen(url, m)} aria-label="Open image">
      {url ? <img src={url} alt={m.fileName || ''} /> : <span className="ch-media-sk" />}
      {m.kind === 'gif' && <i className="ch-gif-tag">GIF</i>}
    </button>
  );
}

export function VoiceBubble({ m, mine }) {
  const { url } = useAttachmentUrl(m.id);
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const dur = Number(m.duration) || ref.current?.duration || 0;
  const bars = useRef(Array.from({ length: 28 }, (_, i) => 30 + Math.round(Math.abs(Math.sin(i * 1.7 + String(m.id).length)) * 70))).current;
  const toggle = () => { const a = ref.current; if (!a) return; if (a.paused) a.play(); else a.pause(); };
  const p = dur ? t / dur : 0;
  return (
    <div className={`ch-voice ${mine ? 'is-me' : ''}`}>
      <button type="button" onClick={toggle} disabled={!url} className="ch-voice-play" aria-label={playing ? 'Pause' : 'Play voice message'}>
        {playing ? <Pause size={14} /> : <Play size={14} />}
      </button>
      <span className="ch-wave">
        {bars.map((h, i) => <i key={i} style={{ height: `${h}%` }} className={i / bars.length <= p ? 'on' : ''} />)}
      </span>
      <span className="ch-voice-t">{fmtDur(playing || t ? t : dur)}</span>
      {url && <audio ref={ref} src={url} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setT(0); }} onTimeUpdate={e => setT(e.currentTarget.currentTime)} />}
    </div>
  );
}

const EXT_TONE = { pdf: '#d93025', doc: '#1a73e8', docx: '#1a73e8', xls: '#188038', xlsx: '#188038', csv: '#188038', ppt: '#e8710a', pptx: '#e8710a', zip: '#5f6368' };
export function FileBubble({ m }) {
  const ext = (m.fileName || '').split('.').pop().toLowerCase();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const r = await api.get(`/chat/attachments/${m.id}?download=1`, { responseType: 'blob' });
      const u = URL.createObjectURL(r.data); const a = document.createElement('a');
      a.href = u; a.download = m.fileName || 'file'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 2000);
    } finally { setBusy(false); }
  };
  return (
    <button type="button" onClick={download} className="ch-filechip" title="Download">
      <span className="ch-filechip-ico" style={{ background: EXT_TONE[ext] || '#5f6368' }}>{(ext || 'file').slice(0, 4).toUpperCase()}</span>
      <span className="min-w-0 flex-1 text-left"><b>{m.fileName}</b><small>{fmtSize(m.fileSize)}</small></span>
      <span className="ch-filechip-dl">{busy ? <i className="ch-spin" /> : <Download size={14} />}</span>
    </button>
  );
}

/* Hold-free recorder: tap mic to start, tap ■ to send, trash to cancel. */
export function useRecorder() {
  const [state, setState] = useState('idle'); // idle | recording
  const [secs, setSecs] = useState(0);
  const [level, setLevel] = useState(0);
  const rec = useRef(null); const chunks = useRef([]); const timer = useRef(null); const stream = useRef(null); const raf = useRef(null);
  const cleanup = () => {
    clearInterval(timer.current); cancelAnimationFrame(raf.current);
    stream.current?.getTracks().forEach(t => t.stop()); stream.current = null; setState('idle'); setSecs(0); setLevel(0);
  };
  const start = async () => {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.current = s; chunks.current = [];
    const r = new window.MediaRecorder(s); rec.current = r;
    r.ondataavailable = e => e.data.size && chunks.current.push(e.data);
    r.start(); setState('recording');
    const t0 = Date.now(); timer.current = setInterval(() => setSecs((Date.now() - t0) / 1000), 200);
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)(); const an = ctx.createAnalyser(); ctx.createMediaStreamSource(s).connect(an);
      const buf = new Uint8Array(an.frequencyBinCount);
      const loop = () => { an.getByteFrequencyData(buf); setLevel(buf.reduce((a, b) => a + b, 0) / buf.length / 128); raf.current = requestAnimationFrame(loop); };
      loop();
    } catch { /* level meter is decoration */ }
  };
  const stop = () => new Promise((resolve) => {
    const r = rec.current; if (!r) { cleanup(); resolve(null); return; }
    const dur = secs;
    r.onstop = () => { const blob = new Blob(chunks.current, { type: r.mimeType || 'audio/webm' }); cleanup(); resolve({ blob, dur }); };
    r.stop();
  });
  const cancel = () => { try { rec.current?.stop(); } catch { /* already stopped */ } cleanup(); };
  return { state, secs, level, start, stop, cancel, fmt: fmtDur };
}

export function AttachMenu({ onPick, onClose }) {
  useEffect(() => {
    const h = (e) => { if (!e.target.closest('.ch-attach')) onClose(); };
    setTimeout(() => document.addEventListener('mousedown', h), 0);
    return () => document.removeEventListener('mousedown', h);
  }, [onClose]);
  return (
    <div className="ch-attach">
      <button type="button" onClick={() => onPick('image/*')}><span style={{ background: '#e8f0fe', color: '#1a73e8' }}><ImageIcon size={15} /></span>Photo</button>
      <button type="button" onClick={() => onPick('.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip')}><span style={{ background: '#e6f4ea', color: '#188038' }}><FileText size={15} /></span>Document</button>
    </div>
  );
}

export function PendingFile({ file, onRemove }) {
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    if (!/^image\//.test(file.type)) return undefined;
    const u = URL.createObjectURL(file); setPreview(u); return () => URL.revokeObjectURL(u);
  }, [file]);
  return (
    <div className="ch-pending">
      {preview ? <img src={preview} alt="" /> : <span className="ch-pending-ico"><FileText size={18} /></span>}
      <span className="min-w-0 flex-1"><b>{file.name}</b><small>{fmtSize(file.size)}</small></span>
      <button type="button" onClick={onRemove} aria-label="Remove attachment"><X size={14} /></button>
    </div>
  );
}

export function Lightbox({ src, name, onClose }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="ch-lightbox" onClick={onClose}>
      <img src={src} alt={name || ''} onClick={e => e.stopPropagation()} />
      <div className="ch-lightbox-bar" onClick={e => e.stopPropagation()}>
        <span>{name}</span>
        <a href={src} download={name || 'image'} aria-label="Download"><Download size={16} /></a>
        <button onClick={onClose} aria-label="Close"><X size={16} /></button>
      </div>
    </div>
  );
}


/* ── Emoji: the full Unicode set (search, categories, skin tones, recents) ── */
const EmojiPickerLib = React.lazy(() => import('emoji-picker-react'));
function useOutside(cls, onClose) {
  useEffect(() => {
    const h = (e) => { if (!e.target.closest(cls) && !e.target.closest('[data-picker-toggle]')) onClose(); };
    const k = (e) => e.key === 'Escape' && onClose();
    const t = setTimeout(() => document.addEventListener('mousedown', h), 0);
    window.addEventListener('keydown', k);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, [cls, onClose]);
}
export function EmojiPanel({ onPick, onClose }) {
  useOutside('.ch-emojipanel', onClose);
  return (
    <div className="ch-emojipanel">
      <React.Suspense fallback={<div className="ch-picker-wait"><i className="ch-spin" /></div>}>
        <EmojiPickerLib onEmojiClick={(e) => onPick(e.emoji)} emojiStyle="native" theme="light" width={352} height={380}
          lazyLoadEmojis searchPlaceholder="Search emoji" previewConfig={{ showPreview: false }} autoFocusSearch />
      </React.Suspense>
    </div>
  );
}

/* ── GIF: real GIFs from Google Tenor, searched through our backend ── */
const GIF_TOPICS = ['Trending', 'Thank you', 'Good morning', 'Congrats', 'Haha', 'Yes', 'Okay', 'Coffee', 'Party', 'Bye'];
/* Animated GIFs that ship with the app: always available, no upload, no key. */
let builtinCache = null;
const loadBuiltin = () => builtinCache || (builtinCache = fetch('/chat-gifs/index.json').then(r => r.json()).catch(() => []));
export const builtinGifSrc = (id) => `/chat-gifs/${encodeURIComponent(id)}.svg`;
export function StickerBubble({ id, onOpen }) {
  return (
    <button type="button" className="ch-sticker" onClick={() => onOpen?.(builtinGifSrc(id))} aria-label="Open GIF">
      <img src={builtinGifSrc(id)} alt={id.replace(/-/g, ' ')} />
    </button>
  );
}

export function GifPicker({ search, onSend, onSendBuiltin, onUpload, onClose }) {
  const [builtin, setBuiltin] = useState([]);
  useEffect(() => { loadBuiltin().then(setBuiltin); }, []);
  useOutside('.ch-gifpanel', onClose);
  const [q, setQ] = useState('');
  const [topic, setTopic] = useState('Trending');
  const [state, setState] = useState({ items: [], next: null, loading: true, enabled: true, error: '' });
  const [sending, setSending] = useState(null);
  const term = q.trim() || (topic === 'Trending' ? '' : topic);
  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true, error: '' }));
    const t = setTimeout(() => {
      search(term).then(r => alive && setState({ items: r.items || [], next: r.next, loading: false, enabled: r.enabled !== false, error: '' }))
        .catch(e => alive && setState(s => ({ ...s, items: [], loading: false, error: e.response?.data?.message || 'GIF search is not reachable right now' })));
    }, q ? 350 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [term, search, q]);
  const more = () => {
    setState(s => ({ ...s, loading: true }));
    search(term, state.next).then(r => setState(s => ({ ...s, items: [...s.items, ...(r.items || [])], next: r.next, loading: false })))
      .catch(() => setState(s => ({ ...s, loading: false })));
  };
  const pick = async (g) => {
    if (sending) return;
    setSending(g.id);
    try { await onSend(g); onClose(); } finally { setSending(null); }
  };
  const ql = term.toLowerCase();
  const kit = builtin.filter(g => !ql || g.label.toLowerCase().includes(ql) || g.tags.includes(ql) || ql.split(/\s+/).some(w => w.length > 2 && g.tags.includes(w)));
  const sendKit = async (g) => { if (sending) return; setSending(g.id); try { await onSendBuiltin(g.id); onClose(); } finally { setSending(null); } };
  const cols = [[], []];
  const hgt = [0, 0];
  state.items.forEach(g => { const c = hgt[0] <= hgt[1] ? 0 : 1; cols[c].push(g); hgt[c] += g.h / g.w; });

  return (
    <div className="ch-gifpanel">
      {(
        <>
          <div className="ch-gif-search">
            <Search size={14} />
            <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search GIFs" aria-label="Search GIFs" />
            {q && <button type="button" onClick={() => setQ('')} aria-label="Clear"><X size={12} /></button>}
          </div>
          {!q && (
            <div className="ch-gif-topics">
              {GIF_TOPICS.map(t => <button type="button" key={t} onClick={() => setTopic(t)} className={topic === t ? 'is-on' : ''}>{t}</button>)}
            </div>
          )}
          <div className="ch-gif-grid">
            {kit.length > 0 && (
              <div className="ch-kit">
                {kit.map((g, i) => (
                  <button type="button" key={g.id} onClick={() => sendKit(g)} disabled={!!sending} title={g.label}
                    className={`ch-kit-item ${sending === g.id ? 'is-sending' : ''}`} style={{ '--i': i }}>
                    <img src={builtinGifSrc(g.id)} alt={g.label} />
                    {sending === g.id && <span><i className="ch-spin" /></span>}
                  </button>
                ))}
              </div>
            )}
            {state.enabled && state.items.length > 0 && <p className="ch-gif-sec">From Tenor</p>}
            {state.enabled && state.error && !kit.length && <p className="ch-gif-msg">{state.error}</p>}
            {!kit.length && !state.loading && !state.items.length && <p className="ch-gif-msg">No GIFs for “{term}”</p>}
            {state.enabled && !state.error && cols.map((col, ci) => (
              <div key={ci} className="ch-gif-col">
                {col.map(g => (
                  <button type="button" key={g.id} onClick={() => pick(g)} title={g.title} className={`ch-gif-item ${sending === g.id ? 'is-sending' : ''}`}
                    style={{ aspectRatio: `${g.w} / ${g.h}` }} disabled={!!sending}>
                    <img src={g.preview} alt={g.title} loading="lazy" referrerPolicy="no-referrer" />
                    {sending === g.id && <span><i className="ch-spin" /></span>}
                  </button>
                ))}
                {state.loading && state.enabled && [0, 1, 2].map(i => <span key={`s${i}`} className="ch-gif-sk" style={{ height: 70 + ((i + ci) % 3) * 24 }} />)}
              </div>
            ))}
            {state.next && !state.loading && !state.error && <button type="button" className="ch-gif-more" onClick={more}>Load more</button>}
          </div>
          <div className="ch-gif-foot">
            <span>Tap a GIF to send</span>
            <span>{state.enabled ? 'Powered by Tenor' : `${builtin.length} GIFs`}</span>
          </div>
        </>
      )}
    </div>
  );
}

export { Paperclip, Mic, Square, Trash2 };
