import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, CalendarRange } from 'lucide-react';
import api from '../../utils/api';
import { useWeekendRules } from '../../context/WeekendRulesContext';
import { Page, PageHeader, Avatar } from '../../components/page/Kit';

/* Team calendar — who is off when, for the whole month, one row per person.
 * Approved leave is a solid block, a request still waiting is striped, the
 * company's holidays and weekends are shaded, and today is marked. Built
 * from /team/reportees, /leaves (date range) and /holidays. */

const LOOK = {
  casual: ['#2a2260', 'Casual'], sick: ['#c43b3b', 'Sick'], earned: ['#2f8f4e', 'Earned'],
  comp_off: ['#b84a4a', 'Comp-off'], compoff: ['#b84a4a', 'Comp-off'], unpaid: ['#6e6d80', 'Unpaid'],
};
const look = (t) => LOOK[t] || ['#1b7fa6', (t || 'Leave').replace(/_/g, ' ')];
const ymd = (d) => d.toLocaleDateString('en-CA');

export default function TeamCalendar() {
  const now = new Date();
  const [month, setMonth] = useState(new Date(now.getFullYear(), now.getMonth(), 1));
  const [people, setPeople] = useState([]);
  const [leaves, setLeaves] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [scope, setScope] = useState('direct');
  const { isWeekend } = useWeekendRules();

  const y = month.getFullYear(), m = month.getMonth();
  const days = new Date(y, m + 1, 0).getDate();
  const first = ymd(new Date(y, m, 1)), last = ymd(new Date(y, m, days));

  useEffect(() => {
    setLoading(true);
    Promise.all([
      api.get(`/team/reportees${scope === 'all' ? '?scope=all' : ''}`).then(r => r.data.data || []).catch(() => []),
      api.get(`/team/leave-requests?scope=${scope}&limit=500`).then(r => (r.data.data || []).filter(l => String(l.endDate || l.startDate).slice(0, 10) >= first && String(l.startDate).slice(0, 10) <= last)).catch(() => []),
      api.get(`/holidays?year=${y}`).then(r => r.data.data || []).catch(() => []),
    ]).then(([p, l, h]) => {
      setPeople(p);
      setLeaves(l.filter(x => ['approved', 'pending'].includes(x.status) && x.leaveType !== 'permission'));
      setHolidays(h);
    }).finally(() => setLoading(false));
  }, [first, last, y, scope]);

  const holidayOn = useMemo(() => Object.fromEntries(holidays.map(h => [String(h.date).slice(0, 10), h.name])), [holidays]);
  const byPerson = useMemo(() => {
    const map = {};
    leaves.forEach(l => { (map[String(l.employee?._id)] = map[String(l.employee?._id)] || []).push(l); });
    return map;
  }, [leaves]);
  const shown = people.filter(p => `${p.firstName} ${p.lastName} ${p.designation || ''}`.toLowerCase().includes(q.toLowerCase()));
  const todayKey = ymd(now);
  const dayKeys = Array.from({ length: days }, (_, i) => ymd(new Date(y, m, i + 1)));
  const offToday = people.filter(p => (byPerson[String(p.id)] || []).some(l => l.status === 'approved' && String(l.startDate).slice(0, 10) <= todayKey && String(l.endDate || l.startDate).slice(0, 10) >= todayKey)).length;
  const daysOff = leaves.filter(l => l.status === 'approved').reduce((s, l) => s + (Number(l.totalDays) || 0), 0);

  return (
    <Page>
      <PageHeader title="Team calendar" subtitle="Who is off and when — check here before you approve or plan your own time off."
        actions={
          <>
            <div className="relative w-52">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a person…" className="h-10 w-full pl-8 pr-3 rounded-xl bg-white border border-[#e6e6ee] text-[13px] outline-none" />
            </div>
            <div className="inline-flex rounded-xl bg-white border border-[#ececf2] p-1">
              {[['direct', 'Direct'], ['all', 'Everyone below me']].map(([k, l]) => (
                <button key={k} onClick={() => setScope(k)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium ${scope === k ? 'bg-[#2a2260] text-white' : 'text-[#6b6b7b]'}`}>{l}</button>
              ))}
            </div>
            <div className="inline-flex items-center rounded-xl bg-white border border-[#ececf2] p-1">
              <button onClick={() => setMonth(new Date(y, m - 1, 1))} className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6b6b7b] hover:bg-[#f4f4f8]"><ChevronLeft size={15} /></button>
              <span className="w-[120px] text-center text-[13px] font-semibold text-[#17113d]">{month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</span>
              <button onClick={() => setMonth(new Date(y, m + 1, 1))} className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6b6b7b] hover:bg-[#f4f4f8]"><ChevronRight size={15} /></button>
            </div>
          </>
        } />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[['People', people.length, '#2a2260', '#ecebf6'], ['Off today', offToday, '#6b4ba8', '#f4eefb'],
          ['Leave days this month', daysOff, '#2f8f4e', '#e8f5ec'], ['Waiting approval', leaves.filter(l => l.status === 'pending').length, '#a06a0a', '#fdf4e3']].map(([l, v, fg, bg]) => (
          <div key={l} className="att-kpi !p-4 flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl flex items-center justify-center text-[16px] font-semibold tabular-nums" style={{ background: bg, color: fg }}>{v}</span>
            <span className="text-[12.5px] text-[#6e6d80]">{l}</span>
          </div>
        ))}
      </div>

      <section className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden">
        {loading ? (
          <div className="flex justify-center py-16"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
        ) : shown.length === 0 ? (
          <div className="text-center py-14 text-[13px] text-[#8a8a98]"><CalendarRange size={26} className="mx-auto mb-2 opacity-40" />{people.length ? 'No one matches that name.' : 'Nobody reports to you yet.'}</div>
        ) : (
          <div className="overflow-x-auto nx-no-motion">
            <table className="w-full border-collapse min-w-[900px]">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 bg-white text-left px-4 py-3 text-[11px] font-bold uppercase tracking-[.12em] text-[#9a9aa8] w-[220px] border-b border-[#efeff4]">Person</th>
                  {dayKeys.map((k, i) => {
                    const d = new Date(k + 'T00:00:00');
                    const off = isWeekend(d) || holidayOn[k];
                    const isT = k === todayKey;
                    return (
                      <th key={k} title={holidayOn[k] || undefined} className={`px-0 py-2 text-center border-b border-[#efeff4] ${off ? 'bg-[#f6f6f9]' : ''}`}>
                        <span className={`block text-[9.5px] font-semibold uppercase ${isT ? 'text-[#2a2260]' : 'text-[#b4b4c0]'}`}>{d.toLocaleDateString('en-US', { weekday: 'narrow' })}</span>
                        <span className={`inline-flex w-6 h-6 mt-0.5 rounded-full items-center justify-center text-[11.5px] font-semibold ${isT ? 'bg-[#2a2260] text-white' : holidayOn[k] ? 'text-[#1b7fa6]' : 'text-[#4a4a5a]'}`}>{i + 1}</span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {shown.map((p, ri) => {
                  const mine = byPerson[String(p.id)] || [];
                  return (
                    <tr key={p.id} className="group">
                      <td className="sticky left-0 z-10 bg-white group-hover:bg-[#fafafc] px-4 py-2 border-b border-[#f4f4f8]">
                        <span className="flex items-center gap-2.5">
                          <Avatar first={p.firstName} last={p.lastName} photo={p.photoUrl} size={30} />
                          <span className="min-w-0"><span className="block text-[12.5px] font-semibold text-[#17113d] truncate">{p.firstName} {p.lastName}</span><span className="block text-[11px] text-[#9a9aa8] truncate">{p.designation || '—'}</span></span>
                        </span>
                      </td>
                      {dayKeys.map(k => {
                        const d = new Date(k + 'T00:00:00');
                        const off = isWeekend(d) || holidayOn[k];
                        const l = mine.find(x => String(x.startDate).slice(0, 10) <= k && String(x.endDate || x.startDate).slice(0, 10) >= k);
                        const [c, label] = l ? look(l.leaveType) : [];
                        const startHere = l && String(l.startDate).slice(0, 10) === k;
                        const endHere = l && String(l.endDate || l.startDate).slice(0, 10) === k;
                        return (
                          <td key={k} className={`p-0 h-12 border-b border-[#f4f4f8] relative ${off ? 'bg-[#f6f6f9]' : 'group-hover:bg-[#fafafc]'} ${k === todayKey ? 'shadow-[inset_2px_0_0_#2a2260]' : ''}`}>
                            {l && !off && (
                              <span title={`${label} leave · ${l.status === 'pending' ? 'waiting for approval' : 'approved'}${l.isHalfDay ? ' · half day' : ''}`}
                                className={`tc-bar absolute top-3 bottom-3 ${startHere ? 'left-1 rounded-l-lg' : 'left-0'} ${endHere ? 'right-1 rounded-r-lg' : 'right-0'} ${l.isHalfDay ? '!top-[18px]' : ''}`}
                                style={{
                                  background: l.status === 'pending' ? `repeating-linear-gradient(135deg, ${c}33, ${c}33 4px, ${c}14 4px, ${c}14 8px)` : c,
                                  border: l.status === 'pending' ? `1.5px dashed ${c}` : 'none',
                                  animationDelay: `${ri * 40}ms`,
                                }} />
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-4 px-5 py-3 border-t border-[#f1f1f5] text-[11.5px] text-[#6e6d80]">
          {['casual', 'sick', 'earned', 'comp_off', 'unpaid'].map(t => <span key={t} className="flex items-center gap-1.5"><i className="w-3 h-3 rounded" style={{ background: look(t)[0] }} />{look(t)[1]}</span>)}
          <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded border border-dashed border-[#2a2260] bg-[#ecebf6]" />Waiting approval</span>
          <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded bg-[#f6f6f9] border border-[#ececf2]" />Weekend / holiday</span>
        </div>
      </section>
    </Page>
  );
}
