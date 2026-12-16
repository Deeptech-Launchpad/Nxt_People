import React, { useState, useEffect, useCallback } from 'react';
import { Clock, MapPin, CheckCircle, LogIn, LogOut, Navigation, AlertTriangle, Wifi, WifiOff, Building2, Home, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAttendance } from '../../context/AttendanceContext';
import api from '../../utils/api';
import { reverseGeocode } from '../../utils/reverseGeocode';
import { useFormat } from '../../utils/datetime';

function useGeolocation() {
  const [position, setPosition] = useState(null);
  const [gpsError, setGpsError] = useState(null);
  const [gpsLoading, setGpsLoading] = useState(false);

  const getPosition = useCallback(() => {
    if (!navigator.geolocation) { setGpsError('Geolocation not supported by your browser'); return; }
    setGpsLoading(true); setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setPosition({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) }); setGpsLoading(false); },
      (err) => { setGpsError(err.message || 'Location unavailable'); setGpsLoading(false); },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  }, []);

  useEffect(() => { getPosition(); }, [getPosition]);
  return { position, gpsError, gpsLoading, refresh: getPosition };
}

const STATUS_COLORS = { present: 'text-emerald-600 bg-emerald-50 border-emerald-100', late: 'text-amber-600 bg-amber-50 border-amber-100', 'half-day': 'text-blue-600 bg-blue-50 border-blue-100', absent: 'text-red-600 bg-red-50 border-red-100' };

export default function CheckInOut() {
  const { user } = useAuth();
  const fmt = useFormat();
  // Read + mutate attendance through the shared context so other pages
  // (Home dashboard, top-bar avatar, calendar) refresh in lockstep when
  // we check in/out from this page. Was previously calling the API
  // directly and only updating local state, which left Dashboard's
  // useAttendance() hook stale.
  const { record, loading, actionLoading, isCheckedIn, isCheckedOut, checkIn, checkOut, elapsed, forgotCheckout } = useAttendance();
  const [time, setTime] = useState(new Date());
  const [gpsWarning, setGpsWarning] = useState(null);
  const { position, gpsError, gpsLoading, refresh: refreshGps } = useGeolocation();

  /* Work Mode, as the SERVER recorded it.
   *
   * This used to reverse-geocode the browser's position to a place name and
   * string-match it against a configured keyword. The keyword was never set,
   * so it read "Not configured" for everybody — and even configured, a label
   * derived in the browser could disagree with the mode stored on the row.
   * The record is the answer; this states it. */
  const workMode = record?.workMode || null;
  const workModeDetail = record?.workLocationName
    || (record?.locationDistance != null ? `${record.locationDistance} m from the nearest office` : null);

  /* The place name is still resolved for the location line, which is a human
   * courtesy and not a decision about anybody's day. */
  const [place, setPlace] = useState(undefined);
  useEffect(() => {
    if (!position) return;
    setPlace(undefined);
    let cancelled = false;
    reverseGeocode(position.latitude, position.longitude).then(name => { if (!cancelled) setPlace(name ?? null); });
    return () => { cancelled = true; };
  }, [position]);

  useEffect(() => { const t = setInterval(() => setTime(new Date()), 1000); return () => clearInterval(t); }, []);

  /* The day's rules, as configured — the employee's own shift (start, end,
   * grace) and the organisation's attendance policy (late mark, full and
   * half day thresholds). Nothing on this page is a fixed number. */
  const [rules, setRules] = useState(null);
  useEffect(() => {
    Promise.all([
      api.get('/shifts').catch(() => null),
      api.get('/attendance-config/policy').catch(() => null),
    ]).then(([sh, pol]) => {
      const list = sh?.data?.data || [];
      const mine = list.find(x => String(x.id || x._id) === String(user?.shift?.id)) || list.find(x => x.isDefault) || null;
      const toM = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };
      const p = pol?.data?.data || {};
      setRules({
        name: mine?.name || user?.shift?.name || null,
        start: toM(mine?.startTime || user?.shift?.start_time),
        end: toM(mine?.endTime || user?.shift?.end_time),
        grace: Number(mine?.graceMinutes ?? 0),
        lateAfter: p.lateAfterMinutes != null ? Number(p.lateAfterMinutes) : null,
        fullDay: p.presentAtLeastHours != null ? Number(p.presentAtLeastHours) : null,
        halfDay: p.halfDayAtLeastHours != null ? Number(p.halfDayAtLeastHours) : null,
      });
    });
  }, [user?.shift?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleCheckIn = async () => {
    setGpsWarning(null);
    try {
      await checkIn();
      // checkIn() in the context already toasts success. Nothing else to do —
      // the context will broadcast the updated record to every consumer.
    } catch (err) {
      // The context handles its own error toast; we just stay quiet here.
      if (err.response?.data?.gpsWarning) setGpsWarning(err.response.data.gpsWarning);
    }
  };

  const handleCheckOut = async () => {
    try {
      await checkOut();
    } catch (_) { /* context toasts the error */ }
  };
  const workingHours = record?.workingHours ? `${Math.floor(record.workingHours)}h ${Math.round((record.workingHours % 1) * 60)}m` : null;

  const timeStr = time.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: fmt.timeFormat !== '24', timeZone: 'Asia/Kolkata' });
  const dateStr = time.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Kolkata' });

  /* ── Clock geometry: the ring is the employee's own shift ── */
  const ist = new Date(time.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const mins = ist.getHours() * 60 + ist.getMinutes() + ist.getSeconds() / 60;
  const DAY_START = rules?.start ?? 9 * 60;
  const DAY_END = rules?.end != null ? (rules.end > DAY_START ? rules.end : rules.end + 1440) : 18 * 60;
  const hm = (m) => { const d = new Date(2000, 0, 1, Math.floor((m % 1440) / 60), m % 60); return fmt.time(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`); };
  const hrs = (h) => (h % 1 ? `${Math.floor(h)}h ${Math.round((h % 1) * 60)}m` : `${h} hours`);
  const dayPct = Math.max(0, Math.min(1, (mins - DAY_START) / (DAY_END - DAY_START)));
  const secAngle = (ist.getSeconds() / 60) * 360;
  const R = 108, C = 2 * Math.PI * R;
  const [hhmm, ampm] = timeStr.split(' ');
  const [hh, mm, ss] = hhmm.split(':');
  const firstIn = record?.sessions?.[0]?.checkIn || record?.checkIn;
  const state = isCheckedOut ? 'done' : isCheckedIn ? 'in' : 'out';
  const workedLabel = `${Math.floor(elapsed / 3600)}h ${String(Math.floor((elapsed % 3600) / 60)).padStart(2, '0')}m`;
  const greet = ist.getHours() < 12 ? 'Good morning' : ist.getHours() < 17 ? 'Good afternoon' : 'Good evening';
  const modeLabel = workMode === 'office' ? 'Office' : workMode === 'wfh' ? 'Work from home' : workMode === 'unknown' ? 'Not recorded' : !record?.checkIn ? 'Set when you check in' : 'Not classified';


  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">{greet}, {user?.firstName || 'there'}</h1>
          <p className="text-[13px] text-[#8a8a98] mt-0.5">{dateStr}</p>
        </div>
      </div>

      {/* Alerts */}
      {workMode === 'unknown' && (
        <div className="bg-white border border-[#ececf2] text-[#4a4a5a] rounded-2xl px-4 py-3 flex items-start gap-3 text-[13px]">
          <MapPin size={16} className="flex-shrink-0 mt-0.5 text-[#9a9aa8]" />
          <span>
            {!record?.hasCoords
              ? 'Your check-in was recorded, but your location was not shared — so it could not be marked as office or work from home. Allow location for this site and check in from your phone next time.'
              : record?.locationAccuracy
                ? `Your check-in was recorded, but your device could only place you to within ${record.locationAccuracy} m, which is too vague to tell office from home. A phone with GPS gives a much tighter fix than a desktop.`
                : 'Your check-in was recorded, but it could not be placed as office or work from home.'}
          </span>
        </div>
      )}
      {gpsError && (
        <div className="bg-[#fdf4e3] border border-[#f3dfb4] text-[#7a5208] rounded-2xl px-4 py-3 flex items-center gap-3 text-[13px]">
          <WifiOff size={16} className="flex-shrink-0" />
          <span className="flex-1">Location unavailable: {gpsError}. Check-in still works, but work mode can't be detected.</span>
          <button onClick={refreshGps} className="flex items-center gap-1 font-semibold flex-shrink-0"><RefreshCw size={13} /> Retry</button>
        </div>
      )}
      {gpsWarning && (
        <div className="bg-[#fdecec] border border-[#f6c6c6] text-[#a32f2f] rounded-2xl px-4 py-3 flex items-center gap-3 text-[13px]">
          <AlertTriangle size={16} className="flex-shrink-0" /><span>{gpsWarning}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] gap-5 items-stretch">
        {/* ── The clock ── */}
        <section className="att-today !p-8 flex flex-col items-center text-center">
          <span className={`ci-state ci-state-${state}`}>
            <i />{state === 'in' ? 'You are checked in' : state === 'done' ? 'Day complete' : 'Not checked in yet'}
          </span>

          <div className="relative w-[260px] h-[260px] mt-6">
            {state === 'in' && <><span className="ci-halo" /><span className="ci-halo ci-halo-2" /></>}
            <svg viewBox="0 0 260 260" className="absolute inset-0 w-full h-full -rotate-90">
              <circle cx="130" cy="130" r={R} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="10" />
              {/* hour ticks */}
              {Array.from({ length: 60 }).map((_, i) => (
                <line key={i} x1="130" y1={i % 5 === 0 ? 8 : 12} x2="130" y2="16" stroke={`rgba(255,255,255,${i % 5 === 0 ? .35 : .12})`} strokeWidth={i % 5 === 0 ? 2 : 1}
                  transform={`rotate(${i * 6} 130 130)`} />
              ))}
              <circle cx="130" cy="130" r={R} fill="none" stroke="url(#ciGrad)" strokeWidth="10" strokeLinecap="round"
                strokeDasharray={C} strokeDashoffset={C * (1 - dayPct)} style={{ transition: 'stroke-dashoffset 1s linear' }} />
              <defs>
                <linearGradient id="ciGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#7fd49b" /><stop offset="100%" stopColor="#33c2ea" />
                </linearGradient>
              </defs>
            </svg>
            {/* seconds orbit */}
            <div className="absolute inset-0" style={{ transform: `rotate(${secAngle}deg)`, transition: ist.getSeconds() === 0 ? 'none' : 'transform .35s cubic-bezier(.4,2.2,.6,1)' }}>
              <span className="absolute left-1/2 top-[2px] -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-white shadow-[0_0_12px_rgba(255,255,255,.9)]" />
            </div>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <p className="text-[54px] font-semibold leading-none tabular-nums tracking-tight">
                {hh}<span className="ci-colon">:</span>{mm}
              </p>
              <p className="text-[14px] text-white/60 mt-2 tabular-nums">
                <span key={ss} className="nx-tick inline-block">{ss}</span>s <span className="uppercase ml-1">{ampm}</span>
              </p>
              <p className="text-[11.5px] text-white/45 mt-3">{Math.round(dayPct * 100)}% of your shift</p>
            </div>
          </div>

          <span className="mt-5 inline-flex items-center gap-2 text-[12.5px] font-medium px-3 py-1.5 rounded-full bg-white/10">
            {workMode === 'office' ? <Building2 size={13} /> : workMode === 'wfh' ? <Home size={13} /> : <MapPin size={13} />}
            {modeLabel}{workModeDetail && workMode && workMode !== 'unknown' ? <span className="text-white/55">· {workModeDetail}</span> : null}
          </span>

          {/* The one action */}
          <div className="w-full max-w-[320px] mt-6">
            {loading ? (
              <div className="h-14 flex items-center justify-center"><div className="w-6 h-6 border-[3px] border-white/30 border-t-white rounded-full animate-spin" /></div>
            ) : !record?.checkIn ? (
              <button onClick={handleCheckIn} disabled={actionLoading} className="ci-btn ci-btn-in">
                {actionLoading ? <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : <><LogIn size={20} /> Check in</>}
              </button>
            ) : isCheckedIn ? (
              <button onClick={handleCheckOut} disabled={actionLoading} className="ci-btn ci-btn-out">
                {actionLoading ? <span className="w-5 h-5 border-2 border-[#17113d]/30 border-t-[#17113d] rounded-full animate-spin" /> : <><LogOut size={20} /> Check out</>}
              </button>
            ) : (
              <div className="h-14 rounded-2xl bg-white/10 flex items-center justify-center gap-2 text-[15px] font-semibold"><CheckCircle size={18} className="text-[#7fd49b]" /> Day complete · {workingHours}</div>
            )}
            {isCheckedIn && !forgotCheckout && <p className="text-[12.5px] text-white/60 mt-3">In since {fmt.instant(firstIn)} · <span className="text-white font-semibold tabular-nums">{workedLabel}</span> worked</p>}
            {isCheckedIn && forgotCheckout && <p className="text-[12.5px] text-[#f2c26b] mt-3">Still open from {fmt.instant(firstIn)} — looks like a missed check-out. Check out now, or raise a regularization.</p>}
          </div>
        </section>

        {/* ── Today ── */}
        <div className="flex flex-col gap-5">
          <section className="att-kpi !p-6">
            <div className="flex items-center justify-between">
              <p className="text-[15px] font-semibold text-[#17113d]">Today</p>
              {record?.status && <span className={`text-[11.5px] font-semibold px-2.5 py-1 rounded-full capitalize ${record.status === 'present' ? 'bg-[#e8f5ec] text-[#2f8f4e]' : record.status === 'late' ? 'bg-[#fdf4e3] text-[#a06a0a]' : record.status === 'absent' ? 'bg-[#fdecec] text-[#c43b3b]' : 'bg-[#ecebf6] text-[#2a2260]'}`}>{record.status}</span>}
            </div>
            <div className="grid grid-cols-3 gap-2.5 mt-4">
              {[
                [LogIn, 'Check in', fmt.instant(firstIn) || '—', '#2f8f4e', '#e8f5ec'],
                [LogOut, 'Check out', fmt.instant(record?.checkOut) || '—', '#2a2260', '#ecebf6'],
                [Clock, 'Worked', workingHours || (isCheckedIn ? workedLabel : '—'), '#a06a0a', '#fdf4e3'],
              ].map(([I, l, v, fg, bg]) => (
                <div key={l} className="rounded-xl bg-[#f8f8fb] p-3.5">
                  <span className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: bg, color: fg }}><I size={14} /></span>
                  <p className="text-[11.5px] text-[#8a8a98] mt-2.5">{l}</p>
                  <p className="text-[15px] font-semibold text-[#17113d] tabular-nums mt-0.5">{v}</p>
                </div>
              ))}
            </div>

            {/* Sessions as a timeline */}
            {record?.sessions?.length > 0 && (
              <div className="mt-5 relative pl-5">
                <span className="absolute left-[5px] top-1.5 bottom-1.5 w-[2px] rounded-full bg-[#ececf2]" />
                {record.sessions.map((s, i) => (
                  <div key={i} className="relative flex items-center gap-3 py-1.5 nx-node" style={{ animationDelay: `${i * 90}ms` }}>
                    <span className={`absolute -left-5 w-3 h-3 rounded-full border-2 border-white ${s.checkOut ? 'bg-[#2a2260]' : 'bg-[#2f8f4e] nx-pulse'}`} style={{ '--nx-ring': 'rgba(47,143,78,.5)' }} />
                    <span className="text-[12.5px] font-semibold text-[#17113d] w-20">Session {i + 1}</span>
                    <span className="text-[12.5px] text-[#4a4a5a] flex-1">{fmt.instant(s.checkIn)} → {s.checkOut ? fmt.instant(s.checkOut) : <span className="text-[#2f8f4e] font-semibold">now</span>}</span>
                    {parseFloat(s.sessionHours) > 0 && <span className="text-[11.5px] text-[#9a9aa8] tabular-nums">{Math.floor(s.sessionHours)}h {Math.round((s.sessionHours % 1) * 60)}m</span>}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Policy, as a picture of the day */}
          <section className="att-kpi !p-6 flex-1">
            <p className="text-[15px] font-semibold text-[#17113d]">How your day is counted</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-0.5">
              {rules ? <>Your {rules.name || 'shift'} starts at {hm(DAY_START)}{rules.grace ? `, with ${rules.grace} minutes' grace` : ''}.
                {rules.lateAfter != null && <> After {hm(rules.lateAfter)} you're marked late.</>}
                {rules.halfDay != null && <> Under {hrs(rules.halfDay)} counts as a half day.</>}</> : 'Loading your shift…'}
            </p>
            {(() => {
              const PH = [
                { at: DAY_START, n: 'Shift starts', c: '#2f8f4e', bg: '#e8f5ec' },
                rules?.grace ? { at: DAY_START + rules.grace, n: 'Grace ends', c: '#a06a0a', bg: '#fdf4e3' } : null,
                rules?.lateAfter != null && rules.lateAfter > DAY_START ? { at: rules.lateAfter, n: 'Late mark', c: '#c43b3b', bg: '#fdecec' } : null,
                { at: DAY_END, n: 'Shift ends', c: '#2a2260', bg: '#ecebf6' },
              ].filter(Boolean)
                .filter((p, i, a) => a.findIndex(q => q.at === p.at) === i)
                .sort((a, b) => a.at - b.at)
                .map(p => ({ ...p, t: hm(p.at) }));
              const n = PH.length, seg = 100 / n;
              const cur = PH.reduce((k, p, i) => (mins >= p.at ? i : k), -1);
              return (
                <div className="relative mt-5 grid gap-2" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
                  <span className="absolute top-[19px] h-[2px] bg-[#ececf2]" style={{ left: `${seg / 2}%`, right: `${seg / 2}%` }} />
                  <span className="absolute top-[19px] h-[2px] bg-gradient-to-r from-[#2f8f4e] via-[#e3a21a] to-[#2a2260] transition-[width] duration-1000"
                    style={{ left: `${seg / 2}%`, width: `${Math.max(0, Math.min(n - 1, cur + (cur < n - 1 && cur >= 0 ? (mins - PH[cur].at) / (PH[cur + 1].at - PH[cur].at) : 0))) * seg}%` }} />
                  {PH.map((p, i) => {
                    const reached = i <= cur;
                    const now = i === cur;
                    return (
                      <div key={p.t} className="relative flex flex-col items-center text-center">
                        <span className={`relative z-10 w-10 h-10 rounded-full flex items-center justify-center text-[11px] font-bold ring-4 ring-white transition-all ${now ? 'scale-110 nx-pulse' : ''}`}
                          style={{ background: reached ? p.c : '#f1f1f5', color: reached ? '#fff' : '#9a9aa8', '--nx-ring': `${p.c}66` }}>
                          {i + 1}
                        </span>
                        <span className="text-[12.5px] font-semibold text-[#17113d] mt-2">{p.t}</span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full mt-1 font-medium" style={{ background: p.bg, color: p.c }}>{p.n}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
            <div className="h-5" />
            <div className="grid grid-cols-2 gap-2 text-[12px]">
              <div className="rounded-xl bg-[#f8f8fb] px-3 py-2"><span className="text-[#8a8a98]">{rules?.name || 'Your shift'}</span><p className="font-semibold text-[#17113d]">{hm(DAY_START)} – {hm(DAY_END)}</p></div>
              <div className="rounded-xl bg-[#f8f8fb] px-3 py-2"><span className="text-[#8a8a98]">Full day needs</span><p className="font-semibold text-[#17113d]">{rules?.fullDay != null ? `${hrs(rules.fullDay)} worked` : '—'}</p></div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
