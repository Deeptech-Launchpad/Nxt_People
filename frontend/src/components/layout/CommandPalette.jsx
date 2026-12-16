import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Search, CalendarDays, Fingerprint, LogOut, Home, Clock, Briefcase, Gift, Receipt, FileCheck, Plane, Upload,
  Wallet, CheckSquare, Users, Network, Megaphone, Cake, CalendarCheck, MapPin, BarChart3, Settings, Play,
  UserPlus, UserRound, FileText, ArrowRight, CornerDownLeft, Sparkles, History, X, Command, Zap, Compass,
  Stethoscope, Car, Tablet, ShieldCheck, HeartPulse, KeyRound,
} from 'lucide-react';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { useAttendance } from '../../context/AttendanceContext';
import { isApprover, isFullAccess } from '../../utils/roles';

/* ─────────────────────────────────────────────────────────────────────────
 *  CommandPalette — Ctrl/⌘ + K from anywhere.
 *
 *  Type what you want to do, not where it lives: "apply leave", "check in",
 *  "payslip", a colleague's name. Actions run straight away; pages open; a
 *  person opens their profile. Arrow keys move, Enter runs, Esc closes.
 *  Anything the role cannot use is simply not offered.
 * ──────────────────────────────────────────────────────────────────────── */

const fuzzy = (text, q) => {
  const t = text.toLowerCase(), s = q.toLowerCase().trim();
  if (!s) return 1;
  if (t.includes(s)) return 3 + (t.startsWith(s) ? 2 : 0);
  // every word of the query appears somewhere
  return s.split(/\s+/).every(w => t.includes(w)) ? 2 : 0;
};

/* Bold the part of a label that matches what was typed. */
function Mark({ text, q }) {
  const s = q.trim();
  if (!s) return text;
  const i = text.toLowerCase().indexOf(s.toLowerCase());
  if (i < 0) return text;
  return <>{text.slice(0, i)}<mark className="cmdk-mark">{text.slice(i, i + s.length)}</mark>{text.slice(i + s.length)}</>;
}
const RECENT_KEY = 'nx-cmdk-recent';
const readRecent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } };
const SUGGEST = ['apply leave', 'payslip', 'holidays', 'regularize', 'wfh'];

export default function CommandPalette() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const att = useAttendance();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const [people, setPeople] = useState([]);
  const [loadingPeople, setLoadingPeople] = useState(false);
  const [recent, setRecent] = useState(readRecent);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  // open / close
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(o => !o); }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('nx-cmdk', onOpen);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('nx-cmdk', onOpen); };
  }, []);
  useEffect(() => { if (open) { setQ(''); setIdx(0); setTimeout(() => inputRef.current?.focus(), 30); } }, [open]);

  // people, as you type
  useEffect(() => {
    const s = q.trim();
    if (!open || s.length < 2) { setPeople([]); setLoadingPeople(false); return; }
    setLoadingPeople(true);
    const t = setTimeout(() => {
      api.get(`/employees?search=${encodeURIComponent(s)}&status=active&limit=5`)
        .then(r => setPeople(r.data.data || [])).catch(() => setPeople([])).finally(() => setLoadingPeople(false));
    }, 180);
    return () => clearTimeout(t);
  }, [q, open]);

  const approver = isApprover(user);
  const admin = isFullAccess(user);
  // Narrower than approver — team_incharge carries no /reports route (see
  // App.jsx), so offering it here was a dead end that bounced back to Home.
  const canReports = ['admin', 'director', 'hr_admin', 'manager'].includes(user?.role);
  const checkedIn = att?.isCheckedIn;

  const ACTIONS = useMemo(() => [
    !checkedIn && !att?.isCheckedOut && { id: 'ci', label: 'Check in now', hint: 'Start your day', icon: Fingerprint, tint: '#2f8f4e', keys: 'check in punch attendance start', run: async () => { try { await att.checkIn(); } catch (_) {} } },
    checkedIn && { id: 'co', label: 'Check out', hint: 'End your day', icon: LogOut, tint: '#2a2260', keys: 'check out punch end', run: async () => { try { await att.checkOut(); } catch (_) {} } },
    { id: 'leave', label: 'Apply leave', hint: 'Take time off', icon: CalendarDays, tint: '#2a2260', keys: 'apply leave holiday off vacation sick casual', to: '/leave-tracker/requests?apply=1' },
    { id: 'wfh', label: 'Request work from home', hint: 'WFH request', icon: Home, tint: '#1b7fa6', keys: 'wfh work from home remote', to: '/wfh' },
    { id: 'reg', label: 'Regularize attendance', hint: 'Fix a missed punch', icon: Clock, tint: '#a06a0a', keys: 'regularize regularization missed punch correct attendance', to: '/attendance/regularization' },
    { id: 'od', label: 'Apply on duty', hint: 'Client visit or field work', icon: Briefcase, tint: '#1b7fa6', keys: 'on duty client visit field', to: '/attendance/on-duty' },
    { id: 'co2', label: 'Claim comp-off', hint: 'Worked a weekend or holiday', icon: Gift, tint: '#b84a4a', keys: 'comp off compensatory weekend worked', to: '/leave-tracker/comp-off' },
    { id: 'claim', label: 'New expense claim', hint: 'Get money back', icon: Receipt, tint: '#6b4ba8', keys: 'claim expense reimbursement bill receipt', to: '/more-services/compensation' },
    { id: 'letter', label: 'Request an HR letter', hint: 'Salary certificate, address proof…', icon: FileCheck, tint: '#2a2260', keys: 'letter certificate salary certificate address proof experience noc', to: '/more-services/hr-letters' },
    { id: 'trip', label: 'Plan a trip', hint: 'Travel request', icon: Plane, tint: '#1b7fa6', keys: 'travel trip flight', to: '/more-services/travel' },
    { id: 'doc', label: 'Upload a document', hint: 'ID, address proof, certificates', icon: Upload, tint: '#2f8f4e', keys: 'upload document file id proof aadhaar pan', to: '/more-services/files' },
    { id: 'pay', label: 'View my payslip', hint: 'Latest month and history', icon: Wallet, tint: '#2f8f4e', keys: 'payslip salary pay slip ctc', to: '/payroll/my' },
    approver && { id: 'appr', label: 'Review approvals', hint: 'Requests waiting for you', icon: CheckSquare, tint: '#a06a0a', keys: 'approve approvals pending requests review', to: '/team/approvals' },
    admin && { id: 'run', label: 'Run payroll', hint: 'Generate this month', icon: Play, tint: '#2a2260', keys: 'run payroll salary process', to: '/payroll/run' },
    { id: 'fb', label: 'Give feedback on this page', hint: 'Tell us what is hard or missing', icon: Sparkles, tint: '#2f8f4e', keys: 'feedback suggestion complain idea problem', run: () => window.dispatchEvent(new Event('nx-feedback')) },
    { id: 'pin', label: 'Set my tablet PIN', hint: 'Check in at the office entrance tablet', icon: KeyRound, tint: '#2a2260', keys: 'tablet kiosk pin entrance door check in code', to: '/profile' },
    { id: 'mood', label: 'Weekly wellbeing check-in', hint: 'How are you this week?', icon: HeartPulse, tint: '#b84a4a', keys: 'wellbeing mood check in feeling counselling stress mental health', to: '/benefits' },
    { id: 'hc', label: 'Book a health check-up', hint: 'Yearly check-up', icon: Stethoscope, tint: '#2f8f4e', keys: 'health checkup check-up medical doctor', to: '/benefits' },
    { id: 'cab', label: 'Request a night cab', hint: 'Night-shift pickup or drop', icon: Car, tint: '#1b7fa6', keys: 'cab taxi night shift pickup drop transport', to: '/benefits' },
    admin && { id: 'emp', label: 'Add an employee', hint: 'New joiner', icon: UserPlus, tint: '#2f8f4e', keys: 'add employee new joiner hire onboard', to: '/employees' },
  ].filter(Boolean), [checkedIn, att, approver, admin]);

  const PAGES = useMemo(() => [
    { label: 'Home', icon: Sparkles, to: '/', keys: 'home dashboard overview' },
    { label: 'My attendance', icon: CalendarCheck, to: '/attendance/my', keys: 'attendance days hours timeline' },
    { label: 'Leave summary', icon: CalendarDays, to: '/leave-tracker/summary', keys: 'leave balance summary' },
    { label: 'My requests', icon: FileText, to: '/requests', keys: 'requests status inbox track leave claim letter travel wfh' },
    { label: 'Holidays', icon: CalendarDays, to: '/leave-tracker/holidays', keys: 'holidays festival calendar' },
    { label: 'My calendar', icon: CalendarDays, to: '/calendar', keys: 'calendar month' },
    { label: 'Location history', icon: MapPin, to: '/attendance/location', keys: 'location map gps' },
    { label: 'Directory', icon: Users, to: '/directory', keys: 'directory people colleagues' },
    { label: 'Org chart', icon: Network, to: '/org-chart', keys: 'org chart hierarchy reporting tree' },
    { label: 'My team', icon: Users, to: '/team-space', keys: 'team members' },
    { label: 'Announcements', icon: Megaphone, to: '/announcements', keys: 'announcements news' },
    { label: 'Birthdays', icon: Cake, to: '/birthdays', keys: 'birthday' },
    { label: 'Policies', icon: FileText, to: '/policies', keys: 'policy rules' },
    { label: 'Benefits & wellbeing', icon: ShieldCheck, to: '/benefits', keys: 'benefits insurance health dependants counselling flexible plan cab wellbeing' },
    { label: 'My profile', icon: UserRound, to: '/profile', keys: 'profile me photo details' },
    approver && { label: 'Reportees', icon: Users, to: '/team/reportees', keys: 'reportees team' },
    approver && { label: 'Team calendar', icon: CalendarDays, to: '/team/calendar', keys: 'team calendar who is off leave planner' },
    canReports && { label: 'Reports', icon: BarChart3, to: '/reports', keys: 'reports analytics' },
    admin && { label: 'Employees', icon: Users, to: '/employees', keys: 'employees staff list' },
    admin && { label: 'Operations', icon: Briefcase, to: '/more-services/operations', keys: 'operations admin' },
    admin && { label: 'Settings', icon: Settings, to: '/settings', keys: 'settings configure' },
    approver && { label: 'Project hours vs attendance', icon: Clock, to: '/time-tracker/project-hours', keys: 'project hours time logged attendance utilisation' },
    admin && { label: 'People insights', icon: BarChart3, to: '/reports/insights', keys: 'insights people dashboard alerts leaving risk ask question build report custom' },
    admin && { label: 'Headcount plan', icon: Users, to: '/headcount', keys: 'headcount plan department hiring planned strength' },
    admin && { label: 'PF return (ECR)', icon: FileText, to: '/payroll/pf-ecr', keys: 'pf ecr epf provident fund return challan uan epfo' },
    admin && { label: 'Increment planning', icon: Wallet, to: '/payroll/increment-planning', keys: 'increment planning appraisal hike budget revision' },
    admin && { label: 'Selfie & tablet check-in settings', icon: Tablet, to: '/settings/service/attendance', keys: 'selfie photo kiosk tablet entrance methods attendance settings pin' },
    admin && { label: 'User feedback & usage', icon: BarChart3, to: '/insights', keys: 'feedback usage insights analytics ux' },
  ].filter(Boolean), [approver, admin, canReports]);

  const groups = useMemo(() => {
    const score = (it) => fuzzy(`${it.label} ${it.hint || ''} ${it.keys || ''}`, q);
    const a = ACTIONS.map(x => ({ ...x, s: score(x) })).filter(x => x.s > 0).sort((x, y) => y.s - x.s).slice(0, q ? 6 : 8);
    const p = q ? PAGES.map(x => ({ ...x, s: score(x) })).filter(x => x.s > 0).sort((x, y) => y.s - x.s).slice(0, 5) : PAGES.slice(0, 4);
    const ppl = people.map(e => ({ id: `p-${e._id}`, person: e, label: `${e.firstName} ${e.lastName}`, hint: [e.designation, e.department].filter(Boolean).join(' · '), to: `/employees/${e._id}` }));
    const all = [...ACTIONS, ...PAGES];
    const rec = !q ? recent.map(r => all.find(x => (x.id || x.label) === r)).filter(Boolean).slice(0, 3).map(x => ({ ...x, recent: true })) : [];
    return [
      rec.length && { title: 'Recent', icon: History, items: rec },
      a.length && { title: q ? 'Actions' : 'Quick actions', icon: Zap, items: a },
      ppl.length && { title: 'People', icon: Users, items: ppl },
      p.length && { title: q ? 'Pages' : 'Jump to', icon: Compass, items: p },
    ].filter(Boolean);
  }, [ACTIONS, PAGES, people, q, recent]);
  const flat = groups.flatMap(g => g.items);

  useEffect(() => { setIdx(0); }, [q, people.length]);
  useEffect(() => { listRef.current?.querySelector(`[data-i="${idx}"]`)?.scrollIntoView({ block: 'nearest' }); }, [idx]);

  const run = (it) => {
    if (!it) return;
    setOpen(false);
    if (!it.person) {
      const key = it.id || it.label;
      const next = [key, ...recent.filter(k => k !== key)].slice(0, 5);
      setRecent(next); try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* private mode */ }
    }
    if (it.run) it.run(); else if (it.to) navigate(it.to);
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx(i => Math.min(flat.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx(i => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(flat[idx]); }
    else if (e.key === 'Escape') setOpen(false);
  };

  if (!open) return null;
  const cur = flat[idx];
  const CurIcon = cur?.icon;
  let n = -1;
  return createPortal(
    <div className="cmdk-scrim" onMouseDown={() => setOpen(false)}>
      <div className="cmdk-panel" onMouseDown={e => e.stopPropagation()} role="dialog" aria-label="Search">
        <div className="cmdk-bar">
          <span className="cmdk-bar-ico">{loadingPeople ? <span className="cmdk-spin" /> : <Search size={18} />}</span>
          <input ref={inputRef} value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKeyDown}
            placeholder="Search actions, pages or people…" aria-label="Search actions, pages or people"
            className="cmdk-input" />
          {q
            ? <button onClick={() => { setQ(''); inputRef.current?.focus(); }} className="cmdk-clear" aria-label="Clear"><X size={14} /></button>
            : <kbd className="cmdk-kbd">Esc</kbd>}
        </div>
        {!q && (
          <div className="cmdk-chips">
            <span>Try</span>
            {SUGGEST.map(t => <button key={t} onClick={() => { setQ(t); inputRef.current?.focus(); }}>{t}</button>)}
          </div>
        )}
        <div className="cmdk-body">
          <div ref={listRef} className="cmdk-list">
            {flat.length === 0 ? (
              <div className="cmdk-empty">
                <span><Search size={20} /></span>
                <b>No results for “{q}”</b>
                <small>Try a different word, like “leave” or a colleague’s name.</small>
              </div>
            ) : groups.map(g => (
              <div key={g.title} className="cmdk-group">
                <p className="cmdk-group-t"><g.icon size={11} />{g.title}</p>
                {g.items.map(it => {
                  n += 1;
                  const i = n, on = i === idx;
                  const Icon = it.icon;
                  return (
                    <button key={`${g.title}-${it.id || it.label}`} data-i={i} onMouseEnter={() => setIdx(i)} onClick={() => run(it)}
                      className={`cmdk-item ${on ? 'is-on' : ''}`} style={{ animationDelay: `${Math.min(i, 10) * 22}ms`, '--tint': it.tint || '#2a2260' }}>
                      {it.person ? (
                        <span className="cmdk-av">{it.person.firstName?.[0]}{it.person.lastName?.[0]}</span>
                      ) : (
                        <span className="cmdk-ico"><Icon size={16} /></span>
                      )}
                      <span className="flex-1 min-w-0">
                        <span className="cmdk-label"><Mark text={it.label} q={q} /></span>
                        {it.hint && <span className="cmdk-hint">{it.hint}</span>}
                      </span>
                      <span className="cmdk-go">{on ? <CornerDownLeft size={13} /> : <ArrowRight size={13} />}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <aside className="cmdk-preview" key={cur ? (cur.id || cur.label) : 'none'} aria-hidden="true">
            {cur && (
              <>
                {cur.person
                  ? <span className="cmdk-pv-av">{cur.person.firstName?.[0]}{cur.person.lastName?.[0]}</span>
                  : <span className="cmdk-pv-ico" style={{ '--tint': cur.tint || '#2a2260' }}>{CurIcon && <CurIcon size={26} />}</span>}
                <b>{cur.label}</b>
                {cur.hint && <small>{cur.hint}</small>}
                <span className="cmdk-pv-type">{cur.person ? 'Open profile' : cur.run ? 'Runs right away' : 'Opens page'}</span>
                <span className="cmdk-pv-enter"><CornerDownLeft size={12} /> Press Enter</span>
              </>
            )}
          </aside>
        </div>
        <div className="cmdk-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>Enter</kbd> select</span>
          <span><kbd>Esc</kbd> close</span>
          <span className="ml-auto flex items-center gap-1"><Command size={11} /> <kbd>Ctrl</kbd><kbd>K</kbd> from anywhere</span>
        </div>
      </div>
    </div>,
    document.body
  );
}
