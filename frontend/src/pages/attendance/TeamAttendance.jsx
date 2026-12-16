import React, { useState, useEffect } from 'react';
import { Search, Phone, ChevronDown } from 'lucide-react';
import { EditEntryButton } from '../../components/EditAttendanceEntry';
import api from '../../utils/api';
import { PhotoAvatar } from '../../components/ui';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import usePolling from '../../hooks/usePolling';
import { leaveChipText } from '../moreservices/shift/shiftGrid';
import { useTeamScope, ScopeSwitch, withScope } from '../team/teamShared';
import { useFormat, formatTime, formatInstantTime } from '../../utils/datetime';

/* `embedded` renders this as the Team Members tab of the Attendance → Team
 * workspace, which already draws its own tab bar and page chrome. Same
 * component either way — a second copy for the tab is the thing that drifts. */
/* `onOpen` + `openableIds` make a card open that person's attendance.
 * openableIds null means "anybody" (a full-access caller); a Set means only
 * those ids. The list here is wider than the reporting line -- it is everyone
 * whose attendance this screen may SHOW -- and the endpoints behind the
 * per-employee screen only answer for people the caller may READ. So a card
 * outside that set stays inert rather than becoming a link to a 403. */
export default function TeamAttendance({ embedded = false, onOpen = null, openableIds = null }) {
  const { user } = useAuth();
  const { timeFormat } = useFormat();
  const [employees, setEmployees] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [leave, setLeave] = useState([]);
  const [isWeekend, setIsWeekend] = useState(false);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [date, setDate] = useState(new Date().toLocaleDateString('en-CA'));
  const scope = useTeamScope(embedded ? 'attendance-members' : null);

  const fetchTeamAttendance = (silent = false) => {
    if (!silent) setLoading(true);
    /* Two calls, because `attendance.status` cannot answer whether somebody is
     * on leave: it is written at check-in/check-out and nothing rewrites it
     * when a leave is approved afterwards. The leave overlay is derived from
     * the approved leave rows for the day and merged by employee id, so it can
     * only ever label a person this roster already shows. */
    Promise.all([
      api.get(withScope(`/attendance/team?date=${date}`, scope)),
      api.get(withScope(`/team/on-leave?date=${date}`, scope)),
    ])
      .then(([att, lv]) => {
        setEmployees(att.data.employees || []);
        setAttendance(att.data.data || []);
        setIsWeekend(!!att.data.isWeekend);
        setLeave(lv.data.data || []);
      })
      .catch(err => { if (!silent) toast.error(err.response?.data?.message || 'Failed to load team attendance'); })
      .finally(() => { if (!silent) setLoading(false); });
  };

  useEffect(fetchTeamAttendance, [date, scope.scope]);

  // Picks up teammates' check-in/check-out without needing a manual refresh.
  usePolling(() => fetchTeamAttendance(true), 5000, [date, scope.scope]);

  /* ── Build a map: employeeId → attendance record ── */
  const attMap = {};
  attendance.forEach(a => {
    if (a.employee?._id) attMap[a.employee._id] = a;
  });

  /* ── Build a map: employeeId → the day off covering this date ──
   * Half a day and an hour's permission ride along labelled but do not make
   * somebody absent — `fullDayOff` is the backend's single answer to that, so
   * this screen and the Team Availability panel group the same way. */
  const leaveMap = {};
  leave.forEach(l => {
    if (!l.fullDayOff) return;
    if (!leaveMap[l.employeeId]) leaveMap[l.employeeId] = l;
  });

  /* ── employeeId → a half day or permission covering this date ──
   * The backend marks a half-day leave fullDayOff too, so isHalfDay is checked
   * here: those are the entries worth labelling on somebody who did come in. */
  const partialMap = {};
  leave.forEach(l => {
    if (l.fullDayOff && !l.isHalfDay) return;
    if (!partialMap[l.employeeId]) partialMap[l.employeeId] = l;
  });

  /* ── Split into "In" / "Out" / "Leave" groups ── */
  const allPeople = employees.map(e => ({
    ...e,
    att: attMap[e._id] || null,
    leave: leaveMap[e._id] || null,
    partial: partialMap[e._id] || null,
  }));

  const filtered = allPeople.filter(p =>
    !searchTerm ||
    `${p.firstName} ${p.lastName}`.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (p.employeeId || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  /* A punch wins over a leave row — somebody who came in despite an approved
   * leave is In, not on leave. Same precedence org.js resolves presence with. */
  const checkedIn  = filtered.filter(p => p.att?.checkIn && !p.att?.checkOut);
  const checkedOut = filtered.filter(p => p.att?.checkOut);
  const onLeave    = filtered.filter(p => !p.att?.checkIn && (p.leave || p.partial));
  const notYet     = filtered.filter(p => !p.att?.checkIn && !p.leave && !p.partial);

  const fmtTime = ts => (ts ? formatInstantTime(ts, timeFormat) : null);

  const GROUPS = {
    in:      { title: 'In',                 dot: '#2f8f4e', tint: '#e9f6ee', fg: '#1f7a3e' },
    notyet:  { title: isWeekend ? 'Weekend' : 'Yet to check in', dot: isWeekend ? '#7c5cd6' : '#e3a21a', tint: isWeekend ? '#f1edfc' : '#fdf4e3', fg: isWeekend ? '#6a48c9' : '#a06a0a' },
    leave:   { title: 'Leave / Permission', dot: '#7c5cd6', tint: '#f1edfc', fg: '#6a48c9' },
    out:     { title: 'Checked out',        dot: '#9a9aa8', tint: '#f1f1f5', fg: '#4a4a5a' },
  };

  const MemberRow = ({ person, group }) => {
    const att = person.att;
    const leaveLabel = att?.checkIn ? person.partial : (person.leave || person.partial);
    const canOpen = !!onOpen && (!openableIds || openableIds.has(String(person._id)));
    const late = att?.lateMinutes > 0;
    const g = GROUPS[group];
    return (
      <div
        {...(canOpen ? {
          role: 'button', tabIndex: 0,
          onClick: () => onOpen(person),
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(person); } },
        } : {})}
        className={`group flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors ${canOpen ? 'cursor-pointer hover:bg-[#f7f7fb] focus:outline-none focus:ring-2 focus:ring-[#cfcde0]' : ''}`}>
        <div className="relative flex-shrink-0">
          <PhotoAvatar photoUrl={person.photoUrl} firstName={person.firstName}
            lastName={person.lastName} className="w-10 h-10" textClassName="text-xs" />
          <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-white" style={{ background: g.dot }} />
        </div>

        <div className="flex-1 min-w-0">
          <p className="flex items-center gap-2 min-w-0">
            <span className="text-[14px] font-semibold text-[#17113d] truncate">{person.firstName} {person.lastName}</span>
            {person.employeeId && <span className="text-[10.5px] font-semibold text-[#6b6b7b] bg-[#f1f1f5] px-1.5 py-0.5 rounded flex-shrink-0">{person.employeeId}</span>}
          </p>
          <p className="text-[12.5px] text-[#8a8a98] truncate mt-0.5">
            {person.department || 'No department'}
            {person.shift?.start_time && person.shift?.end_time ? ` · ${formatTime(person.shift.start_time, timeFormat)} – ${formatTime(person.shift.end_time, timeFormat)}` : ''}
          </p>
          {leaveLabel && (
            <p className="text-[12px] font-medium text-[#6a48c9] mt-0.5 truncate">
              {leaveChipText({ leaveType: leaveLabel.leaveType, isHalfDay: leaveLabel.isHalfDay, halfDayType: leaveLabel.halfDayType, startTime: leaveLabel.startTime, endTime: leaveLabel.endTime }, timeFormat)}
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          {person.phone && (
            <a href={`tel:${person.phone}`} onClick={e => e.stopPropagation()} title={`Call ${person.firstName}`}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6b6b7b] hover:bg-[#ecebf3] hover:text-[#2a2260] opacity-0 group-hover:opacity-100 transition-all">
              <Phone size={14} />
            </a>
          )}
          <span onClick={e => e.stopPropagation()}><EditEntryButton employee={person} date={date} onSaved={() => fetchTeamAttendance(true)} /></span>
          {att?.checkIn && (
            <span className={`text-[12px] font-semibold tabular-nums px-2.5 py-1 rounded-lg whitespace-nowrap ${late ? 'bg-[#fdf1e4] text-[#b4610f]' : 'bg-[#e9f6ee] text-[#1f7a3e]'}`}
              title={late ? `Late by ${att.lateMinutes} min` : 'On time'}>
              {att.checkOut ? `${fmtTime(att.checkIn)} – ${fmtTime(att.checkOut)}` : `In ${fmtTime(att.checkIn)}`}
            </span>
          )}
        </div>
      </div>
    );
  };

  const GroupPanel = ({ group, people }) => {
    const g = GROUPS[group];
    return (
      <section className="min-w-0 bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_24px_-22px_rgba(23,17,61,.25)] overflow-hidden">
        <header className="flex items-center gap-2.5 px-4 py-3 border-b border-[#f1f1f5]" style={{ boxShadow: `inset 0 3px 0 ${g.dot}` }}>
          <span className="w-2 h-2 rounded-full" style={{ background: g.dot }} />
          <h3 className="text-[14px] font-semibold text-[#17113d]">{g.title}</h3>
          <span className="ml-auto min-w-[26px] h-6 px-2 rounded-full text-[12px] font-bold flex items-center justify-center" style={{ background: g.tint, color: g.fg }}>{people.length}</span>
        </header>
        <div className="p-1.5 max-h-[560px] overflow-y-auto">
          {people.map(p => <MemberRow key={p._id} person={p} group={group} />)}
          {people.length === 0 && (
            <p className="text-[13px] text-[#a3a3b0] py-8 text-center">Nobody here right now</p>
          )}
        </div>
      </section>
    );
  };

  const total = filtered.length || 1;
  const STATS = [
    { key: 'in', n: checkedIn.length },
    { key: 'notyet', n: notYet.length },
    { key: 'leave', n: onLeave.length },
    { key: 'out', n: checkedOut.length },
  ];
  const presentPct = Math.round(((checkedIn.length + checkedOut.length) / total) * 100);

  return (
    <div className={embedded ? '' : 'min-h-screen bg-[#f7f7f8] pb-10'}>
      {/* Header — suppressed when embedded, where the workspace's tab bar
          already says which screen this is. */}
      {!embedded && (
        <div className="bg-white border-b border-slate-200 px-6 py-3 flex items-center gap-4 shadow-sm sticky top-0 z-30">
          <h2 className="text-[16px] font-bold text-slate-800 border-b-2 border-blue-500 pb-[10px] -mb-3">
            Team Members
          </h2>
          <div className="ml-auto flex items-center gap-2">
            <button className="w-8 h-8 flex items-center justify-center rounded-md border border-slate-200 hover:bg-slate-50 text-slate-500 transition-colors">
              <Search size={15} />
            </button>
          </div>
        </div>
      )}

      <div className={embedded ? 'px-5 pt-5 pb-4 bg-[#f6f7fa]' : 'px-6 pt-5'}>
        {/* Search + date */}
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
            <input value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="Search by name or ID"
              className="w-full h-10 pl-9 pr-4 text-[13.5px] border border-[#e2e2ea] rounded-xl focus:outline-none focus:border-[#a9a5c4] focus:ring-2 focus:ring-[#ecebf3] transition bg-white" />
          </div>
          <input type="date" value={date} max={new Date().toLocaleDateString('en-CA')}
            onChange={e => { const today = new Date().toLocaleDateString('en-CA'); setDate(e.target.value > today ? today : e.target.value); }}
            className="h-10 border border-[#e2e2ea] rounded-xl px-3 text-[13.5px] focus:outline-none focus:border-[#a9a5c4] bg-white text-[#17113d]" />
          {date !== new Date().toLocaleDateString('en-CA') && (
            <button onClick={() => setDate(new Date().toLocaleDateString('en-CA'))} className="h-10 px-3.5 rounded-xl text-[13px] font-medium text-[#2a2260] hover:bg-[#f1f1f7]">Back to today</button>
          )}
          <div className="ml-auto"><ScopeSwitch ctl={scope} /></div>
        </div>

        {loading ? (
          <div className="flex justify-center py-20">
            <div className="w-7 h-7 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16 text-[#9a9aa8] text-[14px]">No team members found</div>
        ) : (
          <>
            {/* Today at a glance */}
            <div className="bg-white rounded-2xl border border-[#ececf2] px-5 py-4 mb-5 shadow-[0_10px_24px_-22px_rgba(23,17,61,.25)]">
              <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
                <div>
                  <p className="text-[12px] text-[#8a8a98]">Attendance {date === new Date().toLocaleDateString('en-CA') ? 'today' : 'on this day'}</p>
                  <p className="text-[26px] font-semibold text-[#17113d] leading-tight tabular-nums">{presentPct}%<span className="text-[13px] font-normal text-[#9a9aa8] ml-2">{checkedIn.length + checkedOut.length} of {filtered.length} in</span></p>
                </div>
                {STATS.map(st => (
                  <div key={st.key} className="flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-xl flex items-center justify-center text-[15px] font-semibold tabular-nums" style={{ background: GROUPS[st.key].tint, color: GROUPS[st.key].fg }}>{st.n}</span>
                    <span className="text-[12.5px] text-[#4a4a5a]">{GROUPS[st.key].title}</span>
                  </div>
                ))}
              </div>
              <div className="flex h-2 rounded-full overflow-hidden bg-[#f1f1f5] mt-4">
                {STATS.filter(st => st.n > 0).map(st => (
                  <div key={st.key} style={{ width: `${(st.n / total) * 100}%`, background: GROUPS[st.key].dot, transition: 'width .8s cubic-bezier(.2,.8,.2,1)' }} />
                ))}
              </div>
            </div>

            <div className={`grid grid-cols-1 md:grid-cols-2 gap-5 items-start ${checkedOut.length > 0 ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}>
              <GroupPanel group="in" people={checkedIn} />
              <GroupPanel group="notyet" people={notYet} />
              <GroupPanel group="leave" people={onLeave} />
              {checkedOut.length > 0 && <GroupPanel group="out" people={checkedOut} />}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
