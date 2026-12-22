import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import toast, { resolveValue } from 'react-hot-toast';
import { X } from 'lucide-react';

/* ─────────────────────────────────────────────────────────────────────────
 *  StoryToast — every notification in the app, told as a tiny scene.
 *
 *  The ~900 toast.success / toast.error calls keep their own words; this
 *  renderer reads the message and picks a small animated illustration and a
 *  headline that says what just happened — the sun rises when you check in,
 *  the moon comes out when you check out, a paper plane flies off when a
 *  request is sent, a stamp lands when something is approved.
 *  A thin bar shows how long it stays; hovering pauses it.
 * ──────────────────────────────────────────────────────────────────────── */

const SCENES = [
  { key: 'checkout', test: /check(ed)?[- ]?out/i, title: 'Day wrapped up', sub: 'Rest well — see you tomorrow', tone: 'night' },
  { key: 'checkin',  test: /check(ed)?[- ]?in|late by|on time/i, title: 'You’re in — have a great day', sub: 'Your day is on the clock', tone: 'sun' },
  { key: 'welcome',  test: /welcome|signed in|logged in/i, title: 'Welcome back', sub: 'Good to see you again', tone: 'sun' },
  { key: 'reject',   test: /reject|declin|not approved/i, title: 'Request declined', tone: 'red' },
  { key: 'approve',  test: /approv|accepted|granted/i, title: 'Approved', tone: 'green' },
  { key: 'cancel',   test: /cancel|withdr/i, title: 'Withdrawn', tone: 'slate' },
  { key: 'leave',    test: /leave|holiday|comp.?off|wfh|work from home|permission/i, title: 'Time off, sorted', tone: 'teal' },
  { key: 'send',     test: /sent|submitted|request|raised|applied|email|invite|remind/i, title: 'On its way', tone: 'blue' },
  { key: 'delete',   test: /delet|remov|archiv/i, title: 'Removed', tone: 'slate' },
  { key: 'copy',     test: /copied|clipboard/i, title: 'Copied', tone: 'blue' },
  { key: 'save',     test: /saved|updated|created|added|changed|uploaded|imported|done|success/i, title: 'All saved', tone: 'green' },
];

const TONES = {
  sun:   { a: '#ffe7b3', b: '#ffcf7a', ink: '#a06a0a', bar: '#f2a516' },
  night: { a: '#e3defd', b: '#b9acf5', ink: '#4b3ca8', bar: '#6a48c9' },
  green: { a: '#dff4e6', b: '#a6dfb9', ink: '#1f7a3e', bar: '#2f8f4e' },
  red:   { a: '#fde4e4', b: '#f5b1b1', ink: '#b83a3a', bar: '#d64545' },
  teal:  { a: '#ddf3f6', b: '#9fdbe6', ink: '#1b7f8f', bar: '#1f9fb2' },
  blue:  { a: '#e3efff', b: '#a9c8f7', ink: '#2563c9', bar: '#2f7be5' },
  slate: { a: '#eeeef4', b: '#cfcfdc', ink: '#4a4a5a', bar: '#7a7a8c' },
  amber: { a: '#fdf1df', b: '#f6cf8e', ink: '#a06a0a', bar: '#e3a21a' },
};

function pick(t, text) {
  if (t.type === 'loading') return { key: 'loading', title: 'Working on it…', tone: 'blue' };
  if (t.type === 'error') {
    if (/network|reach the server|offline|timeout/i.test(text)) return { key: 'offline', title: 'Can’t reach the server', tone: 'amber' };
    if (/not allowed|forbidden|permission denied|not authori/i.test(text)) return { key: 'lock', title: 'Not allowed', tone: 'red' };
    return { key: 'oops', title: 'That didn’t work', tone: 'red' };
  }
  return SCENES.find(s => s.test.test(text)) || { key: 'sparkle', title: 'Done', tone: 'green' };
}

/* Your own check-in gets a warm, positive greeting instead of the server's
 * plain line ("Checked in successfully!", "Late by 1h 46m"). The day still
 * records any lateness; the greeting just starts the day on a good note.
 * Only these exact self check-in messages are rewritten, so a message about
 * someone else (an admin marking attendance) keeps its own words. */
const SELF_CHECKIN = /^(checked in successfully!?|late by \d+h \d+m|re-?checked in successfully)$/i;
const CHECKIN_LINES = [
  'Make today count — you’ve got this.',
  'Small steps add up. Have a great day!',
  'Fresh day, fresh start. Let’s go!',
  'Your team is glad you’re here.',
  'One focused hour at a time.',
  'Bring your best — and enjoy it.',
  'Good things are coming. Let’s begin.',
];
function checkinGreeting(text) {
  if (!SELF_CHECKIN.test(text.trim())) return null;
  const now = new Date();
  const h = now.getHours();
  const again = /re-?checked/i.test(text);
  const title = again ? 'Welcome back!' : h < 12 ? 'Good morning — you’re in ☀️' : h < 17 ? 'Good afternoon — you’re in' : 'Good evening — you’re in';
  const at = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 864e5);
  const line = again ? 'Picking up right where you left off.' : CHECKIN_LINES[day % CHECKIN_LINES.length];
  return { title, body: `In at ${at} · ${line}` };
}


/* ── Where did the person just act? ─────────────────────────────────────
 * A message should appear next to the thing you pressed — the Check in
 * button, the Submit button — not in a fixed spot far away. We remember the
 * last control that was clicked; a toast that appears soon afterwards anchors
 * itself to it. With no recent click (a timer, a socket push) it falls back to
 * the top-right, just under the header. */
const ANCHOR_WINDOW_MS = 25000;
let lastAct = null;
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || !t.closest || t.closest('.nxt-anchor')) return;
    const el = t.closest('button, a, [role="button"], input[type="submit"], select, label') || t;
    const r = el.getBoundingClientRect();
    // Ignore page-sized targets (clicking empty background) and hidden ones.
    if (!r.width || !r.height || r.width > window.innerWidth * 0.7 || r.height > window.innerHeight * 0.6) return;
    lastAct = { r: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }, at: Date.now() };
  }, true);
}
const CARD_W = 340;
function placeNear(r) {
  const vw = window.innerWidth, vh = window.innerHeight, gap = 16;
  const cx = r.left + r.width / 2;
  const left = Math.max(12, Math.min(vw - CARD_W - 12, cx - CARD_W / 2));
  const arrow = Math.max(28, Math.min(CARD_W - 28, cx - left));
  const above = r.top > 130 || vh - r.bottom < 130;
  return above
    ? { dir: 'up', left, arrow, bottom: Math.max(12, vh - r.top + gap) }
    : { dir: 'down', left, arrow, top: r.bottom + gap };
}
const recentAnchor = () => {
  if (lastAct && Date.now() - lastAct.at < ANCHOR_WINDOW_MS) return { rect: lastAct.r, ...placeNear(lastAct.r) };
  return null;
};
const liveAnchored = new Set(); // newest message wins, so two never pile up on one spot

/* Small animated illustrations, 56×56. */
function Art({ k, tone }) {
  const c = TONES[tone];
  const common = { viewBox: '0 0 56 56', className: 'nxt-art-svg', 'aria-hidden': true };
  switch (k) {
    case 'checkin':
    case 'welcome':
      return (
        <svg {...common}>
          <g className="nxt-rays" style={{ transformOrigin: '28px 34px' }} stroke="#f2a516" strokeWidth="2.5" strokeLinecap="round">
            {[0, 45, 90, 135, 180, 225, 270, 315].map(r => <line key={r} x1="28" y1="14" x2="28" y2="10" transform={`rotate(${r} 28 34)`} />)}
          </g>
          <circle className="nxt-rise" cx="28" cy="34" r="10" fill="#ffc94d" />
          <path d="M4 44 C14 36 22 40 28 42 S44 36 52 42 L52 56 L4 56 Z" fill="#a6dfb9" />
          <path d="M4 48 C16 42 26 48 34 47 S46 44 52 47 L52 56 L4 56 Z" fill="#49b06c" />
        </svg>
      );
    case 'checkout':
      return (
        <svg {...common}>
          <path className="nxt-moon" d="M34 12 a14 14 0 1 0 10 24 a11 11 0 1 1 -10 -24 z" fill="#8b7be6" />
          {[[12, 14], [18, 26], [44, 12], [40, 44], [10, 40]].map(([x, y], i) => (
            <path key={i} className="nxt-twinkle" style={{ animationDelay: `${i * 0.35}s` }}
              d={`M${x} ${y - 3} L${x + 1} ${y - 1} L${x + 3} ${y} L${x + 1} ${y + 1} L${x} ${y + 3} L${x - 1} ${y + 1} L${x - 3} ${y} L${x - 1} ${y - 1} Z`} fill="#f2c25a" />
          ))}
        </svg>
      );
    case 'approve':
      return (
        <svg {...common}>
          {[['#49b06c', 10, 14], ['#f2c25a', 46, 12], ['#7c64e6', 44, 44], ['#7fcfea', 9, 42]].map(([f, x, y], i) => (
            <rect key={i} className="nxt-confetti" style={{ animationDelay: `${i * 0.08}s` }} x={x} y={y} width="5" height="5" rx="1" fill={f} />
          ))}
          <g className="nxt-stamp" style={{ transformOrigin: '28px 28px' }}>
            <circle cx="28" cy="28" r="15" fill="#2f8f4e" />
            <path className="nxt-draw" d="M21 28.5 L26 33.5 L35.5 23" stroke="#fff" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </svg>
      );
    case 'reject':
    case 'oops':
    case 'lock':
      return (
        <svg {...common}>
          <g className="nxt-shake" style={{ transformOrigin: '28px 28px' }}>
            <circle cx="28" cy="28" r="15" fill={k === 'lock' ? '#7a7a8c' : '#d64545'} />
            {k === 'lock'
              ? <><rect x="21" y="27" width="14" height="11" rx="2.5" fill="#fff" /><path d="M24 27 v-3 a4 4 0 0 1 8 0 v3" stroke="#fff" strokeWidth="2.6" fill="none" /></>
              : k === 'oops'
                ? <><rect x="26.5" y="19" width="3" height="11" rx="1.5" fill="#fff" /><circle cx="28" cy="35" r="2" fill="#fff" /></>
                : <path d="M22 22 L34 34 M34 22 L22 34" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />}
          </g>
        </svg>
      );
    case 'offline':
      return (
        <svg {...common}>
          <path d="M16 36 a8 8 0 0 1 2 -15.6 a11 11 0 0 1 21 3 a7 7 0 0 1 1 13.6 Z" fill="#fff" stroke="#e3a21a" strokeWidth="2.2" />
          <path className="nxt-bolt" d="M29 30 L25 38 L29 38 L27 46 L34 35 L30 35 L32 30 Z" fill="#e3a21a" />
        </svg>
      );
    case 'leave':
      return (
        <svg {...common}>
          <circle className="nxt-rise" cx="40" cy="16" r="6" fill="#ffc94d" />
          <path d="M6 46 C16 42 40 42 50 46 L50 56 L6 56 Z" fill="#f6dca6" />
          <path d="M8 50 C18 47 38 47 48 50" stroke="#7fcfea" strokeWidth="2" fill="none" />
          <g className="nxt-sway" style={{ transformOrigin: '22px 46px' }}>
            <rect x="21" y="22" width="2.5" height="24" rx="1.2" fill="#a0764e" />
            <path d="M22 22 C14 18 9 22 7 27 C12 24 17 24 22 25 C20 20 24 16 30 15 C26 19 25 22 22 22 Z M22 22 C30 18 36 21 38 26 C33 23 28 23 22 25 Z" fill="#2f8f4e" />
          </g>
        </svg>
      );
    case 'send':
      return (
        <svg {...common}>
          <path className="nxt-trail" d="M6 44 C16 40 18 34 26 32" stroke="#a9c8f7" strokeWidth="2" strokeDasharray="3 4" fill="none" strokeLinecap="round" />
          <g className="nxt-fly">
            <path d="M22 30 L48 16 L38 42 L32 34 Z" fill="#2f7be5" />
            <path d="M32 34 L48 16 L30 31 Z" fill="#1d5fc0" />
            <path d="M32 34 L34 41 L36 36 Z" fill="#1d5fc0" />
          </g>
        </svg>
      );
    case 'delete':
      return (
        <svg {...common}>
          <g className="nxt-lid" style={{ transformOrigin: '18px 18px' }}>
            <rect x="16" y="16" width="24" height="4" rx="2" fill="#7a7a8c" /><rect x="24" y="12" width="8" height="4" rx="1.5" fill="#7a7a8c" />
          </g>
          <path d="M18 22 H38 L36 44 a3 3 0 0 1 -3 3 H23 a3 3 0 0 1 -3 -3 Z" fill="#a3a3b5" />
          <path d="M24 27 V42 M28 27 V42 M32 27 V42" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'loading':
      return (
        <svg {...common}>
          <circle cx="28" cy="28" r="14" fill="none" stroke="#e3efff" strokeWidth="4" />
          <circle className="nxt-spin" cx="28" cy="28" r="14" fill="none" stroke="#2f7be5" strokeWidth="4" strokeLinecap="round" strokeDasharray="30 60" style={{ transformOrigin: '28px 28px' }} />
        </svg>
      );
    default: // save, copy, cancel, sparkle
      return (
        <svg {...common}>
          {[[12, 14, 3], [44, 16, 2.5], [42, 42, 3]].map(([x, y, r], i) => (
            <path key={i} className="nxt-twinkle" style={{ animationDelay: `${i * 0.3}s` }}
              d={`M${x} ${y - r * 2} L${x + r * .6} ${y - r * .6} L${x + r * 2} ${y} L${x + r * .6} ${y + r * .6} L${x} ${y + r * 2} L${x - r * .6} ${y + r * .6} L${x - r * 2} ${y} L${x - r * .6} ${y - r * .6} Z`} fill={c.b} />
          ))}
          <g className="nxt-stamp" style={{ transformOrigin: '28px 28px' }}>
            <rect x="15" y="15" width="26" height="26" rx="8" fill={c.bar} />
            <path className="nxt-draw" d="M21.5 28.5 L26 33 L34.5 24" stroke="#fff" strokeWidth="3.3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </svg>
      );
  }
}

export default function StoryToast({ t }) {
  const text = String(typeof t.message === 'string' ? t.message : '') ;
  const picked = pick(t, text);
  const greeting = picked.key === 'checkin' && t.type !== 'error' ? checkinGreeting(text) : null;
  const s = greeting ? { ...picked, title: greeting.title } : picked;
  const c = TONES[s.tone];
  const body = greeting ? greeting.body : resolveValue(t.message, t);
  const showBody = !(typeof body === 'string' && body.replace(/[!.✓\s]/g, '').toLowerCase() === s.title.replace(/[—’'!.\s]/g, '').toLowerCase());
  const celebrate = t.type !== 'loading' && t.type !== 'error';
  const [anchor] = useState(recentAnchor); // decided once, when the toast appears

  useEffect(() => {
    liveAnchored.forEach((id) => { if (id !== t.id) toast.dismiss(id); });
    liveAnchored.add(t.id);
    return () => { liveAnchored.delete(t.id); };
  }, [t.id]);

  const vars = { '--nxt-a': c.a, '--nxt-b': c.b, '--nxt-ink': c.ink, '--nxt-bar': c.bar };
  const card = (
    <div role={t.type === 'error' ? 'alert' : 'status'} aria-live={t.type === 'error' ? 'assertive' : 'polite'}
      className={`nxt-toast nxt-k-${s.key} ${anchor ? (t.visible ? 'nxt-pin' : 'nxt-pout') : (t.visible ? 'nxt-in' : 'nxt-out')}`}
      style={anchor ? { width: CARD_W } : vars}>
      <span className="nxt-artwrap">
        {celebrate && <span className="nxt-ring" aria-hidden="true" />}
        <span className="nxt-art"><Art k={s.key} tone={s.tone} /></span>
        {celebrate && (
          <span className="nxt-burst" aria-hidden="true">
            {[0, 45, 90, 135, 180, 225, 270, 315].map((a, i) => <i key={a} style={{ '--r': `${a}deg`, '--d': `${0.12 + (i % 3) * 0.05}s` }} />)}
          </span>
        )}
      </span>
      <span className="nxt-text">
        <span className="nxt-title">{s.title}</span>
        {showBody ? <span className="nxt-body">{body}</span> : s.sub && <span className="nxt-body nxt-sub">{s.sub}</span>}
      </span>
      {t.type !== 'loading' && (
        <button type="button" className="nxt-close" onClick={() => toast.dismiss(t.id)} aria-label="Dismiss notification"><X size={14} /></button>
      )}
      {t.type !== 'loading' && Number.isFinite(t.duration) && (
        <span className="nxt-timer" style={{ animationDuration: `${t.duration}ms` }} />
      )}
    </div>
  );

  if (typeof document === 'undefined') return card;

  const r = anchor?.rect;
  const pos = anchor
    ? { left: anchor.left, ...(anchor.dir === 'up' ? { bottom: anchor.bottom } : { top: anchor.top }) }
    : { right: 24, top: 78 };
  return createPortal(
    <>
      {/* a ring that ripples out from the control you pressed, so the eye lands on the message */}
      {r && t.visible && t.type !== 'loading' && (
        <span className="nxt-halo" aria-hidden="true"
          style={{ ...vars, left: r.left - 5, top: r.top - 5, width: r.width + 10, height: r.height + 10, borderRadius: Math.min(r.height / 2 + 5, 999) }} />
      )}
      <div className={`nxt-anchor ${anchor ? `nxt-${anchor.dir}` : 'nxt-free'}`}
        style={{ ...vars, ...pos, '--nxt-ax': anchor ? `${anchor.arrow}px` : '50%', '--nxt-dy': anchor?.dir === 'down' ? '-18px' : '18px' }}>
        {card}
        {anchor && <span className="nxt-arrow" aria-hidden="true" />}
      </div>
    </>,
    document.body,
  );
}
