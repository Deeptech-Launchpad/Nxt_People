import React, { useEffect, useRef, useState } from 'react';
import { Home, CalendarDays, Clock, Gift, ShieldCheck, Search, Check, RefreshCw, BookOpen, X, Sun, Star, ClipboardList, KeyRound, HeartPulse, Briefcase, ArrowRight } from 'lucide-react';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useFormat } from '../utils/datetime';
import './policies/policies.css';

/* Company policies — a small handbook written from the live configuration.
 * Every line is derived from what the organisation has actually set (shift,
 * attendance thresholds, leave types, comp-off validity, check-in rules), so
 * when HR changes a setting the policy here changes with it. */

const hoursText = (h) => {
  const n = Number(h);
  if (!Number.isFinite(n)) return null;
  return n % 1 ? `${Math.floor(n)}h ${Math.round((n % 1) * 60)}m` : `${n} hour${n === 1 ? '' : 's'}`;
};
const minsToHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMin = (hhmm) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || '')); return m ? (+m[1]) * 60 + (+m[2]) : null; };
const LT_ICON = { casual: Sun, comp_off: Star, unpaid: ClipboardList, permission: KeyRound, sick: HeartPulse, earned: Briefcase };
const LT_TONE = { casual: ['#fdf1e4', '#d97a1a'], comp_off: ['#e6f6f3', '#1f8f7a'], unpaid: ['#f1f1f5', '#6b6b7b'], permission: ['#f1edfc', '#6a48c9'], sick: ['#fdecec', '#d64545'], earned: ['#e8f1fd', '#2563c9'] };

function DayTimeline({ start, end, grace, late, half, full, t }) {
  const s = toMin(start), e = toMin(end);
  if (s == null || e == null || e <= s) return null;
  const span = e - s;
  const pos = (m) => `${Math.max(0, Math.min(100, ((m - s) / span) * 100))}%`;
  const marks = [
    grace ? { at: s + grace, label: `Grace till ${t(minsToHHMM(s + grace))}`, tone: '#2f9e5b' } : null,
    late != null && late !== s + (grace || 0) ? { at: late, label: `Late after ${t(minsToHHMM(late))}`, tone: '#d9822b' } : null,
    half != null ? { at: s + half * 60, label: `Half day · ${hoursText(half)}`, tone: '#7a5fd3' } : null,
    full != null ? { at: s + full * 60, label: `Full day · ${hoursText(full)}`, tone: '#2a2260' } : null,
  ].filter(Boolean);
  return (
    <div className="pl-day">
      <div className="pl-day-ends"><span>{t(start)}<small>Shift starts</small></span><span>{t(end)}<small>Shift ends</small></span></div>
      <div className="pl-day-bar">
        <i className="pl-day-fill" />
        {grace ? <i className="pl-day-grace" style={{ width: pos(s + grace) }} /> : null}
        {marks.map((m, i) => (
          <span key={i} className={`pl-mark ${i % 2 ? 'is-down' : ''} ${(m.at - s) / span < .12 ? 'is-l' : (m.at - s) / span > .88 ? 'is-r' : ''}`} style={{ left: pos(m.at), '--t': m.tone, '--i': i }}>
            <i /><em>{m.label}</em>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function Policies() {
  const { user } = useAuth();
  const fmt = useFormat();
  const [s, setS] = useState(null);
  const [types, setTypes] = useState([]);
  const [shift, setShift] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [active, setActive] = useState('attendance');
  const scroller = useRef(null);

  useEffect(() => {
    Promise.all([
      api.get('/settings').then(r => r.data.data).catch(() => null),
      api.get('/leave-types').then(r => r.data.data || []).catch(() => []),
      api.get('/shifts').then(r => r.data.data || []).catch(() => []),
      api.get('/attendance-config/policy').then(r => r.data.data).catch(() => null),
    ]).then(([settings, lt, shifts, policy]) => {
      setS(settings);
      setTypes(lt.filter(x => x.is_active !== false));
      setShift(shifts.find(x => String(x.id || x._id) === String(user?.shift?.id)) || shifts.find(x => x.isDefault) || null);
      setCfg(policy);
    }).finally(() => setLoading(false));
  }, [user?.shift?.id]);

  const t = (hhmm) => (hhmm ? fmt.time(hhmm) : '—');
  const start = shift?.startTime || s?.workStartTime;
  const end = shift?.endTime || s?.workEndTime;
  const daysArr = shift?.workingDays || s?.workingDays || [];
  const days = daysArr.join(', ');
  const lateAfter = cfg?.lateAfterMinutes ?? s?.lateAfterMinutes;
  const fullDay = cfg?.presentAtLeastHours ?? s?.fullDayHours;
  const halfDay = cfg?.halfDayAtLeastHours ?? s?.halfDayHours;
  const compOffMonths = s?.compOffExpiryMonths;

  const leaveLine = (lt) => {
    const max = Number(lt.max_days_per_year);
    const unit = lt.unit === 'hours' ? 'hours' : 'days';
    if (lt.pay_type === 'comp_off') return `Earned by working a weekend or holiday${compOffMonths ? `, valid for ${compOffMonths} month${compOffMonths === 1 ? '' : 's'}` : ''}.`;
    if (lt.pay_type === 'unpaid') return 'Taken when the paid balance is used up — those days are not paid.';
    const acc = Number(lt.accrual_amount);
    const accrual = lt.accrual_mode === 'monthly' && acc > 0 ? `${acc} ${unit} added every month` : null;
    const cap = max > 0 && max < 900 ? `up to ${max % 1 ? max : Math.round(max)} ${unit} a year` : null;
    return `${[accrual, cap].filter(Boolean).join(', ') || 'As configured by HR'}${lt.carry_forward ? '; unused balance carries forward' : '; unused balance does not carry forward'}.`;
  };

  const POLICIES = [
    { id: 'attendance', title: 'Attendance', icon: Clock, tint: ['#ecebf6', '#2a2260'], tag: 'Workplace',
      desc: `${shift?.name || 'Working hours'}${start && end ? ` · ${t(start)} – ${t(end)}` : ''}`,
      facts: [
        start && end && ['Shift', `${t(start)} – ${t(end)}`],
        daysArr.length && ['Working days', `${daysArr.length} a week`],
        shift?.graceMinutes && ['Grace', `${shift.graceMinutes} min`],
        fullDay != null && ['Full day', hoursText(fullDay)],
        halfDay != null && ['Half day', hoursText(halfDay)],
      ].filter(Boolean),
      points: [
        start && end && `Your shift runs ${t(start)} – ${t(end)}${days ? ` on ${days}` : ''}.`,
        shift?.graceMinutes ? `You have ${shift.graceMinutes} minutes' grace after the shift starts.` : null,
        lateAfter != null && `Checking in after ${t(minsToHHMM(Number(lateAfter)))} is marked late.`,
        fullDay != null && `${hoursText(fullDay)} worked counts as a full day${halfDay != null ? `; at least ${hoursText(halfDay)} counts as a half day` : ''}.`,
        'Missed or wrong punches can be corrected with a regularization request.',
      ].filter(Boolean) },
    { id: 'leave', title: 'Leave', icon: CalendarDays, tint: ['#e8f5ec', '#2f8f4e'], tag: 'Time off',
      desc: `${types.length} leave type${types.length === 1 ? '' : 's'} available to you`,
      facts: [['Leave types', String(types.length)], ['Apply from', 'Leave → Requests']],
      points: ['Apply from Leave → Leave Requests; your manager is notified straight away.', ...types.map(lt => `${lt.name}: ${leaveLine(lt)}`)] },
    compOffMonths != null && { id: 'compoff', title: 'Compensatory off', icon: Gift, tint: ['#fdeeee', '#b84a4a'], tag: 'Time off',
      desc: `Earned for working a day off · valid ${compOffMonths} month${compOffMonths === 1 ? '' : 's'}`,
      facts: [['Earned by', 'Working a day off'], ['Valid for', `${compOffMonths} month${compOffMonths === 1 ? '' : 's'}`], ['Claim at', 'Leave → Comp-Off']],
      points: [
        'Worked a weekend or a holiday? Claim it under Leave → Comp-Off.',
        'Your attendance for that day is checked automatically before it is approved.',
        `Once approved, use it within ${compOffMonths} month${compOffMonths === 1 ? '' : 's'} — after that it expires.`,
      ] },
    s && { id: 'remote', title: 'Work from home & location', icon: Home, tint: ['#e6f6fc', '#1b7fa6'], tag: 'Workplace',
      desc: s.allowRemoteCheckIn ? 'Remote check-in is allowed' : 'Check-in only from the office',
      facts: [['Remote check-in', s.allowRemoteCheckIn ? 'Allowed' : 'Not allowed'], ['Location', s.requireGps ? 'Required' : 'Optional'], s.gpsRadiusMeters && ['Office radius', `${s.gpsRadiusMeters} m`]].filter(Boolean),
      points: [
        s.allowRemoteCheckIn ? 'You can check in from outside the office; the day is marked as work from home.' : 'Check-in is only accepted from the office.',
        s.requireGps ? 'Location must be shared when you check in.' : 'Sharing your location at check-in is recommended but not required.',
        s.gpsRadiusMeters ? `Within ${s.gpsRadiusMeters} m of the office counts as being in the office.` : null,
        'Plan a WFH day ahead under Leave → WFH Requests.',
      ].filter(Boolean) },
    s && { id: 'security', title: 'Account security', icon: ShieldCheck, tint: ['#f4eefb', '#6b4ba8'], tag: 'Security',
      desc: (s.mfaRequiredRoles || []).length ? 'Two-step sign-in is required for some roles' : 'Two-step sign-in is optional',
      facts: [['Two-step sign-in', (s.mfaRequiredRoles || []).length ? 'Required for some' : 'Optional'], ['Your data', 'Only you & HR']],
      points: [
        (s.mfaRequiredRoles || []).length ? `Two-step sign-in is required for: ${s.mfaRequiredRoles.join(', ')}.` : 'You can turn on two-step sign-in from your profile for extra safety.',
        'Identity and bank details are visible only to you and HR.',
        'Signed in somewhere you shouldn\'t be? Use "Sign out on all devices" from your profile menu.',
      ] },
  ].filter(Boolean);

  const ql = q.trim().toLowerCase();
  const list = POLICIES.filter(p => !ql || `${p.title} ${p.desc} ${p.points.join(' ')} ${p.facts.flat().join(' ')}`.toLowerCase().includes(ql));
  const mark = (txt) => {
    if (!ql) return txt;
    const i = txt.toLowerCase().indexOf(ql);
    return i < 0 ? txt : <>{txt.slice(0, i)}<mark>{txt.slice(i, i + ql.length)}</mark>{txt.slice(i + ql.length)}</>;
  };

  const QUICK = [
    ['What time should I check in?', 'attendance'],
    ['When am I marked late?', 'attendance'],
    ['How many leaves do I get?', 'leave'],
    s?.allowRemoteCheckIn != null && ['Can I work from home?', 'remote'],
    compOffMonths != null && ['Worked on a holiday?', 'compoff'],
  ].filter(Boolean);
  const go = (id) => { setQ(''); setTimeout(() => document.getElementById(`pl-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30); setActive(id); };

  // scroll spy
  useEffect(() => {
    if (loading) return undefined;
    const els = list.map(p => document.getElementById(`pl-${p.id}`)).filter(Boolean);
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setActive(vis.target.id.replace('pl-', ''));
    }, { rootMargin: '-20% 0px -60% 0px' });
    els.forEach(el => io.observe(el));
    return () => io.disconnect();
  }, [loading, list.length]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="pl-page" ref={scroller}>
      {/* hero */}
      <section className="pl-hero">
        <div className="pl-hero-l">
          <span className="pl-eyebrow"><BookOpen size={13} /> Company handbook</span>
          <h1>{s?.companyName ? `${s.companyName} policies` : 'Company policies'}</h1>
          <p>Everything you need to know about working here — straight from live settings. <span className="pl-live"><i /><RefreshCw size={11} /> Always up to date</span></p>
          <label className="pl-search">
            <Search size={16} />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search the handbook… e.g. late, leave, work from home" />
            {q && <button onClick={() => setQ('')} aria-label="Clear"><X size={13} /></button>}
          </label>
          <div className="pl-quick">
            {QUICK.map(([l, id], i) => <button key={l} onClick={() => go(id)} style={{ '--i': i }}>{l} <ArrowRight size={12} /></button>)}
          </div>
        </div>
        <div className="pl-book" aria-hidden>
          <span className="pl-page-a" /><span className="pl-page-b" /><span className="pl-cover"><BookOpen size={38} strokeWidth={1.6} /></span>
          <i className="pl-spark s1" /><i className="pl-spark s2" /><i className="pl-spark s3" />
        </div>
      </section>

      {loading ? (
        <div className="pl-skel">{[0, 1, 2].map(i => <span key={i} />)}</div>
      ) : (
        <div className="pl-body">
          <nav className="pl-nav">
            <p className="pl-nav-h">In this handbook</p>
            {POLICIES.map((p, i) => {
              const hit = list.includes(p);
              return (
                <button key={p.id} onClick={() => go(p.id)} disabled={!hit} style={{ '--bg': p.tint[0], '--fg': p.tint[1], '--i': i }}
                  className={`${active === p.id ? 'is-on' : ''} ${hit ? '' : 'is-off'}`}>
                  <span><p.icon size={15} /></span><b>{p.title}</b><small>{p.tag}</small>
                </button>
              );
            })}
          </nav>

          <div className="pl-main">
            {list.length === 0 && <div className="pl-none"><Search size={22} /><b>No policy mentions “{q}”</b><p>Try another word, like “leave” or “late”.</p></div>}
            {list.map((p, k) => {
              const [bg, fg] = p.tint;
              return (
                <article key={p.id} id={`pl-${p.id}`} className="pl-card" style={{ '--bg': bg, '--fg': fg, '--i': k }}>
                  <header className="pl-card-h">
                    <span className="pl-ico"><p.icon size={22} /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap"><h2>{mark(p.title)}</h2><span className="pl-tag">{p.tag}</span></div>
                      <p>{mark(p.desc)}</p>
                    </div>
                    <span className="pl-num">{String(k + 1).padStart(2, '0')}</span>
                  </header>

                  {p.facts.length > 0 && (
                    <div className="pl-facts">
                      {p.facts.map(([l, v], i) => <span key={l} style={{ '--j': i }}><small>{l}</small><b>{v}</b></span>)}
                    </div>
                  )}

                  {p.id === 'attendance' && <DayTimeline start={start} end={end} grace={shift?.graceMinutes} late={lateAfter != null ? Number(lateAfter) : null} half={halfDay != null ? Number(halfDay) : null} full={fullDay != null ? Number(fullDay) : null} t={t} />}

                  {p.id === 'leave' && types.length > 0 && (
                    <div className="pl-types">
                      {types.map((lt, i) => {
                        const code = LT_ICON[lt.code] ? lt.code : lt.pay_type;
                        const I = LT_ICON[code] || CalendarDays;
                        const [tb, tf] = LT_TONE[code] || ['#ecebf6', '#2a2260'];
                        return (
                          <div key={lt.id || lt.name} className="pl-type" style={{ '--tb': tb, '--tf': tf, '--j': i }}>
                            <span><I size={16} /></span>
                            <b>{mark(lt.name)}</b>
                            <p>{mark(leaveLine(lt))}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <ul className="pl-points">
                    {p.points.filter(pt => p.id !== 'leave' || !types.some(lt => pt.startsWith(`${lt.name}:`))).map((pt, i) => (
                      <li key={i} style={{ '--j': i }}><span><Check size={11} strokeWidth={3} /></span>{mark(pt)}</li>
                    ))}
                  </ul>
                </article>
              );
            })}
            <p className="pl-foot"><RefreshCw size={12} /> These rules come from the HR settings. Questions? Ask HR from the <b>Help</b> menu.</p>
          </div>
        </div>
      )}
    </div>
  );
}
