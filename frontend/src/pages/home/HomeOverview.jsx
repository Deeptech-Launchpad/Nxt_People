import React, { useEffect, useMemo, useState } from 'react';
import MyOnboardingCard from '../../components/onboarding/MyOnboardingCard';
import PendingPoliciesCard from '../../components/policies/PendingPoliciesCard';
import {
  ArrowRight, ChevronRight, ChevronDown, CalendarDays, Fingerprint, FileText, ClipboardList,
  GraduationCap, Users, Megaphone, ShieldCheck, PartyPopper, Cake, UserPlus, MessageSquare,
  Home as HomeIcon, Building2, LogIn, LogOut, BookOpen, LifeBuoy, FolderOpen, Mail, Network,
  Palmtree, Leaf, Heart, UserRound, Clock3, Sun, Moon, Sunrise, Sunset, Check, X, ImagePlus,
  Wallet, CheckSquare, BarChart3, Settings, Play, Receipt, Flame,
} from 'lucide-react';
import { isApprover as isApproverRole, isFullAccess } from '../../utils/roles';
import api from '../../utils/api';
import { ImgWithFallback } from '../../components/ui';
import { richTextToPlain } from '../../utils/richText';
import './HomeOverview.css';
import AttentionStrip from '../../components/home/AttentionStrip';
import TeamToday from '../../components/home/TeamToday';
import MyRequestsCard from '../../components/home/MyRequestsCard';
import MonthCard from '../../components/home/MonthCard';
import CountUp from '../../components/home/CountUp';
import { V4Header, V4Profile, V4Hours, V4Tracker, V4Leave, V4About, V4Requests, V4MePanel, V4Banner, V4Month, V4MyWeek, V4TeamNow, V4Inbox } from '../../components/home/HomeV4';
import { useNavigate } from 'react-router-dom';
import CheckinCard from '../../components/benefits/CheckinCard';
import ManagerBrief from '../../components/home/ManagerBrief';

/* ──────────────────────────────────────────────────────────────────────────
 * Home — employee overview.
 *
 *   Banner      greeting · motto · today's date
 *   Left        you (profile + today's attendance) · reporting manager · team
 *   Right       quick actions · org pulse · announcements · schedule · leave
 *   Bottom      learning · quick links · culture
 *
 * Dashboard.jsx owns the data that drives requests (attendance, leave,
 * approvals, announcements); this component only lays it out. The org pulse
 * and birthdays are read here because nothing else on the page needs them.
 * ────────────────────────────────────────────────────────────────────────── */

const LMS_URL = 'https://lms.altiusnxt.tech/login';

/* A different line every day — and one click away from the next. */
const QUOTES = [
  ['Alone we can do so little; together we can do so much.', 'Helen Keller'],
  ['The secret of getting ahead is getting started.', 'Mark Twain'],
  ['Quality is not an act, it is a habit.', 'Aristotle'],
  ['Small steps today, a stronger tomorrow.', 'AltiusNxt'],
  ['Great things are done by a series of small things brought together.', 'Vincent van Gogh'],
  ['Talent wins games, but teamwork wins championships.', 'Michael Jordan'],
  ['Do what you can, with what you have, where you are.', 'Theodore Roosevelt'],
  ['Coming together is a beginning; working together is success.', 'Henry Ford'],
  ['The best way to predict the future is to create it.', 'Peter Drucker'],
  ['Act as if what you do makes a difference. It does.', 'William James'],
  ['Progress happens when people grow together.', 'AltiusNxt'],
  ['Believe you can and you are halfway there.', 'Theodore Roosevelt'],
];
const WORDS = [
  ['People', 'Progress', 'Together'], ['Learn', 'Grow', 'Lead'], ['Dream', 'Build', 'Deliver'],
  ['Think', 'Create', 'Inspire'], ['Focus', 'Flow', 'Finish'], ['Connect', 'Collaborate', 'Celebrate'],
];
const dayIndex = () => Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 86400000);

const greetingFor = (h) => (h < 12 ? 'Good Morning' : h < 17 ? 'Good Afternoon' : 'Good Evening');
const DayIcon = ({ h, size = 26 }) => {
  const Icon = h < 7 ? Sunrise : h < 17 ? Sun : h < 19 ? Sunset : Moon;
  return <Icon size={size} strokeWidth={1.8} />;
};

function Avatar({ person, size = 40, ring = false, dot }) {
  const text = `${person?.firstName?.[0] || ''}${person?.lastName?.[0] || ''}`.toUpperCase() || '?';
  const fallback = (
    <span className="w-full h-full flex items-center justify-center font-semibold text-white bg-[#2a2260]"
      style={{ fontSize: Math.round(size * 0.36) }}>{text}</span>
  );
  return (
    <span className={`hm-avatar ${ring ? 'hm-avatar-ring' : ''}`} style={{ width: size, height: size }}>
      <span className="block w-full h-full rounded-full overflow-hidden">
        {person?.photoUrl
          ? <ImgWithFallback src={person.photoUrl} alt="" className="w-full h-full object-cover" fallback={fallback} />
          : fallback}
      </span>
      {dot && <span className={`hm-dot ${dot}`} />}
    </span>
  );
}

const presenceOf = (p) => (p?.presence ? p.presence : p?.isCheckedIn ? 'in' : 'yetToCheckIn');
const PRESENCE_DOT = { in: 'hm-dot-in', out: 'hm-dot-out', onLeave: 'hm-dot-leave', yetToCheckIn: 'hm-dot-wait' };

const ago = (iso) => {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const m = Math.floor(diff / 60000);
  if (m < 60) return `${m || 1} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`;
  const d = Math.floor(h / 24);
  return d < 30 ? `${d} day${d > 1 ? 's' : ''} ago` : new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};

/* ── You: profile, reporting line, team and work mode in one card ──────── */
function YouCard({ user, location, manager, members, loading, workMode, actions }) {
  const shown = members.slice(0, 5);
  const extra = members.length - shown.length;
  return (
    <section className="hm-card hm-rise !p-0 overflow-hidden" style={{ '--d': '80ms' }}>
      <div className="flex items-center gap-3.5 px-5 pt-5">
        <button onClick={actions.openAvatar} className="hm-photo" title="View photo"><Avatar person={user} size={54} ring /></button>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15.5px] font-semibold text-[#17113d] truncate leading-tight">{user?.firstName} {user?.lastName}</h2>
          <p className="text-[12.5px] text-[#6b6b7b] truncate mt-0.5">{user?.designation || 'Employee'}</p>
        </div>
        <button onClick={actions.profile} className="hm-btn-mini !px-2.5">Profile</button>
      </div>
      <div className="flex flex-wrap gap-1.5 px-5 mt-3">
        {user?.employeeId && <span className="hm2-chip font-mono">{user.employeeId}</span>}
        {user?.department && <span className="hm2-chip" title={user.department}>{user.department}</span>}
        {location && <span className="hm2-chip" title={location}>{location}</span>}
      </div>
      <div className="hm2-rows mt-4">
        <div className="hm2-row">
          <span className="hm2-row-k">Reports to</span>
          {manager ? (
            <>
              <button onClick={() => actions.openPerson(manager)} className="flex items-center gap-2 min-w-0 flex-1 text-left group">
                <Avatar person={manager} size={26} dot={PRESENCE_DOT[presenceOf(manager)]} />
                <span className="text-[13px] font-medium text-[#17113d] truncate group-hover:underline underline-offset-2">{manager.firstName} {manager.lastName || ''}</span>
              </button>
              <button onClick={() => actions.message(manager)} className="hm2-icon-btn" title={`Message ${manager.firstName}`}><MessageSquare size={14} /></button>
            </>
          ) : (
            <>
              <span className="flex-1 text-[12.5px] text-[#8a8a98]">Top of the reporting line</span>
              <button onClick={actions.orgChart} className="hm-link">Org chart</button>
            </>
          )}
        </div>
        <div className="hm2-row">
          <span className="hm2-row-k">My team</span>
          <span className="flex items-center flex-1 min-w-0">
            {loading ? <span className="text-[12.5px] text-[#9a9aa8]">Loading…</span>
              : members.length === 0 ? <span className="text-[12.5px] text-[#9a9aa8]">No team members yet</span>
              : (
                <>
                  {shown.map((m, i) => (
                    <button key={m._id} onClick={() => actions.openPerson(m)} title={`${m.firstName} ${m.lastName || ''}`}
                      className="hm-stack" style={{ zIndex: 10 - i }}>
                      <Avatar person={m} size={28} />
                    </button>
                  ))}
                  {extra > 0 && <button onClick={actions.openMembers} className="hm2-more">+{extra}</button>}
                </>
              )}
          </span>
          {members.length > 0 && <button onClick={actions.openMembers} className="hm-link">View</button>}
        </div>
        <div className="hm2-row">
          <span className="hm2-row-k">Working</span>
          <span className="flex items-center gap-1.5 flex-1 text-[13px] text-[#17113d]">
            {workMode === 'wfh' ? <HomeIcon size={14} className="text-[#d97a1a]" /> : <Building2 size={14} className="text-[#2a2260]" />}
            {workMode === 'wfh' ? 'From home today' : 'From office today'}
          </span>
          <button onClick={actions.wfh} className="hm-link">Change <ChevronDown size={13} /></button>
        </div>
      </div>
    </section>
  );
}

/* ── Upcoming holidays (left column, grows to fill) ─────────────────────── */
function HolidaysCard({ holidays, onAll }) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return (
    <section className="hm-card hm-rise flex flex-col" style={{ '--d': '300ms' }}>
      <div className="flex items-center justify-between">
        <h3 className="hm-title">Upcoming Holidays</h3>
        <button onClick={onAll} className="hm-link">Calendar <ChevronRight size={14} /></button>
      </div>
      <ul className="mt-3.5 space-y-3">
        {holidays.length === 0 && <li className="text-[13px] text-[#9a9aa8]">No holidays scheduled.</li>}
        {holidays.slice(0, 4).map(h => {
          const d = new Date(h.date);
          const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - today) / 86400000);
          return (
            <li key={h._id || h.date} className="flex items-center gap-3">
              <span className="hm-hol-date">
                <span className="text-[10px] font-semibold uppercase tracking-[.1em] text-[#2f8f4e]">{d.toLocaleDateString('en-US', { month: 'short' })}</span>
                <span className="text-[17px] font-semibold text-[#17113d] leading-none tabular-nums">{d.getDate()}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-semibold text-[#17113d] truncate">{h.name}</span>
                <span className="block text-[12px] text-[#8a8a98]">
                  {d.toLocaleDateString('en-US', { weekday: 'long' })} · {days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `in ${days} days`}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="hm-hol-foot">
        <Palmtree size={16} className="text-[#2f8f4e]" />
        <span>Plan time off around holidays to make the most of long weekends.</span>
      </div>
    </section>
  );
}

/* ── Quick actions ──────────────────────────────────────────────────────── */
const TILE_TONES = {
  green:  { bg: '#e9f6ee', fg: '#2f8f4e' },
  blue:   { bg: '#e8f1fd', fg: '#2563c9' },
  orange: { bg: '#fdf1e4', fg: '#d97a1a' },
  purple: { bg: '#f1edfc', fg: '#6a48c9' },
  teal:   { bg: '#e6f6f3', fg: '#1f8f7a' },
  navy:   { bg: '#ecebf3', fg: '#2a2260' },
};
/* ── Org pulse ──────────────────────────────────────────────────────────── */
function MiniBars({ color, values }) {
  return (
    <span className="hm-bars">
      {values.map((v, i) => <i key={i} style={{ height: `${v}%`, background: color, animationDelay: `${300 + i * 70}ms` }} />)}
    </span>
  );
}
function Ring({ pct, color }) {
  const R = 18, C = 2 * Math.PI * R;
  const [p, setP] = useState(0);
  useEffect(() => { const t = setTimeout(() => setP(pct), 150); return () => clearTimeout(t); }, [pct]);
  return (
    <span className="relative inline-block align-middle w-[46px] h-[46px] flex-shrink-0">
      <svg viewBox="0 0 46 46" className="w-full h-full -rotate-90">
        <circle cx="23" cy="23" r={R} fill="none" stroke="#e9eef0" strokeWidth="5" />
        <circle cx="23" cy="23" r={R} fill="none" stroke={color} strokeWidth="5" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - p)} style={{ transition: 'stroke-dashoffset 1.2s cubic-bezier(.2,.8,.2,1)' }} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[10.5px] font-bold text-[#17113d]">{Math.round(pct * 100)}%</span>
    </span>
  );
}
function Pulse({ stats, openRequests, openLabel, onRequests }) {
  const total = stats?.totalEmployees ?? null;
  const present = stats?.present ?? null;
  const pct = total ? Math.min(1, (present || 0) / total) : 0;
  const trend = (stats?.weekData || []).map(d => (total ? Math.max(8, Math.round((d.present / total) * 100)) : 8)).slice(-5);
  const items = [
    { icon: Users, tone: 'blue', value: total ?? '—', label: 'Employees', extra: trend.length ? <MiniBars color="#9ccfb0" values={trend} /> : null },
    { icon: ShieldCheck, tone: 'green', value: present ?? '—', label: 'Present Today', extra: total ? <Ring pct={pct} color="#2f8f4e" /> : null },
    { icon: Palmtree, tone: 'orange', value: stats?.onLeave ?? '—', label: 'On Leave', extra: <MiniBars color="#f5c48a" values={[30, 55, 40, 70, 50]} /> },
    { icon: ClipboardList, tone: 'red', value: openRequests, label: openLabel, extra: <MiniBars color="#f3b0b0" values={[40, 65, 50, 80, 60]} />, onClick: onRequests },
  ];
  const tone = (t) => (t === 'red' ? { bg: '#fdecec', fg: '#d64545' } : TILE_TONES[t]);
  return (
    <section className="hm-card hm-pulse hm-rise !p-0" style={{ '--d': '200ms' }}>
      {items.map((it) => (
        <button key={it.label} onClick={it.onClick} disabled={!it.onClick} className="hm-pulse-item">
          <span className="hm-pulse-icon" style={{ background: tone(it.tone).bg, color: tone(it.tone).fg }}><it.icon size={20} strokeWidth={2} /></span>
          <span className="min-w-0">
            <span className="block text-[22px] font-semibold text-[#17113d] leading-none tabular-nums">{it.value}</span>
            <span className="block text-[12px] text-[#8a8a98] mt-1.5 whitespace-nowrap">{it.label}</span>
          </span>
          <span className="ml-auto">{it.extra}</span>
        </button>
      ))}
    </section>
  );
}

/* ── Announcements ──────────────────────────────────────────────────────── */
const ANN_STYLE = {
  urgent:  { icon: Megaphone,   bg: '#fdecec', fg: '#d64545' },
  policy:  { icon: ShieldCheck, bg: '#e9f6ee', fg: '#2f8f4e' },
  event:   { icon: PartyPopper, bg: '#e8f1fd', fg: '#2563c9' },
  general: { icon: Megaphone,   bg: '#ecebf3', fg: '#2a2260' },
};
function Announcements({ items, birthdays, newHires, onOpen, onAll, onPerson }) {
  const tabs = [
    { key: 'all', label: 'Announcements', rows: items },
    { key: 'policy', label: 'HR Updates', rows: items.filter(a => a.type === 'policy') },
    { key: 'event', label: 'Events', rows: items.filter(a => a.type === 'event') },
    { key: 'birthdays', label: 'Birthdays', people: birthdays },
    { key: 'joiners', label: 'New Joiners', people: newHires },
  ].filter(t => t.key === 'all' || (t.rows ? t.rows.length : t.people?.length));
  const [tab, setTab] = useState('all');
  const cur = tabs.find(t => t.key === tab) || tabs[0];
  return (
    <section className="hm-card hm-rise !pt-0 flex flex-col" style={{ '--d': '260ms' }}>
      <div className="flex items-end justify-between border-b border-[#efeff4] -mx-6 px-6">
        <div className="flex gap-6 overflow-x-auto scrollbar-none">
          {tabs.map(t => (
            <button key={t.key} onClick={() => setTab(t.key)} className={`hm-tab ${cur.key === t.key ? 'hm-tab-on' : ''}`}>{t.label}</button>
          ))}
        </div>
        <button onClick={onAll} className="hm-link mb-3.5">View all</button>
      </div>

      <ul className="divide-y divide-[#f1f1f5]">
        {cur.rows && cur.rows.length === 0 && (
          <li className="py-7 flex flex-col items-center text-center">
            <svg viewBox="0 0 120 80" className="w-[120px] h-[80px]" aria-hidden="true">
              <ellipse cx="60" cy="72" rx="34" ry="5" fill="#ecebf3" />
              <g className="hm2-mega">
                <path d="M34 34 L70 20 L70 56 L34 44 Z" fill="#c9bff5" />
                <rect x="24" y="32" width="12" height="14" rx="4" fill="#7c64e6" />
                <rect x="70" y="18" width="7" height="40" rx="3.5" fill="#5b3fd0" />
                <path d="M40 44 L46 60 L54 60 L50 46 Z" fill="#9b87f5" />
              </g>
              <g stroke="#f2b631" strokeWidth="3" strokeLinecap="round" className="hm2-waves">
                <path d="M86 26 q6 12 0 24" fill="none" /><path d="M95 20 q10 18 0 36" fill="none" opacity=".6" />
              </g>
            </svg>
            <p className="text-[13.5px] font-semibold text-[#17113d] mt-1">All quiet from HR</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-0.5">New announcements, events and policy updates will show up here.</p>
          </li>
        )}
        {cur.rows && cur.rows.slice(0, 6).map((a, i) => {
          const st = a.type === 'urgent' ? ANN_STYLE.urgent : ANN_STYLE[a.type] || ANN_STYLE.general;
          const fresh = Date.now() - new Date(a.createdAt).getTime() < 7 * 86400000;
          return (
            <li key={a._id}>
              <button onClick={() => onOpen(a)} className="hm-ann hm-rise w-full text-left" style={{ '--d': `${300 + i * 60}ms` }}>
                <span className="hm-ann-icon" style={{ background: st.bg, color: st.fg }}><st.icon size={20} strokeWidth={1.9} /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 flex-wrap">
                    <span className="text-[14.5px] font-semibold text-[#17113d]">{a.title}</span>
                    {a.type === 'urgent' && <span className="hm-tag hm-tag-red">URGENT</span>}
                    {a.type !== 'urgent' && !a.isRead && fresh && <span className="hm-tag hm-tag-blue">NEW</span>}
                  </span>
                  <span className="block text-[13px] text-[#6b6b7b] mt-1 line-clamp-2">{richTextToPlain(a.body)}</span>
                  <span className="block text-[12px] text-[#9a9aa8] mt-1.5">By {a.postedBy?.firstName} {a.postedBy?.lastName}</span>
                </span>
                <span className="text-[12px] text-[#9a9aa8] whitespace-nowrap">{ago(a.createdAt)}</span>
              </button>
            </li>
          );
        })}
        {cur.people && cur.people.slice(0, 5).map(p => (
          <li key={p._id || p.id}>
            <button onClick={() => onPerson(p)} className="hm-ann w-full text-left items-center">
              <Avatar person={p} size={40} />
              <span className="flex-1 min-w-0">
                <span className="block text-[14px] font-semibold text-[#17113d] truncate">{p.firstName} {p.lastName || ''}</span>
                <span className="block text-[12.5px] text-[#8a8a98] truncate">{p.designation || p.department || ''}</span>
              </span>
              <span className="text-[12px] text-[#9a9aa8] flex items-center gap-1.5">
                {cur.key === 'birthdays' ? <Cake size={14} /> : <UserPlus size={14} />}
                {cur.key === 'birthdays' ? 'Birthday' : 'Joined recently'}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── Schedule ───────────────────────────────────────────────────────────── */
const CHIP = {
  off: 'hm-chip-amber', leave: 'hm-chip-purple', present: 'hm-chip-green', half: 'hm-chip-amber',
  absent: 'hm-chip-red', today: 'hm-chip-plain', future: 'hm-chip-plain', pending: 'hm-chip-plain',
};
function Schedule({ days, onOpen }) {
  const navigate = useNavigate();
  const range = days.length
    ? `${days[0].dateObj.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${days[days.length - 1].dateObj.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
    : '';
  return (
    <section className="hm-card hm-rise" style={{ '--d': '160ms' }}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="hm-head-icon"><CalendarDays size={18} /></span>
          <div>
            <h3 className="hm-title">This week</h3>
            <p className="text-[12px] text-[#9a9aa8] mt-0.5">{range}</p>
          </div>
        </div>
        <button onClick={onOpen} className="hm-link">View calendar <ArrowRight size={13} /></button>
      </div>
      <ul className="grid grid-cols-7 gap-2 mt-4">
        {days.map((d, i) => {
          const label = d.label || (d.tone === 'future' || d.tone === 'today' ? 'Work day' : '');
          const chip = d.isHoliday ? 'hm-chip-blue' : CHIP[d.tone] || 'hm-chip-plain';
          const hours = d.hoursText || (d.tone === 'future' || d.tone === 'off' || d.tone === 'leave' ? '' : '0h 00m');
          return (
            <li key={d.dateStr} className={`hm2-wday hm-rise ${d.isToday ? 'hm2-wday-today' : ''} ${d.tone === 'off' ? 'hm2-wday-off' : ''}`} style={{ '--d': `${200 + i * 40}ms` }}>
              <span className="text-[11px] font-medium text-[#9a9aa8] uppercase tracking-[.06em]">{d.day}</span>
              <span className="text-[19px] font-semibold text-[#17113d] tabular-nums leading-none mt-1">{d.dateNum}</span>
              <span className={`hm-chip ${chip} mt-2 max-w-full truncate`} title={label}>{d.isToday ? 'Today' : label || '—'}</span>
              <span className="text-[11px] tabular-nums text-[#8a8a98] mt-1.5 h-[14px]">{hours}</span>
              {d.tone === 'absent' && (
                <button type="button" title={d.reason ? `${d.reason}. Raise a regularization or apply leave for this day.` : 'Fix this day'}
                  onClick={() => navigate('/attendance/regularization', { state: { openNew: true, date: d.dateStr } })}
                  className="hm2-fix">{d.reason ? d.reason.replace(' recorded', '') : 'No record'} · <b>Fix</b></button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ── Leave balance ──────────────────────────────────────────────────────── */
const LEAVE_TONE = {
  casual:     { icon: Leaf,      bg: '#e9f6ee', fg: '#2f8f4e' },
  sick:       { icon: Heart,     bg: '#fdecec', fg: '#d64545' },
  earned:     { icon: UserRound, bg: '#f1edfc', fg: '#6a48c9' },
  comp_off:   { icon: Clock3,    bg: '#e8f1fd', fg: '#2563c9' },
  permission: { icon: Clock3,    bg: '#fdf1e4', fg: '#d97a1a' },
};
function LeaveBalance({ cards, onApply, onOpen }) {
  const rows = cards.filter(c => c.available !== null && c.available !== undefined);
  return (
    <section className="hm-card hm-rise" style={{ '--d': '280ms' }}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="hm-head-icon"><ClipboardList size={18} /></span>
          <h3 className="hm-title">Leave Balance</h3>
        </div>
        <button onClick={onOpen} className="hm-link">View Details <ArrowRight size={13} /></button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(78px,1fr))] gap-2.5 mt-4">
        {rows.length === 0 && <p className="col-span-full text-[13px] text-[#9a9aa8]">No leave types configured.</p>}
        {rows.map((c, i) => {
          const t = LEAVE_TONE[c.code] || LEAVE_TONE.comp_off;
          return (
            <button key={c.code} onClick={() => onApply(c.code)} title={`Apply ${c.name}`}
              className="hm-leave hm-rise" style={{ background: t.bg, '--d': `${320 + i * 60}ms` }}>
              <t.icon size={20} style={{ color: t.fg }} strokeWidth={2} />
              <span className="block text-[18px] font-semibold text-[#17113d] mt-1.5 tabular-nums">{c.available}</span>
              <span className="block text-[11px] text-[#6b6b7b] leading-tight">{c.name.replace(' Leave', '')}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/* ── Waiting for you (approvers) ────────────────────────────────────────── */
const requestSummary = (a) =>
  a._kind === 'compoff' ? `Comp-off · ${a.daysEarned} day(s)`
  : a._kind === 'regularization' ? 'Attendance regularization'
  : a._kind === 'wfh' ? 'Work from home'
  : a.leaveType === 'permission' ? `Permission · ${a.hours}h`
  : `${(a.leaveType || '').replace(/^./, c => c.toUpperCase())} leave · ${+a.totalDays} day${+a.totalDays === 1 ? '' : 's'}`;
const requestDates = (a) => {
  const d = a.workedDate || a.date || a.startDate;
  if (!d) return '';
  const f = (x) => new Date(String(x).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  return !a.endDate || String(a.startDate).slice(0, 10) === String(a.endDate).slice(0, 10) ? f(d) : `${f(a.startDate)} – ${f(a.endDate)}`;
};
function Approvals({ data, onAll }) {
  const { items, loading, acting, act, view, selfId } = data;
  const rows = items.slice(0, 5);
  return (
    <section className="hm-card hm-rise !p-0 overflow-hidden">
      <div className="flex items-center justify-between px-6 pt-5 pb-4">
        <div className="flex items-center gap-3">
          <span className="hm-head-icon"><ClipboardList size={18} /></span>
          <div>
            <h3 className="hm-title">Waiting for you</h3>
            <p className="text-[12px] text-[#9a9aa8] mt-0.5">{items.length ? `${items.length} request${items.length > 1 ? 's' : ''} need your decision` : 'Nothing to approve right now'}</p>
          </div>
        </div>
        {items.length > 0 && <button onClick={onAll} className="hm-link">View all {items.length} <ArrowRight size={13} /></button>}
      </div>
      {loading && <p className="px-6 pb-6 text-[13px] text-[#9a9aa8]">Loading…</p>}
      {!loading && rows.length > 0 && (
        <div className="hm-table">
          <div className="hm-tr hm-th">
            <span>Employee</span><span>Request</span><span>Dates</span><span className="text-right">Action</span>
          </div>
          {rows.map(a => {
            const busy = acting === a._id;
            const canAct = a.canAct !== false && a.employee?._id !== selfId;
            return (
              <div key={a._id} className="hm-tr">
                <span className="flex items-center gap-3 min-w-0">
                  <Avatar person={a.employee} size={34} />
                  <span className="text-[13.5px] font-semibold text-[#17113d] truncate">{a.employee?.firstName} {a.employee?.lastName}</span>
                </span>
                <span className="text-[13px] text-[#4a4a5a] truncate">{requestSummary(a)}</span>
                <span className="text-[13px] text-[#6b6b7b] tabular-nums">{requestDates(a)}</span>
                <span className="flex items-center justify-end gap-1.5">
                  {canAct && (
                    <>
                      <button onClick={() => act(a, 'approved')} disabled={busy} className="hm-act hm-act-ok" title="Approve"><Check size={14} strokeWidth={2.6} /> Approve</button>
                      <button onClick={() => act(a, 'rejected')} disabled={busy} className="hm-act hm-act-no" title="Reject"><X size={14} strokeWidth={2.6} /></button>
                    </>
                  )}
                  <button onClick={() => view(a)} className="hm-act hm-act-view">View</button>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ── Staff marking (admins) — tucked away until needed ─────────────────── */
function Marking({ node }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="hm-card hm-rise !py-0">
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-center justify-between py-4">
        <span className="flex items-center gap-3">
          <span className="hm-head-icon"><Fingerprint size={18} /></span>
          <span className="text-left">
            <span className="hm-title block">Mark present / absent</span>
            <span className="block text-[12px] text-[#9a9aa8] mt-0.5">Record attendance for staff who do not check in themselves</span>
          </span>
        </span>
        <ChevronDown size={18} className={`text-[#6b6b7b] transition-transform duration-300 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="pb-5">{node}</div>}
    </section>
  );
}

/* ── Shortcuts ─────────────────────────────────────────────────────────── */
/* Each shortcut gets its own colour so the grid scans at a glance. */
const SC_TONES = [
  ['#eef6d6', '#5d7d17'], ['#ecebf8', '#4b3ca8'], ['#e3f3fb', '#1b7fa6'], ['#fdf1e4', '#c26a12'], ['#fdecef', '#c23b5a'],
  ['#e8f5ec', '#2f8f4e'], ['#f1edfc', '#6a48c9'], ['#fff6db', '#a07a06'], ['#e9f0fd', '#2563c9'],
];
/* Shortcuts fit the person: the set depends on the role, and the ones this
 * person opens most move to the front (counted on this browser). */
const USE_KEY = (id) => `nx-sc-use-${id || 'me'}`;
function Shortcuts({ links, userId, roleLabel }) {
  const [use, setUse] = useState(() => { try { return JSON.parse(localStorage.getItem(USE_KEY(userId)) || '{}'); } catch { return {}; } });
  const order = links.map((l, i) => ({ ...l, i, n: use[l.label] || 0 }))
    .sort((a, b) => (b.n - a.n) || (a.i - b.i)).slice(0, 9);
  const top = order[0]?.n > 1 ? order[0].label : null;
  const open = (l) => {
    const next = { ...use, [l.label]: (use[l.label] || 0) + 1 };
    setUse(next); try { localStorage.setItem(USE_KEY(userId), JSON.stringify(next)); } catch { /* private mode */ }
    l.onClick?.();
  };
  return (
    <section className="hm-card hm-rise flex flex-col" style={{ '--d': '340ms' }}>
      <div className="flex items-center justify-between">
        <h3 className="hm-title">Shortcuts</h3>
        <span className="text-[11.5px] text-[#9a9aa8]">Picked for {roleLabel} · most used first</span>
      </div>
      <div className="sc-grid">
        {order.map((l, i) => {
          const [bg, fg] = SC_TONES[l.i % SC_TONES.length];
          return (
            <button key={l.label} onClick={() => open(l)} className="sc-tile" style={{ '--bg': bg, '--fg': fg, '--i': i }}>
              {l.label === top && <span className="sc-hot" title="You use this most"><Flame size={10} /> Most used</span>}
              <span className="sc-ico"><l.icon size={18} strokeWidth={2} /></span>
              <span className="sc-label">{l.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/* ══ Bento tiles ═════════════════════════════════════════════════════════ */
function HelloTile({ user, att, now, cover, quote, author, dayLine, onCover, onNextQuote }) {
  const state = att.isCheckedOut ? 'done' : att.isCheckedIn ? 'in' : 'idle';
  return (
    <section className="bt-hello hm-rise" style={cover ? { '--bt-cover': `url("${cover}")` } : undefined}>
      <span className="bt-hello-bg" aria-hidden="true" />
      <span className="bt-hello-glow" aria-hidden="true" />
      <div className="relative flex items-start justify-between gap-3">
        <p className="bt-eyebrow"><DayIcon h={now.getHours()} size={13} /> {greetingFor(now.getHours())}</p>
        <div className="flex items-center gap-2">
          <span className="bt-date">{now.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
          {onCover && <button onClick={onCover} className="bt-ghost" title="Change the background image"><ImagePlus size={14} /></button>}
        </div>
      </div>
      <h1 className="bt-name relative">{user?.firstName || 'there'}<em>.</em></h1>
      <p className="relative text-[13.5px] text-white/80 mt-1">{dayLine}</p>

      <div className="relative mt-auto pt-5 flex items-end justify-between gap-4 flex-wrap">
        <div>
          <span className={`bt-state bt-state-${state}`}><i />{state === 'in' ? 'Checked in' : state === 'done' ? 'Checked out' : 'Not checked in'}</span>
          <p className="bt-clock">{att.hrs}:{att.mins}<span>{att.secs}</span></p>
          <p className="text-[11.5px] text-white/60 mt-1">{state !== 'idle' && att.checkInText ? `In at ${att.checkInText}` : 'Worked today'}</p>
        </div>
        {state === 'idle' && <button onClick={att.onCheckIn} disabled={att.loading} className="bt-cta bt-cta-go"><LogIn size={16} /> Check in</button>}
        {state === 'in' && <button onClick={att.onCheckOut} disabled={att.loading} className="bt-cta bt-cta-out"><LogOut size={16} /> Check out</button>}
        {state === 'done' && <button onClick={att.onCheckIn} disabled={att.loading} className="bt-cta bt-cta-soft"><LogIn size={16} /> Check in again</button>}
      </div>
      <button onClick={onNextQuote} className="relative mt-4 pt-3 border-t border-white/10 text-left w-full group" title="Show another quote">
        <span className="block text-[12.5px] text-white/75 group-hover:text-white transition-colors">“{quote}”</span>
        <span className="block text-[11px] text-white/45 mt-0.5">— {author}</span>
      </button>
    </section>
  );
}

function Ring2({ pct, color, children }) {
  const R = 26, C = 2 * Math.PI * R;
  const [p, setP] = useState(0);
  useEffect(() => { const t = setTimeout(() => setP(Math.max(0, Math.min(1, pct || 0))), 120); return () => clearTimeout(t); }, [pct]);
  return (
    <span className="relative inline-flex w-[64px] h-[64px] flex-shrink-0">
      <svg viewBox="0 0 64 64" className="w-full h-full -rotate-90">
        <circle cx="32" cy="32" r={R} fill="none" stroke="#efeff5" strokeWidth="6" />
        <circle cx="32" cy="32" r={R} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - p)} style={{ transition: 'stroke-dashoffset 1.1s cubic-bezier(.2,.8,.2,1)' }} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center">{children}</span>
    </span>
  );
}

function BalanceTile({ card, label, unit, total, color, icon: Icon, onClick, delay, emptyHint, resetNote }) {
  const avail = card?.available;
  const loading = card === undefined;
  const used = total != null && avail != null ? Math.max(0, Math.round((total - avail) * 100) / 100) : null;
  const pct = total ? (Number(avail) || 0) / total : avail > 0 ? 1 : 0;
  const empty = !loading && !total && !(avail > 0);
  const ringTip = total ? `${Math.round(pct * 100)}% of your ${label.toLowerCase()} is still left` : undefined;
  return (
    <button onClick={onClick} className="bt-tile bt-bal hm-rise text-left" style={{ '--d': delay, '--bt-c': color }}
      aria-label={`${label}: ${avail ?? 'unknown'} ${unit} left${total ? ` of ${total}` : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <span className="bt-ico" style={{ background: `${color}1a`, color }}><Icon size={16} /></span>
        <span title={ringTip}>
          <Ring2 pct={pct} color={color}>
            {total
              ? <span className="text-center leading-none"><span className="block text-[11px] font-semibold text-[#17113d] tabular-nums">{Math.round(pct * 100)}%</span><span className="block text-[8.5px] text-[#9a9aa8] mt-0.5">left</span></span>
              : <Icon size={16} style={{ color: empty ? '#c4c4cf' : color }} />}
          </Ring2>
        </span>
      </div>
      <p className="mt-auto text-[24px] font-semibold text-[#17113d] tabular-nums leading-none">
        {loading ? <span className="inline-block w-10 h-6 rounded-md sk align-middle" /> : <CountUp value={avail} />}
        <span className="text-[12px] font-medium text-[#9a9aa8] ml-1">{unit} left</span>
      </p>
      <p className="text-[12.5px] font-medium text-[#4a4a5a] mt-1.5">{label}</p>
      <p className="text-[11px] text-[#9a9aa8] truncate">
        {empty && emptyHint ? emptyHint
          : total ? <>of {total} {unit}{used != null ? ` · ${used} used` : ''}{resetNote ? ` · ${resetNote}` : ''}</>
          : 'available to use'}
      </p>
    </button>
  );
}

function ActionTile({ t, delay }) {
  const tone = TILE_TONES[t.tone];
  return (
    <button onClick={t.onClick} className="bt-tile bt-act hm-rise text-left" style={{ '--d': delay, '--bt-bg': tone.bg, '--bt-fg': tone.fg }}>
      <span className="bt-act-ico"><t.icon size={20} strokeWidth={2} /></span>
      <span className="mt-auto block text-[14px] font-semibold text-[#17113d]">{t.title}</span>
      <span className="flex items-center justify-between text-[11.5px] text-[#8a8a98] mt-0.5">{t.sub}<ArrowRight size={14} className="bt-act-arrow" /></span>
    </button>
  );
}


/* ── Weekly wellbeing check-in — only when HR has switched it on, and only
 * until the person has answered for this week. ───────────────────────────── */
function WellbeingPrompt() {
  const [st, setSt] = useState(null);
  const load = () => api.get('/benefits/my').then(r => setSt({ on: r.data.data.settings.checkinEnabled, done: !!r.data.data.checkin })).catch(() => setSt(null));
  useEffect(() => { load(); }, []);
  const [thanks, setThanks] = useState(false);
  if (!st?.on || (st.done && !thanks)) return null;
  return (
    <div className="v4-c12"><section className="hm-card hm-rise">
      <h3 className="text-[15px] font-semibold text-[#17113d] px-5 pt-4">{thanks ? 'Thanks for checking in 💜' : 'How are you this week?'}</h3>
      {!thanks && <p className="text-[12.5px] text-[#8a8a98] px-5 pb-2">One tap. Private — HR only sees anonymous totals.</p>}
      {!thanks && <CheckinCard compact checkin={null} onSaved={() => { setThanks(true); setTimeout(() => { setSt(x => ({ ...x, done: true })); setThanks(false); }, 2500); }} />}
    </section></div>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */
export default function HomeOverview(props) {
  const go = useNavigate();
  const {
    user, att, weekDays, leaveCards, announcements, location, workMode, holidays = [], cover = null, shift = null,
    manager, deptMembers, loadingDeptMembers, approvalsNode, approvalsCount, markingNode, exitNode, actions, approvals,
  } = props;

  const [stats, setStats] = useState(null);
  const [mySpace, setMySpace] = useState({ birthdays: [], newHires: [] });
  const [recentAnn, setRecentAnn] = useState([]);
  useEffect(() => {
    // `announcements` (from Dashboard) is the pinned set with read state;
    // the general list fills in everything else that's recent.
    api.get('/announcements').then(r => setRecentAnn(r.data.data || [])).catch(() => {});
    api.get('/dashboard/stats').then(r => setStats(r.data.data)).catch(() => {});
    api.get('/dashboard/my-space').then(r => setMySpace(r.data.data || { birthdays: [], newHires: [] })).catch(() => {});
  }, []);

  const now = new Date();
  const approver = approvalsNode != null;
  const [quoteIdx, setQuoteIdx] = useState(() => dayIndex() % QUOTES.length);
  const [quote, author] = QUOTES[quoteIdx];
  // One line that knows where the person's day is.
  const dayLine = (() => {
    const h = now.getHours();
    const waiting = approver && approvalsCount > 0 ? ` · ${approvalsCount} request${approvalsCount > 1 ? 's' : ''} waiting for you` : '';
    if (att.isCheckedOut) return `Day wrapped up — ${+att.hrs}h ${+att.mins}m logged. See you tomorrow.` + waiting;
    if (att.isCheckedIn) return `You're ${+att.hrs}h ${+att.mins}m into your day. Keep it going.` + waiting;
    if (h < 12) return 'Ready when you are — check in to start your day.' + waiting;
    return "You haven't checked in yet today." + waiting;
  })();
  const allAnnouncements = useMemo(() => {
    const pinnedIds = new Set(announcements.map(a => a._id));
    const rest = recentAnn
      .filter(a => !pinnedIds.has(a._id) && (!a.expiresAt || new Date(a.expiresAt) > new Date()))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return [...announcements, ...rest];
  }, [announcements, recentAnn]);

  const tiles = useMemo(() => [
    { title: 'Apply Leave', sub: 'Take time off', icon: CalendarDays, tone: 'green', onClick: actions.applyLeave },
    { title: 'My Attendance', sub: 'Hours & history', icon: Fingerprint, tone: 'blue', onClick: actions.attendance },
    actions.payroll
      ? { title: 'View Payslip', sub: 'Salary details', icon: FileText, tone: 'orange', onClick: actions.payroll }
      : { title: 'Work From Home', sub: 'Request WFH', icon: HomeIcon, tone: 'orange', onClick: actions.wfh },
    { title: 'My Requests', sub: 'Track requests', icon: ClipboardList, tone: 'purple', onClick: actions.requests },
    { title: 'Learning Portal', sub: 'Grow your skills', icon: GraduationCap, tone: 'teal', onClick: () => window.open(LMS_URL, '_blank', 'noopener') },
    { title: 'Directory', sub: 'Find colleagues', icon: Users, tone: 'blue', onClick: actions.directory },
  ], [actions]); // eslint-disable-line react-hooks/exhaustive-deps

  const links = [
    { label: 'HR Policies', icon: BookOpen, onClick: actions.policies },
    { label: 'IT Support', icon: LifeBuoy, onClick: () => go('/help?support=1') },
    { label: 'Documents', icon: FolderOpen, onClick: actions.documents },
    { label: 'HR Letters', icon: Mail, onClick: actions.letters },
    { label: 'My Profile', icon: UserRound, onClick: actions.profile },
    { label: 'Org Chart', icon: Network, onClick: actions.orgChart },
  ];

  // Role-based shortcut set — what each kind of user actually reaches for.
  const SC = {
    leave: { label: 'Apply Leave', icon: CalendarDays, onClick: actions.applyLeave },
    payslip: actions.payroll && { label: 'My Payslip', icon: Wallet, onClick: actions.payroll },
    wfh: { label: 'Work From Home', icon: HomeIcon, onClick: actions.wfh },
    reg: { label: 'Regularize', icon: Clock3, onClick: actions.regularize },
    requests: { label: 'My Requests', icon: ClipboardList, onClick: actions.requests },
    claim: { label: 'Expense Claim', icon: Receipt, onClick: () => go('/more-services/compensation') },
    letters: { label: 'HR Letters', icon: Mail, onClick: actions.letters },
    docs: { label: 'Documents', icon: FolderOpen, onClick: actions.documents },
    policies: { label: 'HR Policies', icon: BookOpen, onClick: actions.policies },
    it: { label: 'IT Support', icon: LifeBuoy, onClick: () => go('/help?support=1') },
    learn: { label: 'Learning', icon: GraduationCap, onClick: () => window.open(LMS_URL, '_blank', 'noopener') },
    approvals: { label: 'Approvals', icon: CheckSquare, onClick: actions.approvals },
    teamCal: { label: 'Team Calendar', icon: CalendarDays, onClick: () => go('/team/calendar') },
    teamAtt: { label: 'Team Attendance', icon: Users, onClick: () => go('/attendance/team') },
    reports: { label: 'Reports', icon: BarChart3, onClick: () => go('/reports') },
    employees: { label: 'Employees', icon: Users, onClick: () => go('/employees') },
    payrun: { label: 'Run Payroll', icon: Play, onClick: () => go('/payroll/run') },
    settings: { label: 'Settings', icon: Settings, onClick: () => go('/settings') },
    org: { label: 'Org Chart', icon: Network, onClick: actions.orgChart },
    dir: { label: 'Directory', icon: Users, onClick: actions.directory },
  };
  const pick = (...k) => k.map(x => SC[x]).filter(Boolean);
  // Narrower than approver — team_incharge carries no /reports route (see
  // App.jsx), so offering the shortcut was a dead end that bounced to Home.
  const canReports = ['admin', 'director', 'hr_admin', 'manager'].includes(user?.role);
  const shortcutLinks = isFullAccess(user)
    ? pick('approvals', 'employees', 'reports', 'payrun', 'teamAtt', 'settings', 'leave', 'letters', 'org')
    : approver
      ? pick('approvals', 'teamAtt', 'teamCal', ...(canReports ? ['reports'] : []), 'leave', 'reg', 'requests', 'payslip', 'dir')
      : pick('leave', 'reg', 'wfh', 'payslip', 'requests', 'claim', 'letters', 'docs', 'it', 'learn', 'policies');

  const bal = (code) => leaveCards.find(c => c.code === code);
  const casual = bal('casual'), perm = bal('permission'), comp = bal('comp_off');
  const moreLinks = [
    { label: 'My Requests', icon: ClipboardList, onClick: actions.requests },
    { label: 'Learning', icon: GraduationCap, onClick: () => window.open(LMS_URL, '_blank', 'noopener') },
    { label: 'Directory', icon: Users, onClick: actions.directory },
    ...links,
  ];

  return (
    <div className="hm-canvas v4-wrap">
      <V4Banner user={user} cover={cover} badge={props.coverBadge} joinedOn={props.joinedOn} location={location} actions={actions} holiday={holidays[0]} />



      <AttentionStrip manager={manager} popup />

      <div className="v4-split">
        <V4MePanel user={user} att={att} shift={shift} manager={manager} members={deptMembers} workMode={workMode} actions={actions} />
        <div className="v4-grid12 content-start">
          {exitNode && <div className="v4-c12" id="home-section-exit">{exitNode}</div>}
          <MyOnboardingCard />
          <PendingPoliciesCard />
          <WellbeingPrompt />
          {approver && <ManagerBrief onApprovals={actions.approvals} />}
          <div className="v4-c7">{approver
            ? <V4TeamNow onOpen={() => window.location.assign('/attendance/team')} onPerson={actions.openPerson} />
            : <V4MyWeek weekDays={weekDays} shift={shift} att={att} onOpen={actions.attendance} />}</div>
          <div className="v4-c5"><V4Leave leaveCards={leaveCards} onApply={actions.applyLeaveOf} onOpen={actions.leave} /></div>
          <div className="v4-c8"><V4Month att={att} actions={actions} /></div>
          <div className="v4-c4">{approver ? <V4Inbox approvals={approvals} onAll={actions.approvals} /> : <V4Requests />}</div>
        <div className="v4-c12"><Shortcuts links={shortcutLinks} userId={user?._id}
          roleLabel={isFullAccess(user) ? 'admin & HR' : approver ? 'team leads' : 'you'} /></div>
        <div className="v4-c12">
          {allAnnouncements.length || (mySpace.birthdays || []).length || (mySpace.newHires || []).length
            ? <Announcements items={allAnnouncements} birthdays={mySpace.birthdays || []} newHires={mySpace.newHires || []}
                onOpen={actions.openAnnouncement} onAll={actions.announcements} onPerson={actions.openPerson} />
            : <div className="v4-quiet"><span className="v4-quiet-ico"><Megaphone size={16} /></span>
                <span className="flex-1"><b>All quiet from HR</b><small>New announcements, events and policy updates will show up here.</small></span>
                <button onClick={actions.announcements} className="v4-link !p-0 !m-0">View all <ArrowRight size={13} /></button></div>}
        </div>
        </div>
      </div>

      <div className="v4-grid12 mt-4">

        {markingNode && <div className="v4-c12"><Marking node={markingNode} /></div>}
      </div>

      <p className="text-[12px] text-[#9a9aa8] mt-6">© {now.getFullYear()} AltiusNxt. All rights reserved.</p>
    </div>
  );
}
