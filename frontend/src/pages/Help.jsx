/**
 * Help — the Help Center.
 *
 * Search-first, in the app's clean palette: one search box answers across
 * every topic (press "/" to jump to it), popular questions sit under it, a
 * topic rail on the left picks what the right side shows, each answer has a
 * "Take me there" link to the screen it describes, and a "Still need help?"
 * panel closes the loop.
 */
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronDown, Search, X, Clock, Calendar, CheckCircle, Users, FileText, BarChart2, Settings,
  ArrowRight, MessageCircle, ThumbsUp, ThumbsDown, LifeBuoy, Sparkles, BookOpen,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import SupportTickets from '../components/help/SupportTickets';
import '../components/celebrate/celebrate.css';

const MANAGER_ROLES = ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'];

const SECTIONS = [
  { key: 'attendance', icon: Clock, tint: ['#ecebf6', '#2a2260'], title: 'Attendance', blurb: 'Check in, check out, fix missed days', items: [
    { q: 'How do I check in?', a: 'Go to Home → My Space → click "Check In". Your location may be requested. Once checked in, your live timer starts.', to: '/attendance/checkin' },
    { q: 'How do I check out?', a: 'Click "Check Out" on the Home / Dashboard page or Attendance page. Your total hours are saved automatically.', to: '/attendance/checkin' },
    { q: 'What is regularization?', a: 'If you forgot to check in or out on a past date, go to Attendance → Regularization and submit a request with the correct times. Your manager will approve it.', to: '/attendance/regularization' },
    { q: 'Can I see past attendance?', a: 'Yes. Go to Attendance → My Attendance to see daily records, working hours, and status (Present / Half-day / Absent / Late).', to: '/attendance/my' },
  ] },
  { key: 'leave', icon: Calendar, tint: ['#e8f5ec', '#2f8f4e'], title: 'Leave Tracker', blurb: 'Apply, cancel, WFH and comp-off', items: [
    { q: 'How do I apply for leave?', a: 'Go to Leave Tracker → Leave Summary → click "Apply Leave". Choose the leave type, select dates, add a reason, and submit.', to: '/leave-tracker/summary' },
    { q: 'What leave types are available?', a: 'Casual Leave, Comp-Off, Permission (hourly), and Unpaid Leave. Balances are shown on the Leave Summary page.', to: '/leave-tracker/balance' },
    { q: 'How do I apply for Work From Home (WFH)?', a: 'Go to Leave Tracker → (WFH section) or use Quick Actions in the top bar. Select the date, add a reason, and submit.', to: '/leave-tracker/summary' },
    { q: 'What is Comp-Off?', a: 'Compensatory Off is earned when you work on a weekend or holiday. Go to Leave Tracker → Comp-Off, click "Apply Comp-Off", enter the worked date and the comp-off date you want.', to: '/leave-tracker/comp-off' },
    { q: 'How do I cancel a leave?', a: 'Go to Leave Tracker → Leave Summary, find your leave in the list, and click Cancel. Pending leaves can be cancelled; approved leaves require manager action.', to: '/leave-tracker/requests' },
  ] },
  { key: 'approvals', icon: CheckCircle, tint: ['#fdf1d8', '#a06a0a'], title: 'Approvals', blurb: 'Review your team\'s requests', manager: true, items: [
    { q: 'Where do I see pending approvals?', a: 'Go to Home → Team → Approvals. You will see tabs for Leaves, Permissions, Regularizations, WFH, Comp-Off, and Timesheets.', to: '/approvals' },
    { q: 'How do I approve or reject a request?', a: 'On the Approvals page, find the pending request and click Approve or Reject. You can add a comment when rejecting.', to: '/approvals' },
    { q: 'Can I open a specific request from a notification?', a: 'Yes. Click the notification in the bell menu — it will navigate directly to the Approvals page and open that specific request.' },
  ] },
  { key: 'team', icon: Users, tint: ['#f4eefb', '#6b4ba8'], title: 'Team & Organization', blurb: 'Colleagues, org chart, directory', items: [
    { q: 'How do I see my team members?', a: 'Go to People → My Team. Admins and Business Unit Heads see the full organization. Managers see their reporting chain. Regular employees see peers sharing the same manager.', to: '/team/peers' },
    { q: 'How do I view the org chart?', a: 'Go to People → Org Chart to see the full organizational hierarchy.', to: '/org-chart' },
    { q: 'How do I find a colleague\'s contact?', a: 'Go to People → Directory and search by name, department, or designation.', to: '/directory' },
  ] },
  { key: 'docs', icon: FileText, tint: ['#e6f0fc', '#2f6fc0'], title: 'Documents & Files', blurb: 'Upload papers, request letters', items: [
    { q: 'Where can I upload or download documents?', a: 'Go to Services → Files. You can upload personal documents (ID proof, offer letter, certificates) and download what HR shares with you.', to: '/more-services/files' },
    { q: 'How do I get HR letters?', a: 'Go to Services → HR Letters and request the letter type you need. HR will approve and upload it.', to: '/more-services/hr-letters' },
  ] },
  { key: 'reports', icon: BarChart2, tint: ['#fdeeee', '#b84a4a'], title: 'Reports', blurb: 'Attendance and payroll data', manager: true, items: [
    { q: 'How do I access attendance reports?', a: 'Go to Reports → Attendance. You can filter by date range, employee, and department, then export.', to: '/reports/attendance' },
    { q: 'How do I run payroll?', a: 'Go to Reports → Payroll. Ensure attendance data is complete for the month before running payroll.', to: '/reports' },
  ] },
  { key: 'profile', icon: Settings, tint: ['#f1f1f6', '#4a4a5a'], title: 'Profile & Settings', blurb: 'Photo, dark mode, sessions', items: [
    { q: 'How do I update my profile photo?', a: 'Click your avatar in the top-right corner → My Profile → click the photo to upload a new one.', to: '/profile' },
    { q: 'How do I change dark mode?', a: 'Click the moon/sun icon in the bottom bar (bottom-right area of the screen) to toggle dark mode.' },
    { q: 'How do I sign out from all devices?', a: 'Click your avatar → Sign out from all devices. This revokes all active sessions including mobile browsers.' },
  ] },
];
const POPULAR = ['How do I apply for leave?', 'What is regularization?', 'How do I check in?', 'How do I get HR letters?'];

/* Highlight the search term inside a string. */
function Mark({ text, q }) {
  if (!q) return text;
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return text;
  return <>{text.slice(0, i)}<mark className="hc-mark">{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

function Answer({ item, q, open, onToggle, sectionTitle }) {
  const navigate = useNavigate();
  const [vote, setVote] = useState(null);
  return (
    <div className={`hc-item ${open ? 'is-open' : ''}`}>
      <button onClick={onToggle} aria-expanded={open} className="w-full flex items-center gap-3 px-5 py-4 text-left">
        <span className="flex-1 min-w-0">
          {sectionTitle && <span className="block text-[11px] font-semibold uppercase tracking-[.08em] text-[#9a9aa8] mb-0.5">{sectionTitle}</span>}
          <span className="block text-[14px] font-medium text-[#17113d]"><Mark text={item.q} q={q} /></span>
        </span>
        <ChevronDown size={16} className={`text-[#9a9aa8] flex-shrink-0 transition-transform ${open ? 'rotate-180 text-[#2a2260]' : ''}`} />
      </button>
      {open && (
        <div className="px-5 pb-4 -mt-1">
          <p className="text-[13.5px] text-[#4a4a5a] leading-relaxed"><Mark text={item.a} q={q} /></p>
          <div className="flex flex-wrap items-center gap-3 mt-3.5">
            {item.to && <button onClick={() => navigate(item.to)} className="pro-btn is-primary is-sm">Take me there <ArrowRight size={13} /></button>}
            <span className="ml-auto inline-flex items-center gap-1.5 text-[12px] text-[#8a8a98]">
              {vote ? (vote === 'up' ? 'Thanks for the feedback!' : 'Thanks — we\'ll improve this answer.') : <>Was this helpful?
                <button onClick={() => setVote('up')} aria-label="Yes" className="pro-icon !w-7 !h-7"><ThumbsUp size={13} /></button>
                <button onClick={() => setVote('down')} aria-label="No" className="pro-icon !w-7 !h-7"><ThumbsDown size={13} /></button></>}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Help() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth() || {};
  const isManager = MANAGER_ROLES.includes(user?.role);
  const sections = useMemo(() => SECTIONS.filter(s => !s.manager || isManager), [isManager]);
  const [topic, setTopic] = useState(sections[0].key);
  const [open, setOpen] = useState(null);
  const [search, setSearch] = useState('');
  const inputRef = useRef(null);

  // "/" focuses search.
  useEffect(() => {
    const k = (e) => {
      if (e.key === '/' && !/input|textarea|select/i.test(e.target.tagName)) { e.preventDefault(); inputRef.current?.focus(); }
      if (e.key === 'Escape' && document.activeElement === inputRef.current) setSearch('');
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const q = search.trim().toLowerCase();
  const results = q ? sections.flatMap(s => s.items.filter(i => `${i.q} ${i.a}`.toLowerCase().includes(q)).map(i => ({ ...i, section: s }))) : [];
  const current = sections.find(s => s.key === topic) || sections[0];
  const total = sections.reduce((n, s) => n + s.items.length, 0);

  const ask = (question) => {
    const s = sections.find(x => x.items.some(i => i.q === question));
    if (!s) return;
    setSearch('');
    setTopic(s.key);
    setOpen(`${s.key}:${question}`);
  };

  if (searchParams.get('support') === '1') return <SupportTickets onBack={() => navigate('/help')} />;

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      {/* ── Search header ────────────────────────────────────────────────── */}
      <section className="pro-card hc-hero px-6 py-8 md:py-10 text-center">
        <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[.12em] text-[#6b6b7b]"><BookOpen size={13} className="text-[#2a2260]" /> Help Center</span>
        <h1 className="text-[24px] md:text-[28px] font-semibold text-[#17113d] tracking-[-0.01em] mt-2">How can we help you today?</h1>
        <p className="text-[13px] text-[#8a8a98] mt-1">{total} answers across {sections.length} topics</p>
        <div className="relative max-w-[560px] mx-auto mt-5">
          <Search size={17} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
          <input ref={inputRef} value={search} onChange={e => { setSearch(e.target.value); setOpen(null); }} placeholder="Search for leave, check-in, documents…"
            className="h-12 w-full pl-11 pr-20 rounded-2xl bg-white border border-[#e2e2ea] text-[14px] outline-none shadow-[0_8px_24px_-18px_rgba(23,17,61,.45)] focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10 transition" />
          {search
            ? <button onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg hover:bg-[#f4f4f8] flex items-center justify-center text-[#9a9aa8]"><X size={15} /></button>
            : <kbd className="absolute right-3.5 top-1/2 -translate-y-1/2 h-6 px-2 rounded-md border border-[#e2e2ea] bg-[#fafafc] text-[11px] font-semibold text-[#8a8a98] flex items-center">/</kbd>}
        </div>
        <div className="flex flex-wrap justify-center items-center gap-2 mt-4">
          <span className="text-[12px] text-[#9a9aa8] inline-flex items-center gap-1"><Sparkles size={12} /> Popular:</span>
          {POPULAR.filter(p => sections.some(s => s.items.some(i => i.q === p))).map(p => (
            <button key={p} onClick={() => ask(p)} className="hc-chip">{p}</button>
          ))}
        </div>
      </section>

      {/* ── Body ─────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] gap-5 items-start">
        {/* Topic rail */}
        <aside className="pro-card overflow-hidden lg:sticky lg:top-4">
          <p className="pro-label px-5 pt-4 pb-2">Topics</p>
          <ul className="px-2 pb-2">
            {sections.map(s => {
              const on = !q && topic === s.key;
              return (
                <li key={s.key}>
                  <button onClick={() => { setSearch(''); setTopic(s.key); setOpen(null); }} aria-current={on} className={`dv-dept w-full text-left ${on ? 'is-on' : ''}`}>
                    <span className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: s.tint[0], color: s.tint[1] }}><s.icon size={16} /></span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[13px] truncate ${on ? 'font-semibold text-[#2a2260]' : 'font-medium text-[#17113d]'}`}>{s.title}</span>
                      <span className="block text-[11.5px] text-[#9a9aa8] truncate">{s.blurb}</span>
                    </span>
                    <span className={`dv-count ${on ? 'is-on' : ''}`}>{s.items.length}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        <div className="space-y-5 min-w-0">
          {/* Answers */}
          <section className="pro-card overflow-hidden">
            {q ? (
              <>
                <div className="px-5 py-4 border-b border-[#efeff4] flex items-center justify-between">
                  <div>
                    <h2 className="text-[15px] font-semibold text-[#17113d]">Results for “{search.trim()}”</h2>
                    <p className="text-[12.5px] text-[#8a8a98] mt-0.5">{results.length} {results.length === 1 ? 'answer' : 'answers'}</p>
                  </div>
                  <button onClick={() => setSearch('')} className="pro-btn is-sm">Clear</button>
                </div>
                {results.length === 0 ? (
                  <div className="text-center py-14 px-6">
                    <LifeBuoy size={28} className="mx-auto text-[#c4c4cf]" />
                    <p className="text-[14px] font-semibold text-[#17113d] mt-2">No answers found</p>
                    <p className="text-[12.5px] text-[#8a8a98] mt-1">Try a simpler word like “leave” or “check in”, or ask HR below.</p>
                  </div>
                ) : results.map(r => {
                  const id = `${r.section.key}:${r.q}`;
                  return <Answer key={id} item={r} q={q} sectionTitle={r.section.title} open={open === id} onToggle={() => setOpen(open === id ? null : id)} />;
                })}
              </>
            ) : (
              <>
                <div className="px-5 py-4 border-b border-[#efeff4] flex items-center gap-3">
                  <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: current.tint[0], color: current.tint[1] }}><current.icon size={19} /></span>
                  <div className="min-w-0">
                    <h2 className="text-[16px] font-semibold text-[#17113d]">{current.title}</h2>
                    <p className="text-[12.5px] text-[#8a8a98]">{current.items.length} answers · {current.blurb.toLowerCase()}</p>
                  </div>
                </div>
                {current.items.map(item => {
                  const id = `${current.key}:${item.q}`;
                  return <Answer key={id} item={item} q="" open={open === id} onToggle={() => setOpen(open === id ? null : id)} />;
                })}
              </>
            )}
          </section>

          {/* Still need help */}
          <section className="pro-card p-5 flex flex-wrap items-center gap-4">
            <span className="w-11 h-11 rounded-xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center flex-shrink-0"><LifeBuoy size={20} /></span>
            <div className="mr-auto min-w-0">
              <p className="text-[14px] font-semibold text-[#17113d]">Still need help?</p>
              <p className="text-[12.5px] text-[#8a8a98] mt-0.5">Message your HR team or a colleague — most questions are answered the same day.</p>
            </div>
            <button onClick={() => navigate('/chat')} className="pro-btn is-primary"><MessageCircle size={14} /> Open chat</button>
            <button onClick={() => navigate('/help?support=1')} className="pro-btn"><LifeBuoy size={14} /> Create support ticket</button>
            <button onClick={() => navigate('/directory')} className="pro-btn"><Users size={14} /> Find HR in directory</button>
          </section>
        </div>
      </div>
    </div>
  );
}
