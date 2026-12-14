import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, History, Pencil, Plus, Trash2, UserCheck, X } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import Modal, { Field, inputCls, areaCls, errMsg, fmtDate } from '../page/Modal';
import CareerTimeline from './CareerTimeline';
import { askConfirm } from '../../utils/confirm';

/* Employee record extras on the profile screen, backed by
 * /api/employee-lifecycle:
 *   CareerTab  — career timeline, transfer history, earlier stints, and for HR
 *                the Transfer and Rehire actions.
 *   RecordsTab — nominees and the company's custom fields. */

const BASE = '/employee-lifecycle';
const EXITED = ['resigned', 'terminated', 'relieved', 'inactive'];
const todayIso = () => new Date().toLocaleDateString('en-CA');

const card = 'bg-white border border-slate-200 rounded-md';
const btnPrimary = 'inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#2a2260] text-white text-[13px] font-semibold hover:bg-[#1f1949] disabled:opacity-50';
const btnGhost = 'inline-flex items-center gap-1.5 h-9 px-4 rounded-xl border border-[#e2e2ea] text-[13px] font-semibold text-[#2d2a45] hover:bg-slate-50 disabled:opacity-50';
const iconBtn = 'w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100';

function CardHead({ icon: Icon, title, hint, children }) {
  return (
    <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
      {Icon && <span className="w-8 h-8 rounded-lg bg-[#f4eefb] text-[#6b4ba8] flex items-center justify-center"><Icon size={16} /></span>}
      <div className="mr-auto">
        <h3 className="text-[15px] font-semibold text-slate-800">{title}</h3>
        {hint && <p className="text-[12px] text-slate-500">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

/* ── Org pickers shared by Transfer and Rehire ───────────────────────── */

const ORG_FIELDS = [
  { key: 'companyId', list: 'companies', label: 'Company' },
  { key: 'businessUnitId', list: 'businessUnits', label: 'Business unit', parent: ['companyId', 'companyId'] },
  { key: 'divisionId', list: 'divisions', label: 'Division', parent: ['businessUnitId', 'businessUnitId'] },
  { key: 'departmentId', list: 'departments', label: 'Department', parent: ['divisionId', 'divisionId'] },
  { key: 'workLocationId', list: 'workLocations', label: 'Work location (branch)' },
  { key: 'designationId', list: 'designations', label: 'Designation' },
  { key: 'reportingManagerId', list: 'managers', label: 'Reporting manager' },
];

function useTransferOptions() {
  const [opts, setOpts] = useState(null);
  useEffect(() => {
    api.get(`${BASE}/transfer-options`).then(r => setOpts(r.data.data)).catch(e => toast.error(errMsg(e, 'Could not load the lists')));
  }, []);
  return opts;
}

function OrgPickers({ opts, value, onChange, employeeId }) {
  if (!opts) return <p className="text-[13px] text-slate-500">Loading lists…</p>;
  const set = (k, v) => onChange({ ...value, [k]: v });
  return (
    <div className="grid sm:grid-cols-2 gap-3">
      {ORG_FIELDS.map(f => {
        let items = opts[f.list] || [];
        if (f.key === 'reportingManagerId') items = items.filter(m => String(m.id) !== String(employeeId));
        // Narrow a child list to the chosen parent; rows with no parent stay.
        if (f.parent && value[f.parent[0]]) items = items.filter(i => !i[f.parent[1]] || String(i[f.parent[1]]) === String(value[f.parent[0]]));
        if (!items.length) return null;
        return (
          <Field key={f.key} label={f.label}>
            <select className={inputCls} value={value[f.key] || ''} onChange={e => set(f.key, e.target.value)}>
              <option value="">No change</option>
              {items.map(i => <option key={i.id} value={i.id}>{i.code ? `${i.code} - ${i.name}` : i.name}</option>)}
            </select>
          </Field>
        );
      })}
    </div>
  );
}

const picked = (v) => Object.fromEntries(Object.entries(v).filter(([, x]) => x));

function TransferModal({ employeeId, onClose, onDone }) {
  const opts = useTransferOptions();
  const [org, setOrg] = useState({});
  const [effectiveDate, setDate] = useState(todayIso());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!Object.keys(picked(org)).length) return toast.error('Pick at least one new value');
    setBusy(true);
    try {
      const r = await api.post(`${BASE}/${employeeId}/transfers`, { ...picked(org), effectiveDate, reason });
      toast.success(r.data.message);
      onDone();
    } catch (e) { toast.error(errMsg(e, 'Could not save the transfer')); } finally { setBusy(false); }
  };
  return (
    <Modal wide title="Transfer employee" sub="Move to another branch, company, team, role or manager. A future date is applied automatically on that day." onClose={onClose}
      footer={<><button className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save transfer'}</button></>}>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Takes effect on"><input type="date" className={inputCls} value={effectiveDate} onChange={e => setDate(e.target.value)} /></Field>
      </div>
      <OrgPickers opts={opts} value={org} onChange={setOrg} employeeId={employeeId} />
      <Field label="Reason"><textarea rows={2} className={areaCls} value={reason} onChange={e => setReason(e.target.value)} placeholder="Why is this person moving?" /></Field>
    </Modal>
  );
}

function RehireModal({ employeeId, onClose, onDone }) {
  const opts = useTransferOptions();
  const [org, setOrg] = useState({});
  const [f, setF] = useState({ joiningDate: todayIso(), newEmployeeCode: false, overrideReason: '', note: '' });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.post(`${BASE}/${employeeId}/rehire`, { ...f, ...picked(org) });
      toast.success(r.data.message);
      onDone();
    } catch (e) { toast.error(errMsg(e, 'Could not rehire')); } finally { setBusy(false); }
  };
  return (
    <Modal wide title="Rehire" sub="Brings this person back on the same record. Their earlier service stays in the history." onClose={onClose}
      footer={<><button className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Rehire'}</button></>}>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="New joining date"><input type="date" className={inputCls} value={f.joiningDate} onChange={e => setF({ ...f, joiningDate: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-[13px] text-slate-700 sm:mt-6">
          <input type="checkbox" checked={f.newEmployeeCode} onChange={e => setF({ ...f, newEmployeeCode: e.target.checked })} />
          Give a new employee ID
        </label>
      </div>
      <p className="text-[12.5px] font-semibold text-slate-700 pt-1">Role on return <span className="font-normal text-slate-500">(leave as “No change” to keep the old one)</span></p>
      <OrgPickers opts={opts} value={org} onChange={setOrg} employeeId={employeeId} />
      <Field label="Override reason" hint="(only if they were marked not eligible for rehire)"><input className={inputCls} value={f.overrideReason} onChange={e => setF({ ...f, overrideReason: e.target.value })} /></Field>
      <Field label="Note"><textarea rows={2} className={areaCls} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
    </Modal>
  );
}

/* ── Career tab ──────────────────────────────────────────────────────── */

const T_STATUS = {
  applied: 'bg-emerald-100 text-emerald-700',
  scheduled: 'bg-amber-100 text-amber-700',
  cancelled: 'bg-slate-100 text-slate-500',
};

export function CareerTab({ employeeId, status, canManage, onChanged }) {
  const [transfers, setTransfers] = useState(null);
  const [labels, setLabels] = useState({});
  const [tenures, setTenures] = useState([]);
  const [modal, setModal] = useState(null);
  const [rev, setRev] = useState(0);

  useEffect(() => {
    api.get(`${BASE}/${employeeId}/transfers`).then(r => { setTransfers(r.data.data); setLabels(r.data.labels || {}); }).catch(() => setTransfers([]));
    api.get(`${BASE}/${employeeId}/tenures`).then(r => setTenures(r.data.data)).catch(() => setTenures([]));
  }, [employeeId, rev]);

  const done = () => { setModal(null); setRev(n => n + 1); onChanged?.(); };
  const cancel = async (t) => {
    if (!await askConfirm(`Cancel the transfer due on ${fmtDate(t.effectiveDate)}?`)) return;
    try { await api.post(`${BASE}/transfers/${t.id}/cancel`); toast.success('Transfer cancelled'); setRev(n => n + 1); } catch (e) { toast.error(errMsg(e, 'Could not cancel')); }
  };
  const exited = EXITED.includes(status);

  return (
    <div className="space-y-4">
      {canManage && (
        <div className={`${card} px-5 py-3 flex flex-wrap items-center gap-2`}>
          <span className="text-[13px] text-slate-600 mr-auto">{exited ? 'This person has left. You can bring them back on the same record.' : 'Move this person to another branch, company, team, role or manager.'}</span>
          {exited
            ? <button className={btnPrimary} onClick={() => setModal('rehire')}><UserCheck size={15} /> Rehire</button>
            : <button className={btnPrimary} onClick={() => setModal('transfer')}><ArrowRightLeft size={15} /> Transfer</button>}
        </div>
      )}

      <CareerTimeline key={rev} employeeId={employeeId} />

      <div className={card}>
        <CardHead icon={ArrowRightLeft} title="Transfers" hint="Branch, company, team, role and manager changes" />
        {transfers === null ? <p className="px-5 py-4 text-[13px] text-slate-500">Loading…</p> : !transfers.length ? (
          <p className="px-5 py-4 text-[13px] text-slate-500">No transfers recorded.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {transfers.map(t => (
              <li key={t.id} className="px-5 py-3 flex flex-wrap gap-3 items-start">
                <div className="w-28 shrink-0">
                  <div className="text-[13px] font-semibold text-slate-800">{fmtDate(t.effectiveDate)}</div>
                  <span className={`inline-block mt-1 px-2 py-0.5 rounded text-[11.5px] font-semibold capitalize ${T_STATUS[t.status] || ''}`}>{t.status}</span>
                </div>
                <div className="flex-1 min-w-[200px] text-[13px] text-slate-700 space-y-0.5">
                  {Object.entries(t.to || {}).map(([k, v]) => (
                    <div key={k}><span className="text-slate-500">{labels[k] || k}:</span> {t.from?.[k]?.name || '—'} <span className="text-slate-400">→</span> <span className="font-semibold">{v?.name || '—'}</span></div>
                  ))}
                  {t.reason && <div className="text-[12.5px] text-slate-500">Reason: {t.reason}{t.createdBy ? ` · by ${t.createdBy}` : ''}</div>}
                </div>
                {canManage && t.status === 'scheduled' && (
                  <button className={btnGhost} onClick={() => cancel(t)}><X size={14} /> Cancel</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {!!tenures.length && (
        <div className={card}>
          <CardHead icon={History} title="Earlier service" hint="Previous stints before a rehire" />
          <ul className="divide-y divide-slate-100">
            {tenures.map(s => (
              <li key={s.id} className="px-5 py-3 text-[13px] text-slate-700">
                <div className="font-semibold text-slate-800">{fmtDate(s.joinedOn)} – {fmtDate(s.exitedOn)} <span className="font-normal text-slate-500">· {s.employeeCode}</span></div>
                <div>{[s.designation, s.department].filter(Boolean).join(', ')}{s.exitStatus ? ` · left as ${s.exitStatus}` : ''}{s.exitReason ? ` (${s.exitReason})` : ''}</div>
                <div className="text-[12.5px] text-slate-500">Rehired on {fmtDate(s.rehiredOn)}{s.note ? ` · ${s.note}` : ''}</div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {modal === 'transfer' && <TransferModal employeeId={employeeId} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'rehire' && <RehireModal employeeId={employeeId} onClose={() => setModal(null)} onDone={done} />}
    </div>
  );
}

/* ── Nominees ────────────────────────────────────────────────────────── */

const PURPOSES = [
  { value: 'pf', label: 'Provident Fund (PF)' },
  { value: 'gratuity', label: 'Gratuity' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'general', label: 'General' },
];
const purposeLabel = (p) => PURPOSES.find(x => x.value === p)?.label || p;
const BLANK_NOM = { purpose: 'pf', name: '', relationship: '', dateOfBirth: '', sharePct: 100, address: '', guardianName: '' };

const isMinor = (dob) => dob && (Date.now() - new Date(dob).getTime()) / 31557600000 < 18;

function NomineeModal({ employeeId, initial, onClose, onDone }) {
  const [f, setF] = useState(() => ({ ...BLANK_NOM, ...initial }));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try {
      if (f.id) await api.put(`${BASE}/${employeeId}/nominees/${f.id}`, f);
      else await api.post(`${BASE}/${employeeId}/nominees`, f);
      toast.success('Nominee saved');
      onDone();
    } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Modal title={f.id ? 'Edit nominee' : 'Add nominee'} sub="Shares for one nomination must add up to 100%." onClose={onClose}
      footer={<><button className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Nomination for">
          <select className={inputCls} value={f.purpose} onChange={set('purpose')}>{PURPOSES.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}</select>
        </Field>
        <Field label="Share %"><input type="number" min="1" max="100" step="0.01" className={inputCls} value={f.sharePct} onChange={set('sharePct')} /></Field>
        <Field label="Name"><input className={inputCls} value={f.name} onChange={set('name')} /></Field>
        <Field label="Relationship"><input className={inputCls} value={f.relationship || ''} onChange={set('relationship')} placeholder="e.g. Spouse" /></Field>
        <Field label="Date of birth"><input type="date" className={inputCls} value={f.dateOfBirth || ''} onChange={set('dateOfBirth')} /></Field>
        {isMinor(f.dateOfBirth) && <Field label="Guardian" hint="(nominee is under 18)"><input className={inputCls} value={f.guardianName || ''} onChange={set('guardianName')} /></Field>}
      </div>
      <Field label="Address"><textarea rows={2} className={areaCls} value={f.address || ''} onChange={set('address')} /></Field>
    </Modal>
  );
}

function Nominees({ employeeId }) {
  const [rows, setRows] = useState(null);
  const [totals, setTotals] = useState({});
  const [edit, setEdit] = useState(null);
  const load = () => api.get(`${BASE}/${employeeId}/nominees`).then(r => { setRows(r.data.data); setTotals(r.data.totals || {}); }).catch(() => setRows([]));
  useEffect(() => { load(); }, [employeeId]);
  const remove = async (n) => {
    if (!await askConfirm(`Remove ${n.name} as a nominee?`)) return;
    try { await api.delete(`${BASE}/${employeeId}/nominees/${n.id}`); toast.success('Removed'); load(); } catch (e) { toast.error(errMsg(e, 'Could not remove')); }
  };
  const groups = useMemo(() => PURPOSES.map(p => ({ ...p, items: (rows || []).filter(r => r.purpose === p.value) })).filter(g => g.items.length), [rows]);

  return (
    <div className={card}>
      <CardHead icon={UserCheck} title="Nominees" hint="Who receives PF, gratuity or insurance money">
        <button className={btnPrimary} onClick={() => setEdit({})}><Plus size={15} /> Add nominee</button>
      </CardHead>
      {rows === null ? <p className="px-5 py-4 text-[13px] text-slate-500">Loading…</p> : !groups.length ? (
        <p className="px-5 py-4 text-[13px] text-slate-500">No nominees yet.</p>
      ) : groups.map(g => (
        <div key={g.value} className="px-5 py-3 border-b border-slate-100 last:border-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[13px] font-semibold text-slate-800">{g.label}</span>
            <span className={`px-2 py-0.5 rounded text-[11.5px] font-semibold ${totals[g.value] === 100 ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
              {totals[g.value]}%{totals[g.value] !== 100 ? ' — should total 100%' : ''}
            </span>
          </div>
          {g.items.map(n => (
            <div key={n.id} className="flex items-center gap-3 py-1.5 text-[13px] text-slate-700">
              <span className="flex-1 min-w-0">
                <span className="font-semibold">{n.name}</span>
                {n.relationship && <span className="text-slate-500"> · {n.relationship}</span>}
                {n.dateOfBirth && <span className="text-slate-500"> · born {fmtDate(n.dateOfBirth)}</span>}
                {n.guardianName && <span className="text-slate-500"> · guardian {n.guardianName}</span>}
              </span>
              <span className="font-semibold w-16 text-right">{Number(n.sharePct)}%</span>
              <button className={iconBtn} title="Edit" onClick={() => setEdit(n)}><Pencil size={14} /></button>
              <button className={iconBtn} title="Remove" onClick={() => remove(n)}><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
      ))}
      {edit && <NomineeModal employeeId={employeeId} initial={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} />}
    </div>
  );
}

/* ── Custom fields ───────────────────────────────────────────────────── */

function CustomValues({ employeeId, isHr }) {
  const [fields, setFields] = useState(null);
  const [vals, setVals] = useState({});
  const [busy, setBusy] = useState(false);
  const load = () => api.get(`${BASE}/${employeeId}/custom-values`).then(r => {
    setFields(r.data.data);
    setVals(Object.fromEntries(r.data.data.map(f => [f.id, f.value ?? ''])));
  }).catch(() => setFields([]));
  useEffect(() => { load(); }, [employeeId]);

  if (fields === null) return null;
  if (!fields.length) {
    return isHr ? (
      <div className={`${card} px-5 py-4 text-[13px] text-slate-500`}>No additional fields set up. HR can add them under Employees → Records Setup.</div>
    ) : null;
  }
  const editable = fields.filter(f => f.canEdit);
  const dirty = editable.some(f => String(vals[f.id] ?? '') !== String(f.value ?? ''));
  const save = async () => {
    setBusy(true);
    try {
      const values = Object.fromEntries(editable.map(f => [f.id, vals[f.id]]));
      await api.put(`${BASE}/${employeeId}/custom-values`, { values });
      toast.success('Saved');
      load();
    } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  const input = (f) => {
    const v = vals[f.id] ?? '';
    const set = (x) => setVals({ ...vals, [f.id]: x });
    if (!f.canEdit) {
      const shown = f.fieldType === 'checkbox' ? (v === 'true' ? 'Yes' : v === 'false' ? 'No' : '') : f.fieldType === 'date' && v ? fmtDate(v) : v;
      return <div className="h-10 flex items-center text-[13.5px] text-slate-800">{shown || '—'}</div>;
    }
    switch (f.fieldType) {
      case 'select': return <select className={inputCls} value={v} onChange={e => set(e.target.value)}><option value="">—</option>{f.options.map(o => <option key={o}>{o}</option>)}</select>;
      case 'checkbox': return <label className="h-10 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={v === 'true'} onChange={e => set(e.target.checked ? 'true' : 'false')} /> Yes</label>;
      case 'date': return <input type="date" className={inputCls} value={v} onChange={e => set(e.target.value)} />;
      case 'number': return <input type="number" className={inputCls} value={v} onChange={e => set(e.target.value)} />;
      default: return <input className={inputCls} value={v} onChange={e => set(e.target.value)} />;
    }
  };
  return (
    <div className={card}>
      <CardHead icon={Pencil} title="Additional details" hint="Fields your company keeps for each employee">
        {!!editable.length && <button className={btnPrimary} disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>}
      </CardHead>
      <div className="px-5 py-4 grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {fields.map(f => (
          <Field key={f.id} label={`${f.label}${f.required ? ' *' : ''}`} hint={isHr && !f.visibleToEmployee ? '(HR only)' : undefined}>{input(f)}</Field>
        ))}
      </div>
    </div>
  );
}

export function RecordsTab({ employeeId, isHr }) {
  return (
    <div className="space-y-4">
      <Nominees employeeId={employeeId} />
      <CustomValues employeeId={employeeId} isHr={isHr} />
    </div>
  );
}
