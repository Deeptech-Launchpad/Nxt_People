/**
 * TeamProjects — what the team is working on, and how each project is going.
 *
 * Clean, professional layout in the app's palette (matches the other People
 * pages): status strip that doubles as the filter, Board or List view with
 * progress and due dates, a guided empty state, a "New project" form for
 * managers, and a side panel per project (tasks, members, overview).
 */
import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus, Search, X, Loader2, FolderKanban, LayoutGrid, List, CheckCircle2, Circle, Users, CheckSquare,
  CalendarDays, Flag, PauseCircle, PlayCircle, Layers, ChevronRight, UserPlus, Clock, AlertTriangle,
} from 'lucide-react';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';
import { Page, Avatar, tintOf } from '../components/page/Kit';
import { Portal } from '../components/celebrate/Celebrate';

const MANAGER_ROLES = ['admin', 'director', 'hr_admin', 'manager'];
const VIEW_KEY = 'projects.view';
const STATUS = {
  active:    { label: 'Active',    icon: PlayCircle,   fg: '#2f8f4e', bg: '#e8f5ec' },
  on_hold:   { label: 'On hold',   icon: PauseCircle,  fg: '#a06a0a', bg: '#fdf1d8' },
  completed: { label: 'Completed', icon: CheckCircle2, fg: '#2a2260', bg: '#ecebf6' },
  cancelled: { label: 'Cancelled', icon: X,            fg: '#b84a4a', bg: '#fdeeee' },
};
const PRIORITY = {
  high:   { label: 'High',   fg: '#b84a4a', bg: '#fdeeee' },
  medium: { label: 'Medium', fg: '#a06a0a', bg: '#fdf1d8' },
  low:    { label: 'Low',    fg: '#6b6b7b', bg: '#f1f1f6' },
};
const DAY = 86400000;
const startToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const toDate = (v) => (v ? new Date(String(v).slice(0, 10) + 'T00:00:00') : null);
const fmt = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const progressOf = (p) => { const t = +p.taskCount || 0; return t ? Math.round(((+p.doneCount || 0) / t) * 100) : 0; };
const dueInfo = (p) => {
  const d = toDate(p.dueDate);
  if (!d) return null;
  if (p.status === 'completed') return { text: `Due ${fmt(d)}`, tone: '#8a8a98' };
  const n = Math.round((d - startToday()) / DAY);
  if (n < 0) return { text: `Overdue · ${fmt(d)}`, tone: '#b84a4a', late: true };
  if (n === 0) return { text: 'Due today', tone: '#a06a0a' };
  if (n <= 7) return { text: `Due in ${n} day${n === 1 ? '' : 's'}`, tone: '#a06a0a' };
  return { text: `Due ${fmt(d)}`, tone: '#8a8a98' };
};
const initials = (name = '') => { const w = name.split(/\s+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : name.slice(0, 2)).toUpperCase() || 'PR'; };

const Pill = ({ fg, bg, children }) => <span className="inline-flex items-center gap-1 h-[22px] px-2 rounded-md text-[11.5px] font-semibold whitespace-nowrap" style={{ color: fg, background: bg }}>{children}</span>;
const StatusPill = ({ status }) => { const s = STATUS[status] || STATUS.active; return <Pill fg={s.fg} bg={s.bg}><s.icon size={12} />{s.label}</Pill>; };
const PriorityPill = ({ priority }) => { const p = PRIORITY[priority]; return p ? <Pill fg={p.fg} bg={p.bg}><Flag size={11} />{p.label}</Pill> : null; };

/* ── New project form ──────────────────────────────────────────────────── */
function NewProject({ onClose, onCreated }) {
  const [f, setF] = useState({ name: '', description: '', priority: 'medium', startDate: '', dueDate: '' });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF(v => ({ ...v, [k]: e.target.value }));
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const submit = async (e) => {
    e.preventDefault();
    if (!f.name.trim()) return;
    setSaving(true);
    try {
      const r = await api.post('/projects', { ...f, name: f.name.trim() });
      toast.success('Project created');
      onCreated(r.data.data);
    } catch (err) { toast.error(err.response?.data?.message || 'Could not create the project'); }
    finally { setSaving(false); }
  };
  const field = 'w-full h-10 px-3 rounded-xl border border-[#e4e4ec] text-[13.5px] text-[#17113d] outline-none focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10 bg-white';
  return (
    <Portal>
    <div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form onSubmit={submit} className="bd-modal w-full max-w-[480px] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#efeff4] flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-[#17113d]">New project</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-lg hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
        </div>
        <div className="p-6 space-y-4">
          <label className="block">
            <span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">Project name *</span>
            <input autoFocus value={f.name} onChange={set('name')} placeholder="e.g. Catalog migration Q1" className={field} />
          </label>
          <label className="block">
            <span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">Description</span>
            <textarea value={f.description} onChange={set('description')} rows={3} placeholder="What is this project about?" className={`${field} h-auto py-2.5 resize-none`} />
          </label>
          <div>
            <span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">Priority</span>
            <div className="inline-flex rounded-xl bg-[#f1f1f6] p-1">
              {Object.entries(PRIORITY).reverse().map(([k, p]) => (
                <button type="button" key={k} onClick={() => setF(v => ({ ...v, priority: k }))}
                  className={`h-8 px-3.5 rounded-lg text-[12.5px] font-medium ${f.priority === k ? 'bg-white shadow-sm' : 'text-[#6b6b7b]'}`} style={f.priority === k ? { color: p.fg } : undefined}>{p.label}</button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">Start date</span><input type="date" value={f.startDate} onChange={set('startDate')} className={field} /></label>
            <label className="block"><span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">Due date</span><input type="date" value={f.dueDate} min={f.startDate || undefined} onChange={set('dueDate')} className={field} /></label>
          </div>
          <p className="text-[12px] text-[#9a9aa8]">You'll be added as the project lead. Add teammates from the project panel.</p>
        </div>
        <div className="px-6 py-4 border-t border-[#efeff4] flex justify-end gap-2 bg-[#fafafc]">
          <button type="button" onClick={onClose} className="pro-btn">Cancel</button>
          <button type="submit" disabled={saving || !f.name.trim()} className="pro-btn is-primary disabled:opacity-50">{saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Create project</button>
        </div>
      </form>
    </div>
    </Portal>
  );
}

/* ── Project side panel ────────────────────────────────────────────────── */
function ProjectPanel({ project, canManage, onClose, onChanged }) {
  const [tab, setTab] = useState('tasks');
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [newTask, setNewTask] = useState('');
  const [adding, setAdding] = useState(false);
  const [people, setPeople] = useState([]);
  const [pick, setPick] = useState('');
  const [bg, fg] = tintOf(project.name);

  const load = () => {
    setLoading(true);
    api.get(`/projects/${project._id}`).then(r => setDetail(r.data.data)).catch(err => toast.error(err.response?.data?.message || 'Failed to load project')).finally(() => setLoading(false));
  };
  useEffect(load, [project._id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (canManage && tab === 'members' && !people.length) api.get('/org/directory').then(r => setPeople(r.data.data || [])).catch(() => {}); }, [tab, canManage]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);

  const tasks = detail?.tasks || [];
  const members = detail?.members || [];
  const done = tasks.filter(t => t.status === 'done').length;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const status = detail?.status || project.status;
  const due = dueInfo({ ...project, status });

  const addTask = async () => {
    if (!newTask.trim()) return;
    setAdding(true);
    try {
      const r = await api.post('/tasks', { title: newTask.trim(), projectId: project._id, status: 'todo' });
      setDetail(d => ({ ...d, tasks: [r.data.data, ...(d?.tasks || [])] }));
      setNewTask(''); onChanged();
    } catch { toast.error('Failed to add task'); } finally { setAdding(false); }
  };
  const toggle = async (t) => {
    const next = t.status === 'done' ? 'todo' : 'done';
    setDetail(d => ({ ...d, tasks: d.tasks.map(x => x._id === t._id ? { ...x, status: next } : x) }));
    try { await api.put(`/tasks/${t._id}`, { status: next }); onChanged(); }
    catch { toast.error('Failed to update task'); setDetail(d => ({ ...d, tasks: d.tasks.map(x => x._id === t._id ? { ...x, status: t.status } : x) })); }
  };
  const setStatus = async (s) => {
    try { await api.put(`/projects/${project._id}`, { status: s }); setDetail(d => ({ ...d, status: s })); onChanged(); toast.success(`Marked ${STATUS[s].label.toLowerCase()}`); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not update status'); }
  };
  const addMember = async () => {
    if (!pick) return;
    try { await api.post(`/projects/${project._id}/members`, { employeeId: pick }); setPick(''); load(); onChanged(); toast.success('Member added'); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not add member'); }
  };
  const memberIds = new Set(members.map(m => m._id));

  return (
    <Portal>
      <div className="dv-scrim" onClick={onClose} />
      <aside className="dv-panel !w-[520px]" role="dialog" aria-label={project.name}>
        <div className="px-6 pt-5 pb-4 border-b border-[#efeff4] flex-shrink-0">
          <div className="flex items-start gap-3">
            <span className="w-11 h-11 rounded-xl flex items-center justify-center text-[14px] font-bold flex-shrink-0" style={{ background: bg, color: fg }}>{initials(project.name)}</span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[17px] font-semibold text-[#17113d] leading-tight">{project.name}</h2>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                <StatusPill status={status} />
                <PriorityPill priority={detail?.priority || project.priority} />
                {due && <span className="text-[11.5px] font-medium inline-flex items-center gap-1" style={{ color: due.tone }}><CalendarDays size={12} />{due.text}</span>}
              </div>
            </div>
            <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-lg hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b] flex-shrink-0"><X size={16} /></button>
          </div>
          {(detail?.description || project.description) && <p className="text-[13px] text-[#6b6b7b] leading-relaxed mt-3">{detail?.description || project.description}</p>}
          <div className="mt-4">
            <div className="flex justify-between text-[12px] mb-1.5"><span className="text-[#6b6b7b]">{done} of {tasks.length} tasks done</span><span className="font-semibold text-[#17113d] tabular-nums">{pct}%</span></div>
            <div className="pro-bar !h-1.5"><span className={pct === 100 ? 'is-ok' : ''} style={{ width: `${Math.max(pct ? 3 : 0, pct)}%` }} /></div>
          </div>
          {canManage && (
            <div className="flex flex-wrap gap-1.5 mt-4">
              {Object.entries(STATUS).filter(([k]) => k !== 'cancelled' && k !== status).map(([k, s]) => (
                <button key={k} onClick={() => setStatus(k)} className="pro-btn is-sm"><s.icon size={13} style={{ color: s.fg }} /> Mark {s.label.toLowerCase()}</button>
              ))}
            </div>
          )}
        </div>

        <div className="flex gap-5 px-6 border-b border-[#efeff4] flex-shrink-0">
          {[['tasks', 'Tasks', tasks.length], ['members', 'Members', members.length], ['overview', 'Overview', null]].map(([k, l, n]) => (
            <button key={k} onClick={() => setTab(k)} className={`py-3 text-[13px] font-medium border-b-2 -mb-px inline-flex items-center gap-1.5 ${tab === k ? 'border-[#2a2260] text-[#17113d]' : 'border-transparent text-[#8a8a98] hover:text-[#17113d]'}`}>
              {l}{n !== null && <span className="text-[11px] px-1.5 rounded-md bg-[#f1f1f6] text-[#6b6b7b] tabular-nums">{n}</span>}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading ? <div className="flex justify-center py-16"><Loader2 size={22} className="animate-spin text-[#2a2260]" /></div> : tab === 'tasks' ? (
            <div className="p-5 space-y-4">
              <div className="flex gap-2">
                <input value={newTask} onChange={e => setNewTask(e.target.value)} onKeyDown={e => e.key === 'Enter' && addTask()} placeholder="Add a task and press Enter…"
                  className="flex-1 h-10 px-3 rounded-xl border border-[#e4e4ec] text-[13.5px] outline-none focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10" />
                <button onClick={addTask} disabled={adding || !newTask.trim()} className="pro-btn is-primary !h-10 disabled:opacity-50">{adding ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Add</button>
              </div>
              {tasks.length === 0 ? (
                <div className="text-center py-10"><CheckSquare size={26} className="mx-auto text-[#d6d6e0]" /><p className="text-[13.5px] font-semibold text-[#17113d] mt-2">No tasks yet</p><p className="text-[12.5px] text-[#8a8a98] mt-0.5">Break the work down — add the first task above.</p></div>
              ) : (
                [['To do', tasks.filter(t => t.status !== 'done')], ['Done', tasks.filter(t => t.status === 'done')]].filter(([, l]) => l.length).map(([title, list]) => (
                  <div key={title}>
                    <p className="pro-label mb-2">{title} · {list.length}</p>
                    <ul className="space-y-1.5">
                      {list.map(t => {
                        const isDone = t.status === 'done';
                        const a = t.assignee && t.assignee._id ? t.assignee : null;
                        return (
                          <li key={t._id} className={`pj-task ${isDone ? 'is-done' : ''}`}>
                            <button onClick={() => toggle(t)} aria-label={isDone ? 'Mark not done' : 'Mark done'} className="flex-shrink-0">
                              {isDone ? <CheckCircle2 size={18} className="text-[#2f8f4e]" /> : <Circle size={18} className="text-[#c4c4cf] hover:text-[#2a2260]" />}
                            </button>
                            <span className={`flex-1 text-[13.5px] ${isDone ? 'line-through text-[#9a9aa8]' : 'text-[#17113d]'}`}>{t.title}</span>
                            {t.dueDate && !isDone && <span className="text-[11.5px] text-[#8a8a98]">{fmt(toDate(t.dueDate))}</span>}
                            {a && <Avatar first={a.firstName} last={a.lastName} size={24} />}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))
              )}
            </div>
          ) : tab === 'members' ? (
            <div className="p-5 space-y-3">
              {canManage && (
                <div className="flex gap-2">
                  <select value={pick} onChange={e => setPick(e.target.value)} className="flex-1 h-10 px-3 rounded-xl border border-[#e4e4ec] text-[13.5px] bg-white outline-none focus:border-[#2a2260]">
                    <option value="">Add a teammate…</option>
                    {people.filter(p => !memberIds.has(p._id)).sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)).map(p => (
                      <option key={p._id} value={p._id}>{p.firstName} {p.lastName}{p.department ? ` · ${p.department}` : ''}</option>
                    ))}
                  </select>
                  <button onClick={addMember} disabled={!pick} className="pro-btn is-primary !h-10 disabled:opacity-50"><UserPlus size={14} /> Add</button>
                </div>
              )}
              {members.length === 0 ? <p className="text-center py-10 text-[12.5px] text-[#8a8a98]">No members yet.</p> : (
                <ul className="space-y-1">
                  {members.map(m => (
                    <li key={m._id} className="flex items-center gap-3 p-2 rounded-xl hover:bg-[#f7f7fa]">
                      <Avatar first={m.firstName} last={m.lastName} photo={m.photoUrl} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-medium text-[#17113d] truncate">{m.firstName} {m.lastName}</span>
                        <span className="block text-[12px] text-[#8a8a98] truncate">{[m.designation, m.department].filter(Boolean).join(' · ') || 'Member'}</span>
                      </span>
                      <span className={`pro-tag capitalize ${m.role === 'lead' ? '' : '!bg-[#f1f1f6] !text-[#6b6b7b]'}`}>{m.role || 'member'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <dl className="p-5 grid grid-cols-2 gap-3">
              {[
                ['Status', STATUS[status]?.label || status],
                ['Priority', PRIORITY[detail?.priority]?.label || '—'],
                ['Start date', toDate(detail?.startDate) ? fmt(toDate(detail.startDate)) : '—'],
                ['Due date', toDate(detail?.dueDate) ? fmt(toDate(detail.dueDate)) : '—'],
                ['Tasks', `${done} done · ${tasks.length - done} open`],
                ['Members', members.length],
                ['Created by', detail?.createdBy?.firstName ? `${detail.createdBy.firstName} ${detail.createdBy.lastName || ''}` : '—'],
                ['Created', toDate(detail?.createdAt) ? fmt(toDate(detail.createdAt)) : '—'],
              ].map(([k, v]) => (
                <div key={k} className="p-3 rounded-xl border border-[#efeff4] bg-[#fafafc]">
                  <dt className="pro-label">{k}</dt>
                  <dd className="text-[13.5px] font-medium text-[#17113d] mt-1 truncate">{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </aside>
    </Portal>
  );
}

/* ── Project card (board) ──────────────────────────────────────────────── */
function ProjectCard({ p, onOpen }) {
  const [bg, fg] = tintOf(p.name);
  const pct = progressOf(p);
  const due = dueInfo(p);
  return (
    <button onClick={onOpen} className="pj-card group text-left">
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-lg flex items-center justify-center text-[12px] font-bold flex-shrink-0" style={{ background: bg, color: fg }}>{initials(p.name)}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold text-[#17113d] truncate group-hover:text-[#2a2260]">{p.name}</p>
          <p className="text-[12px] text-[#8a8a98] truncate">{p.description || 'No description'}</p>
        </div>
        <PriorityPill priority={p.priority} />
      </div>
      <div className="mt-3.5">
        <div className="flex justify-between text-[11.5px] mb-1"><span className="text-[#8a8a98]">{+p.doneCount || 0}/{+p.taskCount || 0} tasks</span><span className="font-semibold text-[#17113d] tabular-nums">{pct}%</span></div>
        <div className="pro-bar"><span className={pct === 100 ? 'is-ok' : ''} style={{ width: `${pct ? Math.max(3, pct) : 0}%` }} /></div>
      </div>
      <div className="flex items-center justify-between mt-3 text-[11.5px]">
        <span className="inline-flex items-center gap-1 text-[#8a8a98]"><Users size={12} /> {+p.memberCount || 0}</span>
        {due ? <span className="inline-flex items-center gap-1 font-medium" style={{ color: due.tone }}>{due.late ? <AlertTriangle size={12} /> : <CalendarDays size={12} />}{due.text}</span> : <span className="text-[#c4c4cf]">No due date</span>}
      </div>
    </button>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */
export default function TeamProjects() {
  const { user } = useAuth() || {};
  const canManage = MANAGER_ROLES.includes(user?.role);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('due');
  const [selected, setSelected] = useState(null);
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState(() => { try { return localStorage.getItem(VIEW_KEY) || 'board'; } catch { return 'board'; } });
  const switchView = (v) => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch (_) {} };

  const load = () => {
    api.get('/projects?limit=200').then(r => setProjects(r.data.data || [])).catch(err => toast.error(err.response?.data?.message || 'Failed to load projects')).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const count = (s) => projects.filter(p => p.status === s).length;
  const overdue = projects.filter(p => dueInfo(p)?.late).length;
  const strip = [
    { key: 'all', label: 'All projects', value: projects.length, icon: Layers, tone: '#2a2260' },
    { key: 'active', label: 'Active', value: count('active'), icon: PlayCircle, tone: '#2f8f4e' },
    { key: 'on_hold', label: 'On hold', value: count('on_hold'), icon: PauseCircle, tone: '#a06a0a' },
    { key: 'completed', label: 'Completed', value: count('completed'), icon: CheckCircle2, tone: '#5a4fcf' },
    { key: 'overdue', label: 'Overdue', value: overdue, icon: AlertTriangle, tone: '#b84a4a' },
  ];

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorters = {
      due: (a, b) => (toDate(a.dueDate)?.getTime() ?? Infinity) - (toDate(b.dueDate)?.getTime() ?? Infinity),
      recent: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
      progress: (a, b) => progressOf(b) - progressOf(a),
      name: (a, b) => a.name.localeCompare(b.name),
    };
    return projects
      .filter(p => filter === 'all' || (filter === 'overdue' ? dueInfo(p)?.late : p.status === filter))
      .filter(p => !q || `${p.name} ${p.description || ''}`.toLowerCase().includes(q))
      .sort(sorters[sort]);
  }, [projects, filter, search, sort]);

  const columns = ['active', 'on_hold', 'completed', ...(count('cancelled') ? ['cancelled'] : [])]
    .filter(s => filter === 'all' || filter === 'overdue' || filter === s);

  return (
    <Page>
      {creating && <NewProject onClose={() => setCreating(false)} onCreated={(p) => { setCreating(false); load(); setSelected({ ...p, taskCount: 0, doneCount: 0, memberCount: 1 }); }} />}
      {selected && <ProjectPanel project={selected} canManage={canManage} onClose={() => setSelected(null)} onChanged={load} />}

      {/* Header */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto min-w-0">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Projects</h1>
          <p className="text-[12.5px] text-[#6b6b7b] mt-1.5">What your team is working on, and how each project is going.</p>
        </div>
        <div className="relative w-64 max-w-full">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search projects…"
            className="h-10 w-full pl-8 pr-8 rounded-xl bg-white border border-[#e6e6ee] text-[13px] outline-none focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10 transition" />
          {search && <button onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md hover:bg-[#f4f4f8] flex items-center justify-center text-[#9a9aa8]"><X size={13} /></button>}
        </div>
        {canManage && <button onClick={() => setCreating(true)} className="pro-btn is-primary !h-10 !px-4"><Plus size={15} /> New project</button>}
      </div>

      {/* Status strip = filter */}
      <section className="pro-card grid grid-cols-2 lg:grid-cols-5">
        {strip.map(s => (
          <button key={s.key} onClick={() => setFilter(s.key)} className={`pro-metric text-left ${filter === s.key ? 'is-active' : ''}`}>
            <span className="flex items-center gap-2 text-[12.5px] text-[#6b6b7b]"><s.icon size={15} style={{ color: s.tone }} /> {s.label}</span>
            <span className="block text-[26px] font-semibold leading-none tabular-nums mt-2.5" style={{ color: s.key === 'overdue' && s.value ? s.tone : '#17113d' }}>{loading ? '–' : s.value}</span>
          </button>
        ))}
      </section>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">{[0, 1, 2].map(i => <div key={i} className="h-[260px] rounded-2xl bg-white border border-[#ececf2] animate-pulse" />)}</div>
      ) : projects.length === 0 ? (
        /* Guided empty state */
        <section className="pro-card p-8 md:p-12">
          <div className="max-w-[760px] mx-auto text-center">
            <span className="w-14 h-14 mx-auto rounded-2xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center"><FolderKanban size={26} /></span>
            <h2 className="text-[19px] font-semibold text-[#17113d] mt-4">Start your first project</h2>
            <p className="text-[13.5px] text-[#6b6b7b] mt-1.5">Projects keep the team's work in one place — who's on it, what's left, and when it's due.</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-8 text-left">
              {[
                [FolderKanban, 'Create a project', 'Give it a name, priority and due date.'],
                [UserPlus, 'Add teammates', 'Bring in the people doing the work.'],
                [CheckSquare, 'Track tasks', 'Tick tasks off and watch progress grow.'],
              ].map(([I, t, d], i) => (
                <div key={t} className="p-4 rounded-xl border border-[#ececf2] bg-[#fafafc]">
                  <div className="flex items-center gap-2"><span className="pro-step">{i + 1}</span><I size={15} className="text-[#2a2260]" /></div>
                  <p className="text-[13.5px] font-semibold text-[#17113d] mt-3">{t}</p>
                  <p className="text-[12px] text-[#8a8a98] mt-0.5">{d}</p>
                </div>
              ))}
            </div>
            <div className="mt-8">
              {canManage
                ? <button onClick={() => setCreating(true)} className="pro-btn is-primary !h-11 !px-5 !text-[13.5px]"><Plus size={16} /> Create your first project</button>
                : <p className="text-[12.5px] text-[#8a8a98]">Projects are created by managers. Once you're added to one, it shows up here.</p>}
            </div>
          </div>
        </section>
      ) : (
        <section className="space-y-4">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-[13px] text-[#6b6b7b] mr-auto">
              <b className="font-semibold text-[#17113d]">{list.length}</b> {list.length === 1 ? 'project' : 'projects'}
              {filter !== 'all' && <> · {strip.find(s => s.key === filter)?.label} <button onClick={() => setFilter('all')} className="ml-1 text-[#2a2260] font-semibold hover:underline">Clear</button></>}
            </p>
            <label className="inline-flex items-center gap-2 text-[12.5px] text-[#6b6b7b]">
              Sort
              <select value={sort} onChange={e => setSort(e.target.value)} className="h-9 px-2.5 rounded-lg border border-[#e6e6ee] bg-white text-[12.5px] text-[#17113d] outline-none focus:border-[#2a2260]">
                <option value="due">Due date</option><option value="recent">Recently created</option><option value="progress">Progress</option><option value="name">Name</option>
              </select>
            </label>
            <div className="inline-flex rounded-lg bg-[#ecebf3] p-0.5">
              {[['board', LayoutGrid, 'Board'], ['list', List, 'List']].map(([v, I, l]) => (
                <button key={v} onClick={() => switchView(v)} aria-pressed={view === v} className={`h-8 px-2.5 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 ${view === v ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b]'}`}><I size={14} /> {l}</button>
              ))}
            </div>
          </div>

          {list.length === 0 ? (
            <div className="pro-card text-center py-14"><p className="text-[14px] font-semibold text-[#17113d]">No projects match</p><p className="text-[12.5px] text-[#8a8a98] mt-1">Try another keyword or status.</p></div>
          ) : view === 'board' ? (
            <div className="grid gap-4 items-start" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(260px, 1fr))`, overflowX: 'auto' }}>
              {columns.map(s => {
                const items = list.filter(p => p.status === s);
                const st = STATUS[s];
                return (
                  <div key={s} className="pj-col">
                    <div className="flex items-center gap-2 px-1 pb-3">
                      <span className="w-2 h-2 rounded-full" style={{ background: st.fg }} />
                      <span className="text-[13px] font-semibold text-[#17113d]">{st.label}</span>
                      <span className="text-[12px] text-[#8a8a98] tabular-nums">{items.length}</span>
                    </div>
                    <div className="space-y-2.5">
                      {items.length ? items.map(p => <ProjectCard key={p._id} p={p} onOpen={() => setSelected(p)} />)
                        : <p className="text-center py-8 text-[12px] text-[#b0b0bc] border border-dashed border-[#e2e2ea] rounded-xl">Nothing here</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="pro-card overflow-hidden">
              <div className="pj-row pro-head hidden md:grid !border-t-0"><span>Project</span><span>Status</span><span>Progress</span><span>Due</span><span>Team</span><span /></div>
              <ul>
                {list.map(p => {
                  const [bg, fg] = tintOf(p.name);
                  const pct = progressOf(p);
                  const due = dueInfo(p);
                  return (
                    <li key={p._id} onClick={() => setSelected(p)} className="pj-row pro-item cursor-pointer group">
                      <span className="flex items-center gap-3 min-w-0">
                        <span className="w-8 h-8 rounded-lg flex items-center justify-center text-[11px] font-bold flex-shrink-0" style={{ background: bg, color: fg }}>{initials(p.name)}</span>
                        <span className="min-w-0">
                          <span className="flex items-center gap-2"><span className="text-[13.5px] font-semibold text-[#17113d] truncate">{p.name}</span><PriorityPill priority={p.priority} /></span>
                          <span className="block text-[12px] text-[#8a8a98] truncate">{p.description || 'No description'}</span>
                        </span>
                      </span>
                      <span><StatusPill status={p.status} /></span>
                      <span className="pr-3">
                        <span className="flex justify-between text-[11.5px]"><span className="text-[#8a8a98]">{+p.doneCount || 0}/{+p.taskCount || 0}</span><span className="font-semibold text-[#17113d] tabular-nums">{pct}%</span></span>
                        <span className="pro-bar block mt-1"><span className={pct === 100 ? 'is-ok' : ''} style={{ width: `${pct ? Math.max(3, pct) : 0}%` }} /></span>
                      </span>
                      <span className="text-[12.5px] font-medium" style={{ color: due?.tone || '#c4c4cf' }}>{due ? due.text : '—'}</span>
                      <span className="text-[12.5px] text-[#6b6b7b] inline-flex items-center gap-1"><Users size={13} /> {+p.memberCount || 0}</span>
                      <ChevronRight size={15} className="text-[#d0d0da] group-hover:text-[#2a2260] justify-self-end" />
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      )}

      {!loading && projects.length > 0 && (
        <p className="text-[11.5px] text-[#9a9aa8] inline-flex items-center gap-1.5"><Clock size={12} /> Hours for these projects are logged in the Time Tracker.</p>
      )}
    </Page>
  );
}
