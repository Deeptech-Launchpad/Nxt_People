import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Calculator, AlertTriangle, Clock, Save } from 'lucide-react';
import api from '../../../utils/api';
import { btnPrimary, btnGhost } from '../../../components/page/Kit';

/* Works out the full & final settlement from payroll, leave, gratuity, notice
 * and loan data (GET /api/exit-fnf/:id), shows the breakdown, and saves it
 * onto the exit report (POST /api/exit-fnf/:id/apply). The amounts it saves
 * stay editable in the fields below it. */

const inr = (n) => Number(n || 0).toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const fmtDate = (d) => (d ? new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

function Row({ label, detail, amount, sign = '+', muted }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 border-b border-[#f0f0f5] last:border-0">
      <div className="min-w-0">
        <p className={`text-[13.5px] ${muted ? 'text-[#9a9aa8]' : 'text-[#17113d]'} font-medium`}>{label}</p>
        {detail && <p className="text-[12px] text-[#8a8a9a] mt-0.5">{detail}</p>}
      </div>
      <p className={`text-[13.5px] font-semibold tabular-nums whitespace-nowrap ${sign === '−' ? 'text-rose-600' : 'text-[#17113d]'}`}>
        {sign} {inr(amount)}
      </p>
    </div>
  );
}

export default function FnfCalculator({ report, onSaved }) {
  const [calc, setCalc] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const paid = report.fnfStatus === 'PAID';
  const today = new Date().toLocaleDateString('en-CA');
  const dueBy = calc?.dueBy || (report.fnfDueBy ? String(report.fnfDueBy).slice(0, 10) : null);
  const overdue = !paid && dueBy && dueBy < today;

  const run = async () => {
    setLoading(true);
    try {
      const r = await api.get(`/exit-fnf/${report._id}`);
      setCalc(r.data.data);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not calculate the settlement');
    } finally { setLoading(false); }
  };

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.post(`/exit-fnf/${report._id}/apply`);
      setCalc(r.data.data);
      toast.success('Settlement saved to the report');
      await onSaved?.();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not save the settlement');
    } finally { setSaving(false); }
  };

  return (
    <div className="rounded-xl border border-[#e6e6ef] bg-[#fafafd] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[14px] font-semibold text-[#17113d]">Auto-calculate settlement</p>
          <p className="text-[12px] text-[#8a8a9a]">
            Salary to the last day, leave payout, gratuity, notice recovery and loans.
            {report.fnfComputedAt && <> Saved {fmtDate(report.fnfComputedAt)}{report.fnfNetAmount != null && <>: net {inr(report.fnfNetAmount)}</>}.</>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {dueBy && (
            <span className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[12px] font-semibold ${
              paid ? 'bg-emerald-50 text-emerald-700' : overdue ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>
              <Clock size={13} /> {paid ? 'Paid' : overdue ? `Overdue since ${fmtDate(dueBy)}` : `Pay by ${fmtDate(dueBy)}`}
            </span>
          )}
          <button type="button" className={btnGhost} onClick={run} disabled={loading}>
            <Calculator size={15} /> {loading ? 'Calculating…' : calc ? 'Recalculate' : 'Calculate'}
          </button>
        </div>
      </div>

      {calc && (
        <>
          <div className="bg-white rounded-xl border border-[#ececf2] px-4 py-1">
            {calc.salary.months.map(m => (
              <Row key={`${m.year}-${m.month}`} label={`Salary · ${m.label}`}
                muted={!!m.onPayslip && m.onPayslip !== 'draft'}
                detail={m.onPayslip && m.onPayslip !== 'draft'
                  ? `Already on a ${m.onPayslip} payslip`
                  : `${m.payDays} of ${m.daysInMonth} days${m.lopDays ? ` (${m.lopDays} unpaid leave)` : ''} · ${fmtDate(m.from)} – ${fmtDate(m.to)}`}
                amount={m.amount} />
            ))}
            {calc.leaveEncashment.leaves.map(l => (
              <Row key={l.code} label={`Leave payout · ${l.code}`}
                detail={`${l.days} day(s) × ${inr(l.rate)} (${calc.leaveEncashment.basis === 'gross' ? 'gross' : 'basic + DA'} ÷ ${calc.leaveEncashment.divisor})`}
                amount={l.amount} />
            ))}
            <Row label="Gratuity" muted={!calc.gratuity.eligible}
              detail={calc.gratuity.eligible
                ? `${calc.gratuity.countedYears} year(s) of service on a wage of ${inr(calc.gratuity.monthlyWage)}${calc.gratuity.capped ? ' (capped)' : ''}`
                : calc.gratuity.reasonNotEligible}
              amount={calc.gratuity.amount || 0} />
            <Row label="Notice shortfall recovery" sign="−" muted={!calc.notice.amount}
              detail={calc.notice.days
                ? `${calc.notice.days} day(s) short of ${calc.notice.required} × ${inr(calc.notice.rate)}${calc.notice.recover ? '' : ` · ${calc.notice.decision}`}`
                : 'No shortfall'}
              amount={calc.notice.amount} />
            <Row label="Loan recovery" sign="−" muted={!calc.loans.amount}
              detail={calc.loans.items.length ? `${calc.loans.items.length} open loan(s)` : 'No open loans'}
              amount={calc.loans.amount} />
            <div className="flex items-center justify-between py-3">
              <p className="text-[14px] font-semibold text-[#17113d]">Net payable</p>
              <p className={`text-[18px] font-bold tabular-nums ${calc.totals.net < 0 ? 'text-rose-600' : 'text-[#3b6122]'}`}>{inr(calc.totals.net)}</p>
            </div>
          </div>

          {calc.notes.length > 0 && (
            <ul className="space-y-1.5">
              {calc.notes.map(n => (
                <li key={n} className="flex gap-2 text-[12.5px] text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" /> {n}
                </li>
              ))}
            </ul>
          )}

          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px] text-[#8a8a9a]">Saving fills the amounts below. You can still edit them.</p>
            <button type="button" className={btnPrimary} onClick={save} disabled={saving || paid}
              title={paid ? 'Already paid' : undefined}>
              <Save size={15} /> {saving ? 'Saving…' : 'Save to report'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
