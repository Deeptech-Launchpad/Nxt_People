import React, { useEffect, useState } from 'react';
import { PartyPopper, CalendarDays, Clock3 } from 'lucide-react';
import './LoginTeam.css';

/* ─────────────────────────────────────────────────────────────────────────
 *  Login side panel — clean white panel with a bright team photo
 *  (Unsplash License, see /auth-photo/credits.json), a headline, and two
 *  small cards with today's live, non-personal facts from /api/public/today.
 *  Decorative: aria-hidden.
 * ──────────────────────────────────────────────────────────────────────── */

const API = '/api/public/today';
const greet = (h) => (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening');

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

export default function AuthTeamPhoto() {
  const { now, today } = useLiveFacts();
  const [loaded, setLoaded] = useState(false);
  const day = today ? new Date(`${today.date}T00:00:00`) : now;
  const dayState = today ? (today.isWorkingDay ? 'Office open today' : today.closedBecause || 'Office closed') : now.toLocaleDateString('en-GB', { weekday: 'long' });

  return (
    <div className={`nxa-art lt ${loaded ? 'is-loaded' : ''}`} aria-hidden="true">
      <div className="lt-photo">
        <img src="/auth-photo/team-india.jpg" alt="" onLoad={() => setLoaded(true)} draggable={false} />
        <div className="lt-chips">
          <div className="lt-chip" style={{ '--d': '.45s' }}>
            <span className="lt-cal"><small>{day.toLocaleDateString('en-GB', { month: 'short' })}</small><b>{day.getDate()}</b></span>
            <span className="lt-chip-txt"><b>{day.toLocaleDateString('en-GB', { weekday: 'long' })}</b><small><CalendarDays size={11} /> {dayState}</small></span>
          </div>
          <div className="lt-chip" style={{ '--d': '.6s' }}>
            <span className="lt-ico"><Clock3 size={15} /></span>
            <span className="lt-chip-txt"><b className="tabular-nums">{now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</b><small>{greet(now.getHours())}</small></span>
          </div>
        </div>
      </div>

      <div className="lt-copy">
        <span className="lt-eyebrow"><i /> AltiusNxt People</span>
        <h2>Where great work begins every day.</h2>
        <p>Attendance, leave and your whole team, in one calm place.</p>
        {today?.nextHoliday && (
          <span className="lt-hol">
            <PartyPopper size={13} />
            <b>{today.nextHoliday.name.trim()}</b>
            <em>{today.nextHoliday.daysAway === 1 ? 'tomorrow' : `in ${today.nextHoliday.daysAway} days`}</em>
          </span>
        )}
      </div>
    </div>
  );
}
