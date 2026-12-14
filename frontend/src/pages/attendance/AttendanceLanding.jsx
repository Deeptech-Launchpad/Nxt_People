import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CalendarCheck, Clock, MapPin, Briefcase, Repeat, Users, LogIn, LogOut,
  Inbox, ArrowRight, TrendingUp, ChevronRight,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAttendance } from '../../context/AttendanceContext';
import { isApprover } from '../../utils/roles';
import { useFormat } from '../../utils/datetime';
import api from '../../utils/api';
import './attendance.css';

const todayStr = () => new Date().toLocaleDateString('en-CA');
const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const fmtShort = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

const REQ_STATUS = {
  pending:   { label: 'Pending',   bg: '#fdf4e3', fg: '#a06a0a' },
  approved:  { label: 'Approved',  bg: '#e8f5ec', fg: '#2f8f4e' },
  rejected:  { label: 'Rejected',  bg: '#fdecec', fg: '#c43b3b' },
  cancelled: { label: 'Cancelled', bg: '#f1f1f5', fg: '#6b6b7b' },
};

export default function AttendanceLanding() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const att = useAttendance();
  const fmt = useFormat();

  const [methods, setMethods] = useState({ regularization: true, onDuty: true });
  const [regs, setRegs] = useState(null);         // real regularizations, null = loading
  const [ods, setOds] = useState(null);           // real on-duty requests
  const [queue, setQueue] = useState(null);       // approver's own pending decisions
  const [monthRecs, setMonthRecs] = useState(null); // {date: attendanceRecord} across cur+prev month
  const [curMonth, setCurMonth] = useState(null);   // raw current-month records, for "This month"
  const [team, setTeam] = useState(null);          // approver-only {in,out,onLeave,yetToCheckIn}

  useEffect(() => {
    let cancelled = false;
    api.get('/attendance-config/methods').then(r => { if (!cancelled && r.data?.data) setMethods(r.data.data); }).catch(() => {});

    Promise.all([
      api.get('/regularizations/my').catch(() => null),
      api.get('/on-duty/my').catch(() => null),
    ]).then(([reg, od]) => {
      if (cancelled) return;
      setRegs(reg ? (reg.data.data || []) : []);
      setOds(od ? (od.data.data || []) : []);
    });

    if (isApprover(user?.role)) {
      api.get('/approvals/pending').then(r => {
        if (cancelled) return;
        const d = r.data?.data || {};
        const n = ['regularizations', 'onDuty', 'wfhRequests'].reduce((s, k) => s + (d[k] || []).filter(x => x.status === 'pending' && x.canAct).length, 0);
        setQueue(n);
      }).catch(() => cancelled || setQueue(null));

      api.get('/team/space').then(r => { if (!cancelled) setTeam(r.data?.data?.teamAvailability || null); })
        .catch(() => cancelled || setTeam(null));
    }

    // The week bars run Sun–Sat (same window as Time Tracker), which can
    // span two calendar months — fetch both rather than let early-week days
    // silently read as zero hours. /attendance/my's `month` is 0-indexed
    // (the route does `new Date(y, m, 1)` directly) — matching that here,
    // not the 1-indexed calendar month, is what keeps "cur" actually the
    // current month instead of next month.
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth();
    const py = m === 0 ? y - 1 : y, pm = m === 0 ? 11 : m - 1;
    Promise.all([
      api.get('/attendance/my', { params: { month: m, year: y } }).catch(() => null),
      api.get('/attendance/my', { params: { month: pm, year: py } }).catch(() => null),
    ]).then(([curR, prevR]) => {
      if (cancelled) return;
      const cur = curR?.data?.data || [];
      const prev = prevR?.data?.data || [];
      const byDate = {};
      [...prev, ...cur].forEach(rec => { byDate[rec.date] = rec; });
      setMonthRecs(byDate);
      setCurMonth(cur);
    });

    return () => { cancelled = true; };
  }, [user?.role]);

  const checkedIn = att?.isCheckedIn;
  const checkedOut = att?.isCheckedOut;
  const checkInTime = att?.record?.checkIn ? fmt.instant(att.record.checkIn) : '';

  // ── This week, as real bars ──
  const now = new Date();
  const sun = new Date(now); sun.setDate(now.getDate() - now.getDay());
  const week = monthRecs && Array.from({ length: 7 }, (_, i) => {
    const d = new Date(sun); d.setDate(sun.getDate() + i);
    const ds = d.toLocaleDateString('en-CA');
    const rec = monthRecs[ds];
    return {
      date: ds,
      hours: rec?.workingHours ? Number(rec.workingHours) : 0,
      late: !!rec?.lateMinutes && Number(rec.lateMinutes) > 0,
      isToday: ds === todayStr(),
      isFuture: d > now,
    };
  });
  const weekTotal = week ? week.reduce((s, d) => s + d.hours, 0) : 0;
  const maxH = week ? Math.max(1, ...week.map(d => d.hours)) : 1;

  // ── This month, real present/late counts ──
  // Matches the "This week" bars: a day counts as present once it has
  // worked hours, whether from a punch or an approved on-duty/regularization
  // that backfilled workingHours without a raw checkIn.
  const presentDays = curMonth ? curMonth.filter(r => Number(r.workingHours) > 0).length : null;
  const lateDays = curMonth ? curMonth.filter(r => Number(r.lateMinutes) > 0).length : null;

  // ── My requests, a real merged list ──
  const requests = (regs !== null && ods !== null) ? [
    ...(methods.regularization !== false ? regs.map(r => ({
      id: `r-${r._id}`, kind: 'Regularization', icoCls: 'at-ico-amber',
      date: r.date, label: fmtShort(r.date), sub: r.reason || r.description || 'No reason given', status: r.status,
    })) : []),
    ...(methods.onDuty !== false ? ods.map(o => ({
      id: `o-${o._id}`, kind: 'On Duty', icoCls: 'at-ico-purple',
      date: o.startDate, label: o.startDate === o.endDate ? fmtShort(o.startDate) : `${fmtShort(o.startDate)} – ${fmtShort(o.endDate)}`,
      sub: o.reason || 'No reason given', status: o.status,
    })) : []),
  ].sort((a, b) => new Date(b.date) - new Date(a.date)) : null;
  const recentRequests = requests ? requests.slice(0, 6) : null;
  const pendingCount = requests ? requests.filter(r => r.status === 'pending').length : 0;

  const approver = isApprover(user?.role);

  return (
    <div className="at-page">
      {/* ── Hero ── */}
      <section className="at-hero">
        <div className="at-hero-l">
          <span className="at-eyebrow"><CalendarCheck size={12} /> Attendance</span>
          <h1>{checkedIn ? <>You're <em>checked in</em></> : checkedOut ? <>Today is <em>done</em></> : <>Ready to <em>check in</em></>}</h1>
          <p>
            {checkedIn ? `In since ${checkInTime} · tracking your hours for today.`
              : checkedOut ? `You worked ${att.record?.workingHours ? Number(att.record.workingHours).toFixed(1) : '0'}h today. See you tomorrow.`
              : 'Mark your attendance, and manage regularizations, on duty and location history — all in one place.'}
          </p>
        </div>
        <div className="at-hero-orbit" aria-hidden="true">
          <span className="at-orb at-orb-1"><Clock size={18} /></span>
          <span className="at-orb at-orb-2"><MapPin size={16} /></span>
          <span className="at-orb at-orb-3"><Briefcase size={16} /></span>
        </div>
        <div className="at-dial">
          <svg viewBox="0 0 120 120" className={checkedIn ? 'is-live' : ''}>
            <circle cx="60" cy="60" r="52" className="at-dial-bg" />
            {(checkedIn || checkedOut) && (
              <circle cx="60" cy="60" r="52" className={`at-dial-fg ${checkedOut ? 'is-done' : ''}`}
                style={{ strokeDashoffset: 326.7 - 326.7 * Math.min(1, (att?.elapsed || 0) / (8 * 3600)) }} />
            )}
          </svg>
          <div className="at-dial-in">
            <b>{checkedIn ? att.timerDisplay : checkedOut ? `${att.record?.workingHours ? Number(att.record.workingHours).toFixed(1) : '0'}h` : '—'}</b>
            <small>{checkedIn ? 'elapsed' : checkedOut ? 'today' : 'idle'}</small>
          </div>
        </div>
        {!checkedOut ? (
          <button type="button" disabled={att?.actionLoading} className={`at-cta ${checkedIn ? 'is-stop' : ''}`}
            onClick={() => (checkedIn ? att.checkOut('Office') : att.checkIn('Office'))}>
            {att?.actionLoading ? <span className="at-spin" /> : checkedIn ? <LogOut size={15} /> : <LogIn size={15} />}
            {checkedIn ? 'Check out' : 'Check in now'}
          </button>
        ) : (
          <span className="at-done-badge"><CalendarCheck size={15} /> Checked out</span>
        )}
      </section>

      {/* ── Body: asymmetric workspace, not a menu ── */}
      <div className="at-body">
        <div className="at-main">
          {/* This week, as real bars */}
          <section className="at-card">
            <header className="at-card-h">
              <span className="at-card-ico at-ico-blue"><TrendingUp size={14} /></span>
              <h2>This week</h2>
              <span className="at-card-h-sub">{weekTotal.toFixed(1)}h total</span>
            </header>
            {week === null ? <div className="at-sk" style={{ height: 140 }} /> : (
              <div className="at-bars-wrap">
                <div className="at-goal"><i /><small>8h / day</small></div>
                <div className="at-bars">
                  {week.map((d, i) => (
                    <div key={d.date} className={`at-bar-col ${d.isToday ? 'is-today' : ''} ${d.isFuture ? 'is-future' : ''} ${d.late ? 'is-late' : ''}`} style={{ '--i': i }}>
                      <span className="at-bar-track">
                        {d.hours > 0 && <span className="at-bar-fill" style={{ height: `${Math.max(6, (d.hours / maxH) * 100)}%` }} />}
                      </span>
                      <small>{DOW[new Date(d.date + 'T00:00:00').getDay()]}</small>
                      <b>{d.hours > 0 ? d.hours.toFixed(1) : '—'}</b>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <button className="at-link at-link-foot" onClick={() => navigate('/attendance/my')}>View full history <ArrowRight size={12} /></button>
          </section>

          {/* My requests — a real merged list, or a real empty state */}
          <section className="at-card">
            <header className="at-card-h">
              <span className="at-card-ico at-ico-amber"><Inbox size={14} /></span>
              <h2>My requests</h2>
              {pendingCount > 0 && <span className="at-pill" style={{ background: REQ_STATUS.pending.bg, color: REQ_STATUS.pending.fg }}>{pendingCount} pending</span>}
            </header>
            {recentRequests === null ? <div className="at-sk" style={{ height: 90 }} /> : recentRequests.length === 0 ? (
              <div className="at-empty">
                <span className="at-float-ico at-float-ico-lg"><Inbox size={26} /></span>
                <b>Nothing to show</b>
                <p>Regularizations and on duty requests you raise will show up here.</p>
              </div>
            ) : (
              <ul className="at-rows">
                {recentRequests.map((r, i) => {
                  const st = REQ_STATUS[r.status] || REQ_STATUS.pending;
                  return (
                    <li key={r.id} style={{ '--i': i }}>
                      <span className={`at-card-ico ${r.icoCls}`}>{r.kind === 'Regularization' ? <Clock size={13} /> : <Briefcase size={13} />}</span>
                      <span className="min-w-0 flex-1">
                        <b>{r.kind} · {r.label}</b>
                        <small>{r.sub}</small>
                      </span>
                      <span className="at-tag" style={{ background: st.bg, color: st.fg }}>{st.label}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            <div style={{ display: 'flex', gap: 14, marginTop: 4 }}>
              {methods.regularization !== false && <button className="at-link" onClick={() => navigate('/attendance/regularization')}>Regularization <ArrowRight size={12} /></button>}
              {methods.onDuty !== false && <button className="at-link" onClick={() => navigate('/attendance/on-duty')}>On Duty <ArrowRight size={12} /></button>}
            </div>
          </section>
        </div>

        <aside className="at-side">
          {/* Team today — approver only, real counts */}
          {approver && (
            <section className="at-card">
              <header className="at-card-h">
                <span className="at-card-ico at-ico-indigo"><Users size={14} /></span>
                <h2>Team today</h2>
                {queue != null && queue > 0 && <span className="at-pill" style={{ background: REQ_STATUS.pending.bg, color: REQ_STATUS.pending.fg }}>{queue} waiting</span>}
              </header>
              {team === null ? <div className="at-sk" style={{ height: 90 }} /> : (
                <div className="at-stats">
                  <div className="at-stat"><span className="at-dot" style={{ background: '#2f8f4e' }} /><span>In</span><b>{team.in}</b></div>
                  <div className="at-stat"><span className="at-dot" style={{ background: '#6b6b7b' }} /><span>Out</span><b>{team.out}</b></div>
                  <div className="at-stat"><span className="at-dot" style={{ background: '#a06a0a' }} /><span>On leave</span><b>{team.onLeave}</b></div>
                  <div className="at-stat"><span className="at-dot" style={{ background: '#c43b3b' }} /><span>Yet to check in</span><b>{team.yetToCheckIn}</b></div>
                </div>
              )}
              <button className="at-link at-link-foot" onClick={() => navigate('/attendance/team')}>Open Team <ArrowRight size={12} /></button>
            </section>
          )}

          {/* This month — real present/late counts */}
          <section className="at-card">
            <header className="at-card-h">
              <span className="at-card-ico at-ico-green"><CalendarCheck size={14} /></span>
              <h2>This month</h2>
            </header>
            {presentDays === null ? <div className="at-sk" style={{ height: 60 }} /> : (
              <div className="at-stats">
                <div className="at-stat"><span className="at-dot" style={{ background: '#1f8f7a' }} /><span>Present days</span><b>{presentDays}</b></div>
                <div className="at-stat"><span className="at-dot" style={{ background: '#a06a0a' }} /><span>Late days</span><b>{lateDays}</b></div>
              </div>
            )}
          </section>

          {/* Shift Change / Location History — secondary utilities */}
          <div>
            <button className="at-stub" onClick={() => navigate('/shift-change')}>
              <Repeat size={14} /> Shift Change <ChevronRight size={14} className="at-stub-arrow" />
            </button>
            <button className="at-stub" onClick={() => navigate('/attendance/location')}>
              <MapPin size={14} /> Location History <ChevronRight size={14} className="at-stub-arrow" />
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
