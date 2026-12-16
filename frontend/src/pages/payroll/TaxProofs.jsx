/**
 * Investment proofs (Form 12BB) for the employee, and the HRA calculator.
 * Proofs are uploaded per section, sent to HR together, and once HR verifies
 * them the verified amounts replace the declared ones in TDS.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Upload, Trash2, Send, FileText, CheckCircle2, AlertCircle, Clock, Calculator } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { fmtINR, fmtDate } from './_shared';
import { askConfirm } from '../../utils/confirm';

/* Live HRA exemption for a yearly rent, against the employee's own basic and
 * HRA. The least of the three amounts is what is exempt. */
export function HraCalc({ rent, metro }) {
  const [r, setR] = useState(null);
  useEffect(() => {
    const amount = Number(rent) || 0;
    if (amount <= 0) { setR(null); return undefined; }
    const t = setTimeout(() => {
      api.get(`/payroll/tax-proofs/hra-calc?rent=${amount}&metro=${metro ? 'true' : 'false'}`)
        .then(x => setR(x.data.data)).catch(() => setR(null));
    }, 350);
    return () => clearTimeout(t);
  }, [rent, metro]);
  if (!r) return null;
  const pct = (v) => `${Math.round(v * 100)}%`;
  const rows = [
    ['hra', 'HRA you receive in the year', r.hraReceived],
    ['rent', `Rent paid less ${pct(r.rules.rentOverBasicPct)} of basic`, r.rentOverBasic],
    ['basic', `${pct(metro ? r.rules.metroPct : r.rules.otherPct)} of basic (${metro ? 'metro' : 'non-metro'})`, r.basicShare],
  ];
  return (
    <div className="rounded-lg bg-white border border-slate-200 p-3">
      <p className="text-[13px] font-bold text-slate-700 flex items-center gap-1.5"><Calculator size={14} /> HRA exemption estimate</p>
      {!r.fromStructure && <p className="text-[12px] text-amber-700 mt-1">No salary structure on record, so basic and HRA are taken as zero.</p>}
      <div className="mt-2 space-y-1">
        {rows.map(([k, label, v]) => (
          <div key={k} className={`flex justify-between text-[13px] ${r.least === k ? 'font-semibold text-emerald-700' : 'text-slate-600'}`}>
            <span>{label}{r.least === k ? ' · lowest' : ''}</span><span className="tabular-nums">{fmtINR(v)}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 pt-2 border-t border-slate-100 flex justify-between text-[14px] font-bold text-slate-800">
        <span>Tax-free HRA</span><span className="tabular-nums">{fmtINR(r.exempt)}</span>
      </div>
    </div>
  );
}

const STATUS = {
  not_submitted: { text: 'Not sent to HR yet', cls: 'bg-slate-50 border-slate-200 text-slate-700', Icon: Clock },
  submitted: { text: 'With HR for review', cls: 'bg-blue-50 border-blue-200 text-blue-800', Icon: Clock },
  verified: { text: 'Verified by HR. TDS uses the verified amounts.', cls: 'bg-emerald-50 border-emerald-200 text-emerald-800', Icon: CheckCircle2 },
  returned: { text: 'Returned by HR. Fix and send again.', cls: 'bg-rose-50 border-rose-200 text-rose-800', Icon: AlertCircle },
};
const PROOF_PILL = {
  pending: 'bg-slate-100 text-slate-600', accepted: 'bg-emerald-50 text-emerald-700', rejected: 'bg-rose-50 text-rose-700',
};

export default function TaxProofs({ fy, regime, declarationStatus, hasPrev }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ section: regime === 'old' ? '80c' : 'prev_employer', amount: '', description: '' });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const load = () => api.get(`/payroll/tax-proofs/my?fy=${fy}`).then(r => setData(r.data.data)).catch(() => {});
  useEffect(() => { load(); }, [fy]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return null;
  if (regime !== 'old' && !hasPrev) return null; // nothing to prove
  const editable = ['not_submitted', 'returned'].includes(data.proofStatus);
  const sections = data.sections.filter(s => regime === 'old' || s.key === 'prev_employer');
  const label = (key) => data.sections.find(s => s.key === key)?.label || key;
  const st = STATUS[data.proofStatus] || STATUS.not_submitted;

  const uploadProof = async (e) => {
    e.preventDefault();
    if (!file) return toast.error('Choose a file');
    const fd = new FormData();
    fd.append('financialYear', fy);
    fd.append('section', form.section);
    fd.append('amount', form.amount || 0);
    fd.append('description', form.description);
    fd.append('file', file);
    setBusy(true);
    try {
      await api.post('/payroll/tax-proofs/my', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success('Proof uploaded');
      setForm(f => ({ ...f, amount: '', description: '' })); setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Upload failed'); }
    finally { setBusy(false); }
  };
  const remove = async (id) => {
    try { await api.delete(`/payroll/tax-proofs/my/${id}`); load(); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not remove'); }
  };
  const submit = async () => {
    if (!await askConfirm('Send all proofs to HR? You cannot change them while HR reviews.')) return;
    setBusy(true);
    try { await api.post('/payroll/tax-proofs/my/submit', { financialYear: fy }); toast.success('Sent to HR'); load(); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not send'); }
    finally { setBusy(false); }
  };
  const openFile = async (id) => {
    try {
      const r = await api.get(`/payroll/tax-proofs/${id}/file`, { responseType: 'blob' });
      window.open(URL.createObjectURL(r.data), '_blank', 'noopener');
    } catch { toast.error('Could not open the file'); }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100">
        <p className="text-[16px] font-bold text-slate-800">Investment proofs (Form 12BB)</p>
        <p className="text-[13px] text-slate-500 mt-0.5">
          Upload receipts for what you declared. Until HR verifies them, TDS uses your declared amounts.
        </p>
      </div>

      <div className="px-5 py-4 space-y-4">
        <div className={`rounded-lg border px-3 py-2 flex items-start gap-2 text-[14px] ${st.cls}`}>
          <st.Icon size={16} className="mt-0.5 flex-shrink-0" />
          <div>
            <p className="font-semibold">{st.text}</p>
            {data.proofNote && <p className="text-[13px] mt-0.5">HR: {data.proofNote}</p>}
            {data.proofStatus === 'verified' && data.verifiedAmounts && (
              <p className="text-[13px] mt-0.5">
                {Object.entries(data.verifiedAmounts).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${label(k)} ${fmtINR(v)}`).join(' · ') || 'No amounts accepted'}
              </p>
            )}
          </div>
        </div>

        {declarationStatus !== 'approved' && (
          <p className="text-[13px] text-amber-700">Your declaration is not approved yet. You can still upload proofs.</p>
        )}

        {data.proofs.length > 0 && (
          <ul className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
            {data.proofs.map(p => (
              <li key={p.id} className="px-3 py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-slate-700">{label(p.section)} · {fmtINR(p.amount)}
                    <span className={`ml-2 text-[11px] font-bold uppercase px-1.5 py-0.5 rounded ${PROOF_PILL[p.status]}`}>{p.status}</span>
                    {p.status === 'accepted' && Number(p.acceptedAmount) !== Number(p.amount) && (
                      <span className="ml-1 text-[12px] font-normal text-emerald-700">accepted {fmtINR(p.acceptedAmount)}</span>
                    )}
                  </p>
                  <p className="text-[12px] text-slate-400 truncate">{p.description || p.fileName} · {fmtDate(p.createdAt)}</p>
                  {p.reviewNote && <p className="text-[12px] text-rose-700">{p.reviewNote}</p>}
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button type="button" onClick={() => openFile(p.id)} className="p-1.5 text-slate-500 hover:text-blue-600" aria-label="Open file"><FileText size={15} /></button>
                  {editable && p.status === 'pending' && (
                    <button type="button" onClick={() => remove(p.id)} className="p-1.5 text-slate-400 hover:text-rose-600" aria-label="Remove proof"><Trash2 size={15} /></button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {editable && (
          <form onSubmit={uploadProof} className="grid sm:grid-cols-[1fr_140px] gap-3 items-end">
            <label className="block"><span className="text-[13px] font-semibold text-slate-600">For</span>
              <select value={form.section} onChange={e => setForm(f => ({ ...f, section: e.target.value }))}
                className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-1.5 text-[15px] bg-white">
                {sections.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select></label>
            <label className="block"><span className="text-[13px] font-semibold text-slate-600">Amount (₹)</span>
              <input type="number" min="0" value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))}
                className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-1.5 text-[15px] text-right" required /></label>
            <label className="block"><span className="text-[13px] font-semibold text-slate-600">Description</span>
              <input value={form.description} maxLength={200} placeholder="e.g. LIC premium receipt"
                onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-1.5 text-[15px]" /></label>
            <label className="block"><span className="text-[13px] font-semibold text-slate-600">File</span>
              <input ref={fileRef} type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={e => setFile(e.target.files?.[0] || null)}
                className="mt-1 w-full text-[13px]" /></label>
            <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] text-slate-400">PDF, JPG or PNG, up to 5 MB.</p>
              <div className="flex gap-2">
                <button type="submit" disabled={busy}
                  className="flex items-center gap-1.5 border border-slate-200 text-slate-700 hover:bg-slate-50 px-3 py-1.5 rounded-lg text-[14px] font-semibold disabled:opacity-60">
                  <Upload size={14} /> Upload
                </button>
                <button type="button" onClick={submit} disabled={busy || data.proofs.length === 0}
                  className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-[14px] font-semibold disabled:opacity-60">
                  <Send size={14} /> Send to HR
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
