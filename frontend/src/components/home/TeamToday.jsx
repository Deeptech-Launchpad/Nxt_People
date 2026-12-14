import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, CalendarRange, ArrowRight } from 'lucide-react';
import api from '../../utils/api';

/* Manager's Home — "Your team today". Live from /team/reportees (who is in,
 * when they came in, who is off) and /leaves for the coming week. */

const STATE = {
  in:           { label: 'In', fg: '#2f8f4e', bg: '#e8f5ec' },
  out:          { label: 'Checked out', fg: '#6e6d80', bg: '#f1f1f5' },
  onLeave:      { label: 'On leave', fg: '#6b4ba8', bg: '#f4eefb' },
  yetToCheckIn: { label: 'Not in yet', fg: '#a06a0a', bg: '#fdf4e3' },
};
const ymd = (d) => d.toLocaleDateString('en-CA');

export default function TeamToday() {
  const navigate = useNavigate();
  const [team, setTeam] = useState(null);
  const [week, setWeek] = useState([]);
  const [lateAfter, setLateAfter] = useState(null);

  useEffect(() => {
    const now = new Date();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
    Promise.all([
      api.get('/team/reportees').then(r => r.data.data || []).catch(() => []),
      api.get('/team/leave-requests?limit=300').then(r => (r.data.data || []).filter(l => String(l.endDate || l.startDate).slice(0, 10) >= ymd(now) && String(l.startDate).slice(0, 10) <= ymd(end))).catch(() => []),
      api.get('/settings').then(r => r.data.data).catch(() => null),
    ]).then(([t, l, s]) => {
      setTeam(t);
      const ids = new Set(t.map(p => String(p.id)));
      setWeek(l.filter(x => ['approved', 'pending'].includes(x.status) && x.leaveType !== 'permission' && ids.has(String(x.employee?._id))));
      setLateAfter(s?.lateAfterMinutes != null ? Number(s.lateAfterMinutes) : null);
    });
  }, []);

  if (!team || team.length === 0) return null;

  const minsOf = (ts) => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes(); };
  const late = team.filter(p => p.checkIn && lateAfter != null && minsOf(p.checkIn) > lateAfter);
  const count = (k) => team.filter(p => (p.presence || 'yetToCheckIn') === k).length;
  const inPct = Math.round(((count('in') + count('out')) / team.length) * 100);
  const fmtT = (ts) => new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const dshort = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });

  return (
    <section className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden">
      <div className="grid grid-cols-1 xl:grid-cols-[1.4fr_1fr]">
        {/* today */}
        <div className="p-5">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center"><Users size={17} /></span>
            <div className="flex-1">
              <p className="text-[15px] font-semibold text-[#17113d]">Your team today</p>
              <p className="text-[12px] text-[#8a8a98]">{team.length} reportee{team.length === 1 ? '' : 's'} · {inPct}% in{late.length ? ` · ${late.length} late` : ''}</p>
            </div>
            <button onClick={() => navigate('/team/reportees')} className="text-[12.5px] font-semibold text-[#2a2260] flex items-center gap-1 hover:gap-1.5 transition-all">All <ArrowRight size={13} /></button>
          </div>
          {/* one bar = the whole team */}
          <div className="mt-4 h-2.5 rounded-full overflow-hidden flex bg-[#f1f1f5]">
            {['in', 'out', 'onLeave', 'yetToCheckIn'].map(k => {
              const v = count(k);
              return v ? <span key={k} className="h-full att-kpi-bar" style={{ width: `${(v / team.length) * 100}%`, background: STATE[k].fg }} title={`${STATE[k].label}: ${v}`} /> : null;
            })}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-[#6e6d80]">
            {Object.entries(STATE).map(([k, s]) => <span key={k} className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-full" style={{ background: s.fg }} />{s.label} <b className="text-[#17113d]">{count(k)}</b></span>)}
          </div>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
            {team.slice(0, 6).map(p => {
              const s = STATE[p.presence || 'yetToCheckIn'] || STATE.yetToCheckIn;
              const isLate = late.includes(p);
              return (
                <div key={p.id} className="flex items-center gap-2.5 rounded-xl bg-[#f8f8fb] px-3 py-2">
                  <span className="relative w-8 h-8 rounded-full bg-white text-[#2a2260] text-[11.5px] font-semibold flex items-center justify-center flex-shrink-0">
                    {p.firstName?.[0]}{p.lastName?.[0]}
                    <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#f8f8fb]" style={{ background: s.fg }} />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[12.5px] font-semibold text-[#17113d] truncate">{p.firstName} {p.lastName}</span>
                    <span className="block text-[11px] truncate" style={{ color: isLate ? '#c43b3b' : '#8a8a98' }}>
                      {p.checkIn ? `In ${fmtT(p.checkIn)}${isLate ? ' · late' : ''}` : s.label}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        {/* coming week */}
        <div className="p-5 bg-[#fbfbfd] border-t xl:border-t-0 xl:border-l border-[#f1f1f5] flex flex-col">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-xl bg-[#f4eefb] text-[#6b4ba8] flex items-center justify-center"><CalendarRange size={17} /></span>
            <div className="flex-1"><p className="text-[15px] font-semibold text-[#17113d]">Off this week</p><p className="text-[12px] text-[#8a8a98]">Next 7 days</p></div>
          </div>
          <div className="mt-4 space-y-2 flex-1">
            {week.length === 0 ? <p className="text-[12.5px] text-[#9a9aa8]">Everyone is around this week.</p>
              : week.slice(0, 5).map(l => (
                <div key={l._id} className="flex items-center gap-2.5">
                  <span className="text-[11px] font-semibold w-[52px] text-[#6e6d80]">{dshort(l.startDate)}</span>
                  <span className="flex-1 min-w-0 text-[12.5px] text-[#17113d] truncate">{l.employee?.firstName} {l.employee?.lastName} <span className="text-[#9a9aa8] capitalize">· {l.leaveType?.replace(/_/g, ' ')}</span></span>
                  <span className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded-full ${l.status === 'approved' ? 'bg-[#e8f5ec] text-[#2f8f4e]' : 'bg-[#fdf4e3] text-[#a06a0a]'}`}>{l.status === 'approved' ? 'Off' : 'Asked'}</span>
                </div>
              ))}
          </div>
          <button onClick={() => navigate('/team/calendar')} className="mt-4 h-9 rounded-xl border border-[#e2e2ea] bg-white text-[12.5px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] flex items-center justify-center gap-1.5">
            Open team calendar <ArrowRight size={13} />
          </button>
        </div>
      </div>
    </section>
  );
}
