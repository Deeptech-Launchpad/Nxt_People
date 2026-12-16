import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, BarChart3 } from 'lucide-react';
import api from '../../utils/api';
import CountUp from './CountUp';
import { useAttendance } from '../../context/AttendanceContext';

/* ─────────────────────────────────────────────────────────────────────────
 *  This month — the person's own attendance so far: days present, hours,
 *  late arrivals and usual check-in time, with one bar per day worked.
 *  Straight from /attendance/my (month is 0-based there).
 * ──────────────────────────────────────────────────────────────────────── */
const PRESENT = new Set(['present', 'late', 'half_day', 'half-day', 'wfh', 'on_duty']);
const hm = (h) => `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, '0')}m`;

export default function MonthCard() {
  const navigate = useNavigate();
  const att = useAttendance();
  const [rows, setRows] = useState(null);
  const now = new Date();

  useEffect(() => {
    let alive = true;
    api.get(`/attendance/my?month=${now.getMonth()}&year=${now.getFullYear()}`)
      .then(r => alive && setRows(r.data.data || []))
      .catch(() => alive && setRows([]));
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const s = useMemo(() => {
    const list = (rows || []).filter(r => r.checkIn);
    const days = list.filter(r => PRESENT.has(String(r.status || '').toLowerCase()) || r.checkIn).length;
    // A day still open has no stored hours yet — count it from the check-in.
    const hoursOf = (r) => (r?.checkIn && !r?.checkOut
      ? Math.max(0, (Date.now() - new Date(r.checkIn).getTime()) / 36e5)
      : Number(r?.workingHours) || 0);
    const hours = list.reduce((t, r) => t + hoursOf(r), 0);
    const late = list.filter(r => Number(r.lateMinutes) > 0 || r.status === 'late').length;
    const mins = list.map(r => { const d = new Date(r.checkIn); return d.getHours() * 60 + d.getMinutes(); });
    const avgIn = mins.length ? Math.round(mins.reduce((a, b) => a + b, 0) / mins.length) : null;
    const avgInText = avgIn === null ? '—'
      : new Date(2000, 0, 1, Math.floor(avgIn / 60), avgIn % 60).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    // One bar for every day of the month so far; a day with no record is 0h.
    const byDate = new Map((rows || []).map(r => [String(r.date).slice(0, 10), r]));
    const pad = (n) => String(n).padStart(2, '0');
    const bars = [];
    for (let d = 1; d <= now.getDate(); d++) {
      const key = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(d)}`;
      const r = byDate.get(key);
      const dow = new Date(now.getFullYear(), now.getMonth(), d).getDay();
      bars.push({ date: key, h: r ? hoursOf(r) : 0, live: !!(r?.checkIn && !r?.checkOut), weekend: dow === 0 || dow === 6 });
    }
    return { days, hours, late, avgInText, bars };
  }, [rows]);

  const max = Math.max(9, ...s.bars.map(b => b.h));
  const stats = [
    ['Days present', s.days],
    ['Hours', hm(s.hours)],
    ['Late', s.late],
    ['Usual check-in', s.avgInText],
  ];

  return (
    <section className="hm-card hm-rise flex flex-col" style={{ '--d': '360ms' }}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="hm-head-icon"><BarChart3 size={18} /></span>
          <div>
            <h3 className="hm-title">{now.toLocaleDateString('en-GB', { month: 'long' })} so far</h3>
            <p className="text-[12px] text-[#9a9aa8] mt-0.5">Your attendance this month</p>
          </div>
        </div>
        <button onClick={() => navigate('/attendance')} className="hm-link">Details <ArrowRight size={13} /></button>
      </div>

      <div className="grid grid-cols-4 gap-2 mt-4">
        {stats.map(([k, v]) => (
          <div key={k} className="rounded-xl bg-[#f8f8fb] border border-[#f0f0f5] px-2.5 py-2">
            <p className="text-[16px] font-semibold text-[#17113d] tabular-nums leading-tight truncate">{rows === null ? '·' : typeof v === 'number' ? <CountUp value={v} /> : v}</p>
            <p className="text-[10.5px] text-[#8a8a98] mt-0.5 truncate">{k}</p>
          </div>
        ))}
      </div>

      <div className="mt-4 flex-1 flex flex-col justify-end">
        {rows !== null && !s.bars.some(b => b.h > 0 || b.live) && s.days === 0 ? (
          <div className="flex flex-col items-center text-center py-2">
            <svg viewBox="0 0 140 70" className="w-[140px] h-[70px]" aria-hidden="true">
              <path d="M10 62 H130" stroke="#ecebf3" strokeWidth="2" strokeLinecap="round" />
              {[18, 34, 50, 66, 82, 98, 114].map((x, i) => (
                <rect key={x} className="hm2-ghostbar" style={{ animationDelay: `${i * 0.12}s` }} x={x} y={62 - [18, 30, 24, 38, 28, 34, 16][i]} width="9" height={[18, 30, 24, 38, 28, 34, 16][i]} rx="3" fill={i === 3 ? '#c9bff5' : '#ecebf3'} />
              ))}
              <circle className="hm2-sun" cx="122" cy="16" r="7" fill="#ffd98a" />
            </svg>
            <p className="text-[13px] font-semibold text-[#17113d] mt-1">Your month starts with your first check-in</p>
            <p className="text-[12px] text-[#8a8a98] mt-0.5">Each day you work adds a bar here.</p>
            {!att?.isCheckedIn && !att?.isCheckedOut && (
              <button onClick={() => att?.checkIn?.().catch(() => {})} disabled={att?.actionLoading}
                className="mt-3 h-8 px-3.5 rounded-lg bg-[#2f8f4e] hover:bg-[#2a8146] text-white text-[12.5px] font-semibold disabled:opacity-60">Check in now</button>
            )}
          </div>
        ) : (
          <>
            <div className="flex items-end gap-[3px] h-[96px] pt-2 border-b border-[#efeff4]">
              {s.bars.map((b, i) => (
                <span key={b.date} title={`${new Date(b.date + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · ${hm(b.h)}${b.live ? ' (in progress)' : ''}`}
                  className={`hm2-bar ${b.live ? 'hm2-bar-live' : b.h >= 8 ? 'hm2-bar-full' : b.h > 0 ? 'hm2-bar-part' : b.weekend ? 'hm2-bar-wk' : 'hm2-bar-none'}`}
                  style={{ height: `${Math.max(6, (b.h / max) * 100)}%`, animationDelay: `${i * 30}ms` }} />
              ))}
            </div>
            <div className="flex items-center gap-3 mt-2 text-[10.5px] text-[#9a9aa8]">
              <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-sm bg-[#2f8f4e]" /> 8h+</span>
              <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-sm bg-[#e3a21a]" /> Short</span>
              <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-sm bg-[#6a48c9]" /> Today</span>
              <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-sm bg-[#e4e4ec]" /> No record</span>
              <span className="ml-auto tabular-nums">1–{now.getDate()} {now.toLocaleDateString('en-GB', { month: 'short' })}</span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
