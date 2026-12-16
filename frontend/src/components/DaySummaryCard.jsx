import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { X, Moon, Sun, Flame, LogIn, LogOut, Clock3, CheckCircle2, AlertTriangle, ArrowRight } from 'lucide-react';
import api from '../utils/api';
import './celebrate/celebrate.css';

/* "Your day" — shown the moment you check out, instead of a one-line toast.
 *
 * Today's hours against the shift, when you came and left, whether you were on
 * time, your on-time streak, and the week so far as a little bar chart. All of
 * it from /attendance/my (this month and last, so a streak or a week that
 * crosses the month boundary still adds up). Days the calendar marks as a
 * weekend or holiday are skipped by the streak rather than breaking it. */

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

  return createPortal(
    <div className="bd-overlay fixed inset-0 z-[1100] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="bd-modal yd-card w-full max-w-[440px] overflow-hidden" role="dialog" aria-label="Your day">
        <div className="yd-head">
          <button onClick={onClose} aria-label="Close" className="absolute top-3 right-3 w-8 h-8 rounded-lg hover:bg-white/60 flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
          <span className="yd-moon">{evening ? <Moon size={18} /> : <Sun size={18} />}</span>
          <p className="text-[12px] font-semibold uppercase tracking-[.14em] text-[#6b6b7b] mt-3">{isFriday ? 'Your week is done' : 'Your day'}</p>
          <p className="text-[20px] font-semibold text-[#17113d] mt-0.5">{evening ? `See you tomorrow, ${first} 🌙` : `Nice work, ${first} 👏`}</p>

          <div className="relative w-[136px] h-[136px] mx-auto mt-4">
            <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
              <circle cx="60" cy="60" r={R} fill="none" stroke="#e9e8f3" strokeWidth="10" />
              <circle cx="60" cy="60" r={R} fill="none" stroke="url(#ydGrad)" strokeWidth="10" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - pct)} className="yd-ring" style={{ '--c': C }} />
              <defs><linearGradient id="ydGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4fc37b" /><stop offset="1" stopColor="#5a4fcf" /></linearGradient></defs>
            </svg>
            <span className="absolute inset-0 flex flex-col items-center justify-center">
              <b className="text-[24px] font-semibold text-[#17113d] tabular-nums leading-none">{hm(hours)}</b>
              <small className="text-[11px] text-[#8a8a98] mt-1">{Math.round(pct * 100)}% of shift</small>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 border-y border-[#efeff4]">
          <div className="yd-fact"><LogIn size={14} className="text-[#2f8f4e]" /><b>{time(record?.checkIn)}</b><small>Checked in</small></div>
          <div className="yd-fact"><LogOut size={14} className="text-[#5a4fcf]" /><b>{time(record?.checkOut)}</b><small>Checked out</small></div>
          <div className="yd-fact">{onTime ? <CheckCircle2 size={14} className="text-[#2f8f4e]" /> : <AlertTriangle size={14} className="text-[#c0612b]" />}
            <b className={onTime ? 'text-[#2f8f4e]' : 'text-[#c0612b]'}>{onTime ? 'On time' : `${late}m late`}</b><small>Arrival</small></div>
        </div>

        <div className="p-5">
          {streak > 1 && (
            <p className="yd-streak"><Flame size={15} /> <b>{streak}-day</b> on-time streak — keep it going!</p>
          )}
          <div className="flex items-baseline justify-between mt-1">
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
