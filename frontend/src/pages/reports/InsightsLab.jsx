import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, Download, BarChart3, AlertTriangle, HeartCrack, HelpCircle, Table2, Plus, X, Send } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, btnGhost, seg, Loading } from '../../components/page/Kit';
import { errMsg } from '../../components/page/Modal';

/* People insights for HR: a dashboard, unusual-activity alerts, who may be worth
 * a conversation, plain-English questions, and a build-your-own report.
 * Rules and counts over existing data — no model guessing. */

const Spin = () => <Loading cards={4} />;
const sel = 'h-10 rounded-xl border border-[#e6e6ee] px-3 text-[13px] bg-white';

function csv(columns, rows, name) {
  const lines = [columns].concat(rows.map(r => columns.map(c => r[c])));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
function DataTable({ columns, rows, name }) {
  if (!rows.length) return <p className="px-5 pb-5 text-[13px] text-[#8a8a98]">Nothing matches.</p>;
  return (
    <div>
      <div className="overflow-x-auto max-h-[460px] overflow-y-auto"><table className="stack-table w-full text-[12.5px]">
        <thead className="sticky top-0 bg-white"><tr className="text-left text-[#8a8a98] border-y border-[#f0f0f5]">{columns.map(c => <th key={c} className="px-4 py-2 font-medium whitespace-nowrap">{c}</th>)}</tr></thead>
        <tbody className="divide-y divide-[#f0f0f5]">{rows.map((r, i) => <tr key={i}>{columns.map(c => <td key={c} className="px-4 py-2 text-[#2d2a45]">{String(r[c] ?? '—')}</td>)}</tr>)}</tbody>
      </table></div>
      <div className="px-5 py-3 flex items-center justify-between border-t border-[#f0f0f5]"><span className="text-[12px] text-[#8a8a98]">{rows.length} row{rows.length === 1 ? '' : 's'}</span>
        <button className={btnGhost} onClick={() => csv(columns, rows, name)}><Download size={14} /> CSV</button></div>
    </div>);
}

/* ── Dashboard ── */
function Bars({ items, color = 'bg-[linear-gradient(90deg,#5b3fd0,#30c0e8)]' }) {
  const max = Math.max(1, ...items.map(i => i.n));
  return <div className="px-5 pb-5 space-y-2">{items.map(i => (
    <div key={i.label} className="flex items-center gap-2.5 text-[12.5px]"><span className="w-28 truncate text-[#4a4a5a]">{i.label}</span>
      <div className="flex-1 h-2 rounded-full bg-[#eeeef4] overflow-hidden"><div className={`h-full rounded-full ${color}`} style={{ width: `${(i.n / max) * 100}%` }} /></div><b className="w-7 text-right text-[#17113d]">{i.n}</b></div>))}</div>;
}
function Dashboard() {
  const [d, setD] = useState(null);
  useEffect(() => { api.get('/insights/people-dashboard').then(r => setD(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setD(false); }); }, []);
  if (d === null) return <Spin />;
  if (!d) return <Empty icon={BarChart3} title="Could not load" text="" />;
  const T = d.totals;
  const maxFlow = Math.max(1, ...d.flow.map(f => Math.max(f.joined, f.left)));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {[['Active', T.active, 'people'], ['In today', T.in, 'checked in'], ['On leave', T.onLeave, 'today'], ['Joined', T.joinedThisMonth, 'this month'], ['Left', T.leftThisMonth, 'this month'], ['Avg tenure', `${T.avgTenure ?? '—'} y`, 'active people']].map(([l, v, s]) => (
          <div key={l} className="rounded-2xl border border-[#ececf3] bg-white p-4"><span className="text-[12px] text-[#8a8a98]">{l}</span><b className="block text-[22px] text-[#17113d]">{v}</b><span className="text-[11.5px] text-[#8a8a98]">{s}</span></div>))}
      </div>
      <div className="grid lg:grid-cols-3 gap-4 items-start">
        <Panel title="By department"><Bars items={d.dept} /></Panel>
        <Panel title="Gender"><Bars items={d.gender} color="bg-[#8b6fe8]" /></Panel>
        <Panel title="Tenure"><Bars items={d.tenure} color="bg-[#30c0e8]" /></Panel>
        <Panel title="Employment type"><Bars items={d.type} color="bg-[#e8a33a]" /></Panel>
        <Panel title="Joined and left" subtitle="Last 12 months" className="lg:col-span-2">
          <div className="px-5 pb-5 flex items-end gap-2 h-[150px]">{d.flow.map(f => (
            <div key={f.month} className="flex-1 flex flex-col items-center justify-end h-full gap-1" title={`${f.month}: +${f.joined} / −${f.left}`}>
              <div className="w-full flex items-end gap-0.5 flex-1"><div className="flex-1 rounded-t bg-[#2f8f4e]" style={{ height: `${(f.joined / maxFlow) * 100}%` }} /><div className="flex-1 rounded-t bg-[#d94a4a]" style={{ height: `${(f.left / maxFlow) * 100}%` }} /></div>
              <span className="text-[10px] text-[#8a8a98]">{f.month.slice(5)}</span></div>))}</div>
          <p className="px-5 pb-4 text-[11.5px] text-[#8a8a98]"><span className="text-[#2f8f4e]">■</span> joined <span className="text-[#d94a4a] ml-2">■</span> left</p>
        </Panel>
        <Panel title="Birthdays · next 14 days"><ul className="px-5 pb-4 space-y-1 text-[13px]">{d.birthdays.length ? d.birthdays.map((b, i) => <li key={i} className="flex justify-between"><span>{b.name}</span><span className="text-[#8a8a98]">{b.on}</span></li>) : <li className="text-[#8a8a98]">None.</li>}</ul></Panel>
        <Panel title="Work anniversaries · next 14 days"><ul className="px-5 pb-4 space-y-1 text-[13px]">{d.anniversaries.length ? d.anniversaries.map((b, i) => <li key={i} className="flex justify-between"><span>{b.name} <span className="text-[#8a8a98]">· {b.years} y</span></span><span className="text-[#8a8a98]">{b.on}</span></li>) : <li className="text-[#8a8a98]">None.</li>}</ul></Panel>
      </div>
    </div>);
}

/* ── Alerts ── */
const SEV = { high: 'bg-[#fdecec] text-[#a02828]', medium: 'bg-[#fff4dc] text-[#8a5a00]', low: 'bg-[#eef1ff] text-[#3a4a9a]' };
function Alerts() {
  const [rows, setRows] = useState(null);
  useEffect(() => { api.get('/insights/alerts').then(r => setRows(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setRows([]); }); }, []);
  if (!rows) return <Spin />;
  return (
    <Panel title="Unusual activity" subtitle="Patterns worth a look. These are prompts to ask, not conclusions about anyone — there is often a good reason." right={<AlertTriangle size={16} className="text-[#9a9aa8]" />}>
      {rows.length === 0 ? <p className="px-5 pb-5 text-[13px] text-[#1f5a35]">Nothing unusual right now.</p> : (
        <ul className="divide-y divide-[#f0f0f5]">{rows.map((a, i) => (
          <li key={i} className="px-5 py-3 flex items-start gap-3 text-[13px]"><span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full capitalize mt-0.5 ${SEV[a.severity]}`}>{a.severity}</span>
            <div className="min-w-0"><b className="text-[#17113d]">{a.name}</b> <span className="text-[#8a8a98]">· {a.department || '—'}</span><span className="block text-[#4a4a5a]">{a.title} — {a.detail}</span></div></li>))}</ul>)}
    </Panel>);
}

/* ── Leaving risk ── */
function Risk() {
  const [rows, setRows] = useState(null);
  useEffect(() => { api.get('/insights/leaving-risk').then(r => setRows(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setRows([]); }); }, []);
  if (!rows) return <Spin />;
  return (
    <Panel title="Worth a conversation" subtitle="People whose recent pattern has shifted. Not a prediction and not a verdict — a reason to check in." right={<HeartCrack size={16} className="text-[#9a9aa8]" />}>
      <div className="mx-5 mb-3 rounded-xl bg-[#f7f7fb] px-4 py-2.5 text-[12px] text-[#6b6b7b]">Built only from lateness, hours, leave, increments and review ratings already in the system. Keep it to HR, and do not act on it without talking to the person. Opening this list is recorded in the audit log.</div>
      {rows.length === 0 ? <p className="px-5 pb-5 text-[13px] text-[#8a8a98]">Nobody stands out right now.</p> : (
        <ul className="divide-y divide-[#f0f0f5]">{rows.map(r => (
          <li key={r.employeeId} className="px-5 py-3 text-[13px]"><div className="flex items-center gap-2"><b className="text-[#17113d]">{r.name}</b><span className="text-[#8a8a98]">{r.department} · {r.designation}</span>
            <span className={`ml-auto text-[11px] font-semibold px-2 py-0.5 rounded-full capitalize ${r.level === 'high' ? SEV.high : r.level === 'medium' ? SEV.medium : SEV.low}`}>{r.level}</span></div>
            <ul className="mt-1 text-[12.5px] text-[#4a4a5a] list-disc pl-5">{r.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul></li>))}</ul>)}
    </Panel>);
}

/* ── Ask ── */
function Ask() {
  const [text, setText] = useState('');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const ask = async (qn) => {
    const question = (qn ?? text).trim(); if (!question) return;
    setText(question); setBusy(true);
    try { const r = await api.post('/insights/ask', { question }); setRes(r.data); } catch (e) { toast.error(errMsg(e, 'Could not answer')); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <Panel title="Ask a question" subtitle="Plain English. It understands a set of common questions about people, joiners, leavers, lateness, leave and birthdays." right={<HelpCircle size={16} className="text-[#9a9aa8]" />}>
        <div className="px-5 pb-5 space-y-3">
          <div className="flex gap-2"><input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && ask()} placeholder="e.g. Who joined this month?" className="flex-1 h-11 px-4 rounded-xl border border-[#e2e2ea] text-[14px] outline-none focus:border-[#5b3fd0]" />
            <button className={btnPrimary} disabled={busy || !text.trim()} onClick={() => ask()}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Ask</button></div>
          <div className="flex flex-wrap gap-2">{['How many employees are there?', 'Headcount by department', 'Who joined this month?', 'Who left this year?', 'Who was late this week?', 'Who is on leave today?', 'Birthdays this month', 'Average tenure'].map(s => (
            <button key={s} onClick={() => ask(s)} className="px-3 h-8 rounded-full bg-[#f4f4f8] hover:bg-[#ebebf5] text-[12.5px] text-[#2a2260]">{s}</button>))}</div>
        </div>
      </Panel>
      {res && (res.understood
        ? <Panel title={res.data.title}><DataTable columns={res.data.columns} rows={res.data.rows} name="answer.csv" /></Panel>
        : <Panel title="I did not understand that"><p className="px-5 pb-3 text-[13px] text-[#4a4a5a]">{res.message}</p><div className="px-5 pb-5 flex flex-wrap gap-2">{res.suggestions.map(s => <button key={s} onClick={() => ask(s)} className="px-3 h-8 rounded-full bg-[#f4f4f8] text-[12.5px] text-[#2a2260]">{s}</button>)}</div></Panel>)}
    </div>);
}

/* ── Builder ── */
function Builder() {
  const [meta, setMeta] = useState(null);
  const [cols, setCols] = useState(['code', 'name', 'department', 'designation']);
  const [filters, setFilters] = useState([]);
  const [groupBy, setGroupBy] = useState('');
  const [activeOnly, setActiveOnly] = useState(true);
  const [sortBy, setSortBy] = useState('');
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/insights/builder/meta').then(r => setMeta(r.data.data)).catch(() => setMeta(false)); }, []);
  const byKey = useMemo(() => Object.fromEntries((meta?.fields || []).map(f => [f.key, f])), [meta]);
  const run = async () => {
    setBusy(true);
    try { const r = await api.post('/insights/builder/run', { columns: cols, filters, groupBy: groupBy || undefined, activeOnly, sortBy: sortBy || undefined }); setOut(r.data.data); }
    catch (e) { toast.error(errMsg(e, 'Could not run')); } finally { setBusy(false); }
  };
  if (meta === null) return <Spin />;
  if (!meta) return <Empty icon={Table2} title="Could not load" text="" />;
  const toggle = (k) => setCols(c => (c.includes(k) ? c.filter(x => x !== k) : [...c, k]));
  return (
    <div className="space-y-4">
      <Panel title="Build a report" subtitle="Pick the columns, narrow it down, and run it" right={<Table2 size={16} className="text-[#9a9aa8]" />}>
        <div className="px-5 pb-5 space-y-4">
          <div><p className="text-[12.5px] font-semibold text-[#2d2a45] mb-2">Columns</p>
            <div className="flex flex-wrap gap-2">{meta.fields.map(f => <button key={f.key} disabled={!!groupBy} onClick={() => toggle(f.key)} className={`px-3 h-8 rounded-full text-[12.5px] border ${cols.includes(f.key) && !groupBy ? 'bg-[#2a2260] text-white border-[#2a2260]' : 'bg-white text-[#4a4a5a] border-[#e2e2ea]'} disabled:opacity-40`}>{f.label}</button>)}</div></div>
          <div><p className="text-[12.5px] font-semibold text-[#2d2a45] mb-2">Filters</p>
            {filters.map((f, i) => (
              <div key={i} className="flex gap-2 mb-2 items-center">
                <select className={sel} value={f.field} onChange={e => setFilters(fs => fs.map((x, j) => (j === i ? { ...x, field: e.target.value } : x)))}>{meta.fields.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}</select>
                <select className={sel} value={f.op} onChange={e => setFilters(fs => fs.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)))}>{[['eq', 'is'], ['neq', 'is not'], ['contains', 'contains'], ['gt', 'more than'], ['lt', 'less than'], ['gte', 'at least'], ['lte', 'at most']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                <input className={`${sel} w-44`} type={byKey[f.field]?.type === 'date' ? 'date' : 'text'} value={f.value} onChange={e => setFilters(fs => fs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                <button onClick={() => setFilters(fs => fs.filter((_, j) => j !== i))} aria-label="Remove" className="text-[#a02828]"><X size={16} /></button></div>))}
            {filters.length < 8 && <button className={btnGhost} onClick={() => setFilters(fs => [...fs, { field: 'department', op: 'eq', value: '' }])}><Plus size={14} /> Add a filter</button>}</div>
          <div className="flex flex-wrap gap-4 items-center">
            <label className="text-[12.5px] text-[#4a4a5a] flex items-center gap-2">Or count people by <select className={sel} value={groupBy} onChange={e => setGroupBy(e.target.value)}><option value="">— list people —</option>{meta.fields.filter(f => f.groupable).map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
            {!groupBy && <label className="text-[12.5px] text-[#4a4a5a] flex items-center gap-2">Sort by <select className={sel} value={sortBy} onChange={e => setSortBy(e.target.value)}><option value="">Name</option>{meta.fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>}
            <label className="text-[12.5px] text-[#4a4a5a] flex items-center gap-2"><input type="checkbox" checked={activeOnly} onChange={e => setActiveOnly(e.target.checked)} /> Active people only</label>
            <button className={`${btnPrimary} ml-auto`} disabled={busy || (!groupBy && !cols.length)} onClick={run}>{busy ? <Loader2 size={14} className="animate-spin" /> : null} Run report</button></div>
          <p className="text-[11.5px] text-[#8a8a98]">Contact, ID-number, bank and medical details are not available here. Each run is recorded in the audit log.</p>
        </div>
      </Panel>
      {out && <Panel title="Result" subtitle={out.truncated ? 'Showing the first 2,000 rows' : undefined}><DataTable columns={out.columns} rows={out.rows} name="custom-report.csv" /></Panel>}
    </div>);
}

const TABS = [['dashboard', 'People dashboard', BarChart3], ['alerts', 'Alerts', AlertTriangle], ['risk', 'Worth a conversation', HeartCrack], ['ask', 'Ask', HelpCircle], ['build', 'Build a report', Table2]];
export default function InsightsLab() {
  const [sp, setSp] = useSearchParams();
  const tab = TABS.some(t => t[0] === sp.get('tab')) ? sp.get('tab') : 'dashboard';
  const set = useCallback((k) => setSp({ tab: k }, { replace: true }), [setSp]);
  return (
    <Page>
      <PageHeader eyebrow="Reports" title="People insights" subtitle="Dashboard, alerts, questions in plain English, and your own reports." />
      <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1 flex-wrap">{TABS.map(([k, l, I]) => <button key={k} onClick={() => set(k)} className={seg(tab === k)}><I size={14} />{l}</button>)}</div>
      {tab === 'dashboard' && <Dashboard />}{tab === 'alerts' && <Alerts />}{tab === 'risk' && <Risk />}{tab === 'ask' && <Ask />}{tab === 'build' && <Builder />}
    </Page>
  );
}
