import React, { useState } from 'react';
import { Calculator, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, btnPrimary } from '../../components/page/Kit';
import { Field, inputCls, errMsg } from '../../components/page/Modal';

/* Salary offer calculator — yearly CTC in, monthly breakup and estimated
 * take-home out. Saves nothing. */

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const Row = ({ l, v, strong, neg }) => (
  <tr className={strong ? 'bg-[#f6f7fa]' : ''}><td className={`px-5 py-2 ${strong ? 'font-semibold text-[#17113d]' : 'text-[#4a4a5a]'}`}>{l}</td>
    <td className={`px-5 py-2 text-right ${strong ? 'font-semibold text-[#17113d]' : neg ? 'text-[#a02c2c]' : 'text-[#2d2a45]'}`}>{neg ? '− ' : ''}{inr(v)}</td></tr>
);

export default function CtcCalculator() {
  const [f, setF] = useState({ ctcAnnual: '', basicPercent: 40, hraPercentOfBasic: 50, state: '', pfApplicable: true, esiApplicable: true });
  const [res, setRes] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const go = async (e) => {
    e?.preventDefault(); setBusy(true);
    try {
      const r = await api.post('/payroll/ctc-calculator', { ...f, ctcAnnual: Number(f.ctcAnnual), basicPercent: Number(f.basicPercent), hraPercentOfBasic: Number(f.hraPercentOfBasic), state: f.state || undefined });
      setRes(r.data.data);
    } catch (err) { toast.error(errMsg(err, 'Could not calculate')); } finally { setBusy(false); }
  };
  const m = res?.monthly;
  return (
    <Page>
      <PageHeader eyebrow="Payroll" title="Salary offer calculator" subtitle="Enter a yearly CTC to see the monthly breakup and the estimated take-home. Nothing is saved." />
      <div className="grid lg:grid-cols-[360px_1fr] gap-4 items-start">
        <Panel title="Offer">
          <form onSubmit={go} className="p-5 space-y-3.5">
            <Field label="Yearly CTC (₹)"><input type="number" min="1" value={f.ctcAnnual} onChange={e => set('ctcAnnual', e.target.value)} className={inputCls} autoFocus placeholder="e.g. 600000" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Basic" hint="% of CTC"><input type="number" min="20" max="100" value={f.basicPercent} onChange={e => set('basicPercent', e.target.value)} className={inputCls} /></Field>
              <Field label="HRA" hint="% of basic"><input type="number" min="0" max="100" value={f.hraPercentOfBasic} onChange={e => set('hraPercentOfBasic', e.target.value)} className={inputCls} /></Field>
            </div>
            <Field label="Work state" hint="(for professional tax)"><input value={f.state} onChange={e => set('state', e.target.value)} className={inputCls} placeholder="e.g. Tamil Nadu" /></Field>
            <label className="flex items-center gap-2 text-[13px] text-[#2d2a45]"><input type="checkbox" checked={f.pfApplicable} onChange={e => set('pfApplicable', e.target.checked)} className="w-4 h-4 accent-[#2a2260]" /> PF applies</label>
            <label className="flex items-center gap-2 text-[13px] text-[#2d2a45]"><input type="checkbox" checked={f.esiApplicable} onChange={e => set('esiApplicable', e.target.checked)} className="w-4 h-4 accent-[#2a2260]" /> ESI applies (only if gross is under the ESI limit)</label>
            <button disabled={busy || !(Number(f.ctcAnnual) > 0)} className={`${btnPrimary} w-full justify-center`}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Calculator size={14} />} Calculate</button>
          </form>
        </Panel>
        <Panel title="Monthly breakup" subtitle={res ? `CTC ${inr(res.ctcAnnual)} a year` : 'Fill in the offer and press Calculate.'}>
          {!res ? <div className="py-16 text-center text-[13px] text-[#8a8a98]">Your breakup will appear here.</div> : (
            <>
              <div className="grid grid-cols-2 gap-3 p-5 pb-2">
                <div className="rounded-2xl bg-[#e8f5ec] p-4"><p className="text-[12px] text-[#1f5a35]">Estimated take-home / month</p><p className="text-[24px] font-bold text-[#17113d]">{inr(m.takeHome)}</p></div>
                <div className="rounded-2xl bg-[#ecebf6] p-4"><p className="text-[12px] text-[#4a3a9a]">Gross / month</p><p className="text-[24px] font-bold text-[#17113d]">{inr(m.gross)}</p></div>
              </div>
              <table className="w-full text-[13px]"><tbody className="divide-y divide-[#f0f0f5]">
                <Row l="Basic" v={m.basic} /><Row l="HRA" v={m.hra} />{m.conveyance > 0 && <Row l="Conveyance" v={m.conveyance} />}
                {m.other.map(c => <Row key={c.name} l={c.name} v={c.value} />)}
                <Row l="Gross salary" v={m.gross} strong />
                <Row l="Employee PF" v={m.employeePf} neg /><Row l="Employee ESI" v={m.employeeEsi} neg /><Row l="Professional tax" v={m.professionalTax} neg />
                <Row l="Take-home (before income tax)" v={m.takeHome} strong />
                <Row l="Employer PF (part of CTC)" v={m.employerPf} /><Row l="Employer ESI (part of CTC)" v={m.employerEsi} />
              </tbody></table>
              {res.wageCheck && res.wageCheck.issues?.length > 0 && <p className="mx-5 mt-3 text-[12.5px] rounded-xl bg-[#fff6e5] text-[#8a5a0a] px-3 py-2">{res.wageCheck.issues[0].message}</p>}
              <p className="px-5 py-4 text-[12px] text-[#8a8a98]">{res.note}</p>
            </>)}
        </Panel>
      </div>
    </Page>
  );
}
