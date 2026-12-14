import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Inbox as InboxIcon, ArrowRight, Loader2, CheckCircle2, ListChecks, Hand } from 'lucide-react';
import api from '../utils/api';
import './onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty } from '../components/page/Kit';
import { fmtDate } from '../components/page/Modal';

/* One inbox — everything waiting on you, in one place. It only gathers and
 * points: each row opens the screen where that thing is actually handled. */

const TONE = {
  action: { chip: 'bg-[#fdf1dc] text-[#9a5b0a]', dot: '#d9822b', label: 'Needs your decision' },
  todo: { chip: 'bg-[#e8eefc] text-[#2f4fa8]', dot: '#4a6fd0', label: 'To do' },
};

export default function InboxPage() {
  const nav = useNavigate(); const [data, setData] = useState(null); const [err, setErr] = useState(false);
  useEffect(() => { api.get('/inbox').then(r => setData(r.data.data)).catch(() => setErr(true)); }, []);
  const sections = data ? ['action', 'todo'].map(t => [t, data.groups.filter(g => g.tone === t)]).filter(([, g]) => g.length) : [];
  return (
    <Page>
      <PageHeader eyebrow="People" title="Inbox" subtitle={data ? (data.total ? `${data.total} thing${data.total === 1 ? '' : 's'} waiting on you` : 'Nothing is waiting on you') : 'Everything waiting on you, in one place'} />
      {err ? <Empty icon={InboxIcon} title="Couldn’t load your inbox" text="Please refresh the page." />
        : !data ? <div className="py-16 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>
        : data.total === 0 ? <Empty icon={CheckCircle2} tone="green" title="You’re all caught up" text="No approvals, tasks or acknowledgements are waiting on you." />
        : sections.map(([t, groups]) => (
          <div key={t} className="mb-6">
            <p className="text-[12px] font-bold uppercase tracking-wider text-[#9a9aa8] mb-2 flex items-center gap-1.5">{t === 'action' ? <Hand size={13} /> : <ListChecks size={13} />} {TONE[t].label}</p>
            <div className="grid lg:grid-cols-2 gap-3">
              {groups.map((g, i) => (
                <button key={g.key} onClick={() => nav(g.link)} className="text-left rounded-2xl border border-[#ececf2] bg-white p-4 hover:border-[#cfc6f5] hover:shadow-sm transition-all group" style={{ animation: `obUp .4s ${i * 40}ms both` }}>
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full" style={{ background: TONE[t].dot }} />
                    <span className="text-[14.5px] font-semibold text-[#17113d] mr-auto">{g.label}</span>
                    <span className={`text-[12px] font-bold px-2 py-0.5 rounded-full ${TONE[t].chip}`}>{g.count}</span>
                    <ArrowRight size={15} className="text-[#b8b8c6] group-hover:text-[#5b3fd0] group-hover:translate-x-0.5 transition-all" />
                  </div>
                  {g.items.length > 0 && (
                    <ul className="mt-2.5 space-y-1">
                      {g.items.map((it, j) => (
                        <li key={j} className="flex items-baseline gap-2 text-[12.5px]">
                          <span className="font-medium text-[#2d2a45] truncate">{it.title}</span>
                          {it.sub && <span className="text-[#8a8a98] truncate">· {it.sub}</span>}
                          {it.at && <span className="ml-auto text-[#a8a8b6] shrink-0">{fmtDate(it.at, { day: 'numeric', month: 'short' })}</span>}
                        </li>))}
                      {g.count > g.items.length && <li className="text-[12px] text-[#9a9aa8]">+ {g.count - g.items.length} more</li>}
                    </ul>)}
                </button>))}
            </div>
          </div>))}
    </Page>
  );
}
