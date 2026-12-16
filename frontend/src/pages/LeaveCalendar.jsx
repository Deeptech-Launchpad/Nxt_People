import React, { useState, useEffect, useMemo } from 'react';
import { ChevronLeft, ChevronRight, LogIn, LogOut, Timer, PartyPopper, Plane, AlertCircle, Clock3, Sparkles, CalendarDays, Coffee, FileClock } from 'lucide-react';
import api from '../utils/api';
import { useWeekendRules } from '../context/WeekendRulesContext';
import { formatHoursDuration, useFormat, formatInstantTime } from '../utils/datetime';
import CountUp from '../components/home/CountUp';
import ApplyLeaveModal from '../components/requests/ApplyLeaveModal';
import RegularizeModal from '../components/requests/RegularizeModal';
import './calendar/LeaveCalendar.css';

/* ─────────────────────────────────────────────────────────────────────────
 *  My calendar — month grid on the left, the picked day on the right.
 *  Data: /attendance/my (the month), /holidays (the year), /leaves/my.
 *  "Absent" is only inferred for working days since attendance tracking
 *  began for this person (or this week), so months before the system went
 *  live read "No data" instead of a wall of red.
 * ──────────────────────────────────────────────────────────────────────── */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LEAVE_TYPE_LABELS = { casual: 'Casual Leave', comp_off: 'Compensatory Off', unpaid: 'Leave Without Pay' };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function fmtClock(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  if (!m) return '';
  let h = Number(m[1]); const ampm = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return `${h}:${m[2]} ${ampm}`;
}
const hm = (hours) => { if (!hours) return ''; const h = Math.floor(hours); const m = Math.round((hours % 1) * 60); return `${h}h ${String(m).padStart(2, '0')}m`; };

export const KIND = {
  present:    { label: 'Present',    color: '#2f9e5b', soft: '#e9f7ef', icon: LogIn },
  late:       { label: 'Late',       color: '#d9822b', soft: '#fdf1e4', icon: Clock3 },
  leave:      { label: 'Leave',      color: '#e3a21a', soft: '#fdf5e2', icon: Plane },
  permission: { label: 'Permission', color: '#7a5fd3', soft: '#f1edfc', icon: FileClock },
  holiday:    { label: 'Holiday',    color: '#1b8fbf', soft: '#e5f5fc', icon: PartyPopper },
  absent:     { label: 'Absent',     color: '#d64545', soft: '#fdeeee', icon: AlertCircle },
};

export default function LeaveCalendar() {
  const { timeFormat } = useFormat();
  const { isWeekend: isWeekendByRule } = useWeekendRules();
  const [date, setDate] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [dir, setDir] = useState(0);
  const [data, setData] = useState({ events: {}, recs: {}, holidays: [] });
  const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState(() => ymd(new Date()));
  const [focus, setFocus] = useState(null);           // legend filter
  const [modal, setModal] = useState(null);           // { kind: 'leave'|'regularize', date }
  const [reload, setReload] = useState(0);

  const year = date.getFullYear();
  const month = date.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDay = new Date(year, month, 1).getDay();
  const todayStr = ymd(new Date());
  const isWknd = (d) => (typeof isWeekendByRule === 'function' ? isWeekendByRule(d) : (d.getDay() === 0 || d.getDay() === 6));

  const go = (delta) => {
    setDir(delta);
    const n = new Date(year, month + delta, 1);
    setDate(n);
    const t = new Date();
    setSel(n.getFullYear() === t.getFullYear() && n.getMonth() === t.getMonth() ? ymd(t) : ymd(n));
  };
  const goToday = () => { const t = new Date(); setDir(0); setDate(new Date(t.getFullYear(), t.getMonth(), 1)); setSel(ymd(t)); };

  useEffect(() => {
    setLoading(true);
    let live = true;
    Promise.all([
      api.get(`/attendance/my?month=${month}&year=${year}`).catch(() => ({ data: { data: [] } })),
      api.get(`/holidays?year=${year}`).catch(() => ({ data: { data: [] } })),
      api.get(`/leaves/my?year=${year}&status=approved&limit=500`).catch(() => ({ data: { data: [] } })),
    ]).then(([attRes, holRes, leaveRes]) => {
      if (!live) return;
      const attData = attRes.data?.data || [];
      const holData = holRes.data?.data || [];
      const leaveData = leaveRes.data?.data || [];
      const ev = {}; const recs = {};
      const push = (d, e) => { (ev[d] = ev[d] || []).push(e); };

      holData.forEach(h => {
        const hd = h.date?.split('T')[0]; if (!hd) return;
        push(hd, { type: h.type === 'working_day' ? 'present' : 'holiday', text: h.name, working: h.type === 'working_day' });
      });
      leaveData.forEach(l => {
        if (l.leaveType === 'permission') {
          const ds = (l.startDate || '').slice(0, 10);
          if (!ds) return;
          const range = l.startTime && l.endTime ? `${fmtClock(l.startTime)} – ${fmtClock(l.endTime)}` : (l.hours ? formatHoursDuration(l.hours) : '');
          push(ds, { type: 'permission', text: 'Permission', sub: range });
          return;
        }
        const start = new Date((l.startDate || '').slice(0, 10) + 'T00:00:00');
        const end = new Date((l.endDate || '').slice(0, 10) + 'T00:00:00');
        for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
          if (d.getMonth() !== month || d.getFullYear() !== year || isWknd(d)) continue;
          push(ymd(d), { type: 'leave', text: LEAVE_TYPE_LABELS[l.leaveType] || l.leaveType || 'Leave', sub: l.reason || '' });
        }
      });
      attData.forEach(a => {
        if (!a.date) return;
        const ad = String(a.date).slice(0, 10);
        recs[ad] = a;
        const covered = (ev[ad] || []).some(e => ['leave', 'holiday', 'permission'].includes(e.type) && !e.working);
        if (a.status === 'absent' && a.checkOut) { if (!covered) push(ad, { type: 'absent', text: 'Absent' }); }
        else if (['present', 'late', 'half-day'].includes(a.status) && a.checkOut) {
          const late = Number(a.lateMinutes) > 0 || a.status === 'late';
          push(ad, { type: late ? 'late' : 'present', text: a.status === 'half-day' ? 'Half day' : late ? 'Late' : 'Present', hours: a.workingHours || a.totalHours });
        }
      });
      // Absent only from the first tracked day (or this week) onward.
      const trackStart = Object.keys(recs).sort()[0] || null;
      const wk = new Date(); wk.setDate(wk.getDate() - wk.getDay()); const weekStart = ymd(wk);
      for (let d = 1; d <= daysInMonth; d++) {
        const day = new Date(year, month, d); const ds = ymd(day);
        if (ds >= todayStr || isWknd(day)) continue;
        if ((ev[ds] || []).length) continue;
        if ((trackStart && ds >= trackStart) || ds >= weekStart) push(ds, { type: 'absent', text: 'Absent', missing: true });
      }
      const upcoming = holData.filter(h => h.type !== 'working_day' && String(h.date).slice(0, 10) >= todayStr)
        .sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(0, 3);
      setData({ events: ev, recs, holidays: upcoming });
    }).finally(() => live && setLoading(false));
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, month, daysInMonth, reload]);

  const { events, recs } = data;
  const tally = useMemo(() => {
    const t = {};
    Object.entries(events).forEach(([d, list]) => {
      if (!d.startsWith(`${year}-${String(month + 1).padStart(2, '0')}`)) return;
      list.forEach(e => { if (!e.working) t[e.type] = (t[e.type] || 0) + 1; });
    });
    return t;
  }, [events, year, month]);
  const worked = (tally.present || 0) + (tally.late || 0);
  const due = worked + (tally.absent || 0);
  const pct = due ? Math.round((worked / due) * 100) : 0;
  const totalHours = Object.entries(recs).reduce((s, [, r]) => s + (Number(r.workingHours || r.totalHours) || 0), 0);

  const primaryType = (list) => (list.find(e => !e.working) || list[0])?.type;

  /* ── selected day ── */
  const selDate = new Date(sel + 'T00:00:00');
  const selEvents = events[sel] || [];
  const selRec = recs[sel];
  const selWeekend = isWknd(selDate);
  const selFuture = sel > todayStr;
  const selType = primaryType(selEvents);
  const K = KIND[selType];

  return (
    <div className="lc-page">
      {/* header */}
      <div className="lc-head">
        <div>
          <p className="lc-eyebrow"><CalendarDays size={13} /> My calendar</p>
          <h1 key={`${year}-${month}`} className={`lc-title ${dir > 0 ? 'from-r' : dir < 0 ? 'from-l' : ''}`}>
            {date.toLocaleString('en-US', { month: 'long' })} <span>{year}</span>
          </h1>
        </div>
        <div className="lc-nav">
          <button onClick={goToday} className="lc-today">Today</button>
          <div className="lc-arrows">
            <button onClick={() => go(-1)} aria-label="Previous month"><ChevronLeft size={16} /></button>
            <button onClick={() => go(1)} aria-label="Next month"><ChevronRight size={16} /></button>
          </div>
        </div>
      </div>

      {/* legend = filter */}
      <div className="lc-legend">
        {Object.entries(KIND).map(([k, v], i) => (
          <button key={k} onClick={() => setFocus(f => f === k ? null : k)} style={{ '--c': v.color, '--s': v.soft, '--i': i }}
            className={`lc-chip ${focus === k ? 'is-on' : ''} ${focus && focus !== k ? 'is-dim' : ''}`}>
            <i />{v.label}<b><CountUp value={tally[k] || 0} /></b>
          </button>
        ))}
        {focus && <button className="lc-clear" onClick={() => setFocus(null)}>Show all</button>}
      </div>

      <div className="lc-body">
        {/* month grid */}
        <div className="lc-grid-card">
          {loading && <div className="lc-loading"><span /></div>}
          <div className="lc-dow">{DAYS.map(d => <span key={d}>{d}</span>)}</div>
          <div key={`${year}-${month}`} className={`lc-grid ${dir > 0 ? 'slide-r' : dir < 0 ? 'slide-l' : ''}`}>
            {Array.from({ length: firstDay }).map((_, i) => <span key={`e${i}`} className="lc-pad" />)}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const dn = i + 1; const day = new Date(year, month, dn); const ds = ymd(day);
              const list = events[ds] || []; const type = primaryType(list); const kk = KIND[type];
              const wknd = isWknd(day) && !list.some(e => e.working);
              const isToday = ds === todayStr; const future = ds > todayStr;
              const ev = list.find(e => e.type === type);
              const hrs = ev?.hours ? Number(ev.hours) : 0;
              const dim = focus && !list.some(e => e.type === focus);
              const rec = recs[ds];
              return (
                <button key={ds} onClick={() => setSel(ds)} style={{ '--i': i, '--c': kk?.color || '#c9c8d6', '--s': kk?.soft || '#fff' }}
                  className={`lc-cell ${kk ? `has-${type}` : ''} ${wknd ? 'is-wknd' : ''} ${isToday ? 'is-today' : ''} ${future ? 'is-future' : ''} ${sel === ds ? 'is-sel' : ''} ${dim ? 'is-dim' : ''}`}>
                  <span className="lc-num">{dn}</span>
                  {kk && <kk.icon size={13} className="lc-ico" />}
                  {wknd && !kk && <Coffee size={13} className="lc-ico lc-ico-w" />}
                  <span className="lc-cell-body">
                    {ev && <em className="lc-tag" title={ev.text}>{type === 'holiday' ? ev.text : ev.text}</em>}
                    {!ev && wknd && <em className="lc-tag lc-tag-w">Weekend</em>}
                    {!ev && isToday && rec?.checkIn && <em className="lc-tag lc-tag-live"><i />Working</em>}
                    {hrs > 0 && (
                      <span className="lc-hrs"><small>{hm(hrs)}</small><span className="lc-bar"><i style={{ width: `${Math.min(100, (hrs / 9) * 100)}%` }} /></span></span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* side panel */}
        <aside className="lc-side">
          <div key={sel} className="lc-day" style={{ '--c': K?.color || '#2a2260', '--s': K?.soft || '#f3f2fa' }}>
            <div className="lc-day-top">
              <span className="lc-day-num">{selDate.getDate()}</span>
              <span>
                <b>{selDate.toLocaleDateString('en-GB', { weekday: 'long' })}</b>
                <small>{selDate.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}{sel === todayStr ? ' · Today' : ''}</small>
              </span>
            </div>
            <span className="lc-status">
              {K ? <><K.icon size={13} />{selEvents.find(e => e.type === selType)?.text}</>
                : selWeekend ? <><Coffee size={13} />Weekend — enjoy!</>
                : selFuture ? <><Sparkles size={13} />Upcoming work day</>
                : sel === todayStr ? <><Clock3 size={13} />{selRec?.checkIn ? 'At work' : 'Not checked in yet'}</>
                : <><CalendarDays size={13} />No attendance data</>}
            </span>

            {selRec?.checkIn && (
              <div className="lc-times">
                <div><LogIn size={14} /><small>Check-in</small><b>{formatInstantTime(selRec.checkIn, timeFormat)}</b></div>
                <div><LogOut size={14} /><small>Check-out</small><b>{selRec.checkOut ? formatInstantTime(selRec.checkOut, timeFormat) : '—'}</b></div>
                <div><Timer size={14} /><small>Worked</small><b>{hm(Number(selRec.workingHours || selRec.totalHours)) || '—'}</b></div>
              </div>
            )}
            {selRec?.checkIn && Number(selRec.workingHours || selRec.totalHours) > 0 && (
              <div className="lc-dayprog"><i style={{ width: `${Math.min(100, (Number(selRec.workingHours || selRec.totalHours) / 9) * 100)}%` }} /><span>of a 9h day</span></div>
            )}

            {selEvents.filter(e => e.type !== selType || e.sub).length > 0 && (
              <ul className="lc-evs">
                {selEvents.map((e, i) => { const k = KIND[e.type]; return (
                  <li key={i} style={{ '--c': k.color, '--s': k.soft }}><i /><span><b>{e.text}</b>{e.sub && <small>{e.sub}</small>}</span></li>
                ); })}
              </ul>
            )}

            <div className="lc-actions">
              {selType === 'absent' && !selFuture && <button className="is-primary" onClick={() => setModal({ kind: 'regularize', date: sel })}>Fix attendance</button>}
              {!selWeekend && selType !== 'holiday' && selType !== 'leave' && <button className={selType === 'absent' ? '' : 'is-primary'} onClick={() => setModal({ kind: 'leave', date: sel })}>Apply leave</button>}
            </div>
          </div>

          <div className="lc-month">
            <div className="lc-ring" style={{ '--p': pct }}>
              <svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="34" className="bg" /><circle key={`${year}-${month}`} cx="40" cy="40" r="34" className="fg" style={{ strokeDashoffset: 213.6 - (213.6 * pct) / 100 }} /></svg>
              <span><b><CountUp value={pct} />%</b><small>attendance</small></span>
            </div>
            <div className="lc-month-txt">
              <b>{date.toLocaleString('en-US', { month: 'long' })} so far</b>
              <p><CountUp value={worked} /> of {due || 0} working days present</p>
              <p><CountUp value={Math.round(totalHours)} />h logged · {tally.leave || 0} leave · {tally.holiday || 0} holidays</p>
            </div>
          </div>

          {data.holidays.length > 0 && (
            <div className="lc-hols">
              <p className="lc-side-h">Coming up</p>
              {data.holidays.map((h, i) => {
                const d = new Date(String(h.date).slice(0, 10) + 'T00:00:00');
                const inDays = Math.round((d - new Date(todayStr + 'T00:00:00')) / 864e5);
                return (
                  <button key={i} style={{ '--i': i }} onClick={() => { setDir(0); setDate(new Date(d.getFullYear(), d.getMonth(), 1)); setSel(ymd(d)); }}>
                    <span className="lc-hol-d"><small>{d.toLocaleDateString('en-GB', { month: 'short' })}</small><b>{d.getDate()}</b></span>
                    <span className="min-w-0 flex-1"><b>{h.name}</b><small>{d.toLocaleDateString('en-GB', { weekday: 'long' })}</small></span>
                    <em>{inDays === 0 ? 'Today' : inDays === 1 ? 'Tomorrow' : `in ${inDays}d`}</em>
                  </button>
                );
              })}
            </div>
          )}
        </aside>
      </div>

      {modal?.kind === 'regularize' && (
        <RegularizeModal date={modal.date} onClose={() => setModal(null)} onDone={() => { setModal(null); setReload(r => r + 1); }} />
      )}
      {modal?.kind === 'leave' && (
        <ApplyLeaveModal date={modal.date} onClose={() => setModal(null)} onDone={() => { setModal(null); setReload(r => r + 1); }} />
      )}
    </div>
  );
}
