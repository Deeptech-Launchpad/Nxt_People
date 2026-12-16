import React, { useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useFeatureFlags } from '../../context/FeatureFlagsContext';
import { Card, Toggle, Note, Spinner } from './configKit';

/* Settings -> Features. Admin-managed visibility for sidebar modules and a
 * few sub-tabs, stored globally in settings.feature_flags (one row for the
 * whole org, not per-user) — see backend/routes/feature-flags.js. Every
 * toggle here saves itself the moment it is flipped; there is nothing to
 * batch, so there is no separate Save button to forget. */

const MODULES = [
  { key: 'attendance',  label: 'Attendance' },
  { key: 'timeTracker', label: 'Time Tracker' },
  { key: 'leave',       label: 'Leave' },
  { key: 'payroll',     label: 'Payroll' },
  { key: 'performance', label: 'Performance' },
  { key: 'services',    label: 'Services' },
  { key: 'operations',  label: 'Operations' },
  { key: 'people',      label: 'People' },
  { key: 'chat',        label: 'Chat' },
];

// Every one of these is wired into Topbar.jsx's NAV.people / NAV.moreservices
// config and actually gates what renders. Inbox, Privacy, Travel,
// Compensation, Concerns, Desks, Perks and Benefits were hard-removed in
// round 6 and start back off (see migrate_feature_flags_subtabs.js) — turning
// one on here is what brings that tab back. The rest were never removed and
// start on, matching how they already looked.
//
// Policy Library is deliberately absent: it stays hard-removed, with no flag.
const PEOPLE_SUBTABS = [
  { key: 'wall',         label: 'Wall' },
  { key: 'inbox',        label: 'Inbox' },
  { key: 'privacy',      label: 'Privacy' },
  { key: 'hiring',       label: 'Hiring' },
  { key: 'approvals',    label: 'Approvals' },
  { key: 'onboarding',   label: 'Onboarding' },
  { key: 'reportees',    label: 'Reportees' },
  { key: 'teamCalendar', label: 'Team Calendar' },
  { key: 'directory',    label: 'Directory' },
  { key: 'orgChart',     label: 'Org Chart' },
  { key: 'announcements',label: 'Announcements' },
];

const SERVICES_SUBTABS = [
  { key: 'files',        label: 'Files' },
  { key: 'travel',       label: 'Travel' },
  { key: 'compensation', label: 'Compensation' },
  { key: 'assets',       label: 'Assets' },
  { key: 'hrLetters',    label: 'HR Letters' },
  { key: 'concerns',     label: 'Concerns' },
  { key: 'desks',        label: 'Desks' },
  { key: 'learning',     label: 'Learning' },
  { key: 'perks',        label: 'Perks' },
  { key: 'benefits',     label: 'Benefits' },
];

// Wired into Topbar.jsx's NAV.leavetracker config. Year-end is hard-removed
// from the tab row, like Policy Library, so it has no flag and no toggle
// here. All four start on — none of these were ever hidden.
const LEAVE_SUBTABS = [
  { key: 'leaveMyData',   label: 'My Data' },
  { key: 'leaveTeam',     label: 'Team' },
  { key: 'leaveHolidays', label: 'Holidays' },
  { key: 'leaveCalendar', label: 'Calendar' },
];

// Wired into Topbar.jsx's NAV.attendance config. Requests, Work hours and
// Shifts each gate a whole dropdown group in the tab row (several routes
// collapsed under one heading), not a single page. All six start on —
// none of these were ever hidden.
const ATTENDANCE_SUBTABS = [
  { key: 'attendanceMyAttendance', label: 'My Attendance' },
  { key: 'attendanceTeam',         label: 'Team' },
  { key: 'attendanceRequests',     label: 'Requests' },
  { key: 'attendanceWorkHours',    label: 'Work hours' },
  { key: 'attendanceShifts',       label: 'Shifts' },
  { key: 'attendanceMonthClose',   label: 'Month close' },
];

export default function FeatureFlags() {
  const { flags, loading, refresh } = useFeatureFlags();
  const [savingKey, setSavingKey] = useState(null);

  const flip = (key, value) => {
    setSavingKey(key);
    api.patch('/feature-flags', { flags: { [key]: value } })
      .then(() => { toast.success(`${value ? 'Enabled' : 'Disabled'} — saved`); return refresh(); })
      .catch(err => toast.error(err.response?.data?.message || 'Could not save that change'))
      .finally(() => setSavingKey(null));
  };

  if (loading) return <Spinner />;

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5 max-w-3xl">
      <div>
        <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Features</h1>
        <p className="text-[13px] text-[#8a8a98] mt-0.5">
          Turn sidebar modules on or off for everyone. Changes apply instantly, app-wide.
        </p>
      </div>

      <Card title="Sidebar modules" description="Hides the module from the sidebar and top nav. Its pages and API routes keep working for anyone with a direct link.">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          {MODULES.map(m => (
            <Toggle key={m.key} label={m.label} checked={!!flags[m.key]}
              onChange={v => flip(m.key, v)} hint={savingKey === m.key ? 'Saving…' : undefined} />
          ))}
        </div>
      </Card>

      <Card title="People Sub-tabs" description="Inbox and Privacy start off — round 6 removed them and this preserves that until you turn one on.">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          {PEOPLE_SUBTABS.map(s => (
            <Toggle key={s.key} label={s.label} checked={!!flags[s.key]}
              onChange={v => flip(s.key, v)} hint={savingKey === s.key ? 'Saving…' : undefined} />
          ))}
        </div>
      </Card>

      <Card title="Services Sub-tabs" description="Travel, Compensation, Concerns, Desks, Perks and Benefits start off, for the same reason.">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          {SERVICES_SUBTABS.map(s => (
            <Toggle key={s.key} label={s.label} checked={!!flags[s.key]}
              onChange={v => flip(s.key, v)} hint={savingKey === s.key ? 'Saving…' : undefined} />
          ))}
        </div>
      </Card>

      <Card title="Leave Sub-tabs" description="All start on — none of these were ever hidden. Year-end is hard-removed from the tab row and isn't part of this system.">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          {LEAVE_SUBTABS.map(s => (
            <Toggle key={s.key} label={s.label} checked={!!flags[s.key]}
              onChange={v => flip(s.key, v)} hint={savingKey === s.key ? 'Saving…' : undefined} />
          ))}
        </div>
      </Card>

      <Card title="Attendance Sub-tabs" description="All start on. Requests, Work hours and Shifts each gate a whole group of tabs, not a single page.">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          {ATTENDANCE_SUBTABS.map(s => (
            <Toggle key={s.key} label={s.label} checked={!!flags[s.key]}
              onChange={v => flip(s.key, v)} hint={savingKey === s.key ? 'Saving…' : undefined} />
          ))}
        </div>
      </Card>

      <Note>Policy Library and Year-end are not part of this system — they stay removed from People's and Leave's sub-navigation.</Note>
    </div>
  );
}
