import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Search, Bell, Plus, CheckCircle, X, MoreHorizontal, ChevronDown, Settings as SettingsIcon, ArrowLeft, CalendarDays, Fingerprint, Home, Clock, Gift, Receipt, UserRound, CalendarCheck, LogOut, MonitorSmartphone } from 'lucide-react';
import { serviceByKey, tabsOf, BASE as SETTINGS_BASE } from '../../pages/settings/serviceCatalog';
import { operationsWorkspaceFor, tabHref } from '../../pages/moreservices/operationsWorkspaces';
import WorkspaceTabs from './WorkspaceTabs';
import BellPanel from './BellPanel';
import { HeaderModule } from './Sidebar';
import subNavIcon from './subNavIcon';
import { useWorkspaceBadges } from '../../utils/workspaceBadges';
import { useChat } from '../../context/ChatContext';
import { useAuth } from '../../context/AuthContext';
import { useFeatureFlags } from '../../context/FeatureFlagsContext';
import { roleLabel, isFullAccess } from '../../utils/roles';
import { PhotoAvatar, ImgWithFallback } from '../ui';
import api from '../../utils/api';
import { askConfirm } from '../../utils/confirm';

/* Today's presence, as the employees list already reports it. Someone on
 * approved leave still reads as 'yetToCheckIn' here — the list endpoint
 * derives presence from the attendance row alone — so this deliberately does
 * not claim to show leave. */
const PRESENCE = {
  in:           { label: 'In',  className: 'text-emerald-600 dark:text-emerald-400' },
  out:          { label: 'Out', className: 'text-slate-400 dark:text-slate-500' },
  yetToCheckIn: null,
};

const PresenceTag = ({ presence }) => {
  const p = PRESENCE[presence];
  if (!p) return null;
  return <span className={`text-[11px] font-semibold flex-shrink-0 ${p.className}`}>{p.label}</span>;
};

/* ── Section detection ─────────────────────────────────────────────── */
function getSection(pathname) {
  // Settings is its own section. Without this it fell through to 'home', so a
  // service workspace sat under My Space's tabs and the Overview / Dashboard /
  // Calendar / Profile sub-bar — three stacked bars where there should be one.
  // Change history records what the configuration screens did, so it belongs
  // to the same section they do rather than announcing itself as its own area.
  if (pathname.startsWith('/settings') || pathname.startsWith('/audit')) return 'settings';
  // Shift Change sits in the Attendance bar, so it has to resolve to that
  // section too — otherwise clicking its tab swaps the whole navy bar to
  // Home's and the user is somewhere else entirely.
  if (pathname.startsWith('/attendance') || pathname.startsWith('/shift-change')) return 'attendance';
  if (pathname.startsWith('/time-tracker')) return 'timetracker';
  if (pathname.startsWith('/calendar') || pathname.startsWith('/holidays')) return 'leavetracker';
  if (['/team-space', '/team/', '/approvals', '/privacy', '/organization', '/org-chart', '/dept-tree', '/headcount', '/announcements',
       '/policies', '/policy-library', '/birthdays', '/new-hires', '/directory', '/companies'].some(p => pathname.startsWith(p))) return 'people';
  if (pathname.startsWith('/leave-tracker') || pathname === '/leave' ||
      pathname.startsWith('/wfh') || pathname.startsWith('/comp-off') ||
      pathname.startsWith('/leave-calendar') || pathname.startsWith('/leave-encashment')) return 'leavetracker';
  if (pathname.startsWith('/performance')) return 'performance';
  if (pathname.startsWith('/more-services') || pathname.startsWith('/documents') || pathname.startsWith('/benefits')) return 'moreservices';
  if (pathname.startsWith('/employees') || pathname.startsWith('/employee-records') || pathname.startsWith('/registrations')) return 'employeemaster';
  if (pathname.startsWith('/my-apps') || pathname.startsWith('/api-connections')) return 'nxtapps';
  if (pathname.startsWith('/payroll')) return 'payroll';
  if (pathname.startsWith('/reports') ||
      pathname.startsWith('/shifts') || pathname.startsWith('/shift-roster') ||
      pathname.startsWith('/daily-attendance')) return 'reports';
  return 'home';
}

/* ── Which Home sub-tab is active ─────────────────────────────────── */
function getHomeTab(pathname) {
  if (['/team-space', '/team/', '/approvals', '/privacy', '/attendance/team'].some(p => pathname.startsWith(p))) return 'team';
  if (['/organization', '/org-chart', '/dept-tree', '/headcount', '/announcements', '/policies', '/policy-library',
       '/birthdays', '/new-hires', '/directory', '/companies', '/holidays'].some(p => pathname.startsWith(p))) return 'organization';
  return 'myspace';
}

/* ── Full nav config ─────────────────────────────────────────────── */
const APPROVER_ROLES = ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'];
const NAV = {
  /* People: everything about colleagues in one place (was Home → Team and
   * Home → Organization). Ordered by how often people need it; the tail
   * folds into the "…" menu on narrow screens. */
  people: {
    label: 'People',
    // Ordered: My Team, Approvals, Org Chart, Announcements, Policies,
    // Birthdays up front (the most-used tabs), then everything else in its
    // old order. Approvals stays role-gated below, so a Team Member simply
    // never sees it here — no per-role branching needed for that row to
    // read "My Team, Org Chart, Announcements, Policies, Birthdays, rest".
    links: [
      { to: '/team-space',      label: 'My Team' },
      { to: '/team/approvals',  label: 'Approvals',     roles: APPROVER_ROLES, flagKey: 'approvals' },
      { to: '/org-chart',       label: 'Org Chart', flagKey: 'orgChart' },
      { to: '/announcements',   label: 'Announcements', flagKey: 'announcements' },
      { to: '/policies',        label: 'Policies' },
      { to: '/birthdays',       label: 'Birthdays' },
      { to: '/team/wall',       label: 'Wall', flagKey: 'wall' },
      // Reintroduced behind a flag (Settings -> Features -> People Sub-tabs),
      // seeded off in migrate_feature_flags_subtabs.js so round 6's hide
      // stays the visible default until an admin opts back in.
      { to: '/team/inbox',      label: 'Inbox', flagKey: 'inbox' },
      { to: '/privacy',         label: 'Privacy', flagKey: 'privacy' },
      { to: '/team/hiring',     label: 'Hiring', flagKey: 'hiring' },
      { to: '/team/onboarding', label: 'Onboarding',    roles: APPROVER_ROLES, flagKey: 'onboarding' },
      { to: '/team/reportees',  label: 'Reportees',     roles: APPROVER_ROLES, flagKey: 'reportees' },
      { to: '/team/calendar',   label: 'Team Calendar', roles: APPROVER_ROLES, flagKey: 'teamCalendar' },
      { to: '/directory',       label: 'Directory', flagKey: 'directory' },
      { to: '/new-hires',       label: 'New Hires' },
      { to: '/dept-tree',       label: 'Departments' },
      { to: '/headcount',       label: 'Headcount', roles: ['admin', 'director', 'hr_admin'] },
      { to: '/organization',    label: 'Company' },
      { to: '/team/list',       label: 'Team List',     roles: APPROVER_ROLES },
      { to: '/team/projects',   label: 'Projects' },
      // Team Incharge excluded on purpose — ex-employee records are not part
      // of a Team Lead's view, unlike the rest of APPROVER_ROLES above.
      { to: '/team/ex-employees', label: 'Ex-Employees', roles: ['admin', 'director', 'hr_admin', 'manager'] },
    ],
  },
  home: {
    primaryTabs: [
      { key: 'myspace',      label: 'My Space',     to: '/' },
      { key: 'team',         label: 'Team',         to: '/team-space' },
      { key: 'organization', label: 'Organization', to: '/organization' },
    ],
    subNav: {
      myspace: [
        { to: '/',          label: 'Overview',   exact: true },
        { to: '/dashboard', label: 'Dashboard'               },
        { to: '/requests',  label: 'My Requests'             },
        { to: '/calendar',  label: 'Calendar'                },
        { to: '/profile',   label: 'Profile'                 },
      ],
      team: [
        { to: '/team-space',      label: 'Team Space' },
        { to: '/team/wall',       label: 'Wall', flagKey: 'wall' },
        { to: '/team/inbox',      label: 'Inbox', flagKey: 'inbox' },
        { to: '/privacy',         label: 'Privacy', flagKey: 'privacy' },
        { to: '/team/hiring',     label: 'Hiring', flagKey: 'hiring' },
        // Reportees / Team List / Ex-Employees are approver-only: they are the
        // reporting line looked at three ways, and reportsScope() has nothing
        // to scope by for someone with no reports.
        { to: '/team/reportees',  label: 'Reportees', flagKey: 'reportees',
          roles: ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'] },
        { to: '/team/department', label: 'Department' },
        { to: '/team/list',       label: 'Team List',
          roles: ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'] },
        { to: '/team/projects',   label: 'Projects'   },
        { to: '/team/peers',      label: 'Peers'      },
        // Team Incharge excluded on purpose — ex-employee records are not
        // part of a Team Lead's view, unlike Team List just above.
        { to: '/team/ex-employees', label: 'Ex-Employees',
          roles: ['admin', 'director', 'hr_admin', 'manager'] },
        // Missing entirely until now — the route (/team/approvals) has
        // existed all along, and the guided tour even tells people to
        // "click Home → Team → Approvals", but there was no link here for
        // it to click. A Team Incharge (or manager) had no way to reach
        // their approval queue except by typing the URL or going through
        // Operations → Leave Approvals, an unrelated menu.
        { to: '/team/approvals',  label: 'Approvals', flagKey: 'approvals',
          roles: ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'] },
        { to: '/team/onboarding', label: 'Onboarding', flagKey: 'onboarding',
          roles: ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'] },
      ],
      organization: [
        { to: '/organization', label: 'Overview'          },
        { to: '/org-chart',    label: 'Employee Tree', flagKey: 'orgChart' },
        { to: '/dept-tree',    label: 'Department Tree'   },
        { to: '/headcount',    label: 'Headcount', roles: ['admin', 'director', 'hr_admin'] },
        { to: '/announcements',label: 'Announcements', flagKey: 'announcements' },
        { to: '/policies',     label: 'Policies'          },
        { to: '/birthdays',    label: 'Birthday Folks'    },
        { to: '/new-hires',    label: 'New Hires'         },
        { to: '/directory',    label: 'Directory', flagKey: 'directory' },
      ],
    },
  },
  attendance: {
    label: 'Attendance',
    landingPath: '/attendance',
    primaryTabs: [
      { key: 'my',             label: 'My Attendance',    to: '/attendance/my', flagKey: 'attendanceMyAttendance' },
      { key: 'team',           label: 'Team',             to: '/attendance/team', flagKey: 'attendanceTeam',
        roles: ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'] },
      // Regularization and On Duty can each be switched off in Configuration →
      // Methods, and the route refuses the request when they are. `method`
      // carries that through so a switched-off feature loses its tab instead
      // of offering a tab that lands on a 403.
      // These three share one flag (attendanceRequests) — they collapse into
      // a single "Requests" dropdown in the tab row, so the toggle at
      // Settings -> Features governs that whole group, not each route.
      { key: 'regularization', label: 'Regularization',   to: '/attendance/regularization', group: 'Requests', method: 'regularization', flagKey: 'attendanceRequests' },
      { key: 'onduty',         label: 'On Duty',          to: '/attendance/on-duty', group: 'Requests',        method: 'onDuty', flagKey: 'attendanceRequests' },
      { key: 'shiftchange',    label: 'Shift Change',     to: '/shift-change', group: 'Requests', flagKey: 'attendanceRequests' },
      // Timesheets and Location History collapse into "Work hours".
      { key: 'timesheets',     label: 'Timesheets',       to: '/attendance/timesheets', group: 'Work hours', flagKey: 'attendanceWorkHours' },
      // Shift Swap and Roster collapse into "Shifts".
      { key: 'shiftswap',      label: 'Shift Swap',       to: '/attendance/shift-swap', group: 'Shifts', flagKey: 'attendanceShifts' },
      { key: 'roster',         label: 'Roster',           to: '/attendance/roster', group: 'Shifts', flagKey: 'attendanceShifts',
        roles: ['admin', 'director', 'hr_admin', 'manager'] },
      { key: 'location',       label: 'Location History', to: '/attendance/location', group: 'Work hours', flagKey: 'attendanceWorkHours' },
      { key: 'monthclose',     label: 'Month close',      to: '/attendance/month-close', flagKey: 'attendanceMonthClose',
        roles: ['admin', 'director', 'hr_admin'] },
    ],
    // '__landing__' on the tile page and on anything without a tab of its own
    // (check-in, a single day's detail) so nothing is highlighted misleadingly.
    getActiveTab: p => {
      if (p.startsWith('/shift-change'))            return 'shiftchange';
      if (p.startsWith('/attendance/my'))           return 'my';
      if (p.startsWith('/attendance/team'))         return 'team';
      if (p.startsWith('/attendance/regularization'))return 'regularization';
      if (p.startsWith('/attendance/on-duty'))      return 'onduty';
      if (p.startsWith('/attendance/location'))     return 'location';
      if (p.startsWith('/attendance/timesheets'))   return 'timesheets';
      if (p.startsWith('/attendance/shift-swap'))   return 'shiftswap';
      if (p.startsWith('/attendance/roster') || p.startsWith('/attendance/night-safety')) return 'roster';
      if (p.startsWith('/attendance/overtime'))     return 'overtime';
      if (p.startsWith('/attendance/month-close'))  return 'monthclose';
      return '__landing__';
    },
  },
  // Settings draws its own left-hand content in the navy bar — the service
  // name and its tabs — so it declares neither primary tabs nor a sub-nav.
  settings: {
    label: 'Settings',
    isLanding: true,
    landingPath: '/settings',
  },
  timetracker: {
    label: 'Time Tracker',
    isLanding: true,
    landingPath: '/time-tracker',
  },
  leavetracker: {
    label: 'Leave Tracker',
    primaryTabs: [
      { key: 'mydata',   label: 'My Data',  to: '/leave-tracker/summary', flagKey: 'leaveMyData'  },
      // The Leave Tracker had no Team tab at all, so a manager could see their
      // own balance but never their reports' — the one thing the reference
      // puts here.
      { key: 'team',     label: 'Team',     to: '/leave-tracker/team', flagKey: 'leaveTeam',
        roles: ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'] },
      { key: 'holidays', label: 'Holidays', to: '/leave-tracker/holidays', flagKey: 'leaveHolidays' },
      // Year-end is hard-removed from this row (like Policy Library from
      // People's), not flag-gated — its route (/leave-tracker/year-end) and
      // backend stay reachable by direct link, just not from this tab row.
    ],
    // '__landing__' signals "we're on the root /leave-tracker page" — no tab highlighted,
    // and subNav['__landing__'] is undefined so the white sub-nav bar stays hidden.
    getActiveTab: p => {
      if (p === '/leave-tracker')                                              return '__landing__';
      if (p.startsWith('/leave-tracker/team'))                                 return 'team';
      if (p.startsWith('/leave-tracker/year-end'))                             return 'yearend';
      if (p.startsWith('/leave-tracker/holidays') || p.startsWith('/leave-tracker/working-days') || p.startsWith('/leave-tracker/weekends')) return 'holidays';
      return 'mydata';
    },
    subNav: {
      mydata: [
        { to: '/leave-tracker/summary',  label: 'Leave Summary'  },
        { to: '/leave-tracker/requests', label: 'Leave Requests' },
        { to: '/leave-tracker/comp-off', label: 'Comp-Off'       },
        { to: '/wfh',                    label: 'WFH Requests'   },
      ],
      // The workspace draws its own tab strip, the same way Operations does,
      // so the white sub-nav bar stays out of its way.
      holidays: [
        { to: '/leave-tracker/holidays',     label: 'Holidays'                                   },
        { to: '/leave-tracker/working-days', label: 'Exception Working Day', roles: ['admin','director','hr_admin'] },
        { to: '/leave-tracker/weekends',     label: 'Weekend Rules', roles: ['admin','director','hr_admin'] },
      ],
    },
  },
  performance: {
    label: 'Performance',
    primaryTabs: [
      { key: 'mydata',  label: 'My Data',          to: '/performance/goals'  },
      { key: 'skills',  label: 'Skill Set Matrix',  to: '/performance/skills' },
    ],
    getActiveTab: p => p.startsWith('/performance/skills') ? 'skills' : 'mydata',
    subNav: {
      mydata:  [
        { to: '/performance/goals',   label: 'Goals'   },
        { to: '/performance',         label: 'Reviews', exact: true },
      ],
      skills: [{ to: '/performance/skills', label: 'Skill Matrix' }],
    },
  },
  moreservices: {
    label: 'More Services',
    primaryTabs: [
      // Operations was relocated to the left sidebar rail (Sidebar.jsx). It has
      // no sub-nav row: Services is the back arrow and the sidebar target, and
      // everything else is a tile on that grid or a workspace in the navy bar.
      { key: 'files',        label: 'Files',               to: '/more-services/files', flagKey: 'files'        },
      // Travel, Compensation, Concerns, Desks, Perks and Benefits were hard-
      // removed in round 6; reintroduced here behind a flag each (Settings ->
      // Features -> Services Sub-tabs), seeded off in
      // migrate_feature_flags_subtabs.js so round 6's hide stays the visible
      // default until an admin opts back in.
      { key: 'travel',       label: 'Travel',              to: '/more-services/travel', flagKey: 'travel'       },
      { key: 'compensation', label: 'Compensation',        to: '/more-services/compensation', flagKey: 'compensation' },
      { key: 'assets',       label: 'Assets',              to: '/more-services/assets', flagKey: 'assets'       },
      { key: 'hrletters',    label: 'HR Letters',          to: '/more-services/hr-letters', flagKey: 'hrLetters'   },
      { key: 'concerns',     label: 'Concerns',            to: '/more-services/concerns', flagKey: 'concerns'     },
      { key: 'desks',        label: 'Desks',               to: '/more-services/desks', flagKey: 'desks'        },
      { key: 'learning',     label: 'Learning',            to: '/more-services/learning', flagKey: 'learning'     },
      { key: 'perks',        label: 'Perks',               to: '/more-services/perks', flagKey: 'perks'        },
      { key: 'benefits',     label: 'Benefits',            to: '/benefits', flagKey: 'benefits'                   },
    ],
    getActiveTab: p => {
      if (p.startsWith('/more-services/operations'))   return 'operations';
      if (p.startsWith('/more-services/travel'))       return 'travel';
      if (p.startsWith('/more-services/compensation')) return 'compensation';
      if (p.startsWith('/more-services/assets'))       return 'assets';
      if (p.startsWith('/more-services/hr-letters'))   return 'hrletters';
      if (p.startsWith('/more-services/concerns'))     return 'concerns';
      if (p.startsWith('/more-services/desks'))        return 'desks';
      if (p.startsWith('/more-services/learning'))     return 'learning';
      if (p.startsWith('/more-services/perks'))        return 'perks';
      if (p.startsWith('/benefits'))                   return 'benefits';
      return 'files';
    },
    subNav: {
      files:        [{ to: '/more-services/files',        label: 'Document Storage' }],
      travel:       [{ to: '/more-services/travel',       label: 'Travel Requests'  }],
      compensation: [{ to: '/more-services/compensation', label: 'Claims'           }],
      assets:       [{ to: '/more-services/assets',       label: 'Company Items'    }],
      hrletters:    [
        { to: '/more-services/hr-letters',            label: 'Letter Requests'  },
        { to: '/more-services/hr-letters/my-letters', label: 'My Letters'       },
        { to: '/more-services/hr-letters/issue',      label: 'Issue Letters',    roles: ['admin', 'director', 'hr_admin'] },
        { to: '/more-services/hr-letters/templates',  label: 'Letter Templates', roles: ['admin', 'director', 'hr_admin'] },
      ],
      concerns:     [{ to: '/more-services/concerns',     label: 'Concerns & My Data' }],
      desks:        [{ to: '/more-services/desks',        label: 'Desk Booking'     }],
      learning:     [{ to: '/more-services/learning',     label: 'My Learning'      }],
      perks:        [{ to: '/more-services/perks',        label: 'Perks & Benefits' }],
      benefits:     [{ to: '/benefits',                   label: 'My Benefits'      }],
    },
  },
  employeemaster: {
    label: 'Employees',
    primaryTabs: [
      // Employee management is HR / Super Admin only (Team Leads excluded).
      { key: 'employees', label: 'Employees', to: '/employees', roles: ['admin', 'director', 'hr_admin'] },
      { key: 'registrations', label: 'Registrations', to: '/registrations', roles: ['admin', 'director', 'hr_admin'] },
      { key: 'records', label: 'Records Setup', to: '/employee-records', roles: ['admin', 'director', 'hr_admin'] },
    ],
    getActiveTab: p => p.startsWith('/registrations') ? 'registrations' : p.startsWith('/employee-records') ? 'records' : 'employees',
    subNav: {
      // No second-tier row for 'employees' — the primary tab above already
      // reads "Employees"; a single-item sub-nav repeating the same label
      // was pure redundancy. subNavItems.length > 0 gates the whole white
      // bar, so an empty array here just cleanly hides it.
      employees: [],
      registrations: [{ to: '/registrations', label: 'Registrations' }],
      records: [],
    },
  },
  nxtapps: {
    label: 'NXT Apps',
    primaryTabs: [
      { key: 'myapps', label: 'My Apps', to: '/my-apps' },
      // Same role gate as the /api-connections route itself (admin/director/hr_admin) —
      // other roles never see this tab, matching who can actually use the page.
      { key: 'apiconnections', label: 'API Connections', to: '/api-connections', roles: ['admin', 'director', 'hr_admin'] },
    ],
    getActiveTab: p => p.startsWith('/api-connections') ? 'apiconnections' : 'myapps',
    subNav: {
      myapps: [{ to: '/my-apps', label: 'My Apps' }],
      apiconnections: [{ to: '/api-connections', label: 'API Connections' }],
    },
  },
  reports: {
    // Not `isLanding` any more: that flag suppresses the tab row entirely
    // (see the `!config.isLanding` guard below), which left the Reports bar
    // empty and Configuration reachable only by typing the URL. Reports now
    // carries tabs the way Payroll does, with the catalog as the first one.
    label: 'Reports',
    landingPath: '/reports',
    primaryTabs: [
      { key: 'reports', label: 'Reports', to: '/reports' },
      { key: 'insights', label: 'People Insights', to: '/reports/insights', roles: ['admin', 'director', 'hr_admin'] },
      // Same role gate as the configuration route itself.
      {
        key: 'configuration',
        label: 'Configuration',
        to: '/reports/configuration',
        roles: ['admin', 'director', 'hr_admin'],
      },
    ],
    getActiveTab: p => (p.startsWith('/reports/configuration') ? 'configuration' : p.startsWith('/reports/insights') ? 'insights' : 'reports'),
  },
  payroll: {
    label: 'Payroll',
    primaryTabs: [
      { key: 'mypayroll',      label: 'My Pay',         to: '/payroll/my' },
      { key: 'taxdeclaration', label: 'Tax Declaration', to: '/payroll/tax-declaration' },
      { key: 'team',           label: 'Team',            to: '/payroll/team',   roles: ['admin', 'director', 'hr_admin', 'manager'] },
      { key: 'payrollrun',     label: 'Payroll Run',     to: '/payroll/run',    roles: ['admin', 'director', 'hr_admin'] },
      { key: 'salarysetup',    label: 'Salary Setup',    to: '/payroll/setup',  roles: ['admin', 'director', 'hr_admin'] },
      { key: 'compliance',     label: 'Compliance',      to: '/payroll/compliance', roles: ['admin', 'director', 'hr_admin'] },
    ],
    getActiveTab: p => {
      if (p.startsWith('/payroll/tax-declaration') || p.startsWith('/payroll/declarations')) return 'taxdeclaration';
      if (p.startsWith('/payroll/team')) return 'team';
      if (p.startsWith('/payroll/run') || p.startsWith('/payroll/increments') || p.startsWith('/payroll/increment-planning') || p.startsWith('/payroll/safety') || p.startsWith('/payroll/bank-transfers') || p.startsWith('/payroll/lop-correction') || p.startsWith('/payroll/parallel-test')) return 'payrollrun';
      if (p.startsWith('/payroll/setup') || p.startsWith('/payroll/templates') || p.startsWith('/payroll/ctc-calculator') || p.startsWith('/payroll/pay-groups') || p.startsWith('/payroll/opening-balances')) return 'salarysetup';
      if (p.startsWith('/payroll/compliance') || p.startsWith('/payroll/pf-ecr') || p.startsWith('/payroll/lwf') || p.startsWith('/payroll/adjustments') || p.startsWith('/payroll/loans') ||
          p.startsWith('/payroll/tax-slabs') || p.startsWith('/payroll/wage-rules') || p.startsWith('/payroll/settings') || p.startsWith('/payroll/declaration-windows')) return 'compliance';
      return 'mypayroll';
    },
    subNav: {
      mypayroll:      [{ to: '/payroll/my', label: 'My Payslips' }],
      taxdeclaration: [
        { to: '/payroll/tax-declaration', label: 'Tax Declaration' },
        { to: '/payroll/declarations',    label: 'Approvals', roles: ['admin', 'director', 'hr_admin'] },
      ],
      team:           [{ to: '/payroll/team', label: 'Team Payroll', roles: ['admin', 'director', 'hr_admin', 'manager'] }],
      payrollrun: [
        { to: '/payroll/run',        label: 'Run Payroll',           roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/safety',     label: 'Run Safety',            roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/increments', label: 'Increments & Arrears',  roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/increment-planning', label: 'Increment Planning', roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/bank-transfers', label: 'Bank Transfers',   roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/lop-correction', label: 'Unpaid-day Fix',   roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/parallel-test',  label: 'Parallel Test',    roles: ['admin', 'director', 'hr_admin'] },
      ],
      salarysetup: [
        { to: '/payroll/setup',     label: 'Salary Setup',     roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/templates', label: 'Salary Templates', roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/ctc-calculator', label: 'Offer Calculator', roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/pay-groups',     label: 'Pay Groups',       roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/opening-balances', label: 'Opening Balances', roles: ['admin', 'director', 'hr_admin'] },
      ],
      compliance: [
        { to: '/payroll/compliance',          label: 'Compliance Reports',  roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/pf-ecr',              label: 'PF Return (ECR)',     roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/compliance-calendar', label: 'Due Dates',           roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/lwf',                 label: 'Labour Welfare Fund', roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/adjustments',         label: 'Adjustments',         roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/loans',               label: 'Loans',                roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/tax-slabs',           label: 'Tax Slabs',            roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/wage-rules',          label: 'Wage Rules',           roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/settings',            label: 'Compliance Settings', roles: ['admin', 'director', 'hr_admin'] },
        { to: '/payroll/declaration-windows', label: 'Declaration Windows', roles: ['admin', 'director', 'hr_admin'] },
      ],
    },
  },
};

/* ── SubNavLink ──────────────────────────────────────────────────── */
// Active-state is now decided by the parent (SubNav) so we can pick a
// single best-match — preventing the case where `/payroll/setup` lit up
// both "Payroll Report" (/payroll) and "Salary Setup" (/payroll/setup).
const SubNavLink = React.memo(function SubNavLink({ to, label, isActive }) {
  const Icon = subNavIcon(label);
  return (
    <NavLink to={to}
      className={`nx-sub group relative h-full flex items-center gap-1.5 text-[13px] whitespace-nowrap transition-colors duration-200 tracking-[-0.01em]
        ${isActive
          ? 'text-[#17113d] font-semibold'
          : 'text-[#6b6b7b] dark:text-slate-300 font-medium hover:text-[#17113d] dark:hover:text-white'
        }`}>
      <span className={`nx-sub-ico ${isActive ? 'nx-sub-ico-on' : ''}`}><Icon size={14} strokeWidth={isActive ? 2.2 : 1.9} /></span>
      {label}
      {isActive && <span className="nx-ul absolute left-0 right-0 bottom-0 h-[2.5px] rounded-t bg-[#2a2260]" />}
    </NavLink>
  );
});

/* ── SubNav (grouped dropdowns + overflow "More") ─────────────────── */
/** Items are either a link ({to, label}) or a group ({label, children}). Groups
 *  render as a dropdown so a busy module (Payroll, Attendance) shows a handful
 *  of clear headings instead of a dozen cramped tabs. Whatever still does not
 *  fit goes behind the "More" button, and the active page is always kept
 *  visible. */
const ICON_PAD = 22;   // icon + gap in front of every tab
const CHEV_PAD = 16;   // chevron on a group
function SubNav({ items }) {
  const location = useLocation();
  const containerRef = React.useRef(null);
  const measureRef   = React.useRef(null);
  const [visibleCount, setVisibleCount] = React.useState(items.length);
  const [showMore, setShowMore] = React.useState(false);
  const [openGroup, setOpenGroup] = React.useState(null); // {label, left, top}
  const moreRef = React.useRef();

  React.useEffect(() => {
    const h = (e) => {
      if (moreRef.current && !moreRef.current.contains(e.target)) setShowMore(false);
      if (!e.target.closest?.('[data-subnav-group]')) setOpenGroup(null);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  React.useEffect(() => { setShowMore(false); setOpenGroup(null); }, [location.pathname]);

  // Best-match active leaf: the longest `to` that matches the pathname, so
  // `/payroll/setup` lights up "Salary Setup" and not "Payroll".
  const leaves = items.flatMap(i => i.children || [i]);
  const activeLeaf = (() => {
    let best = null, bestLen = -1;
    leaves.forEach(item => {
      const matches = item.exact
        ? location.pathname === item.to
        : (item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to));
      if (matches && item.to.length > bestLen) { best = item; bestLen = item.to.length; }
    });
    return best;
  })();
  const isActiveEntry = (e) => (e.children ? e.children.includes(activeLeaf) : e === activeLeaf);
  const activeIdx = items.findIndex(isActiveEntry);

  // Measure every entry off-screen, then keep as many as fit. If the active
  // entry would be pushed out, reserve room for it and keep it visible.
  React.useEffect(() => {
    const recompute = () => {
      const container = containerRef.current, measure = measureRef.current;
      if (!container || !measure) return;
      const gap = 28;
      const widths = Array.from(measure.children).map(c => c.offsetWidth);
      const total = widths.reduce((a, w, i) => a + w + (i ? gap : 0), 0);
      if (total <= container.clientWidth) { setVisibleCount(items.length); return; }
      const available = container.clientWidth - 90; // room for More
      const reserve = activeIdx >= 0 ? widths[activeIdx] + gap : 0;
      let used = 0, fit = 0;
      for (let i = 0; i < widths.length; i++) {
        if (i === activeIdx) continue;
        const w = widths[i] + (fit > 0 ? gap : 0);
        if (used + w + reserve > available) break;
        used += w; fit++;
      }
      setVisibleCount(Math.max(1, fit));
    };
    recompute();
    const ro = new ResizeObserver(recompute);
    if (containerRef.current) ro.observe(containerRef.current);
    window.addEventListener('resize', recompute);
    return () => { ro.disconnect(); window.removeEventListener('resize', recompute); };
  }, [items, activeIdx]);

  // Order is preserved; the active entry stays visible even if it did not fit.
  const others = items.filter((_, i) => i !== activeIdx);
  const visibleSet = new Set(others.slice(0, visibleCount));
  if (activeIdx >= 0) visibleSet.add(items[activeIdx]);
  const visible  = items.filter(i => visibleSet.has(i));
  const overflow = items.filter(i => !visibleSet.has(i));

  const openMenu = (e, g) => {
    const r = e.currentTarget.getBoundingClientRect();
    setOpenGroup(o => (o?.label === g.label ? null : { label: g.label, left: r.left, top: r.bottom }));
  };
  const openEntry = openGroup ? items.find(i => i.children && i.label === openGroup.label) : null;

  const rowItem = (item) => {
    if (!item.children) return <SubNavLink key={item.to} to={item.to} label={item.label} isActive={item === activeLeaf} />;
    const on = isActiveEntry(item); const Icon = subNavIcon(item.label); const open = openGroup?.label === item.label;
    return (
      <button key={`g-${item.label}`} type="button" data-subnav-group onClick={(e) => openMenu(e, item)}
        className={`nx-sub group relative h-full flex items-center gap-1.5 text-[13px] whitespace-nowrap transition-colors duration-200 tracking-[-0.01em]
          ${on || open ? 'text-[#17113d] font-semibold' : 'text-[#6b6b7b] font-medium hover:text-[#17113d]'}`}>
        <span className={`nx-sub-ico ${on ? 'nx-sub-ico-on' : ''}`}><Icon size={14} strokeWidth={on ? 2.2 : 1.9} /></span>
        {item.label}
        <ChevronDown size={13} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        {on && <span className="nx-ul absolute left-0 right-0 bottom-0 h-[2.5px] rounded-t bg-[#2a2260]" />}
      </button>
    );
  };
  const menuLink = (item) => (
    <NavLink key={item.to} to={item.to} onClick={() => { setShowMore(false); setOpenGroup(null); }}
      className={`flex items-center px-4 py-2 text-[14px] transition-colors
        ${item === activeLeaf ? 'text-[#2a2260] font-bold bg-blue-50/50' : 'text-slate-600 font-semibold hover:text-slate-900 hover:bg-slate-50'}`}>
      {(() => { const I = subNavIcon(item.label); return <I size={15} className="mr-2.5 opacity-70" />; })()}
      {item.label}
    </NavLink>
  );

  return (
    <div ref={containerRef} className="flex-1 h-full flex items-center justify-between gap-3 min-w-0">
      <div ref={measureRef} className="flex items-center gap-7" aria-hidden="true"
        style={{ position: 'fixed', top: '-9999px', left: '-9999px', visibility: 'hidden' }}>
        {items.map(item => (
          <span key={`m-${item.label}`} className="text-[13.5px] font-semibold whitespace-nowrap"
            style={{ paddingLeft: ICON_PAD, paddingRight: item.children ? CHEV_PAD : 0 }}>{item.label}</span>
        ))}
      </div>

      <div className="flex items-center gap-7 h-full min-w-0">
        {visible.map(rowItem)}
      </div>

      {openEntry && (
        <div data-subnav-group className="fixed bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 min-w-[210px] z-50"
          style={{ left: openGroup.left, top: openGroup.top - 2 }}>
          {openEntry.children.map(menuLink)}
        </div>
      )}

      {overflow.length > 0 && (
        <div ref={moreRef} className="relative flex-shrink-0">
          <button onClick={() => setShowMore(v => !v)}
            className={`h-7 px-2 rounded-md flex items-center gap-1 text-[12.5px] font-semibold transition-all
              ${showMore ? 'bg-slate-100 text-[#2a2260]' : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'}`}
            aria-label="More options" title={`${overflow.length} more`}>
            <MoreHorizontal size={18} strokeWidth={2.2} /> More
          </button>
          {showMore && (
            <div className="absolute right-0 top-[36px] bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 min-w-[210px] z-50">
              {overflow.map(item => item.children ? (
                <div key={`og-${item.label}`}>
                  <p className="px-4 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">{item.label}</p>
                  {item.children.map(menuLink)}
                </div>) : menuLink(item))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Topbar ──────────────────────────────────────────────────────── */
export default function Topbar() {
  const { user, logout } = useAuth();
  const { flags: featureFlags } = useFeatureFlags();
  // /settings is already restricted to admin, director and HR by its route.
  // Showing the way in to everybody else meant a team member could click a
  // gear and be bounced, which reads as broken rather than as not-for-you.
  const canOpenSettings = isFullAccess(user);
  const location = useLocation();
  const navigate = useNavigate();

  const [showNotifs, setShowNotifs]               = useState(false);
  const [notifications, setNotifications]         = useState([]);
  const [unreadCount, setUnreadCount]             = useState(0);
  // Real-time chat unread counter — driven by the WebSocket context so the
  // badge updates instantly when a new DM arrives, no polling needed.
  // notificationTick fires every time a 'notification' event lands on the
  // WS so the bell re-fetches without waiting for the 60-second poll.
  const { notificationTick } = useChat();
  const [showUserMenu, setShowUserMenu]           = useState(false);
  const [showQuickActions, setShowQuickActions]   = useState(false);
  const [showSearch, setShowSearch]               = useState(false);
  const [searchQuery, setSearchQuery]             = useState('');
  const [people, setPeople]                       = useState([]);
  const [searchLoading, setSearchLoading]         = useState(false);
  const notifRef       = useRef();
  const userMenuRef    = useRef();
  const quickActionsRef= useRef();
  const searchRef      = useRef();
  const searchDebounce = useRef();

  const closeSearch = useCallback(() => {
    setSearchQuery('');
    setPeople([]);
    setSearchLoading(false);
  }, []);

  const openEmployee = useCallback((id) => {
    setShowSearch(false);
    closeSearch();
    navigate(`/employees/${id}`);
  }, [closeSearch, navigate]);

  // The magnifying glass promised "Search employees, pages..." but only ever
  // filtered a five-item array of page links — the employee half was never
  // wired to anything. /employees already returns photo, code, designation and
  // today's presence in one call, so the row can be built without a second
  // request.
  useEffect(() => {
    clearTimeout(searchDebounce.current);
    const q = searchQuery.trim();
    if (!showSearch || q.length < 2) { setPeople([]); setSearchLoading(false); return; }
    setSearchLoading(true);
    searchDebounce.current = setTimeout(() => {
      api.get(`/employees?search=${encodeURIComponent(q)}&status=active&limit=6`)
        .then(r => setPeople(r.data.data || []))
        .catch(() => setPeople([]))
        .finally(() => setSearchLoading(false));
    }, 250);
    return () => clearTimeout(searchDebounce.current);
  }, [searchQuery, showSearch]);

  /* Which attendance methods are switched on, fetched once and only after the
   * user first enters the Attendance section — this bar is mounted on every
   * page, and the answer is irrelevant everywhere else. Defaults to on, so a
   * failed load shows every tab rather than silently hiding features. */
  const [methods, setMethods] = useState(null);
  const inAttendance = getSection(location.pathname) === 'attendance';
  useEffect(() => {
    if (!inAttendance || methods) return;
    api.get('/attendance-config/methods')
      .then(r => setMethods(r.data?.data || {}))
      .catch(() => setMethods({}));
  }, [inAttendance, methods]);

  const pageMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [
      { label: 'Employees', to: '/employees', roles: ['admin', 'director', 'hr_admin'] },
      { label: 'Attendance', to: '/attendance/my' },
      { label: 'Leave Tracker', to: '/leave-tracker/summary' },
      { label: 'Reports', to: '/reports', roles: ['admin', 'director', 'hr_admin', 'manager'] },
      { label: 'Announcements', to: '/announcements' },
    ].filter(i => !i.roles || i.roles.includes(user?.role))
     .filter(i => !q || i.label.toLowerCase().includes(q));
  }, [searchQuery, user?.role]);

  const loadNotifications = useCallback(() => {
    api.get('/notifications').then(r => {
      setNotifications(r.data.data || []);
      setUnreadCount(r.data.unreadCount || 0);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    loadNotifications();
    // Keep the 60-second poll as a safety net for clients whose WS dropped
    // briefly. The WS-driven refresh below covers the normal case instantly.
    const t = setInterval(loadNotifications, 60000);
    return () => clearInterval(t);
  }, [loadNotifications]);

  // Real-time refresh: every time the WebSocket layer reports a new
  // notification, re-fetch /api/notifications. Cheap because the bell is
  // already mounted globally.
  useEffect(() => {
    if (notificationTick > 0) loadNotifications();
  }, [notificationTick, loadNotifications]);

  // ── Document-title unread indicator ──────────────────────────────────────
  // Mirror the badge state into the browser tab title so users who have
  // NxtPeople in a background tab still notice incoming chats / notifs.
  // Prefix the existing title rather than overwriting it so per-page titles
  // (set elsewhere) keep working — restore on cleanup just in case.
  useEffect(() => {
    const base  = document.title.replace(/^\(\d+\)\s/, '');
    document.title = unreadCount > 0 ? `(${unreadCount}) ${base}` : base;
  }, [unreadCount]);

  useEffect(() => {
    const h = e => {
      if (notifRef.current && !notifRef.current.contains(e.target)) setShowNotifs(false);
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) setShowUserMenu(false);
      if (quickActionsRef.current && !quickActionsRef.current.contains(e.target)) setShowQuickActions(false);
      // Clearing here too, not just on the toggle button — closing by clicking
      // away used to leave the old query and its results mounted, so the next
      // open showed a stale list.
      if (searchRef.current && !searchRef.current.contains(e.target)) { setShowSearch(false); closeSearch(); }
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [closeSearch]);

  const markAllRead = async () => {
    await api.put('/notifications/read-all').catch(() => {});
    setNotifications(n => n.map(x => ({ ...x, isRead: true })));
    setUnreadCount(0);
  };

  const handleNotifClick = async (notif) => {
    if (!notif.isRead) {
      await api.put(`/notifications/${notif._id}/read`).catch(() => {});
      setNotifications(n => n.map(x => x._id === notif._id ? { ...x, isRead: true } : x));
      setUnreadCount(c => Math.max(0, c - 1));
    }
    setShowNotifs(false);
    /* Announcement notifications written before the link carried an id still
       say '/', which navigates to the home page you are almost certainly
       already on — the click looked like it did nothing at all. Send those to
       the list rather than nowhere. */
    const to = notif.type === 'announcement' && (!notif.link || notif.link === '/')
      ? '/announcements'
      : notif.link;
    if (to) navigate(to);
  };

  const section    = getSection(location.pathname);
  const config     = NAV[section];
  const isHome     = section === 'home';
  const homeTab    = isHome ? getHomeTab(location.pathname) : null;

  // Strip nav entries the current user isn't allowed to see — keeps employees
  // from seeing "Team" / "Daily Attendance" tabs that would just bounce them home.
  const canSee = (entry) => !entry.roles || entry.roles.includes(user?.role);
  // Admin-managed visibility (Settings -> Features). Absence of a flagKey
  // means the entry was never put behind a toggle, so it always shows.
  const flagOn = (entry) => !entry.flagKey || !!featureFlags[entry.flagKey];
  /* Operations is a workspace, not a tab. Zoho shows a bar that says
   * "Operations" and nothing else, then the workspace's own navigation below
   * it. Ours was still offering Files / Travel / Compensation / HR Letters at
   * the top of every Operations page — four destinations nobody standing in
   * Operations is looking for, above two more rows of navigation. */
  const inOperations = location.pathname.startsWith('/more-services/operations');
  /* Leave Tracker and Attendance are workspaces inside Operations, each with
   * its own back button + tab strip already rendered by the page itself
   * (OperationsLeaveTracker.jsx / OperationsAttendance.jsx) — the same shape
   * Zoho uses for these two screens. Above that, this component was still
   * adding a navy "Operations" label and, below that, a second white bar
   * repeating "Services / Leave Tracker / Leave Approvals" — three rows of
   * navigation before any content, where the page's own bar is already the
   * whole answer. */
  const opsWorkspace = operationsWorkspaceFor(location.pathname, location.search);
  const inOperationsWorkspace = !!opsWorkspace;
  const wsBadges = useWorkspaceBadges(opsWorkspace?.base);
  // `method` tabs wait for the methods call rather than flashing in and then
  // disappearing: until the answer is back they are treated as on, matching
  // the default the landing tiles use.
  const methodOn = (entry) => !entry.method || !methods || methods[entry.method] !== false;
  const primaryTabs  = inOperations ? [] : (config?.primaryTabs || []).filter(canSee).filter(methodOn).filter(flagOn);
  const activeTab    = isHome ? homeTab : (config?.getActiveTab?.(location.pathname) || primaryTabs[0]?.key);
  const subNavItems  = (config?.subNav?.[activeTab] || []).filter(canSee).filter(flagOn);
  /* Row 2 is ONE flat list of the area's pages — no section pill plus a
   * second tier. A section with several sub-pages contributes those pages;
   * a section with one contributes itself. "Coming soon" entries are left
   * out: a link that does nothing is noise. Home has no row 2 at all. */
  const rowLinks = (() => {
    if (!config || config.isLanding || section === 'home') return [];
    if (config.links) return config.links.filter(canSee).filter(flagOn);
    const entries = [];
    primaryTabs.filter(t => !t.disabled).forEach(t => {
      const subs = (config.subNav?.[t.key] || []).filter(canSee).filter(flagOn);
      if (subs.length > 1) entries.push({ label: t.label, children: subs });
      else entries.push({ to: t.to, label: t.label, group: t.group });
    });
    if (section === 'leavetracker' && flagOn({ flagKey: 'leaveCalendar' })) entries.push({ to: '/calendar', label: 'Calendar' });
    // A short row stays a plain row of links. A busy one (Payroll, Attendance)
    // collapses related pages under dropdown headings so everything is visible.
    const flat = entries.flatMap(e => e.children || [e]);
    if (flat.length <= 7) return flat;
    const out = [];
    entries.forEach(e => {
      if (e.children) { out.push(e); return; }
      if (e.group) {
        const ex = out.find(o => o.children && o.label === e.group);
        if (ex) ex.children.push({ to: e.to, label: e.label });
        else out.push({ label: e.group, children: [{ to: e.to, label: e.label }] });
        return;
      }
      out.push(e);
    });
    return out.map(o => (o.children && o.children.length === 1 ? o.children[0] : o));
  })();
  const showPrimary  = false;
  const showSub      = !inOperationsWorkspace && rowLinks.length > 1;

  // On /settings/service/<key>/<tab>/... the navy bar carries the workspace's
  // own navigation: a way back, the service name, and its tabs. The workspace
  // itself renders only the section rail and the section, so there is one bar
  // rather than one per component.
  const settingsWorkspace = (() => {
    if (section !== 'settings') return null;
    const [, , , serviceKey, tabKey] = location.pathname.split('/');
    const service = serviceByKey(serviceKey);
    if (!service) return null;
    const tabs = tabsOf(service);
    return { service, tabs, activeTabKey: tabs.find(t => t.key === tabKey)?.key || tabs[0]?.key };
  })();

  return (
    <div className="flex flex-col sticky top-0 z-40">
      {/* ── Row 1: logo · modules · actions ─────────────────────────────── */}
      <div className="nx-topbar h-[58px] flex items-center justify-between px-5 flex-shrink-0 gap-4">
        <HeaderModule />

        {/* Right icons */}
        <div className="flex items-center gap-1.5 text-[#4a4a5a] flex-shrink-0">
          {/* Quick Actions + button */}
          <div className="relative" ref={quickActionsRef}>
            <button
              data-tour="quick-actions"
              onClick={() => setShowQuickActions(v => !v)}
              title="Quick actions"
              className="w-8 h-8 bg-[#2a2260] hover:bg-[#1f184d] text-white rounded-full flex items-center justify-center transition-colors shadow-[0_6px_14px_-8px_rgba(42,34,96,.8)] mr-1"
            >
              <Plus size={16} strokeWidth={2.5} className={`transition-transform duration-300 ${showQuickActions ? 'rotate-45' : ''}`} />
            </button>
            {showQuickActions && (
              <div className="nx-qa absolute right-0 top-[calc(100%+10px)] w-[272px] bg-white dark:bg-[#1f2937] rounded-2xl shadow-[0_24px_48px_-20px_rgba(23,17,61,.45)] z-50 border border-[#ececf2] dark:border-[#374151] p-2.5">
                <p className="px-1.5 pb-2 text-[11px] font-bold uppercase tracking-[.14em] text-[#9a9aa8]">Quick actions</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: 'Leave',       icon: CalendarDays,  bg: '#ecebf6', fg: '#2a2260', to: '/leave-tracker/requests?apply=1' },
                    { label: 'Check in',    icon: Fingerprint,   bg: '#e8f5ec', fg: '#2f8f4e', to: '/attendance/checkin' },
                    { label: 'WFH',         icon: Home,          bg: '#e6f6fc', fg: '#1b7fa6', to: '/wfh' },
                    { label: 'Regularize',  icon: Clock,         bg: '#fdf4e3', fg: '#a06a0a', to: '/attendance/regularization' },
                    { label: 'Comp-off',    icon: Gift,          bg: '#fdeeee', fg: '#b84a4a', to: '/leave-tracker/comp-off' },
                    { label: 'Claim',       icon: Receipt,       bg: '#f4eefb', fg: '#6b4ba8', to: '/more-services/compensation' },
                  ].map(({ label, icon: Icon, bg, fg, to }, i) => (
                    <button key={label} onClick={() => { navigate(to); setShowQuickActions(false); }}
                      style={{ animationDelay: `${i * 35}ms` }}
                      className="nx-qa-item group flex flex-col items-center gap-1.5 rounded-xl py-3 hover:bg-[#f6f6f9] dark:hover:bg-[#374151] transition-colors">
                      <span className="w-9 h-9 rounded-xl flex items-center justify-center transition-transform group-hover:scale-110" style={{ background: bg, color: fg }}><Icon size={17} /></span>
                      <span className="text-[12px] font-medium text-[#34324b] dark:text-slate-200">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          {/* Search */}
          <div className="relative" ref={searchRef}>
            <button
              onClick={() => { setShowSearch(false); closeSearch(); window.dispatchEvent(new Event('nx-cmdk')); }}
              title="Search or run an action (Ctrl+K)"
              data-tour="search"
              className="hidden md:flex items-center gap-2 w-[190px] min-[1700px]:w-[260px] h-8 pl-3 pr-1 rounded-full bg-[#f4f4f8] border border-transparent text-[12.5px] text-[#9a9aa8] hover:bg-white hover:border-[#e2e1ec] transition-colors mr-1"
            >
              <Search size={14} /> <span className="flex-1 text-left truncate">Search…</span>
              <kbd className="text-[10px] font-semibold text-[#8a8a98] bg-white border border-[#e6e6ee] rounded-full px-2 py-0.5">Ctrl K</kbd>
            </button>
            {showSearch && (
              <div className="absolute right-0 top-full mt-2 w-[380px] max-w-[calc(100vw-2rem)] bg-white dark:bg-[#1f2937] rounded-xl shadow-2xl z-50 border border-slate-100 dark:border-[#374151] overflow-hidden">
                <div className="flex items-center gap-2 px-3 py-2.5 border-b border-slate-100 dark:border-[#374151]">
                  <Search size={15} className="text-slate-400 flex-shrink-0" />
                  <input
                    autoFocus
                    type="text"
                    placeholder="Search employees, pages..."
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    onKeyDown={e => {
                      // Enter used to navigate to /employees?search=… — a page
                      // that never read the query string, and one three of the
                      // five roles are bounced out of. Open the first person we
                      // actually found instead; their profile is open to
                      // everyone who is logged in.
                      if (e.key === 'Enter' && people[0]) openEmployee(people[0]._id);
                      if (e.key === 'Escape') { setShowSearch(false); closeSearch(); }
                    }}
                    className="flex-1 text-base text-slate-800 dark:text-slate-100 outline-none placeholder:text-slate-400 bg-transparent min-w-0"
                  />
                  {searchLoading && <span className="w-3.5 h-3.5 border-2 border-slate-300 border-t-transparent rounded-full animate-spin flex-shrink-0" />}
                  <button onClick={() => { setShowSearch(false); closeSearch(); }} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 flex-shrink-0"><X size={14}/></button>
                </div>

                <div className="max-h-[420px] overflow-y-auto">
                  {searchQuery.trim().length >= 2 && (
                    <div className="py-1">
                      <div className="px-4 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">Employees</div>
                      {people.map(p => (
                        <button
                          key={p._id}
                          onClick={() => openEmployee(p._id)}
                          className="w-full text-left px-4 py-2 hover:bg-slate-50 dark:hover:bg-[#374151] transition-colors flex items-center gap-3"
                        >
                          <PhotoAvatar photoUrl={p.photoUrl} firstName={p.firstName} lastName={p.lastName}
                                       className="w-9 h-9" textClassName="text-xs" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="text-[14px] text-slate-800 dark:text-slate-100 truncate">
                                {p.employeeId ? `${p.employeeId} - ` : ''}{p.firstName} {p.lastName}
                              </span>
                              <PresenceTag presence={p.presence} />
                            </span>
                            <span className="block text-[12px] text-slate-500 dark:text-slate-400 truncate">
                              {[p.designation, p.department].filter(Boolean).join(' · ') || p.email}
                            </span>
                          </span>
                        </button>
                      ))}
                      {!searchLoading && !people.length && (
                        <div className="px-4 py-3 text-[13px] text-slate-500 dark:text-slate-400">
                          No employee matches “{searchQuery.trim()}”.
                        </div>
                      )}
                    </div>
                  )}

                  {pageMatches.length > 0 && (
                    <div className="py-1 border-t border-slate-100 dark:border-[#374151]">
                      <div className="px-4 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">Pages</div>
                      {pageMatches.map(({ label, to }) => (
                        <button key={label} onClick={() => { setShowSearch(false); closeSearch(); navigate(to); }}
                          className="w-full text-left px-4 py-2 text-[15px] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#374151] transition-colors flex items-center gap-2">
                          <Search size={12} className="text-slate-300 dark:text-slate-500" />{label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Notifications — bell with two indicators:
              • Blue pulsing dot at top-left  → "you have NEW activity"
                (visible whenever unreadCount > 0; same condition as the count
                badge, but pulses for a moment to draw the eye when a fresh
                event lands via the WebSocket).
              • Red count badge at top-right → exact number of unread items.
              Both share the same condition so the user always sees one if
              they see the other. */}
          <div className="relative flex items-center" ref={notifRef}>
            <button title="Notifications" onClick={() => setShowNotifs(!showNotifs)}
              className="relative w-8 h-8 flex items-center justify-center hover:bg-[#f4f4f8] hover:text-[#17113d] transition-colors rounded-full">
              <Bell size={16} />
              {unreadCount > 0 && (
                <>
                  <span className="absolute -top-0.5 -left-0.5 w-2 h-2 bg-[#0088FF] rounded-full ring-2 ring-white animate-pulse" />
                  <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] bg-red-500 text-white text-[8px] font-bold rounded-full flex items-center justify-center ring-2 ring-white">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                </>
              )}
            </button>
            {showNotifs && (
              <BellPanel user={user} notifications={notifications} unreadCount={unreadCount}
                onMarkAll={markAllRead} onOpenNotif={handleNotifClick} onClose={() => setShowNotifs(false)} />
            )}
          </div>

          {/* Settings, next to notifications. It was reachable only from inside
              the avatar menu, which is two clicks and a guess. Hidden entirely
              for anyone the page itself would refuse. */}
          {canOpenSettings && (
          <button
            onClick={() => navigate('/settings')}
            aria-label="Settings"
            title="Settings"
            className={`w-8 h-8 flex items-center justify-center rounded-full transition-colors ${
              section === 'settings' ? 'bg-[#ecebf3] text-[#17113d]' : 'hover:bg-[#f4f4f8] hover:text-[#17113d]'
            }`}
          >
            <SettingsIcon size={16} />
          </button>
          )}

          <div className="w-px h-5 bg-[#ececf2] mx-1"/>

          {/* User menu */}
          <div className="relative" ref={userMenuRef}>
            <button onClick={() => setShowUserMenu(!showUserMenu)}
              className="flex items-center gap-1.5 hover:opacity-80 transition-opacity">
              {/* Profile photo if uploaded; falls back to initials. AuthContext
                  updates after Profile photo save, so this re-renders without
                  a page reload. */}
              <ImgWithFallback
                src={user?.photoUrl}
                alt={user?.firstName || 'Avatar'}
                className="w-8 h-8 rounded-full object-cover ring-2 ring-white shadow-[0_0_0_1px_#e2e1ec]"
                fallback={
                  <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#4b3ca8] to-[#2a2260] flex items-center justify-center text-[11.5px] font-semibold text-white ring-2 ring-white shadow-[0_0_0_1px_#e2e1ec]">
                    {user?.firstName?.[0] || 'U'}{user?.lastName?.[0] || ''}
                  </div>
                }
              />
            </button>
            {showUserMenu && (() => {
              const items = [
                { icon: UserRound, label: 'My profile', hint: 'Your details and documents', to: '/profile', bg: '#ecebf6', fg: '#2a2260' },
                { icon: CalendarCheck, label: 'My attendance', hint: 'Days, hours and requests', to: '/attendance/my', bg: '#e8f5ec', fg: '#2f8f4e' },
                canOpenSettings && { icon: SettingsIcon, label: 'Settings', hint: 'Configure the workspace', to: '/settings', bg: '#e6f6fc', fg: '#1b7fa6' },
              ].filter(Boolean);
              return (
                <div className="nx-qa absolute right-0 top-[calc(100%+8px)] w-[248px] bg-white dark:bg-[#1f2937] rounded-2xl shadow-[0_24px_48px_-20px_rgba(23,17,61,.45)] z-[60] border border-[#ececf2] dark:border-[#374151] overflow-hidden">
                  {/* Who */}
                  <div className="relative px-3.5 pt-3.5 pb-3 flex items-center gap-2.5 overflow-hidden border-b border-[#f1f1f5] dark:border-[#374151]">
                    <span className="absolute -right-8 -top-12 w-28 h-28 rounded-full bg-[#ecebf6] opacity-60" />
                    <span className="relative">
                      <ImgWithFallback src={user?.photoUrl} alt={user?.firstName || 'Avatar'} className="w-10 h-10 rounded-full object-cover ring-2 ring-white shadow"
                        fallback={<span className="w-10 h-10 rounded-full bg-[#2a2260] flex items-center justify-center text-[13px] font-semibold text-white ring-2 ring-white shadow">{user?.firstName?.[0] || 'U'}{user?.lastName?.[0] || ''}</span>} />
                      <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#2f8f4e] ring-2 ring-white nx-pulse" style={{ '--nx-ring': 'rgba(47,143,78,.5)' }} />
                    </span>
                    <div className="relative min-w-0">
                      <p className="text-[13px] font-semibold text-[#17113d] dark:text-slate-100 truncate leading-tight">{user?.firstName} {user?.lastName}</p>
                      <p className="text-[11.5px] text-[#8a8a98] truncate">{user?.designation || roleLabel(user?.role)}</p>
                      {user?.employeeId && <span className="inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-px rounded-md bg-[#f1f1f7] text-[#4f4880] tracking-wide">{user.employeeId}</span>}
                    </div>
                  </div>
                  <div className="p-1.5 space-y-px">
                    {items.map((it, i) => (
                      <button key={it.label} style={{ animationDelay: `${i * 40}ms` }}
                        onClick={() => { navigate(it.to); setShowUserMenu(false); }}
                        className="nx-qa-item group w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-[#f6f6f9] dark:hover:bg-[#374151] text-left">
                        <span className="w-7 h-7 rounded-lg flex items-center justify-center transition-transform group-hover:scale-110 flex-shrink-0" style={{ background: it.bg, color: it.fg }}><it.icon size={14} /></span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-[12.5px] font-semibold text-[#17113d] dark:text-slate-100 leading-tight">{it.label}</span>
                          <span className="block text-[11px] text-[#8a8a98] truncate">{it.hint}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="border-t border-[#f1f1f5] dark:border-[#374151] p-1.5 flex items-center gap-1">
                    <button onClick={logout}
                      className="group flex-1 h-8 rounded-lg flex items-center justify-center gap-1.5 text-[12px] font-semibold text-[#c43b3b] hover:bg-[#fdecec] dark:hover:bg-[#450a0a] transition-colors">
                      <LogOut size={13} className="transition-transform group-hover:translate-x-0.5" /> Sign out
                    </button>
                    <button
                      title="Sign out on every device — laptops, phones, every browser"
                      onClick={async () => {
                        if (!await askConfirm('Sign out from all devices? You will be logged out everywhere — laptops, phones, every browser.')) return;
                        try {
                          const r = await api.post('/auth/logout-everywhere');
                          alert(r.data.message || 'Signed out from all devices.');
                        } catch (_) { /* server bumped revoked_at — local session is dead anyway */ }
                        logout();
                      }}
                      className="flex-1 h-8 rounded-lg flex items-center justify-center gap-1.5 text-[11.5px] font-medium text-[#6e6d80] hover:bg-[#f6f6f9] dark:hover:bg-[#374151] transition-colors">
                      <MonitorSmartphone size={13} /> All devices
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      </div>

      {/* ── Row 2: sections (pill switcher) | sub-pages. Hidden entirely when
          a page has neither, so landing pages get a single clean bar. ── */}
      {(opsWorkspace || settingsWorkspace || showPrimary || showSub) && (
        <div className="h-[48px] bg-white dark:bg-[#17113d] border-b border-slate-200 dark:border-[#2d3748] flex items-center gap-4 px-6 shadow-[0_2px_8px_-4px_rgba(16,24,40,0.10)] relative">
          {opsWorkspace ? (
            <>
              <button
                onClick={() => navigate('/more-services/operations')}
                aria-label="Back to Operations"
                className="w-8 h-8 rounded-lg flex items-center justify-center bg-slate-100 hover:bg-slate-200 text-slate-600 flex-shrink-0"
              >
                <ArrowLeft size={15} />
              </button>
              <span className="text-slate-800 text-[15px] font-bold flex-shrink-0">{opsWorkspace.title}</span>
              <WorkspaceTabs
                variant="light"
                tabs={opsWorkspace.tabs.map(t => ({ ...t, badge: wsBadges[t.id] }))}
                activeId={opsWorkspace.activeId}
                onSelect={t => navigate(tabHref(opsWorkspace.base, t))}
              />
            </>
          ) : settingsWorkspace ? (
            <>
              <button
                onClick={() => navigate('/settings')}
                aria-label="Back to Settings"
                className="w-8 h-8 rounded-lg flex items-center justify-center bg-slate-100 hover:bg-slate-200 text-slate-600 flex-shrink-0"
              >
                <ArrowLeft size={15} />
              </button>
              <span className="text-slate-800 text-[15px] font-bold flex-shrink-0">{settingsWorkspace.service.label}</span>
              <WorkspaceTabs
                variant="light"
                tabs={settingsWorkspace.tabs.map(t => ({ id: t.key, label: t.label }))}
                activeId={settingsWorkspace.activeTabKey}
                onSelect={t => navigate(`${SETTINGS_BASE}/${settingsWorkspace.service.key}/${t.id}`)}
              />
            </>
          ) : showPrimary ? (
            /* The module's name is already lit up in the row above, so this
               row carries only its sections — no repeated title. */
            <WorkspaceTabs
              variant="light"
              grow={!showSub}
              tabs={primaryTabs.map(({ key, label, to, disabled }) => ({
                id: key, label, to, disabled,
                ...(key === 'team' && isHome ? { attrs: { 'data-tour': 'topbar-team' } } : {}),
              }))}
              activeId={isHome ? homeTab : activeTab}
              onSelect={t => navigate(t.to)}
            />
          ) : null}
          {showSub && (
            <>
              {(opsWorkspace || settingsWorkspace || showPrimary) && <div className="w-px h-6 bg-slate-200 flex-shrink-0" />}
              <SubNav items={rowLinks} />
            </>
          )}
        </div>
      )}
    </div>
  );
}
