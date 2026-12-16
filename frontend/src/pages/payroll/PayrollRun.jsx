/**
 * Payroll Run + Admin Payslips Viewer
 *
 * Single page that does two things admins care about:
 *   1. Pick a month/year and click "Run Payroll" → backend computes
 *      payslips from each employee's salary_structure + attendance LOP.
 *   2. Browse the resulting payslips: view, download PDF, lock, mark
 *      paid, or delete (drafts only).
 *
 * Status lifecycle is rendered as a coloured pill (draft / locked / paid).
 */
import React, { useEffect, useState, useMemo } from 'react';
import { Play, Search, Eye, Lock, CheckCircle2, Trash2, Download, RefreshCw, FileText, Filter, AlertCircle, MailCheck, ListChecks, X, Wallet, BadgeCheck } from 'lucide-react';
import FlowGuide from '../../components/FlowGuide';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import useSortable from '../../components/table/useSortable';
import SortableTh from '../../components/table/SortableTh';
import { MONTH_NAMES, SHORT_MONTHS, fmtINR, fmtINRshort, StatusPill, StatCard } from './_shared';
import { askConfirm } from '../../utils/confirm';

export default function PayrollRun() {
  const today = new Date();
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [year, setYear]   = useState(today.getFullYear());
  // Optional: run only one pay group (empty = everyone).
  const [payGroupId, setPayGroupId] = useState('');
  const [payGroups, setPayGroups] = useState([]);
  useEffect(() => { api.get('/payroll-extras/groups').then(r => setPayGroups(r.data.data.groups || [])).catch(() => {}); }, []);
  const [payslips, setPayslips] = useState([]);
  const [previewRows, setPreviewRows] = useState([]);
  const [previewAutoLoading, setPreviewAutoLoading] = useState(false);
  const [loading, setLoading]   = useState(true);
  const [running, setRunning]   = useState(false);
  const [search, setSearch]     = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [viewing, setViewing]   = useState(null);
  const [preview, setPreview]   = useState(null);
  const [previewing, setPreviewing] = useState(false);
  // Per-row in-flight tracking for Lock/Mark-Paid/Delete/Preview-Email/Download —
  // guards against a fast double-click firing the same request twice.
  const [busyId, setBusyId] = useState(null);

  const load = () => {
    setLoading(true);
    setPreviewRows([]);
    api.get(`/payroll/admin/payslips?month=${month}&year=${year}`)
      .then(async r => {
        const rows = r.data.data || [];
        setPayslips(rows);
        // Nothing generated yet for this month — show a live, unsaved
        // projection (from current salary setup + attendance) instead of
        // a bare "click Run Payroll" empty state.
        if (rows.length === 0) {
          setPreviewAutoLoading(true);
          try {
            const pr = await api.post('/payroll/admin/run-month/preview', { month, year, payGroupId: payGroupId || undefined });
            const normalized = (pr.data.data || [])
              .filter(x => x.status !== 'no_structure')
              .map(x => ({
                id: `preview-${x.employee._id}`,
                firstName: x.employee.firstName,
                lastName: x.employee.lastName,
                employeeCode: x.employee.employeeCode || '',
                designation: x.employee.designation,
                department: x.employee.department,
                presentDays: x.paidDays,
                workingDays: x.workingDays,
                absentDays: x.absentDays,
                lopDays: x.lopDays,
                grossEarnings: x.grossEarnings,
                totalDeductions: x.totalDeductions,
                netPay: x.netPay,
                status: '__preview__',
              }));
            setPreviewRows(normalized);
          } catch (_) { /* silent — the empty state still renders */ }
          finally { setPreviewAutoLoading(false); }
        }
      })
      .catch(err => toast.error(err.response?.data?.message || 'Failed to load'))
      .finally(() => setLoading(false));
  };

  useEffect(load, [month, year]);

  const runPreview = async () => {
    setPreviewing(true);
    try {
      const r = await api.post('/payroll/admin/run-month/preview', { month, year, payGroupId: payGroupId || undefined });
      setPreview(r.data);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Preview failed');
    } finally { setPreviewing(false); }
  };

  const runPayroll = async (force = false) => {
    if (!await askConfirm(`Run payroll for ${MONTH_NAMES[month]} ${year}?\n\n${force ? '⚠️ Existing DRAFT payslips will be overwritten. Locked/paid are protected.' : 'Existing payslips will be skipped — flip the Force toggle to re-run.'}`)) return;
    setRunning(true);
    try {
      const r = await api.post('/payroll/admin/run-month', { month, year, force, payGroupId: payGroupId || undefined });
      const { created, updated, skipped, errors } = r.data.results;
      toast.success(`Generated: ${created} new · ${updated} updated · ${skipped} skipped${errors.length ? ` · ${errors.length} errors` : ''}`);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Run failed');
    } finally { setRunning(false); }
  };

  const lockPayslip = async (id) => {
    if (busyId) return;
    if (!await askConfirm('Lock this payslip? Employee will be able to see it once locked.')) return;
    setBusyId(id);
    try {
      await api.put(`/payroll/admin/payslips/${id}/lock`);
      toast.success('Locked');
      load();
    } catch (err) {
      // Manager-approval gate returns a distinct code so we can show a
      // clearer message than just "Lock failed".
      if (err.response?.data?.code === 'MANAGER_APPROVAL_REQUIRED') {
        toast.error(err.response.data.message, { duration: 6000 });
      } else {
        toast.error(err.response?.data?.message || 'Lock failed');
      }
    } finally { setBusyId(null); }
  };

  // Open the EXACT email body the employee would receive on lock in a new
  // tab. Lets admin spot wrong TDS / net pay / formatting before the
  // fire-and-forget email goes out.
  const previewEmail = (id) => {
    if (busyId) return;
    setBusyId(id);
    // We have to use fetch instead of api.get because we want the HTML to
    // open in a new tab, not parse as JSON.
    api.get(`/payroll/admin/payslips/${id}/preview-email`, { responseType: 'text' })
      .then(r => {
        const blob = new Blob([r.data], { type: 'text/html' });
        const url  = URL.createObjectURL(blob);
        const w    = window.open(url, '_blank', 'width=720,height=900,scrollbars=yes');
        // Revoke after 1 minute — gives the window time to render.
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        if (!w) toast.error('Allow popups for this site to preview the email.');
      })
      .catch(err => toast.error(err.response?.data?.message || 'Preview failed'))
      .finally(() => setBusyId(null));
  };

  const markPaid = async (id) => {
    if (busyId) return;
    if (!await askConfirm('Mark this payslip as paid?')) return;
    setBusyId(id);
    try {
      await api.put(`/payroll/admin/payslips/${id}/mark-paid`);
      toast.success('Marked paid');
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Mark paid failed'); }
    finally { setBusyId(null); }
  };

  const removeDraft = async (id) => {
    if (busyId) return;
    if (!await askConfirm('Delete this draft payslip? This cannot be undone.')) return;
    setBusyId(id);
    try {
      await api.delete(`/payroll/admin/payslips/${id}`);
      toast.success('Deleted');
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Delete failed'); }
    finally { setBusyId(null); }
  };

  const downloadPdf = async (id) => {
    if (busyId) return;
    setBusyId(id);
    try {
      const r = await api.get(`/payroll/admin/payslips/${id}/pdf`, { responseType: 'blob' });
      const objectUrl = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = `payslip-${id}.pdf`;
      a.click();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      toast.error(err.response?.data?.message || 'PDF download failed');
    } finally { setBusyId(null); }
  };

  const isPreview = payslips.length === 0 && previewRows.length > 0;
  const sourceRows = payslips.length > 0 ? payslips : previewRows;

  // Filtering + aggregation in memo so big lists stay snappy.
  const filtered = useMemo(() => {
    let rows = sourceRows;
    if (!isPreview && statusFilter !== 'all') rows = rows.filter(p => p.status === statusFilter);
    if (search) {
      const q = search.toLowerCase();
      rows = rows.filter(p =>
        `${p.firstName} ${p.lastName}`.toLowerCase().includes(q) ||
        (p.employeeCode || '').toLowerCase().includes(q) ||
        (p.department || '').toLowerCase().includes(q)
      );
    }
    return rows;
  }, [sourceRows, isPreview, search, statusFilter]);

  const sort = useSortable(filtered, {
    id: 'payroll-run',
    columns: {
      employee: { get: p => `${p.firstName || ''} ${p.lastName || ''}`.trim(), type: 'text' },
      designation: { get: p => p.designation, type: 'text' },
      presentDays: { get: p => (p.presentDays == null ? null : Number(p.presentDays)), type: 'number' },
      absentDays: { get: p => (p.absentDays == null ? null : Number(p.absentDays)), type: 'number' },
      lopDays: { get: p => (p.lopDays == null ? null : Number(p.lopDays)), type: 'number' },
      gross: { get: p => (p.grossEarnings == null ? null : Number(p.grossEarnings)), type: 'number' },
      deductions: { get: p => (p.totalDeductions == null ? null : Number(p.totalDeductions)), type: 'number' },
      netPay: { get: p => (p.netPay == null ? null : Number(p.netPay)), type: 'number' },
      status: { get: p => p.status, type: 'text' },
    },
  });

  const stats = useMemo(() => {
    const total = sourceRows.length;
    const draft = sourceRows.filter(p => p.status === 'draft').length;
    const locked = sourceRows.filter(p => p.status === 'locked').length;
    const paid = sourceRows.filter(p => p.status === 'paid').length;
    const gross = sourceRows.reduce((s, p) => s + Number(p.grossEarnings || 0), 0);
    const net   = sourceRows.reduce((s, p) => s + Number(p.netPay || 0), 0);
    return { total, draft, locked, paid, gross, net };
  }, [sourceRows]);

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Run payroll</h1>
          <p className="text-[13px] text-[#8a8a98] mt-0.5">
            Generate, review, lock, and pay employee salaries for any month.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <PeriodPicker month={month} year={year} onChange={(m, y) => { setMonth(m); setYear(y); }} />
          {payGroups.length > 0 && (
            <select value={payGroupId} onChange={e => setPayGroupId(e.target.value)} title="Run for one pay group"
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[14px] font-semibold text-slate-700">
              <option value="">Everyone</option>
              {payGroups.map(g => <option key={g.id} value={g.id}>{g.name} ({g.members})</option>)}
            </select>
          )}
          <button
            onClick={runPreview}
            disabled={previewing}
            className="flex items-center gap-1.5 border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 px-4 py-2 rounded-lg text-[15px] font-semibold disabled:opacity-60"
          >
            <ListChecks size={14} /> {previewing ? 'Previewing…' : 'Preview'}
          </button>
          <button
            onClick={() => runPayroll(false)}
            disabled={running}
            className="flex items-center gap-1.5 bg-[#2a2260] hover:bg-[#1f184d] text-white px-4 h-10 rounded-xl text-[13.5px] font-semibold shadow-[0_10px_22px_-12px_rgba(42,34,96,.8)] transition-all disabled:opacity-60"
          >
            <Play size={14} /> {running ? 'Running…' : 'Run Payroll'}
          </button>
        </div>
      </div>

      {/* The month's journey — where payroll stands right now */}
      <section className="att-kpi !p-6">
        <div className="flex items-center justify-between mb-5">
          <div>
            <p className="text-[15px] font-semibold text-[#17113d]">{MONTH_NAMES[month]} {year} · payroll journey</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-0.5">
              {isPreview ? 'Nothing is generated yet. Preview the numbers, then run payroll to create draft payslips.'
                : stats.draft > 0 ? `${stats.draft} draft payslip${stats.draft === 1 ? '' : 's'} to review and lock.`
                : stats.locked > 0 ? 'Payslips are locked. Mark them paid once salaries are transferred.'
                : stats.paid > 0 ? 'All done — salaries for this month are paid.' : 'Start by setting up salary structures under Salary Setup.'}
            </p>
          </div>
        </div>
        <FlowGuide active={stats.total === 0 ? 0 : isPreview ? 1 : stats.draft > 0 ? 3 : stats.locked > 0 ? 4 : stats.paid > 0 ? 5 : 1} steps={[
          { icon: Wallet, title: 'Salary set up', text: 'Structures for every employee' },
          { icon: ListChecks, title: 'Preview', text: 'Check projected numbers' },
          { icon: Play, title: 'Run', text: 'Create draft payslips' },
          { icon: Lock, title: 'Lock', text: 'Freeze after review' },
          { icon: BadgeCheck, title: 'Pay', text: 'Mark paid, payslips go out' },
        ]} />
      </section>

      {/* Stat row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label={isPreview ? 'Employees (Projected)' : 'Total Payslips'} value={stats.total} icon={FileText} />
        {isPreview ? (
          <StatCard label="Status" value="Not run yet" color="text-slate-500" />
        ) : (
          <StatCard label="Draft / Locked / Paid"
                    value={`${stats.draft} · ${stats.locked} · ${stats.paid}`}
                    color={stats.draft > 0 ? 'text-amber-700' : 'text-emerald-700'} />
        )}
        <StatCard label={isPreview ? 'Projected Gross' : 'Gross Payroll'} value={fmtINRshort(stats.gross)} color="text-blue-700" hint={fmtINR(stats.gross)} />
        <StatCard label={isPreview ? 'Projected Net' : 'Net Payable'}   value={fmtINRshort(stats.net)}   color="text-emerald-700" hint={fmtINR(stats.net)} />
      </div>

      {isPreview && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 flex items-start gap-3 text-[14px]">
          <ListChecks size={14} className="text-blue-600 mt-0.5 flex-shrink-0" />
          <p className="text-blue-800">
            Nothing has been generated for {MONTH_NAMES[month]} {year} yet — these are <strong>projected</strong> figures computed live from current salary setup and attendance, not saved anywhere. Click <strong>Run Payroll</strong> to create the official Draft payslips.
          </p>
        </div>
      )}

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="relative w-64">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search name / ID / dept"
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg text-[15px] focus:outline-none focus:border-blue-400"
            />
          </div>
          <div className={`flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg p-0.5 ${isPreview ? 'opacity-40 pointer-events-none' : ''}`} title={isPreview ? 'Not applicable until payroll has been run' : undefined}>
            {['all', 'draft', 'locked', 'paid'].map(s => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={`px-2.5 py-1 text-[13px] font-semibold rounded transition-colors capitalize ${
                  statusFilter === s ? 'bg-white shadow text-slate-800' : 'text-slate-500 hover:text-slate-700'
                }`}
              >{s}</button>
            ))}
          </div>
        </div>
        <button onClick={load} className="flex items-center gap-1.5 text-[14px] text-slate-600 hover:text-slate-800 border border-slate-200 px-2.5 py-1.5 rounded-lg">
          <RefreshCw size={12} /> Refresh
        </button>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <table className="w-full text-left text-[15px]">
          <thead className="bg-slate-50 text-[13px] font-bold text-slate-600 uppercase tracking-wider">
            <tr>
              <SortableTh sort={sort} k="employee" className="px-4 py-2.5">Employee</SortableTh>
              <SortableTh sort={sort} k="designation" className="px-4 py-2.5">Designation</SortableTh>
              <SortableTh sort={sort} k="presentDays" className="px-4 py-2.5 text-right">Present Days</SortableTh>
              <SortableTh sort={sort} k="absentDays" className="px-4 py-2.5 text-right">Absent Days</SortableTh>
              <SortableTh sort={sort} k="lopDays" className="px-4 py-2.5 text-right">LOP</SortableTh>
              <SortableTh sort={sort} k="gross" className="px-4 py-2.5 text-right">Gross</SortableTh>
              <SortableTh sort={sort} k="deductions" className="px-4 py-2.5 text-right">Deductions</SortableTh>
              <SortableTh sort={sort} k="netPay" className="px-4 py-2.5 text-right">Net Pay</SortableTh>
              <SortableTh sort={sort} k="status" className="px-4 py-2.5">Status</SortableTh>
              <th className="px-4 py-2.5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading || previewAutoLoading ? (
              <tr><td colSpan={10} className="py-10 text-center text-slate-400">Loading…</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={10} className="py-10 text-center text-slate-400">
                <div className="flex flex-col items-center gap-2">
                  <FileText size={32} className="text-slate-300" />
                  <p>No payslips for {MONTH_NAMES[month]} {year}.</p>
                  <p className="text-[13px]">No employee has a salary structure covering this month yet.</p>
                </div>
              </td></tr>
            ) : sort.sorted.map(p => (
              <tr key={p.id} className="hover:bg-slate-50">
                <td className="px-4 py-3">
                  <div className="font-semibold text-slate-800">{p.firstName} {p.lastName}</div>
                  <div className="text-[13px] text-slate-400 font-mono">{p.employeeCode}</div>
                </td>
                <td className="px-4 py-3 text-slate-600">
                  <div>{p.designation || '—'}</div>
                  <div className="text-[13px] text-slate-400">{p.department || ''}</div>
                </td>
                <td className="px-4 py-3 text-right text-[14px] text-slate-600 tabular-nums">
                  {p.presentDays != null ? Number(p.presentDays) : '—'}
                </td>
                <td className="px-4 py-3 text-right text-[14px]">
                  {Number(p.absentDays) > 0 ? (
                    <span className="text-rose-600 font-medium tabular-nums">{Number(p.absentDays)}</span>
                  ) : <span className="text-slate-300">—</span>}
                </td>
                <td className="px-4 py-3 text-right text-[14px]">
                  {Number(p.lopDays) > 0 ? (
                    <span className="inline-flex items-center gap-1 text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">
                      <AlertCircle size={11} /> {Number(p.lopDays)}d
                    </span>
                  ) : <span className="text-slate-300">—</span>}
                </td>
                <td className="px-4 py-3 text-right font-medium text-slate-700 tabular-nums">{fmtINR(p.grossEarnings)}</td>
                <td className="px-4 py-3 text-right font-medium text-red-600 tabular-nums">{fmtINR(p.totalDeductions)}</td>
                <td className={`px-4 py-3 text-right font-bold tabular-nums ${Number(p.netPay) > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{fmtINR(p.netPay)}</td>
                <td className="px-4 py-3">
                  {p.status === '__preview__'
                    ? <span className="text-[13px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-500">Not run</span>
                    : <StatusPill status={p.status} />}
                </td>
                <td className="px-4 py-3 text-right">
                  {p.status !== '__preview__' && (
                    <div className="flex items-center justify-end gap-1">
                      <IconBtn title="View" onClick={() => setViewing(p)} disabled={busyId === p.id}><Eye size={13} /></IconBtn>
                      <IconBtn title="Download PDF" onClick={() => downloadPdf(p.id)} disabled={busyId === p.id}><Download size={13} /></IconBtn>
                      {p.status === 'draft' && (
                        <>
                          <IconBtn title="Preview email (as employee will see)" onClick={() => previewEmail(p.id)} disabled={busyId === p.id} color="text-indigo-600 hover:bg-indigo-50"><MailCheck size={13} /></IconBtn>
                          <IconBtn title="Lock" onClick={() => lockPayslip(p.id)} disabled={busyId === p.id} color="text-blue-600 hover:bg-blue-50"><Lock size={13} /></IconBtn>
                          <IconBtn title="Delete" onClick={() => removeDraft(p.id)} disabled={busyId === p.id} color="text-red-500 hover:bg-red-50"><Trash2 size={13} /></IconBtn>
                        </>
                      )}
                      {p.status === 'locked' && (
                        <IconBtn title="Mark paid" onClick={() => markPaid(p.id)} disabled={busyId === p.id} color="text-emerald-600 hover:bg-emerald-50"><CheckCircle2 size={13} /></IconBtn>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Force-rerun hint */}
      {stats.draft > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-start gap-3 text-[14px]">
          <Filter size={14} className="text-amber-600 mt-0.5 flex-shrink-0" />
          <div className="flex-1">
            <p className="font-semibold text-amber-800">{stats.draft} draft payslip{stats.draft > 1 ? 's' : ''} pending</p>
            <p className="text-amber-700 mt-0.5">Drafts are admin-only — employees can't see them until you click the lock icon. To re-compute (e.g. after salary edits or backdated leave approvals), use the Force re-run button:</p>
          </div>
          <button
            onClick={() => runPayroll(true)}
            disabled={running}
            className="flex items-center gap-1 bg-amber-600 hover:bg-amber-700 text-white text-[13px] font-bold px-2.5 py-1.5 rounded disabled:opacity-60"
          >
            <RefreshCw size={11} /> Force Re-run
          </button>
        </div>
      )}

      {viewing && <PayslipModal id={viewing.id} onClose={() => setViewing(null)} adminScope />}
      {preview && <PreviewModal data={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

/** Dry-run preview — same computation as run-month, writes nothing. Lets
 *  the admin sanity-check LOP/gross/net before actually generating drafts. */
function PreviewModal({ data, onClose }) {
  const rows = data.data || [];
  const withStructure = rows.filter(r => r.status !== 'no_structure');
  const missing = rows.filter(r => r.status === 'no_structure');
  const sort = useSortable(withStructure, {
    id: 'payroll-run-preview',
    columns: {
      employee: { get: r => `${r.employee.firstName || ''} ${r.employee.lastName || ''}`.trim(), type: 'text' },
      paidDays: { get: r => (r.paidDays == null ? null : Number(r.paidDays)), type: 'number' },
      lopDays: { get: r => (r.lopDays == null ? null : Number(r.lopDays)), type: 'number' },
      gross: { get: r => (r.grossEarnings == null ? null : Number(r.grossEarnings)), type: 'number' },
      net: { get: r => (r.netPay == null ? null : Number(r.netPay)), type: 'number' },
      arrears: { get: r => (r.arrearsAmount == null ? null : Number(r.arrearsAmount)), type: 'number' },
    },
  });
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h3 className="text-[17px] font-bold text-slate-800">Preview — {MONTH_NAMES[data.month]} {data.year}</h3>
            <p className="text-[14px] text-slate-500 mt-0.5">Working days: {data.workingDays}. Nothing is saved by this preview.</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600"><X size={16} /></button>
        </div>
        <div className="overflow-y-auto p-4 flex-1">
          {missing.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3 text-[14px] text-amber-800">
              <p className="mb-1.5">{missing.length} employee(s) have no salary structure yet and will be skipped:</p>
              <div className="flex flex-wrap gap-1.5">
                {missing.map((m, i) => (
                  <span key={i} className="bg-white border border-amber-200 rounded-full px-2 py-0.5 text-[13px]">
                    {m.employee.firstName} {m.employee.lastName}
                  </span>
                ))}
              </div>
            </div>
          )}
          <table className="w-full text-[14px]">
            <thead className="text-[12px] font-bold text-slate-500 uppercase">
              <tr>
                <SortableTh sort={sort} k="employee" className="text-left py-1.5">Employee</SortableTh>
                <SortableTh sort={sort} k="paidDays" className="text-right py-1.5">Paid Days</SortableTh>
                <SortableTh sort={sort} k="lopDays" className="text-right py-1.5">LOP</SortableTh>
                <SortableTh sort={sort} k="gross" className="text-right py-1.5">Gross</SortableTh>
                <SortableTh sort={sort} k="net" className="text-right py-1.5">Net</SortableTh>
                <SortableTh sort={sort} k="arrears" className="text-right py-1.5">Arrears</SortableTh>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sort.sorted.map((r, i) => (
                <tr key={i}>
                  <td className="py-1.5">{r.employee.firstName} {r.employee.lastName}</td>
                  <td className="py-1.5 text-right">{r.paidDays}</td>
                  <td className="py-1.5 text-right">{r.lopDays > 0 ? <span className="text-amber-700">{r.lopDays}</span> : '—'}</td>
                  <td className="py-1.5 text-right">{fmtINR(r.grossEarnings)}</td>
                  <td className="py-1.5 text-right font-semibold">{fmtINR(r.netPay)}</td>
                  <td className="py-1.5 text-right">{r.arrearsAmount > 0 ? <span className="text-blue-700">{fmtINR(r.arrearsAmount)}</span> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end gap-2 px-6 py-3 border-t border-slate-100">
          <button onClick={onClose} className="px-4 py-2 border border-slate-200 rounded-lg text-[15px] text-slate-600 hover:bg-slate-50">Close</button>
        </div>
      </div>
    </div>
  );
}

function IconBtn({ title, onClick, children, disabled, color = 'text-slate-500 hover:bg-slate-100' }) {
  return (
    <button type="button" title={title} onClick={onClick} disabled={disabled}
      className={`w-7 h-7 flex items-center justify-center rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${color}`}>
      {children}
    </button>
  );
}

function PeriodPicker({ month, year, onChange }) {
  const years = [year - 1, year, year + 1];
  return (
    <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1.5">
      <select value={month} onChange={e => onChange(Number(e.target.value), year)} className="bg-transparent text-[15px] font-semibold focus:outline-none">
        {MONTH_NAMES.slice(1).map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
      </select>
      <select value={year} onChange={e => onChange(month, Number(e.target.value))} className="bg-transparent text-[15px] font-semibold focus:outline-none">
        {years.map(y => <option key={y} value={y}>{y}</option>)}
      </select>
    </div>
  );
}

/* ── Payslip viewer modal (admin scope) ────────────────────────────────── */
export function PayslipModal({ id, onClose, adminScope = false }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const url = adminScope ? `/payroll/admin/payslips/${id}` : `/payroll/my/${id}`;
    api.get(url)
      .then(r => setData(r.data.data))
      .catch(err => toast.error(err.response?.data?.message || 'Failed to load'))
      .finally(() => setLoading(false));
  }, [id, adminScope]);

  const downloadPdf = async () => {
    try {
      const path = adminScope ? `/payroll/admin/payslips/${id}/pdf` : `/payroll/my/${id}/pdf`;
      const r = await api.get(path, { responseType: 'blob' });
      const objectUrl = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = `payslip-${id}.pdf`;
      a.click();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      toast.error(err.response?.data?.message || 'PDF download failed');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl max-h-[92vh] overflow-hidden flex flex-col">
        {/* Hero header — same colour identity as the PDF for consistency */}
        <div className="nx-lite !rounded-none !border-x-0 !border-t-0 text-white px-6 py-5 flex items-start justify-between">
          <div>
            <p className="text-[13px] uppercase tracking-wider text-blue-200 font-bold">Payslip</p>
            <p className="text-[20px] font-bold mt-1">
              {data ? `${MONTH_NAMES[data.pay_month]} ${data.pay_year}` : 'Loading…'}
            </p>
            {data && (
              <p className="text-[14px] text-blue-100 mt-0.5">
                {data.firstName} {data.lastName} <span className="text-blue-300 font-mono ml-1">{data.employeeCode}</span>
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={downloadPdf} className="flex items-center gap-1.5 bg-white/15 hover:bg-white/25 text-white text-[14px] font-semibold px-3 py-1.5 rounded-lg">
              <Download size={13} /> PDF
            </button>
            <button onClick={onClose} className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center"><X size={16} /></button>
          </div>
        </div>
        <div className="overflow-y-auto p-6">
          {loading || !data ? (
            <div className="flex justify-center py-10"><div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" /></div>
          ) : <PayslipBody p={data} />}
        </div>
      </div>
    </div>
  );
}

/** Pure visual body for the payslip — used both inside the admin modal
 *  and on the employee MyPayroll detail page. */
export function PayslipBody({ p }) {
  const other = Array.isArray(p.other_components) ? p.other_components : [];
  const earnings = [
    ['Basic', p.basic],
    ['HRA', p.hra],
    ['Conveyance', p.conveyance],
    ...other.map(c => [c.name, c.value]),
    ...(Number(p.arrears_amount) > 0 ? [['Arrears', p.arrears_amount]] : []),
    ...(Number(p.bonus) > 0 ? [['Bonus', p.bonus]] : []),
    ...(Number(p.overtime) > 0 ? [['Overtime', p.overtime]] : []),
    ...(Number(p.reimbursement) > 0 ? [['Reimbursement', p.reimbursement]] : []),
  ];
  const deductions = [
    ['PF (Employee)', p.pf_employee],
    ['ESI (Employee)', p.esi_employee],
    ['Professional Tax', p.professional_tax],
    ['TDS', p.tds],
    ...(Number(p.arrears_extra_tds) > 0 ? [['TDS on Arrears', p.arrears_extra_tds]] : []),
    ...(Number(p.loan_recovery) > 0 ? [['Loan Recovery', p.loan_recovery]] : []),
  ];
  return (
    <div className="space-y-4">
      {/* Employee block */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[14px]">
        <KV label="Designation"  value={p.designation} />
        <KV label="Department"   value={p.department} />
        <KV label="PAN"          value={p.pan_number} />
        <KV label="UAN"          value={p.uan_number} />
        <KV label="Bank Name"    value={p.bank_name} />
        <KV label="Bank Account" value={p.bank_account} />
        <KV label="Bank IFSC"    value={p.bank_ifsc} />
        <KV label="Days Worked"  value={`${p.present_days} / ${p.working_days}${Number(p.lop_days) > 0 ? ` · LOP ${p.lop_days} (${fmtINR(p.lop_amount)})` : ''}`} />
      </div>

      {/* Earnings / Deductions */}
      <div className="grid md:grid-cols-2 gap-4">
        <Block title="Earnings" tint="emerald" rows={earnings} total={p.gross_earnings} />
        <Block title="Deductions" tint="rose" rows={deductions} total={p.total_deductions} />
      </div>

      {/* Employer contributions — not part of take-home, shown for transparency */}
      <div className="border border-slate-200 rounded-xl px-4 py-3 text-[13px] text-slate-500 flex flex-wrap gap-x-6 gap-y-1">
        <span>Employer PF: <span className="font-semibold text-slate-700">{fmtINR(p.employer_pf)}</span> (EPF {fmtINR(p.employer_epf)} + EPS {fmtINR(p.employer_eps)})</span>
        <span>Employer ESI: <span className="font-semibold text-slate-700">{fmtINR(p.employer_esi)}</span></span>
      </div>

      {/* Net pay */}
      <div className={`border rounded-xl px-5 py-4 flex items-center justify-between ${
        Number(p.net_pay) > 0
          ? 'bg-gradient-to-r from-blue-50 via-indigo-50 to-blue-50 border-blue-200'
          : 'bg-gradient-to-r from-rose-50 via-red-50 to-rose-50 border-rose-200'
      }`}>
        <div>
          <p className={`text-[12px] font-bold uppercase tracking-wider ${Number(p.net_pay) > 0 ? 'text-blue-700' : 'text-rose-700'}`}>Net Pay</p>
          <p className={`text-[13px] mt-0.5 ${Number(p.net_pay) > 0 ? 'text-blue-500' : 'text-rose-500'}`}>
            {Number(p.net_pay) > 0 ? 'Amount credited to bank' : 'Deductions exceed earnings — review before locking'}
          </p>
        </div>
        <p className={`text-[26px] font-bold tabular-nums ${Number(p.net_pay) > 0 ? 'text-blue-800' : 'text-rose-800'}`}>{fmtINR(p.net_pay)}</p>
      </div>
    </div>
  );
}

function KV({ label, value }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-slate-400 w-28 flex-shrink-0">{label}:</span>
      <span className="text-slate-700 font-medium truncate">{value || '—'}</span>
    </div>
  );
}

function Block({ title, tint, rows, total }) {
  const palette = tint === 'emerald'
    ? { head: 'bg-emerald-50 text-emerald-800', amt: 'text-emerald-700' }
    : { head: 'bg-rose-50 text-rose-800', amt: 'text-rose-700' };
  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden">
      <div className={`px-4 py-2 text-[13px] font-bold uppercase tracking-wider ${palette.head}`}>{title}</div>
      <div className="divide-y divide-slate-100">
        {rows.map(([label, amt]) => (
          <div key={label} className="px-4 py-2 flex items-center justify-between gap-2 text-[14px]">
            <span className="text-slate-600 truncate min-w-0">{label}</span>
            <span className={`font-semibold flex-shrink-0 tabular-nums ${palette.amt}`}>{fmtINR(amt)}</span>
          </div>
        ))}
        <div className="px-4 py-2.5 flex items-center justify-between text-[15px] bg-slate-50 font-bold text-slate-800">
          <span>Total</span>
          <span className={palette.amt}>{fmtINR(total)}</span>
        </div>
      </div>
    </div>
  );
}
