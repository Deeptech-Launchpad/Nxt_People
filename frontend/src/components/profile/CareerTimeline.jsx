import React, { useEffect, useMemo, useState } from 'react';
import { Briefcase, CalendarDays, History, IndianRupee, LogOut, Network, UserPlus } from 'lucide-react';
import api from '../../utils/api';

const ICONS = {
  joined: UserPlus,
  exit: LogOut,
  pay: IndianRupee,
  change: Network,
};

const TONES = {
  joined: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  exit: 'bg-rose-50 border-rose-200 text-rose-700',
  pay: 'bg-amber-50 border-amber-200 text-amber-700',
  change: 'bg-violet-50 border-violet-200 text-violet-700',
};

const day = value => new Date(value).toLocaleDateString('en-IN', {
  day: '2-digit', month: 'short', year: 'numeric',
});

export default function CareerTimeline({ employeeId }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!employeeId) return;
    setRows(null);
    setError('');
    api.get(`/employee-activity/${employeeId}?limit=200`)
      .then(response => setRows((response.data.data || []).filter(event => event.career)))
      .catch(err => {
        setRows([]);
        setError(err.response?.data?.message || 'Could not load your career timeline.');
      });
  }, [employeeId]);

  const years = useMemo(() => {
    const joined = (rows || []).find(row => row.kind === 'joined');
    if (!joined?.at) return null;
    return Math.max(0, Math.floor((Date.now() - new Date(joined.at).getTime()) / 31557600000));
  }, [rows]);

  return (
    <section id="career-timeline" className="scroll-mt-[140px] overflow-hidden bg-white border border-[#ececf2] rounded-2xl shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)]">
      <div className="px-6 py-4 border-b border-[#f1f1f5] flex flex-wrap items-center gap-3">
        <span className="w-9 h-9 rounded-xl bg-[#f4eefb] text-[#6b4ba8] flex items-center justify-center"><History size={17} /></span>
        <div className="mr-auto">
          <h3 className="text-[15px] font-semibold text-[#17113d]">Career Timeline</h3>
          <p className="text-[11.5px] text-[#9a9aa8]">Joining, role, team, manager and salary milestones</p>
        </div>
        {years !== null && <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f6f5fb] px-3 py-1.5 text-[11.5px] font-semibold text-[#5e5687]"><CalendarDays size={12} /> {years === 0 ? 'First year' : `${years} year${years === 1 ? '' : 's'} with us`}</span>}
      </div>

      <div className="px-6 py-5">
        {rows === null ? (
          <div className="space-y-4" aria-label="Loading career timeline">
            {[1, 2, 3].map(i => <div key={i} className="h-16 rounded-xl bg-slate-100 animate-pulse" />)}
          </div>
        ) : error ? (
          <div className="rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-[13px] text-rose-700">{error}</div>
        ) : rows.length === 0 ? (
          <div className="py-8 text-center"><Briefcase size={24} className="mx-auto text-slate-300" /><p className="mt-2 text-[13px] text-slate-400">Your first career milestone will appear here.</p></div>
        ) : (
          <div>
            {rows.map((event, index) => {
              const Icon = ICONS[event.kind] || Briefcase;
              return (
                <div key={`${event.at}-${event.title}-${index}`} className="relative grid grid-cols-[38px_1fr] gap-3 pb-5 last:pb-0">
                  {index < rows.length - 1 && <span className="absolute left-[18px] top-9 bottom-0 w-px bg-[#e8e6f1]" />}
                  <span className={`relative z-10 w-9 h-9 rounded-xl border flex items-center justify-center ${TONES[event.kind] || TONES.change}`}><Icon size={15} /></span>
                  <div className="min-w-0 rounded-xl border border-[#efedf5] bg-[#fbfafd] px-4 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="text-[13.5px] font-semibold text-[#221b4f]">{event.title}</p>
                      <time className="text-[11.5px] font-medium text-[#8a879b]">{day(event.at)}</time>
                    </div>
                    {event.detail && <p className="mt-1 text-[12.5px] text-[#6e6b7e] break-words">{event.detail}</p>}
                    {event.actor && <p className="mt-1 text-[11.5px] text-[#9a97a8]">Updated by {event.actor}</p>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
