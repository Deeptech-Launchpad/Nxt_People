import React from 'react';
import { CalendarDays, Gift, Home, Clock, Briefcase, Receipt, FileCheck, Plane, KeyRound } from 'lucide-react';

/* Shared by My Requests and Home: one way to describe a request of any kind —
 * its type, its status in one vocabulary, and how far along it is. */

export const TYPES = {
  leave:   { label: 'Leave', icon: CalendarDays, bg: '#ecebf6', fg: '#2a2260', page: '/leave-tracker/requests' },
  perm:    { label: 'Permission', icon: KeyRound, bg: '#f4eefb', fg: '#6b4ba8', page: '/leave-tracker/requests' },
  comp:    { label: 'Comp-off', icon: Gift, bg: '#fdeeee', fg: '#b84a4a', page: '/leave-tracker/comp-off' },
  wfh:     { label: 'Work from home', icon: Home, bg: '#e8f5ec', fg: '#2f8f4e', page: '/wfh' },
  reg:     { label: 'Regularization', icon: Clock, bg: '#fdf4e3', fg: '#a06a0a', page: '/attendance/regularization' },
  od:      { label: 'On duty', icon: Briefcase, bg: '#e6f6fc', fg: '#1b7fa6', page: '/attendance/on-duty' },
  claim:   { label: 'Claim', icon: Receipt, bg: '#f4eefb', fg: '#6b4ba8', page: '/more-services/compensation' },
  letter:  { label: 'HR letter', icon: FileCheck, bg: '#ecebf6', fg: '#2a2260', page: '/more-services/hr-letters' },
  travel:  { label: 'Travel', icon: Plane, bg: '#e6f6fc', fg: '#1b7fa6', page: '/more-services/travel' },
};
// One status vocabulary across every module.
export const norm = (s) => ({ requested: 'pending', in_progress: 'pending', submitted: 'pending', issued: 'approved', paid: 'approved' }[s] || s || 'pending');
export const PILL = {
  pending:   ['Waiting', 'bg-[#fdf4e3] text-[#a06a0a]'],
  approved:  ['Approved', 'bg-[#e8f5ec] text-[#2f8f4e]'],
  rejected:  ['Rejected', 'bg-[#fdecec] text-[#c43b3b]'],
  cancelled: ['Withdrawn', 'bg-[#f1f1f5] text-[#6e6d80]'],
};
export const D = (s) => (s ? new Date(String(s).slice(0, 10) + 'T00:00:00') : null);
export const day = (s, o = { day: 'numeric', month: 'short' }) => (s ? D(s).toLocaleDateString('en-GB', o) : '—');
export const range = (a, b) => (!b || String(a).slice(0, 10) === String(b).slice(0, 10) ? day(a, { weekday: 'short', day: 'numeric', month: 'short' }) : `${day(a)} – ${day(b)}`);
export const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
export const ago = (ts) => {
  if (!ts) return '';
  const d = Math.floor((Date.now() - new Date(ts).getTime()) / 864e5);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
export const LETTER = { employment_verification: 'Employment verification', salary_certificate: 'Salary certificate', address_proof: 'Address proof', bonafide: 'Bonafide letter', experience: 'Experience letter', noc: 'No objection certificate', relieving: 'Relieving letter', other: 'Other letter' };

export const LEAVE_NAME = { casual: 'Casual leave', unpaid: 'Leave without pay', comp_off: 'Comp-off leave', sick: 'Sick leave', earned: 'Earned leave' };

/* Turn each module's row into one shape. */
export function toItem(kind, r) {
  const base = { kind, id: r._id, raw: r, status: norm(r.status), created: r.createdAt, levels: r.approvalLevels || null, reason: r.reason || r.purpose || r.description || '', rejection: r.rejectionReason };
  switch (kind) {
    case 'leave': {
      const perm = r.leaveType === 'permission';
      return { ...base, kind: perm ? 'perm' : 'leave', title: perm ? 'Permission' : (LEAVE_NAME[r.leaveType] || `${(r.leaveType || '').replace(/_/g, ' ')} leave`), when: range(r.startDate, r.endDate), sort: r.startDate,
        amount: perm ? `${r.hours || ''}h` : `${Number(r.totalDays)} day${Number(r.totalDays) === 1 ? '' : 's'}${r.isHalfDay ? ' · half day' : ''}` };
    }
    case 'comp': return { ...base, title: 'Comp-off', when: `Worked ${day(r.workedDate, { weekday: 'short', day: 'numeric', month: 'short' })}`, sort: r.workedDate, amount: `${Number(r.daysEarned)} day${Number(r.daysEarned) === 1 ? '' : 's'} earned` };
    case 'wfh': return { ...base, title: 'Work from home', when: range(r.date), sort: r.date };
    case 'reg': return { ...base, title: 'Regularization', when: range(r.date), sort: r.date };
    case 'od': return { ...base, title: 'On duty', when: range(r.startDate, r.endDate), sort: r.startDate };
    case 'claim': return { ...base, title: `${r.claimType} claim`, when: day(r.claimDate, { day: 'numeric', month: 'short', year: 'numeric' }), sort: r.claimDate, amount: inr(r.amount) };
    case 'letter': return { ...base, title: LETTER[r.letterType] || 'HR letter', when: `Asked ${ago(r.createdAt)}`, sort: r.createdAt, stage: r.status };
    case 'travel': return { ...base, title: `Trip to ${r.destination}`, when: range(r.fromDate, r.toDate), sort: r.fromDate, amount: r.transport };
    default: return base;
  }
}

/* The journey of one request, as steps. */
export function stepsOf(it) {
  const steps = [{ label: 'Submitted', who: 'You', at: it.created, state: 'done' }];
  if (Array.isArray(it.levels) && it.levels.length) {
    it.levels.forEach(l => steps.push({
      label: `Level ${l.level}`, who: l.approverName || 'Approver',
      at: l.actedAt, state: l.status === 'approved' ? 'done' : l.status === 'rejected' ? 'bad' : 'wait',
    }));
  } else if (it.kind === 'letter') {
    steps.push({ label: 'HR preparing', who: 'HR team', state: it.stage === 'issued' ? 'done' : it.status === 'rejected' ? 'bad' : 'wait' });
  } else {
    steps.push({ label: 'Review', who: 'Your manager', state: it.status === 'approved' ? 'done' : it.status === 'rejected' ? 'bad' : 'wait' });
  }
  steps.push({ label: it.status === 'rejected' ? 'Not approved' : it.status === 'cancelled' ? 'Withdrawn' : it.kind === 'letter' ? 'Issued' : 'Approved',
    state: it.status === 'approved' ? 'done' : it.status === 'rejected' ? 'bad' : it.status === 'cancelled' ? 'off' : 'todo' });
  // the first step still waiting is "now"
  const i = steps.findIndex(s => s.state === 'wait');
  if (i >= 0) steps.slice(i + 1).forEach(s => { if (s.state === 'wait') s.state = 'todo'; });
  return steps;
}

export function MiniTrack({ it }) {
  const st = stepsOf(it);
  return (
    <span className="flex items-center gap-1" role="img" aria-label={st.map(s => `${s.label}: ${s.state === 'done' ? 'done' : s.state === 'bad' ? 'declined' : s.state === 'wait' ? 'waiting' : 'not yet'}`).join(', ')}>
      {st.map((s, i) => (
        <span key={i} title={`${s.label}${s.who ? ` · ${s.who}` : ''}${s.at ? ` · ${new Date(s.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}${s.state === 'wait' ? ' · waiting' : ''}`}
          className={`h-1.5 rounded-full ${s.state === 'done' ? 'w-4 bg-[#2f8f4e]' : s.state === 'bad' ? 'w-4 bg-[#d64545]' : s.state === 'wait' ? 'w-4 bg-[#e3a21a] rq-wait' : 'w-2.5 bg-[#e6e6ee]'}`} />
      ))}
    </span>
  );
}

/* Every /my endpoint, merged and newest first. */
export const REQUEST_SOURCES = [
  ['/leaves/my', 'leave'], ['/comp-off/my', 'comp'], ['/wfh/my', 'wfh'], ['/regularizations/my', 'reg'],
  ['/on-duty/my', 'od'], ['/compensation/my', 'claim'], ['/hr-letters/my', 'letter'], ['/travel/my', 'travel'],
];
