import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  CalendarCheck, Clock, Timer, CalendarDays, Trophy, FolderOpen, Users, Plane,
  Wallet, CheckSquare, Smile, Mail, UserPlus, Settings, Activity, CheckCircle, Database, Hourglass, DoorOpen, AppWindow, ArrowRight,
} from 'lucide-react';

/* ── Operations services grid (Super Admin / HR) ──────────────────────────
 *  Zoho-People-style service tiles. Per spec, the tiles are presentational
 *  ONLY — exactly one tile ("Leave Tracker") is functional and opens the
 *  admin Leave Tracker. The rest are inert placeholders for UI parity.
 *  No business logic; purely navigation/display. */

// Functional tiles → their route. Everything else is a presentational placeholder.
const ROUTES = {
  // The hub with Zoho's five Attendance tabs, plus Attendance Marking as a
  // sixth link out — not marking directly, which is still reachable on its
  // own at /attendance-marking for anyone with that link already.
  attendance:         '/more-services/operations/attendance',
  // The tile has existed since this grid was built and pointed at nothing,
  // while Shifts, Shift Roster and Shift Change all worked — reachable only
  // through Settings or a URL somebody already had.
  shift:              '/more-services/operations/shift',
  'leave-tracker':    '/more-services/operations/leave-tracker',
  'leave-approvals':  '/more-services/operations/leave-approvals',
  'permission-usage': '/more-services/operations/permission-usage',
  'conference':       '/more-services/operations/conference',
  'nxt-apps':         '/my-apps',
  'emp-info':         '/more-services/operations/employee-information',
};

/* Tiles whose route is narrower than this page is. Employee Information holds
 * identity numbers and salary-adjacent fields, so its route admits full access
 * only — without this the tile would look open to a manager and then bounce
 * them off the route guard, which reads as the app being broken rather than
 * as a permission. */
const ROLE_GATED = {
  'emp-info': ['admin', 'director', 'hr_admin'],
};

const SERVICES = [
  { key: 'attendance',   label: 'Attendance',          icon: CalendarCheck, color: 'text-rose-500' },
  { key: 'shift',        label: 'Shift',               icon: Clock,         color: 'text-sky-500' },
  { key: 'time-tracker', label: 'Time Tracker',        icon: Timer,         color: 'text-amber-500' },
  { key: 'leave-tracker',label: 'Leave Tracker',      icon: CalendarDays,  color: 'text-blue-600' },
  { key: 'leave-approvals', label: 'Leave Approvals',  icon: CheckCircle,   color: 'text-emerald-600' },
  { key: 'permission-usage', label: 'Permission Usage', icon: Hourglass,    color: 'text-purple-600' },
  { key: 'conference',   label: 'Conference',          icon: DoorOpen,      color: 'text-blue-600' },
  { key: 'nxt-apps',     label: 'NXT Apps',            icon: AppWindow,     color: 'text-indigo-600' },
  { key: 'performance',  label: 'Performance',         icon: Trophy,        color: 'text-yellow-500' },
  { key: 'files',        label: 'Files',               icon: FolderOpen,    color: 'text-indigo-500' },
  { key: 'emp-info',     label: 'Employee Information', icon: Users,         color: 'text-emerald-500' },
  { key: 'travel',       label: 'Travel',              icon: Plane,         color: 'text-cyan-500' },
  { key: 'compensation', label: 'Compensation',        icon: Wallet,        color: 'text-green-600' },
  { key: 'tasks',        label: 'Tasks',               icon: CheckSquare,   color: 'text-orange-500' },
  { key: 'engagement',   label: 'Employee Engagement', icon: Smile,         color: 'text-pink-500' },
  { key: 'hr-letters',   label: 'HR Letters',          icon: Mail,          color: 'text-violet-500' },
  { key: 'onboarding',   label: 'Onboarding',          icon: UserPlus,      color: 'text-teal-500' },
  { key: 'general',      label: 'General',             icon: Settings,      color: 'text-slate-500' },
  { key: 'health',       label: 'Employee Health Data',icon: Activity,      color: 'text-red-500' },
  { key: 'approvals',    label: 'Approvals',           icon: CheckCircle,   color: 'text-emerald-600' },
  { key: 'data-admin',   label: 'Data Administration', icon: Database,      color: 'text-slate-600' },
];

export default function Operations() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const mayOpen = (key) => {
    const allowed = ROLE_GATED[key];
    return !allowed || allowed.includes(user?.role);
  };

  const BLURB = {
    attendance: 'Check-ins, corrections and marking', shift: 'Shifts, roster and changes',
    'leave-tracker': 'Leave types, balances and rules', 'leave-approvals': 'Every request waiting on someone',
    'permission-usage': 'Short-hour permissions used', conference: 'Book and manage rooms',
    'nxt-apps': 'Your connected apps', 'emp-info': 'Employee records and fields',
  };
  const TINT = [['#ecebf6', '#2a2260'], ['#e8f5ec', '#2f8f4e'], ['#fdf4e3', '#a06a0a'], ['#e6f6fc', '#1b7fa6'], ['#f4eefb', '#6b4ba8'], ['#fdeeee', '#b84a4a']];
  const live = SERVICES.filter(x => ROUTES[x.key] && mayOpen(x.key));
  const later = SERVICES.filter(x => !(ROUTES[x.key] && mayOpen(x.key)));

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-6">
      <div>
        <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Operations</h1>
        <p className="text-[13px] text-[#8a8a98] mt-0.5">Run the day-to-day of the company. Pick an area to manage it.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {live.map(({ key, label, icon: Icon }, i) => {
          const [bg, fg] = TINT[i % TINT.length];
          return (
            <button key={key} type="button" onClick={() => navigate(ROUTES[key])}
              className="group relative overflow-hidden text-left rounded-2xl bg-white border border-[#ececf2] p-5 hover:border-[#dcdbe8] hover:shadow-[0_22px_40px_-28px_rgba(23,17,61,.5)]">
              <span className="absolute -right-6 -top-6 w-24 h-24 rounded-full opacity-60 transition-transform duration-500 group-hover:scale-[1.6]" style={{ background: bg }} />
              <span className="relative w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: bg, color: fg }}><Icon size={22} /></span>
              <p className="relative text-[15px] font-semibold text-[#17113d] mt-4">{label}</p>
              <p className="relative text-[12.5px] text-[#8a8a98] mt-0.5">{BLURB[key] || 'Open to manage'}</p>
              <span className="relative mt-4 inline-flex items-center gap-1 text-[12.5px] font-semibold" style={{ color: fg }}>Open <ArrowRight size={14} /></span>
            </button>
          );
        })}
      </div>

      {later.length > 0 && (
        <section>
          <p className="text-[12px] font-bold uppercase tracking-[.14em] text-[#9a9aa8] mb-3">Coming soon · not enabled for your workspace</p>
          <div className="flex flex-wrap gap-2">
            {later.map(({ key, label, icon: Icon }) => (
              <span key={key} title={ROUTES[key] ? 'Your role does not have access to this' : 'Not enabled yet'}
                className="inline-flex items-center gap-2 h-9 px-3 rounded-xl bg-white border border-dashed border-[#e2e2ea] text-[12.5px] text-[#9a9aa8]">
                <Icon size={14} /> {label}
              </span>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
