import React, { useEffect, useState } from 'react';
import { Users, Search, Phone, Mail, Clock, CalendarDays } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { to12 } from '../moreservices/shift/shiftGrid';
import {
  Avatar, PresenceBadge, DirectScopeNote, Spinner, Empty, fmtTime,
  useTeamScope, ScopeSwitch, withScope,
} from './teamShared';
import { useFormat } from '../../utils/datetime';

/* ── Reportees ────────────────────────────────────────────────────────────
 *  A card per direct report: who they are, where they stand today, and the
 *  shift they are measured against.
 *
 *  `showLeaveBooked` adds the year's booked total, which is what the Leave
 *  Tracker's Team → Reportees tab shows and the Attendance one does not. One
 *  component with a flag rather than two pages, because the identity half of
 *  the card is identical and would otherwise drift.
 *
 *  `onOpen` makes the card open that person, and is passed only by the
 *  workspace that has somewhere in its OWN section to send you — Attendance
 *  has a per-employee attendance screen, the Leave Tracker does not, and a
 *  card that jumped out of Leave Tracker into Attendance is the kind of
 *  cross-section hop these workspaces were built to stop. Absent it the card
 *  is the plain tile it has always been, not a button that does nothing.
 * ────────────────────────────────────────────────────────────────────────── */
export default function Reportees({ showLeaveBooked = false, embedded = false, onOpen = null, scopeKey = null }) {
  const { timeFormat } = useFormat();
  const [rows, setRows] = useState([]);
  const [directIds, setDirectIds] = useState(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const scope = useTeamScope(scopeKey);

  /* All lists people further down whose own pages refuse this caller, so in
   * that view only a direct report's card opens. */
  useEffect(() => {
    let live = true;
    setLoading(true);
    const scoped = withScope('/team/reportees', scope);
    const reporteesUrl = scoped + (showLeaveBooked ? `${scoped.includes('?') ? '&' : '?'}casualBalance=1` : '');
    Promise.all([
      api.get(reporteesUrl),
      scope.scope === 'all' ? api.get('/team/reportees') : null,
    ])
      .then(([r, direct]) => {
        if (!live) return;
        setRows(r.data.data || []);
        setDirectIds(direct ? new Set((direct.data.data || []).map(p => String(p.id))) : null);
      })
      .catch(err => {
        if (live) toast.error(err.response?.data?.message || 'Could not load your reportees');
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [scope.scope]);

  const term = q.trim().toLowerCase();
  const shown = term
    ? rows.filter(p =>
        `${p.firstName} ${p.lastName}`.toLowerCase().includes(term) ||
        (p.employeeId || '').toLowerCase().includes(term) ||
        (p.designation || '').toLowerCase().includes(term))
    : rows;

  const PRES = [
    ['in', 'In', '#2f8f4e', '#e8f5ec'],
    ['yetToCheckIn', 'Yet to check in', '#a06a0a', '#fdf4e3'],
    ['onLeave', 'On leave', '#6b4ba8', '#f4eefb'],
    ['out', 'Checked out', '#6e6d80', '#f1f1f5'],
  ];
  const countOf = (k) => rows.filter(p => (p.presence || 'yetToCheckIn') === k).length;
  const [only, setOnly] = useState(null);
  const visible = only ? shown.filter(p => (p.presence || 'yetToCheckIn') === only) : shown;

  return (
    <div className={`${embedded ? 'p-5' : 'px-6 py-5'} min-h-full bg-[#f6f7fa] space-y-5`}>
      {!embedded && (
        <div className="flex flex-wrap items-end gap-4">
          <div className="mr-auto">
            <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Reportees</h1>
            <p className="text-[13px] text-[#8a8a98] mt-0.5">The people who report to you, and where each of them stands today.</p>
          </div>
        </div>
      )}

      {/* Today, in one row — each tile filters the cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {PRES.map(([k, l, fg, bg]) => {
          const n = countOf(k);
          const on = only === k;
          return (
            <button key={k} onClick={() => setOnly(on ? null : k)}
              className={`att-kpi !p-4 text-left flex items-center gap-3 ${on ? '!border-[#2a2260] shadow-[0_0_0_3px_rgba(42,34,96,.1)]' : ''}`}>
              <span className="w-10 h-10 rounded-xl flex items-center justify-center text-[17px] font-semibold tabular-nums" style={{ background: bg, color: fg }}>{n}</span>
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] font-semibold text-[#17113d]">{l}</span>
                <span className="block mt-1.5 h-1.5 rounded-full bg-[#f1f1f5] overflow-hidden">
                  <span className="block h-full rounded-full att-kpi-bar" style={{ width: `${rows.length ? (n / rows.length) * 100 : 0}%`, background: fg }} />
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <section className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 px-5 py-3.5 border-b border-[#efeff4]">
          <div className="relative w-full max-w-xs">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search reportees…"
              className="h-9 w-full pl-8 pr-3 rounded-xl bg-[#f6f6f9] border border-transparent focus:bg-white text-[13px] outline-none" />
          </div>
          {only && (
            <button onClick={() => setOnly(null)} className="h-8 pl-3 pr-2 rounded-full bg-[#ecebf6] text-[#2a2260] text-[12px] font-semibold flex items-center gap-1">
              {PRES.find(x => x[0] === only)?.[1]} <span className="w-4 h-4 rounded-full hover:bg-white flex items-center justify-center">×</span>
            </button>
          )}
          <div className="ml-auto flex items-center gap-3">
            <div className="text-right">
              <p className="text-[12.5px] font-semibold text-[#4a4a5a]">{rows.length} reportee{rows.length === 1 ? '' : 's'}</p>
              <DirectScopeNote scope={scope.scope} />
            </div>
            <ScopeSwitch ctl={scope} />
          </div>
        </div>

        {loading ? <Spinner /> : visible.length === 0 ? (
          <Empty icon={Users}
            title={rows.length === 0 ? 'Nobody reports to you yet' : 'No reportee matches that'}
            sub={rows.length === 0
              ? 'A reporting manager or approving authority has to point at you before anyone appears here.'
              : 'Clear the search or the filter to see the whole team.'} />
        ) : (
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {visible.map(p => {
              const open = onOpen && (!directIds || directIds.has(String(p.id))) ? onOpen : null;
              const pres = PRES.find(x => x[0] === (p.presence || 'yetToCheckIn')) || PRES[1];
              return (
                <div key={p.id}
                  {...(open ? {
                    role: 'button', tabIndex: 0,
                    onClick: () => open(p),
                    onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(p); } },
                    title: `Open ${p.firstName}'s attendance`,
                  } : {})}
                  className={`group relative rounded-2xl border border-[#ececf2] p-4 transition-all hover:border-[#dcdbe8] hover:-translate-y-0.5 hover:shadow-[0_18px_34px_-26px_rgba(23,17,61,.45)] ${open ? 'cursor-pointer' : ''}`}>
                  <span className="absolute left-0 top-4 bottom-4 w-[3px] rounded-r-full" style={{ background: pres[2] }} />
                  <div className="flex items-start gap-3">
                    <Avatar person={p} size={46} />
                    <div className="flex-1 min-w-0">
                      <p className="text-[14px] font-semibold text-[#17113d] truncate">{p.firstName} {p.lastName}</p>
                      <p className="text-[12px] text-[#8a8a98] truncate">{p.designation || 'No designation'} · {p.employeeId || '—'}</p>
                    </div>
                    <PresenceBadge person={p} />
                  </div>

                  <div className={`mt-3.5 grid ${showLeaveBooked ? 'grid-cols-3' : 'grid-cols-2'} gap-2`}>
                    <div className="rounded-xl bg-[#f8f8fb] px-3 py-2">
                      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[#9a9aa8]">Shift</p>
                      <p className={`text-[12.5px] mt-0.5 truncate ${p.shift?.name ? 'text-[#17113d] font-medium' : 'text-[#9a9aa8]'}`}>
                        {p.shift?.name ? (p.shift.startTime && p.shift.endTime ? `${to12(p.shift.startTime, timeFormat)} – ${to12(p.shift.endTime, timeFormat)}` : p.shift.name) : 'Not assigned'}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#f8f8fb] px-3 py-2">
                      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[#9a9aa8]">{showLeaveBooked ? 'Leave booked' : 'Today'}</p>
                      <p className="text-[12.5px] mt-0.5 truncate text-[#17113d] font-medium">
                        {showLeaveBooked
                          ? `${Number(p.leaveBookedThisYear) || 0} day${Number(p.leaveBookedThisYear) === 1 ? '' : 's'}`
                          : p.checkIn ? `In ${fmtTime(p.checkIn, timeFormat)}${p.checkOut ? ` · Out ${fmtTime(p.checkOut, timeFormat)}` : ''}` : <span className="text-[#9a9aa8] font-normal">No punch yet</span>}
                      </p>
                    </div>
                    {showLeaveBooked && (
                      <div className="rounded-xl bg-[#f8f8fb] px-3 py-2">
                        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[#9a9aa8]">Casual leave</p>
                        <p className="text-[12.5px] mt-0.5 truncate text-[#17113d] font-medium">
                          {p.casualLeaveBalance === null || p.casualLeaveBalance === undefined
                            ? <span className="text-[#9a9aa8] font-normal">—</span>
                            : `${Number(p.casualLeaveBalance)} day${Number(p.casualLeaveBalance) === 1 ? '' : 's'} left`}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex items-center gap-2" onClick={e => e.stopPropagation()}>
                    {p.email && <a href={`mailto:${p.email}`} title={p.email} className="h-8 px-2.5 rounded-lg bg-[#f6f6f9] text-[#4a4a5a] hover:bg-[#ecebf3] hover:text-[#2a2260] text-[12px] font-medium flex items-center gap-1.5"><Mail size={13} /> Email</a>}
                    {p.phone && <a href={`tel:${p.phone}`} title={p.phone} className="h-8 px-2.5 rounded-lg bg-[#f6f6f9] text-[#4a4a5a] hover:bg-[#e8f5ec] hover:text-[#2f8f4e] text-[12px] font-medium flex items-center gap-1.5"><Phone size={13} /> Call</a>}
                    {p.workLocation && <span className="ml-auto text-[11.5px] text-[#9a9aa8] truncate">{p.workLocation}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

const Line = ({ icon: Icon, text, muted = false }) => (
  <p className={`flex items-center gap-1.5 text-[13px] ${muted ? 'text-slate-400' : 'text-slate-600'}`}>
    <Icon size={13} className="text-slate-400 flex-shrink-0" />
    <span className="truncate">{text}</span>
  </p>
);
