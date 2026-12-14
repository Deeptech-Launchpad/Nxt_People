import React, { useEffect, useRef, useState } from 'react';
import { PartyPopper, CalendarDays, Clock3 } from 'lucide-react';
import './LoginPhoto.css';

const API = '/api/public/today';
const greet = (h) => (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening');

/* Live facts: the clock ticks every second; today's calendar facts come from
 * the public endpoint (no login, no personal data). */
function useLiveFacts() {
  const [now, setNow] = useState(() => new Date());
  const [today, setToday] = useState(null);
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    let alive = true;
    fetch(API).then(r => (r.ok ? r.json() : null)).then(j => alive && j?.data && setToday(j.data)).catch(() => {});
    return () => { alive = false; };
  }, []);
  return { now, today };
}

/* ─────────────────────────────────────────────────────────────────────────
 *  Login side panel — a real photograph of people at work (free licence,
 *  see /auth-photo/credits.json) with a slow zoom, a soft brand-colour wash, one
 *  headline and two small glass cards with today's live facts.
 *  Decorative: aria-hidden, still for prefers-reduced-motion.
 * ──────────────────────────────────────────────────────────────────────── */
export default function AuthIllustration() {
  const ref = useRef(null);
  const { now, today } = useLiveFacts();
  const [loaded, setLoaded] = useState(false);
  const day = today ? new Date(`${today.date}T00:00:00`) : now;
  const dayState = today ? (today.isWorkingDay ? 'Working day' : today.closedBecause || 'Office closed') : now.toLocaleDateString('en-GB', { weekday: 'long' });
  const onMove = (e) => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
    el.style.setProperty('--my', ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
  };
  const onLeave = () => { ref.current?.style.setProperty('--mx', 0); ref.current?.style.setProperty('--my', 0); };

  return (
    <div className={`nxa-art lp-art ${loaded ? 'is-loaded' : ''}`} ref={ref} onMouseMove={onMove} onMouseLeave={onLeave} aria-hidden="true">
      <div className="lp-photo">
        <img src="/auth-photo/office.jpg" alt="" onLoad={() => setLoaded(true)} draggable={false} />
      </div>

      <div className="lp-chips">
        <div className="lp-chip" style={{ '--d': '.5s' }}>
          <span className="lp-chip-ico lp-cal"><small>{day.toLocaleDateString('en-GB', { month: 'short' })}</small><b>{day.getDate()}</b></span>
          <span><b>{day.toLocaleDateString('en-GB', { weekday: 'long' })}</b><small><CalendarDays size={10} /> {dayState}</small></span>
        </div>
        <div className="lp-chip" style={{ '--d': '.7s' }}>
          <span className="lp-chip-ico" style={{ background: 'rgba(255,255,255,.22)' }}><Clock3 size={15} /></span>
          <span><b className="tabular-nums">{now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</b><small>{greet(now.getHours())}</small></span>
        </div>
      </div>

      <div className="lp-copy">
        <span className="lp-eyebrow"><i /> AltiusNxt People</span>
        <h2>Where great work<br />begins every day.</h2>
        <p>Attendance, leave and your whole team — in one calm place.</p>
        {today?.nextHoliday && (
          <span className="lp-hol">
            <PartyPopper size={13} />
            <b>{today.nextHoliday.name}</b>
            <em>{today.nextHoliday.daysAway === 1 ? 'tomorrow' : `in ${today.nextHoliday.daysAway} days`}</em>
          </span>
        )}
      </div>
    </div>
  );
}
