import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Inbox, CalendarDays, Home as HomeIcon } from 'lucide-react';
import api from '../../utils/api';
import { TYPES, PILL, toItem, MiniTrack, REQUEST_SOURCES } from '../requests/requestItems';

/* ─────────────────────────────────────────────────────────────────────────
 *  My recent requests — the last few things this person asked for, of any
 *  kind, with where each one stands. Same data and wording as My Requests.
 * ──────────────────────────────────────────────────────────────────────── */
export default function MyRequestsCard() {
  const navigate = useNavigate();
  const [items, setItems] = useState(null);

  useEffect(() => {
    let alive = true;
    const get = (url, k) => api.get(url).then(r => (r.data.data || []).map(x => toItem(k, x))).catch(() => []);
    Promise.all(REQUEST_SOURCES.map(([u, k]) => get(u, k)))
      .then(lists => alive && setItems(lists.flat().sort((a, b) => new Date(b.created || 0) - new Date(a.created || 0))));
    return () => { alive = false; };
  }, []);

  const waiting = (items || []).filter(i => i.status === 'pending').length;
  const rows = (items || []).slice(0, 4);

  return (
    <section className="hm-card hm-rise flex flex-col" style={{ '--d': '300ms' }}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="hm-head-icon"><Inbox size={18} /></span>
          <div>
            <h3 className="hm-title">My recent requests</h3>
            <p className="text-[12px] text-[#9a9aa8] mt-0.5">
              {items === null ? 'Loading…' : waiting ? `${waiting} waiting for a decision` : 'Nothing waiting on anyone'}
            </p>
          </div>
        </div>
        <button onClick={() => navigate('/requests')} className="hm-link">All <ArrowRight size={13} /></button>
      </div>

      <ul className="mt-3 -mx-2 flex-1">
        {items === null && [0, 1, 2].map(i => <li key={i} className="h-[52px] mx-2 my-1 rounded-xl sk" />)}
        {items && rows.length === 0 && (
          <li className="mx-2 mt-2 rounded-xl border border-dashed border-[#e2e1ec] p-4 text-center">
            <p className="text-[13px] text-[#6b6b7b]">You haven't raised any requests yet.</p>
            <div className="flex justify-center gap-2 mt-3">
              <button onClick={() => navigate('/leave-tracker/requests?apply=1')} className="hm-btn-mini"><CalendarDays size={13} /> Apply leave</button>
              <button onClick={() => navigate('/wfh')} className="hm-btn-mini"><HomeIcon size={13} /> Request WFH</button>
            </div>
          </li>
        )}
        {rows.map((it) => {
          const t = TYPES[it.kind] || TYPES.leave;
          const [label, cls] = PILL[it.status] || PILL.pending;
          return (
            <li key={`${it.kind}-${it.id}`}>
              <button onClick={() => navigate('/requests')} className="hm2-req w-full text-left">
                <span className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: t.bg, color: t.fg }}>
                  <t.icon size={16} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold text-[#17113d] truncate first-letter:uppercase">{it.title}</span>
                  <span className="block text-[11.5px] text-[#8a8a98] truncate">{it.when}{it.amount ? ` · ${it.amount}` : ''}</span>
                </span>
                <span className="flex flex-col items-end gap-1.5 flex-shrink-0">
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${cls}`}>{label}</span>
                  <MiniTrack it={it} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
