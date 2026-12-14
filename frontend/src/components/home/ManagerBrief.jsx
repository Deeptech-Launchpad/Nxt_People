import React, { useEffect, useState } from 'react';
import { Sunrise } from 'lucide-react';
import api from '../../utils/api';

/* Morning brief for anybody who has a team: who is in, away or late, what is
 * waiting, who is off this week and whose day it is. Hidden when there is no team. */
const Chip = ({ n, label, tone }) => (
  <div className={`rounded-xl px-3.5 py-2.5 ${tone}`}><b className="block text-[20px] leading-none">{n}</b><span className="text-[11.5px] opacity-80">{label}</span></div>
);
const names = (a, max = 4) => a.slice(0, max).join(', ') + (a.length > max ? ` +${a.length - max}` : '');

export default function ManagerBrief({ onApprovals }) {
  const [b, setB] = useState(null);
  useEffect(() => { api.get('/insights/manager-brief').then(r => setB(r.data.data)).catch(() => setB(null)); }, []);
  if (!b || !b.teamSize) return null;
  const lines = [
    b.onLeave.length && `On leave today: ${names(b.onLeave)}`,
    b.late.length && `Late today: ${names(b.late.map(l => l.name))}`,
    b.notIn.length && `Not checked in yet: ${names(b.notIn)}`,
    b.upcomingLeave.length && `Off this week: ${names([...new Set(b.upcomingLeave.map(u => u.name))])}`,
    b.specials.length && b.specials.map(s => `${s.kind === 'birthday' ? '🎂' : '🎉'} ${s.name} · ${s.on}`).slice(0, 3).join('   '),
  ].filter(Boolean);
  return (
    <div className="v4-c12"><section className="hm-card hm-rise">
      <div className="flex items-center gap-2 px-5 pt-4"><Sunrise size={17} className="text-[#e8a33a]" /><h3 className="text-[15px] font-semibold text-[#17113d]">Your team this morning</h3></div>
      <div className="px-5 pt-3 pb-4 flex flex-wrap gap-2.5">
        <Chip n={`${b.in}/${b.teamSize}`} label="in so far" tone="bg-[#e8f5ec] text-[#1f5a35]" />
        <Chip n={b.onLeave.length} label="on leave" tone="bg-[#eef1ff] text-[#3a4a9a]" />
        <Chip n={b.late.length} label="late" tone="bg-[#fff4dc] text-[#8a5a00]" />
        <Chip n={b.notIn.length} label="not in yet" tone="bg-[#f4f4f8] text-[#4a4a5a]" />
        {b.pendingApprovals > 0 && <button onClick={onApprovals} className="rounded-xl px-3.5 py-2.5 bg-[#2a2260] text-white text-left"><b className="block text-[20px] leading-none">{b.pendingApprovals}</b><span className="text-[11.5px] opacity-80">leave waiting for you</span></button>}
      </div>
      {lines.length > 0 && <ul className="px-5 pb-4 space-y-1 text-[12.5px] text-[#4a4a5a]">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
    </section></div>
  );
}
