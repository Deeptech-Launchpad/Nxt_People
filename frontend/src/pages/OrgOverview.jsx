/**
 * OrgOverview — the company at a glance.
 *
 * Clean, professional layout in the app's palette (matches New hires and
 * Departments): today's attendance as one readable strip, the teams ranked by
 * size (each opens that department), and every service grouped by what you
 * are trying to do, with a quick filter.
 */
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CalendarCheck, Clock, CalendarDays, Trophy, FileText, Plane, Wallet, CheckSquare, FileCheck,
  ChevronRight, MapPin, Search, X, UserCheck, Palmtree, Hourglass, Inbox, ArrowUpRight,
} from 'lucide-react';
import api from '../utils/api';
import { useFunctionAccess } from '../context/FunctionAccessContext';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';
import { Page, tintOf } from '../components/page/Kit';
import '../components/celebrate/celebrate.css';

const MANAGER_ROLES = ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'];

const SERVICE_GROUPS = [
  { title: 'Time & attendance', items: [
    { icon: CalendarCheck, label: 'Attendance',   text: 'Check in, view your days',     tint: ['#ecebf6', '#2a2260'], to: '/attendance/my' },
    { icon: CalendarDays,  label: 'Leave',        text: 'Balances and time off',         tint: ['#e8f5ec', '#2f8f4e'], to: '/leave-tracker/summary' },
    { icon: Clock,         label: 'Time tracker', text: 'Log hours against projects',    tint: ['#e6f6fc', '#1b7fa6'], to: '/time-tracker/timelogs' },
  ] },
  { title: 'Work & growth', items: [
    { icon: CheckSquare,   label: 'Tasks',        text: 'What needs your attention',     tint: ['#ecebf6', '#2a2260'], to: '/dashboard' },
    { icon: Trophy,        label: 'Performance',  text: 'Goals and reviews',             tint: ['#fdf4e3', '#a06a0a'], to: '/performance/goals' },
  ] },
  { title: 'Requests & documents', items: [
    { icon: Wallet,        label: 'Claims',       text: 'Get expenses reimbursed',       tint: ['#e8f5ec', '#2f8f4e'], to: '/more-services/compensation' },
    { icon: Plane,         label: 'Travel',       text: 'Plan and approve trips',        tint: ['#e6f6fc', '#1b7fa6'], to: '/more-services/travel' },
    { icon: FileCheck,     label: 'HR letters',   text: 'Request official letters',      tint: ['#fdeeee', '#b84a4a'], to: '/more-services/hr-letters' },
    { icon: FileText,      label: 'Files',        text: 'Your documents, in one place',  tint: ['#f4eefb', '#6b4ba8'], to: '/more-services/files' },
  ] },
];

/* ── Company composition donut — hover a slice to read it, click to open ── */
function Donut({ data, total, onPick }) {
  const [hover, setHover] = useState(null);
  const R = 70, C = 2 * Math.PI * R, GAP = data.length > 1 ? 2.5 : 0;
  let acc = 0;
  const slices = data.map(([name, n]) => {
    const len = (n / Math.max(1, total)) * C;
    const s = { name, n, color: tintOf(name)[1], dash: Math.max(0.5, len - GAP), offset: -acc };
    acc += len;
    return s;
  });
  const h = slices.find(s => s.name === hover);
  return (
    <div className="relative w-[220px] h-[220px]">
      <svg viewBox="0 0 180 180" className="w-full h-full -rotate-90">
        <circle cx="90" cy="90" r={R} fill="none" stroke="#f1f1f6" strokeWidth="22" />
        {slices.map(s => (
          <circle key={s.name} cx="90" cy="90" r={R} fill="none" stroke={s.color} strokeWidth={hover === s.name ? 28 : 22}
            strokeDasharray={`${s.dash} ${C - s.dash}`} strokeDashoffset={s.offset}
            className="co-slice" style={{ opacity: hover && hover !== s.name ? .3 : 1 }}
            onMouseEnter={() => setHover(s.name)} onMouseLeave={() => setHover(null)} onClick={() => onPick(s.name)}>
            <title>{`${s.name}: ${s.n}`}</title>
          </circle>
        ))}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-12 text-center">
        <span className="text-[30px] font-semibold text-[#17113d] leading-none tabular-nums">{h ? h.n : total}</span>
        <span className="text-[11.5px] text-[#8a8a98] mt-1.5 leading-tight line-clamp-2">{h ? h.name : 'people'}</span>
        {h && <span className="text-[11px] font-semibold mt-1" style={{ color: h.color }}>{Math.round((h.n / Math.max(1, total)) * 100)}%</span>}
      </div>
    </div>
  );
}

export default function OrgOverview() {
  const navigate = useNavigate();
  const { can } = useFunctionAccess();
  const { user } = useAuth() || {};
  const isManager = MANAGER_ROLES.includes(user?.role);
  const [stats, setStats] = useState(null);
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [find, setFind] = useState('');

  useEffect(() => {
    Promise.allSettled([
      api.get('/dashboard/stats').then(r => setStats(r.data.data)).catch(err => toast.error(err.response?.data?.message || 'Failed to load org stats')),
      api.get('/org/directory').then(r => setPeople(r.data.data || [])).catch(() => {}),
    ]).finally(() => setLoading(false));
  }, []);

  const total = stats?.totalEmployees ?? people.length;
  const present = stats?.present ?? 0;
  const onLeave = stats?.onLeave ?? 0;
  const pending = stats?.pendingLeaves ?? 0;
  const notIn = Math.max(0, total - present - onLeave);
  const pct = total ? Math.round((present / total) * 100) : 0;

  const tally = (key) => Object.entries(people.reduce((m, p) => { const k = p[key] || 'Unassigned'; m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
  const depts = tally('department');
  const locs = tally('workLocation').filter(([l]) => l !== 'Unassigned');
  const maxDept = Math.max(1, ...depts.map(([, n]) => n));

  const now = new Date();
  const dateLine = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const weekend = now.getDay() === 0 || now.getDay() === 6;

  // Today's strip — each number goes where you can act on it.
  const today = [
    { icon: UserCheck, label: 'In today', value: present, hint: `${pct}% of the company`, tone: '#2f8f4e', to: isManager ? '/attendance/team' : '/attendance/my' },
    { icon: Palmtree, label: 'On leave', value: onLeave, hint: onLeave ? 'Away today' : 'Everyone is around', tone: '#a06a0a', to: '/leave-tracker/summary' },
    { icon: Hourglass, label: 'Not checked in', value: notIn, hint: weekend ? "It's the weekend" : 'Yet to start the day', tone: '#6b6b7b', to: isManager ? '/attendance/team' : '/attendance/my' },
    { icon: Inbox, label: 'Pending requests', value: pending, hint: pending ? 'Waiting for a decision' : 'All caught up', tone: '#2a2260', to: isManager ? '/approvals' : '/leave-tracker/requests' },
  ];

  const q = find.trim().toLowerCase();
  const groups = SERVICE_GROUPS
    .map(g => ({ ...g, items: g.items.filter(s => !q || `${s.label} ${s.text}`.toLowerCase().includes(q)) }))
    .filter(g => g.items.length);

  // Attendance split bar: in / leave / not in.
  const split = total ? [[present, '#2f8f4e'], [onLeave, '#e3a21a'], [notIn, '#e3e3ea']] : [];

  return (
    <Page>
      {/* ── Header ───────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto min-w-0">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Company</h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-[12.5px] text-[#6b6b7b]">
            <span>{dateLine}</span>
            {!loading && (
              <>
                <span className="w-1 h-1 rounded-full bg-[#c4c4cf]" />
                <span><b className="font-semibold text-[#17113d]">{total}</b> people</span>
                <span className="w-1 h-1 rounded-full bg-[#c4c4cf]" />
                <span><b className="font-semibold text-[#17113d]">{depts.length}</b> departments</span>
                {locs.length > 0 && <><span className="w-1 h-1 rounded-full bg-[#c4c4cf]" /><span><b className="font-semibold text-[#17113d]">{locs.length}</b> {locs.length === 1 ? 'location' : 'locations'}</span></>}
              </>
            )}
          </div>
        </div>
      </div>

      {/* ── Today ────────────────────────────────────────────────────────── */}
      <section className="pro-card overflow-hidden">
        <div className="px-5 pt-4 pb-3 flex flex-wrap items-center gap-3">
          <h2 className="text-[14px] font-semibold text-[#17113d] mr-auto">Today at the company</h2>
          <span className="text-[12px] text-[#8a8a98]">{loading ? '…' : `${present} of ${total} checked in`}</span>
        </div>
        <div className="px-5">
          <div className="co-split">{split.map(([n, c], i) => <span key={i} style={{ width: `${(n / total) * 100}%`, background: c }} />)}</div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 mt-2.5 text-[11.5px] text-[#6b6b7b]">
            {[['In today', present, '#2f8f4e'], ['On leave', onLeave, '#e3a21a'], ['Not checked in', notIn, '#c9c9d4']].map(([l, n, c]) => (
              <span key={l} className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ background: c }} />{l} <b className="font-semibold text-[#17113d] tabular-nums">{loading ? '–' : n}</b></span>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 mt-4 border-t border-[#efeff4]">
          {today.map(s => (
            <button key={s.label} onClick={() => navigate(s.to)} className="co-stat group text-left">
              <span className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[12.5px] text-[#6b6b7b]"><s.icon size={15} style={{ color: s.tone }} /> {s.label}</span>
                <ArrowUpRight size={14} className="text-[#c4c4cf] group-hover:text-[#2a2260] transition-colors" />
              </span>
              <span className="block text-[26px] font-semibold text-[#17113d] leading-none tabular-nums mt-2.5">{loading ? '–' : s.value}</span>
              <span className="block text-[11.5px] text-[#9a9aa8] mt-1.5">{s.hint}</span>
            </button>
          ))}
        </div>
      </section>

      {/* ── Teams + composition — two cards, one height ─────────────────── */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-5 items-stretch">
        <section className="pro-card overflow-hidden flex flex-col">
          <div className="px-5 py-4 flex items-center justify-between border-b border-[#efeff4]">
            <div>
              <h2 className="text-[14px] font-semibold text-[#17113d]">Teams</h2>
              <p className="text-[12px] text-[#8a8a98] mt-0.5">Headcount by department · click to open</p>
            </div>
            <button onClick={() => navigate('/dept-tree')} className="pro-btn is-sm">All departments <ChevronRight size={13} /></button>
          </div>
          {loading ? (
            <div className="p-4 space-y-2">{[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="h-9 rounded-lg bg-[#f4f4f8] animate-pulse" />)}</div>
          ) : (
            <ul className="p-2 flex-1">
              {depts.map(([d, n]) => {
                const [bg, fg] = tintOf(d);
                return (
                  <li key={d}>
                    <button onClick={() => navigate(`/dept-tree?dept=${encodeURIComponent(d)}`)} className="co-team group">
                      <span className="w-7 h-7 rounded-lg flex items-center justify-center text-[10.5px] font-bold flex-shrink-0" style={{ background: bg, color: fg }}>
                        {(d.split(/[\s&–-]+/).filter(Boolean).length > 1 ? d.split(/[\s&–-]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('') : d.slice(0, 2)).toUpperCase()}
                      </span>
                      <span className="w-[36%] min-w-0 text-[13px] text-[#17113d] truncate text-left" title={d}>{d}</span>
                      <span className="co-team-bar flex-1"><span style={{ width: `${Math.max(3, (n / maxDept) * 100)}%`, background: fg }} /></span>
                      <span className="w-8 text-right text-[13px] font-semibold text-[#17113d] tabular-nums">{n}</span>
                      <span className="w-10 text-right text-[11.5px] text-[#9a9aa8] tabular-nums">{total ? Math.round((n / total) * 100) : 0}%</span>
                      <ChevronRight size={14} className="text-[#d0d0da] group-hover:text-[#2a2260] transition-colors flex-shrink-0" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {can('location_in_org_tab') && locs.length > 0 && (
            <div className="px-5 py-3 border-t border-[#efeff4] flex flex-wrap gap-1.5">
              {locs.map(([l, n]) => <span key={l} className="pro-tag !h-6 !px-2 !text-[11.5px] gap-1"><MapPin size={11} />{l} · {n}</span>)}
            </div>
          )}
        </section>

        <section className="pro-card overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[#efeff4]">
            <h2 className="text-[14px] font-semibold text-[#17113d]">Company composition</h2>
            <p className="text-[12px] text-[#8a8a98] mt-0.5">Hover a slice to read it, click to open the team</p>
          </div>
          <div className="flex-1 flex items-center justify-center p-6">
            {loading ? <div className="w-[220px] h-[220px] rounded-full border-[22px] border-[#f1f1f6] animate-pulse" />
              : <Donut data={depts} total={people.length} onPick={(d) => navigate(`/dept-tree?dept=${encodeURIComponent(d)}`)} />}
          </div>
          <div className="grid grid-cols-3 border-t border-[#efeff4]">
            {[
              ['Largest team', depts[0] ? depts[0][1] : 0, depts[0] ? depts[0][0] : '—'],
              ['Average size', depts.length ? Math.round(people.length / depts.length) : 0, 'people per team'],
              ['Solo teams', depts.filter(([, n]) => n === 1).length, 'one-person teams'],
            ].map(([l, v, sub]) => (
              <div key={l} className="co-fact">
                <p className="pro-label">{l}</p>
                <p className="text-[22px] font-semibold text-[#17113d] leading-none tabular-nums mt-2">{loading ? '–' : v}</p>
                <p className="text-[11.5px] text-[#9a9aa8] mt-1 truncate" title={sub}>{sub}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* ── Services — full width, one column per group ──────────────────── */}
      <section className="pro-card overflow-hidden">
        <div className="px-5 py-4 flex flex-wrap items-center gap-3 border-b border-[#efeff4]">
          <div className="mr-auto">
            <h2 className="text-[14px] font-semibold text-[#17113d]">Services</h2>
            <p className="text-[12px] text-[#8a8a98] mt-0.5">Everything the company offers you, one click away</p>
          </div>
          <div className="relative w-60">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
            <input value={find} onChange={e => setFind(e.target.value)} placeholder="Find a service…"
              className="h-9 w-full pl-7 pr-7 rounded-lg bg-[#f7f7fa] border border-[#ececf2] text-[12.5px] outline-none focus:bg-white focus:border-[#2a2260] transition" />
            {find && <button onClick={() => setFind('')} aria-label="Clear" className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded flex items-center justify-center text-[#9a9aa8] hover:bg-[#ececf2]"><X size={12} /></button>}
          </div>
        </div>
        {groups.length === 0 ? (
          <p className="p-8 text-center text-[12.5px] text-[#8a8a98]">No service matches “{find.trim()}”.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3">
            {groups.map(g => (
              <div key={g.title} className="co-group">
                <p className="pro-label px-3 pb-2">{g.title}</p>
                {g.items.map(({ icon: Icon, label, text, tint, to }) => (
                  <button key={label} onClick={() => navigate(to)} className="co-service group">
                    <span className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 transition-transform group-hover:scale-105" style={{ background: tint[0], color: tint[1] }}><Icon size={17} /></span>
                    <span className="flex-1 min-w-0 text-left">
                      <span className="block text-[13.5px] font-medium text-[#17113d]">{label}</span>
                      <span className="block text-[12px] text-[#8a8a98] truncate">{text}</span>
                    </span>
                    <ChevronRight size={15} className="text-[#d0d0da] group-hover:text-[#2a2260] group-hover:translate-x-0.5 transition-all flex-shrink-0" />
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </section>
    </Page>
  );
}
