import React, { useState, useEffect } from 'react';
import { Plus, Check, CheckCheck, X, Home, Eye, Clock, Send, UserCheck, Laptop, CalendarCheck } from 'lucide-react';
import FlowGuide from '../components/FlowGuide';
import api from '../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { isApprover } from '../utils/roles';
import LeaveDetailModal from '../components/LeaveDetailModal';
import RequestShell, { Field, inputClass } from '../components/requests/RequestShell';

const STATUS_STYLE = {
  pending: 'bg-amber-100 text-amber-700',
  approved: 'bg-emerald-100 text-emerald-700',
  rejected: 'bg-red-100 text-red-700',
};

export default function WFHRequests() {
  const { user } = useAuth();
  const [myRequests, setMyRequests] = useState([]);
  const [pending, setPending] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [rejectModal, setRejectModal] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [form, setForm] = useState({ date: new Date().toLocaleDateString('en-CA'), reason: '' });
  const [saving, setSaving] = useState(false);
  const [actionLoading, setActionLoading] = useState('');
  const [tab, setTab] = useState(user?.role === 'team_member' ? 'my' : 'pending');
  const [detailWfh, setDetailWfh] = useState(null);

  const load = () => {
    setLoading(true);
    const calls = [api.get('/wfh/my')];
    if (isApprover(user)) calls.push(api.get('/wfh/pending'));
    Promise.all(calls).then(([myRes, pendingRes]) => {
      setMyRequests(myRes.data.data || []);
      if (pendingRes) setPending(pendingRes.data.data || []);
    }).catch(err => toast.error(err.response?.data?.message || 'Failed to load WFH requests')).finally(() => setLoading(false));
  };

  useEffect(() => { if (user !== undefined) load(); }, [user?.role]);
  useEffect(() => { if (user?.role === 'team_member') setTab('my'); }, [user?.role]);

  const handleSubmit = async () => {
    if (!form.date) return toast.error('Pick a date');
    if (!form.reason.trim()) return toast.error('Reason is required');
    setSaving(true);
    try {
      await api.post('/wfh', form);
      toast.success('WFH request submitted!');
      setModal(false); setForm({ date: new Date().toLocaleDateString('en-CA'), reason: '' });
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
    finally { setSaving(false); }
  };

  const handleAction = async (id, action, reason, approveAll = false) => {
    setActionLoading(id);
    try {
      await api.put(`/wfh/${id}/action`, { action, rejectionReason: reason, approveAll });
      toast.success(approveAll ? 'All levels approved' : `WFH request ${action}`);
      setRejectModal(null); setRejectReason(''); load();
    } catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
    finally { setActionLoading(''); }
  };

  const pendingCount = pending.filter(r => r.status === 'pending').length;
  const displayList = tab === 'my' ? myRequests : pending;

  /* Numbers that answer "where do I stand?" */
  const now = new Date();
  const D0 = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00');
  const thisMonth = myRequests.filter(r => { const d = D0(r.date); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); });
  const approvedMonth = thisMonth.filter(r => r.status === 'approved').length;
  const waiting = myRequests.filter(r => r.status === 'pending').length;
  const todayKey = now.toLocaleDateString('en-CA');
  const upcoming = myRequests
    .filter(r => r.status !== 'rejected' && String(r.date).slice(0, 10) >= todayKey)
    .sort((a, b) => D0(a.date) - D0(b.date))[0];
  const stage = waiting > 0 ? 1 : upcoming ? 2 : -1;
  const PILL = { pending: 'bg-[#fdf4e3] text-[#a06a0a]', approved: 'bg-[#e8f5ec] text-[#2f8f4e]', rejected: 'bg-[#fdecec] text-[#c43b3b]' };

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      {/* ── Header ── */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Work from home</h1>
          <p className="text-[13px] text-[#8a8a98] mt-0.5">Ask a day ahead, work from anywhere, and your attendance stays right.</p>
        </div>
        <button onClick={() => setModal(true)} className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] flex items-center gap-1.5 shadow-[0_10px_22px_-12px_rgba(42,34,96,.8)]">
          <Plus size={15} /> Request WFH
        </button>
      </div>

      {/* ── How it works + where you are ── */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1fr] gap-5">
        <section className="att-kpi !p-6">
          <div className="flex items-center justify-between mb-5">
            <p className="text-[15px] font-semibold text-[#17113d]">How it works</p>
            {stage >= 0 && <span className="text-[11.5px] font-semibold px-2.5 py-1 rounded-full bg-[#ecebf3] text-[#2a2260]">You're at step {stage + 1}</span>}
          </div>
          <FlowGuide active={stage} steps={[
            { icon: Send, title: 'Request', text: 'Pick the day and add a short reason' },
            { icon: UserCheck, title: 'Manager review', text: 'Your manager gets it instantly' },
            { icon: Laptop, title: 'Work remotely', text: 'Check in from home as usual' },
            { icon: CalendarCheck, title: 'Counted present', text: 'Attendance marks it as WFH' },
          ]} />
        </section>
        <section className="grid grid-cols-2 gap-4">
          <div className="att-kpi !p-5 flex flex-col">
            <span className="w-9 h-9 rounded-xl bg-[#e8f5ec] text-[#2f8f4e] flex items-center justify-center"><Home size={17} /></span>
            <p className="text-[28px] font-semibold text-[#17113d] mt-3 leading-none tabular-nums">{approvedMonth}</p>
            <p className="text-[12px] text-[#8a8a98] mt-1.5">WFH days approved this month</p>
          </div>
          <div className="att-kpi !p-5 flex flex-col">
            <span className="w-9 h-9 rounded-xl bg-[#fdf4e3] text-[#a06a0a] flex items-center justify-center"><Clock size={17} /></span>
            <p className="text-[28px] font-semibold text-[#17113d] mt-3 leading-none tabular-nums">{waiting}</p>
            <p className="text-[12px] text-[#8a8a98] mt-1.5">Waiting for approval</p>
          </div>
          <div className="col-span-2 rounded-2xl px-4 py-3 bg-[#f2f1f9] text-[#2a2260] text-[12.5px] flex items-center gap-2.5">
            <CalendarCheck size={16} className="flex-shrink-0" />
            {upcoming
              ? <span>Next WFH day: <b className="font-semibold">{D0(upcoming.date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })}</b>{upcoming.status === 'pending' ? ' · awaiting approval' : ''}</span>
              : <span>No WFH days planned. Need one? Request it in a few seconds.</span>}
          </div>
        </section>
      </div>

      {/* ── Requests ── */}
      <section className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden">
        <div className="flex items-center gap-5 px-5 py-3.5 border-b border-[#efeff4]">
          {isApprover(user) ? [['my', 'My requests', 0], ['pending', 'Team to review', pendingCount]].map(([id, label, n]) => (
            <button key={id} onClick={() => setTab(id)}
              className={`relative h-9 text-[14px] transition-colors ${tab === id ? 'font-semibold text-[#17113d]' : 'font-medium text-[#8a8a98] hover:text-[#17113d]'}`}>
              {label}
              {n > 0 && <span className="ml-1.5 text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-[#fdf4e3] text-[#a06a0a]">{n}</span>}
              {tab === id && <span className="nx-ul absolute left-0 right-0 -bottom-[15px] h-[2.5px] rounded-full bg-[#2a2260]" />}
            </button>
          )) : <h2 className="text-[15px] font-semibold text-[#17113d]">My requests</h2>}
        </div>

        {loading ? (
          <div className="flex justify-center py-16"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
        ) : displayList.length === 0 ? (
          <div className="text-center py-14 px-6">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#ecebf3] flex items-center justify-center text-[#2a2260]"><Home size={24} /></div>
            <p className="text-[14.5px] font-semibold text-[#17113d] mt-4">{tab === 'pending' ? 'Nothing to review' : 'No WFH requests yet'}</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-1">{tab === 'pending' ? "You're all caught up." : 'Your requests and their approval status will show up here.'}</p>
          </div>
        ) : (
          <div className="divide-y divide-[#f1f1f5]">
            {displayList.map(r => {
              const d = D0(r.date);
              const canAct = tab === 'pending' && r.status === 'pending' && r.canAct && r.employee?._id !== user?._id;
              return (
                <div key={r._id} className="px-5 py-4 flex items-center gap-4 hover:bg-[#fafafc] transition-colors">
                  <span className="w-[46px] h-[50px] rounded-xl bg-[#f6f6f9] flex flex-col items-center justify-center flex-shrink-0">
                    <span className="text-[10px] font-semibold uppercase text-[#9a9aa8]">{d.toLocaleDateString('en-US', { month: 'short' })}</span>
                    <span className="text-[17px] font-semibold text-[#17113d] leading-none mt-0.5">{d.getDate()}</span>
                  </span>
                  <div className="flex-1 min-w-0">
                    {tab === 'pending' && <p className="text-[12px] text-[#8a8a98] mb-0.5"><span className="font-semibold text-[#17113d]">{r.employee?.firstName} {r.employee?.lastName}</span> · {r.employee?.department}</p>}
                    <p className="text-[14px] font-semibold text-[#17113d]">{d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
                    <p className="text-[12.5px] text-[#8a8a98] mt-0.5 truncate">{r.reason}</p>
                    {r.rejectionReason && <p className="text-[12px] text-[#c43b3b] mt-0.5 truncate">Not approved: {r.rejectionReason}</p>}
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className={`min-w-[78px] text-center text-[11.5px] px-2.5 py-1 rounded-full font-semibold capitalize ${PILL[r.status] || 'bg-[#f1f1f5] text-[#6b6b7b]'}`}>{r.status}</span>
                    {canAct && (
                      <>
                        <button onClick={() => handleAction(r._id, 'approved')} disabled={!!actionLoading} className="hm-act hm-act-ok"><Check size={14} /> Approve</button>
                        <button onClick={() => handleAction(r._id, 'approved', undefined, true)} disabled={!!actionLoading} className="hm-act hm-act-view" title="Approve all levels"><CheckCheck size={14} /></button>
                        <button onClick={() => { setRejectModal(r._id); setRejectReason(''); }} className="hm-act hm-act-no" title="Reject"><X size={14} /></button>
                      </>
                    )}
                    <button onClick={() => setDetailWfh(r)} className="att-icon-btn" title="View details"><Eye size={15} /></button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {detailWfh && (
        <LeaveDetailModal
          leave={detailWfh}
          kind="wfh"
          onClose={() => setDetailWfh(null)}
          canAct={tab === 'pending' && detailWfh.status === 'pending' && !!detailWfh.canAct && detailWfh.employee?._id !== user?._id}
          onApprove={(x, comment) => { setDetailWfh(null); handleAction(x._id, 'approved', comment); }}
          onApproveAll={tab === 'pending' && detailWfh.status === 'pending' && !!detailWfh.canAct
            ? (x, comment) => { setDetailWfh(null); handleAction(x._id, 'approved', comment, true); }
            : undefined}
          onReject={(x, comment) => { setDetailWfh(null); setRejectModal(x._id); setRejectReason(comment || ''); }}
        />
      )}

      {modal && (
        <RequestShell title="Apply for WFH" onClose={() => setModal(false)} onSubmit={handleSubmit}
          submitting={saving} submitLabel="Submit">
          <div className="space-y-4 max-w-2xl">
            <Field label="Date" required>
              <input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })}
                className={inputClass} />
            </Field>
            <Field label="Reason" required>
              <textarea value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} rows={3}
                placeholder="Why do you need to work from home?"
                className={`${inputClass} resize-none`} />
            </Field>
          </div>
        </RequestShell>
      )}

      {rejectModal && (
        <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl p-6">
            <h3 className="font-display font-semibold text-slate-800 mb-4">Reject WFH Request</h3>
            <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)} rows={3} placeholder="Reason (optional)..."
              className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-base focus:outline-none focus:border-brand-400 resize-none mb-4" />
            <div className="flex gap-3">
              <button onClick={() => setRejectModal(null)} className="flex-1 border border-slate-200 text-slate-600 py-2.5 rounded-xl text-base font-medium hover:bg-slate-50">Cancel</button>
              <button onClick={() => handleAction(rejectModal, 'rejected', rejectReason)} disabled={!!actionLoading}
                className="flex-1 bg-red-500 hover:bg-red-400 text-white py-2.5 rounded-xl text-base font-medium transition-colors disabled:opacity-60">
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
