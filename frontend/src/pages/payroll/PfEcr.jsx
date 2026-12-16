import React, { useCallback, useEffect, useState } from 'react';
import { FileText, Loader2, Download, AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, Loading } from '../../components/page/Kit';
import { errMsg } from '../../components/page/Modal';
import BackButton from '../../components/BackButton';

/* Monthly PF return file (ECR) from finalised payslips, plus the challan totals.
 * A draft until the accountant has seen the portal accept one — said on the page. */

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export default function PfEcr() {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const [month, setMonth] = useState(prev.getMonth() + 1);
  const [year, setYear] = useState(prev.getFullYear());
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setD(null);
    api.get('/payroll-ecr', { params: { month, year } }).then(r => setD(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setD({ lines: [], skipped: [], warnings: [], totals: {}, challan: {} }); });
  }, [month, year]);
  useEffect(load, [load]);

  const download = async () => {
    setBusy(true);
    try {
      const r = await api.get('/payroll-ecr/download', { params: { month, year }, responseType: 'blob' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(r.data); a.download = `ECR_${String(month).padStart(2, '0')}${year}.txt`; a.click(); URL.revokeObjectURL(a.href);
    } catch (e) {
      let msg = 'Could not download';
      try { msg = JSON.parse(await e.response.data.text()).message || msg; } catch { /* keep default */ }
      toast.error(msg);
    } finally { setBusy(false); }
  };
  const T = d?.totals || {}, C = d?.challan || {};

  return (
    <Page>
      <BackButton to="/payroll/compliance" label="Compliance" />
      <PageHeader eyebrow="Payroll" title="PF return (ECR)" subtitle="The monthly PF upload file, built from finalised payslips."
        actions={<div className="flex gap-2 items-center">
          <select value={month} onChange={e => setMonth(Number(e.target.value))} className="h-10 rounded-xl border border-[#e6e6ee] px-3 text-[13px] bg-white">{MON.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
          <select value={year} onChange={e => setYear(Number(e.target.value))} className="h-10 rounded-xl border border-[#e6e6ee] px-3 text-[13px] bg-white">{[now.getFullYear() - 1, now.getFullYear()].map(y => <option key={y} value={y}>{y}</option>)}</select>
          <button className={btnPrimary} disabled={busy || !d?.lines?.length} onClick={download}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Download ECR file</button>
        </div>} />

      <div className="rounded-2xl border border-[#f1d9a0] bg-[#fff8e6] px-4 py-3 text-[12.5px] text-[#7a5a10] flex gap-2.5">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" />
        <span><b>Draft — not yet confirmed by your accountant.</b> The file follows the EPFO ECR text layout, but it has not been checked against one the portal accepted. Look at the figures below, and try the first upload in the portal's validator before relying on it. Only <b>finalised</b> (locked or paid) payslips are included.</span>
      </div>

      {!d ? <Loading cards={4} /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[['Members', T.members || 0, `${d.payslips || 0} finalised payslips`], ['EPF wages', inr(T.epfWages), 'on which PF was charged'], ['A/c 01 · EPF', inr(C.acc01), 'member + employer'],
              ['A/c 10 · pension', inr(C.acc10), 'employer EPS'], ['Challan total', inr(C.total), 'incl. admin 02 + EDLI 21']].map(([l, v, s]) => (
              <div key={l} className="rounded-2xl border border-[#ececf3] bg-white p-4"><span className="text-[12px] text-[#8a8a98]">{l}</span><b className="block text-[22px] text-[#17113d]">{v}</b><span className="text-[11.5px] text-[#8a8a98]">{s}</span></div>))}
          </div>

          {d.skipped.length > 0 && (
            <Panel title={`${d.skipped.length} left out — fix before filing`} subtitle="On PF this month but cannot go in the file">
              <ul className="divide-y divide-[#f0f0f5]">{d.skipped.map(s => <li key={s.code} className="px-5 py-2.5 text-[13px]"><b className="text-[#17113d]">{s.name}</b> <span className="text-[#8a8a98]">{s.code}</span> <span className="text-[#a02828]">· {s.reason}</span></li>)}</ul>
            </Panel>)}
          {d.warnings.length > 0 && <Panel title="Worth a look"><ul className="px-5 pb-4 space-y-1 text-[12.5px] text-[#7a5a10]">{d.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></Panel>}

          {d.lines.length === 0 ? <Empty icon={FileText} title="Nothing to file for this month" text="There are no finalised payslips with PF for this month. Lock or pay the payroll run first." /> : (
            <Panel title="Members in the file" subtitle={`${MON[month - 1]} ${year}`}>
              <div className="overflow-x-auto"><table className="stack-table w-full text-[12.5px]">
                <thead><tr className="text-left text-[#8a8a98] border-y border-[#f0f0f5]">{['UAN', 'Name', 'Gross', 'EPF wages', 'EPS wages', 'EDLI wages', 'EPF (member)', 'EPS', 'EPF–EPS diff', 'NCP days'].map((h, i) => <th key={h} className={`px-3 py-2 font-medium ${i > 1 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-[#f0f0f5]">{d.lines.map(l => (
                  <tr key={l.uan}><td className="px-3 py-2 font-mono">{l.uan}</td><td className="px-3 py-2 text-[#17113d] font-medium">{l.name}</td>
                    {[l.gross, l.epfWages, l.epsWages, l.edliWages, l.epf, l.eps, l.diff, l.ncp].map((v, i) => <td key={i} className="px-3 py-2 text-right">{i < 7 ? inr(v) : v}</td>)}</tr>))}</tbody>
              </table></div>
            </Panel>)}
        </>)}
    </Page>
  );
}
