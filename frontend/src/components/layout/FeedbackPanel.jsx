import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { X, Send, MessageSquare, HelpCircle, Search, Gauge, LayoutGrid, Bug, Lightbulb, Heart, Check, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import '../celebrate/celebrate.css';

/* "Tell us what's hard on this page" — opened from the bottom bar or with
 * window.dispatchEvent(new Event('nx-feedback')). It knows which page you are
 * on, so the note lands next to the screen it is about.
 *
 * The rating steers the rest of the form: the question, the placeholder and
 * which topics come first all follow how the person feels. After sending, a
 * short thank-you screen replaces the form instead of a toast. */

const FACES = [
  [1, '😣', 'Very hard', '#fdeeee', '#b84a4a'],
  [2, '🙁', 'Hard',      '#fdf1e6', '#c0612b'],
  [3, '😐', 'Okay',      '#fdf6dd', '#a06a0a'],
  [4, '🙂', 'Good',      '#ecf7ee', '#2f8f4e'],
  [5, '😍', 'Love it',   '#f4eefb', '#6b4ba8'],
];
const CATS = [
  ['confusing', 'Confusing', HelpCircle], ['hard_to_find', "Can't find things", Search], ['slow', 'Slow', Gauge],
  ['looks', 'Looks / layout', LayoutGrid], ['bug', 'Something broke', Bug], ['idea', 'Idea', Lightbulb], ['praise', 'Praise', Heart],
];
const ORDER = {
  low:  ['bug', 'confusing', 'hard_to_find', 'slow', 'looks', 'idea', 'praise'],
  mid:  ['idea', 'looks', 'confusing', 'hard_to_find', 'slow', 'bug', 'praise'],
  high: ['praise', 'idea', 'looks', 'confusing', 'hard_to_find', 'slow', 'bug'],
};
const COPY = {
  none: ['What would you like to tell us?', "What's hard, confusing or missing here? What would make it easier?"],
  low:  ['Sorry about that — what went wrong?', 'Tell us what got in your way. The more specific, the faster we can fix it.'],
  mid:  ['What would make it better?', 'One thing we could change to make this page easier for you…'],
  high: ['Glad to hear it! What do you like?', 'Tell us what works well — we will keep it that way.'],
};
const MAX = 2000;

const pageName = () => {
  const h1 = document.querySelector('main h1')?.textContent?.trim();
  // the deepest active menu link is the sub-page ("Leave Summary", not "Leave")
  const actives = [...document.querySelectorAll('a.active, a[aria-current="page"]')].map(a => a.textContent.trim()).filter(Boolean);
  return (h1 || actives[actives.length - 1] || document.title || '').slice(0, 120);
};

export default function FeedbackPanel() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(null);
  const [hover, setHover] = useState(null);
  const [cat, setCat] = useState(null);
  const [msg, setMsg] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [title, setTitle] = useState('');
  const textRef = useRef(null);

  useEffect(() => {
    const o = () => { setTitle(pageName()); setOpen(true); };
    window.addEventListener('nx-feedback', o);
    return () => window.removeEventListener('nx-feedback', o);
  }, []);
  useEffect(() => { if (!open) { setRating(null); setHover(null); setCat(null); setMsg(''); setSent(false); } }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const k = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open]);

  const mood = !rating ? 'none' : rating <= 2 ? 'low' : rating === 3 ? 'mid' : 'high';
  const [question, placeholder] = COPY[mood];
  const cats = (ORDER[mood === 'none' ? 'low' : mood]).map(k => CATS.find(c => c[0] === k));
  const shown = FACES.find(f => f[0] === (hover ?? rating));

  const pickRating = (v) => { setRating(v); setTimeout(() => textRef.current?.focus(), 60); };

  const send = async () => {
    if (!rating && !msg.trim()) return toast.error('Pick a face or write a few words');
    setSending(true);
    try {
      await api.post('/ux/feedback', { rating, category: cat, message: msg.trim(), page: pathname, pageTitle: title, viewport: `${window.innerWidth}x${window.innerHeight}` });
      setSent(true);
      setTimeout(() => setOpen(false), 2200);
    } catch (err) { toast.error(err.response?.data?.message || 'Could not send — try again'); }
    finally { setSending(false); }
  };

  if (!open) return null;
  return createPortal(
    <div className="bd-overlay fixed inset-0 z-[1100] flex items-end sm:items-center justify-center p-4" onMouseDown={() => setOpen(false)}>
      <div data-no-track className="bd-modal fb-panel w-full max-w-[480px] overflow-hidden" onMouseDown={e => e.stopPropagation()} role="dialog" aria-label="Feedback">
        {sent ? (
          /* Thank-you screen */
          <div className="px-8 py-12 text-center">
            <span className="fb-done"><Check size={30} strokeWidth={3} /></span>
            <p className="text-[18px] font-semibold text-[#17113d] mt-5">Thank you!</p>
            <p className="text-[13px] text-[#6b6b7b] mt-1.5 max-w-[320px] mx-auto">Your feedback on <b className="font-semibold text-[#17113d]">{title || 'this page'}</b> is with the HR & product team.</p>
            <button onClick={() => setOpen(false)} className="pro-btn mt-6">Close</button>
          </div>
        ) : (
          <>
            <div className="px-6 pt-5 pb-4 flex items-start gap-3">
              <span className="w-11 h-11 rounded-2xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center flex-shrink-0"><MessageSquare size={20} /></span>
              <div className="flex-1 min-w-0">
                <p className="text-[16px] font-semibold text-[#17113d]">How is this page for you?</p>
                <p className="mt-1"><span className="inline-flex items-center max-w-full h-6 px-2 rounded-md bg-[#f4f4f8] text-[11.5px] text-[#6b6b7b] truncate">About: <b className="ml-1 font-semibold text-[#17113d] truncate">{title || pathname}</b></span></p>
              </div>
              <button onClick={() => setOpen(false)} aria-label="Close" className="w-8 h-8 rounded-lg text-[#9a9aa8] hover:bg-[#f4f4f8] flex items-center justify-center"><X size={16} /></button>
            </div>

            <div className="px-6 pb-5 space-y-4">
              {/* Faces */}
              <div>
                <div className="grid grid-cols-5 gap-2" onMouseLeave={() => setHover(null)}>
                  {FACES.map(([v, e, l, bg, fg]) => {
                    const on = rating === v;
                    const dim = rating && !on && hover !== v;
                    return (
                      <button key={v} onClick={() => pickRating(v)} onMouseEnter={() => setHover(v)} aria-pressed={on} aria-label={l}
                        className={`fb-face ${on ? 'is-on' : ''} ${dim ? 'is-dim' : ''}`} style={on ? { background: bg, borderColor: fg, color: fg } : undefined}>
                        <span className="fb-emoji">{e}</span>
                        <span className="text-[10.5px] font-medium">{l}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="fb-scale mt-2"><span style={{ width: `${((hover ?? rating ?? 0) / 5) * 100}%`, background: shown ? shown[4] : 'transparent' }} /></div>
              </div>

              {/* The question follows the mood */}
              <div key={mood} className="fb-swap">
                <p className="text-[13.5px] font-semibold text-[#17113d]">{question}</p>
                <div className="flex flex-wrap gap-1.5 mt-2.5">
                  {cats.map(([k, l, I]) => (
                    <button key={k} onClick={() => setCat(cat === k ? null : k)} aria-pressed={cat === k}
                      className={`h-8 px-3 rounded-full text-[12px] font-medium border inline-flex items-center gap-1.5 transition-all ${cat === k ? 'bg-[#2a2260] border-[#2a2260] text-white' : 'bg-white border-[#e2e2ea] text-[#4a4a5a] hover:border-[#c9c6dc]'}`}>
                      <I size={12} /> {l}
                    </button>
                  ))}
                </div>
              </div>

              <div className="relative">
                <textarea ref={textRef} value={msg} onChange={e => setMsg(e.target.value.slice(0, MAX))} rows={4}
                  onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }}
                  placeholder={placeholder}
                  className="bd-textarea w-full px-4 py-3 text-[13.5px] leading-relaxed resize-none" />
                <span className={`absolute right-3 bottom-2.5 text-[10.5px] tabular-nums ${msg.length > MAX * 0.9 ? 'text-[#b84a4a]' : 'text-[#b0b0bc]'}`}>{msg.length}/{MAX}</span>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-[#efeff4] bg-[#fafafc] flex items-center gap-3">
              <p className="text-[11.5px] text-[#9a9aa8] flex-1 leading-snug">Goes to the HR & product team with this page's name. <span className="hidden sm:inline"><kbd className="px-1 rounded border border-[#e2e2ea] bg-white text-[10px]">Ctrl</kbd> + <kbd className="px-1 rounded border border-[#e2e2ea] bg-white text-[10px]">Enter</kbd> to send</span></p>
              <button onClick={send} disabled={sending || (!rating && !msg.trim())} className="pro-btn is-primary !h-10 !px-4 disabled:opacity-50">
                {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} {sending ? 'Sending…' : 'Send feedback'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
