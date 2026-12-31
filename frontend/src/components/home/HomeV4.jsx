import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight, Play, Square, Timer, Leaf, Clock3, Heart, CalendarDays, Users, Building2, Home as HomeIcon,
  ChevronDown, PartyPopper, Check, X, Hourglass, MessageSquare, ChevronLeft, ChevronRight, ImagePlus, Camera, Coffee, Sparkles,
} from 'lucide-react';
import { quoteForToday } from './dailyQuote';
import { isVideoCover } from '../CoverImagePicker';
import { useMyLeaves, BreakChip, LeaveMoments } from './LeaveMoments';
import api from '../../utils/api';
import CountUp from './CountUp';
import useWorkRules, { clock as fmtClock } from './useWorkRules';
import { TYPES, toItem, REQUEST_SOURCES } from '../requests/requestItems';
import { leaveChipText } from '../../pages/moreservices/shift/shiftGrid';
import { useLocaleFormat } from '../../utils/datetime';
import './HomeV4.css';

/* ─────────────────────────────────────────────────────────────────────────
 *  Home, "studio" layout — every number on it is the person's own data:
 *    header        greeting + four progress pills + three big figures
 *    row 1         profile · hours this week · time tracker · leave split
 *    row 2         about me (accordion) · this week's calendar · my requests
 * ──────────────────────────────────────────────────────────────────────── */

const pct = (a, b) => (b > 0 ? Math.max(0, Math.min(100, Math.round((a / b) * 100))) : 0);
const fmtH = (h) => `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, '0')}m`;

/* ── Header ──────────────────────────────────────────────────────────────── */
export function V4Header({ user, leaveCards, weekDays, shift, holidays, members, approver, stats }) {
  const casual = leaveCards.find(c => c.code === 'casual');
  const perm = leaveCards.find(c => c.code === 'permission');
  const casualUsed = casual?.granted ? pct(casual.granted - (casual.available || 0), casual.granted) : 0;
  const permUsed = perm?.monthlyLimit ? pct(perm.monthlyLimit - (perm.available || 0), perm.monthlyLimit) : 0;
  const worked = weekDays.reduce((t, d) => t + (Number(d.hours) || 0), 0);
  const workDays = weekDays.filter(d => !d.isHoliday && !d.isWeekend && d.tone !== 'off').length || 5;
  const expected = workDays * ((shift?.minutes || 510) / 60);
  const past = weekDays.filter(d => !d.isHoliday && d.tone !== 'off' && d.tone !== 'future' && !(d.isToday && d.tone === 'future'));
  const presentDays = past.filter(d => ['present', 'half', 'today', 'pending'].includes(d.tone)).length;
  const next = holidays[0];
  const daysTo = next ? Math.max(0, Math.round((new Date(String(next.date).slice(0, 10) + 'T00:00:00') - new Date(new Date().toDateString())) / 864e5)) : null;

  const pills = [
    { label: 'Casual leave used', v: casualUsed, cls: 'v4-pill-navy' },
    { label: 'Permission used', v: permUsed, cls: 'v4-pill-violet' },
    { label: 'Hours this week', v: pct(worked, expected), cls: 'v4-pill-hatch', grow: true },
    { label: 'Days present', v: pct(presentDays, past.length || 1), cls: 'v4-pill-line' },
  ];
  const figures = approver && stats
    ? [{ icon: Users, v: stats.totalEmployees, l: 'Employees' }, { icon: Check, v: stats.present, l: 'Present today' }, { icon: Leaf, v: stats.onLeave, l: 'On leave' }]
    : [{ icon: Leaf, v: casual?.available, l: 'Leave days left' }, { icon: PartyPopper, v: daysTo, l: next ? `Days to ${next.name.replace(/\s*\d{4}$/, '')}` : 'No holiday ahead' }, { icon: Users, v: members.length, l: 'In my team' }];

  return (
    <section className="v4-head">
      <div className="min-w-0 flex-1">
        <div className="v4-pills !mt-0">
          {pills.map((p, i) => (
            <div key={p.label} className={`v4-pillwrap ${p.grow ? 'flex-[2]' : 'flex-1'}`} style={{ '--i': i }}>
              <span className="v4-pill-label">{p.label}</span>
              <span className={`v4-pill ${p.cls}`}>
                <span className="v4-pill-fill" style={{ width: `${Math.max(p.v, 14)}%` }}><CountUp value={p.v} />%</span>
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="v4-figs">
        {figures.map((f, i) => (
          <div key={f.l} className="v4-fig" style={{ '--i': i }}>
            <span className="v4-fig-ico"><f.icon size={16} /></span>
            <span className="v4-fig-num"><CountUp value={f.v ?? '—'} /></span>
            <span className="v4-fig-l">{f.l}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ── Profile card ────────────────────────────────────────────────────────── */
export function V4Profile({ user, onOpen }) {
  const initials = `${user?.firstName?.[0] || ''}${user?.lastName?.[0] || ''}`.toUpperCase();
  const joined = user?.joiningDate || user?.dateOfJoining;
  return (
    <button onClick={onOpen} className="v4-card v4-profile" style={{ '--d': '60ms' }} aria-label="Open my profile">
      <span className="v4-orbit v4-orbit-1" /><span className="v4-orbit v4-orbit-2" />
      <span className="v4-avatar">
        {user?.photoUrl ? <img src={user.photoUrl} alt="" /> : <span>{initials}</span>}
      </span>
      <span className="v4-profile-foot">
        <span className="min-w-0">
          <span className="block text-[16px] font-semibold text-white truncate">{user?.firstName} {user?.lastName}</span>
          <span className="block text-[11.5px] text-white/75 truncate">{user?.designation || 'Employee'}</span>
        </span>
        <span className="v4-glass">
          <b>{user?.employeeId || '—'}</b>
          <small>{joined ? `Since ${new Date(joined).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}` : user?.department || 'Employee ID'}</small>
        </span>
      </span>
    </button>
  );
}

/* ── Hours this week (bar chart) ─────────────────────────────────────────── */
export function V4Hours({ weekDays, shift, onOpen }) {
  const hours = weekDays.map(d => Number(d.hours) || 0);
  const total = hours.reduce((a, b) => a + b, 0);
  const max = Math.max(9, ...hours);
  const workdays = weekDays.filter(d => d.tone !== 'off').length || 5;
  const target = workdays * ((shift?.minutes || 510) / 60);
  const peak = hours.indexOf(Math.max(...hours));
  const pastWork = weekDays.filter(d => d.tone !== 'off' && d.tone !== 'future').length;
  const presentDays = weekDays.filter(d => ['present', 'half', 'today', 'pending'].includes(d.tone)).length;
  return (
    <section className="v4-card" style={{ '--d': '120ms' }}>
      <div className="v4-card-head"><h3>Hours this week</h3><button onClick={onOpen} className="v4-go" aria-label="Open my attendance"><ArrowUpRight size={15} /></button></div>
      <p className="v4-big"><CountUp value={Math.round(total * 10) / 10} /><span>hrs worked</span></p>
      <p className="v4-sub"><Timer size={12} /> {pct(total, target)}% of {Math.round(target)}h expected
        <span className="mx-1 text-[#d0cfdc]">·</span>{presentDays} of {pastWork} days present</p>
      <div className="v4-bars">
        {[0, 3, 6, 9].reverse().map(y => <span key={y} className="v4-grid" style={{ bottom: `${(y / max) * 100}%` }}><i>{y}</i></span>)}
        {weekDays.map((d, i) => {
          const h = hours[i];
          const show = (d.isToday || i === peak) && h > 0;
          return (
            <span key={d.dateStr} className="v4-barcol" title={`${d.day} ${d.dateNum}: ${h ? fmtH(h) : d.label || 'no hours'}`}>
              <span className={`v4-bar ${d.isToday ? 'v4-bar-today' : ''} ${d.tone === 'off' ? 'v4-bar-off' : ''}`} style={{ height: `${Math.max(4, (h / max) * 100)}%`, animationDelay: `${i * 70}ms` }}>
                {show && <em>{fmtH(h)}</em>}
              </span>
              <span className="v4-barday">{d.day?.[0]}</span>
            </span>
          );
        })}
      </div>
    </section>
  );
}

/* ── Time tracker (dial) ─────────────────────────────────────────────────── */
export function V4Tracker({ att, shift, onOpen }) {
  const worked = (Number(att.hrs) || 0) + (Number(att.mins) || 0) / 60 + (Number(att.secs) || 0) / 3600;
  const target = (shift?.minutes || 510) / 60;
  const p = Math.min(1, worked / target);
  const R = 62, C = 2 * Math.PI * R;
  const state = att.isCheckedOut ? 'done' : att.isCheckedIn ? 'in' : 'idle';
  return (
    <section className="v4-card v4-tracker" style={{ '--d': '180ms' }}>
      <div className="v4-card-head"><h3>Time tracker</h3><button onClick={onOpen} className="v4-go" aria-label="Open check-in"><ArrowUpRight size={15} /></button></div>
      <div className="v4-dial">
        <svg viewBox="0 0 160 160">
          {Array.from({ length: 60 }).map((_, i) => (
            <line key={i} x1="80" y1="6" x2="80" y2={i % 5 ? 10 : 13} stroke={i / 60 <= p ? '#7c64e6' : '#dcdbe8'} strokeWidth={i % 5 ? 1.2 : 2} transform={`rotate(${i * 6} 80 80)`} />
          ))}
          <circle cx="80" cy="80" r={R} fill="none" stroke="#efedf9" strokeWidth="11" />
          <circle cx="80" cy="80" r={R} fill="none" stroke="url(#v4dial)" strokeWidth="11" strokeLinecap="round"
            strokeDasharray={C} strokeDashoffset={C * (1 - p)} transform="rotate(-90 80 80)" className="v4-dial-arc" />
          <defs><linearGradient id="v4dial" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#9b87f5" /><stop offset="1" stopColor="#5b3fd0" /></linearGradient></defs>
        </svg>
        <span className="v4-dial-mid">
          <b className="tabular-nums">{att.hrs}:{att.mins}<i className={state === 'in' ? 'v4-blink' : ''}>:{att.secs}</i></b>
          <small>{state === 'in' ? 'Working now' : state === 'done' ? 'Done for today' : 'Not started'}</small>
        </span>
      </div>
      <div className="v4-tracker-foot">
        <button onClick={att.onCheckIn} disabled={att.loading || state === 'in'} className="v4-round" title="Check in" aria-label="Check in"><Play size={14} /></button>
        <button onClick={att.onCheckOut} disabled={att.loading || state !== 'in'} className="v4-round" title="Check out" aria-label="Check out"><Square size={12} /></button>
        <span className="v4-shift">{shift?.time || ''}</span>
        <span className={`v4-round v4-round-dark ${state === 'in' ? 'v4-live' : ''}`} aria-hidden="true"><Clock3 size={14} /></span>
      </div>
    </section>
  );
}

/* ── Leave split (segmented) ─────────────────────────────────────────────── */
export function V4Leave({ leaveCards, onApply, onOpen }) {
  const casual = leaveCards.find(c => c.code === 'casual');
  const perm = leaveCards.find(c => c.code === 'permission');
  const comp = leaveCards.find(c => c.code === 'comp_off');
  const rows = [
    { k: 'casual', name: 'Casual leave', left: casual?.available, of: casual?.granted, unit: 'days', icon: Leaf, c: '#8fb62a', bg: '#eef6d6' },
    { k: 'permission', name: 'Permission', left: perm?.available, of: perm?.monthlyLimit, unit: 'h this month', icon: Clock3, c: '#3a2f86', bg: '#ecebf8' },
    { k: 'comp_off', name: 'Comp-off', left: comp?.available, of: null, unit: 'days', icon: Heart, c: '#1b7fa6', bg: '#e3f3fb', hint: 'Earned by working a holiday' },
  ];
  return (
    <section className="v4-card v4-lv" style={{ '--d': '240ms' }}>
      <div className="v4-card-head"><h3>Leave left</h3><button onClick={onOpen} className="v4-go" aria-label="Leave summary"><ArrowUpRight size={15} /></button></div>
      <ul className="v4-lv-list">
        {rows.map((r, i) => {
          const pctLeft = r.of ? Math.max(0, Math.min(1, (Number(r.left) || 0) / r.of)) : (r.left > 0 ? 1 : 0);
          return (
            <li key={r.k} style={{ '--i': i }}>
              <button onClick={() => onApply(r.k)} className="v4-lv-row" title={`Apply ${r.name.toLowerCase()}`}>
                <span className="v4-lv-ico" style={{ background: r.bg, color: r.c }}><r.icon size={15} /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <b>{r.name}</b>
                    <span className="v4-lv-num"><em>{r.left ?? '—'}</em>{r.of != null ? ` / ${r.of}` : ''} <small>{r.unit}</small></span>
                  </span>
                  {r.of != null || r.left > 0
                    ? <span className="v4-lv-bar"><i style={{ width: `${pctLeft * 100}%`, background: r.c, animationDelay: `${i * 120 + 300}ms` }} /></span>
                    : <small className="v4-lv-hint">{r.hint}</small>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ── About me (accordion) ────────────────────────────────────────────────── */
export function V4About({ manager, members, workMode, holidays, actions }) {
  const [open, setOpen] = useState('manager');
  const Row = ({ id, title, icon: Icon, children }) => (
    <div className={`v4-acc ${open === id ? 'v4-acc-on' : ''}`}>
      <button onClick={() => setOpen(o => (o === id ? null : id))} className="v4-acc-head" aria-expanded={open === id}>
        <span className="v4-acc-ico"><Icon size={14} /></span>{title}<ChevronDown size={15} className="ml-auto v4-acc-chev" />
      </button>
      <div className="v4-acc-body"><div>{children}</div></div>
    </div>
  );
  const nm = (p) => `${p?.firstName || ''} ${p?.lastName || ''}`.trim();
  return (
    <section className="v4-card !p-2" style={{ '--d': '300ms' }}>
      <Row id="manager" title="Reports to" icon={Users}>
        {manager ? (
          <div className="flex items-center gap-2.5">
            <span className="v4-mini">{(manager.firstName?.[0] || '') + (manager.lastName?.[0] || '')}</span>
            <span className="min-w-0 flex-1"><b className="block text-[12.5px] text-[#17113d] truncate">{nm(manager)}</b><small className="block text-[11px] text-[#8a8a98] truncate">{manager.designation || 'Reporting manager'}</small></span>
            <button onClick={() => actions.message(manager)} className="v4-round !w-7 !h-7" aria-label={`Message ${manager.firstName}`}><MessageSquare size={13} /></button>
          </div>
        ) : <p className="text-[12px] text-[#8a8a98]">You're at the top of the reporting line.</p>}
      </Row>
      <Row id="team" title={`My team · ${members.length}`} icon={Users}>
        {members.length ? (
          <div className="flex items-center">
            {members.slice(0, 6).map((m, i) => <button key={m._id} onClick={() => actions.openPerson(m)} className="v4-mini v4-stack" style={{ zIndex: 10 - i }} title={nm(m)}>{(m.firstName?.[0] || '') + (m.lastName?.[0] || '')}</button>)}
            {members.length > 6 && <span className="v4-mini v4-stack !bg-[#ecebf3] !text-[#2a2260]">+{members.length - 6}</span>}
            <button onClick={actions.openMembers} className="v4-link ml-auto">View</button>
          </div>
        ) : <p className="text-[12px] text-[#8a8a98]">No team members yet.</p>}
      </Row>
      <Row id="mode" title="Working today" icon={workMode === 'wfh' ? HomeIcon : Building2}>
        <div className="flex items-center justify-between text-[12.5px] text-[#17113d]">
          {workMode === 'wfh' ? 'From home' : 'From office'}
          <button onClick={actions.wfh} className="v4-link">Request WFH</button>
        </div>
      </Row>
      <Row id="hol" title="Next holidays" icon={PartyPopper}>
        {holidays.slice(0, 3).map(h => (
          <p key={h._id || h.date} className="flex items-center justify-between text-[12px] py-0.5"><span className="text-[#17113d] truncate">{h.name}</span><span className="text-[#8a8a98] flex-shrink-0 ml-2">{new Date(String(h.date).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span></p>
        ))}
        {!holidays.length && <p className="text-[12px] text-[#8a8a98]">No holidays scheduled.</p>}
      </Row>
    </section>
  );
}

/* ── Month calendar + day details ────────────────────────────────────────
 * A real month grid from /attendance/my (its `calendar` says working /
 * weekend / holiday per date) and /leaves/my. Every day carries a coloured
 * status dot; picking a day shows what happened that day and the one thing
 * to do about it (fix, apply leave, check in/out). */
const pad2 = (n) => String(n).padStart(2, '0');
const ymdOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const tm = (v) => (v ? new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '—');
const STATUS = {
  worked:  { label: 'Present',          cls: 'st-worked' },
  late:    { label: 'Present · late',   cls: 'st-late' },
  open:    { label: 'No check-out',     cls: 'st-miss' },
  missing: { label: 'No check-in',      cls: 'st-miss' },
  leave:   { label: 'On leave',         cls: 'st-leave' },
  holiday: { label: 'Holiday',          cls: 'st-hol' },
  weekend: { label: 'Weekend',          cls: 'st-off' },
  today:   { label: 'Today',            cls: 'st-today' },
  none:    { label: 'No attendance data', cls: 'st-none' },
  future:  { label: 'Upcoming work day', cls: 'st-future' },
};

export function V4Month({ att, actions }) {
  const navigate = useNavigate();
  const rules = useWorkRules();
  const todayStr = ymdOf(new Date());
  const [view, setView] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [sel, setSel] = useState(todayStr);
  const [data, setData] = useState(null);
  const [leaves, setLeaves] = useState([]);

  useEffect(() => { api.get('/leaves/my').then(r => setLeaves(r.data.data || [])).catch(() => {}); }, []);
  useEffect(() => {
    let live = true; setData(null);
    api.get(`/attendance/my?month=${view.getMonth()}&year=${view.getFullYear()}`)
      .then(r => live && setData({ recs: r.data.data || [], cal: r.data.calendar || [] }))
      .catch(() => live && setData({ recs: [], cal: [] }));
    return () => { live = false; };
  }, [view]);

  const info = useMemo(() => {
    const byDate = Object.fromEntries((data?.recs || []).map(r => [String(r.date).slice(0, 10), r]));
    const cal = Object.fromEntries((data?.cal || []).map(c => [c.date, c]));
    const wk = new Date(); wk.setDate(wk.getDate() - wk.getDay());
    const weekStart = ymdOf(wk);
    const trackStart = (data?.recs || []).map(r => String(r.date).slice(0, 10)).sort()[0] || null;
    const leaveOn = (d) => leaves.find(l => ['approved', 'pending'].includes(l.status) && l.leaveType !== 'permission'
      && String(l.startDate).slice(0, 10) <= d && String(l.endDate || l.startDate).slice(0, 10) >= d);
    return (d) => {
      const c = cal[d], r = byDate[d], lv = leaveOn(d);
      let st;
      if (c?.kind === 'holiday') st = 'holiday';
      else if (c?.kind === 'weekend' && !r?.checkIn) st = 'weekend';
      else if (lv && !r?.checkIn) st = 'leave';
      else if (d === todayStr) st = 'today';
      else if (d > todayStr) st = 'future';
      else if (r?.checkIn && !r?.checkOut) st = 'open';
      else if (r?.checkIn) st = Number(r.lateMinutes) > 0 ? 'late' : 'worked';
      else st = (trackStart && d >= trackStart) || d >= weekStart ? 'missing' : 'none';
      return { st, rec: r, leave: lv, holiday: c?.holidayName };
    };
  }, [data, leaves, todayStr]);

  // month grid, Sunday first
  const first = view.getDay();
  const days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => new Date(view.getFullYear(), view.getMonth(), i + 1))];
  const counts = { worked: 0, missing: 0, leave: 0 };
  if (data) cells.forEach(d => { if (!d) return; const s = info(ymdOf(d)).st; if (s === 'worked' || s === 'late') counts.worked++; else if (s === 'missing' || s === 'open') counts.missing++; else if (s === 'leave') counts.leave++; });

  const selDate = new Date(sel + 'T00:00:00');
  const D = data ? info(sel) : null;
  const S = D ? STATUS[D.st] : null;
  const hours = D?.st === 'today' ? (Number(att?.hrs) || 0) + (Number(att?.mins) || 0) / 60 : Number(D?.rec?.workingHours) || 0;
  const shiftTxt = rules?.start != null ? `${fmtClock(rules.start).replace(/ ?[AP]M/, '')}–${fmtClock(rules.end)}` : '—';
  const move = (n) => setView(v => new Date(v.getFullYear(), v.getMonth() + n, 1));

  return (
    <section className="v4-card v4-mo" style={{ '--d': '360ms' }}>
      <div className="v4-mo-cal">
        <div className="v4-mo-head">
          <button onClick={() => move(-1)} className="v4-mo-nav" aria-label="Previous month"><ChevronLeft size={16} /></button>
          <h3 key={view.getMonth()}>{view.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h3>
          <button onClick={() => move(1)} className="v4-mo-nav" aria-label="Next month"><ChevronRight size={16} /></button>
          {ymdOf(view).slice(0, 7) !== todayStr.slice(0, 7) && (
            <button onClick={() => { const d = new Date(); setView(new Date(d.getFullYear(), d.getMonth(), 1)); setSel(todayStr); }} className="v4-mo-today">Today</button>
          )}
        </div>
        <div className="v4-mo-week">{['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w, i) => <span key={i}>{w}</span>)}</div>
        <div className="v4-mo-grid" key={ymdOf(view)}>
          {cells.map((d, i) => {
            if (!d) return <span key={`e${i}`} />;
            const ds = ymdOf(d); const x = data ? info(ds) : null;
            return (
              <button key={ds} onClick={() => setSel(ds)} style={{ '--i': i, '--h': x?.rec?.workingHours ? Math.min(1, Number(x.rec.workingHours) / 8.5) : 0 }}
                className={`v4-mo-day ${x ? STATUS[x.st].cls : ''} ${ds === sel ? 'is-sel' : ''} ${ds === todayStr ? 'is-today' : ''}`}
                aria-label={`${d.toDateString()}${x ? ` — ${STATUS[x.st].label}` : ''}`} aria-pressed={ds === sel}>
                <b>{d.getDate()}</b><i />
              </button>
            );
          })}
        </div>
        <div className="v4-mo-key">
          <span><i className="st-worked" />Present <b>{counts.worked}</b></span>
          <span><i className="st-leave" />Leave <b>{counts.leave}</b></span>
          <span><i className="st-miss" />To fix <b>{counts.missing}</b></span>
          <span><i className="st-hol" />Holiday</span>
        </div>
      </div>

      <div className={`v4-mo-detail ${S ? S.cls : ''}`} key={sel}>
        <div className="v4-mo-dhead">
          <span className="v4-mo-num">{selDate.getDate()}</span>
          <span><p className="v4-mo-dow">{selDate.toLocaleDateString('en-GB', { weekday: 'long' })}</p>
          <p className="v4-mo-date">{selDate.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</p></span>
        </div>
        {!D ? <div className="h-24 rounded-xl sk mt-4" /> : (
          <>
            <span className="v4-mo-badge"><i />{D.st === 'today' ? (att?.isCheckedIn ? 'Working now' : att?.isCheckedOut ? 'Checked out' : 'Not checked in yet') : D.st === 'holiday' ? (D.holiday || 'Holiday') : D.st === 'leave' ? `${(D.leave?.leaveType || '').replace(/_/g, ' ')} leave${D.leave?.status === 'pending' ? ' · pending' : ''}` : S.label}</span>
            <dl className="v4-mo-facts">
              <div><dt>Check-in</dt><dd>{D.st === 'today' ? (att?.checkInText || '—') : tm(D.rec?.checkIn)}</dd></div>
              <div><dt>Check-out</dt><dd>{D.st === 'today' ? (att?.checkOutText || (att?.isCheckedIn ? 'Still in' : '—')) : tm(D.rec?.checkOut)}</dd></div>
              <div><dt>Hours</dt><dd>{hours ? fmtH(hours) : '—'}</dd></div>
              <div><dt>Shift</dt><dd>{shiftTxt}</dd></div>
            </dl>
            {hours > 0 && <span className="v4-mo-bar"><i style={{ width: `${Math.min(100, (hours / 8.5) * 100)}%` }} /></span>}
            <div className="v4-mo-act">
              {(D.st === 'missing' || D.st === 'open') && (<>
                <p>{D.st === 'open' ? 'You checked in but never checked out.' : 'No check-in was recorded for this day.'} Until fixed it counts as absent.</p>
                <button onClick={() => navigate('/attendance/regularization', { state: { openNew: true, date: sel } })} className="v4-mo-btn is-red">Fix this day</button>
              </>)}
              {D.st === 'today' && !att?.isCheckedOut && (
                <button onClick={att?.isCheckedIn ? att.onCheckOut : att?.onCheckIn} disabled={att?.loading} className={`v4-mo-btn ${att?.isCheckedIn ? 'is-navy' : 'is-green'}`}>{att?.isCheckedIn ? 'Check out' : 'Check in'}</button>
              )}
              {D.st === 'future' && (<>
                <p>Planning time off?</p>
                <button onClick={() => actions.applyLeaveOf('casual')} className="v4-mo-btn is-green">Apply leave</button>
              </>)}
              {(D.st === 'worked' || D.st === 'late') && <p>{D.st === 'late' ? `Checked in ${D.rec?.lateMinutes} min late.` : 'All good — a full record for this day.'}</p>}
              {(D.st === 'weekend' || D.st === 'holiday') && <p>Office closed. Enjoy the break.</p>}
              {D.st === 'leave' && <button onClick={() => navigate('/requests')} className="v4-mo-btn is-ghost">View request</button>}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/* ══ Role-aware cards ════════════════════════════════════════════════════
 *  Approvers (team leads, managers, HR, admin) see their TEAM and what is
 *  waiting on them; everyone else sees their own week and their requests. */

/* Team members — my week in three clear numbers + a clean day strip */
export function V4MyWeek({ weekDays, shift, att, onOpen }) {
  const rules = useWorkRules();
  const shiftH = (shift?.minutes || (rules?.start != null ? ((rules.end - rules.start + 1440) % 1440) : 510)) / 60;
  const total = weekDays.reduce((t, d) => t + (Number(d.hours) || 0), 0);
  const work = weekDays.filter(d => d.tone !== 'off' && !d.isHoliday).length || 5;
  const target = work * shiftH;
  const past = weekDays.filter(d => d.tone !== 'off' && d.tone !== 'future' && !d.isHoliday);
  const present = past.filter(d => ['present', 'half', 'today', 'pending'].includes(d.tone)).length;
  const missing = past.filter(d => d.tone === 'absent').length;
  const p = Math.min(1, total / (target || 1));
  const R = 52, C = 2 * Math.PI * R;
  const facts = [
    { l: 'Days present', v: `${present} of ${past.length}`, tone: '' },
    { l: 'Checked in today', v: att?.checkInText || 'Not yet', tone: att?.checkInText ? '' : 'mute' },
    { l: 'Days to fix', v: missing ? `${missing}` : 'None', tone: missing ? 'bad' : 'good' },
  ];
  return (
    <section className="v4-card v4-mw2" style={{ '--d': '120ms' }}>
      <div className="v4-card-head"><h3>My week</h3><button onClick={onOpen} className="v4-go" aria-label="Open my attendance"><ArrowUpRight size={15} /></button></div>
      <div className="v4-mw2-body">
        <div className="v4-mw2-ring">
          <svg viewBox="0 0 124 124" aria-hidden="true">
            <circle cx="62" cy="62" r={R} fill="none" stroke="#f0f2e8" strokeWidth="10" />
            <circle cx="62" cy="62" r={R} fill="none" stroke="url(#mw2g)" strokeWidth="10" strokeLinecap="round"
              strokeDasharray={C} strokeDashoffset={C * (1 - Math.max(p, .02))} transform="rotate(-90 62 62)" className="v4-mw2-arc" style={{ '--c': C }} />
            <defs><linearGradient id="mw2g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#d6ea7a" /><stop offset="1" stopColor="#6f9a1f" /></linearGradient></defs>
          </svg>
          <span><b><CountUp value={Math.round(total * 10) / 10} />h</b><small>of {Math.round(target)}h</small></span>
        </div>
        <div className="v4-mw2-side">
          <p className="v4-mw2-msg">{p >= 1 ? 'Target reached — great week!' : `${fmtH(Math.max(0, target - total))} left this week`}</p>
          <dl>
            {facts.map(f => <div key={f.l} className={f.tone ? `is-${f.tone}` : ''}><dt>{f.l}</dt><dd>{f.v}</dd></div>)}
          </dl>
        </div>
      </div>
    </section>
  );
}

/* Approvers — who is in, late, on leave, not in yet */
export function V4TeamNow({ onOpen, onPerson }) {
  const [team, setTeam] = useState(null);
  useEffect(() => { api.get('/team/reportees').then(r => setTeam(r.data.data || [])).catch(() => setTeam([])); }, []);
  const rules = useWorkRules();
  const t = team || [];
  const mins = (ts) => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes(); };
  const late = t.filter(x => x.checkIn && rules?.lateAfter != null && mins(x.checkIn) > rules.lateAfter);
  const groups = [
    { k: 'in', label: 'In', c: '#8fb62a', list: t.filter(x => ['in', 'out'].includes(x.presence) && !late.includes(x)) },
    { k: 'late', label: 'Late', c: '#e3a21a', list: late },
    { k: 'leave', label: 'On leave', c: '#8b73ec', list: t.filter(x => x.presence === 'onLeave') },
    { k: 'wait', label: 'Not in yet', c: '#d6d5e2', list: t.filter(x => (x.presence || 'yetToCheckIn') === 'yetToCheckIn') },
  ];
  const R = 46, C = 2 * Math.PI * R; let acc = 0;
  const ini = (x) => `${x.firstName?.[0] || ''}${x.lastName?.[0] || ''}`;
  return (
    <section className="v4-card v4-tn" style={{ '--d': '120ms' }}>
      <div className="v4-card-head"><h3>My team today</h3><button onClick={onOpen} className="v4-go" aria-label="Open team attendance"><ArrowUpRight size={15} /></button></div>
      {team === null ? <div className="h-32 rounded-xl sk mt-4" /> : !t.length ? <p className="text-[12.5px] text-[#8a8a98] mt-4">No one reports to you yet.</p> : (
        <div className="v4-tn-body">
          <div className="v4-tn-donut">
            <svg viewBox="0 0 110 110">
              <circle cx="55" cy="55" r={R} fill="none" stroke="#f1f0f6" strokeWidth="12" />
              {groups.map(g => {
                const len = (g.list.length / t.length) * C; const off = acc; acc += len;
                return g.list.length ? <circle key={g.k} cx="55" cy="55" r={R} fill="none" stroke={g.c} strokeWidth="12"
                  strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} transform="rotate(-90 55 55)" className="v4-tn-seg" /> : null;
              })}
            </svg>
            <span><b><CountUp value={groups[0].list.length + groups[1].list.length} />/{t.length}</b><small>checked in</small></span>
          </div>
          <ul className="v4-tn-list">
            {groups.map(g => (
              <li key={g.k}>
                <i style={{ background: g.c }} /><span className="v4-tn-l">{g.label}</span><b>{g.list.length}</b>
                <span className="v4-tn-faces">
                  {g.list.slice(0, 4).map(x => <button key={x.id} onClick={() => onPerson?.({ ...x, _id: x.id })} title={`${x.firstName} ${x.lastName || ''}`}>{ini(x)}</button>)}
                  {g.list.length > 4 && <em>+{g.list.length - 4}</em>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/* Approvers — requests waiting on me, decided in place */
const reqLine = (a) => a._kind === 'compoff' ? `Comp-off · ${a.daysEarned} day(s)` : a._kind === 'regularization' ? 'Regularization'
  : a._kind === 'wfh' ? 'Work from home' : a.leaveType === 'permission' ? `Permission · ${a.hours}h` : `${(a.leaveType || '').replace(/_/g, ' ')} leave · ${+a.totalDays}d`;
const reqDate = (a) => { const d = a.workedDate || a.date || a.startDate; return d ? new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''; };
export function V4Inbox({ approvals, onAll }) {
  const items = (approvals?.items || []).filter(a => a.employee?._id !== approvals.selfId);
  return (
    <section className="v4-card v4-dark v4-ib" style={{ '--d': '420ms' }}>
      <div className="v4-card-head"><h3>Waiting for you</h3><span className="v4-count">{items.length}</span></div>
      {approvals?.loading ? <div className="h-32 rounded-xl sk-dark mt-3" /> : !items.length ? (
        <div className="v4-ib-empty">
          <span className="v4-ib-check"><Check size={26} strokeWidth={3} /></span>
          <b>You're all caught up</b><small>New requests from your team will appear here.</small>
        </div>
      ) : (
        <ul className="v4-tasks">
          {items.slice(0, 5).map((a, i) => {
            const busy = approvals.acting === a._id;
            return (
              <li key={a._id} className="v4-ib-row" style={{ '--i': i }}>
                <span className="v4-task-ico !text-[11px] !font-bold">{`${a.employee?.firstName?.[0] || ''}${a.employee?.lastName?.[0] || ''}`}</span>
                <span className="min-w-0 flex-1">
                  <b className="block text-[12.5px] text-white truncate">{a.employee?.firstName} {a.employee?.lastName}</b>
                  <small className="block text-[11px] text-white/60 truncate first-letter:uppercase">{reqLine(a)} · {reqDate(a)}</small>
                </span>
                {a.canAct !== false && (<>
                  <button disabled={busy} onClick={() => approvals.act(a, 'approved')} className="v4-ib-yes" title="Approve" aria-label="Approve"><Check size={14} strokeWidth={3} /></button>
                  <button disabled={busy} onClick={() => approvals.act(a, 'rejected')} className="v4-ib-no" title="Reject" aria-label="Reject"><X size={14} strokeWidth={3} /></button>
                </>)}
              </li>
            );
          })}
        </ul>
      )}
      <button onClick={onAll} className="v4-link !text-white/80">{items.length > 5 ? `All ${items.length} approvals` : 'Open approvals'} <ArrowUpRight size={13} /></button>
    </section>
  );
}

/* ── My requests (dark checklist) ───────────────────────────────────────── */
export function V4Requests() {
  const navigate = useNavigate();
  const [items, setItems] = useState(null);
  useEffect(() => {
    let alive = true;
    const get = (u, k) => api.get(u).then(r => (r.data.data || []).map(x => toItem(k, x))).catch(() => []);
    Promise.all(REQUEST_SOURCES.map(([u, k]) => get(u, k)))
      .then(l => alive && setItems(l.flat().sort((a, b) => new Date(b.created || 0) - new Date(a.created || 0))));
    return () => { alive = false; };
  }, []);
  const order = { pending: 0, rejected: 1, approved: 2, cancelled: 3 };
  const rows = (items || []).slice(0, 8).sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9)).slice(0, 5);
  const waiting = (items || []).filter(r => r.status === 'pending').length;
  const word = { pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', cancelled: 'Withdrawn' };
  return (
    <section className="v4-card v4-rq2" style={{ '--d': '420ms' }}>
      <div className="v4-card-head">
        <h3>My requests</h3>
        <button onClick={() => navigate('/leave-tracker/requests?apply=1')} className="v4-rq2-new">+ New</button>
      </div>
      <p className="v4-rq2-sub">{items === null ? 'Loading…' : waiting ? `${waiting} waiting for approval` : 'Nothing waiting on anyone'}</p>
      <ul className="v4-rq2-list">
        {items === null && [0, 1, 2].map(i => <li key={i} className="h-11 rounded-xl sk" />)}
        {items && !rows.length && <li className="v4-rq2-empty">No requests yet.</li>}
        {rows.map((r, i) => (
          <li key={`${r.kind}-${r.id}`} style={{ '--i': i }}>
            <button onClick={() => navigate('/requests')} className={`v4-rq2-row is-${r.status}`}>
              <span className="v4-rq2-bar" />
              <span className="min-w-0 flex-1 text-left">
                <b className="first-letter:uppercase">{r.title}</b>
                <small>{r.when}{r.amount ? ` · ${r.amount}` : ''}</small>
              </span>
              <span className="v4-rq2-st">{word[r.status] || r.status}</span>
            </button>
          </li>
        ))}
      </ul>
      <button onClick={() => navigate('/requests')} className="v4-link">See all requests <ArrowUpRight size={13} /></button>
    </section>
  );
}

/* ── Live analog clock ──────────────────────────────────────────────────
 * Real time on the hands (smooth sweeping second hand), the shift drawn as
 * an arc on the dial from start to end, today's worked part filled in, and
 * the worked time in the centre. */
const toMin = (t) => { const m = String(t || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i); if (!m) return null; let h = +m[1] % 12; if (m[3] ? m[3].toUpperCase() === 'PM' : +m[1] >= 12) h += 12; if (!m[3] && +m[1] === 12) h = 12; return h * 60 + +m[2]; };
function LiveClock({ att, shift, state, pct }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let raf; const tick = () => { setNow(new Date()); raf = requestAnimationFrame(tick); };
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, []);
  const s = now.getSeconds() + now.getMilliseconds() / 1000;
  const m = now.getMinutes() + s / 60;
  const h = (now.getHours() % 12) + m / 60;
  const C = 100, R = 86;
  const arc = (a0, a1, r) => {
    const p = (a) => [C + r * Math.sin(a * Math.PI / 180), C - r * Math.cos(a * Math.PI / 180)];
    let span = ((a1 - a0) % 360 + 360) % 360; if (span === 0) span = 359.9;
    const [x0, y0] = p(a0); const [x1, y1] = p(a0 + span);
    return `M${x0} ${y0} A${r} ${r} 0 ${span > 180 ? 1 : 0} 1 ${x1} ${y1}`;
  };
  const rules = useWorkRules();   // own shift, else the company default
  let [st, en] = String(shift?.time || '').split(/\s*[–-]\s*/).map(toMin);
  if (st == null && rules?.start != null) { st = rules.start; en = rules.end; }
  const shiftLabel = st != null && en != null ? `${fmtClock(st)} – ${fmtClock(en)}` : '';
  const ang = (min) => ((min / 60) % 12) * 30;
  const inMin = att.checkInText ? toMin(att.checkInText) : null;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  return (
    <div className="v4-clock">
      <svg viewBox="0 0 200 200" className="v4-clock-svg" aria-hidden="true">
        <defs>
          <radialGradient id="v4face" cx="50%" cy="38%" r="70%"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#f1f4e6" /></radialGradient>
          <linearGradient id="v4work" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#d6ea7a" /><stop offset="1" stopColor="#6f9a1f" /></linearGradient>
          <filter id="v4cs" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="8" stdDeviation="8" floodColor="#2a2260" floodOpacity=".18" /></filter>
        </defs>
        <circle cx={C} cy={C} r="96" fill="url(#v4face)" stroke="#ecebf3" strokeWidth="1.5" />
        {/* shift on the dial */}
        {st != null && en != null && <path d={arc(ang(st), ang(en), R)} stroke="#d9d4f2" strokeWidth="8" fill="none" strokeLinecap="round" />}
        {inMin != null && <path className="v4-workarc" d={arc(ang(inMin), ang(state === 'in' ? nowMin : (en ?? nowMin)), R)} stroke="url(#v4work)" strokeWidth="8" fill="none" strokeLinecap="round" />}
        {/* ticks + numbers */}
        {Array.from({ length: 60 }).map((_, i) => (
          <line key={i} x1={C} y1={C - 77} x2={C} y2={C - (i % 5 ? 74 : 70)} stroke={i % 5 ? '#d6d5e2' : '#8a8aa0'} strokeWidth={i % 5 ? 1 : 2} strokeLinecap="round" transform={`rotate(${i * 6} ${C} ${C})`} />
        ))}
        {[12, 3, 6, 9].map((n, i) => {
          const a = i * 90 * Math.PI / 180;
          return <text key={n} x={C + 58 * Math.sin(a)} y={C - 58 * Math.cos(a) + 4.5} textAnchor="middle" className="v4-clock-num">{n}</text>;
        })}
        {/* hands */}
        <line x1={C} y1={C + 8} x2={C} y2={C - 42} stroke="#221a5c" strokeWidth="5.5" strokeLinecap="round" transform={`rotate(${h * 30} ${C} ${C})`} />
        <line x1={C} y1={C + 10} x2={C} y2={C - 62} stroke="#3a2f86" strokeWidth="3.5" strokeLinecap="round" transform={`rotate(${m * 6} ${C} ${C})`} />
        <g transform={`rotate(${s * 6} ${C} ${C})`}>
          <line x1={C} y1={C + 16} x2={C} y2={C - 70} stroke="#9cc23a" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx={C} cy={C - 70} r="3.2" fill="#9cc23a" />
        </g>
        <circle cx={C} cy={C} r="6" fill="#221a5c" /><circle cx={C} cy={C} r="2.4" fill="#9cc23a" />
      </svg>
      <div className="v4-clock-read">
        <b className="tabular-nums">{att.hrs}h {att.mins}m<i>{att.secs}s</i></b>
        <small>{state === 'in' ? `Working · ${Math.round(pct * 100)}% of shift` : state === 'done' ? 'Done for today' : 'Not started yet'}</small>
      </div>
      <div className="v4-clock-legend">
        <span><i className="v4-lg-shift" />Shift {shiftLabel}</span>
        {att.checkInText && <span><i className="v4-lg-work" />In {att.checkInText}</span>}
      </div>
    </div>
  );
}

/* ── 3D punch button ─────────────────────────────────────────────────────
 * A raised key you press down: depth edge, light sweep, an icon scene
 * (sunrise to check in, moon to check out), a ripple + particle burst on
 * press, and a 3D flip when the state changes. */
function PunchButton({ att, state }) {
  const [burst, setBurst] = useState(0);
  const [ripple, setRipple] = useState(null);
  const out = state === 'in';
  const press = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    setRipple({ x: e.clientX - r.left, y: e.clientY - r.top, k: Date.now() });
    setBurst(b => b + 1);
    (out ? att.onCheckOut : att.onCheckIn)?.();
  };
  return (
    <div className="v4-punch-wrap">
      <button key={state} onClick={press} disabled={att.loading}
        className={`v4-punch ${out ? 'v4-punch-out' : 'v4-punch-in'} ${att.loading ? 'v4-punch-busy' : ''}`}
        aria-label={out ? 'Check out' : 'Check in'}>
        <span className="v4-punch-face">
          <span className="v4-punch-ico">
            {out ? (
              <svg viewBox="0 0 32 32" aria-hidden="true"><path className="v4-moon" d="M20 6a10 10 0 1 0 6 17a8 8 0 1 1-6-17z" fill="currentColor" />
                <circle className="v4-star" cx="8" cy="9" r="1.4" fill="#f2c25a" /><circle className="v4-star v4-star2" cx="25" cy="7" r="1.1" fill="#f2c25a" /></svg>
            ) : (
              <svg viewBox="0 0 32 32" aria-hidden="true">
                <g className="v4-rays" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  {[0, 45, 90, 135, 180, 225, 270, 315].map(r => <line key={r} x1="16" y1="5" x2="16" y2="7.5" transform={`rotate(${r} 16 18)`} />)}
                </g>
                <circle className="v4-sunball" cx="16" cy="18" r="6" fill="currentColor" />
                <path d="M3 25h26" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
              </svg>
            )}
          </span>
          <span className="v4-punch-text">
            <b>{att.loading ? (out ? 'Checking out…' : 'Checking in…') : out ? 'Check out' : state === 'done' ? 'Check in again' : 'Check in'}</b>
            <small>{out ? 'Wrap up your day' : 'Start your day'}</small>
          </span>
          <span className="v4-punch-arrow">{out ? <Square size={14} /> : <Play size={14} />}</span>
        </span>
                {ripple && <span key={ripple.k} className="v4-punch-ripple" style={{ left: ripple.x, top: ripple.y }} aria-hidden="true" />}
      </button>
      {burst > 0 && (
        <span key={burst} className="v4-burst" aria-hidden="true">
          {Array.from({ length: 12 }).map((_, i) => <i key={i} style={{ '--a': `${i * 30}deg`, '--c': ['#b2cd3a', '#7c64e6', '#f2c25a', '#33c2ea'][i % 4] }} />)}
        </span>
      )}
    </div>
  );
}

/* Mirrors Dashboard.jsx's PresenceLabel, kept local here since this list
 * renders the same deptMembers rows inline — without the "View all" click
 * the Department Members modal used to require to see them. */
const TEAM_PRESENCE_LABEL = { in: 'Checked In', out: 'Checked Out', onLeave: 'On Leave', yetToCheckIn: 'Yet to check-in' };
const TEAM_PRESENCE_CLASS = { in: 'v4-presence-in', out: 'v4-presence-out', onLeave: 'v4-presence-leave', yetToCheckIn: 'v4-presence-wait' };
function TeamMemberStatus({ person }) {
  const { timeFormat } = useLocaleFormat();
  const p = person?.presence || (person?.isCheckedIn ? 'in' : 'yetToCheckIn');
  if (!p) return null;
  const detail = person?.leaveType ? leaveChipText(person, timeFormat) : null;
  const label = (p === 'onLeave' || p === 'yetToCheckIn') && detail && person.leaveType !== 'permission' ? detail : TEAM_PRESENCE_LABEL[p];
  return (
    <small className={`block text-[10.5px] truncate ${TEAM_PRESENCE_CLASS[p] || ''}`}>
      {label}
      {person?.leaveType === 'permission' && detail && <span className="v4-presence-perm"> · {detail}</span>}
    </small>
  );
}

/* ── Left panel: me, today's punch, my manager, my team ─────────────────── */
export function V4MePanel({ user, att, shift, manager, members, workMode, actions }) {
  const initials = `${user?.firstName?.[0] || ''}${user?.lastName?.[0] || ''}`.toUpperCase();
  const state = att.isCheckedOut ? 'done' : att.isCheckedIn ? 'in' : 'idle';
  const worked = (Number(att.hrs) || 0) + (Number(att.mins) || 0) / 60 + (Number(att.secs) || 0) / 3600;
  const target = (shift?.minutes || 510) / 60;
  const p = Math.min(1, worked / target);
  const nm = (x) => `${x?.firstName || ''} ${x?.lastName || ''}`.trim();
  const ini = (x) => `${x?.firstName?.[0] || ''}${x?.lastName?.[0] || ''}`.toUpperCase();
  return (
    <aside className="v4-me">
      {/* today */}
      <div className="v4-me-sec">
        <div className="flex items-center justify-between">
          <span className="v4-me-label">Today</span>
          <span className={`v4-me-state v4-me-state-${state}`}><i />{state === 'in' ? 'Checked in' : state === 'done' ? 'Checked out' : 'Not checked in'}</span>
        </div>
        <LiveClock att={att} shift={shift} state={state} pct={p} />
        <PunchButton att={att} state={state} />
      </div>

      {/* reports to */}
      <div className="v4-me-sec">
        <span className="v4-me-label">Reports to</span>
        {manager ? (
          <div className="flex items-center gap-2.5 mt-2">
            <button onClick={() => actions.openPerson(manager)} className="v4-mini !w-9 !h-9 !text-[12px]" title={nm(manager)}>{ini(manager)}</button>
            <span className="min-w-0 flex-1">
              <b className="block text-[13px] text-[#17113d] truncate">{nm(manager)}</b>
              <small className="block text-[11px] text-[#8a8a98] truncate">{manager.designation || 'Reporting manager'}</small>
            </span>
            <button onClick={() => actions.message(manager)} className="v4-round !w-8 !h-8" aria-label={`Message ${manager.firstName}`}><MessageSquare size={13} /></button>
          </div>
        ) : <p className="text-[12px] text-[#8a8a98] mt-2">You're at the top of the reporting line.</p>}
      </div>

      {/* team */}
      <div className="v4-me-sec">
        <div className="flex items-center justify-between">
          <span className="v4-me-label">My team · {members.length}</span>
          {members.length > 0 && <button onClick={actions.openMembers} className="v4-link !p-0 !m-0">View all</button>}
        </div>
        {members.length ? (
          <ul className="mt-2 space-y-1">
            {members.slice(0, 4).map(m => (
              <li key={m._id}>
                <button onClick={() => actions.openPerson(m)} className="v4-me-person">
                  <span className="v4-mini !w-8 !h-8">{ini(m)}</span>
                  <span className="min-w-0 flex-1 text-left">
                    <b className="block text-[12.5px] text-[#17113d] truncate">{nm(m)}</b>
                    <TeamMemberStatus person={m} />
                  </span>
                </button>
              </li>
            ))}
            {members.length > 4 && <li className="text-[11.5px] text-[#8a8a98] pl-1">+{members.length - 4} more</li>}
          </ul>
        ) : <p className="text-[12px] text-[#8a8a98] mt-2">No team members yet.</p>}
      </div>

      <div className="v4-me-sec !border-0 flex items-center justify-between text-[12.5px]">
        <span className="flex items-center gap-1.5 text-[#17113d]">{workMode === 'wfh' ? <HomeIcon size={14} /> : <Building2 size={14} />}{workMode === 'wfh' ? 'From home today' : 'From office today'}</span>
        <button onClick={actions.wfh} className="v4-link !p-0 !m-0">Request WFH</button>
      </div>
    </aside>
  );
}

/* ── Full-width profile banner with a background of your choosing ─────── */
export function V4Banner({ user, cover, badge, joinedOn, location, actions, holiday }) {
  const initials = `${user?.firstName?.[0] || ''}${user?.lastName?.[0] || ''}`.toUpperCase();
  const h = new Date().getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const quote = quoteForToday();
  // A video banner plays silently on a loop; a GIF animates as a normal image.
  const video = isVideoCover(cover);
  const still = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // Phase 3: break countdown chip + approved stamp / welcome back moments
  const myLeaves = useMyLeaves();
  return (
    <section className="v4-banner" style={cover && !video ? { '--v4-cover': `url("${cover}")` } : undefined}>
      {video
        ? <video key={cover} className="v4-banner-video" src={cover} autoPlay={!still} muted loop playsInline preload="auto" aria-hidden="true" />
        : <span className="v4-banner-img" aria-hidden="true" />}
      <span className="v4-banner-shade" aria-hidden="true" />
      <LeaveMoments user={user} leaves={myLeaves} />
      {/* thought for today — sits on the background image, words drift in one by one */}
      <figure className="v4-quote" key={quote.text}>
        <span className="v4-quote-label"><Sparkles size={12} /> Thought for today</span>
        <blockquote className="v4-quote-text">
          <span className="v4-quote-mark" aria-hidden="true">“</span>
          {quote.text.split(' ').map((w, i) => <span key={i} className="v4-quote-word" style={{ '--i': i }}>{w} </span>)}
        </blockquote>
        {quote.by && <figcaption className="v4-quote-by">— {quote.by}</figcaption>}
      </figure>
      {actions.changeCover && (
        <button onClick={actions.changeCover} className="v4-banner-btn" title="Pick a background or upload your own image">
          <ImagePlus size={14} /> Change background
        </button>
      )}
      <div className="v4-banner-row">
        <div className="v4-banner-avatar-wrap">
          <button onClick={actions.openAvatar} className="v4-banner-avatar" aria-label="View my photo">
            {user?.photoUrl ? <img src={user.photoUrl} alt="" /> : <span>{initials}</span>}
          </button>
          <button onClick={actions.changePhoto || actions.openAvatar} className="v4-banner-cam" title="Change profile photo" aria-label="Change profile photo">
            <Camera size={14} />
          </button>
        </div>
        <div className="min-w-0 flex-1 pb-1">
          <p className="text-[12px] font-semibold uppercase tracking-[.14em] text-white/80">{greet}</p>
          <h1 className="v4-banner-name">{user?.firstName} {user?.lastName}</h1>
          <p className="text-[13px] text-white/85 truncate">{user?.designation || 'Employee'}{user?.department ? ` · ${user.department}` : ''}</p>
          <div className="v4-banner-chips">
            <BreakChip leaves={myLeaves} />
            {badge && <span className="v4-chip-hol">{badge}</span>}
            {user?.employeeId && <span>{user.employeeId}</span>}
            {location && <span>{location}</span>}
            {joinedOn && <span>Joined {new Date(joinedOn).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</span>}
            {holiday && (() => {
              const n = Math.round((new Date(String(holiday.date).slice(0, 10) + 'T00:00:00') - new Date(new Date().toDateString())) / 864e5);
              return <span className="v4-chip-hol">🎉 {holiday.name.replace(/\s*\d{4}$/, '')} {n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`}</span>;
            })()}
          </div>
        </div>
        <button onClick={actions.profile} className="v4-banner-profile">View profile <ArrowUpRight size={14} /></button>
      </div>
    </section>
  );
}
