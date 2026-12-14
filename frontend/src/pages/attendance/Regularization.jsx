import React, { useState, useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Plus, CheckCircle, XCircle, Clock, Eye, CalendarClock, Send, UserCheck, LogIn, LogOut, Layers, Inbox,
  AlertTriangle, Wrench, Users, ChevronRight,
} from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { isApprover } from '../../utils/roles';
import LeaveDetailModal from '../../components/LeaveDetailModal';
import { useFormat } from '../../utils/datetime';
import RegularizeModal from '../../components/requests/RegularizeModal';
import { useWeekendRules } from '../../context/WeekendRulesContext';
import { Portal } from '../../components/celebrate/Celebrate';

const STATUS = {
  pending:  { label: 'Pending',  fg: '#a06a0a', bg: '#fdf1d8', bar: '#e3a21a' },
  approved: { label: 'Approved', fg: '#2f8f4e', bg: '#e8f5ec', bar: '#2f8f4e' },
  rejected: { label: 'Rejected', fg: '#b84a4a', bg: '#fdeeee', bar: '#d64545' },
};
const ymd = (d) => d.toLocaleDateString('en-CA');
/* A plain YYYY-MM-DD is a calendar day; a full timestamp is read in local time
   (same rule as MyAttendance's parseLocalDate), so no day shifts across UTC. */
const dayKey = (v) => { const s = String(v || ''); return s.includes('T') ? ymd(new Date(s)) : s.slice(0, 10); };

export default function Regularization() {
  const { user } = useAuth();
  const fmt = useFormat();
  const { isWeekend: isWeekendByRule } = useWeekendRules();
  const location = useLocation();
  const navigate = useNavigate();
  const approver = isApprover(user);
  const [myRequests, setMyRequests] = useState([]);
  const [pending, setPending] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [formDate, setFormDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [actionLoading, setActionLoading] = useState('');
  const [detailReq, setDetailReq] = useState(null);  // request shown in the detail/timeline modal
  const [confirmAct, setConfirmAct] = useState(null); // { id, action, reason, name }
  const [tab, setTab] = useState(user?.role === 'team_member' ? 'my' : 'pending');
  const [filter, setFilter] = useState('all');
  const [att, setAtt] = useState({});                 // ymd -> attendance record, for the recent days

  const load = () => {
    setLoading(true);
    const calls = [api.get('/regularizations/my')];
    if (approver) calls.push(api.get('/regularizations/pending'));
    Promise.all(calls).then(([myRes, pendingRes]) => {
      setMyRequests(myRes.data.data || []);
      if (pendingRes) setPending(pendingRes.data.data || []);
    }).catch(console.error).finally(() => setLoading(false));
  };

  useEffect(() => { if (user !== undefined) load(); }, [user?.role]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (user?.role === 'team_member') setTab('my'); }, [user?.role]);

  /* Arriving from Add Request on My Attendance. An approver opens this screen
     on Team Pending, which is not where a request you are filing belongs: land
     on your own requests, open the form, and start it on the day that was
     pressed rather than on today. The date stays editable. The state is
     cleared so a refresh does not open the form again. */
  useEffect(() => {
    if (!location.state?.openNew) return;
    const { date } = location.state;
    setTab('my');
    if (date) setFormDate(date);
    setModal(true);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.state]); // eslint-disable-line react-hooks/exhaustive-deps

  // The last seven working days, as one-click starting points for a request.
  const recentDays = useMemo(() => {
    const out = [];
    const d = new Date();
    let guard = 0;
    while (out.length < 7 && guard++ < 30) {
      d.setDate(d.getDate() - 1);
      const off = typeof isWeekendByRule === 'function' ? isWeekendByRule(d) : d.getDay() === 0;
      if (!off) out.push(new Date(d));
    }
    return out;
  }, [isWeekendByRule]);

  /* What actually happened on those days, so the list can say which ones need
     fixing. /attendance/my takes a 0-based month; fetch every month touched. */
  useEffect(() => {
    if (!recentDays.length) return;
    const months = new Map();
    recentDays.forEach(d => months.set(`${d.getFullYear()}-${d.getMonth()}`, { y: d.getFullYear(), m: d.getMonth() }));
    Promise.all([...months.values()].map(({ y, m }) => api.get(`/attendance/my?month=${m}&year=${y}`).then(r => r.data.data || []).catch(() => [])))
      .then(arrs => {
        const map = {};
        arrs.flat().forEach(r => { if (r?.date) map[dayKey(r.date)] = r; });
        setAtt(map);
      });
  }, [recentDays]);

  const handleAction = async (id, action, reason) => {
    setActionLoading(id);
    try {
      // The backend's own message distinguishes a final approval from one
      // that only cleared this approver's level.
      const res = await api.put(`/regularizations/${id}/action`, { action, rejectionReason: reason });
      toast.success(res.data?.message || `Request ${action}`);
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
    finally { setActionLoading(''); }
  };

  const openFor = (d) => { setFormDate(d || new Date().toLocaleDateString('en-CA')); setModal(true); };
  const list = tab === 'my' ? myRequests : pending;
  const shown = filter === 'all' ? list : list.filter(r => r.status === filter);
  const count = (st) => myRequests.filter(r => r.status === st).length;
  const requestedOn = (ds) => myRequests.find(r => dayKey(r.date) === ds);

  const dayState = (d) => {
    const ds = ymd(d);
    const req = requestedOn(ds);
    if (req) return { key: 'req', label: `Request ${STATUS[req.status]?.label.toLowerCase() || 'sent'}`, fg: STATUS[req.status]?.fg || '#6b6b7b', bg: STATUS[req.status]?.bg || '#f1f1f6' };
    const r = att[ds];
    if (!r) return { key: 'none', label: 'No record', fg: '#b84a4a', bg: '#fdeeee', fix: true };
    if (r.status === 'leave' || r.status === 'on_duty') return { key: 'ok', label: r.status === 'leave' ? 'On leave' : 'On duty', fg: '#6b4ba8', bg: '#f4eefb' };
    if (r.checkIn && !r.checkOut) return { key: 'out', label: 'Missing check-out', fg: '#b84a4a', bg: '#fdeeee', fix: true };
    if (r.status === 'absent') return { key: 'abs', label: 'Absent', fg: '#b84a4a', bg: '#fdeeee', fix: true };
    if (r.status === 'late') return { key: 'late', label: 'Late', fg: '#c0612b', bg: '#fdf1e6', fix: true };
    if (r.status === 'half-day') return { key: 'half', label: 'Half day', fg: '#a06a0a', bg: '#fdf1d8', fix: true };
    return { key: 'ok', label: 'All good', fg: '#2f8f4e', bg: '#e8f5ec' };
  };
  const needFix = recentDays.filter(d => dayState(d).fix).length;

  const strip = [
    { key: 'my:all', label: 'My requests', value: myRequests.length, icon: Layers, tone: '#2a2260', on: tab === 'my' && filter === 'all', go: () => { setTab('my'); setFilter('all'); } },
    { key: 'my:pending', label: 'Pending', value: count('pending'), icon: Clock, tone: STATUS.pending.fg, on: tab === 'my' && filter === 'pending', go: () => { setTab('my'); setFilter('pending'); } },
    { key: 'my:approved', label: 'Approved', value: count('approved'), icon: CheckCircle, tone: STATUS.approved.fg, on: tab === 'my' && filter === 'approved', go: () => { setTab('my'); setFilter('approved'); } },
    { key: 'my:rejected', label: 'Rejected', value: count('rejected'), icon: XCircle, tone: STATUS.rejected.fg, on: tab === 'my' && filter === 'rejected', go: () => { setTab('my'); setFilter('rejected'); } },
    ...(approver ? [{ key: 'team', label: 'Team waiting', value: pending.filter(r => r.status === 'pending').length, icon: Users, tone: '#2f6fc0', on: tab === 'pending', go: () => { setTab('pending'); setFilter('all'); } }] : []),
  ];

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto min-w-0">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Regularization</h1>
          <p className="text-[12.5px] text-[#6b6b7b] mt-1.5">Missed a check-in or check-out? Send the correct times — your record updates once your manager approves.</p>
        </div>
        <button onClick={() => openFor()} className="pro-btn is-primary !h-10 !px-4"><Plus size={15} /> New request</button>
      </div>

      {/* Status strip = filter */}
      <section className={`pro-card grid grid-cols-2 ${approver ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
        {strip.map(s => (
          <button key={s.key} onClick={s.go} className={`pro-metric text-left ${s.on ? 'is-active' : ''}`}>
            <span className="flex items-center gap-2 text-[12.5px] text-[#6b6b7b]"><s.icon size={15} style={{ color: s.tone }} /> {s.label}</span>
            <span className="block text-[26px] font-semibold leading-none tabular-nums mt-2.5" style={{ color: s.key === 'team' && s.value ? s.tone : '#17113d' }}>{loading ? '–' : s.value}</span>
          </button>
        ))}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
        {/* ── Requests ── */}
        <section className="pro-card overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 px-5 py-3.5 border-b border-[#efeff4]">
            <div className="mr-auto">
              <h2 className="text-[15px] font-semibold text-[#17113d]">{tab === 'pending' ? 'Team requests' : 'My requests'}</h2>
              <p className="text-[12.5px] text-[#8a8a98] mt-0.5">{shown.length} {shown.length === 1 ? 'request' : 'requests'}{filter !== 'all' ? ` · ${filter}` : ''}</p>
            </div>
            <div className="inline-flex rounded-lg bg-[#f1f1f6] p-0.5">
              {['all', 'pending', 'approved', 'rejected'].map(f => (
                <button key={f} onClick={() => setFilter(f)} className={`h-8 px-3 rounded-md text-[12.5px] font-medium capitalize ${filter === f ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>{f}</button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="p-5 space-y-3">{[0, 1, 2].map(i => <div key={i} className="h-16 rounded-xl bg-[#f4f4f8] animate-pulse" />)}</div>
          ) : shown.length === 0 ? (
            tab === 'my' && filter === 'all' ? (
              <div className="p-8 text-center">
                <span className="w-14 h-14 mx-auto rounded-2xl bg-[#e8f5ec] text-[#2f8f4e] flex items-center justify-center"><CheckCircle size={26} /></span>
                <h3 className="text-[17px] font-semibold text-[#17113d] mt-4">Your attendance is all in order</h3>
                <p className="text-[13px] text-[#8a8a98] mt-1">When you raise a correction it appears here with its status. Here's how it works:</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-6 text-left max-w-[680px] mx-auto">
                  {[[CalendarClock, 'Pick the day', 'Choose the date you need to fix.'], [Send, 'Add correct times', 'Check-in, check-out and a reason.'], [UserCheck, 'Manager approves', 'Your record updates automatically.']].map(([I, t, d], i) => (
                    <div key={t} className="p-4 rounded-xl border border-[#ececf2] bg-[#fafafc]">
                      <div className="flex items-center gap-2"><span className="pro-step">{i + 1}</span><I size={15} className="text-[#2a2260]" /></div>
                      <p className="text-[13.5px] font-semibold text-[#17113d] mt-3">{t}</p>
                      <p className="text-[12px] text-[#8a8a98] mt-0.5">{d}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-center py-14 px-6">
                <Inbox size={28} className="mx-auto text-[#c4c4cf]" />
                <p className="text-[14px] font-semibold text-[#17113d] mt-2">{tab === 'pending' ? 'Nothing waiting for your approval' : `No ${filter} requests`}</p>
                <p className="text-[12.5px] text-[#8a8a98] mt-1">{tab === 'pending' ? 'New requests from your team will show up here.' : 'Try another status.'}</p>
              </div>
            )
          ) : (
            <ul>
              {shown.map(r => {
                const st = STATUS[r.status] || STATUS.pending;
                const d = new Date(String(r.date).slice(0, 10) + 'T00:00:00');
                const canAct = tab === 'pending' && r.status === 'pending' && r.canAct && r.employee?._id !== user?._id;
                const name = `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim();
                return (
                  <li key={r._id} className="rg-row pro-item" style={{ boxShadow: `inset 3px 0 0 ${st.bar}` }}>
                    <span className="w-[52px] h-[56px] rounded-xl bg-[#f6f6f9] flex flex-col items-center justify-center flex-shrink-0">
                      <span className="text-[10.5px] font-semibold uppercase text-[#9a9aa8]">{d.toLocaleDateString('en-US', { month: 'short' })}</span>
                      <span className="text-[19px] font-semibold text-[#17113d] leading-none mt-0.5">{d.getDate()}</span>
                      <span className="text-[10px] text-[#9a9aa8] mt-0.5">{d.toLocaleDateString('en-US', { weekday: 'short' })}</span>
                    </span>
                    <span className="flex-1 min-w-0">
                      {tab === 'pending' && <span className="block text-[13.5px] font-semibold text-[#17113d] truncate">{name} {r.employee?.employeeId && <span className="text-[11px] font-semibold text-[#6b6b7b] bg-[#f1f1f5] px-1.5 py-0.5 rounded ml-1 font-mono">{r.employee.employeeId}</span>}</span>}
                      <span className="flex flex-wrap items-center gap-2 mt-0.5">
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#17113d] bg-[#f4f4f8] px-2.5 py-1 rounded-lg"><LogIn size={13} className="text-[#2f8f4e]" />{r.checkIn ? fmt.time(r.checkIn) : '—'}</span>
                        <span className="text-[#c4c4cf]">→</span>
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#17113d] bg-[#f4f4f8] px-2.5 py-1 rounded-lg"><LogOut size={13} className="text-[#b84a4a]" />{r.checkOut ? fmt.time(r.checkOut) : '—'}</span>
                        {r.requestedHours != null && <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#4a4a5a]"><Clock size={13} />{fmt.hours(r.requestedHours)}</span>}
                      </span>
                      <span className="block text-[12.5px] text-[#6b6b7b] mt-1.5 truncate"><span className="text-[#9a9aa8]">Reason:</span> {r.reason}{r.description ? ` — ${r.description}` : ''}</span>
                      {r.rejectionReason && <span className="block text-[12.5px] text-[#b84a4a] mt-0.5 truncate">Rejected: {r.rejectionReason}</span>}
                    </span>
                    <span className="flex items-center gap-1.5 flex-shrink-0">
                      <span className="inline-flex items-center h-6 px-2.5 rounded-md text-[11.5px] font-semibold" style={{ color: st.fg, background: st.bg }}>{st.label}</span>
                      {canAct && (
                        <>
                          <button onClick={() => setConfirmAct({ id: r._id, action: 'approved', name })} disabled={!!actionLoading} className="pro-btn is-sm !bg-[#2f8f4e] !border-[#2f8f4e] !text-white hover:!bg-[#277a42]"><CheckCircle size={13} /> Approve</button>
                          <button onClick={() => setConfirmAct({ id: r._id, action: 'rejected', name })} disabled={!!actionLoading} title="Reject" className="pro-icon hover:!text-[#b84a4a] hover:!border-[#f1c9c9]"><XCircle size={14} /></button>
                        </>
                      )}
                      <button onClick={() => setDetailReq(r)} className="pro-btn is-sm"><Eye size={13} /> View</button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* ── Recent days: which ones need fixing ── */}
        <aside className="pro-card overflow-hidden xl:sticky xl:top-4">
          <div className="px-5 py-4 border-b border-[#efeff4]">
            <h2 className="text-[14px] font-semibold text-[#17113d]">Your last 7 working days</h2>
            <p className={`text-[12px] mt-0.5 inline-flex items-center gap-1.5 ${needFix ? 'text-[#b84a4a]' : 'text-[#2f8f4e]'}`}>
              {needFix ? <><AlertTriangle size={12} /> {needFix} {needFix === 1 ? 'day needs' : 'days need'} attention</> : <><CheckCircle size={12} /> Nothing to fix</>}
            </p>
          </div>
          <ul className="p-2">
            {recentDays.map(d => {
              const ds = ymd(d);
              const s = dayState(d);
              return (
                <li key={ds}>
                  <button onClick={() => openFor(ds)} className={`co-service group ${s.fix ? 'rg-needs' : ''}`}>
                    <span className="w-10 h-11 rounded-lg bg-[#f6f6f9] flex flex-col items-center justify-center flex-shrink-0">
                      <span className="text-[9.5px] font-semibold uppercase text-[#9a9aa8]">{d.toLocaleDateString('en-US', { weekday: 'short' })}</span>
                      <span className="text-[15px] font-semibold text-[#17113d] leading-none">{d.getDate()}</span>
                    </span>
                    <span className="flex-1 min-w-0 text-left">
                      <span className="block text-[13px] font-medium text-[#17113d]">{d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                      <span className="inline-flex items-center h-5 px-1.5 rounded-md text-[10.5px] font-semibold mt-0.5" style={{ color: s.fg, background: s.bg }}>{s.label}</span>
                    </span>
                    {s.fix
                      ? <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#2a2260]"><Wrench size={12} /> Fix</span>
                      : <ChevronRight size={14} className="text-[#d0d0da] group-hover:text-[#2a2260]" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="px-5 py-3 border-t border-[#efeff4] text-[11.5px] text-[#9a9aa8]">Pick any day — the form opens on that date.</p>
        </aside>
      </div>

      {/* The one regularization form in the product — the same dialog Home and
          My Attendance open, so a request looks the same wherever it is raised. */}
      {modal && (
        <RegularizeModal
          date={formDate}
          onClose={() => setModal(false)}
          onDone={() => { setModal(false); load(); }}
        />
      )}

      {/* Approve / reject confirmation */}
      {confirmAct && (
        <Portal>
          <div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && setConfirmAct(null)}>
            <div className="bd-modal w-full max-w-[400px] p-6">
              <span className={`w-11 h-11 rounded-xl flex items-center justify-center ${confirmAct.action === 'approved' ? 'bg-[#e8f5ec] text-[#2f8f4e]' : 'bg-[#fdeeee] text-[#b84a4a]'}`}>
                {confirmAct.action === 'approved' ? <CheckCircle size={20} /> : <XCircle size={20} />}
              </span>
              <h3 className="text-[16px] font-semibold text-[#17113d] mt-4">{confirmAct.action === 'approved' ? 'Approve' : 'Reject'} this correction?</h3>
              <p className="text-[13px] text-[#6b6b7b] mt-1">{confirmAct.name ? <><b className="text-[#17113d] font-medium">{confirmAct.name}</b>'s</> : 'This'} attendance {confirmAct.action === 'approved' ? 'will be updated with the requested times.' : 'will stay as it is.'}</p>
              <div className="flex justify-end gap-2 mt-6">
                <button onClick={() => setConfirmAct(null)} className="pro-btn">Cancel</button>
                <button onClick={() => { const c = confirmAct; setConfirmAct(null); handleAction(c.id, c.action, c.reason); }}
                  className={`pro-btn !text-white ${confirmAct.action === 'approved' ? '!bg-[#2f8f4e] !border-[#2f8f4e]' : '!bg-[#b84a4a] !border-[#b84a4a]'}`}>
                  {confirmAct.action === 'approved' ? 'Approve' : 'Reject'}
                </button>
              </div>
            </div>
          </div>
        </Portal>
      )}

      {/* Request details + approval timeline modal */}
      {detailReq && (
        <LeaveDetailModal
          leave={detailReq}
          kind="regularization"
          onClose={() => setDetailReq(null)}
          canAct={tab === 'pending' && detailReq.status === 'pending' && !!detailReq.canAct && detailReq.employee?._id !== user?._id}
          defaultView={tab === 'my' ? 'timeline' : 'details'}
          onApprove={(x, comment) => { setDetailReq(null); setConfirmAct({ id: x._id, action: 'approved', reason: comment, name: `${x.employee?.firstName || ''} ${x.employee?.lastName || ''}`.trim() }); }}
          onReject={(x, comment) => { setDetailReq(null); setConfirmAct({ id: x._id, action: 'rejected', reason: comment, name: `${x.employee?.firstName || ''} ${x.employee?.lastName || ''}`.trim() }); }}
        />
      )}
    </div>
  );
}
