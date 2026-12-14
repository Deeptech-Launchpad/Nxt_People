/**
 * Admin → Tax Declaration Approvals
 * Reviews submitted declarations for the current FY. Each row expands
 * to show the line items; approve or reject (with reason) inline.
 */
import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, ChevronDown, FileText, RefreshCw } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { fmtINR, currentFY } from './_shared';
import ProofReview from './ProofReview';
import Form16Admin from './Form16Admin';
import { askConfirm } from '../../utils/confirm';

export default function DeclarationApprovals() {
  const [fy, setFy] = useState(currentFY());
  const [status, setStatus] = useState('submitted');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(null);
  const [actingId, setActingId] = useState(null);
  const [view, setView] = useState('declarations');

  const load = () => {
    setLoading(true);
    api.get(`/payroll/admin/declarations?status=${status}&fy=${fy}`)
      .then(r => setRows(r.data.data || []))
      .catch(err => toast.error(err.response?.data?.message || 'Failed'))
      .finally(() => setLoading(false));
  };
  useEffect(() => { if (view === 'declarations') load(); }, [status, fy, view]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (id, action) => {
    if (actingId) return;
    let reason = null;
    if (action === 'reject') {
      reason = window.prompt('Reason for rejection (visible to employee):', '');
      if (reason === null) return;  // cancelled
      if (!reason.trim()) return toast.error('A rejection reason is required');
    } else if (action === 'approve') {
      if (!await askConfirm('Approve this declaration? This feeds directly into TDS computation.')) return;
    }
    setActingId(id);
    try {
      await api.put(`/payroll/admin/declarations/${id}/action`, { action, reason });
      toast.success(action === 'approve' ? 'Approved' : 'Rejected');
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Action failed'); }
    finally { setActingId(null); }
  };

  return (
    <div className="pay-page min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div>
        <h1 className="text-[20px] font-bold text-slate-800">Tax Declaration Approvals</h1>
        <p className="text-[15px] text-slate-500 mt-1">
          Employee tax declarations for {fy}. Approve to feed TDS computation; reject with a note to send back for revision.
        </p>
      </div>

      <div className="flex items-center gap-2">
        {[['declarations', 'Declarations'], ['proofs', 'Investment proofs'], ['form16', 'Form 16']].map(([v, l]) => (
          <button key={v} onClick={() => setView(v)}
            className={`px-3 py-1.5 rounded-lg text-[14px] font-semibold border ${view === v ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>{l}</button>
        ))}
        <select value={fy} onChange={e => setFy(e.target.value)} className="ml-auto border border-slate-200 rounded-lg px-2 py-1.5 text-[15px] font-semibold bg-white">
          {[currentFY(), '2025-26', '2024-25'].filter((v, i, a) => a.indexOf(v) === i).map(f => <option key={f} value={f}>{f}</option>)}
        </select>
      </div>

      {view === 'proofs' ? <ProofReview fy={fy} /> : view === 'form16' ? <Form16Admin fy={fy} /> : (<>
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg p-0.5">
            {['submitted', 'approved', 'rejected'].map(s => (
              <button key={s} onClick={() => setStatus(s)}
                className={`px-2.5 py-1 text-[13px] font-semibold rounded transition-colors capitalize ${
                  status === s ? 'bg-white shadow text-slate-800' : 'text-slate-500 hover:text-slate-700'
                }`}>{s}</button>
            ))}
          </div>
        </div>
        <button onClick={load} className="flex items-center gap-1.5 text-[14px] text-slate-600 hover:text-slate-800 border border-slate-200 px-2.5 py-1.5 rounded-lg">
          <RefreshCw size={12} /> Refresh
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
        {loading ? (
          <div className="py-10 text-center text-slate-400">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="py-12 text-center text-slate-400">
            <FileText size={32} className="mx-auto text-slate-300 mb-2" />
            No {status} declarations for {fy}.
          </div>
        ) : rows.map(d => {
          const total = Number(d.hraAnnualRent || 0) + Number(d.section80c || 0) + Number(d.section80d || 0)
                      + Number(d.section80e || 0) + Number(d.homeLoanInterest || 0) + Number(d.otherDeductions || 0);
          const isOpen = expanded === d.id;
          return (
            <div key={d.id}>
              <button onClick={() => setExpanded(isOpen ? null : d.id)} className="w-full px-4 py-3 flex items-center justify-between hover:bg-slate-50 text-left">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-[15px]">
                    {(d.firstName?.[0] || '?') + (d.lastName?.[0] || '')}
                  </div>
                  <div>
                    <p className="font-semibold text-slate-800">{d.firstName} {d.lastName}</p>
                    <p className="text-[13px] text-slate-400">
                      <span className="font-mono">{d.employeeCode}</span> · {d.designation || '—'} · Regime: <strong>{d.regime}</strong>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <p className="text-[13px] uppercase tracking-wider text-slate-400 font-bold">Total claimed</p>
                    <p className="text-[16px] font-bold text-blue-700">{fmtINR(total)}</p>
                  </div>
                  <ChevronDown size={16} className={`text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </div>
              </button>

              {isOpen && (
                <div className="bg-slate-50 px-4 py-4 border-t border-slate-100">
                  {d.regime === 'new' ? (
                    <p className="text-[14px] text-slate-600 italic">Employee chose the new regime — no exemptions to declare.</p>
                  ) : (
                    <div className="grid md:grid-cols-2 gap-2 text-[14px]">
                      <Row k="HRA — Annual rent"      v={d.hraAnnualRent} />
                      <Row k="Section 80C"            v={d.section80c} />
                      <Row k="Section 80D"            v={d.section80d} />
                      <Row k="Section 80E"            v={d.section80e} />
                      <Row k="Home loan interest"     v={d.homeLoanInterest} />
                      <Row k="Other deductions"       v={d.otherDeductions} />
                      {Number(d.hraAnnualRent) > 0 && (
                        <div className="md:col-span-2 bg-white rounded px-3 py-2 text-slate-600">
                          Landlord <strong>{d.landlordName || '—'}</strong>{d.landlordPan ? ` · PAN ${d.landlordPan}` : ' · no PAN'} · {d.metroCity ? 'metro city' : 'non-metro'}
                        </div>
                      )}
                    </div>
                  )}
                  {d.prevEmployerName && (
                    <div className="grid md:grid-cols-2 gap-2 text-[14px] mt-2">
                      <div className="md:col-span-2 text-[13px] font-bold uppercase tracking-wider text-slate-500 mt-1">Previous employer: {d.prevEmployerName}{d.prevEmployerTan ? ` · TAN ${d.prevEmployerTan}` : ''}</div>
                      <Row k="Salary paid" v={d.prevGross} />
                      <Row k="Tax deducted" v={d.prevTds} />
                      <Row k="PF deducted" v={d.prevPf} />
                      <Row k="Professional tax" v={d.prevPt} />
                    </div>
                  )}
                  {status === 'submitted' && (
                    <div className="flex items-center justify-end gap-2 mt-3">
                      <button onClick={() => act(d.id, 'reject')} disabled={actingId === d.id} className="flex items-center gap-1.5 border border-rose-300 text-rose-700 hover:bg-rose-50 text-[14px] font-semibold px-3 py-1.5 rounded-lg disabled:opacity-60">
                        <XCircle size={13} /> Reject
                      </button>
                      <button onClick={() => act(d.id, 'approve')} disabled={actingId === d.id} className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[14px] font-semibold px-3 py-1.5 rounded-lg disabled:opacity-60">
                        <CheckCircle2 size={13} /> Approve
                      </button>
                    </div>
                  )}
                  {status === 'rejected' && d.rejectionReason && (
                    <p className="text-[13px] text-rose-700 mt-3">Rejection note: {d.rejectionReason}</p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      </>)}
    </div>
  );
}

function Row({ k, v }) {
  return (
    <div className="bg-white rounded px-3 py-2 flex items-center justify-between">
      <span className="text-slate-500">{k}</span>
      <span className="font-semibold text-slate-800">{fmtINR(v)}</span>
    </div>
  );
}
