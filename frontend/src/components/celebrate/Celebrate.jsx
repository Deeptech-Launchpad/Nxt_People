/**
 * Celebrate kit — shared festive pieces for the People pages (Birthdays,
 * New hires): a confetti burst and a message composer that sends a note
 * through in-app chat (copied to the clipboard first) or email.
 */
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Sparkles, X, Copy, MessageCircle, Mail } from 'lucide-react';
import toast from 'react-hot-toast';
import { Avatar } from '../page/Kit';
import './celebrate.css';

/* ── Portal ─────────────────────────────────────────────────────────────────
 * Page content sits in a stacking context below the sticky top bar, so a
 * fixed overlay rendered inside a page is painted under the header. Every
 * modal, side panel and confetti burst goes through here to <body>. */
export function Portal({ children }) {
  return createPortal(children, document.body);
}

/* ── Confetti burst ─────────────────────────────────────────────────────── */
const CONFETTI_COLORS = ['#ffd27a', '#ff8fb1', '#9b8cff', '#7fd49b', '#6aa8ff', '#f08a24', '#ffffff'];
export function Confetti({ burst }) {
  const [pieces, setPieces] = useState([]);
  useEffect(() => {
    if (!burst) return undefined;
    setPieces(Array.from({ length: 90 }, (_, i) => {
      const w = 6 + Math.random() * 6;
      return {
        i,
        '--x': `${Math.random() * 100}vw`,
        '--w': `${w}px`,
        '--h': `${Math.random() > .5 ? w : w * 1.8}px`,
        '--r': Math.random() > .6 ? '9999px' : '2px',
        '--c': CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        '--t': `${2.2 + Math.random() * 1.8}s`,
        '--dl': `${Math.random() * .5}s`,
        '--dx': `${(Math.random() - .5) * 240}px`,
        '--rot': `${(Math.random() - .5) * 1440}deg`,
      };
    }));
    const t = setTimeout(() => setPieces([]), 4600);
    return () => clearTimeout(t);
  }, [burst]);
  if (!pieces.length) return null;
  return <Portal><div className="bd-confetti" aria-hidden="true">{pieces.map(({ i, ...s }) => <i key={i} style={s} />)}</div></Portal>;
}

/* ── Message composer ───────────────────────────────────────────────────── */
const EMOJIS = ['🎂', '🎉', '🥳', '🎁', '🎈', '✨', '💐', '🙌', '👋', '☕'];

/**
 * person:    { id, first, last, photo, email }
 * eyebrow:   small caps line above the name ("Send wishes to")
 * detail:    one line under the name
 * templates: [{ k, label, text: (firstName) => string }]
 * subject:   email subject
 */
export function MessageComposer({ person, eyebrow, detail, templates, subject, onClose, onSent, headClass = '' }) {
  const navigate = useNavigate();
  const [tpl, setTpl] = useState(templates[0].k);
  const [text, setText] = useState(templates[0].text(person.first));
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    ref.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pick = (t) => { setTpl(t.k); setText(t.text(person.first)); };
  const addEmoji = (e) => { setText(v => `${v.trimEnd()} ${e}`); ref.current?.focus(); };
  const copy = async () => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } };
  const viaChat = async () => {
    const ok = await copy();
    onSent?.();
    toast.success(ok ? 'Message copied — just paste it in the chat 🎉' : 'Opening chat…');
    setTimeout(() => navigate(`/chat?user=${person.id}`), 700);
  };
  const viaEmail = () => {
    onSent?.();
    window.location.href = `mailto:${person.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  };
  const justCopy = async () => { if (await copy()) toast.success('Copied to clipboard'); else toast.error('Could not copy'); };

  return (
    <Portal>
    <div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="bd-modal w-full max-w-[520px] overflow-hidden" role="dialog" aria-modal="true" aria-label={`${eyebrow} ${person.first}`}>
        <div className={`bd-modal-head relative px-6 pt-6 pb-5 overflow-hidden ${headClass}`}>
          <Sparkles size={16} className="bd-spark" style={{ top: 14, right: 70, '--d': '.2s' }} />
          <Sparkles size={12} className="bd-spark" style={{ top: 48, right: 120, '--d': '1.1s' }} />
          <button onClick={onClose} aria-label="Close" className="absolute top-4 right-4 w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center"><X size={16} /></button>
          <div className="flex items-center gap-4">
            <span className="bd-halo"><Avatar first={person.first} last={person.last} photo={person.photo} size={56} /></span>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[.18em] text-white/60">{eyebrow}</p>
              <p className="text-[20px] font-semibold truncate">{person.first} {person.last}</p>
              {detail && <p className="text-[12.5px] text-white/70 truncate">{detail}</p>}
            </div>
          </div>
        </div>

        <div className="p-6 space-y-4">
          <div className="flex flex-wrap gap-2">
            {templates.map(t => <button key={t.k} onClick={() => pick(t)} className={`bd-tpl ${tpl === t.k ? 'is-on' : ''}`}>{t.label}</button>)}
          </div>
          <textarea ref={ref} value={text} onChange={e => { setText(e.target.value); setTpl(''); }} rows={4}
            className="bd-textarea w-full p-4 text-[14px] leading-relaxed resize-none" />
          <div className="flex items-center gap-1 flex-wrap">
            {EMOJIS.map(e => <button key={e} onClick={() => addEmoji(e)} className="bd-emoji" aria-label={`Add ${e}`}>{e}</button>)}
            <button onClick={justCopy} className="ml-auto h-8 px-3 rounded-lg text-[12px] font-semibold text-[#6b6b7b] hover:text-[#2a2260] hover:bg-[#f4f3f9] inline-flex items-center gap-1.5"><Copy size={13} /> Copy</button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button onClick={viaChat} disabled={!text.trim()} className="bd-wish-btn flex-1 h-11 rounded-xl text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50">
              <MessageCircle size={16} /> Send in chat
            </button>
            {person.email && (
              <button onClick={viaEmail} disabled={!text.trim()} className="bd-ghost-btn flex-1 h-11 rounded-xl text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50">
                <Mail size={16} /> Send by email
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
    </Portal>
  );
}
