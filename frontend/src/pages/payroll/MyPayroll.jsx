/**
 * Employee → My Payroll
 *
 * Built only from the real payslip system: the list comes from /payroll/my and
 * the selected month's full breakdown from /payroll/my/:id. Nothing on the
 * page is an estimate — every figure is what payroll actually computed.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Download, Eye, Wallet, CalendarCheck, TrendingUp, ShieldCheck, Lock, CheckCircle2, ChevronRight } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { fmtINR } from './_shared';
import { PayslipModal } from './PayrollRun';
import { PayslipExplain, TaxDocuments, SalaryAdvance, fyOf } from './MyPayExtras';

const MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const n = (v) => Number(v) || 0;
const EARN_COLORS = ['#2a2260', '#2f8f4e', '#33a3c9', '#e3a21a', '#8b6fd1', '#d06a6a'];

export default function MyPayroll() {
  const [payslips, setPayslips] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);
  const [year, setYear] = useState(null);
  const [selId, setSelId] = useState(null);
  const [detail, setDetail] = useState(null);

  const load = () => {
    setLoading(true);
    setLoadError(false);
    api.get('/payroll/my')
      .then(r => {
        const list = r.data.data || [];
        setPayslips(list);
        if (list.length) { setYear(y => y ?? list[0].payYear); setSelId(id => id ?? list[0]._id); }
      })
      .catch(err => { setLoadError(true); toast.error(err.response?.data?.message || 'Failed to load payslips'); })
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  useEffect(() => {
    if (!selId) return;
    setDetail(null);
    api.get(`/payroll/my/${selId}`).then(r => setDetail(r.data.data)).catch(() => setDetail(null));
  }, [selId]);

  const years = [...new Set(payslips.map(p => p.payYear))].sort((a, b) => b - a);
  const inYear = payslips.filter(p => p.payYear === year).sort((a, b) => a.payMonth - b.payMonth);
  const sel = payslips.find(p => p._id === selId);
  const ytd = useMemo(() => ({
    net: inYear.reduce((s, p) => s + n(p.netPay), 0),
    gross: inYear.reduce((s, p) => s + n(p.grossEarnings), 0),
    ded: inYear.reduce((s, p) => s + n(p.totalDeductions), 0),
    paid: inYear.filter(p => p.status === 'paid').length,
  }), [inYear]);
  const maxNet = Math.max(1, ...inYear.map(p => n(p.netPay)));

  const downloadPdf = async (id) => {
    if (downloadingId) return;
    setDownloadingId(id);
    try {
      const r = await api.get(`/payroll/my/${id}/pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = url; a.download = `payslip-${sel?.slipNumber || id}.pdf`; a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err.response?.data?.message || 'PDF download failed');
    } finally { setDownloadingId(null); }
  };

  /* ── selected month, broken down ── */
  const earnings = detail ? [
    ['Basic', n(detail.basic)], ['HRA', n(detail.hra)], ['Conveyance', n(detail.conveyance)],
    ...(detail.other_components || []).map(c => [c.name, n(c.value)]),
    ['Bonus', n(detail.bonus)], ['Overtime', n(detail.overtime)], ['Arrears', n(detail.arrears_amount)], ['Reimbursement', n(detail.reimbursement)],
  ].filter(x => x[1] > 0) : [];
  const deductions = detail ? [
    ['Provident fund', n(detail.pf_employee)], ['ESI', n(detail.esi_employee)], ['Professional tax', n(detail.professional_tax)],
    ['Income tax (TDS)', n(detail.tds) + n(detail.arrears_extra_tds)], ['Loss of pay', n(detail.lop_amount)], ['Loan recovery', n(detail.loan_recovery)],
  ].filter(x => x[1] > 0) : [];
  const employer = detail ? n(detail.employer_pf) + n(detail.employer_esi) + n(detail.employer_epf_admin) + n(detail.employer_edli) : 0;
  const earnTotal = earnings.reduce((s, x) => s + x[1], 0) || 1;
  const R = 54, C = 2 * Math.PI * R;
  let acc = 0;

  if (loading) return <div className="min-h-full bg-[#f6f7fa] flex justify-center py-24"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>;

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">My pay</h1>
          <p className="text-[13px] text-[#8a8a98] mt-0.5">Every payslip HR has released to you, and exactly how each one adds up.</p>
        </div>
        {years.length > 0 && (
          <div className="inline-flex rounded-xl bg-white border border-[#ececf2] p-1">
            {years.map(y => (
              <button key={y} onClick={() => { setYear(y); const f = payslips.find(p => p.payYear === y); if (f) setSelId(f._id); }}
                className={`h-8 px-3.5 rounded-lg text-[12.5px] font-semibold transition-all ${year === y ? 'bg-[#2a2260] text-white' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>{y}</button>
            ))}
          </div>
        )}
      </div>

      {loadError ? (
        <div className="bg-white rounded-2xl border border-[#ececf2] text-center py-14">
          <p className="text-[14px] font-semibold text-[#17113d]">Couldn't load your payslips</p>
          <button onClick={load} className="mt-3 text-[13px] font-semibold text-[#2a2260]">Try again</button>
        </div>
      ) : payslips.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#ececf2] text-center py-16 px-6">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#ecebf3] flex items-center justify-center text-[#2a2260]"><FileText size={24} /></div>
          <p className="text-[14.5px] font-semibold text-[#17113d] mt-4">No payslips yet</p>
          <p className="text-[12.5px] text-[#8a8a98] mt-1">Your payslip appears here as soon as HR runs and locks payroll for the month.</p>
        </div>
      ) : (
        <>
          {/* ── Hero: the selected month ── */}
          <section className="att-today !p-0 overflow-hidden">
            <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_1fr]">
              <div className="p-7 flex flex-col">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-bold uppercase tracking-[.18em] text-white/55">{sel ? `${MONTHS[sel.payMonth]} ${sel.payYear}` : ''}</span>
                  {sel?.status === 'paid'
                    ? <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#2f8f4e]/25 text-[#9be3b4]"><CheckCircle2 size={11} /> Paid{sel.paidAt ? ` · ${new Date(sel.paidAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}</span>
                    : <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#e3a21a]/20 text-[#f2c26b]"><Lock size={11} /> Finalised · payment due</span>}
                </div>
                <p className="text-[12.5px] text-white/60 mt-4">Take-home pay</p>
                <p key={selId} className="text-[44px] font-semibold leading-none tabular-nums tracking-tight mt-1 nx-in">{fmtINR(sel?.netPay)}</p>
                <div className="grid grid-cols-3 gap-2.5 mt-6">
                  {[
                    ['Gross', fmtINR(sel?.grossEarnings)],
                    ['Deductions', `− ${fmtINR(sel?.totalDeductions)}`],
                    ['Days paid', detail ? `${n(detail.working_days) - n(detail.lop_days)}/${n(detail.working_days)}` : '—'],
                  ].map(([l, v]) => (
                    <div key={l} className="rounded-xl bg-white/[.07] border border-white/10 px-3.5 py-2.5">
                      <p className="text-[11px] text-white/55">{l}</p>
                      <p className="text-[15px] font-semibold tabular-nums mt-0.5">{v}</p>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 mt-auto pt-6">
                  <button onClick={() => setViewing(sel)} className="h-10 px-4 rounded-xl bg-white text-[#17113d] text-[13px] font-semibold flex items-center gap-1.5 hover:bg-[#f1f1f6]"><Eye size={14} /> View payslip</button>
                  <button onClick={() => downloadPdf(selId)} disabled={downloadingId === selId} className="h-10 px-4 rounded-xl bg-white/10 hover:bg-white/15 text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-50"><Download size={14} /> {downloadingId === selId ? 'Preparing…' : 'Download PDF'}</button>
                  {sel?.slipNumber && <span className="h-10 px-3 rounded-xl text-[11.5px] text-white/45 flex items-center font-mono">{sel.slipNumber}</span>}
                </div>
              </div>

              {/* earnings composition */}
              <div className="p-7 bg-white/[.04] border-t lg:border-t-0 lg:border-l border-white/10 flex items-center gap-6">
                <div className="relative w-[140px] h-[140px] flex-shrink-0">
                  <svg viewBox="0 0 130 130" className="w-full h-full -rotate-90">
                    <circle cx="65" cy="65" r={R} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="14" />
                    {earnings.map(([l, v], i) => {
                      const len = (v / earnTotal) * C;
                      const el = <circle key={l} cx="65" cy="65" r={R} fill="none" stroke={EARN_COLORS[i % EARN_COLORS.length] === '#2a2260' ? '#a9a5f0' : EARN_COLORS[i % EARN_COLORS.length]} strokeWidth="14"
                        strokeDasharray={`${Math.max(0, len - 2)} ${C}`} strokeDashoffset={-acc} style={{ transition: 'stroke-dasharray .9s ease, stroke-dashoffset .9s ease' }} />;
                      acc += len;
                      return el;
                    })}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-[10.5px] text-white/55">Earned</span>
                    <span className="text-[15px] font-semibold tabular-nums">{fmtINR(earnTotal)}</span>
                  </div>
                </div>
                <div className="flex-1 min-w-0 space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-[.16em] text-white/55 mb-1">What you earned</p>
                  {detail ? earnings.map(([l, v], i) => (
                    <div key={l} className="flex items-center gap-2 text-[12.5px]">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: EARN_COLORS[i % EARN_COLORS.length] === '#2a2260' ? '#a9a5f0' : EARN_COLORS[i % EARN_COLORS.length] }} />
                      <span className="flex-1 text-white/75 truncate">{l}</span>
                      <span className="font-semibold tabular-nums">{fmtINR(v)}</span>
                    </div>
                  )) : <p className="text-[12px] text-white/50">Loading breakdown…</p>}
                </div>
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-5">
            {/* ── Month by month ── */}
            <section className="att-kpi !p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[15px] font-semibold text-[#17113d]">{year} so far</p>
                  <p className="text-[12.5px] text-[#8a8a98] mt-0.5">Tap a month to open it above.</p>
                </div>
                <span className="w-9 h-9 rounded-xl bg-[#e8f5ec] text-[#2f8f4e] flex items-center justify-center"><TrendingUp size={17} /></span>
              </div>
              <div className="grid grid-cols-3 gap-2.5 mt-4">
                {[['Take-home', ytd.net, '#2f8f4e'], ['Gross', ytd.gross, '#2a2260'], ['Deducted', ytd.ded, '#c43b3b']].map(([l, v, c]) => (
                  <div key={l} className="rounded-xl bg-[#f8f8fb] px-3 py-2.5">
                    <p className="text-[11px] text-[#8a8a98]">{l}</p>
                    <p className="text-[15px] font-semibold tabular-nums mt-0.5" style={{ color: c }}>{fmtINR(v)}</p>
                  </div>
                ))}
              </div>
              <div className="mt-6 flex items-end gap-3 h-[150px]">
                {Array.from({ length: 12 }, (_, i) => i + 1).map(m => {
                  const p = inYear.find(x => x.payMonth === m);
                  const on = p && p._id === selId;
                  const h = p ? Math.max(14, (n(p.netPay) / maxNet) * 100) : 6;
                  return (
                    <button key={m} disabled={!p} onClick={() => p && setSelId(p._id)} title={p ? `${MONTHS[m]} · ${fmtINR(p.netPay)}` : `${MONTHS[m]} · no payslip`}
                      className="group flex-1 h-full flex flex-col items-center justify-end gap-1.5 disabled:cursor-default">
                      {p && <span className={`text-[10px] font-semibold tabular-nums transition-opacity ${on ? 'text-[#2a2260] opacity-100' : 'text-[#9a9aa8] opacity-0 group-hover:opacity-100'}`}>{Math.round(n(p.netPay) / 1000)}k</span>}
                      <span className={`w-full rounded-lg transition-all duration-700 origin-bottom ${!p ? 'bg-[#f1f1f5]' : on ? 'bg-[#2a2260] shadow-[0_10px_20px_-10px_rgba(42,34,96,.8)]' : p.status === 'paid' ? 'bg-[#cfe9d7] group-hover:bg-[#2f8f4e]' : 'bg-[#f6e3b8] group-hover:bg-[#e3a21a]'}`}
                        style={{ height: `${h}%`, animation: `nx-grow-bar .8s cubic-bezier(.22,1,.36,1) ${m * 40}ms backwards` }} />
                      <span className={`text-[10.5px] ${on ? 'font-bold text-[#17113d]' : 'text-[#9a9aa8]'}`}>{MONTHS[m].slice(0, 1)}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-4 mt-3 text-[11px] text-[#8a8a98]">
                <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded bg-[#cfe9d7]" />Paid</span>
                <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded bg-[#f6e3b8]" />Finalised</span>
                <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded bg-[#2a2260]" />Selected</span>
              </div>
            </section>

            {/* ── Deductions + employer share ── */}
            <section className="att-kpi !p-6 flex flex-col">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[15px] font-semibold text-[#17113d]">Where deductions go</p>
                  <p className="text-[12.5px] text-[#8a8a98] mt-0.5">{sel ? `${MONTHS[sel.payMonth]} ${sel.payYear}` : ''}</p>
                </div>
                <span className="w-9 h-9 rounded-xl bg-[#fdecec] text-[#c43b3b] flex items-center justify-center"><Wallet size={17} /></span>
              </div>
              <div className="mt-4 space-y-3">
                {!detail ? <p className="text-[12.5px] text-[#9a9aa8]">Loading…</p>
                  : deductions.length === 0 ? <p className="text-[12.5px] text-[#9a9aa8]">Nothing was deducted this month.</p>
                  : deductions.map(([l, v]) => (
                    <div key={l}>
                      <div className="flex justify-between text-[12.5px]"><span className="text-[#4a4a5a]">{l}</span><span className="font-semibold text-[#17113d] tabular-nums">{fmtINR(v)}</span></div>
                      <div className="mt-1.5 h-1.5 rounded-full bg-[#f1f1f5] overflow-hidden"><span className="block h-full rounded-full bg-[#e46c6c]" style={{ width: `${(v / Math.max(1, n(sel?.totalDeductions))) * 100}%` }} /></div>
                    </div>
                  ))}
              </div>
              {detail && employer > 0 && (
                <div className="mt-auto pt-5">
                  <div className="rounded-2xl bg-[#e8f5ec] px-4 py-3 flex items-center gap-3">
                    <ShieldCheck size={18} className="text-[#2f8f4e] flex-shrink-0" />
                    <p className="text-[12.5px] text-[#1f5d35] leading-snug">
                      The company also put <b className="font-semibold">{fmtINR(employer)}</b> into your PF{n(detail.employer_esi) > 0 ? ' and ESI' : ''} this month — on top of your salary, never deducted.
                    </p>
                  </div>
                </div>
              )}
              {detail && (
                <p className="text-[11.5px] text-[#9a9aa8] mt-3 flex items-center gap-1.5"><CalendarCheck size={12} /> {n(detail.working_days)} working days · {n(detail.present_days)} present · {n(detail.lop_days)} loss-of-pay</p>
              )}
            </section>
          </div>

          <PayslipExplain payslipId={detail ? selId : null} lines={[
            ...earnings.map(([l, v]) => [l, v, 'earn']),
            ...deductions.map(([l, v]) => [l, v, 'ded']),
            ...(employer > 0 ? [['Employer contribution', employer, 'employer']] : []),
          ]} />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {sel && <TaxDocuments fy={fyOf(sel.payMonth, sel.payYear)} />}
            <SalaryAdvance />
          </div>

          {/* ── All payslips ── */}
          <section className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#efeff4]">
              <h2 className="text-[15px] font-semibold text-[#17113d]">Payslips · {year}</h2>
              <span className="text-[12px] text-[#9a9aa8]">{inYear.length} released · {ytd.paid} paid</span>
            </div>
            <div className="divide-y divide-[#f1f1f5]">
              {[...inYear].reverse().map(p => {
                const on = p._id === selId;
                return (
                  <div key={p._id} onClick={() => { setSelId(p._id); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                    className={`group px-5 py-3.5 flex items-center gap-4 cursor-pointer transition-colors ${on ? 'bg-[#f7f6fd]' : 'hover:bg-[#fafafc]'}`}>
                    <span className={`w-[46px] h-[50px] rounded-xl flex flex-col items-center justify-center flex-shrink-0 ${on ? 'bg-[#2a2260] text-white' : 'bg-[#f6f6f9] text-[#17113d]'}`}>
                      <span className={`text-[10px] font-semibold uppercase ${on ? 'text-white/60' : 'text-[#9a9aa8]'}`}>{p.payYear}</span>
                      <span className="text-[15px] font-semibold leading-none mt-0.5">{MONTHS[p.payMonth].slice(0, 3)}</span>
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[14px] font-semibold text-[#17113d]">{MONTHS[p.payMonth]} {p.payYear}</p>
                      <p className="text-[11.5px] text-[#9a9aa8] font-mono">{p.slipNumber}</p>
                    </div>
                    <div className="hidden md:block text-right w-[110px]"><p className="text-[11px] text-[#9a9aa8]">Gross</p><p className="text-[13px] text-[#4a4a5a] tabular-nums">{fmtINR(p.grossEarnings)}</p></div>
                    <div className="text-right w-[120px]"><p className="text-[11px] text-[#9a9aa8]">Take-home</p><p className="text-[15px] font-semibold text-[#17113d] tabular-nums">{fmtINR(p.netPay)}</p></div>
                    <span className={`min-w-[86px] text-center text-[11.5px] px-2.5 py-1 rounded-full font-semibold ${p.status === 'paid' ? 'bg-[#e8f5ec] text-[#2f8f4e]' : 'bg-[#fdf4e3] text-[#a06a0a]'}`}>{p.status === 'paid' ? 'Paid' : 'Finalised'}</span>
                    <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                      <button onClick={() => setViewing(p)} title="View payslip" className="att-icon-btn"><Eye size={15} /></button>
                      <button onClick={() => downloadPdf(p._id)} disabled={downloadingId === p._id} title="Download PDF" className="att-icon-btn"><Download size={15} /></button>
                      <ChevronRight size={15} className="text-[#c4c4cf] group-hover:text-[#2a2260] transition-colors" />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}

      {viewing && <PayslipModal id={viewing._id} onClose={() => setViewing(null)} adminScope={false} />}
    </div>
  );
}
