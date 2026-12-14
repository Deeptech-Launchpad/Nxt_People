import React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Activity, Users, CheckSquare, CalendarClock, Clock, Briefcase } from 'lucide-react';
import TeamAttendance from '../attendance/TeamAttendance';
import OpsRegularizationQueue from '../moreservices/attendance/OpsRegularizationQueue';
import OpsOnDutyQueue from '../moreservices/attendance/OpsOnDutyQueue';
import Reportees from './Reportees';
import TeamShiftSchedule from './TeamShiftSchedule';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';

/* ── Attendance → Team ────────────────────────────────────────────────────
 *  Your team's attendance, in four views:
 *    Today          who is in, yet to check in, on leave (live board)
 *    People         everyone who reports to you; open one for their history
 *    To approve     your team's regularization AND on-duty requests, one place
 *    Shift schedule
 *
 *  It used to repeat the Attendance menu above it — "Regularization" and
 *  "On Duty" there are YOUR requests, here they were your TEAM's queue under
 *  the same name — and had both "Reportees" and "Team Members" for the same
 *  people. The team queues are now one "To approve" view. Old URLs
 *  (/members, /reportees, /regularization, /on-duty) still land correctly.
 * ────────────────────────────────────────────────────────────────────────── */

const TABS = [
  { key: 'today',          label: 'Today',          icon: Activity,      to: '/attendance/team/today' },
  { key: 'people',         label: 'People',         icon: Users,         to: '/attendance/team/people' },
  { key: 'approve',        label: 'To approve',     icon: CheckSquare,   to: '/attendance/team/approve' },
  { key: 'shift-schedule', label: 'Shift schedule', icon: CalendarClock, to: '/attendance/team/shift-schedule' },
];
const ALIAS = { members: 'today', reportees: 'people', regularization: 'approve', 'on-duty': 'approve' };

export default function AttendanceTeam() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  /* Only people in the caller's reporting line can be opened (full access:
   * anyone, `null`); a card outside it stays inert instead of a 403 link. */
  const [openable, setOpenable] = React.useState(isFullAccess(user) ? null : new Set());
  React.useEffect(() => {
    if (isFullAccess(user)) { setOpenable(null); return undefined; }
    let live = true;
    api.get('/team/reportees')
      .then(r => { if (live) setOpenable(new Set((r.data.data || []).map(p => String(p.id)))); })
      .catch(() => { if (live) setOpenable(new Set()); });
    return () => { live = false; };
  }, [user]);

  // How many requests are waiting on this person — shown on the tab.
  const [pending, setPending] = React.useState(null);
  React.useEffect(() => {
    let live = true;
    const n = (r) => (r?.data?.data || []).filter(x => (x.status || 'pending') === 'pending').length;
    Promise.all([
      api.get('/regularizations/pending').catch(() => null),
      api.get('/on-duty/pending').catch(() => null),
    ]).then(([a, b]) => { if (live) setPending(n(a) + n(b)); });
    return () => { live = false; };
  }, [tab]);

  const key = ALIAS[tab] || tab;
  const active = TABS.some(t => t.key === key) ? key : 'today';

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Team views" className="inline-flex items-center gap-1 p-1 rounded-xl bg-white border border-[#ececf2] shadow-[0_6px_16px_-14px_rgba(23,17,61,.35)]">
          {TABS.map(t => {
            const on = active === t.key;
            return (
              <button key={t.key} role="tab" aria-selected={on} onClick={() => navigate(t.to)}
                className={`h-9 px-3.5 rounded-lg inline-flex items-center gap-2 text-[13px] whitespace-nowrap transition-all duration-200
                  ${on ? 'bg-[#2a2260] text-white font-semibold shadow-[0_8px_16px_-10px_rgba(42,34,96,.9)]' : 'text-[#5a5a6c] font-medium hover:bg-[#f4f4f8] hover:text-[#17113d]'}`}>
                <t.icon size={15} className={on ? 'text-[#9be3b2]' : 'text-[#9a9aa8]'} />
                {t.label}
                {t.key === 'approve' && pending > 0 && (
                  <span className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10.5px] font-bold inline-flex items-center justify-center ${on ? 'bg-white/20 text-white' : 'bg-[#fdf4e3] text-[#a06a0a]'}`}>{pending}</span>
                )}
              </button>
            );
          })}
        </div>
        <p className="text-[12.5px] text-[#8a8a98]">
          {active === 'today' && 'Live view of who is in, yet to check in, or on leave.'}
          {active === 'people' && 'Everyone who reports to you. Open a person to see their attendance.'}
          {active === 'approve' && 'Requests from your team that need your decision.'}
          {active === 'shift-schedule' && 'Who works which shift this week.'}
        </p>
      </div>

      <div className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden min-h-[420px]">
        {active === 'people' && <div className="bg-slate-50"><Reportees embedded scopeKey="attendance-reportees"
          onOpen={p => navigate(`/attendance/team/user/${p.id}`)} /></div>}
        {active === 'today' && <div className="bg-slate-50"><TeamAttendance embedded
          onOpen={p => navigate(`/attendance/team/user/${p._id}`)}
          openableIds={openable} /></div>}
        {active === 'shift-schedule' && <div className="bg-slate-50"><TeamShiftSchedule embedded scopeKey="attendance-shift-schedule" /></div>}
        {active === 'approve' && (
          <div className="p-5 space-y-6 bg-slate-50">
            <section>
              <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-[#17113d] mb-3">
                <span className="w-7 h-7 rounded-lg bg-[#fdf4e3] text-[#a06a0a] inline-flex items-center justify-center"><Clock size={14} /></span>
                Regularization requests
              </h3>
              <OpsRegularizationQueue scopeKey="attendance-regularization" />
            </section>
            <section>
              <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-[#17113d] mb-3">
                <span className="w-7 h-7 rounded-lg bg-[#e6f6fc] text-[#1b7fa6] inline-flex items-center justify-center"><Briefcase size={14} /></span>
                On-duty requests
              </h3>
              <OpsOnDutyQueue scopeKey="attendance-on-duty" />
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
