import React, { useState, useEffect } from 'react';
import { Plus, X, Check, CheckCircle, Gift, CheckCheck, ChevronDown, ChevronUp, Eye, Clock, Hourglass, Sparkles, ArrowRight } from 'lucide-react';
import { useWeekendRules } from '../context/WeekendRulesContext';
import api from '../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { isApprover } from '../utils/roles';
import ApprovalTimeline from '../components/ApprovalTimeline';
import CompOffDetailModal from '../components/CompOffDetailModal';
import CompOffApplyModal from '../components/CompOffApplyModal';
import { useTeamScope, ScopeSwitch, withScope, useFilingPeople, DirectScopeNote } from './team/teamShared';

const STATUS_STYLE = { pending: 'bg-amber-100 text-amber-700', approved: 'bg-emerald-100 text-emerald-700', rejected: 'bg-red-100 text-red-700' };

// Safe date formatter — never renders "Invalid Date" for a missing/blank value.
const fmtDate = (d, opts = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) => {
  if (!d) return '—';
  const dt = new Date(String(d).slice(0, 10) + 'T00:00:00');
  return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('en-IN', opts);
};
// Local YYYY-MM-DD (no timezone shift) for the date input bounds.
const ymd = (dt) => dt.toLocaleDateString('en-CA');

/* The personal Comp-Off page — Zoho's My Data door.
 *
 * No employee field anywhere, because the only person you can file for here is
 * yourself. Acting on somebody else lives in Operations -> Leave Tracker ->
 * Compensatory Request, which is a table rather than this card list.
 *
 * The apply form itself is shared with that page (CompOffApplyModal), so the
 * rules cannot drift between the two doors.
 *
 * `teamView` is Leave Tracker → Team → Compensatory Request: the same page plus
 * an Add Request for somebody the viewer may file for, and Direct | All over
 * the team queue. The personal route renders it without, unchanged. */
export default function CompOff({ teamView = false }) {
  const { user } = useAuth();
  const scope = useTeamScope(teamView ? 'leave-comp-off' : null);
  const [filing, setFiling] = useState(false);
  const filers = useFilingPeople(teamView && filing);
  const [myRequests, setMyRequests] = useState([]);
  const [pending, setPending] = useState([]);
  const [balance, setBalance] = useState(0);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [rejectModal, setRejectModal] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const [actionLoading, setActionLoading] = useState('');
  const [tab, setTab] = useState(user?.role === 'team_member' ? 'my' : 'pending');
  const [expanded, setExpanded] = useState(null); // request id whose timeline is open
  const [viewItem, setViewItem] = useState(null); // item open in CompOffDetailModal
  const [prefill, setPrefill] = useState('');      // worked date handed to the claim form
  const [filter, setFilter] = useState('all');
  const { isWeekend, holidays } = useWeekendRules();

  // Validity window is configured under Configuration → Compensatory Off, so
  // the form's bounds and copy follow the setting instead of restating 3.
  const [expiryMonths, setExpiryMonths] = useState(3);
  useEffect(() => {
    api.get('/settings')
      .then(r => setExpiryMonths(parseInt(r.data.data?.compOffExpiryMonths, 10) || 3))
      .catch(() => {});
  }, []);


  const canApproveAll = ['admin', 'director', 'manager', 'hr_admin'].includes(user?.role);
  const today = new Date();
  const tomorrow = new Date(today.getTime() + 86400000);
  const earliestWorkedDate = new Date(today.getFullYear(), today.getMonth() - expiryMonths, today.getDate());
  const monthsLabel = `${expiryMonths} month${expiryMonths === 1 ? '' : 's'}`;

  const load = () => {
    setLoading(true);
    const calls = [api.get('/comp-off/my')];
    if (isApprover(user)) calls.push(api.get(withScope('/comp-off/pending', scope)));
    Promise.all(calls).then(([myRes, pendingRes]) => {
      setMyRequests(myRes.data.data || []);
      setBalance(myRes.data.balance || 0);
      if (pendingRes) setPending(pendingRes.data.data || []);
    }).catch(err => toast.error(err.response?.data?.message || 'Failed to load comp-off requests')).finally(() => setLoading(false));
  };

  useEffect(() => { if (user !== undefined) load(); }, [user?.role, scope.scope]);
  useEffect(() => { if (user?.role === 'team_member') setTab('my'); }, [user?.role]);


  const handleAction = async (id, action, reason, approveAll = false) => {
    setActionLoading(id);
    try {
      await api.put(`/comp-off/${id}/action`, { action, rejectionReason: reason, approveAll });
      toast.success(approveAll ? 'All levels approved' : `Comp-off ${action}`);
      setRejectModal(null); setRejectReason(''); load();
    } catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
    finally { setActionLoading(''); }
  };

  const displayList = tab === 'my' ? myRequests : pending;

  /* ── Derived numbers for the bank card ── */
  const num = (v) => parseFloat(v) || 0;
  const approved = myRequests.filter(r => r.status === 'approved');
  const earned = approved.reduce((s, r) => s + num(r.daysEarned), 0);
  const used = approved.reduce((s, r) => s + num(r.daysUsed), 0);
  const pendingMine = myRequests.filter(r => r.status === 'pending').length;
  const D0 = (d) => (d ? new Date(String(d).slice(0, 10) + 'T00:00:00') : null);
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const daysUntil = (d) => Math.round((D0(d) - midnight) / 86400000);
  const live = approved
    .filter(r => !r.expired && r.expiresAt && num(r.daysEarned) - num(r.daysUsed) > 0)
    .sort((a, b) => D0(a.expiresAt) - D0(b.expiresAt));
  const nextExpiry = live[0];
  const ringPct = earned > 0 ? Math.min(1, balance / earned) : 0;
  const dayWord = (n) => `${n % 1 === 0 ? n : n.toFixed(1)} day${n === 1 ? '' : 's'}`;

  /* ── Recent days off that have not been claimed yet ── */
  const claimed = new Set(myRequests.map(r => String(r.workedDate).slice(0, 10)));
  const recentOff = [];
  for (let i = 1; i <= 45 && recentOff.length < 4; i++) {
    const d = new Date(midnight.getTime() - i * 86400000);
    const key = ymd(d);
    if (claimed.has(key)) continue;
    const hol = (holidays || []).find(h => h.date && String(h.date).slice(0, 10) === key);
    if (hol || isWeekend(d)) recentOff.push({ key, d, label: hol ? (hol.name || 'Holiday') : 'Weekend' });
  }
  const claim = (key) => { setPrefill(key); setModal(true); };

  const shown = tab === 'my' && filter !== 'all' ? displayList.filter(r => r.status === filter) : displayList;
  const cnt = (st) => myRequests.filter(r => r.status === st).length;

  const PILL = {
    pending: 'bg-[#fdf4e3] text-[#a06a0a]',
    approved: 'bg-[#e8f5ec] text-[#2f8f4e]',
    rejected: 'bg-[#fdecec] text-[#c43b3b]',
  };
  const DateTile = ({ d }) => {
    const x = D0(d);
    return (
      <span className="w-[46px] h-[50px] rounded-xl bg-[#f6f6f9] flex flex-col items-center justify-center flex-shrink-0">
        <span className="text-[10px] font-semibold uppercase text-[#9a9aa8]">{x?.toLocaleDateString('en-US', { month: 'short' })}</span>
        <span className="text-[17px] font-semibold text-[#17113d] leading-none mt-0.5">{x?.getDate()}</span>
      </span>
    );
  };

  // What the request means for the employee right now.
  const Validity = ({ r }) => {
    if (r.status === 'pending') return <p className="text-[12px] text-[#a06a0a] flex items-center gap-1.5"><Clock size={13} /> Waiting for approval</p>;
    if (r.status === 'rejected') return <p className="text-[12px] text-[#c43b3b] truncate">{r.rejectionReason || 'Not approved'}</p>;
    const left = num(r.daysEarned) - num(r.daysUsed);
    if (left <= 0) return <p className="text-[12px] text-[#2f8f4e] flex items-center gap-1.5"><CheckCircle size={13} /> Used{r.compOffDate ? ` on ${fmtDate(r.compOffDate, { day: 'numeric', month: 'short' })}` : ''}</p>;
    if (r.expired) return <p className="text-[12px] text-[#9a9aa8]">Expired {fmtDate(r.expiresAt, { day: 'numeric', month: 'short' })}</p>;
    if (!r.expiresAt) return <p className="text-[12px] text-[#4a4a5a]">Ready to use</p>;
    const total = Math.max(1, Math.round((D0(r.expiresAt) - D0(r.workedDate)) / 86400000));
    const rem = Math.max(0, daysUntil(r.expiresAt));
    const pct = Math.max(4, Math.min(100, (rem / total) * 100));
    const tone = rem <= 14 ? '#d64545' : rem <= 30 ? '#e3a21a' : '#2f8f4e';
    return (
      <div className="w-full">
        <div className="flex items-center justify-between text-[11.5px]">
          <span className="font-semibold" style={{ color: tone }}>{rem} days left</span>
          <span className="text-[#9a9aa8]">till {fmtDate(r.expiresAt, { day: 'numeric', month: 'short' })}</span>
        </div>
        <div className="mt-1.5 h-1.5 rounded-full bg-[#efeff4] overflow-hidden"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: tone }} /></div>
      </div>
    );
  };

  const R = 46, C = 2 * Math.PI * R;
  const expSoon = nextExpiry && daysUntil(nextExpiry.expiresAt) <= 30;

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">

      {/* ── Header ── */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Comp-off</h1>
          <p className="text-[13px] text-[#8a8a98] mt-0.5">Worked on a weekend or holiday? Turn it into a day off and use it within {monthsLabel}.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          {teamView && scope.enabled && (
            <>
              <DirectScopeNote scope={scope.scope} className="hidden lg:block" />
              <ScopeSwitch ctl={scope} />
            </>
          )}
          {teamView && filers.canFile && (
            <button onClick={() => setFiling(true)} className="h-10 px-4 rounded-xl border border-[#e2e2ea] bg-white text-[13px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] flex items-center gap-1.5">
              <Plus size={15} /> Add for someone
            </button>
          )}
          <button onClick={() => { setPrefill(''); setModal(true); }} className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] flex items-center gap-1.5 shadow-[0_10px_22px_-12px_rgba(42,34,96,.8)]">
            <Plus size={15} /> Claim comp-off
          </button>
        </div>
      </div>

      {/* ── Bank + quick claim ── */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-5">
        <section className="att-kpi !p-6 relative overflow-hidden flex flex-col">
          <div className="relative flex-1 flex flex-col sm:flex-row sm:items-center gap-7">
            <div className="relative w-[124px] h-[124px] flex-shrink-0 mx-auto sm:mx-0">
              <svg viewBox="0 0 110 110" className="w-full h-full -rotate-90">
                <circle cx="55" cy="55" r={R} fill="none" stroke="#eef0f4" strokeWidth="9" />
                <circle cx="55" cy="55" r={R} fill="none" stroke="#2f8f4e" strokeWidth="9" strokeLinecap="round"
                  strokeDasharray={C} strokeDashoffset={C * (1 - ringPct)} style={{ transition: 'stroke-dashoffset 1s ease' }} />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[30px] font-semibold text-[#17113d] leading-none tabular-nums">{balance % 1 === 0 ? balance : balance.toFixed(1)}</span>
                <span className="text-[11px] text-[#8a8a98] mt-1">days ready</span>
              </div>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[.16em] text-[#9a9aa8]">Your comp-off bank</p>
              <p className="text-[17px] font-semibold text-[#17113d] mt-1">
                {balance > 0 ? `You have ${dayWord(balance)} off to take` : 'No comp-off days available yet'}
              </p>
              <div className="grid grid-cols-3 gap-2 mt-4">
                {[['Earned', dayWord(earned), '#2a2260'], ['Used', dayWord(used), '#2f8f4e'], ['Pending', `${pendingMine} request${pendingMine === 1 ? '' : 's'}`, '#a06a0a']].map(([l, v, c]) => (
                  <div key={l} className="rounded-xl bg-[#f7f7fb] px-3 py-2.5">
                    <p className="text-[11px] text-[#8a8a98]">{l}</p>
                    <p className="text-[13.5px] font-semibold mt-0.5" style={{ color: c }}>{v}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className={`relative mt-5 rounded-xl px-4 py-3 flex items-center gap-3 text-[12.5px] ${expSoon ? 'bg-[#fdf4e3] text-[#7a5208]' : 'bg-[#f2f1f9] text-[#2a2260]'}`}> 
            <Hourglass size={16} className="flex-shrink-0" />
            {nextExpiry ? (
              <span className="flex-1">
                <b className="font-semibold">{dayWord(num(nextExpiry.daysEarned) - num(nextExpiry.daysUsed))}</b> expires on <b className="font-semibold">{fmtDate(nextExpiry.expiresAt, { weekday: 'short', day: 'numeric', month: 'short' })}</b> · {daysUntil(nextExpiry.expiresAt)} days left to use it
              </span>
            ) : <span className="flex-1">Nothing is about to expire. You're all set.</span>}
          </div>
        </section>

        <section className="att-kpi !p-6 flex flex-col">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[15px] font-semibold text-[#17113d]">Worked on a day off?</p>
              <p className="text-[12.5px] text-[#8a8a98] mt-0.5">Pick the day. We'll check your attendance for you.</p>
            </div>
            <span className="w-9 h-9 rounded-xl bg-[#e8f5ec] text-[#2f8f4e] flex items-center justify-center flex-shrink-0"><Sparkles size={17} /></span>
          </div>
          {recentOff.length > 0 ? (
            <div className="grid grid-cols-2 gap-2.5 mt-4">
              {recentOff.map(o => (
                <button key={o.key} onClick={() => claim(o.key)}
                  className="group flex items-center gap-3 text-left rounded-xl border border-[#ececf2] px-3 py-2.5 hover:border-[#2a2260] hover:bg-[#f7f6fd] transition-all">
                  <DateTile d={o.key} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold text-[#17113d]">{o.d.toLocaleDateString('en-GB', { weekday: 'long' })}</span>
                    <span className="block text-[11.5px] text-[#8a8a98] truncate">{o.label}</span>
                  </span>
                  <ArrowRight size={15} className="text-[#c4c4cf] group-hover:text-[#2a2260] group-hover:translate-x-0.5 transition-all" />
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[12.5px] text-[#8a8a98] mt-4">No unclaimed weekends or holidays in the last few weeks.</p>
          )}
          <div className="mt-auto pt-5 flex items-center gap-2 text-[11.5px] text-[#6b6b7b]">
            {['Work a day off', 'Claim it here', `Take it within ${monthsLabel}`].map((t, i) => (
              <React.Fragment key={t}>
                <span className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-[18px] h-[18px] rounded-full bg-[#ecebf3] text-[#2a2260] text-[10px] font-bold flex items-center justify-center">{i + 1}</span>{t}
                </span>
                {i < 2 && <span className="flex-1 h-px bg-[#e6e6ee] min-w-[10px]" />}
              </React.Fragment>
            ))}
          </div>
        </section>
      </div>

      {/* ── Requests ── */}
      <section className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 px-5 py-3.5 border-b border-[#efeff4]">
          {isApprover(user) ? (
            <div className="flex items-center gap-5 mr-auto">
              {[['my', 'My comp-offs', 0], ['pending', 'Team to review', pending.length]].map(([id, label, n]) => (
                <button key={id} onClick={() => setTab(id)}
                  className={`relative h-9 text-[14px] transition-colors ${tab === id ? 'font-semibold text-[#17113d]' : 'font-medium text-[#8a8a98] hover:text-[#17113d]'}`}>
                  {label}
                  {n > 0 && <span className="ml-1.5 text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-[#fdf4e3] text-[#a06a0a]">{n}</span>}
                  {tab === id && <span className="absolute left-0 right-0 -bottom-[15px] h-[2.5px] rounded-full bg-[#2a2260]" />}
                </button>
              ))}
            </div>
          ) : <h2 className="text-[15px] font-semibold text-[#17113d] mr-auto">My comp-offs</h2>}
          {tab === 'my' && (
            <div className="inline-flex rounded-xl bg-[#f1f1f6] p-1">
              {[['all', 'All', myRequests.length], ['pending', 'Pending', cnt('pending')], ['approved', 'Approved', cnt('approved')], ['rejected', 'Rejected', cnt('rejected')]].map(([k, l, n]) => (
                <button key={k} onClick={() => setFilter(k)}
                  className={`h-8 px-3 rounded-lg text-[12.5px] font-medium flex items-center gap-1.5 transition-all ${filter === k ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>
                  {l}<span className="text-[11px] text-[#9a9aa8]">{n}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {loading ? (
          <div className="flex justify-center py-16"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
        ) : shown.length === 0 ? (
          <div className="text-center py-14 px-6">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#ecebf3] flex items-center justify-center text-[#2a2260]"><Gift size={24} /></div>
            <p className="text-[14.5px] font-semibold text-[#17113d] mt-4">{tab === 'pending' ? 'Nothing to review' : 'No comp-offs here yet'}</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-1">{tab === 'pending' ? "You're all caught up with your team's requests." : 'Claim a weekend or holiday you worked, and it will show up here.'}</p>
          </div>
        ) : (
          <div className="divide-y divide-[#f1f1f5]">
            {shown.map(r => {
              const canAct = r.canAct === true;
              const isExpanded = expanded === r._id;
              const hasLevels = Array.isArray(r.approvalLevels) && r.approvalLevels.length > 0;
              const dEarned = num(r.daysEarned);
              return (
                <div key={r._id} className="px-5 py-4 hover:bg-[#fafafc] transition-colors">
                  <div className="flex items-center gap-4">
                    <DateTile d={r.workedDate} />
                    <div className="flex-1 min-w-0">
                      {tab === 'pending' && (
                        <p className="text-[12px] text-[#8a8a98] mb-0.5"><span className="font-semibold text-[#17113d]">{r.employee?.firstName} {r.employee?.lastName}</span> · {r.employee?.department}</p>
                      )}
                      <p className="text-[14px] font-semibold text-[#17113d] flex items-center gap-2 flex-wrap">
                        Worked {fmtDate(r.workedDate, { weekday: 'long', day: 'numeric', month: 'short' })}
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#ecebf3] text-[#2a2260]">{dEarned === 0.5 ? 'Half day' : dayWord(dEarned)}</span>
                      </p>
                      <p className="text-[12.5px] text-[#8a8a98] mt-0.5 truncate">
                        {r.reason}
                        {r.compOffDate && <span className="text-[#4a4a5a]"> · Off on {fmtDate(r.compOffDate, { weekday: 'short', day: 'numeric', month: 'short' })}</span>}
                      </p>
                      {r.appliedBy && <p className="text-[12px] text-[#6b62b8] mt-0.5">Filed on their behalf by {r.appliedBy}</p>}
                    </div>
                    <div className="hidden md:flex w-[210px] flex-shrink-0"><Validity r={r} /></div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <span className={`min-w-[78px] text-center text-[11.5px] px-2.5 py-1 rounded-full font-semibold capitalize ${PILL[r.status] || 'bg-[#f1f1f5] text-[#6b6b7b]'}`}>{r.status}</span>
                      {tab === 'pending' && r.status === 'pending' && canAct && r.employee?._id !== user?._id && (
                        <>
                          <button onClick={() => handleAction(r._id, 'approved')} disabled={!!actionLoading} className="hm-act hm-act-ok"><Check size={14} /> Approve</button>
                          {canApproveAll && <button onClick={() => handleAction(r._id, 'approved', undefined, true)} disabled={!!actionLoading} className="hm-act hm-act-view" title="Approve all levels"><CheckCheck size={14} /></button>}
                          <button onClick={() => { setRejectModal(r._id); setRejectReason(''); }} className="hm-act hm-act-no" title="Reject"><X size={14} /></button>
                        </>
                      )}
                      <button onClick={() => setViewItem(r)} className="att-icon-btn" title="View details"><Eye size={15} /></button>
                      {hasLevels ? (
                        <button onClick={() => setExpanded(isExpanded ? null : r._id)} className="att-icon-btn" title="Approval timeline">
                          {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                        </button>
                      ) : <span className="w-8" />}
                    </div>
                  </div>
                  <div className="md:hidden mt-3 pl-[62px]"><Validity r={r} /></div>
                  {isExpanded && hasLevels && (
                    <div className="mt-4 pl-[62px]"><ApprovalTimeline leave={r} /></div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <CompOffApplyModal
        open={modal}
        onClose={() => setModal(false)}
        onDone={load}
        expiryMonths={expiryMonths}
        initialWorkedDate={prefill}
      />

      {teamView && (
        <CompOffApplyModal
          open={filing}
          onClose={() => setFiling(false)}
          onDone={load}
          people={filers.people}
          currentUserId={user?._id}
          expiryMonths={expiryMonths}
        />
      )}

      {viewItem && (
        <CompOffDetailModal
          item={viewItem}
          canAct={tab === 'pending' && viewItem.canAct === true && viewItem.employee?._id !== user?._id}
          canApproveAll={canApproveAll}
          onClose={() => setViewItem(null)}
          onApprove={(r) => { setViewItem(null); handleAction(r._id, 'approved'); }}
          onApproveAll={(r) => { setViewItem(null); handleAction(r._id, 'approved', undefined, true); }}
          onReject={(r) => { setViewItem(null); setRejectModal(r._id); setRejectReason(''); }}
        />
      )}

      {rejectModal && (
        <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl p-6">
            <h3 className="font-display font-semibold text-slate-800 mb-4">Reject Comp-Off</h3>
            <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)} rows={3} placeholder="Add an optional comment for this rejection (not required)..." className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-base focus:outline-none focus:border-brand-400 resize-none mb-4" />
            <div className="flex gap-3">
              <button onClick={() => setRejectModal(null)} className="flex-1 border border-slate-200 text-slate-600 py-2.5 rounded-xl text-base font-medium hover:bg-slate-50">Cancel</button>
              <button onClick={() => handleAction(rejectModal, 'rejected', rejectReason)} disabled={!!actionLoading} className="flex-1 bg-red-500 hover:bg-red-400 text-white py-2.5 rounded-xl text-base font-medium transition-colors disabled:opacity-60">Confirm Reject</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
