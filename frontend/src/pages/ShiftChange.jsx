import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { createPortal } from 'react-dom';
import { Plus, X, Clock, Check, XCircle, ArrowRight, Sun, Sunrise, Sunset, Moon, CalendarRange, Repeat, Layers, Users, Info } from 'lucide-react';
import { Portal } from '../components/celebrate/Celebrate';
import { useAuth } from '../context/AuthContext';
import api from '../utils/api';

// Shift Change Request — asking to move from one shift to another.
//
// Two kinds, because they are genuinely different questions. A temporary
// change covers a date range and goes through the roster, so exactly those
// days move and the standing shift is untouched. A permanent one changes the
// standing shift from a date onwards.
//
// It routes through the same approval chain as leave, so what happens next is
// configured under Manage Accounts → Approvals, not here.

const STATUS = {
  pending:   { label: 'Pending',   cls: 'bg-[#fdf4e3] text-[#a06a0a]', bar: '#e3a21a' },
  approved:  { label: 'Approved',  cls: 'bg-[#e9f6ee] text-[#1f7a3e]', bar: '#2f8f4e' },
  rejected:  { label: 'Rejected',  cls: 'bg-[#fdecec] text-[#c43b3b]', bar: '#d64545' },
  cancelled: { label: 'Cancelled', cls: 'bg-[#f1f1f5] text-[#6b6b7b]', bar: '#b4b4c0' },
};

/* A shift's mood, from when it starts. */
const shiftIcon = (start) => {
  const h = parseInt(String(start || '9').split(':')[0], 10);
  return h >= 20 || h < 5 ? Moon : h < 9 ? Sunrise : h < 13 ? Sun : Sunset;
};
const to12 = (t) => {
  if (!t) return '';
  const [h, m] = String(t).split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const hoursOf = (a, b) => {
  const [h1, m1] = String(a).split(':').map(Number), [h2, m2] = String(b).split(':').map(Number);
  const mins = ((h2 * 60 + m2) - (h1 * 60 + m1) + 1440) % 1440;
  return `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}`;
};

const input = 'w-full h-10 border border-[#e2e2ea] rounded-xl px-3 text-[14px] focus:outline-none focus:ring-2 focus:ring-[#ecebf3] focus:border-[#a9a5c4]';
const select = `${input} bg-white`;

const today = () => new Date().toISOString().slice(0, 10);
const fmt = d => (d ? new Date(d).toLocaleDateString('en-GB') : '—');

function Dialog({ options, initialShiftId = '', onClose, onSaved }) {
  const [form, setForm] = useState({
    changeType: 'temporary', toShiftId: initialShiftId, startDate: today(), endDate: today(), reason: '',
  });
  const [busy, setBusy] = useState(false);
  const set = patch => setForm(f => ({ ...f, ...patch }));
  const choices = options.shifts.filter(x => x.id !== options.current);

  const save = () => {
    setBusy(true);
    api.post('/shift-change', form)
      .then(() => { toast.success('Shift change requested'); onSaved(); onClose(); })
      .catch(err => toast.error(err.response?.data?.message || 'Could not submit'))
      .finally(() => setBusy(false));
  };

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-start justify-center bg-[#0e0a26]/45 backdrop-blur-[2px] px-4 py-10 overflow-y-auto"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-[0_40px_80px_-30px_rgba(14,10,38,.55)] w-full max-w-xl" style={{ animation: 'hm-rise .3s cubic-bezier(.2,.8,.2,1) both' }}>
        <div className="flex items-start justify-between px-6 pt-5 pb-4 border-b border-[#efeff4]">
          <div>
            <p className="text-[17px] font-semibold text-[#17113d]">Request a shift change</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-0.5">It goes to your approver. Your shift changes once approved.</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8a8a98] hover:bg-[#f4f4f8]"><X size={18} /></button>
        </div>

        <div className="px-6 py-5 space-y-5">
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[.1em] text-[#9a9aa8] mb-2.5">How long</p>
            <div className="grid grid-cols-2 gap-3">
              {[['temporary', CalendarRange, 'For a few days', 'Only the dates you pick move.'],
                ['permanent', Repeat, 'From now on', 'Your usual shift changes.']].map(([k, Icon, l, hint]) => (
                <button key={k} type="button" onClick={() => set({ changeType: k })}
                  className={`text-left rounded-xl p-3.5 border-2 transition-all ${form.changeType === k ? 'border-[#2a2260] bg-[#f4f4f8]' : 'border-[#ececf2] hover:border-[#cfcde0]'}`}>
                  <Icon size={17} className={form.changeType === k ? 'text-[#2a2260]' : 'text-[#9a9aa8]'} />
                  <span className="block text-[14px] font-semibold text-[#17113d] mt-2">{l}</span>
                  <span className="block text-[12px] text-[#8a8a98] mt-0.5">{hint}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[.1em] text-[#9a9aa8] mb-2.5">Move to <span className="text-red-500">*</span></p>
            {choices.length === 0 ? (
              <p className="text-[13px] text-[#a06a0a] bg-[#fdf4e3] rounded-xl px-3.5 py-2.5">There is no other shift you are eligible for.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                {choices.map(x => {
                  const Icon = shiftIcon(x.startTime);
                  const on = form.toShiftId === x.id;
                  return (
                    <button key={x.id} type="button" onClick={() => set({ toShiftId: x.id })}
                      className={`flex items-center gap-3 text-left rounded-xl p-3 border-2 transition-all ${on ? 'border-[#2a2260] bg-[#f4f4f8]' : 'border-[#ececf2] hover:border-[#cfcde0]'}`}>
                      <span className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: `${x.color || '#4F46E5'}1f`, color: x.color || '#4F46E5' }}><Icon size={17} /></span>
                      <span className="min-w-0">
                        <span className="block text-[13.5px] font-semibold text-[#17113d] truncate">{x.name}</span>
                        <span className="block text-[12px] text-[#8a8a98]">{to12(x.startTime)} – {to12(x.endTime)}</span>
                      </span>
                      {on && <Check size={16} className="ml-auto text-[#2a2260] flex-shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-semibold uppercase tracking-[.1em] text-[#9a9aa8] mb-2">{form.changeType === 'permanent' ? 'Starting' : 'From'} <span className="text-red-500">*</span></label>
              <input type="date" value={form.startDate} onChange={e => set({ startDate: e.target.value })} className={input} />
            </div>
            {form.changeType === 'temporary' && (
              <div>
                <label className="block text-[12px] font-semibold uppercase tracking-[.1em] text-[#9a9aa8] mb-2">To <span className="text-red-500">*</span></label>
                <input type="date" value={form.endDate} min={form.startDate} onChange={e => set({ endDate: e.target.value })} className={input} />
              </div>
            )}
          </div>

          <div>
            <label className="block text-[12px] font-semibold uppercase tracking-[.1em] text-[#9a9aa8] mb-2">Reason</label>
            <textarea rows={3} value={form.reason} onChange={e => set({ reason: e.target.value })} placeholder="e.g. Supporting the US client release this week"
              className="w-full border border-[#e2e2ea] rounded-xl px-3 py-2.5 text-[14px] focus:outline-none focus:ring-2 focus:ring-[#ecebf3] focus:border-[#a9a5c4]" />
          </div>
        </div>

        <div className="px-6 py-4 border-t border-[#efeff4] bg-[#fafafc] rounded-b-2xl flex items-center justify-end gap-2">
          <button onClick={onClose} className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-[#4a4a5a] hover:bg-[#f0f0f5]">Cancel</button>
          <button onClick={save}
            disabled={busy || !form.toShiftId || !form.startDate || (form.changeType === 'temporary' && !form.endDate)}
            className="h-10 px-5 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] disabled:opacity-40">
            {busy ? 'Submitting…' : 'Submit request'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/* ── 24-hour dial: the current shift as an arc, another one previewed over it ── */
// Empty means "no time", not midnight — Number('') is 0, which drew a whole-day arc for nobody.
const toMins = (t) => { if (!t) return null; const [h, m] = String(t).split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };
function DayDial({ cur, preview }) {
  const R = 78, C = 2 * Math.PI * R;
  const arc = (s) => {
    const a = toMins(s?.startTime), b = toMins(s?.endTime);
    if (a === null || b === null) return null;
    const len = (((b - a + 1440) % 1440) || 1440) / 1440 * C;
    return { dash: `${len} ${C - len}`, rot: (a / 1440) * 360 - 90 };
  };
  const c = arc(cur), p = arc(preview);
  const now = new Date(); const nowDeg = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 360;
  return (
    <div className="relative w-[200px] h-[200px] flex-shrink-0">
      <svg viewBox="0 0 200 200" className="w-full h-full">
        <circle cx="100" cy="100" r={R} fill="none" stroke="#f1f1f6" strokeWidth="16" />
        {Array.from({ length: 24 }).map((_, i) => (
          <line key={i} x1="100" y1={i % 6 ? 8 : 4} x2="100" y2={i % 6 ? 12 : 14} stroke={i % 6 ? '#e2e2ea' : '#b4b4c0'} strokeWidth={i % 6 ? 1 : 1.6} transform={`rotate(${i * 15} 100 100)`} />
        ))}
        {c && <circle cx="100" cy="100" r={R} fill="none" stroke={cur?.color || '#2a2260'} strokeWidth="16" strokeLinecap="round" strokeDasharray={c.dash} transform={`rotate(${c.rot} 100 100)`} className="sc-arc" opacity={p ? .35 : 1} />}
        {p && <circle cx="100" cy="100" r={R - 20} fill="none" stroke={preview?.color || '#4F46E5'} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(parseFloat(p.dash) * (R - 20)) / R} ${2 * Math.PI * (R - 20)}`} transform={`rotate(${p.rot} 100 100)`} className="sc-arc" />}
        <g transform={`rotate(${nowDeg} 100 100)`}><line x1="100" y1="100" x2="100" y2="30" stroke="#17113d" strokeWidth="2" strokeLinecap="round" /><circle cx="100" cy="30" r="3.5" fill="#17113d" /></g>
        <circle cx="100" cy="100" r="5" fill="#17113d" />
        {[['12 AM', 100, 30], ['6 AM', 170, 103], ['12 PM', 100, 178], ['6 PM', 30, 103]].map(([l, x, y]) => <text key={l} x={x} y={y} textAnchor="middle" fontSize="9" fill="#9a9aa8" fontWeight="600" className="sc-lbl">{l}</text>)}
      </svg>
    </div>
  );
}
const diffLabel = (a, b) => {
  const x = toMins(a?.startTime), y = toMins(b?.startTime);
  if (x === null || y === null) return '';
  let d = y - x; if (d > 720) d -= 1440; if (d < -720) d += 1440;
  if (!d) return 'Same start time';
  const h = Math.floor(Math.abs(d) / 60), m = Math.abs(d) % 60;
  return `Starts ${h ? `${h}h` : ''}${h && m ? ' ' : ''}${m ? `${m}m` : ''} ${d > 0 ? 'later' : 'earlier'}`;
};

export default function ShiftChange() {
  const [mine, setMine] = useState(null);
  const [pending, setPending] = useState([]);
  const [options, setOptions] = useState({ shifts: [] });
  const [adding, setAdding] = useState(false);
  const [preset, setPreset] = useState('');
  const [hover, setHover] = useState(null);
  const [filter, setFilter] = useState('all');
  const [rejecting, setRejecting] = useState(null);   // { id, name, reason }
  const [cancelling, setCancelling] = useState(null);
  const { user } = useAuth();
  const [tab, setTab] = useState('mine');

  const load = useCallback(() => {
    api.get('/shift-change/my').then(r => setMine(r.data.data || [])).catch(() => setMine([]));
    // Silently empty for anybody who is not an approver, which is most people.
    api.get('/shift-change/pending').then(r => setPending(r.data.data || [])).catch(() => setPending([]));
  }, []);

  useEffect(() => {
    load();
    api.get('/shift-change/options').then(r => setOptions(r.data.data)).catch(() => {});
  }, [load]);

  if (mine === null) {
    return <div className="flex justify-center py-16"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>;
  }

  const act = (id, action, rejectionReason = null) => {
    api.put(`/shift-change/${id}/action`, { action, rejectionReason })
      .then(r => { toast.success(r.data.message || 'Done'); load(); })
      .catch(err => toast.error(err.response?.data?.message || 'Could not act'));
  };
  const cancel = r => {
    api.delete(`/shift-change/${r.id}`)
      .then(res => { toast.success(res.data.message || 'Cancelled'); load(); })
      .catch(err => toast.error(err.response?.data?.message || 'Could not cancel'));
  };

  const range = r => (r.changeType === 'permanent' ? `From ${fmt(r.startDate)}` : `${fmt(r.startDate)} – ${fmt(r.endDate)}`);
  const open = (id = '') => { setPreset(id); setAdding(true); };
  const cur = options.shifts.find(x => x.id === options.current)
    || (user?.shift ? { name: user.shift.name, startTime: user.shift.start_time, endTime: user.shift.end_time, color: user.shift.color } : null);
  const others = options.shifts.filter(x => x.id !== options.current);
  const CurIcon = shiftIcon(cur?.startTime);
  const hovered = others.find(x => x.id === hover);
  const base = tab === 'mine' ? mine : pending;
  const rows = filter === 'all' ? base : base.filter(r => r.status === filter);
  const count = (s) => mine.filter(r => r.status === s).length;

  const strip = [
    { key: 'mine:all', label: 'My requests', value: mine.length, icon: Layers, tone: '#2a2260', on: tab === 'mine' && filter === 'all', go: () => { setTab('mine'); setFilter('all'); } },
    { key: 'mine:pending', label: 'Pending', value: count('pending'), icon: Clock, tone: '#a06a0a', on: tab === 'mine' && filter === 'pending', go: () => { setTab('mine'); setFilter('pending'); } },
    { key: 'mine:approved', label: 'Approved', value: count('approved'), icon: Check, tone: '#2f8f4e', on: tab === 'mine' && filter === 'approved', go: () => { setTab('mine'); setFilter('approved'); } },
    ...(pending.length ? [{ key: 'team', label: 'Awaiting my approval', value: pending.length, icon: Users, tone: '#2f6fc0', on: tab === 'pending', go: () => { setTab('pending'); setFilter('all'); } }] : []),
  ];

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto min-w-0">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Shift change</h1>
          <p className="text-[12.5px] text-[#6b6b7b] mt-1.5">Need different hours for a few days, or for good? Ask your approver — it applies automatically once approved.</p>
        </div>
        <button onClick={() => open()} className="pro-btn is-primary !h-10 !px-4"><Plus size={15} /> Request a change</button>
      </div>

      {/* ── Your shift on a 24-hour dial + the ones you can move to ── */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-5 items-stretch">
        <section className="pro-card p-6 flex flex-col sm:flex-row items-center gap-6">
          <DayDial cur={cur} preview={hovered} />
          <div className="min-w-0 flex-1">
            <p className="pro-label">{hovered ? 'Compare' : 'Your shift'}</p>
            <div className="flex items-center gap-3 mt-2">
              <span className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: `${cur?.color || '#2a2260'}1f`, color: cur?.color || '#2a2260' }}><CurIcon size={20} /></span>
              <div className="min-w-0">
                <p className="text-[19px] font-semibold text-[#17113d] leading-tight truncate">{cur?.name || 'No shift assigned'}</p>
                {cur?.startTime ? <p className="text-[13px] text-[#6b6b7b] mt-0.5">{to12(cur.startTime)} – {to12(cur.endTime)} · {hoursOf(cur.startTime, cur.endTime)}</p>
                  : <p className="text-[12.5px] text-[#9a9aa8] mt-0.5">Ask HR to assign one, or request a shift on the right.</p>}
              </div>
            </div>
            {hovered ? (
              <div className="mt-4 p-3.5 rounded-xl border border-[#ececf2] bg-[#fafafc] sc-swap">
                <p className="text-[13px] font-semibold text-[#17113d] inline-flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ background: hovered.color || '#4F46E5' }} />{hovered.name}</p>
                <p className="text-[12.5px] text-[#6b6b7b] mt-0.5">{to12(hovered.startTime)} – {to12(hovered.endTime)} · {hoursOf(hovered.startTime, hovered.endTime)}</p>
                {cur?.startTime && <p className="text-[12px] font-semibold text-[#2a2260] mt-1.5">{diffLabel(cur, hovered)}</p>}
              </div>
            ) : (
              <p className="text-[12px] text-[#9a9aa8] mt-4 inline-flex items-start gap-1.5"><Info size={13} className="flex-shrink-0 mt-px" /> The dial is your day. Hover a shift on the right to see how it compares.</p>
            )}
          </div>
        </section>

        <section className="pro-card overflow-hidden">
          <div className="px-5 py-4 border-b border-[#efeff4]">
            <h2 className="text-[14px] font-semibold text-[#17113d]">Shifts you can move to</h2>
            <p className="text-[12px] text-[#8a8a98] mt-0.5">Pick one to start a request</p>
          </div>
          {others.length === 0 ? (
            <p className="p-6 text-[12.5px] text-[#8a8a98]">There is no other shift you are eligible for right now.</p>
          ) : (
            <ul className="p-2 grid grid-cols-1 sm:grid-cols-2 gap-1">
              {others.map(x => {
                const Icon = shiftIcon(x.startTime);
                return (
                  <li key={x.id}>
                    <button onClick={() => open(x.id)} onMouseEnter={() => setHover(x.id)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(x.id)} onBlur={() => setHover(null)} className="co-service group">
                      <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 transition-transform group-hover:scale-105" style={{ background: `${x.color || '#4F46E5'}1f`, color: x.color || '#4F46E5' }}><Icon size={18} /></span>
                      <span className="flex-1 min-w-0 text-left">
                        <span className="block text-[13.5px] font-medium text-[#17113d] truncate">{x.name}</span>
                        <span className="block text-[12px] text-[#8a8a98]">{to12(x.startTime)} – {to12(x.endTime)}</span>
                      </span>
                      <ArrowRight size={15} className="text-[#d0d0da] group-hover:text-[#2a2260] group-hover:translate-x-0.5 transition-all" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Status strip = filter */}
      <section className={`pro-card grid grid-cols-2 ${strip.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        {strip.map(s => (
          <button key={s.key} onClick={s.go} className={`pro-metric text-left ${s.on ? 'is-active' : ''}`}>
            <span className="flex items-center gap-2 text-[12.5px] text-[#6b6b7b]"><s.icon size={15} style={{ color: s.tone }} /> {s.label}</span>
            <span className="block text-[24px] font-semibold leading-none tabular-nums mt-2.5" style={{ color: s.key === 'team' ? s.tone : '#17113d' }}>{s.value}</span>
          </button>
        ))}
      </section>

      {/* ── Requests ── */}
      <section className="pro-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 px-5 py-3.5 border-b border-[#efeff4]">
          <div className="mr-auto">
            <h2 className="text-[15px] font-semibold text-[#17113d]">{tab === 'mine' ? 'My requests' : 'Awaiting my approval'}</h2>
            <p className="text-[12.5px] text-[#8a8a98] mt-0.5">{rows.length} {rows.length === 1 ? 'request' : 'requests'}{filter !== 'all' ? ` · ${filter}` : ''}</p>
          </div>
          <div className="inline-flex rounded-lg bg-[#f1f1f6] p-0.5">
            {['all', 'pending', 'approved', 'rejected'].map(f => (
              <button key={f} onClick={() => setFilter(f)} className={`h-8 px-3 rounded-md text-[12.5px] font-medium capitalize ${filter === f ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>{f}</button>
            ))}
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="text-center py-12 px-6">
            <span className="w-14 h-14 mx-auto rounded-2xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center"><Clock size={24} /></span>
            <p className="text-[15px] font-semibold text-[#17113d] mt-4">{tab === 'mine' ? (filter === 'all' ? 'No shift change requests yet' : `No ${filter} requests`) : 'Nothing is waiting for your approval'}</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-1">{tab === 'mine' ? 'Pick a shift above to ask for a change — for a few days or for good.' : 'Requests from your team will show up here.'}</p>
          </div>
        ) : (
          <ul>
            {rows.map(r => {
              const st = STATUS[r.status] || STATUS.pending;
              return (
                <li key={r.id} className="rg-row pro-item" style={{ boxShadow: `inset 3px 0 0 ${st.bar}` }}>
                  <span className="flex-1 min-w-0">
                    {tab === 'pending' && <span className="block text-[13.5px] font-semibold text-[#17113d] mb-1">{r.employeeName} <span className="text-[11px] font-semibold text-[#6b6b7b] bg-[#f1f1f5] px-1.5 py-0.5 rounded ml-1 font-mono">{r.employeeCode}</span></span>}
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-[12.5px] font-medium text-[#6b6b7b] bg-[#f4f4f8] px-2.5 py-1 rounded-lg">{r.fromShift || 'No shift'}</span>
                      <ArrowRight size={15} className="text-[#b4b4c0]" />
                      <span className="text-[12.5px] font-semibold text-[#17113d] px-2.5 py-1 rounded-lg inline-flex items-center gap-1.5" style={{ background: `${r.toColor || '#4F46E5'}1a` }}>
                        <span className="w-2 h-2 rounded-full" style={{ background: r.toColor || '#4F46E5' }} /> {r.toShift}
                      </span>
                      <span className="text-[11.5px] font-semibold text-[#2a2260] bg-[#ecebf3] px-2 py-0.5 rounded-md inline-flex items-center gap-1">{r.changeType === 'permanent' ? <><Repeat size={11} /> From now on</> : <><CalendarRange size={11} /> Few days</>}</span>
                    </span>
                    <span className="block text-[12.5px] text-[#4a4a5a] mt-1.5">{range(r)}{r.reason ? <span className="text-[#8a8a98]"> · {r.reason}</span> : null}</span>
                    {r.appliedNote && <span className="block text-[12px] text-[#2f8f4e] mt-0.5">{r.appliedNote}</span>}
                    {r.rejectionReason && <span className="block text-[12px] text-[#b84a4a] mt-0.5">Rejected: {r.rejectionReason}</span>}
                  </span>
                  <span className="flex items-center gap-1.5 flex-shrink-0">
                    <span className={`text-[11.5px] font-semibold px-2.5 h-6 inline-flex items-center rounded-md ${st.cls}`}>{st.label}</span>
                    {tab === 'pending' ? (
                      <>
                        <button onClick={() => act(r.id, 'approved')} className="pro-btn is-sm !bg-[#2f8f4e] !border-[#2f8f4e] !text-white hover:!bg-[#277a42]"><Check size={13} /> Approve</button>
                        <button onClick={() => setRejecting({ id: r.id, name: r.employeeName, reason: '' })} title="Reject" className="pro-icon hover:!text-[#b84a4a] hover:!border-[#f1c9c9]"><XCircle size={14} /></button>
                      </>
                    ) : ['pending', 'approved'].includes(r.status) && (
                      <button onClick={() => setCancelling(r)} className="pro-btn is-sm">Cancel</button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {adding && <Dialog options={options} initialShiftId={preset} onClose={() => setAdding(false)} onSaved={load} />}

      {rejecting && (
        <Portal>
          <div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && setRejecting(null)}>
            <div className="bd-modal w-full max-w-[420px] p-6">
              <span className="w-11 h-11 rounded-xl bg-[#fdeeee] text-[#b84a4a] flex items-center justify-center"><XCircle size={20} /></span>
              <h3 className="text-[16px] font-semibold text-[#17113d] mt-4">Reject {rejecting.name ? `${rejecting.name}'s` : 'this'} shift change?</h3>
              <textarea autoFocus rows={3} value={rejecting.reason} onChange={e => setRejecting(x => ({ ...x, reason: e.target.value }))} placeholder="Reason (shown to the employee)"
                className="bd-textarea w-full mt-3 px-3 py-2.5 text-[13.5px] resize-none" />
              <div className="flex justify-end gap-2 mt-5">
                <button onClick={() => setRejecting(null)} className="pro-btn">Cancel</button>
                <button onClick={() => { const r = rejecting; setRejecting(null); act(r.id, 'rejected', r.reason.trim() || null); }} className="pro-btn !bg-[#b84a4a] !border-[#b84a4a] !text-white">Reject</button>
              </div>
            </div>
          </div>
        </Portal>
      )}

      {cancelling && (
        <Portal>
          <div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && setCancelling(null)}>
            <div className="bd-modal w-full max-w-[400px] p-6">
              <span className="w-11 h-11 rounded-xl bg-[#fdeeee] text-[#b84a4a] flex items-center justify-center"><X size={20} /></span>
              <h3 className="text-[16px] font-semibold text-[#17113d] mt-4">Cancel this request?</h3>
              <p className="text-[13px] text-[#6b6b7b] mt-1">Your move to <b className="text-[#17113d] font-medium">{cancelling.toShift}</b> ({range(cancelling)}) will be withdrawn.</p>
              <div className="flex justify-end gap-2 mt-6">
                <button onClick={() => setCancelling(null)} className="pro-btn">Keep it</button>
                <button onClick={() => { const r = cancelling; setCancelling(null); cancel(r); }} className="pro-btn !bg-[#b84a4a] !border-[#b84a4a] !text-white">Cancel request</button>
              </div>
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
}
