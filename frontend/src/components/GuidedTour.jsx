/**
 * GuidedTour — "Take a Tour" from the bottom bar.
 *
 * Welcome screen → a spotlight that glides between the real controls on the
 * screen (menu rail, quick actions, search, help bar) with a card beside each
 * → a "You're all set" finish with confetti. It does not change the page you
 * are on; each step offers "Open it" if you want to go there.
 * Keys: → / Enter next, ← back, Esc close.
 */
import React, { useEffect, useLayoutEffect, useRef, useState, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  X, ChevronLeft, ChevronRight, Home, Plus, Search, CalendarCheck, CalendarDays, Users, LayoutGrid,
  MessageCircle, PieChart, LifeBuoy, Sparkles, ArrowUpRight, Clock3, Check, Lightbulb, HeartPulse, KeyRound, Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Confetti } from './celebrate/Celebrate';
import './celebrate/celebrate.css';

const DONE_KEY = 'nx.tour.done';
const rail = (href) => `.nx-rail .nx-rail-item[href="${href}"]`;

const ALL_STEPS = [
  { icon: Home, tint: ['#ecebf6', '#2a2260'], title: 'Your home base', selector: rail('/'), place: 'right', to: '/',
    desc: 'Your day at a glance — check in, see what needs you, and catch up on the team.', tip: 'Check in here as soon as you start work; a live timer tracks your hours.' },
  { icon: Plus, tint: ['#ecebf6', '#2a2260'], title: 'Quick actions', selector: '[data-tour="quick-actions"]', place: 'bottom-end',
    desc: 'The + button does the common things in one click: apply leave, work from home, comp-off and more.', tip: 'Submit WFH before or on the day you work from home.' },
  { icon: Search, tint: ['#e6f0fc', '#2f6fc0'], title: 'Search anything', selector: '[data-tour="search"]', place: 'bottom-end',
    desc: 'Find people, pages and actions from anywhere. Type a name or what you want to do.', tip: 'Press Ctrl + K from any screen to open it instantly.' },
  { icon: CalendarCheck, tint: ['#e8f5ec', '#2f8f4e'], title: 'Attendance', selector: rail('/attendance'), place: 'right', to: '/attendance',
    desc: 'Your days, hours and status. Forgot to check in? Ask for a regularization here.', tip: 'Your manager approves regularization requests.' },
  { icon: CalendarDays, tint: ['#fdf1d8', '#a06a0a'], title: 'Leave', selector: rail('/leave-tracker/summary'), place: 'right', to: '/leave-tracker/summary',
    desc: 'Apply for leave, see your balances and follow every request until it is approved.', tip: 'Your manager is notified the moment you apply.' },
  { icon: MessageCircle, tint: ['#e6f6fc', '#1b7fa6'], title: 'Chat', selector: rail('/chat'), place: 'right', to: '/chat',
    desc: 'Message any colleague or group. Unread messages show as a badge right here.', tip: 'Most profile cards have a Message button that opens a chat directly.' },
  { icon: Users, tint: ['#f4eefb', '#6b4ba8'], title: 'People', selector: rail('/team-space'), place: 'right', to: '/team-space',
    desc: 'Your team, the directory, org chart, departments, birthdays and new hires — all in one place.', tip: 'Managers find their Approvals under People too.' },
  { icon: LayoutGrid, tint: ['#fdeeee', '#b84a4a'], title: 'Services', selector: rail('/more-services/files'), place: 'right', to: '/more-services/files',
    desc: 'Keep your documents safe and request official HR letters — download them when they are ready.', tip: 'Upload the 5 essentials (ID, address, education, offer letter, resume) once.' },
  { icon: PieChart, tint: ['#ecebf6', '#2a2260'], title: 'Reports', selector: rail('/reports'), place: 'right', to: '/reports', roles: ['admin', 'director', 'hr_admin', 'manager'],
    desc: 'Attendance, leave and employee reports with filters and exports.', tip: 'Filter by date, department or person, then export.' },
  { icon: HeartPulse, tint: ['#fdeeee', '#b84a4a'], title: 'Benefits & wellbeing', selector: rail('/more-services/files'), place: 'right', to: '/benefits',
    desc: 'Your insurance and dependants, health check-ups and counselling, a quick weekly check-in, and night cab requests — whichever your company has switched on.', tip: 'The weekly check-in is private: HR only sees group totals, never your answer.' },
  { icon: KeyRound, tint: ['#e6f0fc', '#2f6fc0'], title: 'Check in at the entrance tablet', selector: rail('/attendance'), place: 'right', to: '/profile',
    desc: 'If your office has an entrance tablet, set your own PIN under Profile → Security. Then enter your employee ID and PIN on the tablet to check in or out.', tip: 'Never share your PIN. Five wrong tries lock it for 10 minutes.' },
  { icon: Wallet, tint: ['#e8f5ec', '#2f8f4e'], title: 'PF return file', selector: rail('/payroll/run'), place: 'right', to: '/payroll/pf-ecr', roles: ['admin', 'director', 'hr_admin'],
    desc: 'After you finalise payroll, build the monthly PF (ECR) upload file and see the challan totals. Anyone missing a valid UAN is listed so you can fix them first.', tip: 'Try the first file in the PF portal validator before relying on it.' },
  { icon: Users, tint: ['#f4eefb', '#6b4ba8'], title: 'Headcount plan', selector: rail('/team-space'), place: 'right', to: '/headcount', roles: ['admin', 'director', 'hr_admin'],
    desc: 'Plan how many people each department should have this year, and see the gap against who is there today and the open positions.', tip: 'Removing a plan row has an Undo for a few seconds.' },
  { icon: Lightbulb, tint: ['#fdf1d8', '#a06a0a'], title: 'People insights', selector: rail('/reports'), place: 'right', to: '/reports/insights', roles: ['admin', 'director', 'hr_admin', 'manager'],
    desc: 'A people dashboard, heads-up alerts, who may be at risk of leaving, plain-English questions and a build-your-own report.', tip: 'Try asking “Who was late this week?”' },
  { icon: LifeBuoy, tint: ['#e8f5ec', '#2f8f4e'], title: 'Help is always here', selector: '[data-tour="help-bar"]', place: 'top',
    desc: 'Answers in the Help Center, this tour any time, and a quick way to tell us what to improve.', tip: 'Give feedback on any page — it goes straight to the HR & product team.' },
];

const GAP = 16;
const PAD = 8;
const isVisible = (r) => r && r.width > 0 && r.height > 0;

function place(rect, size, side) {
  const vw = window.innerWidth, vh = window.innerHeight, m = 12;
  const { w, h } = size;
  let left, top, arrow;
  if (side === 'right' && rect.right + GAP + w < vw - m) {
    left = rect.right + GAP + PAD; top = rect.top + rect.height / 2 - h / 2; arrow = 'left';
  } else if (side === 'top' && rect.top - GAP - h > m) {
    left = rect.left; top = rect.top - GAP - PAD - h; arrow = 'bottom';
  } else {
    left = side === 'bottom-end' ? rect.right - w : rect.left + rect.width / 2 - w / 2; top = rect.bottom + GAP + PAD; arrow = 'top';
    if (top + h > vh - m) { top = rect.top - GAP - PAD - h; arrow = 'bottom'; }
  }
  left = Math.max(m, Math.min(left, vw - w - m));
  top = Math.max(m, Math.min(top, vh - h - m));
  const ax = Math.max(18, Math.min(w - 18, rect.left + rect.width / 2 - left));
  const ay = Math.max(18, Math.min(h - 18, rect.top + rect.height / 2 - top));
  return { left, top, arrow, ax, ay };
}

export default function GuidedTour({ onClose }) {
  const { user } = useAuth() || {};
  const navigate = useNavigate();
  const steps = useMemo(() => ALL_STEPS.filter(s => !s.roles || s.roles.includes(user?.role)), [user?.role]);
  const [phase, setPhase] = useState('welcome');
  const [i, setI] = useState(0);
  const [rect, setRect] = useState(null);
  const [size, setSize] = useState({ w: 360, h: 260 });
  const [burst, setBurst] = useState(0);
  const cardRef = useRef(null);
  const step = steps[i];

  const locate = useCallback(() => {
    if (phase !== 'step') { setRect(null); return; }
    const el = document.querySelector(step.selector);
    const r = el?.getBoundingClientRect();
    setRect(isVisible(r) ? { top: r.top, left: r.left, width: r.width, height: r.height, right: r.right, bottom: r.bottom } : null);
  }, [phase, step]);

  useEffect(() => { locate(); }, [locate]);
  useEffect(() => {
    window.addEventListener('resize', locate);
    window.addEventListener('scroll', locate, true);
    return () => { window.removeEventListener('resize', locate); window.removeEventListener('scroll', locate, true); };
  }, [locate]);
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (el) { const r = el.getBoundingClientRect(); if (Math.abs(r.width - size.w) > 1 || Math.abs(r.height - size.h) > 1) setSize({ w: r.width, h: r.height }); }
  });

  const finish = () => { try { localStorage.setItem(DONE_KEY, '1'); } catch (_) {} setPhase('done'); setBurst(b => b + 1); };
  const next = () => (phase === 'welcome' ? (setI(0), setPhase('step')) : phase === 'step' ? (i < steps.length - 1 ? setI(i + 1) : finish()) : onClose());
  const back = () => { if (phase === 'step') (i > 0 ? setI(i - 1) : setPhase('welcome')); };

  useEffect(() => {
    const k = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  // Spotlight: one element whose huge shadow is the dim layer; it glides between targets.
  const vw = window.innerWidth, vh = window.innerHeight;
  const spot = rect
    ? { top: rect.top - PAD, left: rect.left - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }
    : { top: vh / 2, left: vw / 2, width: 0, height: 0 };
  const pos = phase === 'step' && rect ? place(rect, size, step.place) : { left: vw / 2 - size.w / 2, top: vh / 2 - size.h / 2, arrow: null };
  const firstName = user?.firstName || user?.name?.split(' ')[0] || '';

  return createPortal(
    <>
      <Confetti burst={burst} />
      <div className="fixed inset-0 z-[9997]" aria-hidden="true" />
      <div className={`gt-spot ${rect ? 'has-target' : ''}`} style={spot} />

      <div ref={cardRef} key={`${phase}-${i}`} role="dialog" aria-modal="true" aria-label="Product tour"
        className={`gt-card ${phase !== 'step' ? 'is-wide' : ''}`} style={{ left: pos.left, top: pos.top }}>
        {pos.arrow && <span className={`gt-arrow is-${pos.arrow}`} style={pos.arrow === 'left' ? { top: pos.ay } : { left: pos.ax }} />}

        {phase === 'welcome' && (
          <div className="p-7 text-center">
            <span className="gt-badge"><Sparkles size={26} /></span>
            <p className="text-[20px] font-semibold text-[#17113d] mt-5">Welcome{firstName ? `, ${firstName}` : ''}! 👋</p>
            <p className="text-[13.5px] text-[#6b6b7b] mt-1.5">Let's take a quick look around so you know where everything lives.</p>
            <div className="flex flex-wrap justify-center gap-1.5 mt-5">
              {steps.map(s => (
                <span key={s.title} className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[11.5px] font-medium" style={{ background: s.tint[0], color: s.tint[1] }}><s.icon size={12} /> {s.title}</span>
              ))}
            </div>
            <p className="text-[12px] text-[#9a9aa8] mt-4 inline-flex items-center gap-1.5"><Clock3 size={12} /> About 1 minute · {steps.length} stops</p>
            <div className="flex justify-center gap-2 mt-6">
              <button onClick={onClose} className="pro-btn !h-10">Maybe later</button>
              <button onClick={next} className="pro-btn is-primary !h-10 !px-5">Start the tour <ChevronRight size={15} /></button>
            </div>
          </div>
        )}

        {phase === 'step' && (
          <>
            <div className="flex items-center gap-2 px-5 pt-4">
              <div className="flex gap-1 flex-1">
                {steps.map((s, n) => <button key={s.title} onClick={() => setI(n)} aria-label={`Go to ${s.title}`} className={`gt-dot ${n === i ? 'is-on' : n < i ? 'is-done' : ''}`} />)}
              </div>
              <span className="text-[11px] font-semibold text-[#9a9aa8] tabular-nums">{i + 1}/{steps.length}</span>
              <button onClick={onClose} aria-label="Close tour" className="w-7 h-7 -mr-1.5 rounded-lg text-[#9a9aa8] hover:bg-[#f4f4f8] flex items-center justify-center"><X size={14} /></button>
            </div>
            <div className="px-5 pt-4 pb-4">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: step.tint[0], color: step.tint[1] }}><step.icon size={19} /></span>
                <h2 className="text-[16px] font-semibold text-[#17113d]">{step.title}</h2>
              </div>
              <p className="text-[13.5px] text-[#4a4a5a] leading-relaxed mt-3">{step.desc}</p>
              <p className="gt-tip mt-3"><Lightbulb size={13} className="flex-shrink-0 mt-[1px]" /> {step.tip}</p>
              {!rect && <p className="text-[11.5px] text-[#9a9aa8] mt-2.5">This one is in the menu — widen the window to see it highlighted.</p>}
            </div>
            <div className="flex items-center gap-2 px-5 py-3.5 border-t border-[#efeff4] bg-[#fafafc]">
              {step.to ? <button onClick={() => navigate(step.to)} className="text-[12.5px] font-semibold text-[#2a2260] hover:underline inline-flex items-center gap-1 mr-auto">Open it <ArrowUpRight size={13} /></button> : <span className="mr-auto" />}
              <button onClick={back} className="pro-btn is-sm"><ChevronLeft size={13} /> Back</button>
              <button onClick={next} className="pro-btn is-primary is-sm">{i === steps.length - 1 ? <>Finish <Check size={13} /></> : <>Next <ChevronRight size={13} /></>}</button>
            </div>
          </>
        )}

        {phase === 'done' && (
          <div className="p-7 text-center">
            <span className="fb-done"><Check size={30} strokeWidth={3} /></span>
            <p className="text-[20px] font-semibold text-[#17113d] mt-5">You're all set! 🎉</p>
            <p className="text-[13.5px] text-[#6b6b7b] mt-1.5">You know your way around. Restart this tour any time from <b className="font-semibold text-[#17113d]">Take a Tour</b> at the bottom.</p>
            <div className="flex justify-center gap-2 mt-6">
              <button onClick={() => { onClose(); navigate('/help'); }} className="pro-btn !h-10"><LifeBuoy size={14} /> Help Center</button>
              <button onClick={onClose} className="pro-btn is-primary !h-10 !px-5">Start working</button>
            </div>
          </div>
        )}

        {phase === 'step' && pos.arrow !== 'bottom' && <p className="gt-keys">← → to move · Esc to close</p>}
      </div>
    </>,
    document.body
  );
}
