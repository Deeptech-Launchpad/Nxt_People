/**
 * My Pay extras: how each payslip line was worked out, the yearly statement
 * and Form 16, and salary advances.
 */
import React, { useEffect, useState } from 'react';
import { Info, FileDown, FileText, Coins, X, Send } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { fmtINR, fmtDate } from './_shared';

const card = 'bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)]';

/* FY of a pay month: April starts a new year. */
export const fyOf = (month, year) => {
  const y = month >= 4 ? year : year - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
};

async function download(url, name) {
  try {
    const r = await api.get(url, { responseType: 'blob' });
    const href = URL.createObjectURL(r.data);
    const a = document.createElement('a');
    a.href = href; a.download = name; a.click();
    URL.revokeObjectURL(href);
  } catch (err) {
    let msg = 'Download failed';
    try { msg = JSON.parse(await err.response.data.text()).message || msg; } catch { /* not JSON */ }
    toast.error(msg);
  }
}

/* Every line of the selected payslip with a plain explanation. */
export function PayslipExplain({ payslipId, lines }) {
  const [ex, setEx] = useState(null);
  useEffect(() => {
    if (!payslipId) return;
    setEx(null);
    api.get(`/payroll/mypay/payslips/${payslipId}/explain`).then(r => setEx(r.data.data)).catch(() => setEx({}));
  }, [payslipId]);
  if (!lines.length) return null;
  return (
    <section className={`${card} p-6`}>
      <div className="flex items-center gap-2">
        <Info size={17} className="text-[#2a2260]" />
        <p className="text-[15px] font-semibold text-[#17113d]">How this payslip adds up</p>
      </div>
      <div className="mt-4 divide-y divide-[#f1f1f5]">
        {lines.map(([label, amount, kind]) => (
          <div key={label} className="py-2.5 grid grid-cols-[1fr_auto] gap-x-4">
            <p className="text-[13.5px] font-semibold text-[#17113d]">{label}</p>
            <p className={`text-[13.5px] font-semibold tabular-nums ${kind === 'ded' ? 'text-[#c43b3b]' : 'text-[#17113d]'}`}>{kind === 'ded' ? '− ' : ''}{fmtINR(amount)}</p>
            <p className="text-[12.5px] text-[#6b6b7b] col-span-2 mt-0.5">{ex ? (ex[label] || '') : 'Loading…'}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* Yearly statement and Form 16 for a financial year. */
export function TaxDocuments({ fy }) {
  const [f, setF] = useState(null);
  useEffect(() => {
    setF(null);
    api.get(`/payroll/mypay/form16?fy=${fy}`).then(r => setF(r.data.data)).catch(() => setF(false));
  }, [fy]);
  const btn = 'h-9 px-3.5 rounded-xl border border-[#e2e2ea] bg-white text-[13px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] inline-flex items-center gap-1.5 disabled:opacity-50';
  return (
    <section className={`${card} p-6`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[15px] font-semibold text-[#17113d]">Tax documents · FY {fy}</p>
          <p className="text-[12.5px] text-[#8a8a98] mt-0.5">Built from your released payslips and approved tax declaration.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={btn} onClick={() => download(`/payroll/mypay/statement/pdf?fy=${fy}`, `salary-statement-${fy}.pdf`)}><FileDown size={14} /> Salary statement</button>
          <button className={btn} onClick={() => download(`/payroll/mypay/form16/pdf?fy=${fy}`, `form16-partB-${fy}.pdf`)}><FileDown size={14} /> Form 16 Part B</button>
          <button className={btn} disabled={!f?.partAUploadedAt} title={f?.partAUploadedAt ? undefined : 'HR has not uploaded Part A yet'}
            onClick={() => download(`/payroll/mypay/form16/part-a?fy=${fy}`, `form16-partA-${fy}.pdf`)}><FileText size={14} /> Part A</button>
        </div>
      </div>
      {f && f.monthsPaid > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 mt-4">
          {[
            ['Salary this year', fmtINR(f.salary.gross)],
            ['Taxable income', fmtINR(f.taxableIncome)],
            ['Tax for the year', fmtINR(f.tax.total)],
            [f.balance >= 0 ? 'Still to deduct' : 'Deducted extra', fmtINR(Math.abs(f.balance))],
          ].map(([l, v]) => (
            <div key={l} className="rounded-xl bg-[#f8f8fb] px-3 py-2.5">
              <p className="text-[11px] text-[#8a8a98]">{l}</p>
              <p className="text-[15px] font-semibold tabular-nums mt-0.5 text-[#17113d]">{v}</p>
            </div>
          ))}
        </div>
      )}
      {f && f.monthsPaid > 0 && (
        <p className="text-[11.5px] text-[#9a9aa8] mt-3">
          {f.regime === 'old' ? 'Old' : 'New'} regime · {f.monthsPaid} month(s) paid so far
          {f.usingVerifiedProofs ? ' · deductions verified by HR' : f.regime === 'old' ? ' · deductions as declared' : ''}.
          {' '}Part B is final only after March payroll.
        </p>
      )}
      {f && f.monthsPaid === 0 && <p className="text-[12.5px] text-[#9a9aa8] mt-3">No released payslips in this year yet.</p>}
    </section>
  );
}

const ADV_PILL = {
  pending: 'bg-[#fdf4e3] text-[#a06a0a]', approved: 'bg-[#e8f5ec] text-[#2f8f4e]',
  rejected: 'bg-[#fdecec] text-[#c43b3b]', cancelled: 'bg-[#f1f1f5] text-[#8a8a98]',
};

/* Ask for a salary advance and follow its recovery. */
export function SalaryAdvance() {
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ amount: '', months: 1, reason: '' });
  const [busy, setBusy] = useState(false);
  const load = () => api.get('/payroll/mypay/advances').then(r => setD(r.data.data)).catch(() => setD(false));
  useEffect(() => { load(); }, []);
  if (!d) return null;
  if (!d.rules.enabled && d.advances.length === 0) return null;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/payroll/mypay/advances', { amount: Number(form.amount), months: Number(form.months), reason: form.reason });
      toast.success('Request sent to HR');
      setOpen(false); setForm({ amount: '', months: 1, reason: '' }); load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not send'); }
    finally { setBusy(false); }
  };
  const cancel = async (id) => {
    try { await api.post(`/payroll/mypay/advances/${id}/cancel`); load(); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not cancel'); }
  };
  const monthly = Number(form.amount) > 0 && Number(form.months) > 0 ? Number(form.amount) / Number(form.months) : 0;

  return (
    <section className={`${card} p-6`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 rounded-xl bg-[#ecebf3] text-[#2a2260] flex items-center justify-center"><Coins size={17} /></span>
          <div>
            <p className="text-[15px] font-semibold text-[#17113d]">Salary advance</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-0.5">
              {d.limit.eligible
                ? `Up to ${fmtINR(d.limit.maxAmount)}, repaid from your salary over up to ${d.rules.maxMonths} month(s).`
                : d.limit.reasons[0]}
            </p>
          </div>
        </div>
        {d.limit.eligible && !open && (
          <button onClick={() => setOpen(true)} className="h-9 px-3.5 rounded-xl bg-[#2a2260] text-white text-[13px] font-semibold hover:bg-[#1f184d]">Request advance</button>
        )}
      </div>

      {open && (
        <form onSubmit={submit} className="mt-4 rounded-xl bg-[#f8f8fb] p-4 grid sm:grid-cols-3 gap-3">
          <label className="block"><span className="text-[12px] font-semibold text-[#6b6b7b]">Amount (₹)</span>
            <input type="number" min="1" max={d.limit.maxAmount} required value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))}
              className="mt-1 w-full h-10 px-3 rounded-xl border border-[#e2e2ea] bg-white text-[14px]" /></label>
          <label className="block"><span className="text-[12px] font-semibold text-[#6b6b7b]">Repay over</span>
            <select value={form.months} onChange={e => setForm(f => ({ ...f, months: e.target.value }))}
              className="mt-1 w-full h-10 px-3 rounded-xl border border-[#e2e2ea] bg-white text-[14px]">
              {Array.from({ length: d.rules.maxMonths }, (_, i) => i + 1).map(m => <option key={m} value={m}>{m} month{m > 1 ? 's' : ''}</option>)}
            </select></label>
          <div className="flex items-end text-[12.5px] text-[#6b6b7b]">{monthly ? `About ${fmtINR(monthly)} a month` : ''}</div>
          <label className="block sm:col-span-3"><span className="text-[12px] font-semibold text-[#6b6b7b]">What is it for?</span>
            <input required maxLength={500} value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))}
              className="mt-1 w-full h-10 px-3 rounded-xl border border-[#e2e2ea] bg-white text-[14px]" /></label>
          <div className="sm:col-span-3 flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="h-9 px-3.5 rounded-xl border border-[#e2e2ea] bg-white text-[13px] font-semibold text-[#4a4a5a]">Cancel</button>
            <button disabled={busy} className="h-9 px-3.5 rounded-xl bg-[#2a2260] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"><Send size={13} /> Send to HR</button>
          </div>
        </form>
      )}

      {d.advances.length > 0 && (
        <div className="mt-4 divide-y divide-[#f1f1f5]">
          {d.advances.map(a => {
            const principal = Number(a.loanPrincipal || 0);
            const recovered = Number(a.loanRecovered || 0);
            return (
              <div key={a.id} className="py-3 flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[200px]">
                  <p className="text-[13.5px] font-semibold text-[#17113d]">
                    {fmtINR(a.approvedAmount || a.amount)} over {a.approvedMonths || a.months} month(s)
                    <span className={`ml-2 text-[11px] font-semibold px-2 py-0.5 rounded-full ${ADV_PILL[a.status]}`}>{a.status}</span>
                  </p>
                  <p className="text-[12px] text-[#8a8a98]">{a.reason} · asked {fmtDate(a.createdAt)}{a.reviewNote ? ` · HR: ${a.reviewNote}` : ''}</p>
                  {a.status === 'approved' && principal > 0 && (
                    <div className="mt-2 max-w-[360px]">
                      <div className="h-1.5 rounded-full bg-[#f1f1f5] overflow-hidden"><span className="block h-full bg-[#2f8f4e]" style={{ width: `${Math.min(100, (recovered / principal) * 100)}%` }} /></div>
                      <p className="text-[11.5px] text-[#8a8a98] mt-1">{fmtINR(recovered)} of {fmtINR(principal)} repaid · {fmtINR(a.monthlyRecovery)} a month</p>
                    </div>
                  )}
                </div>
                {a.status === 'pending' && (
                  <button onClick={() => cancel(a.id)} className="h-8 px-3 rounded-lg border border-[#e2e2ea] text-[12.5px] font-semibold text-[#4a4a5a] inline-flex items-center gap-1"><X size={13} /> Cancel</button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
