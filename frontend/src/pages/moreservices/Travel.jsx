import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Plane, X, Check, Trash2, TrainFront, Bus, Car, MapPin, UserCheck, Receipt, SlidersHorizontal, Loader2, Info, AlertTriangle } from 'lucide-react';
import FlowGuide from '../../components/FlowGuide';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { isApprover, isFullAccess } from '../../utils/roles';
import Modal, { Field, inputCls } from '../../components/page/Modal';
import useSortable from '../../components/table/useSortable';
import SortableTh from '../../components/table/SortableTh';
import { askConfirm } from '../../utils/confirm';

const STATUS_COLOR = {
  pending:  'bg-amber-100 text-amber-700',
  approved: 'bg-emerald-100 text-emerald-700',
  rejected: 'bg-red-100 text-red-600',
};

const VIEW_TABS = ['My Requests', 'All (Admin)'];

/* HR: optional company-wide travel limits. Empty means no limit. */
const POLICY_FIELDS = [
  ['maxTripDays', 'Longest trip (days)', 'Any length', '1'],
  ['advanceNoticeDays', 'Request at least (days before)', 'Any time', '0'],
  ['maxCostPerTrip', 'Max estimated cost per trip (₹)', 'No limit', '1'],
  ['maxCostPerDay', 'Max estimated cost per day (₹)', 'No limit', '1'],
];
function PolicyEditor({ policy, onClose, onSaved }) {
  const [v, setV] = useState(() => Object.fromEntries(POLICY_FIELDS.map(([k]) => [k, policy?.[k] ?? ''])));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api.put('/travel/policy', v); toast.success('Travel policy saved'); onSaved(); onClose(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Travel policy" sub="Optional limits for every trip request. Empty means no limit." onClose={onClose}
      footer={<><button onClick={onClose} className="h-10 px-3.5 rounded-xl border border-[#e2e2ea] bg-white text-[13px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8]">Cancel</button><button onClick={save} disabled={busy} className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] inline-flex items-center gap-1.5 disabled:opacity-50">{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save policy</button></>}>
      <div className="grid sm:grid-cols-2 gap-3">
        {POLICY_FIELDS.map(([k, label, ph, min]) => (
          <Field key={k} label={label}><input type="number" min={min} value={v[k]} placeholder={ph} onChange={e => setV(s => ({ ...s, [k]: e.target.value }))} className={inputCls} /></Field>))}
      </div>
      <p className="text-[12px] text-[#8a8a98]">Applies to new requests only. A request outside the policy is stopped with a clear message; trips already requested are not touched. People enter an “estimated cost” when they plan a trip.</p>
    </Modal>
  );
}

export default function Travel() {
  const { user } = useAuth();
  const isAdmin = isApprover(user);

  const [view, setView]         = useState('My Requests');
  const [requests, setRequests] = useState([]);
  const [loading, setLoading]   = useState(true);
  const [modal, setModal]       = useState(false);
  const [saving, setSaving]     = useState(false);
  const [form, setForm]         = useState({ destination: '', purpose: '', fromDate: '', toDate: '', transport: 'Flight', estimatedCost: '' });
  const [policy, setPolicy]     = useState(null);
  const [policyOpen, setPolicyOpen] = useState(false);
  const isHr = isFullAccess(user);
  const loadPolicy = useCallback(() => { api.get('/travel/policy').then(r => setPolicy(r.data.data || {})).catch(() => {}); }, []);
  useEffect(() => { loadPolicy(); }, [loadPolicy]);

  const [rejectModal, setRejectModal] = useState(null); // { id }
  const [rejectReason, setRejectReason] = useState('');

  const load = useCallback(() => {
    const endpoint = (isAdmin && view === 'All (Admin)') ? '/travel' : '/travel/my';
    setLoading(true);
    api.get(endpoint)
      .then(r => setRequests(r.data.data || []))
      .catch(err => toast.error(err.response?.data?.message || 'Failed to load'))
      .finally(() => setLoading(false));
  }, [view, isAdmin]);

  useEffect(load, [load]);

  const sort = useSortable(requests, {
    id: 'travel-requests',
    columns: {
      employee: r => [r.employee?.firstName, r.employee?.lastName].filter(Boolean).join(' '),
      destination: 'destination',
      purpose: 'purpose',
      from: { get: r => r.fromDate, type: 'date' },
      to: { get: r => r.toDate, type: 'date' },
      transport: 'transport',
      status: 'status',
    },
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/travel', form);
      toast.success('Travel request submitted!');
      setModal(false);
      setForm({ destination: '', purpose: '', fromDate: '', toDate: '', transport: 'Flight', estimatedCost: '' });
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to submit');
    } finally {
      setSaving(false);
    }
  };

  const handleAction = async (id, action, rejectionReason = null) => {
    try {
      await api.put(`/travel/${id}/action`, { action, rejectionReason });
      toast.success(`Request ${action}d`);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed');
    }
  };

  const confirmReject = async () => {
    if (!rejectReason.trim()) return;
    await handleAction(rejectModal.id, 'reject', rejectReason);
    setRejectModal(null);
    setRejectReason('');
  };

  const handleCancel = async (id) => {
    if (!await askConfirm('Cancel this travel request?')) return;
    try {
      await api.delete(`/travel/${id}`);
      toast.success('Cancelled');
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed');
    }
  };

  const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

  const MODE = { Flight: Plane, Train: TrainFront, Bus: Bus, Car: Car, Cab: Car };
  const PILL = { pending: 'bg-[#fdf4e3] text-[#a06a0a]', approved: 'bg-[#e8f5ec] text-[#2f8f4e]', rejected: 'bg-[#fdecec] text-[#c43b3b]' };
  const today0 = new Date(); today0.setHours(0, 0, 0, 0);
  const nextTrip = requests.filter(r => r.status === 'approved' && r.fromDate && new Date(r.fromDate) >= today0).sort((a, b) => new Date(a.fromDate) - new Date(b.fromDate))[0];
  const nights = (r) => r.fromDate && r.toDate ? Math.max(0, Math.round((new Date(r.toDate) - new Date(r.fromDate)) / 86400000)) : 0;
  const allView = view === 'All (Admin)';

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Travel</h1>
          <p className="text-[13px] text-[#8a8a98] mt-0.5">Plan work trips, get them approved, and keep every journey in one place.</p>
        </div>
        {isAdmin && (
          <div className="inline-flex rounded-xl bg-white border border-[#ececf2] p-1">
            {VIEW_TABS.map(t => (
              <button key={t} onClick={() => setView(t)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium transition-all ${view === t ? 'bg-[#2a2260] text-white' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>{t === 'All (Admin)' ? 'Everyone' : 'Mine'}</button>
            ))}
          </div>
        )}
        {isHr && <button onClick={() => setPolicyOpen(true)} className="h-10 px-3.5 rounded-xl border border-[#e2e2ea] bg-white text-[13px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] flex items-center gap-1.5"><SlidersHorizontal size={14} /> Travel policy</button>}
        <button onClick={() => setModal(true)} className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] flex items-center gap-1.5 shadow-[0_10px_22px_-12px_rgba(42,34,96,.8)]"><Plus size={15} /> Plan a trip</button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.4fr] gap-5">
        <section className="att-today !p-6 flex flex-col justify-between min-h-[170px]">
          <p className="text-[11px] font-bold uppercase tracking-[.18em] text-white/55 flex items-center gap-2"><Plane size={13} /> Next trip</p>
          {nextTrip ? (
            <div className="mt-3">
              <p className="text-[26px] font-semibold leading-tight">{nextTrip.destination}</p>
              <p className="text-[13px] text-white/65 mt-1">{fmtDate(nextTrip.fromDate)} → {fmtDate(nextTrip.toDate)} · {nextTrip.transport}</p>
              <p className="mt-3 inline-flex items-center gap-2 text-[12px] font-semibold px-3 py-1 rounded-full bg-white/10">
                {Math.max(0, Math.round((new Date(nextTrip.fromDate) - today0) / 86400000))} days to go
              </p>
            </div>
          ) : (
            <div className="mt-3">
              <p className="text-[20px] font-semibold">No trips coming up</p>
              <p className="text-[13px] text-white/60 mt-1">When a trip is approved, it shows up here with a countdown.</p>
            </div>
          )}
        </section>
        <section className="att-kpi !p-6">
          <p className="text-[15px] font-semibold text-[#17113d] mb-5">How a trip works</p>
          <FlowGuide steps={[
            { icon: MapPin, title: 'Plan', text: 'Where, when and how you travel' },
            { icon: UserCheck, title: 'Approval', text: 'Your manager signs it off' },
            { icon: Plane, title: 'Travel', text: 'Marked on duty while away' },
            { icon: Receipt, title: 'Claim', text: 'Submit expenses under Claims' },
          ]} />
        </section>
      </div>

      <section className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#efeff4]">
          <h2 className="text-[15px] font-semibold text-[#17113d]">{allView ? 'All travel requests' : 'My trips'}</h2>
          <span className="text-[12px] text-[#9a9aa8]">{requests.length} request{requests.length === 1 ? '' : 's'}</span>
        </div>
        {loading ? (
          <div className="flex justify-center py-16"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
        ) : requests.length === 0 ? (
          <div className="text-center py-14 px-6">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#e6f6fc] flex items-center justify-center text-[#1b7fa6]"><Plane size={24} /></div>
            <p className="text-[14.5px] font-semibold text-[#17113d] mt-4">No trips yet</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-1">Going somewhere for work? Plan it here and your manager is notified.</p>
            <button onClick={() => setModal(true)} className="mt-5 h-9 px-4 rounded-xl border border-[#e2e2ea] text-[12.5px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] inline-flex items-center gap-1.5"><Plus size={14} /> Plan a trip</button>
          </div>
        ) : (
          <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
            {sort.sorted.map(r => {
              const Mode = MODE[r.transport] || Plane;
              return (
                <div key={r._id} className="group relative rounded-2xl border border-[#ececf2] overflow-hidden flex hover:border-[#dcdbe8] hover:shadow-[0_18px_34px_-26px_rgba(23,17,61,.45)] transition-all">
                  <div className="flex-1 p-4 min-w-0">
                    {allView && <p className="text-[12px] text-[#8a8a98] mb-1"><span className="font-semibold text-[#17113d]">{r.employee?.firstName} {r.employee?.lastName}</span> · {r.employee?.department}</p>}
                    <div className="flex items-center gap-2">
                      <p className="text-[16px] font-semibold text-[#17113d] truncate">{r.destination}</p>
                      <span className={`text-[11px] px-2 py-0.5 rounded-full font-semibold capitalize ${PILL[r.status] || 'bg-[#f1f1f5] text-[#6b6b7b]'}`}>{r.status}</span>
                    </div>
                    <p className="text-[12.5px] text-[#8a8a98] mt-0.5 truncate" title={r.purpose}>{r.purpose || 'No purpose given'}</p>
                    <div className="mt-3 flex items-center gap-2 text-[12.5px] text-[#34324b]">
                      <span className="font-semibold">{fmtDate(r.fromDate)}</span>
                      <span className="flex-1 h-px border-t border-dashed border-[#cfcde0] relative"><Mode size={13} className="absolute left-1/2 -translate-x-1/2 -top-[7px] bg-white text-[#2a2260] px-0.5 box-content" /></span>
                      <span className="font-semibold">{fmtDate(r.toDate)}</span>
                    </div>
                    {r.estimatedCost != null && <p className="text-[12px] text-[#8a8a98] mt-2">Estimated cost <span className="font-semibold text-[#17113d]">₹{Number(r.estimatedCost).toLocaleString('en-IN')}</span></p>}
                    {r.status === 'rejected' && r.rejectionReason && <p className="text-[12px] text-[#c43b3b] mt-2 truncate">Reason: {r.rejectionReason}</p>}
                  </div>
                  <div className="w-[96px] flex-shrink-0 border-l border-dashed border-[#e2e2ea] bg-[#fbfbfd] flex flex-col items-center justify-center gap-2 p-3">
                    <span className="w-10 h-10 rounded-xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center"><Mode size={18} /></span>
                    <span className="text-[11px] text-[#8a8a98]">{nights(r)} night{nights(r) === 1 ? '' : 's'}</span>
                    {allView && r.status === 'pending' && isAdmin ? (
                      <div className="flex gap-1">
                        <button onClick={() => handleAction(r._id, 'approve')} title="Approve" className="w-8 h-8 rounded-lg bg-[#e8f5ec] text-[#2f8f4e] hover:bg-[#d8efe0] flex items-center justify-center"><Check size={14} /></button>
                        <button onClick={() => setRejectModal({ id: r._id })} title="Reject" className="w-8 h-8 rounded-lg bg-[#fdecec] text-[#c43b3b] hover:bg-[#f9dcdc] flex items-center justify-center"><X size={14} /></button>
                      </div>
                    ) : !allView && r.status === 'pending' ? (
                      <button onClick={() => handleCancel(r._id)} title="Cancel" className="h-7 px-2 rounded-lg text-[11px] font-semibold text-[#c43b3b] hover:bg-[#fdecec] flex items-center gap-1"><Trash2 size={12} /> Cancel</button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {modal && (
        <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl w-full max-w-md shadow-2xl">
            <div className="flex items-center justify-between p-5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Plane size={16} className="text-blue-500"/>
                <h3 className="font-semibold text-slate-800">New Travel Request</h3>
              </div>
              <button onClick={() => setModal(false)} className="text-slate-400 hover:text-slate-600"><X size={16}/></button>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-[14px] font-medium text-slate-600 mb-1.5">Destination *</label>
                <input value={form.destination} onChange={e => setForm({ ...form, destination: e.target.value })} required
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[14px] focus:outline-none focus:border-blue-400"/>
              </div>
              <div>
                <label className="block text-[14px] font-medium text-slate-600 mb-1.5">Purpose</label>
                <textarea value={form.purpose} onChange={e => setForm({ ...form, purpose: e.target.value })} rows={2}
                  placeholder="Client meeting, conference, etc."
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[14px] focus:outline-none focus:border-blue-400 resize-none"/>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[14px] font-medium text-slate-600 mb-1.5">From *</label>
                  <input type="date" value={form.fromDate} onChange={e => setForm({ ...form, fromDate: e.target.value })} required
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[14px] focus:outline-none focus:border-blue-400"/>
                </div>
                <div>
                  <label className="block text-[14px] font-medium text-slate-600 mb-1.5">To *</label>
                  <input type="date" value={form.toDate} onChange={e => setForm({ ...form, toDate: e.target.value })} required
                    min={form.fromDate || undefined}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[14px] focus:outline-none focus:border-blue-400"/>
                </div>
              </div>
              <div>
                <label className="block text-[14px] font-medium text-slate-600 mb-1.5">Transport</label>
                <select value={form.transport} onChange={e => setForm({ ...form, transport: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[14px] focus:outline-none focus:border-blue-400">
                  {['Flight', 'Train', 'Bus', 'Car', 'Other'].map(t => <option key={t}>{t}</option>)}
                </select>
              </div>
              {(() => {
                const hasPol = policy && Object.values(policy).some(x => x != null);
                const dayMs = 864e5; const parse = (d) => Date.parse(`${d}T00:00:00Z`);
                const days = form.fromDate && form.toDate ? Math.round((parse(form.toDate) - parse(form.fromDate)) / dayMs) + 1 : null;
                const lead = form.fromDate ? Math.round((parse(form.fromDate) - parse(new Date().toISOString().slice(0, 10))) / dayMs) : null;
                const est = Number(form.estimatedCost) || 0;
                const m = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
                const issues = [];
                if (hasPol) {
                  if (policy.maxTripDays != null && days != null && days > policy.maxTripDays) issues.push(`Trips can be up to ${policy.maxTripDays} days — this one is ${days}.`);
                  if (policy.advanceNoticeDays != null && lead != null && lead < policy.advanceNoticeDays) issues.push(`Request at least ${policy.advanceNoticeDays} days before you travel.`);
                  if (policy.maxCostPerTrip != null && est > policy.maxCostPerTrip) issues.push(`Estimate is over the ${m(policy.maxCostPerTrip)} limit for a trip.`);
                  if (policy.maxCostPerDay != null && days && est / days > policy.maxCostPerDay) issues.push(`That is ${m(Math.round(est / days))} a day — the limit is ${m(policy.maxCostPerDay)}.`);
                }
                if (!hasPol) return null;
                return (
                  <div className={`rounded-lg px-3 py-2.5 text-[12.5px] space-y-1 ${issues.length ? 'bg-[#fdeeee] text-[#a63a3a]' : 'bg-[#f1f4ff] text-[#3a4a8a]'}`}>
                    <p className="flex items-center gap-1.5 font-semibold">{issues.length ? <AlertTriangle size={13} /> : <Info size={13} />} Travel policy</p>
                    {issues.length ? issues.map(i => <p key={i}>{i}</p>) : <>
                      {policy.maxTripDays != null && <p>Trips up to {policy.maxTripDays} days.</p>}
                      {policy.advanceNoticeDays != null && <p>Request at least {policy.advanceNoticeDays} days before you travel.</p>}
                      {policy.maxCostPerTrip != null && <p>Up to {m(policy.maxCostPerTrip)} per trip.</p>}
                      {policy.maxCostPerDay != null && <p>Up to {m(policy.maxCostPerDay)} per day.</p>}</>}
                  </div>);
              })()}
              <div>
                <label className="block text-[14px] font-medium text-slate-600 mb-1.5">Estimated cost (₹) <span className="text-slate-400 font-normal">(optional)</span></label>
                <input type="number" min="0" value={form.estimatedCost} onChange={e => setForm({ ...form, estimatedCost: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[14px] focus:outline-none focus:border-blue-400"/>
              </div>
              <div className="flex gap-3 pt-1">
                <button type="button" onClick={() => setModal(false)} className="flex-1 border border-slate-200 text-slate-600 py-2 rounded-lg text-[14px] font-medium hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={saving} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-2 rounded-lg text-[14px] font-semibold disabled:opacity-60">
                  {saving ? 'Submitting…' : 'Submit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {rejectModal && (
        <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl w-full max-w-md shadow-2xl">
            <div className="flex items-center justify-between p-5 border-b border-slate-100">
              <div className="flex items-center gap-2"><X size={16} className="text-red-500"/><h3 className="font-semibold text-slate-800">Reject Request</h3></div>
              <button onClick={() => { setRejectModal(null); setRejectReason(''); }} className="text-slate-400 hover:text-slate-600"><X size={16}/></button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-[14px] font-medium text-slate-600 mb-1.5">Reason for rejection *</label>
                <textarea rows={3} required value={rejectReason}
                  onChange={e => setRejectReason(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[14px] focus:outline-none focus:border-blue-400 resize-none"/>
              </div>
              <div className="flex gap-3 pt-1">
                <button type="button" onClick={() => { setRejectModal(null); setRejectReason(''); }} className="flex-1 border border-slate-200 text-slate-600 py-2 rounded-lg text-[14px] font-medium hover:bg-slate-50">Cancel</button>
                <button type="button" disabled={!rejectReason.trim()} onClick={confirmReject} className="flex-1 bg-red-600 hover:bg-red-700 text-white py-2 rounded-lg text-[14px] font-semibold disabled:opacity-60">
                  Confirm Reject
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {policyOpen && <PolicyEditor policy={policy} onClose={() => setPolicyOpen(false)} onSaved={loadPolicy} />}
    </div>
  );
}
