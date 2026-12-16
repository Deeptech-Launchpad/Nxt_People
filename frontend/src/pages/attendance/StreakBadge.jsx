import React, { useEffect, useState } from 'react';
import { Flame, Award } from 'lucide-react';
import api from '../../utils/api';

/* On-time streak and badges (My Attendance). Quiet when there is nothing to say. */
export default function StreakBadge() {
  const [s, setS] = useState(null);
  useEffect(() => { api.get('/attendance-streak').then(r => setS(r.data.data)).catch(() => {}); }, []);
  if (!s || (s.best === 0 && s.current === 0)) return null;
  const pct = s.next ? Math.min(100, Math.round((s.current / s.next) * 100)) : 100;
  return (
    <div className="rounded-2xl bg-white border border-[#ececf2] px-5 py-3.5 flex items-center gap-4 flex-wrap shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)]">
      <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${s.current > 0 ? 'bg-[#fff0e0] text-[#d9710a]' : 'bg-[#f1f1f6] text-[#9a9aa8]'}`}><Flame size={20} /></span>
      <div className="mr-auto min-w-[200px]">
        <p className="text-[14px] font-semibold text-[#17113d]">
          {s.current > 0 ? `${s.current}-day on-time streak` : 'Start a new on-time streak today'}
        </p>
        <p className="text-[12.5px] text-[#8a8a98]">
          {s.next ? `${s.toNext} more on-time day${s.toNext === 1 ? '' : 's'} to the ${s.next}-day badge · ` : 'You have every badge · '}best {s.best}
        </p>
        {s.next && <div className="mt-1.5 h-1.5 w-56 max-w-full rounded-full bg-[#f1f1f6] overflow-hidden"><div className="h-full rounded-full bg-[#d9710a] transition-all" style={{ width: `${pct}%` }} /></div>}
      </div>
      <div className="flex items-center gap-1.5">
        {s.badges.map(b => (
          <span key={b} title={`${b} days in a row on time`} className="inline-flex items-center gap-1 text-[12px] font-semibold px-2.5 py-1 rounded-full bg-[#eae6ff] text-[#4a3a9a]"><Award size={12} /> {b}</span>))}
      </div>
    </div>
  );
}
