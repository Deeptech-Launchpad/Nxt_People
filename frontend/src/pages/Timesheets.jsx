import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, X, Send, ChevronDown, CalendarDays, FolderKanban, Clock3 } from 'lucide-react';
import api from '../utils/api';
import toast from 'react-hot-toast';
import BackButton from '../components/BackButton';
import useSortable from '../components/table/useSortable';
import SortableTh from '../components/table/SortableTh';

const STATUS_STYLE = {
  draft: 'bg-slate-100 text-slate-600',
  submitted: 'bg-amber-100 text-amber-700',
  approved: 'bg-emerald-100 text-emerald-700',
  rejected: 'bg-red-100 text-red-700',
};

const localDate = date => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getWeekDates = (offset = 0) => {
  const now = new Date();
  const day = now.getDay();
  const monday = new Date(now);
  monday.setDate(now.getDate() - (day === 0 ? 6 : day - 1) + offset * 7);
  monday.setHours(0, 0, 0, 0);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return { start: monday, end: sunday };
};

const emptyEntry = date => ({
  date: date || localDate(new Date()),
  projectId: '', project: '', taskId: '', task: '', hours: '', description: '',
});

const fmtDate = iso => new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', {
  weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
});

export default function Timesheets() {
  const { start, end } = useMemo(() => getWeekDates(), []);
  const weekStart = localDate(start);
  const weekEnd = localDate(end);
  const weekLabel = `${start.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' })}`;

  const [timesheets, setTimesheets] = useState([]);
  const [projects, setProjects] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [entries, setEntries] = useState([emptyEntry(weekStart)]);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [submittingId, setSubmittingId] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api.get('/timesheets/my'),
      api.get('/projects?limit=200&status=active'),
      api.get('/tasks?limit=500'),
    ]).then(([sheets, projectRows, taskRows]) => {
      setTimesheets(sheets.data.data || []);
      setProjects(projectRows.data.data || []);
      setTasks(taskRows.data.data || []);
    }).catch(err => toast.error(err.response?.data?.message || 'Could not load timesheets.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  const entrySort = useSortable([], {
    id: 'timesheet-entries',
    columns: {
      Date: { get: e => e.date, type: 'date' },
      Project: 'project',
      Task: 'task',
      Hours: { get: e => Number(e.hours), type: 'number' },
      Notes: 'description',
    },
  });

  const setEntry = (index, patch) => {
    setEntries(current => current.map((row, i) => i === index ? { ...row, ...patch } : row));
  };

  const chooseProject = (index, projectId) => {
    if (projectId === '__general__') {
      setEntry(index, { projectId: '', project: 'General / Non-project', taskId: '', task: '' });
      return;
    }
    const project = projects.find(item => item._id === projectId);
    setEntry(index, { projectId, project: project?.name || '', taskId: '', task: '' });
  };

  const chooseTask = (index, taskId) => {
    const task = tasks.find(item => item._id === taskId);
    setEntry(index, { taskId, task: task?.title || '' });
  };

  const validEntries = entries.filter(row => row.project && Number(row.hours) > 0);
  const totalHours = validEntries.reduce((sum, row) => sum + Number(row.hours), 0);

  const handleSave = async (submit = false) => {
    if (submit && validEntries.length === 0) {
      toast.error('Add at least one project and time entry before submitting.');
      return;
    }
    setSaving(true);
    try {
      await api.post('/timesheets', {
        weekStartDate: weekStart,
        weekEndDate: weekEnd,
        entries: validEntries,
        notes,
        status: submit ? 'submitted' : 'draft',
      });
      toast.success(submit ? 'Timesheet submitted for approval.' : 'Timesheet draft saved.');
      setModal(false);
      setEntries([emptyEntry(weekStart)]);
      setNotes('');
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not save the timesheet.');
    } finally { setSaving(false); }
  };

  const handleSubmitExisting = async id => {
    setSubmittingId(id);
    try {
      await api.put(`/timesheets/${id}/submit`);
      toast.success('Timesheet submitted for approval.');
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not submit the timesheet.');
    } finally { setSubmittingId(null); }
  };

  const openNew = () => {
    setEntries([emptyEntry(weekStart)]);
    setNotes('');
    setModal(true);
  };

  return (
    <div className="min-h-full bg-[#f6f7fa] px-4 py-5 sm:px-6 space-y-5">
      <div className="pt-1">
        <BackButton to="/time-tracker" label="Time Tracker" />
      </div>

      <section className="rounded-3xl bg-gradient-to-br from-[#17113d] via-[#2a2260] to-[#145f72] p-5 sm:p-7 text-white shadow-[0_24px_55px_-32px_rgba(23,17,61,.85)]">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[.2em] text-white/55">Time tracker</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-[-.02em]">My timesheets</h1>
            <p className="mt-1 max-w-xl text-[13px] leading-5 text-white/65">Log work against real projects and tasks. Weekly totals are calculated from the saved entries and sent to your manager for approval.</p>
          </div>
          <button onClick={openNew} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-white px-4 text-[13px] font-semibold text-[#2a2260] shadow-lg shadow-black/10 hover:bg-[#f4f4f8]">
            <Plus size={15} /> New timesheet
          </button>
        </div>
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            [CalendarDays, 'Current week', weekLabel],
            [FolderKanban, 'Active projects', String(projects.length)],
            [Clock3, 'This week logged', `${timesheets.filter(s => String(s.weekStartDate).slice(0, 10) === weekStart).reduce((n, s) => n + Number(s.totalHours || 0), 0).toFixed(1)}h`],
          ].map(([Icon, label, value]) => (
            <div key={label} className="rounded-2xl border border-white/10 bg-white/[.07] p-4 backdrop-blur-sm">
              <Icon size={16} className="text-cyan-200" />
              <p className="mt-3 text-[11px] uppercase tracking-[.12em] text-white/50">{label}</p>
              <p className="mt-1 text-[14px] font-semibold">{value}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-[#ececf2] bg-white shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)]">
        <div className="flex items-center justify-between border-b border-[#efeff4] px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold text-[#17113d]">Timesheet history</h2>
            <p className="mt-0.5 text-[12px] text-[#8a8a98]">Draft, submit, and track each approval in one place.</p>
          </div>
          <span className="text-[12px] text-[#9a9aa8]">{timesheets.length} sheet{timesheets.length === 1 ? '' : 's'}</span>
        </div>

        {loading ? (
          <div className="flex justify-center py-16"><div className="h-6 w-6 animate-spin rounded-full border-[3px] border-[#2a2260] border-t-transparent" /></div>
        ) : timesheets.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#ecebf6] text-[#2a2260]"><Clock3 size={24} /></div>
            <p className="mt-4 text-[14px] font-semibold text-[#17113d]">No timesheets yet</p>
            <p className="mt-1 text-[12.5px] text-[#8a8a98]">Start with this week and add the project work you completed.</p>
            <button onClick={openNew} className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#e2e2ea] px-4 text-[12.5px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8]"><Plus size={14} /> New timesheet</button>
          </div>
        ) : (
          <div className="divide-y divide-[#f0f0f4]">
            {timesheets.map(sheet => {
              const rows = Array.isArray(sheet.entries) ? sheet.entries : [];
              const hours = Number(sheet.totalHours || 0);
              const expanded = expandedId === sheet._id;
              return (
                <div key={sheet._id}>
                  <button type="button" className="flex w-full flex-col gap-3 p-4 text-left hover:bg-[#fbfbfd] sm:flex-row sm:items-center sm:justify-between sm:p-5" onClick={() => setExpandedId(expanded ? null : sheet._id)}>
                    <div className="flex min-w-0 items-center gap-4">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#ecebf6] text-[14px] font-bold text-[#2a2260]">{hours.toFixed(0)}h</div>
                      <div className="min-w-0">
                        <p className="truncate text-[14px] font-semibold text-[#17113d]">{fmtDate(sheet.weekStartDate)} – {fmtDate(sheet.weekEndDate)}</p>
                        <p className="mt-0.5 text-[12px] text-[#8a8a98]">{rows.length} entr{rows.length === 1 ? 'y' : 'ies'} · {hours.toFixed(1)} hours</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 self-end sm:self-auto">
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize ${STATUS_STYLE[sheet.status] || STATUS_STYLE.draft}`}>{sheet.status}</span>
                      {sheet.status === 'draft' && (
                        <span role="button" tabIndex={0} onClick={event => { event.stopPropagation(); handleSubmitExisting(sheet._id); }} onKeyDown={event => { if (event.key === 'Enter') { event.stopPropagation(); handleSubmitExisting(sheet._id); } }} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#ecebf6] px-3 text-[11px] font-semibold text-[#2a2260] hover:bg-[#dfdeef]">
                          <Send size={12} /> {submittingId === sheet._id ? 'Submitting…' : 'Submit'}
                        </span>
                      )}
                      <ChevronDown size={16} className={`text-[#9a9aa8] transition-transform ${expanded ? 'rotate-180' : ''}`} />
                    </div>
                  </button>
                  {expanded && (
                    <div className="border-t border-[#efeff4] bg-[#fbfbfd] px-4 pb-4 sm:px-5">
                      <div className="overflow-x-auto">
                        <table className="mt-3 min-w-[680px] w-full">
                          <thead><tr>{['Date', 'Project', 'Task', 'Hours', 'Notes'].map(label => <SortableTh key={label} sort={entrySort} k={label} className="py-2 pr-4 text-left text-[11px] font-semibold uppercase tracking-[.08em] text-[#8a8a98]">{label}</SortableTh>)}</tr></thead>
                          <tbody>{entrySort.apply(rows).map((row, index) => (
                            <tr key={row._id || index} className="border-t border-[#ededf2]">
                              <td className="py-2.5 pr-4 text-[12.5px] text-[#555467]">{fmtDate(row.date)}</td>
                              <td className="py-2.5 pr-4 text-[12.5px] font-semibold text-[#17113d]">{row.project}</td>
                              <td className="py-2.5 pr-4 text-[12.5px] text-[#555467]">{row.task || '—'}</td>
                              <td className="py-2.5 pr-4 text-[12.5px] font-semibold text-[#2a2260]">{Number(row.hours).toFixed(1)}h</td>
                              <td className="py-2.5 text-[12.5px] text-[#8a8a98]">{row.description || '—'}</td>
                            </tr>
                          ))}</tbody>
                        </table>
                      </div>
                      {rows.length === 0 && <p className="py-5 text-center text-[12.5px] text-[#9a9aa8]">This older timesheet has no saved line items.</p>}
                      {sheet.notes && <p className="mt-2 border-t border-[#ededf2] pt-3 text-[12px] text-[#777685]">Notes: {sheet.notes}</p>}
                      {sheet.rejectionReason && <p className="mt-2 text-[12px] font-medium text-red-600">Rejected: {sheet.rejectionReason}</p>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {modal && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-[#0e0a26]/45 p-3 backdrop-blur-[2px] sm:p-5">
          <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-[#efeff4] p-5 sm:p-6">
              <div><h3 className="text-lg font-semibold text-[#17113d]">New timesheet</h3><p className="mt-0.5 text-[12.5px] text-[#8a8a98]">{weekLabel}</p></div>
              <button onClick={() => setModal(false)} className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#f3f3f7] text-[#6b6b7b] hover:bg-[#e9e9ef]" aria-label="Close"><X size={16} /></button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
              {entries.map((entry, index) => {
                const projectTasks = tasks.filter(task => task.project?._id === entry.projectId);
                return (
                  <div key={index} className="grid grid-cols-1 gap-3 rounded-2xl border border-[#ececf2] bg-[#fbfbfd] p-4 sm:grid-cols-2 lg:grid-cols-[1.05fr_1.3fr_1.3fr_.65fr_1.6fr_auto]">
                    <label className="text-[11px] font-semibold uppercase tracking-[.08em] text-[#8a8a98]">Date<input type="date" min={weekStart} max={weekEnd} value={entry.date} onChange={event => setEntry(index, { date: event.target.value })} className="mt-1.5 h-10 w-full rounded-xl border border-[#dddde6] bg-white px-3 text-[13px] font-normal normal-case tracking-normal text-[#34324b] outline-none focus:border-[#2a2260]" /></label>
                    <label className="text-[11px] font-semibold uppercase tracking-[.08em] text-[#8a8a98]">Project<select required value={entry.projectId || (entry.project === 'General / Non-project' ? '__general__' : '')} onChange={event => chooseProject(index, event.target.value)} className="mt-1.5 h-10 w-full rounded-xl border border-[#dddde6] bg-white px-3 text-[13px] font-normal normal-case tracking-normal text-[#34324b] outline-none focus:border-[#2a2260]"><option value="">Select project</option><option value="__general__">General / Non-project</option>{projects.map(project => <option key={project._id} value={project._id}>{project.name}</option>)}</select></label>
                    <label className="text-[11px] font-semibold uppercase tracking-[.08em] text-[#8a8a98]">Task<select value={entry.taskId} onChange={event => chooseTask(index, event.target.value)} disabled={!entry.projectId} className="mt-1.5 h-10 w-full rounded-xl border border-[#dddde6] bg-white px-3 text-[13px] font-normal normal-case tracking-normal text-[#34324b] outline-none disabled:bg-[#f1f1f5] disabled:text-[#aaa9b5] focus:border-[#2a2260]"><option value="">{entry.projectId ? 'Optional task' : 'Choose a project first'}</option>{projectTasks.map(task => <option key={task._id} value={task._id}>{task.title}</option>)}</select></label>
                    <label className="text-[11px] font-semibold uppercase tracking-[.08em] text-[#8a8a98]">Hours<input type="number" min="0.25" max="24" step="0.25" value={entry.hours} onChange={event => setEntry(index, { hours: event.target.value })} className="mt-1.5 h-10 w-full rounded-xl border border-[#dddde6] bg-white px-3 text-[13px] font-normal normal-case tracking-normal text-[#34324b] outline-none focus:border-[#2a2260]" /></label>
                    <label className="text-[11px] font-semibold uppercase tracking-[.08em] text-[#8a8a98]">What did you work on?<input value={entry.description} maxLength={2000} onChange={event => setEntry(index, { description: event.target.value })} placeholder="Short work summary" className="mt-1.5 h-10 w-full rounded-xl border border-[#dddde6] bg-white px-3 text-[13px] font-normal normal-case tracking-normal text-[#34324b] outline-none placeholder:text-[#aaa9b5] focus:border-[#2a2260]" /></label>
                    <button onClick={() => setEntries(current => current.filter((_, i) => i !== index))} disabled={entries.length === 1} className="mt-5 flex h-10 w-10 items-center justify-center rounded-xl text-[#aaa9b5] hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-35" aria-label="Remove entry"><X size={15} /></button>
                  </div>
                );
              })}
              <button onClick={() => setEntries(current => [...current, emptyEntry(weekStart)])} className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#cfcfda] text-[12.5px] font-semibold text-[#6b6b7b] hover:border-[#2a2260] hover:text-[#2a2260]"><Plus size={14} /> Add another entry</button>
              <div className="flex items-center justify-between rounded-2xl bg-[#ecebf6] px-4 py-3 text-[#2a2260]"><span className="text-[13px] font-semibold">Weekly total</span><span className="text-xl font-bold">{totalHours.toFixed(2)}h</span></div>
              <label className="block text-[12px] font-semibold text-[#555467]">Notes for your approver<textarea value={notes} onChange={event => setNotes(event.target.value)} maxLength={2000} rows={2} placeholder="Optional context for this week" className="mt-1.5 w-full resize-none rounded-xl border border-[#dddde6] px-3 py-2.5 text-[13px] font-normal text-[#34324b] outline-none placeholder:text-[#aaa9b5] focus:border-[#2a2260]" /></label>
            </div>
            <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-[#efeff4] p-4 sm:flex-row sm:justify-end sm:p-5">
              <button onClick={() => setModal(false)} className="h-10 rounded-xl border border-[#dddde6] px-4 text-[12.5px] font-semibold text-[#6b6b7b] hover:bg-[#f5f5f8]">Cancel</button>
              <button onClick={() => handleSave(false)} disabled={saving} className="h-10 rounded-xl border border-[#c8c5dc] px-4 text-[12.5px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] disabled:opacity-50">Save draft</button>
              <button onClick={() => handleSave(true)} disabled={saving || validEntries.length === 0} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#2a2260] px-5 text-[12.5px] font-semibold text-white hover:bg-[#1f184d] disabled:opacity-50"><Send size={14} /> {saving ? 'Saving…' : 'Submit for approval'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
