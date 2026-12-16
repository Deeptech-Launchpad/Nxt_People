import React, { useState, useEffect, useCallback } from 'react';
import { Plus, DollarSign, X, Check, Trash2, FileText, Upload, HeartPulse, Plane, Utensils, Laptop, Wifi, Receipt, Wallet, SlidersHorizontal, Loader2, Info, AlertTriangle } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { isApprover, isFullAccess } from '../../utils/roles';
import Modal, { Field, inputCls } from '../../components/page/Modal';
import useSortable from '../../components/table/useSortable';
import SortableTh from '../../components/table/SortableTh';
import { askConfirm } from '../../utils/confirm';

const STATUS_TABS = ['All', 'Pending', 'Approved', 'Rejected'];
const STATUS_COLOR = {
  pending:  'bg-amber-100 text-amber-700',
  approved: 'bg-emerald-100 text-emerald-700',
  rejected: 'bg-red-100 text-red-600',
};
const CLAIM_TYPES = ['Medical', 'Travel', 'Food', 'Equipment', 'Internet', 'Other'];

/* HR: optional limits per claim type. Leave a box empty for "no limit". */
function RulesEditor({ rules, onClose, onSaved }) {
  const byType = Object.fromEntries(rules.map(r => [r.claimType, r]));
  const [vals, setVals] = useState(() => Object.fromEntries(CLAIM_TYPES.map(t => [t, { monthlyLimit: byType[t]?.monthlyLimit ?? '', receiptAbove: byType[t]?.receiptAbove ?? '', maxAgeDays: byType[t]?.maxAgeDays ?? '' }])));
  const [busy, setBusy] = useState('');
  const set = (t, k, v) => setVals(s => ({ ...s, [t]: { ...s[t], [k]: v } }));
  const save = async (t) => {
    setBusy(t);
    try { await api.put(`/compensation/rules/${encodeURIComponent(t)}`, vals[t]); toast.success(`${t} rule saved`); onSaved(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save'); } finally { setBusy(''); }
  };
  return (
    <Modal wide title="Claim rules" sub="Optional limits per claim type. Empty means no limit." onClose={onClose}>
      <div className="hidden sm:grid grid-cols-[110px_1fr_1fr_1fr_70px] gap-2 text-[11.5px] font-bold uppercase tracking-wider text-[#9a9aa8] px-1">
        <span>Type</span><span>Max per month (₹)</span><span>Receipt above (₹)</span><span>Claim within (days)</span><span />
      </div>
      {CLAIM_TYPES.map(t => (
        <div key={t} className="grid grid-cols-2 sm:grid-cols-[110px_1fr_1fr_1fr_70px] gap-2 items-center">
          <b className="text-[13.5px] text-[#17113d] col-span-2 sm:col-span-1">{t}</b>
          <input type="number" min="0" aria-label={`${t} monthly limit`} placeholder="No limit" value={vals[t].monthlyLimit} onChange={e => set(t, 'monthlyLimit', e.target.value)} className={inputCls} />
          <input type="number" min="0" aria-label={`${t} receipt above`} placeholder="Never" value={vals[t].receiptAbove} onChange={e => set(t, 'receiptAbove', e.target.value)} className={inputCls} />
          <input type="number" min="1" step="1" aria-label={`${t} days`} placeholder="Any time" value={vals[t].maxAgeDays} onChange={e => set(t, 'maxAgeDays', e.target.value)} className={inputCls} />
          <button onClick={() => save(t)} disabled={busy === t} className="h-10 rounded-xl bg-[#2a2260] text-white text-[12.5px] font-semibold hover:bg-[#1f184d] disabled:opacity-50 flex items-center justify-center">{busy === t ? <Loader2 size={14} className="animate-spin" /> : 'Save'}</button>
        </div>))}
      <p className="text-[12px] text-[#8a8a98]">Rules apply to new claims only. A claim over a limit is stopped at submit with a clear message; claims already made are not touched.</p>
    </Modal>
  );
}

export default function Compensation() {
  const { user } = useAuth();
  const isAdmin = isApprover(user);

  const [view, setView]     = useState('My Claims');
  const [tab, setTab]       = useState('All');
  const [claims, setClaims] = useState([]);
  const [loading, setLoading] = useState(true);

  const [modal, setModal]   = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm]     = useState({ claimType: 'Medical', amount: '', claimDate: '', description: '', receipt: null });

  const [rules, setRules]   = useState([]);
  const [used, setUsed]     = useState({});
  const [rulesOpen, setRulesOpen] = useState(false);
  const isHr = isFullAccess(user);
  const claimMonth = (form.claimDate || '').slice(0, 7);
  const loadRules = useCallback(() => {
    api.get('/compensation/rules', { params: claimMonth ? { month: claimMonth } : {} })
      .then(r => { setRules(r.data.data || []); setUsed(r.data.used || {}); }).catch(() => {});
  }, [claimMonth]);
  useEffect(() => { loadRules(); }, [loadRules, modal]);

  const [rejectModal, setRejectModal] = useState(null); // { id }
  const [rejectReason, setRejectReason] = useState('');

  const load = useCallback(() => {
    const endpoint = (isAdmin && view === 'All (Admin)') ? '/compensation' : '/compensation/my';
    setLoading(true);
    api.get(endpoint)
      .then(r => setClaims(r.data.data || []))
      .catch(err => toast.error(err.response?.data?.message || 'Failed to load'))
      .finally(() => setLoading(false));
  }, [view, isAdmin]);

  useEffect(load, [load]);

  const filtered = tab === 'All' ? claims : claims.filter(c => c.status === tab.toLowerCase());
  const sort = useSortable(filtered, {
    id: 'compensation-claims',
    columns: {
      employee: r => [r.employee?.firstName, r.employee?.lastName].filter(Boolean).join(' '),
      type: 'claimType',
      amount: { get: r => Number(r.amount), type: 'number' },
      date: { get: r => r.claimDate, type: 'date' },
      description: 'description',
      status: 'status',
    },
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('claimType', form.claimType);
      fd.append('amount', form.amount);
      fd.append('claimDate', form.claimDate);
      fd.append('description', form.description || '');
      if (form.receipt) fd.append('receipt', form.receipt);
      await api.post('/compensation', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success('Claim submitted!');
      setModal(false);
      setForm({ claimType: 'Medical', amount: '', claimDate: '', description: '', receipt: null });
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to submit');
    } finally {
      setSaving(false);
    }
  };

  const handleAction = async (id, action, rejectionReason = null) => {
    try {
      await api.put(`/compensation/${id}/action`, { action, rejectionReason });
      toast.success(`Claim ${action}d`);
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
    if (!await askConfirm('Cancel this claim?')) return;
    try {
      await api.delete(`/compensation/${id}`);
      toast.success('Cancelled');
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed');
    }
  };

  const openReceipt = async (claim) => {
    try {
      const r = await api.get(`/compensation/${claim._id}/receipt`, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) { toast.error(err.response?.data?.message || 'Could not open receipt'); }
  };

  const fmtMoney = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

  const TYPE_LOOK = {
    Medical:   { icon: HeartPulse, bg: '#fdeeee', fg: '#b84a4a' },
    Travel:    { icon: Plane,      bg: '#e6f6fc', fg: '#1b7fa6' },
    Food:      { icon: Utensils,   bg: '#fdf4e3', fg: '#a06a0a' },
    Equipment: { icon: Laptop,     bg: '#ecebf6', fg: '#2a2260' },
    Internet:  { icon: Wifi,       bg: '#f4eefb', fg: '#6b4ba8' },
    Other:     { icon: Receipt,    bg: '#f1f1f5', fg: '#4a4a5a' },
  };
  const PILL = { pending: 'bg-[#fdf4e3] text-[#a06a0a]', approved: 'bg-[#e8f5ec] text-[#2f8f4e]', rejected: 'bg-[#fdecec] text-[#c43b3b]' };
  const sum = (st) => claims.filter(c => !st || c.status === st).reduce((a, c) => a + Number(c.amount || 0), 0);
  const byType = CLAIM_TYPES.map(t => [t, claims.filter(c => c.claimType === t).reduce((a, c) => a + Number(c.amount || 0), 0)]).filter(x => x[1] > 0);
  const totalAll = Math.max(1, sum());
  const allView = view === 'All (Admin)';

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Claims</h1>
          <p className="text-[13px] text-[#8a8a98] mt-0.5">Spent money for work? Add the receipt and get it back with your salary.</p>
        </div>
        {isAdmin && (
          <div className="inline-flex rounded-xl bg-white border border-[#ececf2] p-1">
            {['My Claims', 'All (Admin)'].map(v => (
              <button key={v} onClick={() => setView(v)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium transition-all ${view === v ? 'bg-[#2a2260] text-white' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>{v === 'All (Admin)' ? 'Everyone' : 'Mine'}</button>
            ))}
          </div>
        )}
        {isHr && <button onClick={() => setRulesOpen(true)} className="h-10 px-3.5 rounded-xl border border-[#e2e2ea] bg-white text-[13px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] flex items-center gap-1.5"><SlidersHorizontal size={14} /> Claim rules{rules.length ? ` (${rules.length})` : ''}</button>}
        <button onClick={() => setModal(true)} className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] flex items-center gap-1.5 shadow-[0_10px_22px_-12px_rgba(42,34,96,.8)]"><Plus size={15} /> New claim</button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-5">
        <section className="att-today !p-6 flex flex-col justify-between">
          <p className="text-[11px] font-bold uppercase tracking-[.18em] text-white/55 flex items-center gap-2"><Wallet size={13} /> {allView ? 'All claims' : 'Your claims'}</p>
          <div className="grid grid-cols-3 gap-3 mt-4">
            {[['Waiting', sum('pending'), '#f2c26b'], ['Approved', sum('approved'), '#7fd49b'], ['Rejected', sum('rejected'), '#f19a9a']].map(([l, v, c]) => (
              <div key={l} className="rounded-xl bg-white/[.07] border border-white/10 px-4 py-3">
                <p className="text-[11.5px] text-white/60 flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full" style={{ background: c }} />{l}</p>
                <p className="text-[20px] font-semibold mt-1.5 leading-none tabular-nums">{fmtMoney(v).replace('.00', '')}</p>
              </div>
            ))}
          </div>
          <div className="mt-5 flex items-center gap-2 text-[12px] text-white/75">
            {[['1', 'Add receipt'], ['2', 'Manager approves'], ['3', 'Paid with salary']].map(([n, t], i) => (
              <React.Fragment key={n}>
                <span className="flex items-center gap-2 whitespace-nowrap"><span className="w-6 h-6 rounded-full bg-white/10 flex items-center justify-center text-[11px] font-bold">{n}</span>{t}</span>
                {i < 2 && <span className="flex-1 h-px bg-white/15 min-w-[12px]" />}
              </React.Fragment>
            ))}
          </div>
        </section>
        <section className="att-kpi !p-6">
          <p className="text-[15px] font-semibold text-[#17113d]">Where the money went</p>
          {byType.length === 0 ? <p className="text-[12.5px] text-[#8a8a98] mt-4">Nothing claimed yet. Your spending by type will show here.</p> : (
            <>
              <div className="mt-4 h-3 rounded-full overflow-hidden flex bg-[#f1f1f5]">
                {byType.map(([t, v]) => <span key={t} className="h-full att-kpi-bar" style={{ width: `${(v / totalAll) * 100}%`, background: (TYPE_LOOK[t] || TYPE_LOOK.Other).fg }} />)}
              </div>
              <div className="mt-4 space-y-2">
                {byType.map(([t, v]) => {
                  const L = TYPE_LOOK[t] || TYPE_LOOK.Other;
                  return (
                    <div key={t} className="flex items-center gap-2.5 text-[12.5px]">
                      <span className="w-6 h-6 rounded-lg flex items-center justify-center" style={{ background: L.bg, color: L.fg }}><L.icon size={12} /></span>
                      <span className="flex-1 text-[#4a4a5a]">{t}</span>
                      <span className="font-semibold text-[#17113d] tabular-nums">{fmtMoney(v)}</span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </div>

      <section className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 px-5 py-3.5 border-b border-[#efeff4]">
          <h2 className="text-[15px] font-semibold text-[#17113d] mr-auto">{allView ? 'All claims' : 'My claims'}</h2>
          <div className="inline-flex rounded-xl bg-[#f1f1f6] p-1">
            {STATUS_TABS.map(t => (
              <button key={t} onClick={() => setTab(t)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium transition-all ${tab === t ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>{t}</button>
            ))}
          </div>
        </div>
        {loading ? (
          <div className="flex justify-center py-16"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-14 px-6">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#e8f5ec] flex items-center justify-center text-[#2f8f4e]"><Receipt size={24} /></div>
            <p className="text-[14.5px] font-semibold text-[#17113d] mt-4">No claims here</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-1">Snap your receipt, add the amount, and you're done.</p>
            <button onClick={() => setModal(true)} className="mt-5 h-9 px-4 rounded-xl border border-[#e2e2ea] text-[12.5px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] inline-flex items-center gap-1.5"><Plus size={14} /> New claim</button>
          </div>
        ) : (
          <div className="divide-y divide-[#f1f1f5]">
            {sort.sorted.map(c => {
              const L = TYPE_LOOK[c.claimType] || TYPE_LOOK.Other;
              return (
                <div key={c._id} className="px-5 py-4 flex items-center gap-4 hover:bg-[#fafafc] transition-colors">
                  <span className="w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: L.bg, color: L.fg }}><L.icon size={19} /></span>
                  <div className="flex-1 min-w-0">
                    {allView && <p className="text-[12px] text-[#8a8a98]"><span className="font-semibold text-[#17113d]">{c.employee?.firstName} {c.employee?.lastName}</span> · {c.employee?.department}</p>}
                    <p className="text-[14px] font-semibold text-[#17113d]">{c.claimType} <span className="font-normal text-[12.5px] text-[#9a9aa8]">· {fmtDate(c.claimDate)}</span></p>
                    <p className="text-[12.5px] text-[#8a8a98] truncate" title={c.description}>{c.description || 'No description'}</p>
                    {c.status === 'rejected' && c.rejectionReason && <p className="text-[12px] text-[#c43b3b] truncate">Reason: {c.rejectionReason}</p>}
                  </div>
                  <p className="text-[16px] font-semibold text-[#17113d] tabular-nums">{fmtMoney(c.amount)}</p>
                  {c.receiptUrl
                    ? <button onClick={() => openReceipt(c)} className="h-8 px-2.5 rounded-lg bg-[#f6f6f9] text-[#2a2260] hover:bg-[#ecebf3] text-[12px] font-semibold inline-flex items-center gap-1"><FileText size={12} /> Receipt</button>
                    : <span className="text-[11.5px] text-[#c4c4cf] w-[72px] text-center">No receipt</span>}
                  <span className={`min-w-[78px] text-center text-[11.5px] px-2.5 py-1 rounded-full font-semibold capitalize ${PILL[c.status] || 'bg-[#f1f1f5]'}`}>{c.status}</span>
                  {allView && c.status === 'pending' && isAdmin && c.employee?._id !== user?._id ? (
                    <div className="flex gap-1">
                      <button onClick={() => handleAction(c._id, 'approve')} title="Approve" className="hm-act hm-act-ok"><Check size={14} /></button>
                      <button onClick={() => setRejectModal({ id: c._id })} title="Reject" className="hm-act hm-act-no"><X size={14} /></button>
                    </div>
                  ) : !allView && c.status === 'pending' ? (
                    <button onClick={() => handleCancel(c._id)} title="Cancel" className="att-icon-btn text-[#c43b3b]"><Trash2 size={14} /></button>
                  ) : <span className="w-8" />}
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
              <div className="flex items-center gap-2"><DollarSign size={16} className="text-blue-500"/><h3 className="font-semibold text-slate-800">Add Compensation Claim</h3></div>
              <button onClick={() => setModal(false)} className="text-slate-400 hover:text-slate-600"><X size={16}/></button>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-[14px] font-medium text-slate-600 mb-1.5">Type *</label>
                <select value={form.claimType} onChange={e => setForm({ ...form, claimType: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[14px] focus:outline-none focus:border-blue-400">
                  {CLAIM_TYPES.map(t => <option key={t}>{t}</option>)}
                </select>
              </div>
              {(() => {
                const r = rules.find(x => x.claimType === form.claimType);
                if (!r) return null;
                const u = used[form.claimType] || 0; const amt = Number(form.amount) || 0;
                const left = r.monthlyLimit != null ? Math.max(0, r.monthlyLimit - u) : null;
                const over = left != null && amt > left;
                const needReceipt = r.receiptAbove != null && amt > r.receiptAbove && !form.receipt;
                const m = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
                return (
                  <div className={`rounded-lg px-3 py-2.5 text-[12.5px] space-y-1 ${over ? 'bg-[#fdeeee] text-[#a63a3a]' : 'bg-[#f1f4ff] text-[#3a4a8a]'}`}>
                    <p className="flex items-center gap-1.5 font-semibold">{over ? <AlertTriangle size={13} /> : <Info size={13} />} {form.claimType} claim rules</p>
                    {r.monthlyLimit != null && <p>Limit {m(r.monthlyLimit)} a month{claimMonth ? '' : ' (this month)'} · you have {m(left)} left{over ? ` — this claim is ${m(amt - left)} too much` : ''}.</p>}
                    {r.receiptAbove != null && <p className={needReceipt ? 'font-semibold' : ''}>Receipt needed above {m(r.receiptAbove)}{needReceipt ? ' — attach one below' : ''}.</p>}
                    {r.maxAgeDays != null && <p>Claim within {r.maxAgeDays} days of the expense.</p>}
                  </div>
                );
              })()}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[14px] font-medium text-slate-600 mb-1.5">Amount (₹) *</label>
                  <input type="number" min="0" step="0.01" value={form.amount}
                    onChange={e => setForm({ ...form, amount: e.target.value })} required
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[14px] focus:outline-none focus:border-blue-400"/>
                </div>
                <div>
                  <label className="block text-[14px] font-medium text-slate-600 mb-1.5">Claim Date *</label>
                  <input type="date" value={form.claimDate}
                    onChange={e => setForm({ ...form, claimDate: e.target.value })} required
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[14px] focus:outline-none focus:border-blue-400"/>
                </div>
              </div>
              <div>
                <label className="block text-[14px] font-medium text-slate-600 mb-1.5">Description</label>
                <textarea rows={2} value={form.description}
                  onChange={e => setForm({ ...form, description: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[14px] focus:outline-none focus:border-blue-400 resize-none"/>
              </div>
              <div>
                <label className="block text-[14px] font-medium text-slate-600 mb-1.5">Receipt <span className="text-slate-400 font-normal">(PDF / image, max 5MB, {(() => { const r = rules.find(x => x.claimType === form.claimType); return r?.receiptAbove != null && Number(form.amount) > r.receiptAbove ? 'required' : 'optional'; })()})</span></label>
                <label className="border-2 border-dashed border-slate-200 rounded-lg p-4 text-center hover:border-blue-300 transition-colors cursor-pointer block">
                  {form.receipt ? (
                    <div><FileText size={20} className="text-blue-500 mx-auto mb-1"/><p className="text-[14px] font-medium text-slate-700">{form.receipt.name}</p></div>
                  ) : (
                    <div><Upload size={20} className="text-slate-300 mx-auto mb-1"/><p className="text-[14px] text-slate-400">Click to attach</p></div>
                  )}
                  <input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png"
                    onChange={e => setForm({ ...form, receipt: e.target.files[0] })}/>
                </label>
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
              <div className="flex items-center gap-2"><X size={16} className="text-red-500"/><h3 className="font-semibold text-slate-800">Reject Claim</h3></div>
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
      {rulesOpen && <RulesEditor rules={rules} onClose={() => setRulesOpen(false)} onSaved={loadRules} />}
    </div>
  );
}
