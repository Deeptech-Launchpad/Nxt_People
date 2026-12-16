import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Users, Plus, Trash2, Loader2, Download, Banknote, AlertTriangle, RotateCcw, Scale, Upload, FileSpreadsheet, CheckCircle2, Search, Check, Pencil } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, btnGhost } from '../../components/page/Kit';
import Modal, { Field, inputCls, areaCls, errMsg } from '../../components/page/Modal';
import { MONTH_NAMES, fmtINR } from './_shared';
import { askConfirm } from '../../utils/confirm';

/* Payroll extras: pay groups, failed bank transfers, last month's unpaid-day
 * correction, labour welfare fund, opening balances and the parallel-run test.
 * They share one file because they share one idea: things HR needs around the
 * monthly run that the run itself does not cover. */

const Spin = () => <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>;
const now = new Date();

function MonthPick({ m, y, onChange }) {
  return (
    <div className="flex items-center gap-1.5 bg-white border border-[#e6e6ee] rounded-xl px-2 h-10">
      <select value={m} onChange={e => onChange(Number(e.target.value), y)} className="bg-transparent text-[14px] font-semibold focus:outline-none">
        {MONTH_NAMES.slice(1).map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
      </select>
      <select value={y} onChange={e => onChange(m, Number(e.target.value))} className="bg-transparent text-[14px] font-semibold focus:outline-none">
        {[y - 1, y, y + 1].filter((v, i, a) => a.indexOf(v) === i).map(v => <option key={v} value={v}>{v}</option>)}
      </select>
    </div>
  );
}

/** Very small CSV reader — enough for a spreadsheet export: quotes, commas, header row. */
function parseCsv(text) {
  const rows = []; let cur = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { cur.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; cur.push(cell); rows.push(cur); cur = []; cell = ''; }
    else cell += c;
  }
  if (cell || cur.length) { cur.push(cell); rows.push(cur); }
  const [head, ...body] = rows.filter(r => r.some(x => String(x).trim()));
  const keys = (head || []).map(h => String(h).trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
  return body.map(r => Object.fromEntries(keys.map((k, i) => [k, String(r[i] ?? '').trim()])));
}
const pick = (row, ...names) => { for (const n of names) if (row[n] !== undefined && row[n] !== '') return row[n]; return ''; };
const num = (v) => Number(String(v).replace(/[₹,\s]/g, '')) || 0;

/* ── Pay groups ───────────────────────────────────────────────────────── */
function GroupForm({ group, onClose, onDone }) {
  const [name, setName] = useState(group?.name || ''); const [description, setDescription] = useState(group?.description || ''); const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { const r = group ? await api.put(`/payroll-extras/groups/${group.id}`, { name, description }) : await api.post('/payroll-extras/groups', { name, description }); toast.success(r.data.message); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Modal title={group ? 'Edit group' : 'New pay group'} sub="Groups let you run payroll for some people at a time." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy || name.trim().length < 2} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button></>}>
      <div className="space-y-3">
        <Field label="Name"><input value={name} onChange={e => setName(e.target.value)} className={inputCls} maxLength={80} placeholder="e.g. Interns, Contract staff" /></Field>
        <Field label="Note" hint="(optional)"><textarea rows={2} value={description} onChange={e => setDescription(e.target.value)} className={areaCls} maxLength={300} /></Field>
      </div>
    </Modal>
  );
}

function MembersModal({ group, onClose, onDone }) {
  const [rows, setRows] = useState(null); const [sel, setSel] = useState(new Set()); const [q, setQ] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api.get(`/payroll-extras/groups/${group.id}/members`).then(r => { setRows(r.data.data); setSel(new Set(r.data.data.filter(x => x.inGroup).map(x => x.id))); }).catch(e => { toast.error(errMsg(e, 'Could not load')); setRows([]); }); }, [group.id]);
  const shown = (rows || []).filter(x => `${x.firstName} ${x.lastName} ${x.code} ${x.department}`.toLowerCase().includes(q.toLowerCase()));
  const toggle = (id) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const save = async () => {
    setBusy(true);
    try { const r = await api.put(`/payroll-extras/groups/${group.id}/members`, { employeeIds: [...sel] }); toast.success(r.data.message); onDone(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Modal title={`People in ${group.name}`} sub="A person belongs to one group at a time." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={save} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save ({sel.size})</button></>}>
      <div className="relative mb-2"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8a8a98]" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, ID, department" className={`${inputCls} pl-8`} /></div>
      {!rows ? <Spin /> : (
        <ul className="max-h-[340px] overflow-y-auto -mx-1">
          {shown.map(x => (
            <li key={x.id}><label className="flex items-center gap-3 px-2 py-1.5 rounded-xl hover:bg-[#f4f4f8] cursor-pointer">
              <input type="checkbox" checked={sel.has(x.id)} onChange={() => toggle(x.id)} />
              <span className="mr-auto min-w-0"><b className="text-[13.5px] text-[#17113d]">{x.firstName} {x.lastName}</b> <small className="text-[#8a8a98]">{x.code} · {x.department || '—'}</small></span>
              {x.groupName && x.groupName !== group.name && <small className="text-[11.5px] text-[#9a6208] bg-[#fff3dc] px-2 py-0.5 rounded-full">now in {x.groupName}</small>}
            </label></li>))}
        </ul>)}
    </Modal>
  );
}

export function PayGroups() {
  const [data, setData] = useState(null); const [form, setForm] = useState(null); const [members, setMembers] = useState(null);
  const load = useCallback(() => { api.get('/payroll-extras/groups').then(r => setData(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setData({ groups: [], unassigned: 0 }); }); }, []);
  useEffect(load, [load]);
  const remove = async (g) => {
    if (!await askConfirm(`Remove "${g.name}"? Its people become unassigned. Nothing else changes.`)) return;
    try { const r = await api.delete(`/payroll-extras/groups/${g.id}`); toast.success(r.data.message); load(); } catch (e) { toast.error(errMsg(e, 'Could not remove')); }
  };
  return (
    <Page>
      <PageHeader eyebrow="Payroll" title="Pay groups" subtitle="Run payroll for interns, contract staff or any set of people separately. Pick the group on the Run payroll screen."
        actions={<button onClick={() => setForm({})} className={`${btnPrimary} h-9`}><Plus size={14} /> New group</button>} />
      {!data ? <Spin /> : (
        <Panel title="Groups" subtitle={`${data.unassigned} active ${data.unassigned === 1 ? 'person is' : 'people are'} not in any group. They are paid with "Everyone".`}>
          {data.groups.length === 0 ? <Empty icon={Users} title="No groups yet" text="Without groups, Run payroll pays everyone together." />
            : <ul className="divide-y divide-[#f0f0f5]">{data.groups.map(g => (
              <li key={g.id} className="flex items-center gap-3 px-5 py-3.5">
                <div className="mr-auto min-w-0"><p className="text-[14px] font-semibold text-[#17113d]">{g.name}</p><p className="text-[12.5px] text-[#8a8a98]">{g.members} {g.members === 1 ? 'person' : 'people'}{g.description ? ` · ${g.description}` : ''}</p></div>
                <button onClick={() => setMembers(g)} className={`${btnGhost} h-8`}><Users size={13} /> People</button>
                <button onClick={() => setForm(g)} className={`${btnGhost} h-8`}><Pencil size={13} /></button>
                <button onClick={() => remove(g)} className={`${btnGhost} h-8 text-[#a02c2c]`}><Trash2 size={13} /></button>
              </li>))}</ul>}
        </Panel>)}
      {form && <GroupForm group={form.id ? form : null} onClose={() => setForm(null)} onDone={() => { setForm(null); load(); }} />}
      {members && <MembersModal group={members} onClose={() => setMembers(null)} onDone={() => { setMembers(null); load(); }} />}
    </Page>
  );
}

/* ── Bank transfers ───────────────────────────────────────────────────── */
export function BankTransfers() {
  const [my, setMy] = useState({ m: now.getMonth() + 1, y: now.getFullYear() }); const [data, setData] = useState(null); const [failing, setFailing] = useState(null); const [reason, setReason] = useState('');
  const load = useCallback(() => { setData(null); api.get(`/payroll-extras/transfers?month=${my.m}&year=${my.y}`).then(r => setData(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setData({ rows: [], counts: {} }); }); }, [my]);
  useEffect(load, [load]);
  const fail = async () => { try { const r = await api.put(`/payroll-extras/transfers/${failing.id}/fail`, { reason }); toast.success(r.data.message); setFailing(null); setReason(''); load(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } };
  const retry = async (x) => { try { const r = await api.put(`/payroll-extras/transfers/${x.id}/retry`); toast.success(r.data.message); load(); } catch (e) { toast.error(errMsg(e, 'Could not retry')); } };
  const download = async () => {
    try {
      const r = await api.get(`/payroll-extras/transfers/retry-file?month=${my.m}&year=${my.y}`, { responseType: 'blob' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(r.data); a.download = `neft-retry-${my.m}-${my.y}.csv`; a.click(); URL.revokeObjectURL(a.href); load();
    } catch (e) { toast.error('Nothing is marked for retry yet.'); }
  };
  const c = data?.counts || {};
  const stateOf = (x) => x.paymentStatus === 'failed' ? ['Failed', 'bg-[#fdeaea] text-[#a02c2c]'] : x.paymentStatus === 'retry' ? ['Ready to retry', 'bg-[#fff3dc] text-[#9a6208]'] : x.exportedAt ? [x.retryCount ? `Sent again (${x.retryCount})` : 'Sent to bank', 'bg-[#e8f5ec] text-[#1f5a35]'] : ['Not sent yet', 'bg-[#f1f1f6] text-[#8a8a98]'];
  return (
    <Page>
      <PageHeader eyebrow="Payroll" title="Bank transfers" subtitle="When the bank rejects a salary, mark it, fix the account, and send only that one again."
        actions={<><MonthPick m={my.m} y={my.y} onChange={(m, y) => setMy({ m, y })} />
          <button onClick={download} disabled={!c.retry} className={`${btnPrimary} h-10`}><Download size={14} /> Retry file{c.retry ? ` (${c.retry})` : ''}</button></>} />
      {!data ? <Spin /> : (
        <Panel title={`${MONTH_NAMES[my.m]} ${my.y}`} subtitle={`${c.total || 0} salaries · ${c.failed || 0} failed · ${c.retry || 0} ready to retry`}>
          {data.rows.length === 0 ? <Empty icon={Banknote} title="No locked payslips" text="Lock the month's payslips first. Then you can track each transfer here." />
            : <table className="w-full text-[13px]"><thead><tr className="text-left"><th className="px-5 py-2">Employee</th><th>Account</th><th className="text-right">Net pay</th><th>Status</th><th /></tr></thead>
              <tbody className="divide-y divide-[#f0f0f5]">{data.rows.map(x => { const [l, cl] = stateOf(x); return (
                <tr key={x.id}>
                  <td className="px-5 py-3"><b className="text-[#17113d]">{x.firstName} {x.lastName}</b><small className="block text-[#8a8a98]">{x.code}</small></td>
                  <td>{x.bankOk ? <span className="text-[#4a4a5a]">{x.bankName || ''} ····{String(x.bankAccount).slice(-4)}</span> : <span className="inline-flex items-center gap-1 text-[#a02c2c]"><AlertTriangle size={12} /> Bank details missing</span>}</td>
                  <td className="text-right font-semibold">{fmtINR(x.netPay)}</td>
                  <td><span className={`text-[11.5px] font-semibold px-2 py-0.5 rounded-full ${cl}`}>{l}</span>{x.failureReason && <small className="block text-[#a02c2c] mt-0.5">{x.failureReason}</small>}</td>
                  <td className="text-right pr-5">
                    {x.paymentStatus === 'failed' ? <button onClick={() => retry(x)} className={`${btnGhost} h-8`}><RotateCcw size={13} /> Retry</button>
                      : x.paymentStatus !== 'retry' && x.exportedAt ? <button onClick={() => { setFailing(x); setReason(''); }} className={`${btnGhost} h-8`}>Mark failed</button> : null}
                  </td>
                </tr>); })}</tbody></table>}
        </Panel>)}
      {failing && (
        <Modal title="Mark as failed" sub={`${failing.firstName} ${failing.lastName} · ${fmtINR(failing.netPay)}`} onClose={() => setFailing(null)}
          footer={<><button onClick={() => setFailing(null)} className={btnGhost}>Cancel</button><button onClick={fail} disabled={reason.trim().length < 3} className={btnPrimary}>Mark failed</button></>}>
          <Field label="What did the bank say?"><textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} className={areaCls} maxLength={300} placeholder="e.g. Account closed, IFSC invalid" /></Field>
        </Modal>)}
    </Page>
  );
}

/* ── Last month's unpaid-day correction ───────────────────────────────── */
export function LopCorrection() {
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const [my, setMy] = useState({ m: prev.getMonth() + 1, y: prev.getFullYear() }); const [data, setData] = useState(null); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setData(null); api.get(`/payroll-extras/lop-correction?month=${my.m}&year=${my.y}`).then(r => setData(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setData({ rows: [], appliesTo: {} }); }); }, [my]);
  useEffect(load, [load]);
  const apply = async () => { setBusy(true); try { const r = await api.post('/payroll-extras/lop-correction/apply', { month: my.m, year: my.y }); toast.success(r.data.message); load(); } catch (e) { toast.error(errMsg(e, 'Could not apply')); } finally { setBusy(false); } };
  const open = (data?.rows || []).filter(r => !r.applied);
  return (
    <Page>
      <PageHeader eyebrow="Payroll" title="Unpaid-day correction" subtitle="After payroll, a regularization or leave can change who was absent. This finds the difference and adds a fix to the next payroll."
        actions={<><MonthPick m={my.m} y={my.y} onChange={(m, y) => setMy({ m, y })} />
          <button onClick={apply} disabled={busy || !open.length} className={`${btnPrimary} h-10`}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Add to {data?.appliesTo?.m ? `${MONTH_NAMES[data.appliesTo.m]} payroll` : 'next payroll'}</button></>} />
      {!data ? <Spin /> : (
        <Panel title={`${MONTH_NAMES[my.m]} ${my.y}`} subtitle="Compared with attendance and leave as they are today.">
          {data.rows.length === 0 ? <Empty icon={CheckCircle2} tone="green" title="Nothing to correct" text="Every payslip's unpaid days match today's attendance." />
            : <table className="w-full text-[13px]"><thead><tr className="text-left"><th className="px-5 py-2">Employee</th><th>Deducted</th><th>Should be</th><th className="text-right">Fix</th><th className="pr-5 text-right" /></tr></thead>
              <tbody className="divide-y divide-[#f0f0f5]">{data.rows.map(r => (
                <tr key={r.payslipId}>
                  <td className="px-5 py-3"><b className="text-[#17113d]">{r.name}</b><small className="block text-[#8a8a98]">{r.code}</small></td>
                  <td>{r.paidLopDays} day(s)</td><td>{r.correctLopDays} day(s)</td>
                  <td className={`text-right font-semibold ${r.amount > 0 ? 'text-[#1f5a35]' : 'text-[#a02c2c]'}`}>{r.amount > 0 ? `+ ${fmtINR(r.amount)} back to pay` : `− ${fmtINR(Math.abs(r.amount))} to deduct`}</td>
                  <td className="pr-5 text-right">{r.applied && <span className="text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-[#e8f5ec] text-[#1f5a35]">Added</span>}</td>
                </tr>))}</tbody></table>}
        </Panel>)}
    </Page>
  );
}

/* ── Labour welfare fund ──────────────────────────────────────────────── */
function LwfModal({ rule, onClose, onDone }) {
  const [f, setF] = useState({ enabled: rule.enabled, employeeAmount: rule.employeeAmount, employerAmount: rule.employerAmount, months: rule.months || [], note: rule.note || '' }); const [busy, setBusy] = useState(false);
  const toggleM = (m) => setF(s => ({ ...s, months: s.months.includes(m) ? s.months.filter(x => x !== m) : [...s.months, m] }));
  const go = async () => { setBusy(true); try { const r = await api.put(`/payroll-extras/lwf/${encodeURIComponent(rule.state)}`, f); toast.success(r.data.message); onDone(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); } };
  return (
    <Modal title={`${rule.state} · labour welfare fund`} sub="Rates differ by state and change. Enter what your accountant confirms." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button></>}>
      <div className="space-y-3">
        <label className="flex items-center gap-2 text-[13.5px] font-semibold text-[#17113d]"><input type="checkbox" checked={f.enabled} onChange={e => setF(s => ({ ...s, enabled: e.target.checked }))} /> Collect LWF in this state</label>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Employee share (₹)"><input type="number" min="0" value={f.employeeAmount} onChange={e => setF(s => ({ ...s, employeeAmount: e.target.value }))} className={inputCls} /></Field>
          <Field label="Employer share (₹)"><input type="number" min="0" value={f.employerAmount} onChange={e => setF(s => ({ ...s, employerAmount: e.target.value }))} className={inputCls} /></Field>
        </div>
        <Field label="Collected in which months?" hint="(monthly = all 12, yearly = one)">
          <div className="flex flex-wrap gap-1.5">{MONTH_NAMES.slice(1).map((n, i) => <button type="button" key={n} onClick={() => toggleM(i + 1)} className={`h-8 px-2.5 rounded-lg text-[12.5px] font-semibold border ${f.months.includes(i + 1) ? 'bg-[#2a2260] text-white border-[#2a2260]' : 'bg-white text-[#4a4a5a] border-[#e2e2ea]'}`}>{n.slice(0, 3)}</button>)}</div>
        </Field>
        <Field label="Note" hint="(optional)"><input value={f.note} onChange={e => setF(s => ({ ...s, note: e.target.value }))} className={inputCls} maxLength={300} /></Field>
      </div>
    </Modal>
  );
}

export function Lwf() {
  const [rules, setRules] = useState(null); const [edit, setEdit] = useState(null); const [my, setMy] = useState({ m: now.getMonth() + 1, y: now.getFullYear() }); const [reg, setReg] = useState(null); const [busy, setBusy] = useState(false);
  const loadRules = useCallback(() => { api.get('/payroll-extras/lwf').then(r => setRules(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setRules([]); }); }, []);
  const loadReg = useCallback(() => { setReg(null); api.get(`/payroll-extras/lwf/register?month=${my.m}&year=${my.y}`).then(r => setReg(r.data.data)).catch(() => setReg({ rows: [], totals: {} })); }, [my]);
  useEffect(loadRules, [loadRules]); useEffect(loadReg, [loadReg]);
  const apply = async () => { setBusy(true); try { const r = await api.post('/payroll-extras/lwf/apply', { month: my.m, year: my.y }); toast.success(r.data.message); loadReg(); } catch (e) { toast.error(errMsg(e, 'Could not apply')); } finally { setBusy(false); } };
  const open = (reg?.rows || []).filter(r => !r.applied && r.employeeAmount > 0);
  return (
    <Page>
      <PageHeader eyebrow="Payroll" title="Labour welfare fund" subtitle="Set the rate per state, then add the month's deductions to payroll in one click." />
      <Panel title="Rates by state" subtitle="Only states where your people are based are listed.">
        {!rules ? <Spin /> : rules.length === 0 ? <Empty icon={Scale} title="No states on employee records" text="Fill the State on employee profiles to set rates here." />
          : <ul className="divide-y divide-[#f0f0f5]">{rules.map(r => (
            <li key={r.state} className="flex items-center gap-3 px-5 py-3.5">
              <div className="mr-auto"><p className="text-[14px] font-semibold text-[#17113d]">{r.state}</p>
                <p className="text-[12.5px] text-[#8a8a98]">{r.people} {r.people === 1 ? 'person' : 'people'} · {r.enabled ? `Employee ${fmtINR(r.employeeAmount)} · Employer ${fmtINR(r.employerAmount)} · ${r.months.map(m => MONTH_NAMES[m].slice(0, 3)).join(', ')}` : 'Not collected'}</p></div>
              <button onClick={() => setEdit(r)} className={`${btnGhost} h-8`}><Pencil size={13} /> {r.enabled ? 'Edit' : 'Set up'}</button>
            </li>))}</ul>}
      </Panel>
      <Panel title="Month register" right={<div className="flex items-center gap-2"><MonthPick m={my.m} y={my.y} onChange={(m, y) => setMy({ m, y })} />
        <button onClick={apply} disabled={busy || !open.length} className={`${btnPrimary} h-9`}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Add deductions</button></div>}
        subtitle={reg ? `Employee ${fmtINR(reg.totals.employee || 0)} · Employer ${fmtINR(reg.totals.employer || 0)}` : ''}>
        {!reg ? <Spin /> : reg.rows.length === 0 ? <Empty icon={Scale} title="Nobody pays LWF this month" text="Either no state is set up, or this month is not one of its collection months." />
          : <table className="w-full text-[13px]"><thead><tr className="text-left"><th className="px-5 py-2">Employee</th><th>State</th><th className="text-right">Employee</th><th className="text-right">Employer</th><th className="pr-5" /></tr></thead>
            <tbody className="divide-y divide-[#f0f0f5]">{reg.rows.map(r => (
              <tr key={r.employeeId}><td className="px-5 py-2.5"><b className="text-[#17113d]">{r.name}</b> <small className="text-[#8a8a98]">{r.code}</small></td><td>{r.state}</td>
                <td className="text-right">{fmtINR(r.employeeAmount)}</td><td className="text-right">{fmtINR(r.employerAmount)}</td>
                <td className="pr-5 text-right">{r.applied && <span className="text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-[#e8f5ec] text-[#1f5a35]">Added</span>}</td></tr>))}</tbody></table>}
      </Panel>
      {edit && <LwfModal rule={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); loadRules(); loadReg(); }} />}
    </Page>
  );
}

/* ── Opening balances ─────────────────────────────────────────────────── */
const currentFy = () => { const y = now.getFullYear(), s = now.getMonth() >= 3 ? y : y - 1; return `${s}-${String(s + 1).slice(2)}`; };
export function OpeningBalances() {
  const [fy, setFy] = useState(currentFy()); const [rows, setRows] = useState(null); const [busy, setBusy] = useState(false); const file = useRef(null);
  const load = useCallback(() => { setRows(null); api.get(`/payroll-extras/opening?fy=${fy}`).then(r => setRows(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setRows([]); }); }, [fy]);
  useEffect(load, [load]);
  const upload = async (e) => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    const parsed = parseCsv(await f.text()).map(r => ({ code: pick(r, 'employeecode', 'code', 'employeeid', 'empid'), gross: num(pick(r, 'gross', 'grosssalary', 'ytdgross')), tds: num(pick(r, 'tds', 'ytdtds')), pf: num(pick(r, 'pf', 'ytdpf')), pt: num(pick(r, 'pt', 'ytdpt')), esi: num(pick(r, 'esi', 'ytdesi')) })).filter(r => r.code);
    if (!parsed.length) return toast.error('No rows found. The file needs a header row with Employee Code, Gross, TDS.');
    setBusy(true);
    try { const r = await api.put('/payroll-extras/opening', { fy, rows: parsed }); toast.success(r.data.message); load(); } catch (er) { toast.error(errMsg(er, 'Could not import')); } finally { setBusy(false); }
  };
  const sample = () => { const b = new Blob(['Employee Code,Gross,TDS,PF,PT,ESI\nANXT0001,240000,3000,14400,1250,0\n'], { type: 'text/csv' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'opening-balances-sample.csv'; a.click(); URL.revokeObjectURL(a.href); };
  const set = (rows || []).filter(r => r.set);
  return (
    <Page>
      <PageHeader eyebrow="Payroll" title="Opening balances" subtitle="Moved from another system mid-year? Enter what each person has already earned and paid tax on, so TDS for the rest of the year is right."
        actions={<><select value={fy} onChange={e => setFy(e.target.value)} className="h-10 rounded-xl border border-[#e6e6ee] bg-white px-3 text-[14px] font-semibold">{[currentFy(), `${Number(currentFy().slice(0, 4)) - 1}-${currentFy().slice(0, 4).slice(2)}`].map(v => <option key={v}>{v}</option>)}</select>
          <button onClick={sample} className={`${btnGhost} h-10`}><FileSpreadsheet size={14} /> Sample file</button>
          <button onClick={() => file.current?.click()} disabled={busy} className={`${btnPrimary} h-10`}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Upload CSV</button>
          <input ref={file} type="file" accept=".csv,text/csv" className="hidden" onChange={upload} /></>} />
      {!rows ? <Spin /> : (
        <Panel title={`${set.length} of ${rows.length} people have an opening balance`} subtitle="Gross and TDS feed the tax calculation. PF, PT and ESI are kept for your records.">
          <table className="w-full text-[13px]"><thead><tr className="text-left"><th className="px-5 py-2">Employee</th><th className="text-right">Gross so far</th><th className="text-right">TDS paid</th><th className="text-right">PF</th><th className="text-right">PT</th><th className="text-right pr-5">ESI</th></tr></thead>
            <tbody className="divide-y divide-[#f0f0f5]">{rows.map(r => (
              <tr key={r.employeeId} className={r.set ? '' : 'opacity-50'}><td className="px-5 py-2.5"><b className="text-[#17113d]">{r.firstName} {r.lastName}</b> <small className="text-[#8a8a98]">{r.code}</small></td>
                {['gross', 'tds', 'pf', 'pt', 'esi'].map((k, i) => <td key={k} className={`text-right ${i === 4 ? 'pr-5' : ''}`}>{r.set ? fmtINR(r[k]) : '—'}</td>)}</tr>))}</tbody></table>
        </Panel>)}
    </Page>
  );
}

/* ── Parallel-run test ────────────────────────────────────────────────── */
export function ParallelTest() {
  const [my, setMy] = useState({ m: now.getMonth() + 1, y: now.getFullYear() }); const [res, setRes] = useState(null); const [busy, setBusy] = useState(false); const file = useRef(null); const [name, setName] = useState('');
  const upload = async (e) => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    const rows = parseCsv(await f.text()).map(r => ({ code: pick(r, 'employeecode', 'code', 'employeeid', 'empid'), net: num(pick(r, 'netpay', 'net', 'netsalary', 'takehome')) })).filter(r => r.code);
    if (!rows.length) return toast.error('No rows found. The file needs a header row with Employee Code and Net Pay.');
    setName(f.name); setBusy(true); setRes(null);
    try { const r = await api.post('/payroll-extras/parallel-test', { month: my.m, year: my.y, rows }); setRes(r.data.data); } catch (er) { toast.error(errMsg(er, 'Could not compare')); } finally { setBusy(false); }
  };
  const bad = useMemo(() => (res?.rows || []).filter(r => r.status !== 'match'), [res]);
  return (
    <Page>
      <PageHeader eyebrow="Payroll" title="Parallel-run test" subtitle="Upload the net pay from your old system or spreadsheet. We calculate the same month here and show every difference. Nothing is saved."
        actions={<><MonthPick m={my.m} y={my.y} onChange={(m, y) => setMy({ m, y })} />
          <button onClick={() => file.current?.click()} disabled={busy} className={`${btnPrimary} h-10`}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Upload CSV</button>
          <input ref={file} type="file" accept=".csv,text/csv" className="hidden" onChange={upload} /></>} />
      {busy && <Spin />}
      {!res && !busy && <Panel><Empty icon={FileSpreadsheet} title="Upload a file to compare" text="Columns needed: Employee Code and Net Pay. Pick the month first." /></Panel>}
      {res && (
        <>
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-2xl bg-[#e8f5ec] p-4"><b className="block text-[26px] text-[#1f5a35]">{res.matched}</b><span className="text-[13px] text-[#1f5a35]">match (within ₹1)</span></div>
            <div className="rounded-2xl bg-[#fdeaea] p-4"><b className="block text-[26px] text-[#a02c2c]">{res.differ}</b><span className="text-[13px] text-[#a02c2c]">differ</span></div>
            <div className="rounded-2xl bg-[#fff3dc] p-4"><b className="block text-[26px] text-[#9a6208]">{res.missing}</b><span className="text-[13px] text-[#9a6208]">not found / no salary set</span></div>
          </div>
          <Panel title={bad.length ? 'Differences' : 'All matched'} subtitle={name}>
            {bad.length === 0 ? <Empty icon={CheckCircle2} tone="green" title="Everything matches" text="Your figures and ours agree for every person in the file." />
              : <table className="w-full text-[13px]"><thead><tr className="text-left"><th className="px-5 py-2">Employee</th><th className="text-right">Ours</th><th className="text-right">Theirs</th><th className="text-right">Difference</th><th className="pr-5">Why it may differ</th></tr></thead>
                <tbody className="divide-y divide-[#f0f0f5]">{bad.map(r => (
                  <tr key={r.code}><td className="px-5 py-2.5"><b className="text-[#17113d]">{r.name || r.code}</b> <small className="text-[#8a8a98]">{r.code}</small></td>
                    {r.status === 'differs' ? <><td className="text-right">{fmtINR(r.ours)}</td><td className="text-right">{fmtINR(r.theirs)}</td><td className="text-right font-semibold text-[#a02c2c]">{r.difference > 0 ? '+' : '−'}{fmtINR(Math.abs(r.difference))}</td>
                      <td className="pr-5 text-[12px] text-[#8a8a98]">PF {fmtINR(r.pf)} · ESI {fmtINR(r.esi)} · PT {fmtINR(r.pt)} · TDS {fmtINR(r.tds)} · LOP {r.lopDays}d</td></>
                      : <td colSpan={4} className="text-[#9a6208] pr-5">{r.status === 'not_found' ? 'No employee with this code' : 'No salary set up'}</td>}
                  </tr>))}</tbody></table>}
          </Panel>
        </>)}
    </Page>
  );
}
