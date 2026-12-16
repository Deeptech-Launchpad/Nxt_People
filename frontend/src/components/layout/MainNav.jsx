import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useFeatureFlags } from '../../context/FeatureFlagsContext';
import { isFullAccess } from '../../utils/roles';
import { PAYROLL_ENABLED, PAYROLL_ADMIN_ENABLED, TIME_TRACKER_ENABLED, PERFORMANCE_ENABLED } from '../../config/features';
import {
  Home, CalendarCheck, Clock, CalendarDays, Trophy,
  LayoutGrid, PieChart, Users, UserCog, AppWindow, Briefcase, Wallet, MessageCircle
} from 'lucide-react';

/* Top header navigation — replaces the old 72px left sidebar rail. Same
 * modules, same role rules, laid out horizontally above the Topbar. */

// Roles that see Operations — for them, NXT Apps lives as a card inside
// Operations instead of its own entry (see Operations.jsx). /my-apps itself
// carries no role restriction (App.jsx).
const OPERATIONS_ROLES = ['admin', 'director', 'hr_admin'];

// The same roles every /payroll admin route is gated to in App.jsx.
const PAYROLL_ADMIN_ROLES = ['admin', 'director', 'hr_admin'];

// The same roles the /reports route itself is gated to in App.jsx. Narrower
// than isApprover() — team_incharge carries no Reports route, so showing the
// icon to them was a dead end that bounced back to Home on click.
const REPORTS_ROLES = ['admin', 'director', 'hr_admin', 'manager'];

const HOME_PREFIXES = ['/dashboard', '/requests', '/profile', '/exit', '/settings', '/audit'];
const PEOPLE_PREFIXES = ['/team-space', '/team/', '/approvals', '/organization', '/org-chart', '/dept-tree',
  '/announcements', '/policies', '/policy-library', '/birthdays', '/new-hires', '/directory', '/companies'];
const REPORTS_PREFIXES = ['/reports', '/daily-attendance', '/shifts', '/shift-roster'];

const NAV_ITEMS = [
  { to: '/', icon: Home, label: 'Home', end: true,
    matches: p => p === '/' || HOME_PREFIXES.some(x => p.startsWith(x)) },
  // Colleagues, teams and the organization — one place instead of two.
  { to: '/team-space', icon: Users, label: 'People', tour: 'topbar-team', flagKey: 'people',
    matches: p => PEOPLE_PREFIXES.some(x => p.startsWith(x)) },
  // Messages — visibility is admin-managed (Settings -> Features); backend
  // chat routes/tables stay intact either way.
  { to: '/chat', icon: MessageCircle, label: 'Chat', badge: 'chat', flagKey: 'chat',
    matches: p => p.startsWith('/chat') },
  // Shift Change sits under Attendance: it is a request about when you work.
  { to: '/attendance', icon: CalendarCheck, label: 'Attendance', flagKey: 'attendance',
    matches: p => p.startsWith('/attendance') || p.startsWith('/shift-change') },
  { to: '/time-tracker', icon: Clock, label: 'Time Tracker', flagKey: 'timeTracker',
    matches: p => p.startsWith('/time-tracker'), hidden: !TIME_TRACKER_ENABLED },
  { to: '/leave-tracker/summary', icon: CalendarDays, label: 'Leave', flagKey: 'leave',
    matches: p => p.startsWith('/leave-tracker') || p === '/leave' || p.startsWith('/wfh') || p.startsWith('/comp-off') || p.startsWith('/leave-calendar') || p.startsWith('/leave-encashment') || p.startsWith('/calendar') || p.startsWith('/holidays') },
  { to: '/payroll/my', icon: Wallet, label: 'My Pay', excludeRoles: PAYROLL_ADMIN_ROLES, flagKey: 'payroll',
    matches: p => p.startsWith('/payroll'), hidden: !PAYROLL_ENABLED },
  { to: '/payroll/run', icon: Wallet, label: 'Payroll', roles: PAYROLL_ADMIN_ROLES, flagKey: 'payroll',
    matches: p => p.startsWith('/payroll'), hidden: !PAYROLL_ADMIN_ENABLED },
  { to: '/performance/goals', icon: Trophy, label: 'Performance', flagKey: 'performance',
    matches: p => p.startsWith('/performance'), hidden: !PERFORMANCE_ENABLED },
  { to: '/more-services/files', icon: LayoutGrid, label: 'Services', flagKey: 'services',
    matches: p => (p.startsWith('/more-services') && !p.startsWith('/more-services/operations')) || p.startsWith('/documents') },
  { to: '/more-services/operations', icon: Briefcase, label: 'Operations', roles: OPERATIONS_ROLES, flagKey: 'operations',
    matches: p => p.startsWith('/more-services/operations') || p.startsWith('/my-apps') || p.startsWith('/api-connections') },
  { to: '/my-apps', icon: AppWindow, label: 'NXT Apps', excludeRoles: OPERATIONS_ROLES,
    matches: p => p.startsWith('/my-apps') || p.startsWith('/api-connections') },
  // Admin sections. Employees = HR / Super Admin only; Reports = any approver.
  { to: '/employees', icon: UserCog, label: 'Employees', when: 'manageEmployees',
    matches: p => p.startsWith('/employees') || p.startsWith('/registrations') },
  { to: '/reports', icon: PieChart, label: 'Reports', when: 'reports',
    matches: p => REPORTS_PREFIXES.some(x => p.startsWith(x)) },
];

const NavItem = ({ item, isActive }) => (
  <NavLink
    to={item.to}
    end={item.end}
    data-tour={item.tour}
    className={`nx-top-item group ${isActive ? 'nx-top-on' : ''}`}
  >
    <item.icon size={14} strokeWidth={isActive ? 2.2 : 1.9} className="nx-top-icon" />
    <span>{item.label}</span>
  </NavLink>
);

export const NAV_GROUPS = {
  '/': 'work', '/attendance': 'work', '/time-tracker': 'work', '/leave-tracker/summary': 'work',
  '/team-space': 'work', '/payroll/my': 'work', '/performance/goals': 'work',
};
export function useMainNavItems() {
  const { user } = useAuth();
  const { flags: featureFlags } = useFeatureFlags();
  const flags = { reports: REPORTS_ROLES.includes(user?.role), manageEmployees: isFullAccess(user) };
  return NAV_ITEMS.filter(item =>
    !item.hidden &&
    (!item.flagKey || featureFlags[item.flagKey]) &&
    (!item.roles || item.roles.includes(user?.role)) &&
    (!item.excludeRoles || !item.excludeRoles.includes(user?.role)) &&
    (!item.when || flags[item.when])
  );
}

export default function MainNav() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const { flags: featureFlags } = useFeatureFlags();
  const flags = { reports: REPORTS_ROLES.includes(user?.role), manageEmployees: isFullAccess(user) };

  const items = NAV_ITEMS.filter(item =>
    !item.hidden &&
    (!item.flagKey || featureFlags[item.flagKey]) &&
    (!item.roles || item.roles.includes(user?.role)) &&
    (!item.excludeRoles || !item.excludeRoles.includes(user?.role)) &&
    (!item.when || flags[item.when])
  );

  return (
    <nav className="h-full flex items-center min-w-0 flex-1 gap-4">
      <NavLink to="/" className="nx-top-logo flex-shrink-0" aria-label="AltiusNxt home">
        <img src="/altius-logo.png" alt="AltiusNxt" className="h-[42px] w-auto -my-2 -ml-[6px]" />
      </NavLink>
      <div className="flex items-center gap-0.5 h-full min-w-0 overflow-x-auto scrollbar-none">
        {items.map(item => <NavItem key={item.to} item={item} isActive={item.matches(pathname)} />)}
      </div>
    </nav>
  );
}
