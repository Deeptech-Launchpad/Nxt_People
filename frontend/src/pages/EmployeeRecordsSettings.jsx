import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BellRing, CalendarClock, ListPlus, Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../utils/api';
import Modal, { Field, inputCls, errMsg, fmtDate } from '../components/page/Modal';
import { askConfirm } from '../utils/confirm';

/* HR setup for employee records (/employee-records):
 *   documents expiring soon, the reminder schedule for them, and the
 *   company's own extra fields on every employee record. */

const BASE = '/employee-lifecycle';
const card = 'bg-white border border-[#ececf2] rounded-2xl';
const btnPrimary = 'inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#2a2260] text-white text-[13px] font-semibold hover:bg-[#1f1949] disabled:opacity-50';
const btnGhost = 'inline-flex items-center gap-1.5 h-9 px-4 rounded-xl border border-[#e2e2ea] text-[13px] font-semibold text-[#2d2a45] hover:bg-slate-50 disabled:opacity-50';
const iconBtn = 'w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100';

function Head({ icon: Icon, title, hint, children }) {
  return (
    <div className="px-5 py-4 border-b border-[#f1f1f5] flex flex-wrap items-center gap-3">
      <span className="w-9 h-9 rounded-xl bg-[#f4eefb] text-[#6b4ba8] flex items-center justify-center"><Icon size={17} /></span>
      <div className="mr-auto">
        <h2 className="text-[15px] font-semibold text-[#17113d]">{title}</h2>
        {hint && <p className="text-[12px] text-[#8a8a98]">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

/* ── Expiring documents ──────────────────────────────────────────────── */

function ExpiringDocs() {
  const [days, setDays] = useState(60);
  const [rows, setRows] = useState(null);
  useEffect(() => {
    setRows(null);
    api.get(`${BASE}/documents/expiring?days=${days}`).then(r => setRows(r.data.data)).catch(e => { setRows([]); toast.error(errMsg(e, 'Could not load')); });
  }, [days]);
  return (
    <section className={card}>
      <Head icon={CalendarClock} title="Documents expiring" hint="Passports, visas, permits and licences of current employees">
        <select className={`${inputCls} !w-auto`} value={days} onChange={e => setDays(Number(e.target.value))}>
          {[30, 60, 90, 180].map(d => <option key={d} value={d}>Next {d} days</option>)}
        </select>
      </Head>
      {rows === null ? <p className="px-5 py-4 text-[13px] text-slate-500">Loading…</p> : !rows.length ? (
        <p className="px-5 py-4 text-[13px] text-slate-500">Nothing expires in the next {days} days.</p>
      ) : (
        <table className="w-full text-[13px]">
          <thead><tr className="text-left text-[12px] text-slate-500 border-b border-[#f1f1f5]">
            <th className="px-5 py-2 font-semibold">Employee</th><th className="px-3 py-2 font-semibold">Document</th>
            <th className="px-3 py-2 font-semibold">Expires</th><th className="px-5 py-2 font-semibold text-right">Status</th>
          </tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} className="border-b border-[#f6f6f9] last:border-0">
                <td className="px-5 py-2.5"><Link to={`/employees/${r.employeeId}?tab=files`} className="font-semibold text-[#2a2260] hover:underline">{r.employeeCode} - {r.employeeName}</Link></td>
                <td className="px-3 py-2.5 text-slate-700">{r.name}</td>
                <td className="px-3 py-2.5 text-slate-700">{fmtDate(r.expiresOn)}</td>
                <td className="px-5 py-2.5 text-right">
                  <span className={`px-2 py-0.5 rounded text-[11.5px] font-semibold ${r.daysLeft < 0 ? 'bg-rose-100 text-rose-700' : r.daysLeft <= 30 ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>
                    {r.daysLeft < 0 ? `Expired ${-r.daysLeft}d ago` : r.daysLeft === 0 ? 'Today' : `${r.daysLeft} days left`}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function ReminderRules() {
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get(`${BASE}/documents/expiry-rules`).then(r => setF({ alertDays: r.data.data.alertDays.join(', '), notifyHr: r.data.data.notifyHr })).catch(() => {});
  }, []);
  if (!f) return null;
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.put(`${BASE}/documents/expiry-rules`, f);
      setF({ alertDays: r.data.data.alertDays.join(', '), notifyHr: r.data.data.notifyHr });
      toast.success(r.data.message);
    } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <section className={card}>
      <Head icon={BellRing} title="Expiry reminders" hint="Sent each morning; one reminder per step for each document" />
      <div className="px-5 py-4 grid sm:grid-cols-[1fr_auto_auto] gap-4 items-end">
        <Field label="Remind this many days before expiry" hint="(comma separated)">
          <input className={inputCls} value={f.alertDays} onChange={e => setF({ ...f, alertDays: e.target.value })} placeholder="60, 30, 7" />
        </Field>
        <label className="h-10 flex items-center gap-2 text-[13px] text-slate-700">
          <input type="checkbox" checked={f.notifyHr} onChange={e => setF({ ...f, notifyHr: e.target.checked })} /> Also notify HR
        </label>
        <button className={btnPrimary} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </section>
  );
}

/* ── Custom fields ───────────────────────────────────────────────────── */

const TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'select', label: 'List of options' },
  { value: 'checkbox', label: 'Yes / No' },
];
const typeLabel = (t) => TYPES.find(x => x.value === t)?.label || t;
const BLANK = { label: '', fieldType: 'text', options: '', required: false, visibleToEmployee: true, employeeCanEdit: false, sortOrder: 0, isActive: true };

function FieldModal({ initial, onClose, onDone }) {
  const [f, setF] = useState(() => ({ ...BLANK, ...initial, options: (initial.options || []).join(', ') }));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      if (f.id) await api.put(`${BASE}/custom-fields/${f.id}`, f);
      else await api.post(`${BASE}/custom-fields`, f);
      toast.success('Field saved');
      onDone();
    } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  const check = (k, label, disabled) => (
    <label className={`flex items-center gap-2 text-[13px] ${disabled ? 'text-slate-400' : 'text-slate-700'}`}>
      <input type="checkbox" disabled={disabled} checked={!!f[k]} onChange={e => setF({ ...f, [k]: e.target.checked })} /> {label}
    </label>
  );
  return (
    <Modal title={f.id ? 'Edit field' : 'New field'} sub="Shown on every employee's Records tab." onClose={onClose}
      footer={<><button className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <Field label="Label"><input className={inputCls} value={f.label} onChange={e => setF({ ...f, label: e.target.value })} placeholder="e.g. T-shirt size" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type">
          <select className={inputCls} value={f.fieldType} onChange={e => setF({ ...f, fieldType: e.target.value })}>{TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
        </Field>
        <Field label="Order"><input type="number" className={inputCls} value={f.sortOrder} onChange={e => setF({ ...f, sortOrder: e.target.value })} /></Field>
      </div>
      {f.fieldType === 'select' && (
        <Field label="Options" hint="(comma separated)"><input className={inputCls} value={f.options} onChange={e => setF({ ...f, options: e.target.value })} placeholder="S, M, L, XL" /></Field>
      )}
      <div className="space-y-2 pt-1">
        {check('required', 'Required')}
        {check('visibleToEmployee', 'Employee can see it')}
        {check('employeeCanEdit', 'Employee can fill it in', !f.visibleToEmployee)}
        {check('isActive', 'In use')}
      </div>
    </Modal>
  );
}

function CustomFields() {
  const [rows, setRows] = useState(null);
  const [edit, setEdit] = useState(null);
  const load = () => api.get(`${BASE}/custom-fields?all=true`).then(r => setRows(r.data.data)).catch(() => setRows([]));
  useEffect(() => { load(); }, []);
  const remove = async (f) => {
    if (!await askConfirm(`Remove the field "${f.label}"? If employees already have values, it is switched off instead and the values are kept.`)) return;
    try { const r = await api.delete(`${BASE}/custom-fields/${f.id}`); toast.success(r.data.message); load(); } catch (e) { toast.error(errMsg(e, 'Could not remove')); }
  };
  return (
    <section className={card}>
      <Head icon={ListPlus} title="Custom fields" hint="Extra details your company keeps on each employee">
        <button className={btnPrimary} onClick={() => setEdit({})}><Plus size={15} /> Add field</button>
      </Head>
      {rows === null ? <p className="px-5 py-4 text-[13px] text-slate-500">Loading…</p> : !rows.length ? (
        <p className="px-5 py-4 text-[13px] text-slate-500">No custom fields yet.</p>
      ) : (
        <ul className="divide-y divide-[#f6f6f9]">
          {rows.map(f => (
            <li key={f.id} className={`px-5 py-3 flex flex-wrap items-center gap-3 text-[13px] ${f.isActive ? '' : 'opacity-60'}`}>
              <span className="flex-1 min-w-[180px]">
                <span className="font-semibold text-[#17113d]">{f.label}</span>{f.required && <span className="text-rose-500"> *</span>}
                <span className="block text-[12px] text-slate-500">
                  {typeLabel(f.fieldType)}{f.fieldType === 'select' ? `: ${f.options.join(', ')}` : ''}
                  {' · '}{!f.visibleToEmployee ? 'HR only' : f.employeeCanEdit ? 'Employee fills in' : 'Employee can see'}
                  {!f.isActive && ' · switched off'}
                </span>
              </span>
              <button className={iconBtn} title="Edit" onClick={() => setEdit(f)}><Pencil size={14} /></button>
              <button className={iconBtn} title="Remove" onClick={() => remove(f)}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      {edit && <FieldModal initial={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} />}
    </section>
  );
}

export default function EmployeeRecordsSettings() {
  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold text-[#17113d]">Employee records setup</h1>
        <p className="text-[12.5px] text-[#6b6b7b] mt-1">Document expiry tracking and the extra fields kept on every employee. Nominees, transfers and rehires are on each employee's profile, under the Career and Records tabs.</p>
      </div>
      <div className="grid xl:grid-cols-2 gap-5 items-start">
        <div className="space-y-5">
          <ExpiringDocs />
          <ReminderRules />
        </div>
        <CustomFields />
      </div>
    </div>
  );
}
