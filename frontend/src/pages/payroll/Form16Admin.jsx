/**
 * HR → Form 16. Every employee paid in the year, with their Part B (built
 * from payroll) and the Part A PDF HR downloads from TRACES and uploads here.
 */
import React, { useEffect, useState } from 'react';
import { Upload, FileDown, CheckCircle2 } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import { fmtDate } from './_shared';

async function download(url, name) {
  try {
    const r = await api.get(url, { responseType: 'blob' });
    const href = URL.createObjectURL(r.data);
    const a = document.createElement('a');
    a.href = href; a.download = name; a.click();
    URL.revokeObjectURL(href);
  } catch { toast.error('Download failed'); }
}

export default function Form16Admin({ fy }) {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(null);
  const load = () => api.get(`/payroll/mypay/admin/form16?fy=${fy}`).then(r => setRows(r.data.data || [])).catch(() => setRows([]));
  useEffect(() => { setRows(null); load(); }, [fy]); // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (emp, file) => {
    if (!file) return;
    const fd = new FormData();
    fd.append('financialYear', fy);
    fd.append('file', file);
    setBusy(emp.id);
    try {
      await api.post(`/payroll/mypay/admin/form16/${emp.id}/part-a`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success(`Part A uploaded for ${emp.name}`);
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Upload failed'); }
    finally { setBusy(null); }
  };

  const done = (rows || []).filter(r => r.partAUploadedAt).length;
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-100">
        <p className="text-[16px] font-bold text-slate-800">Form 16 · FY {fy}</p>
        <p className="text-[13px] text-slate-500">
          Part B is generated from payroll. Download Part A for each employee from TRACES and upload it here; the employee is notified and sees both in My Pay.
          {rows && rows.length > 0 && ` ${done} of ${rows.length} uploaded.`}
        </p>
      </div>
      {!rows ? <p className="py-10 text-center text-slate-400">Loading…</p>
        : rows.length === 0 ? <p className="py-10 text-center text-slate-400">No released payslips in FY {fy}.</p>
          : (
            <table className="w-full text-[14px]">
              <thead><tr className="text-left text-[12px] uppercase tracking-wider text-slate-500 border-b border-slate-100">
                <th className="px-4 py-2">Employee</th><th>PAN</th><th>Payslips</th><th>Part A</th><th className="text-right px-4">Files</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(e => (
                  <tr key={e.id}>
                    <td className="px-4 py-2 font-semibold text-slate-700">{e.name} <span className="text-slate-400 font-normal font-mono text-[12px]">{e.code}</span></td>
                    <td className={e.pan ? 'font-mono text-[13px]' : 'text-rose-600 text-[13px]'}>{e.pan || 'missing'}</td>
                    <td>{e.payslips}</td>
                    <td>{e.partAUploadedAt
                      ? <span className="inline-flex items-center gap-1 text-emerald-700 text-[13px]"><CheckCircle2 size={14} /> {fmtDate(e.partAUploadedAt)}</span>
                      : <span className="text-slate-400 text-[13px]">Not uploaded</span>}</td>
                    <td className="px-4 py-2">
                      <div className="flex justify-end items-center gap-2">
                        <button onClick={() => download(`/payroll/mypay/admin/form16/${e.id}/pdf?fy=${fy}`, `form16-partB-${e.code}-${fy}.pdf`)}
                          className="flex items-center gap-1 text-[13px] text-blue-700 hover:underline"><FileDown size={14} /> Part B</button>
                        {e.partAUploadedAt && (
                          <button onClick={() => download(`/payroll/mypay/admin/form16/${e.id}/part-a?fy=${fy}`, `form16-partA-${e.code}-${fy}.pdf`)}
                            className="flex items-center gap-1 text-[13px] text-blue-700 hover:underline"><FileDown size={14} /> Part A</button>
                        )}
                        <label className={`flex items-center gap-1 text-[13px] font-semibold px-2.5 py-1 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50 ${busy === e.id ? 'opacity-50 pointer-events-none' : ''}`}>
                          <Upload size={13} /> {e.partAUploadedAt ? 'Replace' : 'Upload'} Part A
                          <input type="file" accept=".pdf" className="hidden" onChange={ev => { upload(e, ev.target.files?.[0]); ev.target.value = ''; }} />
                        </label>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
    </div>
  );
}
