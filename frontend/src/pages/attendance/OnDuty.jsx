import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Plus, Trash2, Briefcase, Home as HomeIcon, MapPin, Clock, CalendarDays, CheckCircle, XCircle, Send, Info } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { useLocaleFormat, formatTime } from '../../utils/datetime';
import OnDutyModal from '../../components/requests/OnDutyModal';
import { Portal } from '../../components/celebrate/Celebrate';

const TYPE_LABEL = { client_visit: 'Client visit', work_from_home: 'Work from home' };
const TYPE_LOOK = {
  client_visit:   { icon: Briefcase, bg: '#e6f0fc', fg: '#2f6fc0', hint: 'Meetings or work at a client or partner site' },
  work_from_home: { icon: HomeIcon,  bg: '#e8f5ec', fg: '#2f8f4e', hint: 'A planned day or a few hours working remotely' },
};
const STAT = {
  pending:  { label: 'Submitted', fg: '#a06a0a', bg: '#fdf1d8', bar: '#e3a21a' },
  approved: { label: 'Approved',  fg: '#2f8f4e', bg: '#e8f5ec', bar: '#2f8f4e' },
  rejected: { label: 'Rejected',  fg: '#b84a4a', bg: '#fdeeee', bar: '#d64545' },
};
const monthLabel = d => d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
const iso = d => d.toLocaleDateString('en-CA');
const dShort = (v) => new Date(String(v).slice(0, 10) + 'T00:00:00');

// On Duty is work done away from the usual place of work — a client visit, or
// a day worked from home. It is not leave: the day is payable and counts as
// worked, which is why every attendance report has an On Duty column.
export default function OnDuty() {
  const { timeFormat } = useLocaleFormat();
  const [month, setMonth] = useState(() => { const d = new Date(); d.setDate(1); return d; });
  const [status, setStatus] = useState('all');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [formDate, setFormDate] = useState(null);
  const [formType, setFormType] = useState(null);
  const [confirmWithdraw, setConfirmWithdraw] = useState(null);
  const location = useLocation();
  const navigate = useNavigate();

  /* Arriving from Add Request on My Attendance: open the form on the day that
     was pressed. Cleared afterwards so a refresh does not reopen it. */
  useEffect(() => {
    if (!location.state?.openNew) return;
    setFormDate(location.state.date || null);
    setFormType(null);
    setFormOpen(true);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.state]); // eslint-disable-line react-hooks/exhaustive-deps

  const range = (() => {
    const start = new Date(month.getFullYear(), month.getMonth(), 1);
    const end = new Date(month.getFullYear(), month.getMonth() + 1, 0);
    return { from: iso(start), to: iso(end) };
  })();

  const load = () => {
    setLoading(true);
    api.get(`/on-duty/my?status=all&from=${range.from}&to=${range.to}`)
      .then(r => setRows(Array.isArray(r.data.data) ? r.data.data : []))
      .catch(err => toast.error(err.response?.data?.message || 'Failed to load on-duty requests'))
      .finally(() => setLoading(false));
  };
  useEffect(load, [range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const withdraw = async (id) => {
    try { await api.delete(`/on-duty/${id}`); toast.success('Request withdrawn'); load(); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not withdraw'); }
  };

  const stepMonth = n => setMonth(m => new Date(m.getFullYear(), m.getMonth() + n, 1));
  const shown = status === 'all' ? rows : rows.filter(r => r.status === status);
  const count = (k) => rows.filter(r => r.status === k).length;
  const dayCount = rows.filter(r => r.status === 'approved' && r.unit !== 'hours').reduce((n, r) => {
    const a = new Date(String(r.startDate).slice(0, 10)), b = new Date(String(r.endDate || r.startDate).slice(0, 10));
    return n + Math.max(1, Math.round((b - a) / 86400000) + 1);
  }, 0);
  const isThisMonth = (() => { const n = new Date(); return n.getMonth() === month.getMonth() && n.getFullYear() === month.getFullYear(); })();
  const open = (d, type) => { setFormDate(d || null); setFormType(type || null); setFormOpen(true); };

  // Which day of the visible month carries which request (first one wins).
  const dayMap = {};
  rows.forEach(r => {
    const a = dShort(r.startDate), b = dShort(r.endDate || r.startDate);
    for (let d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) { const k = iso(d); if (!dayMap[k]) dayMap[k] = r; }
  });
  const firstDow = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
  const daysIn = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const todayKey = iso(new Date());

  const strip = [
    { key: 'approved', label: 'Days on duty', value: dayCount, icon: MapPin, tone: '#2a2260', sub: 'approved full days' },
    { key: 'pending', label: 'Submitted', value: count('pending'), icon: Send, tone: STAT.pending.fg, sub: 'waiting for approval' },
    { key: 'approved', label: 'Approved', value: count('approved'), icon: CheckCircle, tone: STAT.approved.fg, sub: 'requests' },
    { key: 'rejected', label: 'Rejected', value: count('rejected'), icon: XCircle, tone: STAT.rejected.fg, sub: 'requests' },
  ];

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto min-w-0">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">On duty</h1>
          <p className="text-[12.5px] text-[#6b6b7b] mt-1.5">Working away from your desk? Client visits and approved WFH days count as worked and payable — not leave.</p>
        </div>
        <button onClick={() => open()} className="pro-btn is-primary !h-10 !px-4"><Plus size={15} /> Add on-duty request</button>
      </div>

      {/* Status strip = filter */}
      <section className="pro-card grid grid-cols-2 lg:grid-cols-4">
        {strip.map((s, i) => (
          <button key={s.label} onClick={() => setStatus(status === s.key && i !== 0 ? 'all' : s.key)} className={`pro-metric text-left ${i > 0 && status === s.key ? 'is-active' : ''}`}>
            <span className="flex items-center gap-2 text-[12.5px] text-[#6b6b7b]"><s.icon size={15} style={{ color: s.tone }} /> {s.label}</span>
            <span className="block text-[26px] font-semibold text-[#17113d] leading-none tabular-nums mt-2.5">{loading ? '–' : s.value}</span>
            <span className="block text-[11px] text-[#9a9aa8] mt-1.5">{s.sub} · {monthLabel(month)}</span>
          </button>
        ))}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
        {/* ── Requests ── */}
        <section className="pro-card overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 px-5 py-3.5 border-b border-[#efeff4]">
            <div className="flex items-center gap-1">
              <button onClick={() => stepMonth(-1)} aria-label="Previous month" className="pro-icon"><ChevronLeft size={15} /></button>
              <button onClick={() => stepMonth(1)} aria-label="Next month" className="pro-icon"><ChevronRight size={15} /></button>
            </div>
            <h2 className="text-[15px] font-semibold text-[#17113d]">{month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</h2>
            {!isThisMonth && <button onClick={() => setMonth(() => { const d = new Date(); d.setDate(1); return d; })} className="text-[12.5px] font-semibold text-[#2a2260] hover:underline">Back to this month</button>}
            <div className="ml-auto inline-flex rounded-lg bg-[#f1f1f6] p-0.5">
              {[['all', 'All', rows.length], ['pending', 'Submitted', count('pending')], ['approved', 'Approved', count('approved')], ['rejected', 'Rejected', count('rejected')]].map(([k, l, n]) => (
                <button key={k} onClick={() => setStatus(k)} className={`h-8 px-3 rounded-md text-[12.5px] font-medium inline-flex items-center gap-1.5 ${status === k ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>
                  {l}<span className="text-[11px] text-[#9a9aa8] tabular-nums">{n}</span>
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="p-5 space-y-3">{[0, 1, 2].map(i => <div key={i} className="h-16 rounded-xl bg-[#f4f4f8] animate-pulse" />)}</div>
          ) : shown.length === 0 ? (
            <div className="text-center py-12 px-6">
              <span className="w-14 h-14 mx-auto rounded-2xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center"><MapPin size={24} /></span>
              <p className="text-[15px] font-semibold text-[#17113d] mt-4">{status === 'all' ? `No on-duty requests in ${monthLabel(month)}` : `No ${STAT[status]?.label.toLowerCase()} requests in ${monthLabel(month)}`}</p>
              <p className="text-[12.5px] text-[#8a8a98] mt-1">Out at a client or working from home? Log it so the day counts as worked.</p>
              <div className="flex flex-wrap justify-center gap-2 mt-5">
                {Object.entries(TYPE_LOOK).map(([k, t]) => (
                  <button key={k} onClick={() => open(null, TYPE_LABEL[k])} className="pro-btn"><t.icon size={14} style={{ color: t.fg }} /> {TYPE_LABEL[k]}</button>
                ))}
              </div>
            </div>
          ) : (
            <ul>
              {shown.map(r => {
                const st = STAT[r.status] || STAT.pending;
                const look = TYPE_LOOK[r.requestType] || TYPE_LOOK.client_visit;
                const s0 = dShort(r.startDate), e0 = dShort(r.endDate || r.startDate);
                const multi = String(r.startDate).slice(0, 10) !== String(r.endDate || r.startDate).slice(0, 10);
                return (
                  <li key={r._id} className="rg-row pro-item group" style={{ boxShadow: `inset 3px 0 0 ${st.bar}` }}>
                    <span className="w-[52px] h-[56px] rounded-xl bg-[#f6f6f9] flex flex-col items-center justify-center flex-shrink-0">
                      <span className="text-[10.5px] font-semibold uppercase text-[#9a9aa8]">{s0.toLocaleDateString('en-US', { month: 'short' })}</span>
                      <span className="text-[19px] font-semibold text-[#17113d] leading-none mt-0.5">{s0.getDate()}</span>
                      <span className="text-[10px] text-[#9a9aa8] mt-0.5">{s0.toLocaleDateString('en-US', { weekday: 'short' })}</span>
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-2 text-[13.5px] font-semibold text-[#17113d]">
                        <span className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: look.bg, color: look.fg }}><look.icon size={14} /></span>
                        {TYPE_LABEL[r.requestType] || r.requestType}
                      </span>
                      <span className="flex flex-wrap items-center gap-2 mt-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#17113d] bg-[#f4f4f8] px-2.5 py-1 rounded-lg"><CalendarDays size={13} className="text-[#6b6b7b]" />
                          {multi ? `${s0.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${e0.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'Single day'}</span>
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#17113d] bg-[#f4f4f8] px-2.5 py-1 rounded-lg"><Clock size={13} className="text-[#6b6b7b]" />
                          {r.unit === 'hours' ? `${formatTime(r.startTime, timeFormat)} – ${formatTime(r.endTime, timeFormat)}` : 'Full day'}</span>
                      </span>
                      {r.reason && <span className="block text-[12.5px] text-[#6b6b7b] mt-1.5 truncate"><span className="text-[#9a9aa8]">Reason:</span> {r.reason}</span>}
                      {r.status === 'rejected' && r.rejectionReason && <span className="block text-[12.5px] text-[#b84a4a] mt-0.5 truncate">Rejected: {r.rejectionReason}</span>}
                    </span>
                    <span className="flex items-center gap-1.5 flex-shrink-0">
                      <span className="inline-flex items-center h-6 px-2.5 rounded-md text-[11.5px] font-semibold" style={{ color: st.fg, background: st.bg }}>{st.label}</span>
                      {r.status === 'pending' && (
                        <button onClick={() => setConfirmWithdraw(r)} title="Withdraw request" className="pro-btn is-sm hover:!text-[#b84a4a] hover:!border-[#f1c9c9]"><Trash2 size={13} /> Withdraw</button>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* ── Side rail ── */}
        <aside className="space-y-5 xl:sticky xl:top-4">
          {/* Request by type */}
          <section className="pro-card overflow-hidden">
            <div className="px-5 py-4 border-b border-[#efeff4]">
              <h2 className="text-[14px] font-semibold text-[#17113d]">Request on duty</h2>
              <p className="text-[12px] text-[#8a8a98] mt-0.5">Pick a type — the form opens ready</p>
            </div>
            <ul className="p-2">
              {Object.entries(TYPE_LOOK).map(([k, t]) => (
                <li key={k}>
                  <button onClick={() => open(null, TYPE_LABEL[k])} className="co-service group">
                    <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 transition-transform group-hover:scale-105" style={{ background: t.bg, color: t.fg }}><t.icon size={18} /></span>
                    <span className="flex-1 min-w-0 text-left">
                      <span className="block text-[13.5px] font-medium text-[#17113d]">{TYPE_LABEL[k]}</span>
                      <span className="block text-[11.5px] text-[#8a8a98] truncate">{t.hint}</span>
                    </span>
                    <Plus size={15} className="text-[#c4c4cf] group-hover:text-[#2a2260]" />
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {/* Mini month calendar */}
          <section className="pro-card p-4">
            <div className="flex items-center justify-between px-1">
              <p className="text-[13.5px] font-semibold text-[#17113d]">{month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</p>
              <div className="flex gap-1">
                <button onClick={() => stepMonth(-1)} aria-label="Previous month" className="pro-icon !w-7 !h-7"><ChevronLeft size={13} /></button>
                <button onClick={() => stepMonth(1)} aria-label="Next month" className="pro-icon !w-7 !h-7"><ChevronRight size={13} /></button>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-1 mt-3 text-center">
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="text-[10.5px] font-semibold text-[#9a9aa8] pb-1">{d}</span>)}
              {Array.from({ length: firstDow }).map((_, i) => <span key={`b${i}`} />)}
              {Array.from({ length: daysIn }, (_, i) => {
                const d = new Date(month.getFullYear(), month.getMonth(), i + 1);
                const k = iso(d);
                const r = dayMap[k];
                const st = r ? STAT[r.status] : null;
                return (
                  <button key={k} onClick={() => open(k)} title={r ? `${TYPE_LABEL[r.requestType] || 'On duty'} · ${st?.label}` : 'Request on duty for this day'}
                    className={`od-day ${k === todayKey ? 'is-today' : ''}`} style={st ? { background: st.bg, color: st.fg, fontWeight: 700 } : undefined}>
                    {i + 1}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 mt-3 px-1 text-[11px] text-[#6b6b7b]">
              {Object.values(STAT).map(s => <span key={s.label} className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded" style={{ background: s.bg, boxShadow: `inset 0 0 0 1.5px ${s.bar}` }} />{s.label}</span>)}
            </div>
            <p className="text-[11px] text-[#9a9aa8] mt-2 px-1">Click a day to request on duty for it.</p>
          </section>

          <section className="pro-card p-5">
            <p className="text-[13.5px] font-semibold text-[#17113d] inline-flex items-center gap-1.5"><Info size={14} className="text-[#2f6fc0]" /> Good to know</p>
            <ul className="mt-3 space-y-2 text-[12.5px] text-[#4a4a5a]">
              <li className="flex gap-2"><CheckCircle size={14} className="text-[#2f8f4e] flex-shrink-0 mt-px" /> Counts as a worked, payable day.</li>
              <li className="flex gap-2"><CheckCircle size={14} className="text-[#2f8f4e] flex-shrink-0 mt-px" /> Doesn't use your leave balance.</li>
              <li className="flex gap-2"><CheckCircle size={14} className="text-[#2f8f4e] flex-shrink-0 mt-px" /> Your manager approves it; you can withdraw while it's submitted.</li>
            </ul>
          </section>
        </aside>
      </div>

      {formOpen && (
        <OnDutyModal date={formDate} initialType={formType}
          onClose={() => setFormOpen(false)}
          onDone={() => { setFormOpen(false); load(); }} />
      )}

      {confirmWithdraw && (
        <Portal>
          <div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && setConfirmWithdraw(null)}>
            <div className="bd-modal w-full max-w-[400px] p-6">
              <span className="w-11 h-11 rounded-xl bg-[#fdeeee] text-[#b84a4a] flex items-center justify-center"><Trash2 size={20} /></span>
              <h3 className="text-[16px] font-semibold text-[#17113d] mt-4">Withdraw this request?</h3>
              <p className="text-[13px] text-[#6b6b7b] mt-1">Your <b className="text-[#17113d] font-medium">{TYPE_LABEL[confirmWithdraw.requestType] || 'on-duty'}</b> request for {dShort(confirmWithdraw.startDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} will be cancelled.</p>
              <div className="flex justify-end gap-2 mt-6">
                <button onClick={() => setConfirmWithdraw(null)} className="pro-btn">Keep it</button>
                <button onClick={() => { const r = confirmWithdraw; setConfirmWithdraw(null); withdraw(r._id); }} className="pro-btn !bg-[#b84a4a] !border-[#b84a4a] !text-white">Withdraw</button>
              </div>
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
}
