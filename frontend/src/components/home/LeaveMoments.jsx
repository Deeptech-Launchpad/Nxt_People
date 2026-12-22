import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../utils/api';
import './leaveMoments.css';

/* Phase 3 of the leave journey, all on Home and all from GET /leaves/my:
 *
 *   • BreakChip      "🌴 Your break starts in 3 days", a chip on the banner
 *   • ApprovedStamp  the first time you see a leave approved, an APPROVED
 *                    stamp thuds onto its pass (once per leave)
 *   • WelcomeBack    first working day after a leave, a warm hello (once per leave)
 *
 * What has been shown is remembered per person in localStorage, so a moment
 * never repeats. Permission (a few hours) never counts as a "break". */

const todayYmd = () => new Date().toLocaleDateString('en-CA');
const toDate = (ymd) => new Date(`${String(ymd).slice(0, 10)}T00:00:00`);
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
const short = (ymd) => toDate(ymd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const weekday = (ymd) => toDate(ymd).toLocaleDateString('en-GB', { weekday: 'short' });
const isBreak = (l) => l && !/permission/i.test(String(l.leaveType || ''));
const typeName = (code) => {
  const c = String(code || '').replace(/[_-]+/g, ' ').trim();
  if (!c) return 'Leave';
  const t = c.replace(/\b\w/g, m => m.toUpperCase());
  return /leave|off|lop/i.test(t) ? t : `${t} leave`;
};
const daysLabel = (l) => {
  const n = Number(l.totalDays) || (daysBetween(l.startDate, l.endDate || l.startDate) + 1);
  return l.isHalfDay ? 'Half day' : `${n} day${n === 1 ? '' : 's'}`;
};

function useSeen(user, kind) {
  const key = `nxt.${kind}.${user?._id || user?.id || user?.email || 'me'}`;
  const read = () => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  const write = (ids) => { try { localStorage.setItem(key, JSON.stringify(ids.slice(-200))); } catch { /* private mode */ } };
  return { read, write };
}

/** The person's own leaves, fetched once for the banner. */
export function useMyLeaves() {
  const [leaves, setLeaves] = useState(null);
  useEffect(() => {
    let live = true;
    api.get('/leaves/my', { params: { limit: 100 } })
      .then(r => live && setLeaves(r.data.data || []))
      .catch(() => live && setLeaves([]));
    return () => { live = false; };
  }, []);
  return leaves;
}

/* ── Countdown chip ──────────────────────────────────────────────────────── */

/** The next break within two weeks: approved first; a pending one says so. */
export function BreakChip({ leaves }) {
  const next = useMemo(() => {
    const t = todayYmd();
    return (leaves || [])
      .filter(l => isBreak(l) && ['approved', 'pending'].includes(l.status))
      .filter(l => String(l.startDate).slice(0, 10) > t && daysBetween(t, l.startDate) <= 14)
      .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))[0] || null;
  }, [leaves]);
  if (!next) return null;
  const n = daysBetween(todayYmd(), next.startDate);
  const when = n === 1 ? 'tomorrow' : `in ${n} days`;
  return (
    <span className={`lm-chip ${next.status === 'pending' ? 'is-pending' : ''}`}
      title={`${typeName(next.leaveType)} · ${short(next.startDate)}${next.endDate && next.endDate !== next.startDate ? ` – ${short(next.endDate)}` : ''}`}>
      <i aria-hidden="true">🌴</i>
      Your break starts {when}
      {next.status === 'pending' && <em>· awaiting approval</em>}
      {n <= 7 && (
        <b className="lm-chip-dots" aria-hidden="true">
          {Array.from({ length: n }, (_, i) => <u key={i} style={{ '--i': i }} />)}
        </b>
      )}
    </span>
  );
}

/* ── Approved stamp + Welcome back ───────────────────────────────────────── */

function Confetti({ n = 26 }) {
  const bits = useMemo(() => Array.from({ length: n }, (_, i) => ({
    x: Math.round(Math.random() * 100), d: Math.random() * 0.5, r: Math.round(Math.random() * 360),
    c: ['#2f8f4e', '#5b3fd0', '#f5a623', '#e35d8f', '#2a9fd6'][i % 5], s: 5 + Math.round(Math.random() * 4),
  })), [n]);
  return (
    <span className="lm-confetti" aria-hidden="true">
      {bits.map((b, i) => (
        <i key={i} style={{ left: `${b.x}%`, background: b.c, width: b.s, height: b.s * 1.6, '--r': `${b.r}deg`, animationDelay: `${0.75 + b.d}s` }} />
      ))}
    </span>
  );
}

function ApprovedStamp({ leave, more, user, onClose }) {
  const approver = leave.approvedBy?.firstName
    ? `${leave.approvedBy.firstName} ${leave.approvedBy.lastName || ''}`.trim()
    : leave.reportingManager?.firstName ? `${leave.reportingManager.firstName} ${leave.reportingManager.lastName || ''}`.trim() : null;
  const n = daysBetween(todayYmd(), leave.startDate);
  const soon = n > 0 ? (n === 1 ? 'It starts tomorrow 🎒' : `It starts in ${n} days, time to plan something nice 🌤️`)
    : n === 0 ? 'It starts today. Enjoy every bit of it ✨' : 'All set on your record.';
  return (
    <div className="lm-card lm-approved" role="dialog" aria-modal="true" aria-label="Leave approved">
      <Confetti />
      <p className="lm-kicker">Good news{user?.firstName ? `, ${user.firstName}` : ''}!</p>
      <h2 className="lm-title">Your leave is approved</h2>

      <div className="lm-pass">
        <div className="lm-pass-band">
          <span>{typeName(leave.leaveType)}</span>
          <span>{daysLabel(leave)}</span>
        </div>
        <div className="lm-pass-dates">
          <div><small>{weekday(leave.startDate)}</small><b>{short(leave.startDate)}</b></div>
          <span className="lm-pass-arrow" aria-hidden="true">→</span>
          <div><small>{weekday(leave.endDate || leave.startDate)}</small><b>{short(leave.endDate || leave.startDate)}</b></div>
        </div>
        {approver && <p className="lm-pass-by">Approved by <b>{approver}</b></p>}
        <span className="lm-stamp" aria-hidden="true">
          <span className="lm-stamp-in">APPROVED<small>{short(todayYmd())}</small></span>
        </span>
        <span className="lm-ink" aria-hidden="true" />
      </div>

      <p className="lm-line">{soon}</p>
      {more > 0 && <p className="lm-more">+{more} more request{more > 1 ? 's' : ''} approved too</p>}
      <button className="lm-btn" onClick={onClose} autoFocus>Yay, thanks!</button>
    </div>
  );
}

function WelcomeBack({ leave, user, onClose }) {
  const n = Number(leave.totalDays) || (daysBetween(leave.startDate, leave.endDate || leave.startDate) + 1);
  const h = new Date().getHours();
  const lines = [
    'Hope you came back rested and recharged.',
    'Missed having you around. Take it one step at a time today.',
    'Fresh start, fresh energy. Ease in at your own pace.',
  ];
  const line = lines[toDate(leave.endDate || leave.startDate).getDate() % lines.length];
  return (
    <div className="lm-card lm-welcome" role="dialog" aria-modal="true" aria-label="Welcome back">
      <span className="lm-sun" aria-hidden="true"><i /></span>
      <span className="lm-wave" aria-hidden="true">👋</span>
      <p className="lm-kicker">{h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}</p>
      <h2 className="lm-title">Welcome back{user?.firstName ? `, ${user.firstName}` : ''}!</h2>
      <p className="lm-line">{line}</p>
      <div className="lm-away">
        <span><b>{leave.isHalfDay ? '½' : n}</b><small>day{n === 1 && !leave.isHalfDay ? '' : 's'} away</small></span>
        <span><b>{short(leave.startDate)}</b><small>to {short(leave.endDate || leave.startDate)}</small></span>
        <span><b>✓</b><small>all on record</small></span>
      </div>
      <button className="lm-btn" onClick={onClose} autoFocus>Let’s go</button>
    </div>
  );
}

/** Shows at most one moment at a time: the stamp first, then Welcome back. */
export function LeaveMoments({ user, leaves }) {
  const stampSeen = useSeen(user, 'approvedSeen');
  const welcomeSeen = useSeen(user, 'welcomedBack');
  const [queue, setQueue] = useState([]);

  useEffect(() => {
    if (!leaves || !user) return;
    const t = todayYmd();
    const out = [];

    // ── approvals not seen yet. On the very first visit, past leaves count as
    //    seen already (no flood of old news); only upcoming ones are shown.
    const approved = leaves.filter(l => isBreak(l) && l.status === 'approved');
    let seen = stampSeen.read();
    if (!Array.isArray(seen)) {
      seen = approved.filter(l => String(l.endDate || l.startDate).slice(0, 10) < t).map(l => l._id);
      stampSeen.write(seen);
    }
    const fresh = approved.filter(l => !seen.includes(l._id) && String(l.endDate || l.startDate).slice(0, 10) >= t)
      .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)));
    if (fresh.length) out.push({ kind: 'stamp', leave: fresh[0], more: fresh.length - 1, ids: fresh.map(l => l._id) });

    // ── welcome back: a leave that ended within the last 4 days, with only a
    //    weekend between its end and today (so today is the first day back)
    const welcomed = welcomeSeen.read() || [];
    const back = approved.filter(l => {
      const end = String(l.endDate || l.startDate).slice(0, 10);
      const gap = daysBetween(end, t);
      if (gap < 1 || gap > 4 || welcomed.includes(l._id)) return false;
      for (let i = 1; i < gap; i++) {
        const d = toDate(end); d.setDate(d.getDate() + i);
        if (d.getDay() !== 0 && d.getDay() !== 6) return false;
      }
      return true;
    }).sort((a, b) => String(b.endDate).localeCompare(String(a.endDate)))[0];
    const todayOff = [0, 6].includes(new Date().getDay());
    if (back && !todayOff) out.push({ kind: 'welcome', leave: back });

    setQueue(out);
  }, [leaves, user]); // eslint-disable-line react-hooks/exhaustive-deps

  const cur = queue[0];
  const close = () => {
    if (cur.kind === 'stamp') stampSeen.write([...(stampSeen.read() || []), ...cur.ids]);
    else welcomeSeen.write([...(welcomeSeen.read() || []), cur.leave._id]);
    setQueue(q => q.slice(1));
  };
  useEffect(() => {
    if (!cur) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // re-bound with each moment so `close` sees the current one

  if (!cur || typeof document === 'undefined') return null;
  return createPortal(
    <div className="lm-overlay" key={`${cur.kind}-${cur.leave._id}`} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      {cur.kind === 'stamp'
        ? <ApprovedStamp leave={cur.leave} more={cur.more} user={user} onClose={close} />
        : <WelcomeBack leave={cur.leave} user={user} onClose={close} />}
    </div>,
    document.body,
  );
}
