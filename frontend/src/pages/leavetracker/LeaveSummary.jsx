/**
 * LeaveSummary.jsx — Leave Tracker / Leave Summary
 * Matches screenshot: 4 leave type cards + Apply Leave modal + Upcoming/Past holidays section
 */
import React, { useState, useEffect, useCallback } from 'react';
import CancelPartDialog from '../../components/CancelPartDialog';
import { ChevronLeft, ChevronRight, Calendar, X, Eye, Plus, Sun, Star, ClipboardList, KeyRound, HeartPulse, Briefcase, PartyPopper, Sparkles } from 'lucide-react';
import api from '../../utils/api';
import { confirmCancel, cancellationRules } from '../../utils/cancelLeave';
import toast from 'react-hot-toast';
import LeaveDetailModal from '../../components/LeaveDetailModal';
import ApplyLeaveModal from '../../components/requests/ApplyLeaveModal';
import { formatHoursDuration } from '../../utils/datetime';
import { holidayInfo } from '../../components/HolidayArt';
import CountUp from '../../components/home/CountUp';
import './LeaveSummary.css';

/* ── helpers ────────────────────────────────────────────────────────── */
function fmtDate(s) {
  if (!s) return '';
  const d = typeof s === 'string' && !s.includes('T') ? new Date(s + 'T00:00:00') : new Date(s);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
function fmtDateLong(s) {
  if (!s) return '';
  const d = typeof s === 'string' && !s.includes('T') ? new Date(s + 'T00:00:00') : new Date(s);
  return d.toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
}

/* ── Reject Reason Modal ─────────────────────────────────────────────── */
function RejectModal({ leave, onConfirm, onClose }) {
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const h = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.35)' }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-sm">
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <h3 className="text-[16px] font-bold text-[#17113d]">Reject Leave</h3>
          <button onClick={onClose}><X size={16} className="text-gray-400" /></button>
        </div>
        <div className="p-5 space-y-4">
          <p className="text-[15px] text-gray-600">Add an optional comment for this rejection (not required).</p>
          <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)}
            placeholder="Optional comment…"
            className="w-full border border-gray-200 rounded px-3 py-2 text-[15px] outline-none focus:border-red-300 resize-none" />
          <div className="flex items-center justify-end gap-3">
            <button onClick={onClose} className="px-4 py-2 text-[14px] font-semibold text-gray-600 hover:bg-gray-50 rounded border border-gray-200">Cancel</button>
            <button disabled={loading} onClick={async () => {
              setLoading(true);
              await onConfirm(reason);
              setLoading(false);
            }} className="px-4 py-2 text-[14px] font-bold bg-[#E53935] hover:bg-red-700 text-white rounded disabled:opacity-50 flex items-center gap-2">
              {loading && <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />}
              Reject
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* One map, because the same four names were written inline in each place that
 * needed them and a fifth type would have had to be added to all of them. */
const LEAVE_LABEL = {
  casual: 'Casual Leave', comp_off: 'Compensatory Off',
  unpaid: 'Leave Without Pay', permission: 'Permission',
  sick: 'Sick Leave', earned: 'Earned Leave',
};

/* ── Status Pill ─────────────────────────────────────────────────────── */
const STATUS_PILL = {
  approved:  'bg-green-100 text-green-700',
  pending:   'bg-amber-100 text-amber-700',
  rejected:  'bg-red-100 text-red-600',
  cancelled: 'bg-gray-100 text-gray-500',
};

/* ══════════════════════════════════════════════════════════════════════ */
/* Festival photo for a holiday name (falls back to its colour scene). */
const Photo = ({ name, className = '' }) => {
  const info = holidayInfo(name);
  return info.photo
    ? <img src={`/holidays/${info.photo}.jpg`} alt="" loading="lazy" draggable={false} className={className} style={{ objectPosition: info.pos || 'center' }} onError={e => { e.currentTarget.style.visibility = 'hidden'; }} />
    : <span className={`${className} ls-photo-fb`} style={{ background: `linear-gradient(135deg, ${info.sky[0]}, ${info.sky[1]})` }}>{info.art[0]}</span>;
};


export default function LeaveSummary() {
  const [cards, setCards]           = useState([]);
  const [summary, setSummary]       = useState({});
  const [leaves, setLeaves]         = useState([]);
  const [detailLeave, setDetailLeave] = useState(null);  // leave shown in the detail/timeline modal
  const [partLeave, setPartLeave] = useState(null);
  // Whether a reason is required is a setting, and the dialog needs to know
  // before the user types rather than after the server refuses.
  const [cancelRules, setCancelRules] = useState({});
  useEffect(() => { cancellationRules().then(setCancelRules).catch(() => {}); }, []);
  const [holidays, setHolidays]     = useState([]);
  const [loading, setLoading]       = useState(true);
  const [showApply, setShowApply]   = useState(false);
  const [editingLeave, setEditingLeave] = useState(null); // leave object being edited
  const [showReject, setShowReject] = useState(null); // leave object
  const [section, setSection]       = useState('upcoming'); // 'upcoming' | 'past'
  const [dateRange, setDateRange]   = useState(() => {
    const now = new Date();
    return {
      year: now.getFullYear(),
      label: `01/01/${now.getFullYear()} - 31/12/${now.getFullYear()}`,
    };
  });

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api.get(`/leaves/balance?year=${dateRange.year}`),
      api.get(`/leaves/my?year=${dateRange.year}`),
      // Kept non-fatal so one failing call cannot blank the balances and the
      // leave list beside it — but it now says so. Swallowing this silently
      // rendered a year with no holidays in it and looked like real data.
      api.get(`/attendance/holidays?year=${dateRange.year}`).catch(() => {
        toast.error('Holidays could not be loaded, so the calendar below may be incomplete');
        return { data: { data: [] } };
      }),
    ]).then(([b, l, h]) => {
      setCards(b.data.data || []);
      setSummary(b.data.summary || {});
      setLeaves(l.data.data || []);
      setHolidays(h.data.data || []);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [dateRange.year]);

  useEffect(() => { load(); }, [load]);

  const handleCancel = async (id) => {
    const { ok, reason, empty } = await confirmCancel('Cancel this leave request?');
    if (empty) return toast.error('A reason for cancelling is required');
    if (!ok) return;
    try { await api.delete(`/leaves/${id}`, { data: { reason } }); toast.success('Leave cancelled'); load(); }
    catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
  };

  const today = new Date();

  /* Upcoming Leaves AND Holidays — the heading says both and only holidays
   * were ever rendered, so an employee with a leave approved for next week saw
   * no sign of it here. The reference lists them together, in date order, with
   * the reason and the approval state, which is the whole use of the panel:
   * seeing that the thing you applied for is actually going to happen. */
  const upcoming = [
    ...holidays
      // An Exception Working Day (type='working_day') is the opposite of a
      // holiday — a day off turned into a mandatory working day — so it does
      // not belong in a panel about when leaves and holidays are coming up.
      .filter(h => h.type !== 'working_day' && new Date(h.date) >= today)
      .map(h => ({ kind: 'holiday', date: h.date, title: h.name, note: h.description || `${h.name} Holiday` })),
    ...leaves
      .filter(l => l.status !== 'cancelled' && l.status !== 'rejected')
      .filter(l => new Date(l.endDate || l.startDate) >= today)
      .map(l => ({
        kind: 'leave', date: l.startDate, leave: l,
        title: LEAVE_LABEL[l.leaveType] || l.leaveType,
        note: l.reason || '',
      })),
  ].sort((a, b) => new Date(a.date) - new Date(b.date)).slice(0, 10);

  // Past leaves
  const pastLeaves = leaves.filter(l => new Date(l.endDate || l.startDate) < today);

  const TYPE = {
    casual:     { icon: Sun,           fg: '#d97a1a', bg: '#fdf1e4' },
    comp_off:   { icon: Star,          fg: '#1f8f7a', bg: '#e6f6f3' },
    unpaid:     { icon: ClipboardList, fg: '#6b6b7b', bg: '#f1f1f5' },
    permission: { icon: KeyRound,      fg: '#6a48c9', bg: '#f1edfc' },
    sick:       { icon: HeartPulse,    fg: '#d64545', bg: '#fdecec' },
    earned:     { icon: Briefcase,     fg: '#2563c9', bg: '#e8f1fd' },
  };
  const STAT = {
    approved:  { label: 'Approved',  cls: 'bg-[#e9f6ee] text-[#1f7a3e]', bar: '#2f8f4e' },
    pending:   { label: 'Pending',   cls: 'bg-[#fdf4e3] text-[#a06a0a]', bar: '#e3a21a' },
    rejected:  { label: 'Rejected',  cls: 'bg-[#fdecec] text-[#c43b3b]', bar: '#d64545' },
    cancelled: { label: 'Cancelled', cls: 'bg-[#f1f1f5] text-[#6b6b7b]', bar: '#b4b4c0' },
  };
  const shown = cards.filter(c => ['casual', 'comp_off', 'unpaid', 'permission', 'sick', 'earned'].includes(c.code));
  const dayCards = shown.filter(c => c.code !== 'permission' && c.available != null);
  const totalAvail = dayCards.reduce((n, c) => n + (+c.available || 0), 0);
  const num = (v) => (v == null ? '—' : `${Math.round((+v + Number.EPSILON) * 100) / 100}`);
  const year = dateRange.year;
  const d0 = (v) => { const d = typeof v === 'string' && !v.includes('T') ? new Date(v + 'T00:00:00') : new Date(v); return d; };
  const daysAway = (v) => Math.round((new Date(d0(v).toDateString()) - new Date(new Date().toDateString())) / 86400000);
  const nextUp = upcoming[0];

  const DateTile = ({ v, tone = 'plain' }) => {
    const d = d0(v);
    return (
      <span className={`ls-tile ${tone === 'holiday' ? 'is-hol' : ''}`}>
        <small>{d.toLocaleDateString('en-US', { month: 'short' })}</small>
        <b>{d.getDate()}</b>
        <em>{d.toLocaleDateString('en-US', { weekday: 'short' })}</em>
      </span>
    );
  };

  /* Every holiday of the year, with its festival photo. */
  const yearHols = holidays.filter(h => h.type !== 'working_day')
    .map(h => ({ ...h, d: d0(String(h.date).slice(0, 10)), info: holidayInfo(h.name) }))
    .sort((a, b) => a.d - b.d);
  const nextHol = yearHols.find(h => daysAway(String(h.date).slice(0, 10)) >= 0);
  const nextLeave = upcoming.find(u => u.kind === 'leave');
  const holLeft = yearHols.filter(h => daysAway(String(h.date).slice(0, 10)) >= 0).length;
  const railRef = React.useRef(null);
  useEffect(() => {
    // bring the next holiday into view in the strip
    const el = railRef.current?.querySelector('.is-next');
    if (el && railRef.current) railRef.current.scrollTo({ left: el.offsetLeft - 16, behavior: 'smooth' });
  }, [holidays]);
  const scrollRail = (dir) => railRef.current?.scrollBy({ left: dir * 300, behavior: 'smooth' });
  return (
    <div className="ls-page">

      {/* ── Hero: balance + next festival ── */}
      <section className="ls-hero">
        <div className="ls-hero-left">
          <span className="ls-eyebrow"><Sparkles size={13} /> Your time off · {year}</span>
          <p className="ls-big">
            <b>{loading ? '…' : <CountUp value={+num(totalAvail) || 0} decimals={totalAvail % 1 ? 1 : 0} />}</b>
            <span>days available</span>
          </p>
          <div className="ls-facts">
            <span><i style={{ background: '#e3a21a' }} /><b>{summary.bookedDays || 0}</b> day{(summary.bookedDays || 0) === 1 ? '' : 's'} booked</span>
            {!!summary.bookedHours && <span><i style={{ background: '#6a48c9' }} /><b>{summary.bookedHours}h</b> permission</span>}
            <span><i style={{ background: '#d64545' }} /><b>{summary.absentDays ?? 0}</b> absent</span>
            <span><i style={{ background: '#1b8fbf' }} /><b>{holLeft}</b> holiday{holLeft === 1 ? '' : 's'} left</span>
          </div>
          <div className="ls-hero-acts">
            <button onClick={() => setShowApply(true)} className="ls-apply"><span><Plus size={15} /></span> Apply leave</button>
            <div className="ls-year">
              <button onClick={() => setDateRange(p => ({ year: p.year - 1, label: '' }))} aria-label="Previous year"><ChevronLeft size={15} /></button>
              <span key={year}>{year}</span>
              <button onClick={() => setDateRange(p => ({ year: p.year + 1, label: '' }))} aria-label="Next year"><ChevronRight size={15} /></button>
            </div>
          </div>
          {nextLeave && (
            <button className="ls-nextleave" onClick={() => setDetailLeave(nextLeave.leave)}>
              <Calendar size={14} /> Your next leave: <b>{nextLeave.title}</b> · {fmtDateLong(nextLeave.date)}
              <em className={`st-${nextLeave.leave.status}`}>{(STAT[nextLeave.leave.status] || STAT.pending).label}</em>
            </button>
          )}
        </div>

        {nextHol ? (
          <div key={nextHol.name} className="ls-feature">
            <Photo name={nextHol.name} className="ls-feature-img" />
            <span className="ls-feature-shade" />
            <div className="ls-feature-top"><span><PartyPopper size={13} /> Next holiday</span></div>
            <div className="ls-feature-body">
              <div className="min-w-0">
                <h3>{nextHol.name}</h3>
                <p className="ls-feature-date">{fmtDateLong(String(nextHol.date).slice(0, 10))}</p>
                <p className="ls-feature-about">{nextHol.info.about}</p>
              </div>
              <div className="ls-count">
                {(() => { const n = daysAway(String(nextHol.date).slice(0, 10)); return n === 0 ? <b>Today!</b> : <><b><CountUp value={n} /></b><small>{n === 1 ? 'day to go' : 'days to go'}</small></>; })()}
              </div>
            </div>
          </div>
        ) : (
          <div className="ls-feature ls-feature-empty"><PartyPopper size={26} /><p>No more holidays in {year}.</p></div>
        )}
      </section>

      {/* ── Balances ── */}
      {loading ? (
        <div className="ls-bal">{[1, 2, 3, 4].map(i => <div key={i} className="ls-bal-card ls-sk" />)}</div>
      ) : (
        <div className="ls-bal">
          {shown.map((c, i) => {
            const t = TYPE[c.code] || TYPE.unpaid;
            const Icon = t.icon;
            const perm = c.code === 'permission';
            const unlimited = c.available == null;
            const total = perm ? (c.monthlyLimit || (+c.available + +c.booked)) : Math.max(+c.granted || 0, (+c.available || 0) + (+c.booked || 0));
            const used = +c.booked || 0;
            const pct = total > 0 ? Math.min(1, (+c.available || 0) / total) : 0;
            const R = 26, C = 2 * Math.PI * R;
            return (
              <div key={c.code} className="ls-bal-card" style={{ '--c': t.fg, '--s': t.bg, '--i': i }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="ls-bal-ico"><Icon size={17} /></span>
                    <p className="ls-bal-name">{c.name}</p>
                    <p className="ls-bal-sub">{perm ? 'Resets every month' : unlimited ? 'No fixed allowance' : `${num(total)} days this year`}</p>
                  </div>
                  {unlimited ? (
                    <span className="ls-bal-taken"><b><CountUp value={used} decimals={used % 1 ? 1 : 0} /></b><small>taken</small></span>
                  ) : (
                    <span className="ls-ring">
                      <svg viewBox="0 0 64 64"><circle cx="32" cy="32" r={R} className="bg" /><circle cx="32" cy="32" r={R} className="fg" style={{ strokeDasharray: C, strokeDashoffset: C * (1 - pct), '--C': C }} /></svg>
                      <span><b>{perm ? formatHoursDuration(c.available) : num(c.available)}</b><small>left</small></span>
                    </span>
                  )}
                </div>
                {!unlimited && <div className="ls-meter"><i style={{ width: `${total ? Math.min(100, (used / total) * 100) : 0}%` }} /></div>}
                <div className="ls-bal-foot">
                  <span>{perm ? 'Used this month ' : 'Taken '}<b>{perm ? formatHoursDuration(used) : num(used)}{perm ? '' : ` day${used === 1 ? '' : 's'}`}</b></span>
                  {(unlimited || (+c.available || 0) > 0) && <button onClick={() => setShowApply(true)}><Plus size={13} /> Apply</button>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Holidays of the year, with photos ── */}
      {yearHols.length > 0 && (
        <section className="ls-hols">
          <div className="ls-sec-head">
            <div><h2>Holidays in {year}</h2><p>{yearHols.length} company holidays · {holLeft} still to come</p></div>
            <div className="ls-rail-nav">
              <button onClick={() => scrollRail(-1)} aria-label="Scroll left"><ChevronLeft size={16} /></button>
              <button onClick={() => scrollRail(1)} aria-label="Scroll right"><ChevronRight size={16} /></button>
            </div>
          </div>
          <div className="ls-rail" ref={railRef}>
            {yearHols.map((h, i) => {
              const ds = String(h.date).slice(0, 10);
              const away = daysAway(ds);
              const past = away < 0;
              const isNext = nextHol && h === nextHol;
              return (
                <div key={`${ds}-${h.name}`} className={`ls-hcard ${past ? 'is-past' : ''} ${isNext ? 'is-next' : ''}`} style={{ '--i': i }}>
                  <Photo name={h.name} className="ls-hcard-img" />
                  <span className="ls-hcard-shade" />
                  <span className="ls-hcard-date"><small>{h.d.toLocaleDateString('en-US', { month: 'short' })}</small><b>{h.d.getDate()}</b></span>
                  <span className="ls-hcard-tag">{past ? 'Done' : away === 0 ? 'Today' : away === 1 ? 'Tomorrow' : `in ${away} days`}</span>
                  <div className="ls-hcard-body">
                    <b>{h.name}</b>
                    <small>{h.d.toLocaleDateString('en-GB', { weekday: 'long' })}</small>
                    <p>{h.info.about}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Upcoming + history ── */}
      <div className="ls-two">
        <section className="ls-card">
          <div className="ls-sec-head ls-sec-pad">
            <div><h2>Coming up</h2><p>Your leaves and company holidays, in date order</p></div>
            <span className="ls-count-pill">{upcoming.length}</span>
          </div>
          {upcoming.length === 0 ? (
            <p className="ls-none">Nothing coming up — a good time to plan a break.</p>
          ) : (
            <ul className="ls-list">
              {upcoming.map((u, i) => {
                const st = u.kind === 'leave' ? (STAT[u.leave.status] || STAT.pending) : null;
                const t = u.kind === 'leave' ? (TYPE[u.leave.leaveType] || TYPE.unpaid) : null;
                const away = daysAway(u.date);
                return (
                  <li key={i} style={{ '--i': i, '--bar': st ? st.bar : '#1b8fbf' }}>
                    <button onClick={() => u.kind === 'leave' && setDetailLeave(u.leave)} disabled={u.kind !== 'leave'} className="ls-row">
                      {u.kind === 'holiday'
                        ? <span className="ls-thumb"><Photo name={u.title} className="ls-thumb-img" /><span className="ls-thumb-d">{d0(u.date).getDate()}<small>{d0(u.date).toLocaleDateString('en-US', { month: 'short' })}</small></span></span>
                        : <DateTile v={u.date} />}
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-2">
                          {u.kind === 'leave' && <span className="ls-mini" style={{ background: t.bg, color: t.fg }}><t.icon size={12} /></span>}
                          <span className="ls-row-t">{u.title}</span>
                          {u.kind === 'leave' && <span className="ls-row-n">{+u.leave.totalDays > 0 ? `${+u.leave.totalDays} day${+u.leave.totalDays !== 1 ? 's' : ''}` : formatHoursDuration(u.leave.hours || 0)}</span>}
                        </span>
                        <span className="ls-row-s">{u.kind === 'holiday' ? (holidayInfo(u.title).about || 'Company holiday') : (u.note || 'No reason given')}</span>
                      </span>
                      <span className="ls-row-r">
                        {st ? <span className={`ls-pill ${st.cls}`}>{st.label}</span> : <span className="ls-pill bg-[#e5f5fc] text-[#156a8b]">Holiday</span>}
                        <small>{away <= 0 ? 'today' : away === 1 ? 'tomorrow' : `in ${away} days`}</small>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="ls-card">
          <div className="ls-sec-head ls-sec-pad">
            <div><h2>History</h2><p>Leaves already taken in {year}</p></div>
            <span className="ls-count-pill">{pastLeaves.length}</span>
          </div>
          {pastLeaves.length === 0 ? (
            <p className="ls-none">No past leaves this year.</p>
          ) : (
            <ul className="ls-list ls-hist">
              {pastLeaves.map((l, i) => {
                const st = STAT[l.status] || STAT.approved;
                const t = TYPE[l.leaveType] || TYPE.unpaid;
                return (
                  <li key={l._id} style={{ '--i': Math.min(i, 12), '--bar': st.bar }}>
                    <button onClick={() => setDetailLeave(l)} className="ls-row group">
                      <DateTile v={l.startDate} />
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-2">
                          <span className="ls-mini" style={{ background: t.bg, color: t.fg }}><t.icon size={12} /></span>
                          <span className="ls-row-t">{LEAVE_LABEL[l.leaveType] || l.leaveType}</span>
                          <span className="ls-row-n">{+l.totalDays > 0 ? `${+l.totalDays} day${+l.totalDays !== 1 ? 's' : ''}` : formatHoursDuration(l.hours || 0)}</span>
                        </span>
                        <span className="ls-row-s">{l.reason || 'No reason given'}</span>
                        {l.rejectionReason && <span className="ls-row-s text-[#c43b3b]">Rejected: {l.rejectionReason}</span>}
                      </span>
                      <span className="ls-row-r"><span className={`ls-pill ${st.cls}`}>{st.label}</span><Eye size={14} className="ls-eye" /></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {detailLeave && (
        <LeaveDetailModal
          leave={detailLeave}
          balance={cards}
          onClose={() => setDetailLeave(null)}
          onCancel={(x) => { setDetailLeave(null); handleCancel(x._id); }}
          onCancelPart={(x) => { setDetailLeave(null); setPartLeave(x); }}
          onEdit={(x) => { setDetailLeave(null); setEditingLeave(x); }}
          editableStatuses={['pending']}
        />
      )}

      {/* ── Modals ─────────────────────────────────────────────────────── */}
      {showApply && (
        <ApplyLeaveModal
          mode="leave"
          onClose={() => setShowApply(false)}
          onDone={() => { setShowApply(false); load(); }}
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
      {showReject && (
        <RejectModal
          leave={showReject}
          onClose={() => setShowReject(null)}
          onConfirm={async reason => {
            try {
              await api.put(`/leaves/${showReject._id}/action`, { action: 'rejected', rejectionReason: reason });
              toast.success('Leave rejected');
              setShowReject(null);
              load();
            } catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
          }}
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
