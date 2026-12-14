/**
 * HR → investment proof review. Accept each proof (optionally at a lower
 * amount) or reject it with a reason, then verify: the accepted totals per
 * section become what TDS uses. Or return the whole set to the employee.
 */
import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, FileText, ChevronDown, RotateCcw, ShieldCheck } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { fmtINR, fmtDate } from './_shared';
import { askConfirm } from '../../utils/confirm';

const LABEL = {
  hra: 'House rent (HRA)', '80c': 'Section 80C', '80d': 'Section 80D', '80e': 'Section 80E',
  home_loan: 'Home loan interest', other: 'Other deductions', prev_employer: 'Previous employer',
};
const DECLARED = {
  hra: 'hraAnnualRent', '80c': 'section80c', '80d': 'section80d', '80e': 'section80e',
  home_loan: 'homeLoanInterest', other: 'otherDeductions', prev_employer: 'prevGross',
};
const PILL = { pending: 'bg-slate-100 text-slate-600', accepted: 'bg-emerald-50 text-emerald-700', rejected: 'bg-rose-50 text-rose-700' };

export default function ProofReview({ fy }) {
  const [status, setStatus] = useState('submitted');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);
  const [amounts, setAmounts] = useState({});
  const [busy, setBusy] = useState(false);

  const load = () => {
    setLoading(true);
    api.get(`/payroll/tax-proofs/admin?fy=${fy}&status=${status}`)
      .then(r => setRows(r.data.data || []))
      .catch(err => toast.error(err.response?.data?.message || 'Could not load proofs'))
      .finally(() => setLoading(false));
  };
  useEffect(load, [fy, status]); // eslint-disable-line react-hooks/exhaustive-deps

  const review = async (proof, next) => {
    let note = null;
    if (next === 'rejected') {
      note = window.prompt('Why is this proof rejected? The employee sees this.', '');
      if (note === null) return;
      if (!note.trim()) return toast.error('A reason is required');
    }
    try {
      await api.put(`/payroll/tax-proofs/admin/proofs/${proof.id}`, {
        status: next, note, acceptedAmount: next === 'accepted' ? (amounts[proof.id] ?? proof.amount) : undefined,
      });
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save'); }
  };
  const finish = async (d, action) => {
    let note = '';
    if (action === 'return') {
      note = window.prompt('What should the employee fix?', '');
      if (note === null) return;
      if (!note.trim()) return toast.error('A note is required');
    } else if (!await askConfirm('Verify these proofs? TDS from the next payroll uses the accepted amounts.')) return;
    setBusy(true);
    try {
      await api.post(`/payroll/tax-proofs/admin/${d.id}/${action}`, { note });
      toast.success(action === 'verify' ? 'Proofs verified' : 'Returned to the employee');
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Action failed'); }
    finally { setBusy(false); }
  };
  const openFile = async (id) => {
    try {
      const r = await api.get(`/payroll/tax-proofs/${id}/file`, { responseType: 'blob' });
      window.open(URL.createObjectURL(r.data), '_blank', 'noopener');
    } catch { toast.error('Could not open the file'); }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg p-0.5 w-fit">
        {[['submitted', 'To review'], ['verified', 'Verified'], ['returned', 'Returned']].map(([s, l]) => (
          <button key={s} onClick={() => setStatus(s)}
            className={`px-2.5 py-1 text-[13px] font-semibold rounded ${status === s ? 'bg-white shadow text-slate-800' : 'text-slate-500 hover:text-slate-700'}`}>{l}</button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
        {loading ? <div className="py-10 text-center text-slate-400">Loading…</div>
          : rows.length === 0 ? <div className="py-12 text-center text-slate-400">No proofs here for {fy}.</div>
            : rows.map(d => {
              const isOpen = open === d.id;
              const pending = (d.proofs || []).filter(p => p.status === 'pending').length;
              return (
                <div key={d.id}>
                  <button onClick={() => setOpen(isOpen ? null : d.id)} className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-50 text-left">
                    <div>
                      <p className="font-semibold text-slate-800">{d.firstName} {d.lastName}</p>
                      <p className="text-[13px] text-slate-400"><span className="font-mono">{d.employeeCode}</span> · {d.regime} regime · {(d.proofs || []).length} proof(s){pending ? ` · ${pending} to review` : ''} · sent {fmtDate(d.proofSubmittedAt)}</p>
                    </div>
                    <ChevronDown size={16} className={`text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {isOpen && (
                    <div className="bg-slate-50 px-4 py-4 border-t border-slate-100 space-y-3">
                      {d.landlordName && (
                        <p className="text-[13px] text-slate-600">Landlord: <strong>{d.landlordName}</strong>{d.landlordPan ? ` · PAN ${d.landlordPan}` : ''} · {d.metroCity ? 'metro' : 'non-metro'}</p>
                      )}
                      {d.prevEmployerName && (
                        <p className="text-[13px] text-slate-600">Previous employer: <strong>{d.prevEmployerName}</strong> · salary {fmtINR(d.prevGross)} · tax {fmtINR(d.prevTds)}</p>
                      )}
                      <ul className="space-y-2">
                        {(d.proofs || []).map(p => (
                          <li key={p.id} className="bg-white rounded-lg border border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-[14px] font-semibold text-slate-700">
                                {LABEL[p.section]} · {fmtINR(p.amount)}
                                <span className={`ml-2 text-[11px] font-bold uppercase px-1.5 py-0.5 rounded ${PILL[p.status]}`}>{p.status}</span>
                              </p>
                              <p className="text-[12px] text-slate-400">
                                Declared {fmtINR(d[DECLARED[p.section]])} · {p.description || p.fileName}
                                {p.status === 'accepted' && ` · accepted ${fmtINR(p.acceptedAmount)}`}
                              </p>
                              {p.reviewNote && <p className="text-[12px] text-rose-700">{p.reviewNote}</p>}
                            </div>
                            <div className="flex items-center gap-2">
                              <button onClick={() => openFile(p.id)} className="flex items-center gap-1 text-[13px] text-blue-700 hover:underline"><FileText size={14} /> View</button>
                              {status === 'submitted' && (
                                <>
                                  <input type="number" min="0" aria-label="Accepted amount" value={amounts[p.id] ?? Number(p.acceptedAmount ?? p.amount)}
                                    onChange={e => setAmounts(a => ({ ...a, [p.id]: e.target.value }))}
                                    className="w-28 border border-slate-200 rounded-lg px-2 py-1 text-[13px] text-right" />
                                  <button onClick={() => review(p, 'accepted')} className="p-1.5 rounded text-emerald-700 hover:bg-emerald-50" aria-label="Accept"><CheckCircle2 size={16} /></button>
                                  <button onClick={() => review(p, 'rejected')} className="p-1.5 rounded text-rose-700 hover:bg-rose-50" aria-label="Reject"><XCircle size={16} /></button>
                                </>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                      {status === 'verified' && d.verifiedAmounts && (
                        <p className="text-[13px] text-emerald-700">TDS uses: {Object.entries(d.verifiedAmounts).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${LABEL[k]} ${fmtINR(v)}`).join(' · ') || 'nothing accepted'}</p>
                      )}
                      {d.proofNote && <p className="text-[13px] text-slate-600">Note: {d.proofNote}</p>}
                      <div className="flex justify-end gap-2">
                        {status !== 'returned' && (
                          <button onClick={() => finish(d, 'return')} disabled={busy} className="flex items-center gap-1.5 border border-slate-300 text-slate-700 hover:bg-white text-[14px] font-semibold px-3 py-1.5 rounded-lg disabled:opacity-60">
                            <RotateCcw size={13} /> Return to employee
                          </button>
                        )}
                        {status === 'submitted' && (
                          <button onClick={() => finish(d, 'verify')} disabled={busy || pending > 0} title={pending ? 'Accept or reject every proof first' : undefined}
                            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[14px] font-semibold px-3 py-1.5 rounded-lg disabled:opacity-60">
                            <ShieldCheck size={13} /> Verify
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
      </div>
    </div>
  );
}
