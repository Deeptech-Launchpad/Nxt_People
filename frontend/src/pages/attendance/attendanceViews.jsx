import React, { useEffect, useMemo, useState } from 'react';
import { MapPin, ExternalLink } from 'lucide-react';
import useSortable from '../../components/table/useSortable';
import SortableTh from '../../components/table/SortableTh';
import { formatInstantTime, useLocaleFormat } from '../../utils/datetime';
import { reverseGeocode } from '../../utils/reverseGeocode';

/* ── One rendering of a day's attendance, shared by My Attendance and every
 *  screen that opens someone else's (Team → a reportee, Operations →
 *  User-specific). Before this, the two drew the same idea — a week of
 *  punches, a list, a month grid — as two separate implementations that had
 *  already drifted: Team's timeline was a single flat bar with no hour axis,
 *  its list had no "Late by" line, its calendar had no hours-worked line.
 *  One person's day looking different depending on whose screen you opened it
 *  from is the bug this file removes, for good — both callers hand it the
 *  same shape and get the same pixels.
 *
 *  A day is:
 *    {
 *      date: 'YYYY-MM-DD',
 *      isToday, isFuture: boolean,
 *      isLoaded: boolean,          // false only for a day whose period hasn't
 *                                  // resolved yet — lets a caller draw '—'
 *                                  // instead of a false "Absent"
 *      off: null | { kind: 'holiday' | 'weekend', label: string },
 *      record: null | {
 *        checkIn, checkOut,        // ISO timestamps
 *        sessions,                 // [{checkIn, checkOut}], multi check-in/out
 *        workingHours, lateMinutes, sessionStartedAt, status,
 *      },
 *      // All three optional, supplied only by MyAttendance.jsx -- absent
 *      // for any other caller, which renders exactly as it did before
 *      // these existed.
 *      leave: null | { type: string, label: string },         // full-day only
 *      permission: null | { text: string, startTime, endTime },  // TIME strings, e.g. "09:30:00"
 *      halfDayLeave: null | { label: string, halfDayType: 'first_half'|'second_half'|null,
 *                              interval: null | { startMinutes: number, endMinutes: number } },
 *    }
 * ────────────────────────────────────────────────────────────────────────── */

export const STATUS_PILL = {
  present:   { label: 'Present',  cls: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
  absent:    { label: 'Absent',   cls: 'bg-red-100 text-red-600 border-red-200' },
  'half-day':{ label: 'Half Day', cls: 'bg-blue-100 text-blue-600 border-blue-200' },
  on_duty:   { label: 'On Duty',  cls: 'bg-violet-100 text-violet-600 border-violet-200' },
  leave:     { label: 'On Leave', cls: 'bg-purple-100 text-purple-600 border-purple-200' },
  holiday:   { label: 'Holiday',  cls: 'bg-cyan-100 text-cyan-600 border-cyan-200' },
  weekend:   { label: 'Weekend',  cls: 'bg-slate-100 text-slate-500 border-slate-200' },
};

/* Late is a property of the arrival, not a verdict on the day: somebody who
 * came in at 09:46 was present. The minutes are stated beside the check-in
 * time already, so the pill itself always reads Present rather than a
 * separate "Late" colour competing with it. */
const pillKeyFor = (status) => (status === 'late' ? 'present' : status);

/* Shared by the Timeline, List and Calendar views below -- whether this
 * day's own attendance-derived display should give way to its specific
 * leave/permission entry instead.
 *
 * Keyed on whether there was a real punch, NOT on attendance.status. A
 * status string is not reliable ground truth here: a historical data
 * migration, a bulk attendance import with a check-in but no check-out
 * (backend/utils/attendanceImportClassify.js), or an approved "forgot to
 * check out" regularization (backend/routes/regularizations.js) can all
 * write status='present'/'late' with a working_hours of 0 and NO actual
 * check_in -- none of those call classifyDay()/consult the day's approved
 * leave, so a leave-covered day can carry a status that looks like a normal
 * attendance verdict while having no real punch behind it. Gating on status
 * alone (as an earlier version of this function did, covering only
 * 'absent'/'leave') meant such a day fell through to the generic status
 * pill -- or on Timeline, the blank punch-free bar -- instead of ever
 * reaching the specific leave label below.
 *
 * The one case this must never suppress: a real punch. Someone who actually
 * worked through an approved leave is correctly 'present' by classifyDay()
 * ("Zoho reads such a day as Present" -- see backend/utils/attendanceRule.js),
 * and that must keep showing, leave or not. */
function leaveSuppressesAbsent(day) {
  if (!(day?.leave || day?.permission || day?.halfDayLeave)) return false;
  const hasPunch = !!(day?.record?.checkIn || day?.record?.sessions?.length);
  return !hasPunch;
}

/* A past working day nobody punched and nothing excuses (no leave, no
 * permission, no half-day leave, not on duty, not a day off) -- List and
 * Calendar already say so plainly ("Absent", in STATUS_PILL's/Calendar's own
 * rose styling); Timeline alone drew it as an unlabelled dashed placeholder
 * bar with "00:00 / Hrs worked" underneath, indistinguishable from "we have
 * no data for this day yet". This is the one signal Timeline was missing to
 * say the same thing the other two views already do.
 *
 * Also keyed on punch presence rather than status, for the same reason as
 * leaveSuppressesAbsent above -- a day with no real punch and nothing on
 * record to explain it reads as Absent regardless of whatever (possibly
 * stale/import-written) status string the row happens to carry. On Duty is
 * the one legitimate status with no punch that is NOT absence -- explicitly
 * excluded. Genuinely worked days (present/late/half-day) always have a
 * real punch, so they are unaffected either way. */
function isTrueAbsent(day) {
  if (day.off || day.isFuture || !day.isLoaded) return false;
  if (day?.leave || day?.permission || day?.halfDayLeave) return false;
  if (day?.record?.status === 'on_duty') return false;
  const hasPunch = !!(day?.record?.checkIn || day?.record?.sessions?.length);
  return !hasPunch;
}

// "09:30:00" -> 570. Permission's start_time/end_time are plain TIME
// columns, not timestamps -- no timezone conversion needed, unlike
// istMinutesOfInstant below.
function minutesOfTimeStr(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function StatusPill({ status, title }) {
  const s = STATUS_PILL[pillKeyFor(status)] || { label: status || '—', cls: 'bg-slate-100 text-slate-500 border-slate-200' };
  return <span title={title} className={`text-[12px] font-semibold px-2 py-0.5 rounded-full border ${s.cls}`}>{s.label}</span>;
}

/* Every clock reading on this page is judged in IST, whoever's laptop and
 * whatever timezone it is set to — a viewer in a different zone must not see
 * bars shifted off the hours printed beside them. */
export function istMinutesOfInstant(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const ist = new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  return ist.getHours() * 60 + ist.getMinutes();
}

export const SHIFT_START_MIN = 8 * 60;   // 08:00 → the axis's leftmost tick
export const SHIFT_END_MIN   = 20 * 60;  // 20:00 → its rightmost
const TICK_HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
export const pctOfDay = (mins) =>
  Math.max(0, Math.min(100, ((mins - SHIFT_START_MIN) / (SHIFT_END_MIN - SHIFT_START_MIN)) * 100));

// Permission's actual time window, or a half-day leave's (only when its
// session is known) -- as minutes-of-day, or null if there's nothing to
// show a position for. At most one of these ever applies to a given day.
function orangeIntervalOf(day) {
  if (day?.permission?.startTime && day?.permission?.endTime) {
    const startMinutes = minutesOfTimeStr(day.permission.startTime);
    const endMinutes = minutesOfTimeStr(day.permission.endTime);
    if (Number.isFinite(startMinutes) && Number.isFinite(endMinutes)) return { startMinutes, endMinutes };
    return null;
  }
  if (day?.halfDayLeave?.interval) return day.halfDayLeave.interval;
  return null;
}

// The orange bar segment for that interval -- same top/height/shape as the
// green session bar in TimelineRowBar below, so it reads as part of the
// SAME horizontal line rather than a second line of its own. Rendered
// after the green bar(s) in DOM order, so it visually wins wherever the
// two overlap (a permission carved out of an otherwise-green session);
// where it doesn't overlap any session (a half-day leave adjacent to the
// worked half), it simply occupies that stretch of the same line on its
// own.
function OrangeIntervalBar({ interval }) {
  if (!interval || !Number.isFinite(interval.startMinutes) || !Number.isFinite(interval.endMinutes)) return null;
  const left = pctOfDay(interval.startMinutes);
  const width = Math.max(0.6, pctOfDay(interval.endMinutes) - left);
  return (
    <div
      className="absolute h-1 rounded-full bg-orange-400"
      style={{ left: `${left}%`, width: `${width}%`, top: '50%', transform: 'translateY(-50%)' }}
    />
  );
}

/* Re-renders once a second only while at least one row needs it — a day
 * that is checked in right now, still open. Everyone else's row is static. */
function useTick(enabled) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => setN(n => n + 1), 1000);
    return () => clearInterval(id);
  }, [enabled]);
}

/* The hours a day is worth right now. A day still open (checked in, no
 * check-out) counts the stretch being worked, capped at 18h so a punch
 * forgotten days ago cannot inflate today's screen with someone else's
 * missed check-out — the same guard the employee's own timer uses. */
export function hoursOfRecord(record) {
  const banked = Number(record?.workingHours) || 0;
  if (!record?.checkIn || record?.checkOut) return { hours: banked, live: false };
  const from = new Date(record.sessionStartedAt || record.checkIn).getTime();
  if (!Number.isFinite(from)) return { hours: banked, live: false };
  const openHrs = Math.max(0, (Date.now() - from) / 3600000);
  return openHrs > 18 ? { hours: banked, live: false } : { hours: banked + openHrs, live: true };
}

export function fmtHM(hours) {
  if (hours === null || hours === undefined || Number.isNaN(Number(hours))) return '00:00';
  const neg = Number(hours) < 0;
  const total = Math.round(Math.abs(Number(hours)) * 60);
  const s = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  return neg ? `-${s}` : s;
}

function fmtHMS(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

const fmtT = (iso, timeFormat) => (iso ? formatInstantTime(iso, timeFormat) : null);
const fmtDateShort = (ymd) => {
  const d = new Date(`${ymd}T00:00:00`);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
};

/* ── Timeline ──────────────────────────────────────────────────────────── */

/* What a row says about its day, in one word — the pill every row leads with. */
function dayState(day) {
  if (day.off) return day.off.kind === 'holiday' ? 'holiday' : 'weekend';
  const r = day.record;
  if (r?.status === 'leave') return 'leave';
  if (r?.status === 'on_duty') return 'onduty';
  if (r?.checkIn && day.isToday && !r.checkOut) return 'live';
  if (r?.checkIn) {
    if (r.status === 'half-day') return 'half';
    return r.lateMinutes > 0 ? 'late' : 'present';
  }
  if (!r?.checkIn && leaveSuppressesAbsent(day) && day.leave) return 'leave';
  if (day.isFuture) return 'upcoming';
  if (!day.isLoaded) return 'unknown';
  if (day.isToday) return 'notyet';
  return 'absent';
}
const STATE_PILL = {
  present:  { label: 'Present',     cls: 'bg-[#e9f6ee] text-[#1f7a3e]' },
  late:     { label: 'Late',        cls: 'bg-[#fdf1e4] text-[#b4610f]' },
  half:     { label: 'Half day',    cls: 'bg-[#fdf4e3] text-[#a06a0a]' },
  live:     { label: 'In progress', cls: 'bg-[#e8f1fd] text-[#2563c9]' },
  absent:   { label: 'Absent',      cls: 'bg-[#fdecec] text-[#c43b3b]' },
  leave:    { label: 'On leave',    cls: 'bg-[#f1edfc] text-[#6a48c9]' },
  onduty:   { label: 'On duty',     cls: 'bg-[#f1edfc] text-[#6a48c9]' },
  weekend:  { label: 'Weekend',     cls: 'bg-[#f1f1f5] text-[#6b6b7b]' },
  holiday:  { label: 'Holiday',     cls: 'bg-[#e6f4fa] text-[#1b7aa0]' },
  upcoming: { label: 'Upcoming',    cls: 'bg-transparent text-[#a3a3b0] border border-dashed border-[#dcdce6]' },
  notyet:   { label: 'Not checked in', cls: 'bg-[#fdf4e3] text-[#a06a0a]' },
  unknown:  { label: '—',           cls: 'bg-[#f1f1f5] text-[#9a9aa8]' },
};

const hourLabel = (h) => `${h > 12 ? h - 12 : h}${h < 12 ? ' AM' : h === 12 ? ' PM' : ' PM'}`;

/* Faint hour gridlines + the shift window, drawn behind every row's track. */
function TrackGrid() {
  return (
    <>
      <div className="absolute inset-y-0 rounded-md bg-[#f6f6fb]" style={{ left: `${pctOfDay(9 * 60)}%`, width: `${pctOfDay(18 * 60) - pctOfDay(9 * 60)}%` }} />
      {TICK_HOURS.map(h => (
        <div key={h} className="absolute inset-y-0 border-l border-[#eeeef4]" style={{ left: `${pctOfDay(h * 60)}%` }} />
      ))}
    </>
  );
}

function TimelineRowBar({ day, timeFormat, state }) {
  const { record, isToday } = day;
  const { live } = hoursOfRecord(record);
  useTick(isToday && live);
  const nowPct = pctOfDay(istMinutesOfInstant(new Date().toISOString()));

  if (day.off || state === 'leave') {
    const holiday = day.off?.kind === 'holiday';
    return (
      <div className="relative h-9 rounded-lg overflow-hidden"
        style={{ background: holiday
          ? 'repeating-linear-gradient(135deg, #eef8fc 0 8px, #e3f2f9 8px 9px)'
          : state === 'leave' ? 'repeating-linear-gradient(135deg, #f5f2fd 0 8px, #ece6fb 8px 9px)'
          : 'repeating-linear-gradient(135deg, #f7f7fa 0 8px, #efeff4 8px 9px)' }}>
        <span className={`absolute inset-0 flex items-center justify-center text-[12px] font-semibold ${holiday ? 'text-[#1b7aa0]' : state === 'leave' ? 'text-[#6a48c9]' : 'text-[#8a8a98]'}`}>
          {day.off?.label || day.leave?.label || 'On leave'}
        </span>
      </div>
    );
  }

  const sessions = record?.sessions?.length ? record.sessions
    : (record?.checkIn ? [{ checkIn: record.checkIn, checkOut: record.checkOut }] : []);

  return (
    <div className={`relative h-9 ${state === 'upcoming' ? 'opacity-50' : ''}`}>
      <TrackGrid />
      {state === 'absent' && <div className="absolute inset-0 rounded-lg bg-[#fdf3f3] border border-[#f6d9d9]" />}
      {sessions.map((s, i) => {
        const sPct = pctOfDay(istMinutesOfInstant(s.checkIn));
        const open = isToday && i === sessions.length - 1 && !s.checkOut;
        const ePct = s.checkOut ? pctOfDay(istMinutesOfInstant(s.checkOut)) : open ? Math.max(sPct, nowPct) : sPct;
        return (
          <div key={i} title={`${fmtT(s.checkIn, timeFormat)} → ${s.checkOut ? fmtT(s.checkOut, timeFormat) : 'now'}`}
            className={`absolute top-1/2 -translate-y-1/2 h-[12px] rounded-full ${open ? 'att-bar-live' : ''}`}
            style={{ left: `${sPct}%`, width: `${Math.max(0.8, ePct - sPct)}%`,
              background: open ? 'linear-gradient(90deg, #2f8f4e, #4fbf73)' : state === 'half' ? '#e3a21a' : '#2f8f4e' }} />
        );
      })}
      {(() => { const iv = orangeIntervalOf(day); if (!iv || !Number.isFinite(iv.startMinutes) || !Number.isFinite(iv.endMinutes)) return null;
        const left = pctOfDay(iv.startMinutes); const width = Math.max(0.6, pctOfDay(iv.endMinutes) - left);
        return <div title={day.permission ? 'Permission' : 'Half-day leave'} className="absolute top-1/2 -translate-y-1/2 h-[12px] rounded-full bg-orange-400" style={{ left: `${left}%`, width: `${width}%` }} />; })()}
      {isToday && <div className="absolute -top-1 -bottom-1 w-[2px] rounded bg-[#2a2260] z-10" style={{ left: `${nowPct}%` }}><span className="absolute -top-1 -left-[3px] w-2 h-2 rounded-full bg-[#2a2260]" /></div>}
    </div>
  );
}

function TimelineHours({ day, state }) {
  const { hours, live } = hoursOfRecord(day.record);
  useTick(live);
  if (['upcoming', 'unknown', 'weekend', 'holiday', 'leave'].includes(state)) return <p className="text-[13px] text-[#c4c4cf]">—</p>;
  if (live) {
    const from = new Date(day.record.sessionStartedAt || day.record.checkIn).getTime();
    const seconds = (Number(day.record?.workingHours) || 0) * 3600 + Math.max(0, (Date.now() - from) / 1000);
    return <p className="text-[15px] font-semibold tabular-nums text-[#2563c9]">{fmtHMS(seconds)}</p>;
  }
  return (
    <p className={`text-[15px] font-semibold tabular-nums ${state === 'absent' || state === 'notyet' ? 'text-[#c4c4cf]' : 'text-[#17113d]'}`}>
      {fmtHM(hours)}<span className="text-[11px] font-normal text-[#9a9aa8] ml-1">hrs</span>
    </p>
  );
}

/**
 * The week/period-as-rows view: one line per day with a status pill, the
 * punch times, a bar on a shared hour axis, and the hours worked.
 * `onAddRequest(date, buttonRect)` is optional — omit it on a read-only
 * screen and the row button never appears.
 */
export function AttendanceTimelineList({ days, timeFormat, onAddRequest, onRowClick }) {
  return (
    <div className="flex flex-col bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
      {/* Hour axis, on top so it is read before the rows. */}
      <div className="flex items-end gap-5 px-5 pt-3 pb-2 border-b border-[#efeff4] bg-[#fbfbfd] text-[11px] font-semibold uppercase tracking-[.08em] text-[#9a9aa8]">
        <div className="w-[56px] flex-shrink-0">Day</div>
        <div className="w-[170px] flex-shrink-0">Status</div>
        <div className="flex-1 relative h-4 normal-case tracking-normal font-medium">
          {TICK_HOURS.map(h => (
            <span key={h} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${pctOfDay(h * 60)}%` }}>{hourLabel(h)}</span>
          ))}
        </div>
        <div className="w-[96px] flex-shrink-0 text-right">Worked</div>
        {onAddRequest && <div className="w-[34px] flex-shrink-0" />}
      </div>

      {days.map(day => {
        const dateObj = new Date(`${day.date}T00:00:00`);
        const dayName = dateObj.toLocaleDateString('en-US', { weekday: 'short' });
        const dayNum = dateObj.getDate();
        const state = dayState(day);
        const pill = STATE_PILL[state];
        const r = day.record;
        const ci = r?.sessions?.[0]?.checkIn || r?.checkIn;
        const checkInStr = fmtT(ci, timeFormat);
        const lastSession = r?.sessions?.length ? r.sessions[r.sessions.length - 1] : null;
        const co = lastSession ? lastSession.checkOut : r?.checkOut;
        return (
          <div key={day.date} data-testid="attendance-timeline-row" data-date={day.date}
            className={`group flex items-center gap-5 px-5 py-3 border-b border-[#f3f3f7] last:border-0 transition-colors ${onRowClick ? 'cursor-pointer' : ''}
              ${day.isToday ? 'bg-[#f7f6fd]' : 'hover:bg-[#fafafd]'}`}
            onClick={() => onRowClick && onRowClick(day.date)}>
            <div className="w-[64px] flex-shrink-0 flex items-center gap-2">
              {day.isToday ? (
                <div className="flex flex-col items-center">
                  <span className="text-[12px] font-semibold text-slate-600">Today</span>
                  <div className="w-7 h-7 rounded bg-blue-600 text-white flex items-center justify-center text-[15px] font-bold mt-1">{dayNum}</div>
                </div>
              ) : (
                <div className="flex flex-col items-center">
                  <span className={`text-[12px] font-medium ${day.off ? 'text-slate-400' : 'text-slate-500'}`}>{dayName}</span>
                  <span className={`text-[15px] font-semibold mt-0.5 ${day.off ? 'text-slate-400' : 'text-slate-700'}`}>{dayNum}</span>
                </div>
              )}
            </div>

            <div className="w-[80px] flex-shrink-0">
              <span className="text-[14px] text-slate-700 font-medium">
                {checkInStr || (day.off ? <span className="text-slate-300 text-[13px]">{day.off.label}</span>
                  : (leaveSuppressesAbsent(day) && day.leave) ? <span className="text-orange-600 text-[13px] font-semibold">{day.leave.label}</span>
                  : isTrueAbsent(day) ? <span className="text-rose-600 text-[13px] font-semibold">Absent</span>
                  : '')}
              </span>
              {day.record?.lateMinutes > 0 && (
                <div className="text-[12px] font-semibold" style={{ color: '#F5A623' }}>Late by {fmtHM(day.record.lateMinutes / 60)}</div>
              )}
              {day.permission && (
                <div className="text-[11px] font-semibold text-orange-600 mt-0.5">Permission</div>
              )}
              {day.halfDayLeave && (
                <div className="text-[11px] font-semibold text-orange-600 mt-0.5">Half Day Leave</div>
              )}
            </div>

            <div className="flex-1 min-w-0 relative">
              {day.off ? (
                <div className="flex-1 flex items-center relative h-6">
                  <div className={`absolute left-[3%] right-[3%] h-[2px] ${day.off.kind === 'holiday' ? 'bg-cyan-300' : 'bg-amber-300'}`} style={{ top: '50%', transform: 'translateY(-50%)' }} />
                  <div className={`absolute left-[3%] w-2.5 h-2.5 rounded-full ${day.off.kind === 'holiday' ? 'bg-cyan-300' : 'bg-amber-300'}`} style={{ top: '50%', transform: 'translate(-50%,-50%)' }} />
                  <div className={`absolute right-[3%] w-2.5 h-2.5 rounded-full ${day.off.kind === 'holiday' ? 'bg-cyan-300' : 'bg-amber-300'}`} style={{ top: '50%', transform: 'translate(50%,-50%)' }} />
                  <div className={`absolute left-1/2 -translate-x-1/2 border rounded px-2 py-0.5 text-[12px] font-semibold z-10 ${
                    day.off.kind === 'holiday' ? 'bg-cyan-50 border-cyan-200 text-cyan-700' : 'bg-amber-50 border-amber-200 text-amber-700'}`}>
                    {day.off.label}
                  </div>
                </div>
              ) : (leaveSuppressesAbsent(day) && day.leave) ? (
                <div className="flex-1 flex items-center relative h-6">
                  <div className="absolute left-[3%] right-[3%] h-[2px] bg-orange-300" style={{ top: '50%', transform: 'translateY(-50%)' }} />
                  <div className="absolute left-[3%] w-2.5 h-2.5 rounded-full bg-orange-300" style={{ top: '50%', transform: 'translate(-50%,-50%)' }} />
                  <div className="absolute right-[3%] w-2.5 h-2.5 rounded-full bg-orange-300" style={{ top: '50%', transform: 'translate(50%,-50%)' }} />
                  <div className="absolute left-1/2 -translate-x-1/2 border rounded px-2 py-0.5 text-[12px] font-semibold z-10 bg-orange-50 border-orange-200 text-orange-700">
                    {day.leave.label}
                  </div>
                </div>
              ) : isTrueAbsent(day) ? (
                <div className="flex-1 flex items-center relative h-6">
                  <div className="absolute left-[3%] right-[3%] h-[2px] bg-rose-300" style={{ top: '50%', transform: 'translateY(-50%)' }} />
                  <div className="absolute left-[3%] w-2.5 h-2.5 rounded-full bg-rose-300" style={{ top: '50%', transform: 'translate(-50%,-50%)' }} />
                  <div className="absolute right-[3%] w-2.5 h-2.5 rounded-full bg-rose-300" style={{ top: '50%', transform: 'translate(50%,-50%)' }} />
                  <div className="absolute left-1/2 -translate-x-1/2 border rounded px-2 py-0.5 text-[12px] font-semibold z-10 bg-rose-50 border-rose-200 text-rose-700">
                    Absent
                  </div>
                </div>
              ) : <TimelineRowBar day={day} timeFormat={timeFormat} />}
            </div>

            <div className="w-[100px] flex-shrink-0 text-right">
              {!day.off && !(leaveSuppressesAbsent(day) && day.leave) && !isTrueAbsent(day) && <TimelineHours day={day} />}
            </div>

            <div className="flex-1 min-w-0"><TimelineRowBar day={day} timeFormat={timeFormat} state={state} /></div>

            <div className="w-[96px] flex-shrink-0 text-right"><TimelineHours day={day} state={state} /></div>

            {onAddRequest && (
              <div className="w-[34px] flex-shrink-0 flex justify-end">
                {!day.off && !day.isFuture && (
                  <button title="Add request (leave, regularize, on duty…)"
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      onAddRequest(day.date, { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right });
                    }}
                    className="request-menu-trigger w-8 h-8 rounded-lg flex items-center justify-center text-[#2a2260] bg-[#f1f1f7] opacity-0 group-hover:opacity-100 hover:bg-[#e8e7f0] transition-all text-[18px] leading-none">
                    +
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3 border-t border-[#efeff4] bg-[#fbfbfd] text-[11.5px] text-[#6b6b7b]">
        <span className="flex items-center gap-2"><i className="w-5 h-[8px] rounded-full bg-[#2f8f4e]" />Worked</span>
        <span className="flex items-center gap-2"><i className="w-5 h-[8px] rounded-full bg-[#e3a21a]" />Half day</span>
        <span className="flex items-center gap-2"><i className="w-5 h-[8px] rounded bg-[#f6f6fb] border border-[#eeeef4]" />Shift hours</span>
        <span className="flex items-center gap-2"><i className="w-[2px] h-3 bg-[#2a2260]" />Now</span>
        <span className="ml-auto text-[#9a9aa8]">Hover a day and press + to raise a request</span>
      </div>
    </div>
  );
}

/* ── List ──────────────────────────────────────────────────────────────── */

/**
 * The dense, sortable table. `onRowClick(date)` opens a day's detail;
 * `onQuickRegularize(date)` and `canQuickRegularize(date)` together offer the
 * per-row pencil — both optional, and the action column disappears without
 * `onQuickRegularize`.
 */
export function AttendanceListTable({ days, timeFormat, sortId, onRowClick, onQuickRegularize, canQuickRegularize }) {
  const sort = useSortable(days, {
    id: sortId,
    columns: {
      date: { get: d => d.date, type: 'date' },
      day: { get: d => new Date(`${d.date}T00:00:00`).getDay(), type: 'number' },
      checkIn: { get: d => d.record?.sessions?.[0]?.checkIn || d.record?.checkIn || null, type: 'date' },
      checkOut: {
        get: d => {
          const s = d.record?.sessions;
          return (s?.length ? s[s.length - 1]?.checkOut : null) || d.record?.checkOut || null;
        }, type: 'date',
      },
      hours: { get: d => (d.isLoaded ? hoursOfRecord(d.record).hours : null), type: 'number' },
      status: {
        get: d => {
          if (d.off) return d.off.kind;
          if (d.isFuture || !d.isLoaded) return null;
          return pillKeyFor(d.record?.status || 'absent');
        }, type: 'text',
      },
    },
  });

  return (
    <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
      <table className="w-full">
        <thead>
          <tr className="bg-slate-50 border-b border-slate-200">
            {[['Date', 'date'], ['Day', 'day'], ['Check In', 'checkIn'], ['Check Out', 'checkOut'], ['Hours', 'hours'], ['Status', 'status']].map(([h, k]) => (
              <SortableTh key={h} sort={sort} k={k} className="px-5 py-3 text-left text-[13px] font-semibold text-slate-500 uppercase tracking-wider">{h}</SortableTh>
            ))}
            {onQuickRegularize && <th className="px-5 py-3 w-[60px]" />}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-50">
          {sort.sorted.map(d => {
            const ci = d.record?.sessions?.[0]?.checkIn || d.record?.checkIn;
            const sessions = d.record?.sessions;
            const co = (sessions?.length ? sessions[sessions.length - 1]?.checkOut : null) || d.record?.checkOut;
            const { hours } = hoursOfRecord(d.record);
            const canAct = !d.off && onQuickRegularize && (!canQuickRegularize || canQuickRegularize(d.date));
            return (
              <tr key={d.date}
                onClick={onRowClick ? () => onRowClick(d.date) : undefined}
                className={`transition-colors ${onRowClick ? 'cursor-pointer hover:bg-slate-50' : ''} ${d.isToday ? 'bg-blue-50/30' : ''}`}>
                <td className="px-5 py-3 text-[14px] font-medium text-slate-700">
                  <div>{fmtDateShort(d.date)}</div>
                  {d.record?.lateMinutes > 0 && (
                    <div className="text-[12px] font-semibold mt-0.5" style={{ color: '#F5A623' }}>Late by {fmtHM(d.record.lateMinutes / 60)}</div>
                  )}
                </td>
                <td className="px-5 py-3 text-[14px] text-slate-500">{new Date(`${d.date}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' })}</td>
                <td className="px-5 py-3 text-[14px] text-slate-700">{fmtT(ci, timeFormat) || '—'}</td>
                <td className="px-5 py-3 text-[14px] text-slate-700">{fmtT(co, timeFormat) || '—'}</td>
                <td className="px-5 py-3 text-[14px] text-slate-700">{d.isLoaded && hours ? `${fmtHM(hours)} hrs` : '—'}</td>
                <td className="px-5 py-3">
                  {d.off
                    ? (<div><StatusPill status={d.off.kind} />{d.off.kind === 'holiday' && d.off.label !== 'Holiday' && <div className="text-[12px] text-slate-500 mt-0.5">{d.off.label}</div>}</div>)
                    : ((d.isFuture && !(d.leave || d.permission || d.halfDayLeave)) || !d.isLoaded)
                      ? <span className="text-slate-400 text-[13px]">—</span>
                      : (
                        <div className="flex flex-col items-start gap-1">
                          {d.leave && (
                            <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full border bg-orange-100 text-orange-700 border-orange-200">{d.leave.label}</span>
                          )}
                          {d.permission && (
                            <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full border bg-orange-100 text-orange-700 border-orange-200">Permission</span>
                          )}
                          {d.halfDayLeave && (
                            <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full border bg-orange-100 text-orange-700 border-orange-200">Half Day Leave</span>
                          )}
                          {!leaveSuppressesAbsent(d) && <StatusPill status={d.record?.status || 'absent'} />}
                        </div>
                      )}
                </td>
                {onQuickRegularize && (
                  <td className="px-5 py-3 text-right">
                    {canAct && (
                      <button
                        onClick={(e) => { e.stopPropagation(); onQuickRegularize(d.date); }}
                        title="Request Regularization"
                        className="w-7 h-7 inline-flex items-center justify-center rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors">
                        ✎
                      </button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ── Calendar ──────────────────────────────────────────────────────────── */

export function AttendanceCalendarMonth({ year, month, days, onDayClick, title }) {
  const byDate = useMemo(() => new Map(days.map(d => [d.date, d])), [days]);
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = [
    ...Array.from({ length: first.getDay() }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
      {title && (
        <div className="px-5 py-3 border-b border-slate-100">
          <h3 className="text-[16px] font-bold text-slate-800">{title}</h3>
        </div>
      )}
      <div className="grid grid-cols-7 border-b border-slate-100">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
          <div key={d} className="px-3 py-2 text-[13px] font-semibold text-slate-500 uppercase tracking-wide">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((dayNum, idx) => {
          if (dayNum === null) return <div key={`x${idx}`} className="h-[88px] border-r border-b border-slate-100 bg-slate-50/40" />;
          const ymd = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
          const d = byDate.get(ymd);
          const { hours } = d ? hoursOfRecord(d.record) : { hours: 0 };

          // An approved leave or permission covering this date, if any --
          // present only when the caller (MyAttendance.jsx) supplies it, so
          // every other consumer of this component (Operations -> User
          // Specific) renders exactly as before.
          const leavePill = d?.leave ? (
            <div className="text-[13px] font-medium px-2 py-1 rounded leading-tight bg-orange-50 text-orange-700 border border-orange-200 truncate">
              {d.leave.label}
            </div>
          ) : null;
          const permissionPill = d?.permission ? (
            <div className="text-[13px] font-medium px-2 py-1 rounded leading-tight bg-orange-50 text-orange-700 border border-orange-200 truncate">
              {d.permission.text}
            </div>
          ) : null;
          const halfDayLeavePill = d?.halfDayLeave ? (
            <div className="text-[13px] font-medium px-2 py-1 rounded leading-tight bg-orange-50 text-orange-700 border border-orange-200 truncate">
              {d.halfDayLeave.label}
            </div>
          ) : null;

          let statusPill = null;
          if (d?.off?.kind === 'holiday') {
            statusPill = (
              <div className="text-[13px] font-medium px-2 py-1 rounded leading-tight bg-cyan-50 text-cyan-700 border border-cyan-200">
                <div>Holiday</div>
                {d.off.label && d.off.label !== 'Holiday' && <div className="text-[12px] opacity-80 truncate">{d.off.label}</div>}
              </div>
            );
          } else if (d?.off?.kind === 'weekend') {
            statusPill = <div className="text-[13px] font-medium px-2 py-1 rounded leading-tight bg-slate-100 text-slate-500 border border-slate-200">Weekend</div>;
          } else if (d?.record) {
            const isAbsent = d.record.status === 'absent';
            // A leave or permission entry means the day is accounted for --
            // it must not sit next to an Absent (or generic "On Leave")
            // pill on the same cell, same rule leaveSuppressesAbsent above
            // applies to Timeline/List -- shared here rather than a second,
            // narrower copy that only covered 'absent' and missed a day a
            // backfill had already turned into a generic 'leave' row.
            // Present/Late/Half-day are unaffected: they still show exactly
            // as before, leave/permission or not.
            if (!leaveSuppressesAbsent(d)) {
              const isLate = d.record.status === 'late';
              const label = STATUS_PILL[pillKeyFor(d.record.status)]?.label || d.record.status;
              statusPill = (
                <div className={`text-[13px] font-medium px-2 py-1 rounded leading-tight ${
                  isAbsent ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
                  <div>{label}</div>
                  {hours > 0 && <div className="text-[12px] opacity-80">{fmtHM(hours)} Hrs</div>}
                  {isLate && d.record.lateMinutes > 0 && (
                    <div className="text-[11px] font-semibold mt-0.5" style={{ color: '#F5A623' }}>Late {fmtHM(d.record.lateMinutes / 60)}</div>
                  )}
                </div>
              );
            }
          } else if (d && !d.off && !d.leave && !d.permission && !d.halfDayLeave && !d.isFuture && d.isLoaded) {
            statusPill = <div className="text-[13px] font-medium px-2 py-1 rounded leading-tight bg-rose-50 text-rose-700 border border-rose-200">Absent</div>;
          }

          const pill = (leavePill || permissionPill || halfDayLeavePill || statusPill) ? (
            <div className="space-y-1">
              {leavePill}
              {permissionPill}
              {halfDayLeavePill}
              {statusPill}
            </div>
          ) : null;

          const Wrapper = onDayClick ? 'button' : 'div';
          return (
            <Wrapper key={ymd}
              onClick={onDayClick ? () => onDayClick(ymd) : undefined}
              className={`h-[88px] border-r border-b border-slate-100 p-2 text-left transition-colors ${onDayClick ? 'hover:bg-blue-50/40' : ''} ${
                d?.off?.kind === 'holiday' ? 'bg-cyan-50/30' : d?.off?.kind === 'weekend' ? 'bg-amber-50/30' : ''}`}>
              <div className={`text-[13px] font-semibold mb-1 inline-flex items-center justify-center ${
                d?.isToday ? 'w-6 h-6 rounded-full bg-blue-600 text-white' : d?.off ? 'text-slate-400' : 'text-slate-700'}`}>
                {dayNum}
              </div>
              {pill}
            </Wrapper>
          );
        })}
      </div>
    </div>
  );
}

/* ── One day, in full — the side panel opened from any row click ────────────
 *  Same reuse rule as the rest of this file: My Attendance, Team → a
 *  reportee, and Operations → User-specific all open the same panel on the
 *  same shape of day, rather than three screens quietly drifting apart on
 *  what a "day in full" shows. */
const osmLink = (lat, lng) =>
  `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;

/* Check-in and Check-out as one line — the label and time at each end, a
 * connector between them — the same "two ends of a stretch" reading the
 * Timeline view's own row bar uses, rather than two boxes side by side. */
function PunchHeaderBar({ inTime, outTime }) {
  const color = inTime ? '#22c55e' : '#cbd5e1';
  return (
    <div className="flex items-center gap-3">
      <div className="flex-shrink-0">
        <div className="text-[12px] font-bold uppercase tracking-wider text-slate-400">Check-in</div>
        <div className="text-[16px] font-bold text-slate-800 mt-0.5">{inTime || '—'}</div>
      </div>
      <div className="flex-1 relative h-2 min-w-[40px]">
        <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[2px]" style={{ backgroundColor: color, opacity: inTime ? 1 : 0.4 }} />
        <div className="absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white border-2" style={{ borderColor: color }} />
        <div className="absolute right-0 top-1/2 translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white border-2" style={{ borderColor: outTime ? color : '#cbd5e1' }} />
      </div>
      <div className="flex-shrink-0 text-right">
        <div className="text-[12px] font-bold uppercase tracking-wider text-slate-400">Check-out</div>
        <div className="text-[16px] font-bold text-slate-800 mt-0.5">{outTime || '—'}</div>
      </div>
    </div>
  );
}

/* Above this, a fix is standing on real GPS. Below it, the browser fell back
   to Wi-Fi/cell-tower positioning — the only kind that usually works indoors,
   where satellites can't be seen. That fallback can legitimately place the
   same physical spot several hundred metres apart between one punch and the
   next, which otherwise looks exactly like a broken capture. */
const LOW_ACCURACY_METERS = 150;

/* One side's location, under its own end of the header bar above. */
function PunchLocation({ align, time, locationLabel, lat, lng, accuracy }) {
  /* 0,0 is the Atlantic, and it is what a failed capture writes — the same
     guard LocationMapPicker makes for the office pin. */
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
  const [address, setAddress] = useState(null);
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    if (!hasCoords) return;
    let cancelled = false;
    setResolving(true);
    reverseGeocode(lat, lng)
      .then(a => { if (!cancelled) { setAddress(a); setResolving(false); } })
      .catch(() => { if (!cancelled) setResolving(false); });
    return () => { cancelled = true; };
  }, [lat, lng, hasCoords]);

  const right = align === 'right';
  const acc = Number.isFinite(accuracy) ? Math.round(accuracy) : null;
  const lowAccuracy = acc !== null && acc > LOW_ACCURACY_METERS;

  if (!time) return <p className={`text-[13px] text-slate-400 min-w-0 ${right ? 'text-right' : ''}`}>Not recorded.</p>;

  return (
    <div className={`min-w-0 flex items-start gap-1.5 ${right ? 'flex-row-reverse text-right' : ''}`}>
      <MapPin size={13} className="text-slate-400 mt-[3px] flex-shrink-0" />
      <div className="min-w-0">
        {hasCoords ? (
          <>
            <p className="text-[13.5px] text-slate-700 break-words">
              {resolving
                ? 'Resolving address…'
                : (address || 'Address could not be resolved for these coordinates')}
            </p>
            <p className="text-[11.5px] text-slate-400 mt-0.5">
              {lat.toFixed(5)}, {lng.toFixed(5)}{acc !== null && ` · accurate to ±${acc} m`}
            </p>
            {lowAccuracy && (
              <p className="text-[11.5px] text-amber-600 mt-0.5">
                Low-confidence network location, not real GPS — common indoors, and can
                land a few hundred metres from the actual spot.
              </p>
            )}
            <a
              href={osmLink(lat, lng)}
              target="_blank"
              rel="noreferrer"
              className={`inline-flex items-center gap-1 text-[12.5px] font-semibold text-blue-600 hover:text-blue-700 mt-1.5 ${right ? 'flex-row-reverse' : ''}`}
            >
              View map <ExternalLink size={11} />
            </a>
          </>
        ) : (
          <>
            {locationLabel && <p className="text-[13.5px] text-slate-600">{locationLabel}</p>}
            <p className="text-[12px] text-slate-400 mt-0.5">
              No coordinates were captured for this punch, so there is no address and no map.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

const SOURCE_NOTE = { manual: 'Entered manually', import: 'Imported from a file' };

export function DayDetailPanel({ date, record, shiftLabel, kind, loaded, onClose }) {
  const { timeFormat } = useLocaleFormat();
  const sessions = record?.sessions || [];
  // A record with no sessions array (older rows, HR-marked entries) still has
  // a single check-in/check-out pair worth drawing as one session — falling
  // back to the day-level location fields, the only ones such a record has.
  const punchSessions = sessions.length ? sessions : (record?.checkIn ? [{
    checkIn: record.checkIn, checkOut: record.checkOut,
    checkInLocation: record.checkInLocation, checkInLat: record.checkInLat, checkInLng: record.checkInLng,
    checkInAccuracy: record.checkInAccuracy,
    checkOutLocation: record.checkOutLocation, checkOutLat: record.checkOutLat, checkOutLng: record.checkOutLng,
  }] : []);
  const firstIn  = sessions[0]?.checkIn || record?.checkIn || null;
  const lastOut  = sessions.length
    ? sessions[sessions.length - 1]?.checkOut || null
    : record?.checkOut || null;
  const sourceNote = record?.source && record.source !== 'punch'
    ? (SOURCE_NOTE[record.source] || `Source: ${record.source}`)
    : null;

  const heading = date.toLocaleDateString('en-GB', {
    weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
  });

  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        className="absolute right-0 top-0 h-full w-[620px] max-w-full bg-white shadow-2xl border-l border-slate-200 flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100">
          <div>
            <h3 className="text-[17px] font-bold text-slate-800">{heading}</h3>
            <p className="text-[13px] text-slate-500 mt-0.5">{shiftLabel}</p>
          </div>
          <button onClick={onClose}
            className="w-7 h-7 flex-shrink-0 flex items-center justify-center rounded-full hover:bg-slate-100 text-slate-400">
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {kind?.kind === 'holiday' && (
            <div className="text-[13px] font-semibold bg-cyan-50 border border-cyan-200 text-cyan-700 rounded-lg px-3 py-2">
              {kind.label || 'Holiday'}
            </div>
          )}
          {kind?.kind === 'weekend' && (
            <div className="text-[13px] font-semibold bg-amber-50 border border-amber-200 text-amber-700 rounded-lg px-3 py-2">
              Weekend
            </div>
          )}
          {sourceNote && (
            <div className="text-[13px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              {sourceNote}
            </div>
          )}

          {/* A day we never fetched is not a day nobody worked — the same
              distinction the rest of the page makes. */}
          {!record && date > new Date(new Date().setHours(23, 59, 59, 999)) ? (
            <p className="text-[14px] text-slate-500">This day hasn’t happened yet.</p>
          ) : !record && !loaded ? (
            <p className="text-[14px] text-slate-500">
              This day is outside the range that was loaded, so there is nothing to show yet.
            </p>
          ) : !record ? (
            <p className="text-[14px] text-slate-500">No attendance was recorded for this day.</p>
          ) : (
            <>
              {/* One card per session, each its own Check-in ↔ Check-out bar —
                  a day with a lunch break out-and-back reads as two separate
                  stretches rather than one bar spanning the gap between them.
                  Each session now carries its own location (see
                  migrate_session_location.js) rather than borrowing the
                  day's shared check-in/check-out slots, so a re-check-in's
                  own location shows on its own session instead of only the
                  day's first check-in and last check-out ever having one. */}
              {punchSessions.map((s, i) => (
                <div key={i} className="border border-slate-200 rounded-lg px-4 py-3.5">
                  {punchSessions.length > 1 && (
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2.5">
                      Session {i + 1}
                    </p>
                  )}
                  <PunchHeaderBar inTime={fmtT(s.checkIn, timeFormat)} outTime={fmtT(s.checkOut, timeFormat)} />
                  <div className="grid grid-cols-2 gap-4 mt-3 pt-3 border-t border-slate-100">
                    <PunchLocation
                      align="left"
                      time={fmtT(s.checkIn, timeFormat)}
                      locationLabel={s.checkInLocation}
                      lat={s.checkInLat}
                      lng={s.checkInLng}
                      accuracy={s.checkInAccuracy}
                    />
                    <PunchLocation
                      align="right"
                      time={fmtT(s.checkOut, timeFormat)}
                      locationLabel={s.checkOutLocation}
                      lat={s.checkOutLat}
                      lng={s.checkOutLng}
                      accuracy={s.checkOutAccuracy}
                    />
                  </div>
                </div>
              ))}

              {record.lateMinutes > 0 && (
                <p className="text-[13px] font-semibold" style={{ color: '#F5A623' }}>
                  Late by {fmtHM(record.lateMinutes / 60)}
                </p>
              )}
            </>
          )}
        </div>

        <div className="border-t border-slate-100 grid grid-cols-3 divide-x divide-slate-100">
          {[
            { label: 'First Check-In',  val: fmtT(firstIn, timeFormat) || '—' },
            { label: 'Last Check-Out',  val: fmtT(lastOut, timeFormat) || '—' },
            { label: 'Total Hours',     val: record?.workingHours ? fmtHM(record.workingHours) : '—' },
          ].map(({ label, val }) => (
            <div key={label} className="px-3 py-3 text-center">
              <p className="text-[12px] text-slate-400">{label}</p>
              <p className="text-[14px] font-bold text-slate-700 mt-0.5">{val}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
