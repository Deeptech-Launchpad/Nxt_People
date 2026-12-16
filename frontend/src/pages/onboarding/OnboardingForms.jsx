import React, { useState } from 'react';
import EmployeePicker from '../moreservices/leavetracker/EmployeePicker';
import { btnPrimary, btnGhost } from '../../components/page/Kit';

export const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-brand-500';
export const human = value => String(value || '').replace(/_/g, ' ').replace(/^./, letter => letter.toUpperCase());
export const employeeName = employee => [employee?.firstName, employee?.lastName].filter(Boolean).join(' ');
export const formatDay = value => {
  if (!value) return 'Unscheduled';
  const day = String(value).slice(0, 10);
  return new Date(day + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

export function Field({ label, children }) {
  return <label className="grid min-w-0 gap-1.5 text-[13px] font-medium text-slate-700">{label}{children}</label>;
}

function Person({ label, people, value, onChange, required }) {
  return <div className="min-w-0 space-y-1.5">
    <p className="text-[13px] font-medium text-slate-700">{label}</p>
    <EmployeePicker people={people} value={value} onChange={onChange} required={required} />
  </div>;
}

export function PlanForm({ plan, people, busy, submit, close }) {
  const [employeeId, setEmployeeId] = useState(plan?.employee._id || '');
  const [buddyId, setBuddyId] = useState(plan?.buddy?._id || '');
  const [joiningDate, setJoiningDate] = useState(plan?.joiningDate || '');
  const [probationEndDate, setProbationEndDate] = useState(plan?.probationEndDate || '');
  const [status, setStatus] = useState(plan?.status || 'in_progress');
  const saved = event => {
    event.preventDefault();
    const body = plan ? { status, buddyId, probationEndDate } : { employeeId, joiningDate, buddyId, probationEndDate };
    submit(body);
  };
  return <form className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5" onSubmit={saved}>
    <h2 className="font-semibold">{plan ? 'Edit joining plan' : 'Create joining plan'}</h2>
    <div className="grid gap-4 sm:grid-cols-2">
      {!plan && <Person label="New joiner" people={people} value={employeeId} onChange={setEmployeeId} required />}
      {plan && <Field label="Plan status"><select className={field} value={status} onChange={e => setStatus(e.target.value)}>
        {['preboarding','in_progress','completed','cancelled'].map(v => <option key={v} value={v}>{human(v)}</option>)}
      </select></Field>}
      <Person label="Welcome buddy (optional)" people={people.filter(p => p._id !== employeeId)}
        value={buddyId} onChange={setBuddyId} />
      {!plan && <Field label="Joining date"><input className={field} type="date" required value={joiningDate} onChange={e => setJoiningDate(e.target.value)} /></Field>}
      <Field label="Probation review due"><input className={field} type="date" value={probationEndDate} min={joiningDate || undefined} onChange={e => setProbationEndDate(e.target.value)} /></Field>
    </div>
    <div className="flex flex-wrap gap-2"><button disabled={busy || (!plan && !employeeId)} className={btnPrimary}>{plan ? 'Save changes' : 'Create plan'}</button>
      <button type="button" disabled={busy} onClick={close} className={btnGhost}>Cancel</button></div>
  </form>;
}

export function TaskForm({ task, manage, people, busy, submit, close }) {
  const [title, setTitle] = useState(task?.title || '');
  const [category, setCategory] = useState(task?.category || 'hr');
  const [ownerId, setOwnerId] = useState(task?.owner?._id || '');
  const [dueDate, setDueDate] = useState(task?.dueDate || '');
  const [status, setStatus] = useState(task?.status || 'pending');
  const [notes, setNotes] = useState(task?.notes || '');
  function save(e) {
    e.preventDefault();
    if (!task) return submit({ title: title.trim(), category, ownerId, dueDate });
    submit({ status, notes, ...(manage ? { title: title.trim(), ownerId, dueDate } : {}) });
  }
  return <form className="rounded-xl border border-brand-200 bg-slate-50 p-4 space-y-4" onSubmit={save}>
    <h3 className="text-sm font-semibold">{task ? 'Update task' : 'Add a checklist task'}</h3>
    <div className="grid gap-4 sm:grid-cols-2">
      {manage && <Field label="Task"><input className={field} required maxLength={250} value={title} onChange={e => setTitle(e.target.value)} /></Field>}
      {!task && <Field label="Responsible team"><select className={field} value={category} onChange={e => setCategory(e.target.value)}>
        {['hr','it','admin','manager','employee'].map(v => <option key={v} value={v}>{v.length === 2 ? v.toUpperCase() : human(v)}</option>)}
      </select></Field>}
      {manage && <Person label="Owner" people={people} value={ownerId} onChange={setOwnerId} />}
      {manage && <Field label="Due date"><input className={field} type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} /></Field>}
      {task && <Field label="Status"><select className={field} value={status} onChange={e => setStatus(e.target.value)}>
        {['pending','in_progress','completed','blocked', ...(manage || status === 'waived' ? ['waived'] : [])].map(v =>
          <option key={v} value={v}>{human(v)}</option>)}
      </select></Field>}
      {task && <Field label="Notes"><textarea className={field} rows={2} value={notes} onChange={e => setNotes(e.target.value)} /></Field>}
    </div>
    <div className="flex gap-2"><button className={btnPrimary} disabled={busy}>{task ? 'Save task' : 'Add task'}</button>
      <button className={btnGhost} type="button" disabled={busy} onClick={close}>Cancel</button></div>
  </form>;
}
