import KioskPinPrompt from '../../components/KioskPinPrompt';
import React, { useState, useEffect, useRef } from 'react';
import StreakBadge from './StreakBadge';
import { ChevronLeft, ChevronRight, Grid3X3, List, Calendar, ChevronDown, Filter, MoreHorizontal, RotateCcw, Minus, LogIn, LogOut, Download, Eye, Pencil, TimerReset, Briefcase, CalendarDays, Gift, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import api from '../../utils/api';
import RegularizeModal from '../../components/requests/RegularizeModal';
import { useAuth } from '../../context/AuthContext';
import { useAttendance } from '../../context/AttendanceContext';
import { useWeekendRules } from '../../context/WeekendRulesContext';
import toast from 'react-hot-toast';
import { useFormat } from '../../utils/datetime';
import { Portal } from '../../components/celebrate/Celebrate';
import { AttendanceTimelineList, AttendanceListTable, AttendanceCalendarMonth, DayDetailPanel } from './attendanceViews';

/* ── helpers ────────────────────────────────────────────────────────── */

function parseLocalDate(s) {
  if (!s) return null;
  if (typeof s !== 'string' || s.includes('T')) return new Date(s);
  return new Date(s + 'T00:00:00');
}

function fmtHHMM(hours) {
  if (!hours) return '00:00';
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
}

function isoDate(d) { return d.toLocaleDateString('en-CA'); }

/* Same labels LeaveCalendar.jsx (My Space -> Calendar) uses for its own
 * leave-type names, so an approved Casual Leave reads as "Casual Leave"
 * here too rather than a generic "Leave" pill the two calendars disagree
 * on. Permission is deliberately absent — it is handled as its own event
 * below, not folded into this map, same as LeaveCalendar.jsx. */
// Same fixed durations the checkout gate already uses for a half-day leave
// (backend/utils/checkoutMinHours.js's HALF_DAY_LEAVE_MINUTES) — reused
// here, not redefined, so a half-day's displayed interval can never drift
// from what the checkout rule actually grants for it.
const HALF_DAY_LEAVE_MINUTES = { first_half: 4 * 60, second_half: 4 * 60 + 30 };

// "09:30" or "09:30:00" -> 570. Used for both the employee's shift times and
// a permission's stored start_time/end_time -- both plain TIME values, no
// timezone conversion needed (unlike check_in/check_out, which are real
// timestamps).
function minutesOfTimeStr(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

const LEAVE_TYPE_LABELS = {
  casual: 'Casual Leave',
  comp_off: 'Compensatory Off',
  unpaid: 'Leave Without Pay',
};

/* Get week start (Sunday) — matches Zoho's calendar layout. */
function weekOf(d) {
  const date = new Date(d);
  const day = date.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  date.setDate(date.getDate() - day);
  date.setHours(0, 0, 0, 0);
  return date;
}

/* Build 7 days for a given week start */
function buildWeek(weekStart) {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d;
  });
}

/* Every day of the month weekStart falls in — what Calendar view and the
   Monthly filter both actually need on screen, instead of the 7-day strip
   buildWeek() gives everything else. */
function buildMonth(weekStart) {
  const y = weekStart.getFullYear();
  const m = weekStart.getMonth();
  const days = new Date(y, m + 1, 0).getDate();
  return Array.from({ length: days }, (_, i) => new Date(y, m, i + 1));
}

/* ── Add Request Dropdown Menu ────────────────────────────────────────── */
// Same positioning model as the Dashboard variant — caller hands in the
// button's bounding rect, the menu measures its own real height in a
// useLayoutEffect and flips above when there isn't room below.
const RequestMenu = ({ buttonRect, onClose, canRegularize = false, date = null }) => {
  const navigate = useNavigate();
  const menuRef  = useRef(null);
  const [pos, setPos] = useState({ left: -9999, top: -9999, ready: false });

  /* The day the button was pressed on travels with the navigation, so the form
     opens on that date rather than on today — and Apply OnDuty lands on On Duty
     instead of on the Regularization screen, which is where it used to go. */
  const forDay = { openNew: true, date };
  const options = [
    canRegularize && { label: 'Regularize', hint: 'Fix check-in / out times', path: '/attendance/regularization', icon: TimerReset, bg: '#fdf4e3', fg: '#a06a0a', state: forDay },
    { label: 'On duty',    hint: 'Client visit or field work', path: '/attendance/on-duty', icon: Briefcase, bg: '#e6f6fc', fg: '#1b7fa6', state: forDay },
    { label: 'Leave',      hint: 'Take the day off',           path: '/leave-tracker/requests?apply=1', icon: CalendarDays, bg: '#ecebf6', fg: '#2a2260' },
    { label: 'Comp-off',   hint: 'Worked a weekend or holiday', path: '/leave-tracker/comp-off', icon: Gift, bg: '#fdeeee', fg: '#b84a4a' },
  ].filter(Boolean);

  React.useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || !buttonRect) return;
    const menuH = el.offsetHeight;
    const menuW = el.offsetWidth;
    const GUTTER = 16;
    const spaceBelow = window.innerHeight - buttonRect.bottom;
    const spaceAbove = buttonRect.top;
    const openAbove = spaceBelow < menuH + GUTTER && spaceAbove > spaceBelow;
    const top = openAbove
      ? Math.max(GUTTER, buttonRect.top - menuH - 6)
      : Math.min(window.innerHeight - menuH - GUTTER, buttonRect.bottom + 6);
    const left = Math.max(
      GUTTER,
      Math.min(buttonRect.right - menuW, window.innerWidth - menuW - GUTTER)
    );
    setPos({ left, top, ready: true });
  }, [buttonRect]);

  return (
    <div
      ref={menuRef}
      className="request-menu-popup nx-qa fixed z-50 bg-white rounded-2xl shadow-[0_24px_48px_-20px_rgba(23,17,61,.45)] border border-[#ececf2] w-[248px] p-2"
      style={{ left: pos.left, top: pos.top, opacity: pos.ready ? 1 : 0 }}
      onClick={e => e.stopPropagation()}
    >
      <div className="flex items-center justify-between px-2 pt-1 pb-2">
        <span className="text-[11px] font-bold uppercase tracking-[.14em] text-[#9a9aa8]">
          Add request{date ? ` · ${new Date(String(date).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}
        </span>
        <button onClick={onClose} aria-label="Close" className="w-6 h-6 flex items-center justify-center rounded-lg text-[#9a9aa8] hover:text-[#17113d] hover:bg-[#f4f4f8]"><X size={13} /></button>
      </div>
      <div className="space-y-0.5">
        {options.map((opt, idx) => (
          <button key={idx} style={{ animationDelay: `${idx * 40}ms` }}
            onClick={() => { navigate(opt.path, opt.state ? { state: opt.state } : undefined); onClose(); }}
            className="nx-qa-item w-full flex items-center gap-3 px-2 py-2 rounded-xl hover:bg-[#f6f6f9] transition-colors text-left group">
            <span className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 transition-transform group-hover:scale-110 group-hover:-rotate-6" style={{ background: opt.bg, color: opt.fg }}>
              <opt.icon size={17} />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[13.5px] font-semibold text-[#17113d]">{opt.label}</span>
              <span className="block text-[11.5px] text-[#8a8a98] truncate">{opt.hint}</span>
            </span>
            <ChevronRight size={14} className="text-[#c4c4cf] opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all" />
          </button>
        ))}
      </div>
    </div>
  );
};

/* DayDetailPanel (and its PunchDetail/osmLink helpers) now lives in
 * attendanceViews.jsx, shared with Team → a reportee and Operations →
 * User-specific — see that file for why. */

/* ══════════════════════════════════════════════════════════════════════ */

export default function MyAttendance() {
  const { user } = useAuth();
  const fmt = useFormat();
  const { isCheckedIn, isCheckedOut, timerDisplay, checkIn, checkOut, actionLoading: attLoading, elapsed } = useAttendance();
  const { isWeekend: isWeekendByRule } = useWeekendRules();
  const [view, setView] = useState('timeline');
  // Filter period: 'weekly' (the default 7-day strip) or 'monthly' (the
  // whole month). Combined with `view` below into `byMonth`, which is what
  // actually drives the header, the row list, the calendar and the footer —
  // so Weekly/Monthly moves the whole page together, not just the footer.
  const [filterPeriod, setFilterPeriod] = useState('weekly');
  const [showFilter, setShowFilter] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [weekStart, setWeekStart] = useState(weekOf(new Date()));
  const [records, setRecords] = useState([]);
  const [summary, setSummary] = useState(null);
  const [holidays, setHolidays] = useState([]);
  const [calendarMap, setCalendarMap] = useState({});
  // Approved leave/permission, by date -- same source and the same
  // per-day expansion LeaveCalendar.jsx (My Space -> Calendar) already uses,
  // so a date that reads "Casual Leave" there reads the same way here
  // instead of falling back to Absent. { [date]: { leave: {type,label}|null,
  // permission: {text}|null } }
  const [leaveEventsByDate, setLeaveEventsByDate] = useState({});
  const [loadedRange, setLoadedRange] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showReport, setShowReport] = useState(false);
  const [reportTab, setReportTab] = useState('days');
  const [hoveredDay, setHoveredDay] = useState(null);
  const [showRequestMenu, setShowRequestMenu] = useState(null);
  const [detailDay, setDetailDay] = useState(null);
  const [regularizeDate, setRegularizeDate] = useState(null);
  /* Bumped after a request is submitted so the week reloads — the fetch below
     is keyed on the visible range, which does not change when a form closes. */
  const [reloadKey, setReloadKey] = useState(0);

  /* Regularization can be switched off in Configuration → Methods, and the
     route behind it refuses the request while it is. An action that leads to a
     403 is worse than no action, so it goes with the switch. Treated as ON
     until the call answers: the same default AttendanceLanding uses, so a
     failed load still offers it rather than hiding it silently. */
  const [methods, setMethods] = useState(null);
  useEffect(() => {
    let cancelled = false;
    api.get('/attendance-config/methods')
      .then(r => { if (!cancelled) setMethods(r.data?.data || {}); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const regularizationOn = !methods || methods.regularization !== false;

  /**
   * Final weekend decision for a date, applying holiday overrides on top of
   * the weekend rules. Mirrors the precedence used in Dashboard.jsx:
   *   Working-Day Exception > Weekend rules > Other holidays (also non-working).
   */
  const effectiveIsWeekend = (date) => {
    const ymd = isoDate(date);
    const exception = holidays.find(h => isoDate(new Date(h.date)) === ymd);
    if (exception) {
      if (exception.type === 'working_day') return false;       // override → working day
      // A restricted holiday is optional, so it doesn't close the day for
      // anyone who hasn't taken it — fall through to the weekend rules.
      if (exception.type !== 'restricted') return true;         // closure
    }
    return isWeekendByRule(date);
  };

  /**
   * What KIND of day this is, preferring the calendar[] that /attendance/my
   * already sends alongside the punches.
   *
   * The weekend rules can't answer this on their own: isWeekend() returns true
   * for any day that closes the office, holidays included, so Vinayagar
   * Chaturthi was drawn as a Weekend in all three views. The server knows the
   * difference — and the holiday's name — so it gets the last word.
   *
   * Two cases it can't settle, because calendar[] reports every holidays row
   * as kind 'holiday' regardless of type: a working_day override (which opens
   * the day) and a restricted holiday (offered, not imposed). Those fall
   * through to the local rules, which already encode that precedence. So does
   * any date outside the months we fetched.
   */
  const dayInfo = (date) => {
    const ymd = isoDate(date);
    const exception = holidays.find(h => isoDate(new Date(h.date)) === ymd);
    const optional = exception && (exception.type === 'working_day' || exception.type === 'restricted');
    const cal = calendarMap[ymd];
    if (cal && !(cal.kind === 'holiday' && optional)) {
      return {
        holiday: cal.kind === 'holiday',
        weekend: cal.kind === 'weekend',
        name: cal.holidayName || null,
      };
    }
    return { holiday: false, weekend: effectiveIsWeekend(date), name: null };
  };

  const week = buildWeek(weekStart);
  const weekEndDate = new Date(weekStart);
  weekEndDate.setDate(weekStart.getDate() + 6);

  /* Whether the page is showing a month or a week — the one flag everything
   * below reads, instead of the header/arrows/calendar going by `view` while
   * the row list and the footer summary went by `filterPeriod`. Calendar view
   * IS a month by definition, so it counts the same as picking "Monthly" from
   * the Period filter; either one puts the whole page into month mode. */
  const byMonth = view === 'calendar' || filterPeriod === 'monthly';

  /* ── fetch for the visible range ───────────────────────────────────────
   *  Summary is now scoped to the EXACT date range the user is viewing —
   *  Weekly view → 7 days, Monthly view → ~30 days. Previously the summary
   *  always queried the whole month even for a weekly view, which is why
   *  the footer showed "Weekend 10 Days" while only 1 weekend day was on
   *  screen.
   *
   *  /my takes a month, and the month used to come from weekStart alone — so
   *  the week of 30 Aug to 5 Sept asked for August and nothing else, and the
   *  five September days arrived with no record. Both views then filled the
   *  gap with an assertion: the list said Absent, the timeline said 00:00.
   *  Three days somebody had worked read as three days they had not, while
   *  the footer beneath said "Present 3 Days" because IT queried the real
   *  range. Dashboard.jsx already loaded every month its week touched; this
   *  page never got the same treatment.
   */
  useEffect(() => {
    setLoading(true);
    const m = weekStart.getMonth();
    const y = weekStart.getFullYear();

    let rangeStart, rangeEnd;
    if (byMonth) {
      rangeStart = isoDate(new Date(y, m, 1));
      rangeEnd   = isoDate(new Date(y, m + 1, 0));
    } else {
      rangeStart = isoDate(weekStart);
      rangeEnd   = isoDate(weekEndDate);
    }

    /* Every month the visible range touches, de-duplicated so a week inside
     * one month is still a single request. */
    const months = new Map();
    [new Date(rangeStart + 'T00:00:00'), new Date(rangeEnd + 'T00:00:00')].forEach(d => {
      months.set(`${d.getFullYear()}-${d.getMonth()}`, { y: d.getFullYear(), m: d.getMonth() });
    });
    /* And every year, for the same reason: a week spanning New Year needs
     * both years' holidays or 1 January loses its label. */
    const years = [...new Set([...months.values()].map(v => v.y))];

    Promise.all([
      Promise.all([...months.values()].map(({ y: yy, m: mm }) =>
        api.get(`/attendance/my?month=${mm}&year=${yy}`)
          .then(r => ({ rows: r.data.data || [], calendar: r.data.calendar || [] }))
          .catch(() => ({ rows: [], calendar: [] })))),
      api.get(`/attendance/summary?startDate=${rangeStart}&endDate=${rangeEnd}`),
      Promise.all(years.map(yy =>
        api.get(`/holidays?year=${yy}`).then(r => r.data.data || []).catch(() => []))),
      // Same endpoint and status filter LeaveCalendar.jsx (My Space ->
      // Calendar) uses — the one actually scoped to the person looking at
      // the page, not /leaves (admin/manager list-all, 403s for an
      // Employee). Fetched per year, same as holidays above, since a leave
      // spanning New Year needs both years' rows.
      Promise.all(years.map(yy =>
        api.get(`/leaves/my?year=${yy}&status=approved&limit=500`).then(r => r.data?.data || []).catch(() => []))),
    ]).then(([attArrs, r2, holArrs, leaveArrs]) => {
      setRecords(attArrs.flatMap(a => a.rows));
      setSummary(r2.data.data || {});
      setHolidays(holArrs.flat());
      const cal = {};
      attArrs.forEach(a => a.calendar.forEach(c => { cal[c.date] = c; }));
      setCalendarMap(cal);

      /* Same per-day expansion LeaveCalendar.jsx already does: Permission is
       * hours within a day otherwise worked, not a day off, so it gets its
       * own event and never consumes a date the way a real leave does; a
       * multi-day leave skips weekends within its range; everything else
       * becomes a 'leave' event labelled from LEAVE_TYPE_LABELS.
       *
       * A half-day leave (l.isHalfDay) is pulled out into its own
       * 'halfDayLeave' event rather than folded into 'leave' -- it is never
       * a full day off (the person is still expected in for the other
       * half), so it must never read as one. It is always a single day
       * (ApplyLeaveModal only ever lets someone pick one date for it), so
       * no weekend-spanning loop is needed. The exact clock interval is
       * only ever set when the session (first_half/second_half) is
       * actually known -- never guessed -- anchored to the employee's own
       * shift span using the same fixed durations the checkout gate uses. */
      const shiftStartMinutes = minutesOfTimeStr(user?.shift?.start_time) ?? minutesOfTimeStr('09:30');
      const shiftEndMinutes = minutesOfTimeStr(user?.shift?.end_time) ?? minutesOfTimeStr('18:00');
      const leaveMap = {};
      leaveArrs.flat().forEach(l => {
        if (l.leaveType === 'permission') {
          const ds = (l.startDate || '').slice(0, 10);
          if (!ds) return;
          if (!leaveMap[ds]) leaveMap[ds] = {};
          leaveMap[ds].permission = { text: 'Permission', startTime: l.startTime || null, endTime: l.endTime || null };
          return;
        }
        if (l.isHalfDay) {
          const ds = (l.startDate || '').slice(0, 10);
          if (!ds) return;
          if (!leaveMap[ds]) leaveMap[ds] = {};
          let interval = null;
          if (l.halfDayType === 'first_half' || l.halfDayType === 'second_half') {
            const dur = HALF_DAY_LEAVE_MINUTES[l.halfDayType];
            interval = l.halfDayType === 'first_half'
              ? { startMinutes: shiftStartMinutes, endMinutes: shiftStartMinutes + dur }
              : { startMinutes: shiftEndMinutes - dur, endMinutes: shiftEndMinutes };
          }
          leaveMap[ds].halfDayLeave = { label: 'Half Day Leave', halfDayType: l.halfDayType || null, interval };
          return;
        }
        const start = new Date((l.startDate || '').slice(0, 10) + 'T00:00:00');
        const end = new Date((l.endDate || '').slice(0, 10) + 'T00:00:00');
        if (!isFinite(start) || !isFinite(end)) return;
        for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
          const isWknd = typeof isWeekendByRule === 'function'
            ? isWeekendByRule(d)
            : (d.getDay() === 0 || d.getDay() === 6);
          if (isWknd) continue; // a multi-day leave doesn't consume weekend days
          const ds = d.toLocaleDateString('en-CA');
          if (!leaveMap[ds]) leaveMap[ds] = {};
          leaveMap[ds].leave = { type: l.leaveType, label: LEAVE_TYPE_LABELS[l.leaveType] || l.leaveType || 'Leave' };
        }
      });
      setLeaveEventsByDate(leaveMap);

      /* What was actually asked for. A day outside this is one we have no
       * information about, which is not the same as a day nobody worked —
       * and telling them apart is what stops a fetch gap wearing the costume
       * of an absence. */
      setLoadedRange({ start: rangeStart, end: rangeEnd });
    }).catch(() => {}).finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekStart.getMonth(), weekStart.getFullYear(), weekStart.getDate(), byMonth, reloadKey]);

  /* ── map records by date ── */
  const recordMap = {};
  records.forEach(r => {
    const d = parseLocalDate(r.date);
    if (d) recordMap[isoDate(d)] = r;
  });

  /* Did we actually ask about this day?
   *
   * Absence of a record meant "absent" everywhere on this page, so a day the
   * fetch never covered was indistinguishable from a day somebody did not
   * come in — which is how three worked days read as three absences. A day
   * outside the loaded range now says nothing rather than the wrong thing. */
  const isLoaded = (ds) => !loadedRange || (ds >= loadedRange.start && ds <= loadedRange.end);

  /* ── navigation ──
   * In month mode (Calendar view, or the Monthly filter) the arrows step a
   * month. Stepping a week at a time meant four or five clicks to reach the
   * previous month, and every click but the last appeared to do nothing at
   * all — the grid only redraws when the week lands in a different month.
   *
   * The 15th is the anchor deliberately: weekOf() walks back at most six days,
   * so a week starting from mid-month can never fall out of the month we
   * meant to show, which is what the whole page reads its month from. */
  const step = (n) => {
    const d = byMonth
      ? new Date(weekStart.getFullYear(), weekStart.getMonth() + n, 15)
      : new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + n * 7);
    setWeekStart(weekOf(d));
  };
  const goToday = () => setWeekStart(weekOf(new Date()));

  /* Nothing to see ahead of today, in either unit. */
  const now = new Date();
  const atLatest = byMonth
    ? (weekStart.getFullYear() * 12 + weekStart.getMonth()) >= (now.getFullYear() * 12 + now.getMonth())
    : weekEndDate >= new Date(new Date().setHours(23, 59, 59, 999));

  const fmtRange = (s, e) =>
    `${s.toLocaleDateString('en-IN', { day:'2-digit', month:'2-digit', year:'numeric' })} - ${e.toLocaleDateString('en-IN', { day:'2-digit', month:'2-digit', year:'numeric' })}`;

  /* Say what is actually on screen: a month in calendar view, a week otherwise.
     A month grid under a seven-day range was two different answers to the
     same question. */
  const headerLabel = byMonth
    ? weekStart.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    : fmtRange(weekStart, weekEndDate);

  const todayStr = isoDate(new Date());

  // Close request menu on outside click
  useEffect(() => {
    const handleClick = () => setShowRequestMenu(null);
    if (showRequestMenu) {
      document.addEventListener('click', handleClick);
      return () => document.removeEventListener('click', handleClick);
    }
  }, [showRequestMenu]);

  /* The shape attendanceViews.jsx draws — every view (Timeline, List,
   * Calendar) reads the same array, so whichever range is actually in force
   * (the week, or the whole month in byMonth) is what all three show. Built
   * from the same recordMap and dayInfo the rest of this page already
   * computes, so this is a relabelling, not a second source of truth. */
  const sharedDays = (byMonth ? buildMonth(weekStart) : week).map(day => {
    const ds = isoDate(day);
    const r = recordMap[ds] || null;
    const kind = dayInfo(day);
    const leaveEvents = leaveEventsByDate[ds] || null;
    return {
      date: ds,
      isToday: ds === todayStr,
      isFuture: ds > todayStr,
      isLoaded: isLoaded(ds),
      off: kind.holiday ? { kind: 'holiday', label: kind.name || 'Holiday' }
         : kind.weekend ? { kind: 'weekend', label: 'Weekend' }
         : null,
      record: r,
      leave: leaveEvents?.leave || null,
      permission: leaveEvents?.permission || null,
      halfDayLeave: leaveEvents?.halfDayLeave || null,
    };
  });

  /* ── shift info ── */
  const shift = user?.shift;
  const shiftLabel = shift?.name
    ? `${shift.name} [ ${fmt.time(shift.start_time || '09:30')} - ${fmt.time(shift.end_time || '18:00')} ]`
    : `General Shift [ ${fmt.time('09:30')} - ${fmt.time('18:00')} ]`;

  const state = isCheckedOut ? 'done' : isCheckedIn ? 'in' : 'idle';
  const periodWord = byMonth ? 'this month' : 'this week';

  const doExport = () => {
    const start = isoDate(byMonth ? new Date(weekStart.getFullYear(), weekStart.getMonth(), 1) : weekStart);
    const end = isoDate(byMonth ? new Date(weekStart.getFullYear(), weekStart.getMonth() + 1, 0) : weekEndDate);
    // Fetch + anchor so the browser saves the file under the server's name.
    const token = localStorage.getItem('nxt_token');
    fetch(`${api.defaults.baseURL}/attendance/export?startDate=${start}&endDate=${end}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.blob())
      .then(blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `attendance_${start}_to_${end}.csv`;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        URL.revokeObjectURL(url);
      })
      .catch(() => toast.error('Export failed. Please try again.'));
  };

  // ── Today's shift progress ──
  const toMin = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };
  const shiftMins = (() => { const a = toMin(shift?.start_time), b = toMin(shift?.end_time); return a !== null && b !== null ? ((b - a + 1440) % 1440) || 510 : 510; })();
  const tParts = String(timerDisplay || '00:00:00').split(':').map(x => x.trim().padStart(2, '0'));
  const workedMins = (() => { const [h, m] = String(timerDisplay || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); })();
  const shiftPct = Math.min(1, workedMins / shiftMins);
  const remainingMin = shiftMins - workedMins;
  const todayRec = recordMap[todayStr];
  const todayIn = todayRec?.checkIn ? fmt.instant(todayRec.checkIn) : null;

  // ── Period figures with something to measure them against ──
  const workDays = Math.max(1, summary?.payableDays ?? 0);
  const targetHrs = workDays * (shiftMins / 60);
  const Seg = ({ items, value, onChange }) => (
    <div className="inline-flex rounded-xl bg-[#f1f1f6] p-1">
      {items.map(it => (
        <button key={it.val} onClick={() => onChange(it.val)} title={it.label}
          className={`h-8 px-3 rounded-lg flex items-center gap-1.5 text-[13px] font-medium transition-all ${
            value === it.val ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>
          {it.icon}{it.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="min-h-full font-sans bg-[#f6f7fa] px-6 py-5 space-y-5 att-page">
      <StreakBadge />
      <KioskPinPrompt />

      {/* ── Today + this period at a glance ─────────────────────────── */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-5 items-stretch">
        {/* Today */}
        <section className="pro-card at-today flex flex-col overflow-hidden">
          <div className="px-6 pt-5 flex flex-wrap items-center gap-2">
            <div className="mr-auto min-w-0">
              <p className="pro-label">Today</p>
              <p className="text-[16px] font-semibold text-[#17113d] mt-0.5">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
            </div>
            <span className={`at-pill is-${state}`}><i />{state === 'in' ? 'Checked in' : state === 'done' ? 'Checked out' : 'Not checked in'}</span>
          </div>

          <div className="px-6 pt-5 flex flex-wrap items-end gap-x-8 gap-y-4">
            <div>
              <p className="text-[12px] text-[#8a8a98]">{state === 'idle' ? 'Ready when you are' : 'Worked today'}</p>
              <p className="at-clock mt-1">
                {tParts[0]}<span className={state === 'in' ? 'ci-colon' : ''}>:</span>{tParts[1]}
                <span className="at-sec"><span key={tParts[2]} className={state === 'in' ? 'nx-tick inline-block' : 'inline-block'}>{tParts[2]}</span></span>
              </p>
            </div>
            <div className="flex gap-6 pb-1.5">
              <div><p className="text-[11.5px] text-[#8a8a98]">Checked in</p><p className="text-[15px] font-semibold text-[#17113d] tabular-nums mt-0.5">{todayIn || '—'}</p></div>
              <div><p className="text-[11.5px] text-[#8a8a98]">{remainingMin < 0 ? 'Overtime' : 'Time left'}</p>
                <p className={`text-[15px] font-semibold tabular-nums mt-0.5 ${remainingMin < 0 ? 'text-[#a06a0a]' : 'text-[#17113d]'}`}>{state === 'idle' ? '—' : `${Math.floor(Math.abs(remainingMin) / 60)}h ${String(Math.abs(remainingMin) % 60).padStart(2, '0')}m`}</p></div>
              <div><p className="text-[11.5px] text-[#8a8a98]">Of shift</p><p className="text-[15px] font-semibold text-[#2f8f4e] tabular-nums mt-0.5">{Math.round(shiftPct * 100)}%</p></div>
            </div>
          </div>

          {/* Shift as a timeline: start → end, with when you came in and where "now" is */}
          {(() => {
            const sStart = toMin(shift?.start_time || '09:30');
            const nowD = new Date(); const nowMin = nowD.getHours() * 60 + nowD.getMinutes();
            const inD = todayRec?.checkIn ? new Date(todayRec.checkIn) : null;
            const inMin = inD ? inD.getHours() * 60 + inD.getMinutes() : null;
            const pctOf = (m) => Math.max(0, Math.min(100, (((m - sStart + 1440) % 1440) / shiftMins) * 100));
            const a = inMin !== null ? pctOf(inMin) : null;
            const b = state === 'in' ? pctOf(nowMin) : todayRec?.checkOut ? pctOf(new Date(todayRec.checkOut).getHours() * 60 + new Date(todayRec.checkOut).getMinutes()) : a;
            const late = todayRec?.lateMinutes || 0;
            return (
              <div className="px-6 pt-6">
                <div className="at-track">
                  {a !== null && <span className="at-fill" style={{ left: `${a}%`, width: `${Math.max(0.8, (b ?? a) - a)}%` }} />}
                  {a !== null && <span className="at-mark is-in" style={{ left: `${a}%` }} title="Checked in" />}
                  {state === 'in' && <span className="at-mark is-now" style={{ left: `${b}%` }}><em>Now</em></span>}
                </div>
                <div className="flex justify-between mt-2 text-[11.5px] text-[#8a8a98]">
                  <span>{fmt.time(shift?.start_time || '09:30')} start</span>
                  {late > 0 && <span className="at-late">Late by {Math.floor(late / 60) ? `${Math.floor(late / 60)}h ` : ''}{late % 60}m</span>}
                  <span>{fmt.time(shift?.end_time || '18:00')} end</span>
                </div>
                <p className="text-[11.5px] text-[#9a9aa8] mt-1 truncate">{shiftLabel}</p>
              </div>
            );
          })()}

          <div className="mt-auto px-6 pt-5 pb-5 flex gap-3">
            <input placeholder="Add a note (optional)" className="flex-1 min-w-0 h-11 px-4 rounded-xl border border-[#e4e4ec] bg-[#fafafc] text-[13.5px] outline-none focus:bg-white focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10 transition" />
            {state === 'in' ? (
              <button onClick={() => checkOut()} disabled={attLoading} className="at-btn is-out"><LogOut size={16} /> Check out</button>
            ) : (
              <button onClick={() => checkIn()} disabled={attLoading} className="at-btn is-in"><LogIn size={16} /> {state === 'done' ? 'Check in again' : 'Check in'}</button>
            )}
          </div>
        </section>

        {/* This period */}
        <section className="pro-card flex flex-col overflow-hidden">
          <div className="px-6 pt-5 flex items-center gap-2">
            <div className="mr-auto">
              <p className="pro-label">{byMonth ? 'This month' : 'This week'}</p>
              <p className="text-[16px] font-semibold text-[#17113d] mt-0.5">{headerLabel}</p>
            </div>
            <button onClick={() => { setReportTab('days'); setShowReport(true); }} className="pro-btn is-sm">Full report <ChevronRight size={13} /></button>
          </div>

          {/* Day-by-day hours */}
          <div className="px-6 pt-5">
            {byMonth && <p className="text-[11.5px] text-[#9a9aa8] mb-2">Week of {fmtRange(weekStart, weekEndDate)}</p>}
            <div className="grid grid-cols-7 gap-2 items-end h-[112px]">
              {week.map(day => {
                const ds = isoDate(day);
                const r = recordMap[ds];
                const off = dayInfo(day);
                const isT = ds === todayStr;
                const hrs = isT && state === 'in' ? workedMins / 60 : parseFloat(r?.workingHours) || 0;
                const pct = Math.min(1, hrs / (shiftMins / 60));
                const tone = isT && state === 'in' ? 'is-live' : r?.status === 'late' ? 'is-late' : r?.status === 'half-day' ? 'is-half' : r?.status === 'leave' ? 'is-leave' : hrs > 0 ? 'is-ok' : '';
                return (
                  <div key={ds} className="flex flex-col items-center justify-end h-full gap-1.5" title={`${day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })}${hrs ? ` · ${fmtHHMM(hrs)} hrs` : off.holiday ? ` · ${off.name || 'Holiday'}` : off.weekend ? ' · Weekend' : ''}`}>
                    <span className="text-[10.5px] font-semibold text-[#6b6b7b] tabular-nums h-3.5">{hrs ? fmtHHMM(hrs) : ''}</span>
                    <span className={`at-col ${tone} ${off.weekend || off.holiday ? 'is-off' : ''} ${ds > todayStr ? 'is-future' : ''}`} style={{ height: `${hrs ? Math.max(8, pct * 100) : 100}%` }} />
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-7 gap-2 mt-2 border-t border-[#efeff4] pt-2">
              {week.map(day => {
                const ds = isoDate(day);
                return <span key={ds} className={`text-center text-[11px] ${ds === todayStr ? 'font-bold text-[#2a2260]' : 'text-[#9a9aa8]'}`}>{day.toLocaleDateString('en-GB', { weekday: 'short' }).slice(0, 2)}<span className="block text-[10px] font-normal">{day.getDate()}</span></span>;
              })}
            </div>
          </div>

          {/* Period figures */}
          <div className="mt-auto grid grid-cols-2 sm:grid-cols-4 border-t border-[#efeff4] mt-5">
            {[
              { label: 'Present', val: `${summary?.present ?? 0}`, sub: `of ${workDays} days`, tab: 'days', fg: '#2f8f4e' },
              { label: 'Hours', val: fmtHHMM(summary?.totalHours ?? 0), sub: `of ${Math.round(targetHrs)}h`, tab: 'hours', fg: '#2f6fc0' },
              { label: 'Late', val: fmtHHMM((summary?.totalLateMinutes ?? 0) / 60), sub: (summary?.totalLateMinutes ?? 0) ? 'hrs late' : 'on time', tab: 'hours', fg: (summary?.totalLateMinutes ?? 0) ? '#c0612b' : '#2f8f4e' },
              { label: 'Leave', val: `${(summary?.leave ?? 0) + (summary?.halfDay ?? 0) / 2}`, sub: `${summary?.halfDay ?? 0} half day${(summary?.halfDay ?? 0) === 1 ? '' : 's'}`, tab: 'days', fg: '#6b4ba8' },
            ].map(k => (
              <button key={k.label} onClick={() => { setReportTab(k.tab); setShowReport(true); }} className="co-stat text-left">
                <span className="flex items-center gap-1.5 text-[12px] text-[#6b6b7b]"><span className="w-1.5 h-1.5 rounded-full" style={{ background: k.fg }} />{k.label}</span>
                <span className="block text-[20px] font-semibold text-[#17113d] tabular-nums leading-none mt-2">{loading ? '–' : k.val}</span>
                <span className="block text-[11px] text-[#9a9aa8] mt-1">{k.sub}</span>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* ── Records ───────────────────────────────────────────────── */}
      <section className="pro-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 px-5 py-3.5 border-b border-[#efeff4]">
          <div className="flex items-center gap-1">
            <button onClick={() => step(-1)} title={byMonth ? 'Previous month' : 'Previous week'} className="att-icon-btn"><ChevronLeft size={16} /></button>
            <button onClick={goToday} className="h-8 px-3 rounded-lg text-[13px] font-medium text-[#17113d] hover:bg-[#f4f4f8] transition-colors">Today</button>
            <button onClick={() => step(1)} disabled={atLatest} title={atLatest ? 'No future attendance to view' : byMonth ? 'Next month' : 'Next week'} className="att-icon-btn"><ChevronRight size={16} /></button>
          </div>
          <h2 className="text-[15px] font-semibold text-[#17113d]">{headerLabel}</h2>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Seg value={byMonth ? 'monthly' : 'weekly'}
              onChange={(v) => { setFilterPeriod(v); if (v === 'weekly' && view === 'calendar') setView('timeline'); }}
              items={[{ val: 'weekly', label: 'Week' }, { val: 'monthly', label: 'Month' }]} />
            <Seg value={view} onChange={setView} items={[
              { val: 'timeline', label: 'Timeline', icon: <Grid3X3 size={13} /> },
              { val: 'list', label: 'List', icon: <List size={13} /> },
              { val: 'calendar', label: 'Calendar', icon: <Calendar size={13} /> },
            ]} />
            <button onClick={doExport} className="h-9 px-3.5 rounded-xl border border-[#e2e2ea] text-[13px] font-medium text-[#17113d] hover:bg-[#f7f7fb] flex items-center gap-1.5 transition-colors">
              <Download size={14} /> Export
            </button>
          </div>
        </div>

        <div className="att-embed">
          {loading ? (
            <div className="flex justify-center py-16">
              <div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" />
            </div>
          ) : view === 'timeline' ? (
            <AttendanceTimelineList
              days={sharedDays}
              timeFormat={fmt.timeFormat}
              onRowClick={(ds) => setDetailDay(ds)}
              onAddRequest={(ds, buttonRect) => {
                // Today and past days can be regularized, punch or not; the server owns the deadline.
                const canRegularize = regularizationOn && ds <= todayStr;
                setShowRequestMenu({ buttonRect, canRegularize, date: ds });
              }}
            />
          ) : view === 'list' ? (
            <AttendanceListTable
              days={sharedDays}
              timeFormat={fmt.timeFormat}
              sortId="my-attendance-list"
              onRowClick={(ds) => setDetailDay(ds)}
              onQuickRegularize={regularizationOn ? (ds) => setRegularizeDate(ds) : undefined}
              canQuickRegularize={(ds) => ds <= todayStr}
            />
          ) : (
            <div className="p-4">
              <AttendanceCalendarMonth
                year={weekStart.getFullYear()} month={weekStart.getMonth()}
                title={new Date(weekStart.getFullYear(), weekStart.getMonth(), 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                days={sharedDays}
                onDayClick={(ymd) => setWeekStart(weekOf(parseLocalDate(ymd)))}
              />
            </div>
          )}
        </div>
      </section>

      {/* ── Slide-in Attendance Report panel ────────────────────────── */}
      {showReport && (
        <Portal>
          <div className="dv-scrim" onClick={() => setShowReport(false)} />
          <aside className="dv-panel" role="dialog" aria-label="Attendance report">
            <div className="flex items-center justify-between px-5 h-14 border-b border-[#efeff4] flex-shrink-0">
              <div><p className="text-[15px] font-semibold text-[#17113d]">Attendance report</p><p className="text-[11.5px] text-[#8a8a98]">{headerLabel}</p></div>
              <button onClick={() => setShowReport(false)} aria-label="Close" className="w-8 h-8 rounded-lg hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
            </div>
            <div className="flex gap-5 px-5 border-b border-[#efeff4] flex-shrink-0">
              {['days', 'hours'].map(t => (
                <button key={t} onClick={() => setReportTab(t)} className={`py-3 text-[13px] font-medium border-b-2 -mb-px capitalize ${reportTab === t ? 'border-[#2a2260] text-[#17113d]' : 'border-transparent text-[#8a8a98] hover:text-[#17113d]'}`}>{t}</button>
              ))}
            </div>
            <ul className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {/* /summary reports exactly two aggregates measured in hours —
                  worked and late; everything else is a count of days. */}
              {(reportTab === 'hours' ? [
                { label: 'Total hours', val: fmtHHMM(summary?.totalHours ?? 0), unit: 'hrs', color: '#2f8f4e' },
                { label: 'Late hours',  val: fmtHHMM((summary?.totalLateMinutes ?? 0) / 60), unit: 'hrs', color: '#c0612b' },
              ] : [
                { label: 'Payable days', val: summary?.payableDays ?? 0, color: '#2a2260' },
                { label: 'Present',      val: summary?.present ?? 0,     color: '#2f8f4e' },
                { label: 'Half day',     val: summary?.halfDay ?? 0,     color: '#a06a0a' },
                { label: 'On duty',      val: summary?.onDuty ?? 0,      color: '#2f6fc0' },
                { label: 'Paid leave',   val: summary?.leave ?? 0,       color: '#6b4ba8' },
                { label: 'Holidays',     val: summary?.holidays ?? 0,    color: '#e3a21a' },
                { label: 'Weekend',      val: summary?.weekend ?? 0,     color: '#9a9aa8' },
                { label: 'Unpaid leave', val: summary?.unpaid ?? 0,      color: '#b84a4a' },
              ]).map(({ label, val, unit, color }) => (
                <li key={label} className="flex items-center gap-3 px-3 py-3 rounded-xl border border-[#f0f0f5]">
                  <span className="w-1 h-8 rounded-full flex-shrink-0" style={{ background: color }} />
                  <span className="flex-1 text-[13.5px] text-[#4a4a5a]">{label}</span>
                  <span className="text-[16px] font-semibold text-[#17113d] tabular-nums">{val}</span>
                  <span className="text-[12px] text-[#9a9aa8] w-9">{unit || (val === 1 ? 'day' : 'days')}</span>
                </li>
              ))}
            </ul>
          </aside>
        </Portal>
      )}

       {/* ── One day's detail, opened from a list row ────────────────── */}
       {detailDay && (
         <DayDetailPanel
           date={parseLocalDate(detailDay)}
           record={recordMap[detailDay] || null}
           shiftLabel={shiftLabel}
           kind={sharedDays.find(d => d.date === detailDay)?.off || null}
           loaded={isLoaded(detailDay)}
           onClose={() => setDetailDay(null)}
         />
       )}

       {/* Regularization, prefilled with the day whose pencil was pressed.
           The one form in the product — it reads its own reason list and
           mandatory-field rules from Settings, so a copy here would drift. */}
       {regularizeDate && (
         <RegularizeModal
           date={regularizeDate}
           onClose={() => setRegularizeDate(null)}
           onDone={() => { setRegularizeDate(null); setReloadKey(k => k + 1); }}
         />
       )}

       {/* Request Dropdown Menu */}
       {showRequestMenu && (
         <RequestMenu
           buttonRect={showRequestMenu.buttonRect}
           canRegularize={!!showRequestMenu.canRegularize}
           date={showRequestMenu.date}
           onClose={() => setShowRequestMenu(null)}
         />
       )}
     </div>
   );
}
