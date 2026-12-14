/**
 * DepartmentsView — the organisation by department.
 *
 * People-first, professional layout in the app's palette:
 *   • header carries the org numbers, so the team is above the fold
 *   • department rail (size bars, sort, search counts, ↑/↓ to move)
 *   • one compact band for the selected team: head, size, role mix (filters)
 *   • members as Cards, Table or Structure (who reports to whom in the team)
 *   • clicking anyone opens a side panel — contact, manager, direct reports —
 *     without leaving the page; people inside it are clickable too.
 */
import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search, X, LayoutGrid, List, GitBranch, Eye, MessageCircle, Mail, Phone, Copy,
  ArrowDownWideNarrow, ArrowDownAZ, ChevronRight, ChevronDown, Building2, BadgeCheck, UserRound,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { Page, Avatar, tintOf } from '../../components/page/Kit';
import { Portal } from '../../components/celebrate/Celebrate';
import '../../components/celebrate/celebrate.css';

const ROLE_COLORS = ['#2a2260', '#5a4fcf', '#8b7ad6', '#2bb3a3', '#e3a21a', '#c9c8d6'];
const VIEW_KEY = 'departments.view';
const baseRole = (d = '') => (d || 'Employee').replace(/\s*[-–]\s*(?:[IVX]+|\d+)\s*$/i, '').trim() || 'Employee';
const fullName = (e) => `${e.firstName || ''} ${e.lastName || ''}`.trim();
const initials = (name) => {
  const w = name.split(/[\s&]+/).filter(Boolean);
  return (w.length > 1 ? w[0][0] + w[1][0] : name.slice(0, 2)).toUpperCase();
};

/* ── Person side panel ──────────────────────────────────────────────────── */
function PersonPanel({ person, empMap, directsOf, onOpen, onClose }) {
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const mgr = empMap[person.reportingManagerId];
  const directs = directsOf(person._id);
  const phone = person.phone || person.workPhone;
  const copy = async (v) => { try { await navigator.clipboard.writeText(v); toast.success('Copied'); } catch { toast.error('Could not copy'); } };

  const Mini = ({ e }) => (
    <button onClick={() => onOpen(e)} className="dv-mini">
      <Avatar first={e.firstName} last={e.lastName} photo={e.photoUrl} size={32} />
      <span className="min-w-0 flex-1 text-left">
        <span className="block text-[13px] font-medium text-[#17113d] truncate">{fullName(e)}</span>
        <span className="block text-[11.5px] text-[#8a8a98] truncate">{e.designation || 'Employee'}</span>
      </span>
      <ChevronRight size={14} className="text-[#c4c4cf] flex-shrink-0" />
    </button>
  );

  return (
    <Portal>
      <div className="dv-scrim" onClick={onClose} />
      <aside className="dv-panel" role="dialog" aria-label={fullName(person)}>
        <div className="flex items-center justify-between px-5 h-14 border-b border-[#efeff4] flex-shrink-0">
          <p className="pro-label">Profile</p>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-lg hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto">
          <div className="px-5 pt-6 pb-5 text-center border-b border-[#efeff4]">
            <Avatar first={person.firstName} last={person.lastName} photo={person.photoUrl} size={72} className="mx-auto" />
            <p className="text-[17px] font-semibold text-[#17113d] mt-3">{fullName(person)}</p>
            <p className="text-[13px] text-[#6b6b7b] mt-0.5">{person.designation || 'Employee'}</p>
            <div className="flex justify-center flex-wrap gap-1.5 mt-2.5">
              {person.department && <span className="pro-tag !h-6 !px-2 !text-[11.5px]"><Building2 size={11} className="mr-1" />{person.department}</span>}
              {person.employeeId && <span className="pro-tag !h-6 !px-2 !text-[11.5px] font-mono">{person.employeeId}</span>}
            </div>
            <div className="flex justify-center gap-2 mt-4">
              <button onClick={() => navigate(`/chat?user=${person._id}`)} className="pro-btn is-primary"><MessageCircle size={14} /> Message</button>
              <button onClick={() => navigate(`/employees/${person._id}`)} className="pro-btn"><Eye size={14} /> Full profile</button>
            </div>
          </div>

          <div className="px-5 py-4 space-y-2.5 border-b border-[#efeff4]">
            <p className="pro-label">Contact</p>
            {person.email ? (
              <div className="dv-field">
                <Mail size={14} className="text-[#8a8a98] flex-shrink-0" />
                <a href={`mailto:${person.email}`} className="text-[13px] text-[#2a2260] truncate hover:underline flex-1">{person.email}</a>
                <button onClick={() => copy(person.email)} className="text-[#9a9aa8] hover:text-[#2a2260]" aria-label="Copy email"><Copy size={13} /></button>
              </div>
            ) : <p className="text-[12.5px] text-[#9a9aa8]">No email on file</p>}
            {phone && (
              <div className="dv-field">
                <Phone size={14} className="text-[#8a8a98] flex-shrink-0" />
                <span className="text-[13px] text-[#17113d] flex-1">{phone}</span>
                <button onClick={() => copy(phone)} className="text-[#9a9aa8] hover:text-[#2a2260]" aria-label="Copy phone"><Copy size={13} /></button>
              </div>
            )}
          </div>

          <div className="px-5 py-4 border-b border-[#efeff4]">
            <p className="pro-label mb-2">Reports to</p>
            {mgr ? <Mini e={mgr} /> : <p className="text-[12.5px] text-[#9a9aa8]">No manager set</p>}
          </div>

          <div className="px-5 py-4">
            <p className="pro-label mb-2">Direct reports · {directs.length}</p>
            {directs.length ? <div className="space-y-1">{directs.map(d => <Mini key={d._id} e={d} />)}</div>
              : <p className="text-[12.5px] text-[#9a9aa8]">No direct reports</p>}
          </div>
        </div>
      </aside>
    </Portal>
  );
}

/* ── Structure view: who reports to whom inside the team ───────────────── */
function Structure({ people, onOpen, headId }) {
  const ids = new Set(people.map(p => p._id));
  const kids = {};
  people.forEach(p => { if (p.reportingManagerId && ids.has(p.reportingManagerId)) (kids[p.reportingManagerId] = kids[p.reportingManagerId] || []).push(p); });
  const roots = people.filter(p => !p.reportingManagerId || !ids.has(p.reportingManagerId))
    .sort((a, b) => (b._id === headId) - (a._id === headId) || (kids[b._id]?.length || 0) - (kids[a._id]?.length || 0));
  const [closed, setClosed] = useState(() => new Set());
  const toggle = (id) => setClosed(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const render = (p, depth, seen) => {
    if (seen.has(p._id)) return null;
    const next = new Set(seen).add(p._id);
    const children = (kids[p._id] || []).sort((a, b) => fullName(a).localeCompare(fullName(b)));
    const open = !closed.has(p._id);
    return (
      <li key={p._id} className="dv-node">
        <div className="dv-node-row" style={{ paddingLeft: 12 + depth * 28 }}>
          {children.length ? (
            <button onClick={() => toggle(p._id)} aria-label={open ? 'Collapse' : 'Expand'} className="w-6 h-6 rounded-md hover:bg-[#ececf2] flex items-center justify-center text-[#6b6b7b] flex-shrink-0">
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          ) : <span className="w-6 flex-shrink-0 flex justify-center"><span className="w-1.5 h-1.5 rounded-full bg-[#d6d4e4]" /></span>}
          <button onClick={() => onOpen(p)} className="flex items-center gap-3 min-w-0 flex-1 text-left">
            <Avatar first={p.firstName} last={p.lastName} photo={p.photoUrl} size={32} />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <span className="text-[13px] font-semibold text-[#17113d] truncate">{fullName(p)}</span>
                {p._id === headId && <span className="pro-tag">Head</span>}
              </span>
              <span className="block text-[12px] text-[#8a8a98] truncate">{p.designation || 'Employee'}</span>
            </span>
          </button>
          {children.length > 0 && <span className="text-[11.5px] text-[#8a8a98] flex-shrink-0 pr-2">{children.length} {children.length === 1 ? 'report' : 'reports'}</span>}
        </div>
        {children.length > 0 && open && <ul className="dv-branch" style={{ '--x': `${24 + depth * 28}px` }}>{children.map(c => render(c, depth + 1, next))}</ul>}
      </li>
    );
  };
  return <ul className="py-2">{roots.map(r => render(r, 0, new Set()))}</ul>;
}

/* ── Page ───────────────────────────────────────────────────────────────── */
export default function DepartmentsView({ employees, loading, defaultDept }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [sort, setSort] = useState('size');
  const [role, setRole] = useState(null);
  const [person, setPerson] = useState(null);
  const [view, setView] = useState(() => { try { return localStorage.getItem(VIEW_KEY) || 'grid'; } catch { return 'grid'; } });
  const switchView = (v) => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch (_) {} };

  const empMap = useMemo(() => Object.fromEntries(employees.map(e => [e._id, e])), [employees]);
  const directsOf = (id) => employees.filter(e => e.reportingManagerId === id).sort((a, b) => fullName(a).localeCompare(fullName(b)));
  const q = search.trim().toLowerCase();
  const matches = (e) => !q || `${fullName(e)} ${e.designation || ''} ${e.department || ''} ${e.employeeId || ''}`.toLowerCase().includes(q);

  const allDepts = useMemo(() => {
    const m = {};
    employees.forEach(e => { const d = e.department || 'Unassigned'; (m[d] = m[d] || []).push(e); });
    return m;
  }, [employees]);
  const total = employees.length;

  const depts = Object.entries(allDepts)
    .map(([name, people]) => ({ name, people: people.filter(matches), size: people.length }))
    .filter(d => d.people.length > 0)
    .sort((a, b) => sort === 'size' ? b.size - a.size || a.name.localeCompare(b.name) : a.name.localeCompare(b.name));

  useEffect(() => {
    if (selected || !employees.length) return;
    const names = Object.keys(allDepts);
    setSelected(defaultDept && names.includes(defaultDept) ? defaultDept : [...names].sort((a, b) => allDepts[b].length - allDepts[a].length)[0]);
  }, [employees, allDepts, defaultDept, selected]);

  const active = depts.find(d => d.name === selected) || depts[0] || null;
  useEffect(() => { setRole(null); }, [active?.name]);

  // ↑ / ↓ move through departments when not typing.
  useEffect(() => {
    const onKey = (e) => {
      if (person || /input|textarea|select/i.test(e.target.tagName)) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const i = depts.findIndex(d => d.name === active?.name);
      const n = depts[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (n) { e.preventDefault(); setSelected(n.name); document.getElementById(`dv-${n.name}`)?.scrollIntoView({ block: 'nearest' }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const overview = useMemo(() => {
    if (!active) return null;
    const all = allDepts[active.name] || [];
    const ids = new Set(all.map(e => e._id));
    const head = all
      .filter(e => !e.reportingManagerId || !ids.has(e.reportingManagerId))
      .map(e => ({ e, n: all.filter(x => x.reportingManagerId === e._id).length }))
      .sort((a, b) => b.n - a.n)[0];
    const counts = {};
    all.forEach(e => { const r = baseRole(e.designation); counts[r] = (counts[r] || 0) + 1; });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    const roles = sorted.slice(0, 5).map(([name, n], i) => ({ name, n, color: ROLE_COLORS[i] }));
    const rest = sorted.slice(5);
    if (rest.length) roles.push({ name: 'Other roles', n: rest.reduce((s, [, n]) => s + n, 0), color: ROLE_COLORS[5], other: true, members: new Set(rest.map(([r]) => r)) });
    return { all, head: head && head.n > 0 ? head : null, roles, roleTotal: sorted.length };
  }, [active, allDepts]);

  const roleFilter = (e) => !role || (role.other ? role.members.has(baseRole(e.designation)) : baseRole(e.designation) === role.name);
  const headId = overview?.head?.e._id;
  const members = (active?.people || []).filter(roleFilter)
    .sort((a, b) => (a._id === headId ? -1 : b._id === headId ? 1 : fullName(a).localeCompare(fullName(b))));

  const largest = Object.entries(allDepts).sort((a, b) => b[1].length - a[1].length)[0];
  const maxSize = Math.max(1, ...Object.values(allDepts).map(p => p.length));
  const managerName = (e) => { const m = empMap[e.reportingManagerId]; return m ? fullName(m) : null; };
  const [hb, hf] = active ? tintOf(active.name) : ['#ecebf6', '#2a2260'];

  return (
    <Page>
      {person && <PersonPanel person={person} empMap={empMap} directsOf={directsOf} onOpen={setPerson} onClose={() => setPerson(null)} />}

      {/* ── Header with the org numbers built in ──────────────────────────── */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto min-w-0">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Departments</h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-[12.5px] text-[#6b6b7b]">
            {loading ? <span>Loading the organisation…</span> : (
              <>
                <span><b className="font-semibold text-[#17113d]">{Object.keys(allDepts).length}</b> departments</span>
                <span className="w-1 h-1 rounded-full bg-[#c4c4cf]" />
                <span><b className="font-semibold text-[#17113d]">{total}</b> people</span>
                <span className="w-1 h-1 rounded-full bg-[#c4c4cf]" />
                <span>Average team <b className="font-semibold text-[#17113d]">{Object.keys(allDepts).length ? Math.round(total / Object.keys(allDepts).length) : 0}</b></span>
                {largest && <><span className="w-1 h-1 rounded-full bg-[#c4c4cf]" /><span>Largest <b className="font-semibold text-[#17113d]">{largest[0]}</b> ({largest[1].length})</span></>}
              </>
            )}
          </div>
        </div>
        <div className="relative w-80 max-w-full">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search people, roles, departments…"
            className="h-10 w-full pl-8 pr-8 rounded-xl bg-white border border-[#e6e6ee] text-[13px] outline-none focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10 transition" />
          {search && <button onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md hover:bg-[#f4f4f8] flex items-center justify-center text-[#9a9aa8]"><X size={13} /></button>}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] gap-5 items-start">
        {/* ── Department rail ─────────────────────────────────────────────── */}
        <aside className="pro-card overflow-hidden lg:sticky lg:top-4">
          <div className="px-4 py-3 flex items-center justify-between border-b border-[#efeff4]">
            <h2 className="text-[13px] font-semibold text-[#17113d]">{q ? `${depts.length} matching` : 'All departments'}</h2>
            <div className="inline-flex rounded-lg bg-[#f1f1f6] p-0.5">
              <button onClick={() => setSort('size')} title="Largest first" aria-pressed={sort === 'size'} className={`w-7 h-7 rounded-md flex items-center justify-center ${sort === 'size' ? 'bg-white text-[#2a2260] shadow-sm' : 'text-[#8a8a98]'}`}><ArrowDownWideNarrow size={14} /></button>
              <button onClick={() => setSort('az')} title="A–Z" aria-pressed={sort === 'az'} className={`w-7 h-7 rounded-md flex items-center justify-center ${sort === 'az' ? 'bg-white text-[#2a2260] shadow-sm' : 'text-[#8a8a98]'}`}><ArrowDownAZ size={14} /></button>
            </div>
          </div>
          {loading ? (
            <div className="p-3 space-y-2">{[0, 1, 2, 3, 4].map(i => <div key={i} className="h-11 rounded-lg bg-[#f4f4f8] animate-pulse" />)}</div>
          ) : depts.length === 0 ? (
            <p className="p-6 text-center text-[12.5px] text-[#8a8a98]">Nothing matches “{search.trim()}”.</p>
          ) : (
            <ul className="p-1.5 max-h-[calc(100vh-260px)] min-h-[200px] overflow-y-auto">
              {depts.map(d => {
                const on = active?.name === d.name;
                const [bg, fg] = tintOf(d.name);
                return (
                  <li key={d.name} id={`dv-${d.name}`}>
                    <button onClick={() => setSelected(d.name)} aria-current={on} className={`dv-dept w-full text-left ${on ? 'is-on' : ''}`}>
                      <span className="w-8 h-8 rounded-lg flex items-center justify-center text-[11px] font-bold flex-shrink-0" style={{ background: bg, color: fg }}>{initials(d.name)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className={`text-[13px] truncate ${on ? 'font-semibold text-[#2a2260]' : 'font-medium text-[#17113d]'}`}>{d.name}</span>
                          <span className={`dv-count ${on ? 'is-on' : ''}`}>{q ? `${d.people.length}/${d.size}` : d.size}</span>
                        </span>
                        <span className="dv-share mt-1.5 block"><span style={{ width: `${Math.max(4, (d.size / maxSize) * 100)}%` }} /></span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="px-4 py-2.5 border-t border-[#efeff4] text-[11px] text-[#9a9aa8] hidden lg:block">Tip: use ↑ ↓ to move between departments</p>
        </aside>

        {/* ── Selected department ──────────────────────────────────────────── */}
        <div className="space-y-4 min-w-0">
          {active && overview && (
            <section className="pro-card p-5">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-4">
                <div className="flex items-center gap-3.5 min-w-0 mr-auto">
                  <span className="w-11 h-11 rounded-xl flex items-center justify-center text-[14px] font-bold flex-shrink-0" style={{ background: hb, color: hf }}>{initials(active.name)}</span>
                  <div className="min-w-0">
                    <h2 className="text-[18px] font-semibold text-[#17113d] truncate">{active.name}</h2>
                    <p className="text-[12.5px] text-[#8a8a98]">{active.size} {active.size === 1 ? 'person' : 'people'} · {overview.roleTotal} {overview.roleTotal === 1 ? 'role' : 'roles'} · {total ? Math.round((active.size / total) * 100) : 0}% of the organisation</p>
                  </div>
                </div>
                {overview.head && (
                  <button onClick={() => setPerson(overview.head.e)} className="dv-head">
                    <Avatar first={overview.head.e.firstName} last={overview.head.e.lastName} photo={overview.head.e.photoUrl} size={36} />
                    <span className="min-w-0 text-left">
                      <span className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[.08em] text-[#8a8a98]"><BadgeCheck size={12} className="text-[#2a2260]" /> Department head</span>
                      <span className="block text-[13px] font-semibold text-[#17113d] truncate max-w-[260px]">{fullName(overview.head.e)}</span>
                      <span className="block text-[11.5px] text-[#8a8a98] truncate max-w-[260px]">{overview.head.e.designation} · {overview.head.n} {overview.head.n === 1 ? 'report' : 'reports'}</span>
                    </span>
                  </button>
                )}
              </div>

              <div className="mt-5">
                <div className="flex items-center justify-between">
                  <p className="pro-label">Role mix</p>
                  {role && <button onClick={() => setRole(null)} className="text-[12px] font-semibold text-[#2a2260] hover:underline inline-flex items-center gap-1"><X size={12} /> Clear filter</button>}
                </div>
                <div className="dv-mix mt-2.5">
                  {overview.roles.map(r => <span key={r.name} title={`${r.name} · ${r.n}`} style={{ width: `${(r.n / overview.all.length) * 100}%`, background: r.color, opacity: role && role.name !== r.name ? .2 : 1 }} />)}
                </div>
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {overview.roles.map(r => {
                    const on = role?.name === r.name;
                    return (
                      <button key={r.name} onClick={() => setRole(on ? null : r)} aria-pressed={on} className={`dv-role ${on ? 'is-on' : ''}`}>
                        <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: r.color }} />
                        <span className="truncate max-w-[220px]">{r.name}</span>
                        <span className="tabular-nums text-[#9a9aa8]">{r.n}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* Members */}
          <section className="pro-card overflow-hidden">
            <div className="px-5 py-3.5 flex flex-wrap items-center gap-3 border-b border-[#efeff4]">
              <div className="mr-auto min-w-0 flex items-baseline gap-2">
                <h2 className="text-[15px] font-semibold text-[#17113d]">Members</h2>
                <span className="text-[12.5px] text-[#8a8a98]">{loading ? '…' : `${members.length}${role ? ` · ${role.name}` : ''}${q ? ` · matching “${search.trim()}”` : ''}`}</span>
              </div>
              <div className="inline-flex rounded-lg bg-[#f1f1f6] p-0.5">
                {[['grid', LayoutGrid, 'Cards'], ['list', List, 'Table'], ['tree', GitBranch, 'Structure']].map(([v, I, l]) => (
                  <button key={v} onClick={() => switchView(v)} aria-pressed={view === v} className={`h-8 px-2.5 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 ${view === v ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}><I size={14} /> {l}</button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="p-4 grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-3">{[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="h-[76px] rounded-xl bg-[#f4f4f8] animate-pulse" />)}</div>
            ) : members.length === 0 ? (
              <div className="text-center py-12 px-6">
                <UserRound size={28} className="mx-auto text-[#c4c4cf]" />
                <p className="text-[14px] font-semibold text-[#17113d] mt-2">No one here</p>
                <p className="text-[12.5px] text-[#8a8a98] mt-1">Try another department or clear the search.</p>
              </div>
            ) : view === 'tree' ? (
              <Structure people={members} onOpen={setPerson} headId={headId} />
            ) : view === 'grid' ? (
              <div className="p-4 grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-3">
                {members.map(e => {
                  const mgr = managerName(e);
                  return (
                    <div key={e._id} role="button" tabIndex={0} onClick={() => setPerson(e)} onKeyDown={ev => ev.key === 'Enter' && setPerson(e)} className="dv-person group">
                      <Avatar first={e.firstName} last={e.lastName} photo={e.photoUrl} size={42} />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[13.5px] font-semibold text-[#17113d] truncate">{fullName(e)}</span>
                          {e._id === headId && <span className="pro-tag">Head</span>}
                        </p>
                        <p className="text-[12px] text-[#6b6b7b] truncate" title={e.designation}>{e.designation || 'Employee'}</p>
                        <p className="text-[11.5px] text-[#9a9aa8] truncate mt-0.5" title={mgr ? `Reports to ${mgr}` : ''}>{mgr ? `↳ ${mgr}` : e.employeeId || ''}</p>
                      </div>
                      <div className="dv-quick" onClick={ev => ev.stopPropagation()}>
                        <button onClick={() => navigate(`/chat?user=${e._id}`)} className="pro-icon !w-7 !h-7" title="Message"><MessageCircle size={13} /></button>
                        {e.email && <a href={`mailto:${e.email}`} className="pro-icon !w-7 !h-7" title={e.email}><Mail size={13} /></a>}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                <div className="dv-row pro-head hidden md:grid !border-t-0">
                  <span>Employee</span><span>Role</span><span>Reports to</span><span className="text-right">Actions</span>
                </div>
                <ul>
                  {members.map(e => (
                    <li key={e._id} className="dv-row pro-item cursor-pointer" onClick={() => setPerson(e)}>
                      <span className="flex items-center gap-3 min-w-0">
                        <Avatar first={e.firstName} last={e.lastName} photo={e.photoUrl} size={34} />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5">
                            <span className="text-[13.5px] font-semibold text-[#17113d] truncate">{fullName(e)}</span>
                            {e._id === headId && <span className="pro-tag">Head</span>}
                          </span>
                          <span className="block text-[12px] text-[#8a8a98] truncate">{e.employeeId ? <span className="font-mono">{e.employeeId}</span> : e.email || '—'}</span>
                        </span>
                      </span>
                      <span className="text-[13px] text-[#17113d] truncate" title={e.designation}>{e.designation || 'Employee'}</span>
                      <span className="text-[13px] text-[#6b6b7b] truncate">{managerName(e) || '—'}</span>
                      <span className="flex items-center gap-1.5 md:justify-end" onClick={ev => ev.stopPropagation()}>
                        <button onClick={() => navigate(`/chat?user=${e._id}`)} className="pro-icon" title="Message"><MessageCircle size={14} /></button>
                        {e.email && <a href={`mailto:${e.email}`} className="pro-icon" title={e.email}><Mail size={14} /></a>}
                        <button onClick={() => navigate(`/employees/${e._id}`)} className="pro-icon" title="Full profile"><Eye size={14} /></button>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      </div>
    </Page>
  );
}
