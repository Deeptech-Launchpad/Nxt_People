/**
 * HR → salary advance requests and the advance rules. Approving creates a
 * loan that payroll recovers each month.
 */
import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, Settings2 } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { fmtINR, fmtDate } from './_shared';

export default function AdvanceRequests({ onDecided }) {
  const [status, setStatus] = useState('pending');
  const [rows, setRows] = useState([]);
  const [edit, setEdit] = useState({});
  const [rules, setRules] = useState(null);
  const [showRules, setShowRules] = useState(false);
  const [busy, setBusy] = useState(null);

  const load = () => api.get(`/payroll/mypay/admin/advances?status=${status}`).then(r => setRows(r.data.data || [])).catch(() => setRows([]));
  useEffect(() => { load(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.get('/payroll/mypay/admin/advance-rules').then(r => setRules(r.data.data)).catch(() => {}); }, []);

  const decide = async (a, action) => {
    let note = '';
    if (action === 'reject') {
      note = window.prompt('Why is this declined? The employee sees this.', '');
      if (note === null) return;
      if (!note.trim()) return toast.error('A reason is required');
    }
    setBusy(a.id);
    try {
      const e = edit[a.id] || {};
      const r = await api.put(`/payroll/mypay/admin/advances/${a.id}`, { action, note, amount: e.amount, months: e.months });
      toast.success(r.data.message);
      load(); onDecided?.();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save'); }
    finally { setBusy(null); }
  };

  const saveRules = async () => {
    try {
      const r = await api.put('/payroll/mypay/admin/advance-rules', {
        ...rules, maxTimesNet: Number(rules.maxTimesNet), maxMonths: Number(rules.maxMonths), minServiceDays: Number(rules.minServiceDays),
      });
      setRules(r.data.data); toast.success('Advance rules saved'); setShowRules(false);
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save'); }
  };

  const input = 'mt-1 w-full border border-slate-200 rounded-lg px-3 py-1.5 text-[14px] bg-white';
  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[16px] font-bold text-slate-800">Advance requests</p>
          {rules && <p className="text-[13px] text-slate-500">Up to {rules.maxTimesNet}× last net pay, repaid over up to {rules.maxMonths} month(s), after {rules.minServiceDays} days of service{rules.enabled ? '' : ' · turned off'}.</p>}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg p-0.5">
            {['pending', 'approved', 'rejected'].map(s => (
              <button key={s} onClick={() => setStatus(s)}
                className={`px-2.5 py-1 text-[13px] font-semibold rounded capitalize ${status === s ? 'bg-white shadow text-slate-800' : 'text-slate-500'}`}>{s}</button>
            ))}
          </div>
          <button onClick={() => setShowRules(v => !v)} className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50" aria-label="Advance rules"><Settings2 size={15} /></button>
        </div>
      </div>

      {showRules && rules && (
        <div className="px-4 py-3 border-b border-slate-100 bg-slate-50 grid sm:grid-cols-4 gap-3 items-end">
          <label className="block"><span className="text-[12px] font-semibold text-slate-600">Max × last net pay</span>
            <input type="number" step="0.5" min="0.5" value={rules.maxTimesNet} onChange={e => setRules(r => ({ ...r, maxTimesNet: e.target.value }))} className={input} /></label>
          <label className="block"><span className="text-[12px] font-semibold text-slate-600">Max months to repay</span>
            <input type="number" min="1" max="24" value={rules.maxMonths} onChange={e => setRules(r => ({ ...r, maxMonths: e.target.value }))} className={input} /></label>
          <label className="block"><span className="text-[12px] font-semibold text-slate-600">Min days of service</span>
            <input type="number" min="0" value={rules.minServiceDays} onChange={e => setRules(r => ({ ...r, minServiceDays: e.target.value }))} className={input} /></label>
          <div className="space-y-1 text-[13px] text-slate-700">
            <label className="flex items-center gap-2"><input type="checkbox" checked={rules.enabled} onChange={e => setRules(r => ({ ...r, enabled: e.target.checked }))} /> Advances on</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={rules.oneOpenAtATime} onChange={e => setRules(r => ({ ...r, oneOpenAtATime: e.target.checked }))} /> One at a time</label>
          </div>
          <div className="sm:col-span-4 flex justify-end">
            <button onClick={saveRules} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[13px] font-semibold">Save rules</button>
          </div>
        </div>
      )}

      {rows.length === 0 ? <p className="px-4 py-8 text-center text-slate-400 text-[14px]">No {status} requests.</p> : (
        <ul className="divide-y divide-slate-100">
          {rows.map(a => (
            <li key={a.id} className="px-4 py-3 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[220px]">
                <p className="text-[14px] font-semibold text-slate-800">{a.employeeName} <span className="text-slate-400 font-normal font-mono text-[12px]">{a.employeeCode}</span></p>
                <p className="text-[13px] text-slate-500">{fmtINR(a.approvedAmount || a.amount)} over {a.approvedMonths || a.months} month(s) · {a.reason} · {fmtDate(a.createdAt)}</p>
                {a.reviewNote && <p className="text-[12px] text-slate-500">Note: {a.reviewNote}</p>}
                {a.status === 'approved' && a.loanPrincipal && <p className="text-[12px] text-emerald-700">Recovered {fmtINR(a.loanRecovered)} of {fmtINR(a.loanPrincipal)} · loan {a.loanStatus}</p>}
              </div>
              {status === 'pending' && (
                <div className="flex items-center gap-2">
                  <input type="number" min="1" aria-label="Amount" value={edit[a.id]?.amount ?? Number(a.amount)}
                    onChange={e => setEdit(x => ({ ...x, [a.id]: { ...x[a.id], amount: e.target.value } }))}
                    className="w-28 border border-slate-200 rounded-lg px-2 py-1 text-[13px] text-right" />
                  <input type="number" min="1" aria-label="Months" value={edit[a.id]?.months ?? a.months}
                    onChange={e => setEdit(x => ({ ...x, [a.id]: { ...x[a.id], months: e.target.value } }))}
                    className="w-16 border border-slate-200 rounded-lg px-2 py-1 text-[13px] text-right" />
                  <button disabled={busy === a.id} onClick={() => decide(a, 'approve')} className="flex items-center gap-1 bg-emerald-600 text-white text-[13px] font-semibold px-2.5 py-1.5 rounded-lg disabled:opacity-60"><CheckCircle2 size={13} /> Approve</button>
                  <button disabled={busy === a.id} onClick={() => decide(a, 'reject')} className="flex items-center gap-1 border border-rose-300 text-rose-700 text-[13px] font-semibold px-2.5 py-1.5 rounded-lg disabled:opacity-60"><XCircle size={13} /> Decline</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
