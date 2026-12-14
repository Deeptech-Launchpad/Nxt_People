import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Sun, Sunrise, Sunset, Moon, ArrowRight } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { quoteOfTheDay } from '../../utils/dailyQuote';
import './welcome.css';

/* Set by the login screens right after a successful sign-in; consumed here once. */
export const WELCOME_FLAG = 'nxt_welcome_pending';
export const queueWelcome = () => { try { sessionStorage.setItem(WELCOME_FLAG, '1'); } catch { /* private mode */ } };

const SHOW_MS = 9000;   // auto-close after this long
const EXIT_MS = 650;    // matches the CSS exit animation

const slot = (h) =>
  h < 5  ? { greet: 'Good night',     Icon: Moon,    tone: 'night' } :
  h < 8  ? { greet: 'Good morning',   Icon: Sunrise, tone: 'dawn' } :
  h < 12 ? { greet: 'Good morning',   Icon: Sun,     tone: 'morning' } :
  h < 17 ? { greet: 'Good afternoon', Icon: Sun,     tone: 'noon' } :
  h < 19 ? { greet: 'Good evening',   Icon: Sunset,  tone: 'dusk' } :
           { greet: 'Good evening',   Icon: Moon,    tone: 'night' };

/* Pre-computed so the sparks don't jump around on re-render. */
const SPARKS = Array.from({ length: 26 }, (_, i) => ({
  x: (i * 37) % 100, s: 3 + (i * 7) % 6, d: ((i * 53) % 90) / 10, t: 6 + (i * 11) % 7,
}));

export default function WelcomeSplash() {
  const { user } = useAuth();
  const [phase, setPhase] = useState('idle'); // idle | in | out | done
  const [now, setNow] = useState(() => new Date());

  // A later sign-in in the same tab (after logout) should greet again.
  useEffect(() => { if (!user) setPhase('idle'); }, [user]);

  // Open once, right after login.
  useEffect(() => {
    if (!user || phase !== 'idle') return;
    let pending = false;
    try { pending = sessionStorage.getItem(WELCOME_FLAG) === '1'; sessionStorage.removeItem(WELCOME_FLAG); } catch { /* ignore */ }
    if (pending) { setNow(new Date()); setPhase('in'); }
  }, [user, phase]);

  const close = useCallback(() => {
    setPhase((p) => (p === 'in' ? 'out' : p));
  }, []);

  useEffect(() => {
    if (phase === 'in') {
      const t = setTimeout(close, SHOW_MS);
      const onKey = (e) => { if (e.key === 'Escape' || e.key === 'Enter') close(); };
      window.addEventListener('keydown', onKey);
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
    }
    if (phase === 'out') {
      const t = setTimeout(() => setPhase('done'), EXIT_MS);
      return () => clearTimeout(t);
    }
  }, [phase, close]);

  const { greet, Icon, tone } = slot(now.getHours());
  const quote = useMemo(() => quoteOfTheDay(now), [now]);
  const words = quote.text.split(' ');
  const first = user?.firstName || 'there';

  if (!user || phase === 'idle' || phase === 'done') return null;

  return (
    <div className={`ws ws-${tone} ${phase === 'out' ? 'is-out' : 'is-in'}`} role="dialog" aria-modal="true" aria-label="Welcome" onClick={close}>
      <div className="ws-aurora" aria-hidden="true"><i /><i /><i /></div>
      <div className="ws-sparks" aria-hidden="true">
        {SPARKS.map((p, i) => (
          <i key={i} style={{ '--x': `${p.x}%`, '--s': `${p.s}px`, '--d': `${p.d}s`, '--t': `${p.t}s` }} />
        ))}
      </div>

      <div className="ws-stage" onClick={(e) => e.stopPropagation()}>
        <div className="ws-orb" aria-hidden="true">
          <span className="ws-ring r1" /><span className="ws-ring r2" /><span className="ws-ring r3" />
          <span className="ws-core"><Icon size={54} strokeWidth={1.6} /></span>
          {Array.from({ length: 12 }, (_, i) => <b key={i} className="ws-ray" style={{ '--r': `${i * 30}deg` }} />)}
        </div>

        <p className="ws-eyebrow">{now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1 className="ws-greet">
          <span className="ws-greet-a">{greet},</span>
          <span className="ws-greet-b"><span className="ws-name">{first}</span><span className="ws-wave" role="img" aria-label="waving hand">👋</span></span>
        </h1>

        <figure className="ws-quote">
          <span className="ws-qmark" aria-hidden="true">“</span>
          <blockquote>
            {words.map((w, i) => (
              <span key={i} className="ws-w" style={{ '--i': i }}>{w}&nbsp;</span>
            ))}
          </blockquote>
          <figcaption style={{ '--i': words.length }}>
            <i />— {quote.author}
          </figcaption>
        </figure>

        <button type="button" className="ws-go" onClick={close}>
          Start my day <ArrowRight size={18} />
        </button>
        <p className="ws-hint">Press Enter or click anywhere to continue</p>
      </div>

      <span className="ws-bar" aria-hidden="true"><i style={{ animationDuration: `${SHOW_MS}ms` }} /></span>
    </div>
  );
}
