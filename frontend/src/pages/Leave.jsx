import React, { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { Plus, X, Calendar, Eye, Pencil, Check, Clock, Sun, Star, ClipboardList, KeyRound, HeartPulse, Briefcase, Inbox, Search, Ban, CheckCircle2, XCircle, Sparkles } from 'lucide-react';
import CountUp from '../components/home/CountUp';
import './leave/LeaveRequests.css';
import api from '../utils/api';
import { useSearchParams } from 'react-router-dom';
import { confirmCancel, cancellationRules } from '../utils/cancelLeave';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import LeaveDetailModal from '../components/LeaveDetailModal';
import CancelPartDialog from '../components/CancelPartDialog';
import CompOffDetailModal from '../components/CompOffDetailModal';
import ApplyLeaveModal from '../components/requests/ApplyLeaveModal';
import { formatHoursDuration } from '../utils/datetime';

const STATUS_STYLE = {
  pending: 'bg-amber-100 text-amber-700',
  approved: 'bg-emerald-100 text-emerald-700',
  rejected: 'bg-red-100 text-red-700',
  cancelled: 'bg-slate-100 text-slate-500'
};
const LEAVE_TYPES = ['casual', 'comp_off', 'unpaid', 'permission'];

// "09:30:00" -> "9:30 AM" — the reference's own clock format, read more
// easily at a glance than the raw 24-hour "09:30" this used to show.
function fmtClock(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  if (!m) return '';
  let h = Number(m[1]);
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m[2]} ${ampm}`;
}
const LEAVE_TYPE_LABELS = {
  casual: 'Casual Leave',
  comp_off: 'Compensatory Off',
  unpaid: 'Leave Without Pay',
  permission: 'Permission'
};
// Bug #24 fix: parse date-only strings as LOCAL time to avoid off-by-one in IST
function parseLocalDate(dateStr) {
  if (!dateStr) return null;
  if (typeof dateStr !== 'string' || dateStr.includes('T')) return new Date(dateStr);
  return new Date(dateStr + 'T00:00:00');
}

export default function Leave() {
  const { user } = useAuth();
  const [leaves, setLeaves] = useState([]);
  const [balance, setBalance] = useState(null);
  const [balanceCards, setBalanceCards] = useState(null);  // raw cards for the detail modal's balance panel
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [applyPre, setApplyPre] = useState(null);
  // ?apply=1 (from the Quick actions menu) opens the form straight away.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (params.get('apply') === '1') {
      // ?date= / ?optional=1 come from a restricted holiday's "Take this day off".
      const d = params.get('date');
      setApplyPre(d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? { date: d, optional: params.get('optional') === '1' } : null);
      setModal(true);
      setParams(prev => { const n = new URLSearchParams(prev); ['apply', 'date', 'optional'].forEach(k => n.delete(k)); return n; }, { replace: true });
    }
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
  const [detailLeave, setDetailLeave] = useState(null);
  const [editingLeave, setEditingLeave] = useState(null);
  const [partLeave, setPartLeave] = useState(null);
  // Whether a reason is required is a setting, and the dialog needs to know
  // before the user types rather than after the server refuses.
  const [cancelRules, setCancelRules] = useState({});
  useEffect(() => { cancellationRules().then(setCancelRules).catch(() => {}); }, []);
  const [compOffs, setCompOffs] = useState([]);
  const [viewCompOff, setViewCompOff] = useState(null);

  const load = () => {
    setLoading(true);
    Promise.all([
      api.get('/leaves/my'),
      api.get('/leaves/balance'),
      api.get('/comp-off/my'),
    ]).then(([l, b, co]) => {
      setLeaves(l.data.data || []);
      setCompOffs(co.data.data || []);
      const cards = b.data.data || [];
      setBalanceCards(cards);
      const balMap = {};
      cards.forEach(c => { balMap[c.code] = c.available; });
      setBalance(balMap);
    }).catch(err => toast.error(err.response?.data?.message || 'Failed to load leave data')).finally(() => setLoading(false));
  };

  useEffect(load, []);

  const handleCancel = async (id) => {
    const { ok, reason, empty } = await confirmCancel('Cancel this leave request?');
    if (empty) return toast.error('A reason for cancelling is required');
    if (!ok) return;
    try { await api.delete(`/leaves/${id}`, { data: { reason } }); toast.success('Leave cancelled'); load(); }
    catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
  };

  const [filter, setFilter] = useState('all');

  const LOOK = {
    casual: { icon: Sun, fg: '#d97a1a', bg: '#fdf1e4', label: 'Casual Leave' },
    sick: { icon: HeartPulse, fg: '#d64545', bg: '#fdecec', label: 'Sick Leave' },
    earned: { icon: Briefcase, fg: '#2563c9', bg: '#e8f1fd', label: 'Earned Leave' },
    comp_off: { icon: Star, fg: '#1f8f7a', bg: '#e6f6f3', label: 'Compensatory Off' },
    permission: { icon: KeyRound, fg: '#6a48c9', bg: '#f1edfc', label: 'Permission' },
    unpaid: { icon: ClipboardList, fg: '#6b6b7b', bg: '#f1f1f5', label: 'Leave Without Pay' },
  };
  const STAT = {
    pending:   { label: 'Pending',   cls: 'bg-[#fdf4e3] text-[#a06a0a]', dot: '#e3a21a' },
    approved:  { label: 'Approved',  cls: 'bg-[#e9f6ee] text-[#1f7a3e]', dot: '#2f8f4e' },
    rejected:  { label: 'Rejected',  cls: 'bg-[#fdecec] text-[#c43b3b]', dot: '#d64545' },
    cancelled: { label: 'Cancelled', cls: 'bg-[#f1f1f5] text-[#6b6b7b]', dot: '#b4b4c0' },
  };
  const D = (v) => parseLocalDate(typeof v === 'string' ? v.slice(0, 10) : v);
  const shortDate = (v) => D(v)?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

  // One list: leaves and comp-off credits, newest first.
  const items = [
    ...leaves.map(l => ({ kind: 'leave', id: l._id, raw: l, status: l.status, type: l.leaveType, start: l.startDate, end: l.endDate,
      amount: l.leaveType === 'permission'
        ? (l.startTime && l.endTime ? `${fmtClock(l.startTime)} – ${fmtClock(l.endTime)}` : l.hours ? formatHoursDuration(l.hours) : 'Hours')
        : `${+l.totalDays} day${+l.totalDays === 1 ? '' : 's'}${l.isHalfDay && l.halfDayType ? ` · ${l.halfDayType === 'second_half' ? 'afternoon' : 'morning'}` : ''}`,
      note: l.reason, rejection: l.rejectionReason, applied: l.createdAt })),
    ...compOffs.map(c => ({ kind: 'compoff', id: c._id, raw: c, status: c.status, type: 'comp_off', start: c.compOffDate || c.workedDate, end: c.compOffDate || c.workedDate,
      amount: `${+c.daysEarned} day${+c.daysEarned === 1 ? '' : 's'} earned`,
      note: c.workedDate ? `Worked on ${D(c.workedDate)?.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}` : '',
      rejection: c.rejectionReason, applied: c.createdAt })),
  ].sort((x, y) => new Date(y.start) - new Date(x.start));

  const count = (st) => items.filter(i => i.status === st).length;
  const pending = items.filter(i => i.status === 'pending');
  const shown = filter === 'all' ? items : items.filter(i => i.status === filter);
  const months = [];
  shown.forEach(i => {
    const key = D(i.start)?.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) || 'Undated';
    const g = months.find(m => m.key === key);
    g ? g.rows.push(i) : months.push({ key, rows: [i] });
  });

  const open = (i) => (i.kind === 'leave' ? setDetailLeave(i.raw) : setViewCompOff(i.raw));
  const Tile = ({ v }) => {
    const d = D(v);
    return (
      <span className="w-[46px] h-[50px] rounded-xl bg-[#f6f6f9] flex flex-col items-center justify-center flex-shrink-0">
        <span className="text-[10px] font-semibold uppercase text-[#9a9aa8]">{d?.toLocaleDateString('en-US', { month: 'short' })}</span>
        <span className="text-[17px] font-semibold text-[#17113d] leading-none mt-0.5">{d?.getDate()}</span>
      </span>
    );
  };

  // Where a request is in its journey.
  const Tracker = ({ status }) => {
    const steps = ['Submitted', 'Manager review', status === 'rejected' ? 'Rejected' : 'Approved'];
    const at = status === 'pending' ? 1 : 2;
    return (
      <div className="flex items-center gap-2">
        {steps.map((st, i) => {
          const done = i < at || (i === 2 && status !== 'pending');
          const current = i === at && status === 'pending';
          const bad = i === 2 && status === 'rejected';
          return (
            <React.Fragment key={st}>
              <span className="flex items-center gap-1.5">
                <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold
                  ${bad ? 'bg-[#d64545] text-white' : done ? 'bg-[#2f8f4e] text-white' : current ? 'bg-[#fdf4e3] text-[#a06a0a] ring-2 ring-[#e3a21a]' : 'bg-[#f1f1f5] text-[#b4b4c0]'}`}>
                  {bad ? <X size={11} strokeWidth={3} /> : done ? <Check size={11} strokeWidth={3} /> : current ? <Clock size={11} strokeWidth={2.5} /> : i + 1}
                </span>
                <span className={`text-[11.5px] font-medium whitespace-nowrap ${current ? 'text-[#a06a0a]' : done ? 'text-[#17113d]' : 'text-[#a3a3b0]'}`}>{st}</span>
              </span>
              {i < steps.length - 1 && <span className={`flex-1 min-w-[16px] h-[2px] rounded-full ${i < at ? 'bg-[#2f8f4e]' : 'bg-[#ececf2]'}`} />}
            </React.Fragment>
          );
        })}
      </div>
    );
  };

  /* ── balances: one card per type, ring = what is left ── */
  const bal = (code) => (balanceCards || []).find(c => c.code === code) || {};
  const balCards = [
    { code: 'casual', left: bal('casual').available, total: bal('casual').granted, unit: 'days', sub: `${bal('casual').booked ?? 0} used of ${bal('casual').granted ?? '—'}` },
    { code: 'permission', left: bal('permission').available, total: bal('permission').monthlyLimit, unit: 'h', sub: `this month · ${bal('permission').bookedYear ?? 0}h used this year` },
    { code: 'comp_off', left: bal('comp_off').available, total: Math.max(1, (bal('comp_off').available || 0) + (bal('comp_off').booked || 0)), unit: 'days', sub: `${bal('comp_off').booked ?? 0} used · earn by working off-days` },
    { code: 'unpaid', left: bal('unpaid').booked, total: null, unit: 'days', sub: 'taken this year', taken: true },
  ];
  const yearTaken = LEAVE_TYPES.filter(t => t !== 'permission').map(t => ({
    t, n: leaves.filter(l => l.leaveType === t && l.status === 'approved').reduce((s, l) => s + (+l.totalDays || 0), 0),
  }));
  const yearTotal = yearTaken.reduce((s, x) => s + x.n, 0);

  const [q, setQ] = useState('');
  const [typeF, setTypeF] = useState('all');
  const tabRefs = useRef({});
  const [ind, setInd] = useState({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const el = tabRefs.current[filter];
    if (el) setInd({ left: el.offsetLeft, width: el.offsetWidth });
  }, [filter, loading, items.length]);

  const ql = q.trim().toLowerCase();
  const listed = shown.filter(i => (typeF === 'all' || i.type === typeF)
    && (!ql || `${(LOOK[i.type] || LOOK.unpaid).label} ${i.note || ''} ${i.amount}`.toLowerCase().includes(ql)));
  const groups = [];
  listed.forEach(i => {
    const key = D(i.start)?.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) || 'Undated';
    const g = groups.find(m => m.key === key);
    g ? g.rows.push(i) : groups.push({ key, rows: [i] });
  });
  const ST_ICON = { pending: Clock, approved: CheckCircle2, rejected: XCircle, cancelled: Ban };
  const range = (i) => {
    const s = D(i.start); const e = D(i.end);
    if (!e || String(i.end).slice(0, 10) === String(i.start).slice(0, 10)) return s?.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    return `${shortDate(i.start)} → ${shortDate(i.end)}`;
  };
  let rowIdx = 0;

  return (
    <div className="lr-page">
      {/* ── Header ── */}
      <div className="lr-head">
        <div>
          <p className="lr-eyebrow"><Calendar size={13} /> Leave</p>
          <h1>My requests</h1>
          <p className="lr-sub">Every leave, permission and comp-off you’ve asked for — and where it is.</p>
        </div>
        <button onClick={() => setModal(true)} className="lr-apply"><span><Plus size={15} /></span> Apply leave</button>
      </div>

      {/* ── Balances ── */}
      <div className="lr-bal">
        {balCards.map((b, i) => {
          const L = LOOK[b.code];
          const pct = b.taken ? 0 : b.total ? Math.max(0, Math.min(100, ((b.left || 0) / b.total) * 100)) : 0;
          return (
            <button key={b.code} type="button" onClick={() => { setTypeF(t => t === b.code ? 'all' : b.code); }}
              className={`lr-bal-card ${typeF === b.code ? 'is-on' : ''}`} style={{ '--c': L.fg, '--s': L.bg, '--i': i }}>
              <span className="lr-ring" style={{ '--p': pct }}>
                <svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="18" className="bg" /><circle cx="22" cy="22" r="18" className="fg" style={{ strokeDashoffset: 113.1 - (113.1 * pct) / 100 }} /></svg>
                <L.icon size={15} />
              </span>
              <span className="min-w-0 flex-1 text-left">
                <small>{L.label}</small>
                <b><CountUp value={Number(b.left) || 0} decimals={String(b.left).includes('.') ? 1 : 0} /><em>{b.unit === 'h' ? 'h' : ` ${b.unit}`} {b.taken ? 'taken' : 'left'}</em></b>
                <i>{b.sub}</i>
              </span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="lr-card lr-skel">{[0, 1, 2, 3].map(i => <span key={i} style={{ '--i': i }} />)}</div>
      ) : items.length === 0 ? (
        <div className="lr-card lr-empty">
          <span className="lr-empty-art"><Inbox size={28} /><i /><i /></span>
          <b>No requests yet</b>
          <p>When you apply for leave it shows up here, with its approval status.</p>
          <button onClick={() => setModal(true)} className="lr-apply"><span><Plus size={15} /></span> Apply leave</button>
        </div>
      ) : (
        <div className="lr-body">
          <div className="min-w-0">
            {/* ── Waiting for approval ── */}
            {pending.length > 0 && (
              <section className="lr-pending">
                <p className="lr-h"><span className="lr-live" />Waiting for approval · {pending.length}</p>
                <div className="lr-pending-grid">
                  {pending.map((i, k) => {
                    const L = LOOK[i.type] || LOOK.unpaid;
                    return (
                      <div key={i.id} className="lr-pcard" style={{ '--c': L.fg, '--s': L.bg, '--i': k }}>
                        <div className="flex items-start gap-3">
                          <span className="lr-ico"><L.icon size={17} /></span>
                          <div className="flex-1 min-w-0">
                            <p className="lr-pt">{L.label}</p>
                            <p className="lr-pd">{range(i)} · {i.amount}</p>
                            {i.note && <p className="lr-pn">{i.note}</p>}
                          </div>
                          {i.applied && <span className="lr-sent">Sent {D(i.applied)?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>}
                        </div>
                        <div className="lr-track"><Tracker status="pending" /></div>
                        <div className="lr-pact">
                          <button onClick={() => open(i)}><Eye size={13} /> Details</button>
                          {i.kind === 'leave' && <button onClick={() => setEditingLeave(i.raw)}><Pencil size={12} /> Edit</button>}
                          {i.kind === 'leave' && <button onClick={() => handleCancel(i.id)} className="is-bad"><X size={13} /> Withdraw</button>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* ── All requests ── */}
            <section className="lr-card">
              <div className="lr-bar">
                <div className="lr-tabs">
                  <span className="lr-tab-ind" style={{ transform: `translateX(${ind.left}px)`, width: ind.width }} />
                  {[['all', 'All', items.length], ['pending', 'Pending', count('pending')], ['approved', 'Approved', count('approved')], ['rejected', 'Rejected', count('rejected')], ['cancelled', 'Cancelled', count('cancelled')]].map(([k, l, n]) => (
                    <button key={k} ref={el => { tabRefs.current[k] = el; }} onClick={() => setFilter(k)} className={filter === k ? 'is-on' : ''}>
                      {l}<span>{n}</span>
                    </button>
                  ))}
                </div>
                <label className="lr-search">
                  <Search size={14} />
                  <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search reason or type" />
                  {q && <button onClick={() => setQ('')} aria-label="Clear"><X size={12} /></button>}
                </label>
              </div>
              {typeF !== 'all' && (
                <div className="lr-ftag" style={{ '--c': LOOK[typeF].fg, '--s': LOOK[typeF].bg }}>
                  Showing <b>{LOOK[typeF].label}</b> only <button onClick={() => setTypeF('all')}><X size={12} /></button>
                </div>
              )}

              {groups.length === 0 ? (
                <div className="lr-none"><Search size={20} /><p>Nothing matches{q ? ` “${q}”` : ''}.</p></div>
              ) : groups.map(m => (
                <div key={m.key} className="lr-month">
                  <p className="lr-mh"><span>{m.key}</span><i>{m.rows.length} request{m.rows.length === 1 ? '' : 's'}</i></p>
                  <ul className="lr-list">
                    {m.rows.map(i => {
                      const L = LOOK[i.type] || LOOK.unpaid;
                      const st = STAT[i.status] || STAT.pending;
                      const SI = ST_ICON[i.status] || Clock;
                      const canCancel = i.kind === 'leave' && ['pending', 'approved'].includes(i.status);
                      const d = D(i.start);
                      return (
                        <li key={i.id} className={`lr-row st-${i.status}`} style={{ '--c': L.fg, '--s': L.bg, '--sc': st.dot, '--i': Math.min(rowIdx++, 14) }} onClick={() => open(i)}>
                          <span className="lr-date"><small>{d?.toLocaleDateString('en-US', { month: 'short' })}</small><b>{d?.getDate()}</b><em>{d?.toLocaleDateString('en-GB', { weekday: 'short' })}</em></span>
                          <span className="lr-ico"><L.icon size={16} /></span>
                          <span className="lr-main">
                            <span className="lr-t"><b>{L.label}</b><em>{i.amount}</em></span>
                            <span className="lr-r">{range(i)}{i.applied ? ` · applied ${D(i.applied)?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}</span>
                            {i.note && <span className="lr-note" title={i.note}>“{i.note}”</span>}
                            {i.rejection && <span className="lr-rej"><XCircle size={12} /> {i.rejection}</span>}
                          </span>
                          <span className="lr-status"><SI size={13} />{st.label}</span>
                          <span className="lr-acts" onClick={e => e.stopPropagation()}>
                            <button onClick={() => open(i)} title="Details" aria-label="Details"><Eye size={14} /></button>
                            {canCancel && <button onClick={() => handleCancel(i.id)} className="is-bad" title="Cancel" aria-label="Cancel"><X size={14} /></button>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </section>
          </div>

          {/* ── Side: this year ── */}
          <aside className="lr-side">
            <div className="lr-card lr-year">
              <p className="lr-h">Taken this year</p>
              <p className="lr-big"><CountUp value={yearTotal} decimals={yearTotal % 1 ? 1 : 0} /><span> days</span></p>
              <div className="lr-stack">
                {yearTaken.filter(x => x.n > 0).map((x, k) => <i key={x.t} title={`${LOOK[x.t].label}: ${x.n}`} style={{ flexGrow: x.n, background: LOOK[x.t].fg, '--i': k }} />)}
                {yearTotal === 0 && <i style={{ flexGrow: 1, background: '#ececf2' }} />}
              </div>
              <ul className="lr-legend">
                {yearTaken.map(x => (
                  <li key={x.t}><i style={{ background: LOOK[x.t].fg }} />{LOOK[x.t].label}<b>{x.n}</b></li>
                ))}
              </ul>
            </div>
            <div className="lr-card lr-stats">
              {[['approved', CheckCircle2], ['pending', Clock], ['rejected', XCircle], ['cancelled', Ban]].map(([k, Ic], n) => (
                <button key={k} onClick={() => setFilter(f => f === k ? 'all' : k)} className={filter === k ? 'is-on' : ''} style={{ '--c': STAT[k].dot, '--i': n }}>
                  <Ic size={15} /><span>{STAT[k].label}</span><b><CountUp value={count(k)} /></b>
                </button>
              ))}
            </div>
            <div className="lr-card lr-tip">
              <Sparkles size={15} />
              <p><b>Tip:</b> click a balance card above to see only that kind of request. Click any row for its full details.</p>
            </div>
          </aside>
        </div>
      )}

      {modal && (
        <ApplyLeaveModal
          mode="leave"
          date={applyPre?.date}
          preferOptional={!!applyPre?.optional}
          onClose={() => setModal(false)}
          onDone={() => { setModal(false); load(); }}
        />
      )}
      {editingLeave && (
        <ApplyLeaveModal
          mode="leave"
          existing={editingLeave}
          onClose={() => setEditingLeave(null)}
          onDone={() => { setEditingLeave(null); load(); }}
        />
      )}

      {detailLeave && (
        <LeaveDetailModal
          leave={detailLeave}
          balance={balanceCards}
          onClose={() => setDetailLeave(null)}
          onCancel={(x) => { setDetailLeave(null); handleCancel(x._id); }}
          onCancelPart={(x) => { setDetailLeave(null); setPartLeave(x); }}
          onEdit={(x) => { setDetailLeave(null); setEditingLeave(x); }}
          editableStatuses={['pending']}
        />
      )}

      {viewCompOff && (
        <CompOffDetailModal
          item={viewCompOff}
          canAct={false}
          onClose={() => setViewCompOff(null)}
        />
      )}
            {partLeave && (
          <CancelPartDialog
            leave={partLeave}
            reasonMandatory={!!cancelRules.cancellationReasonMandatory}
            onClose={() => setPartLeave(null)}
            onDone={load}
          />
        )}
</div>
  );
}
