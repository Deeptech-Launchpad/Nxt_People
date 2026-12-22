import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { X, Sun, Flame, LogIn, LogOut, Clock3, CheckCircle2, ArrowRight, Trophy, CalendarCheck, PartyPopper, Heart, Sparkles } from 'lucide-react';
import api from '../utils/api';
import { quoteForToday } from './home/dailyQuote';
import './celebrate/celebrate.css';

/* "Your day" — shown the moment you check out, instead of a one-line toast.
 *
 * Told positively, always: a headline that matches how the day went, a short
 * list of today's wins, the hours counting up inside the ring, the week so far
 * as a little bar chart, and tomorrow's thought as a send-off. Nothing here
 * scolds — lateness is recorded on the attendance page, not repeated here.
 * Data comes from /attendance/my (this month and last, so a streak or a week
 * that crosses the month boundary still adds up). Days the calendar marks as a
 * weekend or holiday are skipped by the streak rather than breaking it. */

/* counts a number up from 0 (ease-out); honours prefers-reduced-motion */
function useCountUp(target, ms = 1300) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setV(target); return undefined; }
    const start = performance.now();
    let raf;
    const tick = (t) => {
      const k = Math.min(1, (t - start) / ms);
      setV(target * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

const ymd = (d) => d.toLocaleDateString('en-CA');
const dayKey = (v) => { const s = String(v || ''); return s.includes('T') ? ymd(new Date(s)) : s.slice(0, 10); };
const hm = (h) => { const m = Math.round((Number(h) || 0) * 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
const time = (v) => (v ? new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '—');
const toMin = (t) => { if (!t) return null; const [h, m] = String(t).split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };

export default function DaySummaryCard({ record, user, onClose }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const [cal, setCal] = useState({});

  useEffect(() => {
    const now = new Date();
    const months = [new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() - 1, 1)];
    Promise.all(months.map(d => api.get(`/attendance/my?month=${d.getMonth()}&year=${d.getFullYear()}`)
      .then(r => ({ rows: r.data.data || [], calendar: r.data.calendar || [] })).catch(() => ({ rows: [], calendar: [] }))))
      .then(parts => {
        setRows(parts.flatMap(p => p.rows));
        const c = {}; parts.forEach(p => p.calendar.forEach(x => { c[dayKey(x.date)] = x; })); setCal(c);
      });
  }, []);
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);

  const shiftStart = toMin(user?.shift?.start_time || '09:30');
  const shiftEnd = toMin(user?.shift?.end_time || '18:00');
  const shiftHours = (((shiftEnd - shiftStart + 1440) % 1440) || 510) / 60;
  const hours = parseFloat(record?.workingHours || 0) || 0;
  const pct = Math.min(1, hours / shiftHours);
  const late = Number(record?.lateMinutes) || 0;
  const onTime = !late && record?.status !== 'late';

  const { streak, week, weekTotal } = useMemo(() => {
    const m = {};
    (rows || []).forEach(r => { m[dayKey(r.date)] = r; });
    const todayK = ymd(new Date());
    m[todayK] = { ...(m[todayK] || {}), ...record, date: todayK };
    // On-time streak: walk back from today, skipping weekends/holidays.
    let s = 0;
    const d = new Date();
    for (let i = 0; i < 90; i++) {
      const k = ymd(d);
      const c = cal[k];
      const off = c && (c.kind === 'weekend' || c.kind === 'holiday');
      const r = m[k];
      if (!off) {
        if (r && r.checkIn && r.status !== 'late' && !(Number(r.lateMinutes) > 0)) s += 1;
        else break;
      }
      d.setDate(d.getDate() - 1);
    }
    // This week, Sunday to Saturday (the app's week).
    const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - start.getDay());
    const w = Array.from({ length: 7 }, (_, i) => {
      const x = new Date(start); x.setDate(start.getDate() + i);
      const k = ymd(x);
      return { k, label: x.toLocaleDateString('en-GB', { weekday: 'short' }).slice(0, 2), h: parseFloat(m[k]?.workingHours || 0) || 0, today: k === todayK, future: k > todayK, off: !!(cal[k] && (cal[k].kind === 'weekend' || cal[k].kind === 'holiday')) };
    });
    return { streak: s, week: w, weekTotal: w.reduce((a, x) => a + x.h, 0) };
  }, [rows, cal, record]);

  const hour = new Date().getHours();
  const evening = hour >= 17 || hour < 5;
  const first = user?.firstName || 'there';
  const isFriday = new Date().getDay() === 5;
  const R = 52, C = 2 * Math.PI * R;
  const maxH = Math.max(shiftHours, ...week.map(x => x.h));
  const shownHours = useCountUp(hours);
  const shownPct = useCountUp(Math.round(pct * 100));

  /* a headline that fits the day — every tier is a positive one */
  const mood = pct >= 1
    ? { emoji: '🏆', title: `You crushed it, ${first}!`, line: 'Full shift done — that’s a win worth celebrating.' }
    : pct >= 0.75
      ? { emoji: '💪', title: `Strong day, ${first}!`, line: 'Great focus today. You made real progress.' }
      : pct >= 0.4
        ? { emoji: '🌱', title: `Good going, ${first}!`, line: 'Every hour counts. Proud of the effort today.' }
        : { emoji: '🌙', title: `Thanks for today, ${first}`, line: 'Short days matter too. Rest up and recharge.' };

  /* today's wins — only things that went well */
  const workedDays = week.filter(x => x.h > 0).length;
  const wins = [];
  if (pct >= 1) wins.push({ Icon: Trophy, tone: 'gold', text: <>Completed your <b>full shift</b></> });
  else if (hours > 0) wins.push({ Icon: Clock3, tone: 'violet', text: <>Put in <b>{hm(hours)}</b> of work today</> });
  if (onTime) wins.push({ Icon: Sun, tone: 'gold', text: <>Started <b>on time</b> — a great start</> });
  if (streak > 1) wins.push({ Icon: Flame, tone: 'orange', text: <><b>{streak}-day</b> on-time streak — keep it going!</> });
  if (weekTotal > 0) wins.push({ Icon: CalendarCheck, tone: 'green', text: <><b>{hm(weekTotal)}</b> this week across <b>{workedDays}</b> {workedDays === 1 ? 'day' : 'days'}</> });
  if (isFriday) wins.push({ Icon: PartyPopper, tone: 'pink', text: <>Week wrapped — enjoy your <b>weekend</b>!</> });
  if (!wins.length) wins.push({ Icon: Heart, tone: 'pink', text: <>Thanks for showing up today</> });

  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  const nextQuote = quoteForToday(tomorrow);

  return createPortal(
    <div className="bd-overlay fixed inset-0 z-[1100] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="bd-modal yd-card w-full max-w-[440px] overflow-hidden" role="dialog" aria-label="Your day">
        <div className="yd-head">
          {/* a quiet confetti burst as the card opens */}
          <span className="yd-confetti" aria-hidden="true">
            {Array.from({ length: 18 }).map((_, i) => (
              <i key={i} style={{ '--x': `${(i * 37) % 100}%`, '--d': `${(i % 6) * 0.08}s`, '--r': `${(i * 47) % 360}deg`, '--c': ['#b2cd3a', '#7c64e6', '#f2c25a', '#33c2ea', '#f08bb0'][i % 5] }} />
            ))}
          </span>
          <button onClick={onClose} aria-label="Close" className="absolute top-3 right-3 z-[2] w-8 h-8 rounded-lg hover:bg-white/60 flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
          <span className="yd-emoji" aria-hidden="true">{mood.emoji}</span>
          <p className="yd-kicker">{isFriday ? 'Your week is done' : 'Your day, wrapped'}</p>
          <p className="yd-title">{mood.title}</p>
          <p className="yd-line">{mood.line}</p>

          <div className="relative w-[136px] h-[136px] mx-auto mt-4">
            <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
              <circle cx="60" cy="60" r={R} fill="none" stroke="#e9e8f3" strokeWidth="10" />
              <circle cx="60" cy="60" r={R} fill="none" stroke="url(#ydGrad)" strokeWidth="10" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - pct)} className="yd-ring" style={{ '--c': C }} />
              <defs><linearGradient id="ydGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#b2cd3a" /><stop offset="1" stopColor="#5b3fd0" /></linearGradient></defs>
            </svg>
            <span className="absolute inset-0 flex flex-col items-center justify-center">
              <b className="text-[24px] font-semibold text-[#17113d] tabular-nums leading-none">{hm(shownHours)}</b>
              <small className="text-[11px] text-[#8a8a98] mt-1 tabular-nums">{Math.round(shownPct)}% of shift</small>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 border-y border-[#efeff4]">
          <div className="yd-fact"><LogIn size={14} className="text-[#2f8f4e]" /><b>{time(record?.checkIn)}</b><small>Checked in</small></div>
          <div className="yd-fact"><LogOut size={14} className="text-[#5a4fcf]" /><b>{time(record?.checkOut)}</b><small>Checked out</small></div>
          {onTime
            ? <div className="yd-fact"><CheckCircle2 size={14} className="text-[#2f8f4e]" /><b className="text-[#2f8f4e]">On time</b><small>Arrival</small></div>
            : <div className="yd-fact"><CalendarCheck size={14} className="text-[#5a4fcf]" /><b>{hm(weekTotal)}</b><small>This week</small></div>}
        </div>

        <div className="p-5">
          <p className="yd-wins-h"><Sparkles size={13} /> Today’s wins</p>
          <ul className="yd-wins">
            {wins.map(({ Icon, tone, text }, i) => (
              <li key={i} className={`yd-win is-${tone}`} style={{ '--i': i }}>
                <span className="yd-win-ico"><Icon size={14} /></span><span>{text}</span>
              </li>
            ))}
          </ul>
          <div className="flex items-baseline justify-between mt-4">
            <p className="text-[13px] font-semibold text-[#17113d]">This week</p>
            <p className="text-[12px] text-[#8a8a98] tabular-nums inline-flex items-center gap-1"><Clock3 size={12} /> {hm(weekTotal)}</p>
          </div>
          <div className="grid grid-cols-7 gap-2 items-end h-[78px] mt-3">
            {week.map(x => (
              <div key={x.k} className="flex flex-col items-center justify-end h-full gap-1" title={`${x.label} · ${x.h ? hm(x.h) : x.off ? 'Off' : '—'}`}>
                <span className={`yd-bar ${x.today ? 'is-today' : ''} ${x.off && !x.h ? 'is-off' : ''} ${x.future ? 'is-future' : ''}`} style={{ height: `${x.h ? Math.max(10, (x.h / maxH) * 100) : 100}%` }} />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-2 mt-1.5">
            {week.map(x => <span key={x.k} className={`text-center text-[10.5px] ${x.today ? 'font-bold text-[#2a2260]' : 'text-[#9a9aa8]'}`}>{x.label}</span>)}
          </div>

          {/* a send-off: tomorrow's thought */}
          <figure className="yd-quote">
            <figcaption>{isFriday ? 'Have a lovely weekend ✨' : evening ? 'Rest well — see you tomorrow ✨' : 'For tomorrow ✨'}</figcaption>
            <blockquote>“{nextQuote.text}”{nextQuote.by && <span> — {nextQuote.by}</span>}</blockquote>
          </figure>
        </div>

        <div className="px-5 py-4 border-t border-[#efeff4] bg-[#fafafc] flex items-center gap-2">
          <button onClick={() => { onClose(); navigate('/attendance/my'); }} className="pro-btn mr-auto">View attendance <ArrowRight size={13} /></button>
          <button onClick={onClose} className="pro-btn is-primary">Done</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
