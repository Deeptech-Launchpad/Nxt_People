import React, { useState, useEffect, useRef, useMemo } from 'react';
import { CheckCircle, CheckCheck, XCircle, Clock, Clock3, Home, RefreshCw, Gift, Search, Eye, Briefcase, ChevronLeft, ChevronRight, X, Check, CalendarDays, KeyRound, Wallet, UserRound, Download, LogOut } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router-dom';
import api from '../utils/api';
import toast from 'react-hot-toast';
import LeaveDetailModal from '../components/LeaveDetailModal';
import { actionNote } from '../components/ApprovalTimeline';
import LeaveRequestDialog from './moreservices/leavetracker/LeaveRequestDialog';
import LeaveExportModal from './reports/LeaveExportModal';
import { useAuth } from '../context/AuthContext';
import usePolling from '../hooks/usePolling';
import { LEAVE_APPROVALS_BASE, APPROVALS_TABS } from './moreservices/operationsWorkspaces';
import { setWorkspaceBadges, clearWorkspaceBadges } from '../utils/workspaceBadges';
import { useFormat, formatTime, formatHoursDuration } from '../utils/datetime';
import ExitInterviewModal from './moreservices/employeeinfo/ExitInterviewModal';
import { askConfirm } from '../utils/confirm';

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

const LEAVE_TYPE_LABELS = {
  casual:   'Casual Leave',
  comp_off: 'Compensatory Off',
  unpaid:   'Leave Without Pay',
  permission: 'Permission'
};

// Icon/colour/label for every non-leave kind that can appear in the merged
// Approved/Rejected Requests list — leave (and permission, which lives in the
// same table) keeps its own per-leaveType badge instead, handled separately.
const KIND_META = {
  regularization: { icon: Clock,     bg: 'bg-purple-50',  text: 'text-purple-600',  label: 'Attendance Regularization', endpoint: 'regularizations' },
  wfh:            { icon: Home,      bg: 'bg-indigo-50',  text: 'text-indigo-600',  label: 'Work From Home',            endpoint: 'wfh' },
  on_duty:        { icon: Briefcase, bg: 'bg-violet-50',  text: 'text-violet-600',  label: 'On Duty',                   endpoint: 'on-duty' },
  comp_off:       { icon: Gift,      bg: 'bg-emerald-50', text: 'text-emerald-600', label: 'Comp-Off',                  endpoint: 'comp-off' },
  timesheet:      { icon: Clock3,    bg: 'bg-cyan-50',    text: 'text-cyan-700',    label: 'Timesheet',                endpoint: 'timesheets' },
  expense:        { icon: Wallet,    bg: 'bg-amber-50',   text: 'text-amber-700',   label: 'Expense claim',            endpoint: 'compensation' },
  profile_change: { icon: UserRound, bg: 'bg-violet-50',  text: 'text-violet-700',  label: 'Profile change',           endpoint: 'record-approvals/queue' },
};

// "Half Day" alone doesn't say which half, and the two read very differently
// at approval time (a first-half absence vs. a second-half one). Falls back
// to the plain label only if halfDayType itself is missing from the record.
const halfDayLabel = (halfDayType) =>
  halfDayType === 'first_half' ? 'Half Day (First Half)'
    : halfDayType === 'second_half' ? 'Half Day (Second Half)'
    : 'Half Day';

// Safe date-only formatter — never renders "Invalid Date" for a blank value.
const fmtDay = (d, opts = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) => {
  if (!d) return '—';
  const dt = new Date(String(d).slice(0, 10) + 'T00:00:00');
  return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('en-IN', opts);
};

/* The From Date / To Date filter, shared by every tab — matches the
 * request's OWN date (never when it was submitted or decided; see the
 * matching fix to the month selector in routes/approvals.js). A multi-day
 * request counts if ANY day of it falls inside the chosen range — a single
 * date leaves `to` blank and behaves as "on this day". `start`/`end` are the
 * same value for a single-date request (a regularization/WFH day, a
 * comp-off's worked day), so one function covers both shapes. */
const matchesDateRange = (startStr, endStr, { from, to }) => {
  if (!from && !to) return true;
  const s = startStr ? new Date(String(startStr).slice(0, 10) + 'T00:00:00') : null;
  if (!s) return false;
  const e = endStr ? new Date(String(endStr).slice(0, 10) + 'T00:00:00') : s;
  const filterFrom = from ? new Date(`${from}T00:00:00`) : null;
  const filterTo = to ? new Date(`${to}T00:00:00`) : filterFrom;
  if (filterFrom && e < filterFrom) return false;
  if (filterTo && s > filterTo) return false;
  return true;
};
// Dispatches to the right date field per kind, for the merged Approved/
// Rejected list — leave/permission use their start/end range; regularization
// and WFH are single-day; on-duty is a range; comp-off uses the day actually
// worked (compOffDate can be null — not yet redeemed).
const matchesItemDate = (l, range) => {
  if (!range.from && !range.to) return true;
  if (l.kind === 'regularization' || l.kind === 'wfh') return matchesDateRange(l.date, l.date, range);
  if (l.kind === 'comp_off') return matchesDateRange(l.workedDate, l.workedDate, range);
  return matchesDateRange(l.startDate, l.endDate, range); // 'leave' and 'on_duty'
};

/**
 * What a request cost, in the unit it is actually measured in.
 *
 * Permission is hourly — `total_days` is 0 on every permission row by
 * design, because the hours live in `hours` with a start and end time. The
 * Approved and Rejected tabs printed total_days for everything, so an
 * approved one-hour permission read "Permission Leave · 0 Days": the one
 * number on the row was the one thing it could not be. The Permissions tab
 * next door has always rendered these correctly; this is that same line,
 * shared, so the two cannot drift again.
 */
const amountLabel = (l, timeFormat) => {
  if (l.leaveType === 'permission') {
    const window = l.startTime && l.endTime ? ` (${formatTime(l.startTime, timeFormat)}–${formatTime(l.endTime, timeFormat)})` : '';
    return `${formatHoursDuration(l.hours)}${window}`;
  }
  const days = Number(l.totalDays) || 0;
  return `${days} day${days === 1 ? '' : 's'}`;
};

const decisionLabel = (l) => {
  if (!l.onYourBehalf || !l.behalfByName) return null;
  return `${l.status === 'rejected' ? 'Rejected' : 'Approved'} by ${l.behalfByName} on your behalf`;
};

/* Export support. The combined export spans all four request-bearing tabs —
 * Leave Requests, Permissions, Approved Requests, Rejected Requests — not
 * just the merged Approved/Rejected list, which mixes five record shapes
 * (leave/permission, regularization, WFH, on-duty, comp-off). Each exported
 * field is resolved per-kind rather than assuming one shape fits all — the
 * same branching the on-screen cards above already do, just flattened into
 * one row instead of five different card layouts. */
const exportRequestType = (l) => KIND_META[l.kind]?.label || (l.leaveType === 'permission' ? 'Permission' : 'Leave');
const exportCategory = (l) => {
  if (l.kind === 'leave') return LEAVE_TYPE_LABELS[l.leaveType] || l.leaveType || '';
  if (l.kind === 'on_duty') return l.requestType === 'work_from_home' ? 'Work From Home' : (l.requestType || '');
  return '';
};
const exportFromDateRaw = (l) => (l.kind === 'comp_off' ? l.workedDate : (l.kind === 'regularization' || l.kind === 'wfh') ? l.date : l.startDate);
const exportToDateRaw = (l) => (l.kind === 'comp_off' ? l.compOffDate : (l.kind === 'regularization' || l.kind === 'wfh') ? l.date : l.endDate);
const exportAmount = (l, timeFormat) => {
  if (l.kind === 'leave') return amountLabel(l, timeFormat);
  if (l.kind === 'regularization') return l.requestedHours != null ? formatHoursDuration(l.requestedHours) : '';
  if (l.kind === 'wfh') return '1 day';
  if (l.kind === 'on_duty') return l.unit === 'hours' && l.hours != null ? formatHoursDuration(l.hours) : '1 day';
  if (l.kind === 'comp_off') return l.daysEarned != null ? `${Number(l.daysEarned)} day${Number(l.daysEarned) === 1 ? '' : 's'}` : '';
  return '';
};
// Every kind's approvalLevels carries actedAt/actedByName per level (see
// utils/leaveApproval.js approvalLevelsJson) — the last decided level is the
// one that actually settled the request, so Approved Date and Approver are
// read from there rather than needing a backend change to add them. A still-
// pending request has no decided level, so both come back blank.
const exportApprovalInfo = (levels) => {
  const decided = (levels || []).filter(a => a.status === 'approved' || a.status === 'rejected');
  if (!decided.length) return { approvedDate: null, approver: '' };
  const last = decided.reduce((a, b) => (new Date(b.actedAt || 0) > new Date(a.actedAt || 0) ? b : a));
  return { approvedDate: last.actedAt || null, approver: last.actedByName || last.approverName || '' };
};
// /approvals/pending's five pending queues are deliberately NOT scoped by
// month (see the file-level comment on that route) — a request that's still
// open is live work no matter what month the history tabs beside it happen
// to be showing. The export, unlike the on-screen Leave Requests/Permissions
// tabs, is a monthly record, so pending rows are narrowed here to the
// request's own date range overlapping the selected month — the "request's
// relevant date field" a pending item actually has, since it has no decided
// date yet.
const overlapsMonth = (l, month, year) => {
  const monthStart = new Date(year, month - 1, 1);
  const monthEnd = new Date(year, month, 0);
  const s = l.startDate ? new Date(String(l.startDate).slice(0, 10) + 'T00:00:00') : null;
  if (!s) return false;
  const e = l.endDate ? new Date(String(l.endDate).slice(0, 10) + 'T00:00:00') : s;
  return s <= monthEnd && e >= monthStart;
};
/* Builds the one combined, deduplicated export list for the selected month.
 *
 * Approved/Rejected are already scoped server-side by decided date (see
 * routes/approvals.js) and are mutually exclusive by construction — a
 * rejection always settles the whole request immediately, so the same id
 * can never land in both. Leave Requests/Permissions are the org's full
 * pending backlog (see overlapsMonth above) and are narrowed to the month
 * here.
 *
 * One genuine overlap exists: a multi-level leave/permission request still
 * pending overall can also appear in the Approved bucket when THIS viewer's
 * own level was decided this month (routes/approvals.js's `ml`-scoped OR
 * clause) — the same underlying row, counted once for "what's still open"
 * and once for "what I personally signed off on this month". Exporting both
 * would duplicate the request id, so the pending copy (its true, still-open
 * status) wins and the approved-bucket copy is dropped; Map insertion order
 * below enforces that by seeding pending entries first.
 */
const buildExportRows = (data, sumMonth, sumYear, timeFormat) => {
  const byId = new Map();
  const add = (list, exportStatus) => {
    (list || []).forEach(l => {
      const id = `leave:${l._id}`;
      if (byId.has(id)) return;
      byId.set(id, { ...l, kind: 'leave', _exportStatus: exportStatus });
    });
  };
  // Pending first: a request still open claims its id before any
  // mid-chain-approved duplicate of the same id can.
  add((data.leaves || []).filter(l => overlapsMonth(l, sumMonth, sumYear)), 'Pending');
  add((data.permissions || []).filter(l => overlapsMonth(l, sumMonth, sumYear)), 'Pending');
  (data.approvedLeaves || []).forEach(l => {
    const id = `${l.kind}:${l._id}`;
    if (!byId.has(id)) byId.set(id, { ...l, _exportStatus: 'Approved' });
  });
  (data.rejectedLeaves || []).forEach(l => {
    const id = `${l.kind}:${l._id}`;
    if (!byId.has(id)) byId.set(id, { ...l, _exportStatus: 'Rejected' });
  });
  return [...byId.values()].map(l => {
    const { approvedDate, approver } = exportApprovalInfo(l.approvalLevels);
    return {
      requestId: l._id || '',
      employeeId: l.employee?.employeeId || '',
      employeeName: `${l.employee?.firstName || ''} ${l.employee?.lastName || ''}`.trim(),
      department: l.employee?.department || '',
      requestType: exportRequestType(l),
      category: exportCategory(l),
      fromDate: fmtDay(exportFromDateRaw(l), { day: '2-digit', month: 'short', year: 'numeric' }),
      toDate: fmtDay(exportToDateRaw(l), { day: '2-digit', month: 'short', year: 'numeric' }),
      amount: exportAmount(l, timeFormat),
      reason: l.reason || '',
      status: l._exportStatus,
      submittedDate: fmtDay(l.createdAt, { day: '2-digit', month: 'short', year: 'numeric' }),
      approvedDate: approvedDate ? fmtDay(approvedDate, { day: '2-digit', month: 'short', year: 'numeric' }) : '',
      approver,
    };
  });
};
const EXPORT_COLUMNS = [
  { key: 'employeeId', header: 'Employee ID' },
  { key: 'employeeName', header: 'Employee Name' },
  { key: 'department', header: 'Department' },
  { key: 'requestId', header: 'Request ID' },
  { key: 'requestType', header: 'Request Type' },
  { key: 'category', header: 'Leave / Permission Category' },
  { key: 'fromDate', header: 'From Date' },
  { key: 'toDate', header: 'To Date' },
  { key: 'amount', header: 'Number of Days / Permission Hours' },
  { key: 'reason', header: 'Request Reason' },
  { key: 'status', header: 'Approval Status' },
  { key: 'submittedDate', header: 'Submitted Date' },
  { key: 'approvedDate', header: 'Approved / Rejected Date' },
  { key: 'approver', header: 'Approver' },
];

/* The "N of M levels approved" pill said HOW MANY had signed off but never
 * HOW — a level someone approved on another approver's behalf read exactly
 * like an ordinary approval, and the only place that showed otherwise was
 * inside the detail popup, one request at a time. Reuses ApprovalTimeline's
 * own wording so the two never say it two different ways. */
const pendingBehalfNote = (levels) => {
  const lvl = (levels || []).find(a => a.status === 'approved' && (a.onBehalf || a.byHr));
  return lvl ? actionNote(lvl) : null;
};

// localStorage key for the "last-seen count per tab" persistence. Bump
// the v1 suffix if we ever change the shape of the saved value.
const SEEN_KEY = 'nxt_approvals_seen_v1';

const loadSeen = () => {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') || {}; }
  catch { return {}; }
};
const saveSeen = (obj) => {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(obj)); } catch (_) {}
};

// Phase 3B.1 — Exit Interview approver tasks. A separate, self-contained
// section: it has its own fetch, its own state, and its own modal, and
// never touches the data/tab/queue state above or the KIND_META-driven
// merged list below. GET /exit-interview/my-pending-tasks is itself the
// authorization (assigned_approver_id on a real, still-pending stage) —
// nothing here re-derives access from role membership.
const EXIT_STAGE_LABELS = {
  reporting_authority: 'Reporting Authority Review', handover: 'Handover', no_dues: 'Division Head / No Dues',
  handover_signoff: 'Handover — your sign-off (Handing Over)', handover_takeover_signoff: 'Handover — your sign-off (Taking Over)',
  handover_hr_signoff: 'Handover — your sign-off (HR)',
  // 8-stage restructuring (v2) — every v2 "my task" row already carries its
  // real stage key (no synthetic non-stage keys the way v1's handover
  // sign-offs needed — see exitTaskStageFor below), so these are a plain
  // label lookup, nothing more.
  tl_review: 'TL Review', taking_over_associate: 'Taking-Over Associate',
  reporting_authority_review_v2: 'Reporting Authority Review', handover_v2: 'Handover',
  hr_approval: 'HR Approval', division_head_final: 'BUH / Final Approval',
};
const HANDOVER_SUBTASK_KEYS = ['handover_signoff', 'handover_takeover_signoff', 'handover_hr_signoff'];
// None of the three handover_*_signoff keys is a real stage key — they're
// the three handover sign-offs that aren't tied to a stage-level
// assigned_approver_id (Handing-Over = the employee, Taking-Over = whoever
// the Reporting Authority picked, HR = any admin/hr_admin once it's their
// turn), all living inside the real 'handover' stage/tab, so that's what
// the modal needs to open on. v2 needs no such mapping — identity passthrough.
const exitTaskStageFor = (stageKey) => (HANDOVER_SUBTASK_KEYS.includes(stageKey) ? 'handover' : stageKey);

/* `embedded` renders this inside Operations -> Leave Tracker, where the page
 * already has its own heading and back button. Same component either way — a
 * second copy for the tab would be the thing that drifts. */
export default function Approvals({ embedded = false }) {
  const { user } = useAuth();
  const fmt = useFormat();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  /* Under Operations the navy bar draws the tabs and owns the active one, so
   * the tab lives in ?tab= there. The other two routes keep their own strip. */
  const inWorkspace = location.pathname === LEAVE_APPROVALS_BASE || location.pathname.startsWith(`${LEAVE_APPROVALS_BASE}/`);
  // Approve All is available to HR / Super Admin and Team Leads (managers).
  // Managers are still scoped server-side to requests they actually approve.
  const canApproveAll = ['admin', 'director', 'hr_admin', 'manager'].includes(user?.role);
  const [data, setData] = useState({ leaves: [], permissions: [], regularizations: [], wfhRequests: [], compOffs: [], onDuty: [], timesheets: [], expenses: [], profileChanges: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [localTab, setLocalTab] = useState(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    return APPROVALS_TABS.some(x => x.id === t) ? t : 'leaves';
  });
  const urlTab = searchParams.get('tab');
  const tab = inWorkspace ? (APPROVALS_TABS.some(x => x.id === urlTab) ? urlTab : 'leaves') : localTab;
  /* `keepParams` for the automatic switches, which must not lose an ?openId=
   * still waiting to be opened. A card click starts clean: carrying openId
   * along would reopen that request's modal every time the tab changed. */
  const setTab = (id, { keepParams = false } = {}) => {
    if (!inWorkspace) { setLocalTab(id); return; }
    if (keepParams) {
      setSearchParams(prev => { const p = new URLSearchParams(prev); p.set('tab', id); return p; }, { replace: true });
    } else {
      setSearchParams({ tab: id });
    }
  };
  const now = new Date();
  const [sumMonth, setSumMonth] = useState(now.getMonth() + 1);
  const [sumYear, setSumYear] = useState(now.getFullYear());
  const [summary, setSummary] = useState(null);
  // Whether the URL itself named a tab. When it did not, the page falls back
  // to 'leaves' regardless of where the pending items actually are — the
  // "Total Pending" card at the top and the tab shown underneath it come
  // from the same payload, but nothing ever pointed the tab at whichever
  // category the total is counting. A Team Incharge whose one pending item
  // was, say, a Permission or a Comp-Off saw "Total Pending: 1" above an
  // empty Leaves tab and read it as a bug in the count — the count was
  // right, it was just sitting one click away with no visual cue that it
  // was somewhere else. Fixed below, once, on the first load only: never
  // fight a tab the person has since clicked into on purpose.
  const hadExplicitTab = useRef(!!new URLSearchParams(window.location.search).get('tab'));
  const autoSwitched = useRef(false);
  // Last-seen count per tab — persisted to localStorage so the badge
  // stays cleared across refreshes (was previously a stale per-session
  // Set that always re-populated on reload). If new items arrive later
  // and the count exceeds what's stored here, the badge naturally
  // re-appears with the delta.
  const [seenCounts, setSeenCounts] = useState(() => loadSeen());
  const [searchFilter, setSearchFilter] = useState('');
  // Set only by clicking a summary tile ({ kind, leaveType?, label }) — narrows
  // the Approved Requests list to just what that tile counted. Cleared
  // whenever the active tab moves away from Approved Requests, so navigating
  // back to it later (via the tab strip, not another tile click) always
  // starts unfiltered rather than silently keeping a stale narrowing.
  const [approvedFilter, setApprovedFilter] = useState(null);
  useEffect(() => { if (tab !== 'approvedLeaves') setApprovedFilter(null); }, [tab]);
  // Department + From/To Date filters — available on every tab, same bar as
  // the existing name search. Deliberately NOT cleared on a tab switch (see
  // the tab-button/tile-click handlers below) — a department or date range
  // chosen on one tab stays set when moving to another, and is only cleared
  // by the explicit Clear filters button.
  const [deptFilter, setDeptFilter] = useState('');
  const [dateFilter, setDateFilter] = useState({ from: '', to: '' });
  const clearApprovalsFilters = () => { setSearchFilter(''); setDeptFilter(''); setDateFilter({ from: '', to: '' }); };
  // Dynamic, from whichever employees already have a record loaded on this
  // page (any tab) — no separate departments fetch, and nothing to hardcode.
  const approvalDepartments = useMemo(() => {
    const set = new Set();
    [
      ...(data.leaves || []), ...(data.permissions || []),
      ...(data.approvedLeaves || []), ...(data.rejectedLeaves || []),
      ...(data.regularizations || []), ...(data.wfhRequests || []),
      ...(data.compOffs || []), ...(data.onDuty || []),
    ].forEach(l => { if (l.employee?.department) set.add(l.employee.department); });
    return [...set].sort();
  }, [data]);
  // Approved/Rejected are the only two tabs the global month switcher
  // already scopes server-side — the From/To Date filter on those two tabs
  // is a narrower filter WITHIN that month, so its inputs are clamped to the
  // month's own bounds (requirement: a chosen date can't silently claim to
  // show records outside the selected month). The other six tabs show the
  // org's full backlog with no month bound of their own, so their date
  // inputs are unconstrained.
  const monthBounds = useMemo(() => {
    const pad = (n) => String(n).padStart(2, '0');
    const start = `${sumYear}-${pad(sumMonth)}-01`;
    const lastDay = new Date(sumYear, sumMonth, 0).getDate();
    const end = `${sumYear}-${pad(sumMonth)}-${pad(lastDay)}`;
    return { start, end };
  }, [sumMonth, sumYear]);
  const [detailLeave, setDetailLeave] = useState(null);  // leave shown in the detail/timeline modal
  const [detailBalance, setDetailBalance] = useState(null); // balance cards for the detail modal
  const [detailWfh, setDetailWfh] = useState(null);
  const [detailCompOff, setDetailCompOff] = useState(null);
  const [detailOnDuty, setDetailOnDuty] = useState(null);
  const [detailTimesheet, setDetailTimesheet] = useState(null);
  const [detailExpense, setDetailExpense] = useState(null);
  const [detailProfileChange, setDetailProfileChange] = useState(null);

  // Phase 3B.1 — Exit Interview approver tasks (reporting_authority/handover
  // only; no_dues item-level tasks for Division Head arrive with Stage 5's
  // own UI in Phase 3C). Independent fetch/state/modal — see EXIT_STAGE_LABELS.
  const [exitTasks, setExitTasks] = useState([]);
  const [exitTasksLoading, setExitTasksLoading] = useState(true);
  const [exitModalTarget, setExitModalTarget] = useState(null); // { employeeId, employeeName } | null
  const loadExitTasks = () => {
    api.get('/exit-interview/my-pending-tasks')
      .then(r => setExitTasks(r.data.data || []))
      .catch(() => setExitTasks([]))
      .finally(() => setExitTasksLoading(false));
  };
  useEffect(() => {
    loadExitTasks();
  }, []);

  const [editing, setEditing] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState('');
  /* Bulk selection: key "endpoint:id" → { endpoint, id, name }. */
  const [picked, setPicked] = useState({});
  const [bulkBusy, setBulkBusy] = useState(false);
  /* Everyone's leave below this approver — to warn when approving would leave
   * the team short on the same days. */
  const [teamLeaves, setTeamLeaves] = useState([]);
  useEffect(() => {
    api.get('/team/leave-requests?scope=all&limit=500').then(r => setTeamLeaves(r.data.data || [])).catch(() => {});
  }, []);
  const [rejectModal, setRejectModal] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const PAGE_SIZE = 25;
  const [visibleCounts, setVisibleCounts] = useState({});
  const getVisible = (tabId, arr) => (arr || []).slice(0, visibleCounts[tabId] || PAGE_SIZE);
  const showMore = (tabId) => setVisibleCounts(prev => ({ ...prev, [tabId]: (prev[tabId] || PAGE_SIZE) + PAGE_SIZE }));

  // When the user clicks a tab, mark its current count as "seen" and
  // persist. Done as a small helper so the rendering code stays clean.
  const markTabSeen = (tabId, currentCount) => {
    setSeenCounts(prev => {
      const next = { ...prev, [tabId]: currentCount || 0 };
      saveSeen(next);
      return next;
    });
  };

  const load = (silent = false) => {
    if (!silent) setLoading(true);
    // The Approved/Rejected history follows the same month switcher as the
    // summary tiles above it. The five pending queues ignore these params
    // server-side (see approvals.js) — a request that's still pending is
    // live work no matter what month happens to be showing beside it.
    Promise.all([
      api.get(`/approvals/pending?month=${sumMonth}&year=${sumYear}`),
      api.get('/timesheets').catch(err => {
        // The approvals page is also used by non-approver roles in a few
        // embedded views. A role that cannot review time should still see
        // its normal leave queues instead of losing the whole page to a 403.
        if (err.response?.status === 403) return { data: { data: [] } };
        throw err;
      }),
      api.get('/compensation').catch(err => {
        if (err.response?.status === 403) return { data: { data: [] } };
        throw err;
      }),
      api.get('/record-approvals/queue?form=employee&status=pending').catch(err => {
        if (err.response?.status === 403) return { data: { data: [] } };
        throw err;
      }),
      api.get('/record-approvals/queue?form=employee&status=approved').catch(() => ({ data: { data: [] } })),
      api.get('/record-approvals/queue?form=employee&status=rejected').catch(() => ({ data: { data: [] } })),
    ])
      .then(([res, timesheetRes, expenseRes, recordRes, recordApprovedRes, recordRejectedRes]) => {
        const d = res.data.data || {};
        const allLeaves = d.leaves || [];
        const permissions = allLeaves.filter(l => l.leaveType === 'permission');
        const leaves = allLeaves.filter(l => l.leaveType !== 'permission');
        const regularizations = d.regularizations || [];
        const wfhRequests = d.wfhRequests || [];
        const compOffs = d.compOffs || [];
        const onDuty = d.onDuty || [];
        const allTimesheets = timesheetRes.data.data || [];
        const timesheets = allTimesheets
          .filter(x => x.status === 'submitted' && x.employee?._id !== user?._id)
          .map(x => ({ ...x, canAct: true }));
        const allExpenses = expenseRes.data.data || [];
        const expenses = allExpenses
          .filter(x => x.status === 'pending' && x.employee?._id !== user?._id)
          .map(x => ({ ...x, canAct: true }));
        const mapRecordChange = x => ({
          ...x,
          kind: 'profile_change',
          employee: { _id: x.submittedBy?.id, firstName: x.submittedBy?.firstName, lastName: x.submittedBy?.lastName, employeeId: x.submittedBy?.code },
          canAct: x.submittedBy?.id !== user?._id,
        });
        const profileChanges = (recordRes.data.data || []).map(mapRecordChange);
        const settledProfileChanges = [...(recordApprovedRes.data.data || []), ...(recordRejectedRes.data.data || [])].map(mapRecordChange);
        const inSelectedMonth = (x) => {
          const raw = x.approvedAt || x.decidedAt || x.createdAt || x.weekEndDate;
          const dt = raw ? new Date(raw) : null;
          return dt && !Number.isNaN(dt.getTime()) && dt.getMonth() + 1 === sumMonth && dt.getFullYear() === sumYear;
        };

        /* The API returns approved and rejected together in one list per
         * request type, already scoped to this month, and the two history
         * tabs are the union of all five types split by status. Each item is
         * tagged with its own kind so the card and the "View" popup both know
         * what they're looking at — this used to be leaves-only, so a
         * Regularization/WFH/Comp-Off/On-Duty approval never showed up here
         * at all once it was decided. */
        const settledByType = [
          ...(d.approvedLeaves || []).map(x => ({ ...x, kind: 'leave' })),
          ...(d.approvedRegularizations || []).map(x => ({ ...x, kind: 'regularization' })),
          ...(d.approvedWfh || []).map(x => ({ ...x, kind: 'wfh' })),
          ...(d.approvedOnDuty || []).map(x => ({ ...x, kind: 'on_duty' })),
          ...(d.approvedCompOffs || []).map(x => ({ ...x, kind: 'comp_off' })),
          ...allTimesheets
            .filter(x => ['approved', 'rejected'].includes(x.status) && inSelectedMonth(x))
            .map(x => ({ ...x, kind: 'timesheet' })),
          ...allExpenses
            .filter(x => ['approved', 'rejected'].includes(x.status) && inSelectedMonth(x))
            .map(x => ({ ...x, kind: 'expense' })),
          ...settledProfileChanges.filter(inSelectedMonth),
        ];
        const byCreatedDesc = (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
        // Approved Requests reads newest-decided-first — the final approval
        // timestamp (the last decided level's actedAt, via the same helper
        // the export already uses), not when the request was submitted.
        const byApprovedDesc = (a, b) =>
          new Date(exportApprovalInfo(b.approvalLevels).approvedDate || 0) -
          new Date(exportApprovalInfo(a.approvalLevels).approvedDate || 0);
        // A leave's own request status (x.status) can still be 'pending' while
        // the viewer's own level (x.myLevelStatus, leave rows only — see
        // routes/approvals.js) is already decided, when a later level hasn't
        // acted yet. Falls back to x.status for every other kind, and for a
        // leave that's already fully settled, so this changes nothing there.
        const effectiveStatus = (x) => (x.status === 'approved' || x.status === 'rejected') ? x.status : x.myLevelStatus;
        const approved = settledByType.filter(x => effectiveStatus(x) === 'approved').sort(byApprovedDesc);
        const rejected = settledByType.filter(x => effectiveStatus(x) === 'rejected').sort(byCreatedDesc);

        setData({
          leaves,
          permissions,
          regularizations,
          wfhRequests,
          compOffs,
          onDuty,
          timesheets,
          expenses,
          profileChanges,
          approvedLeaves: approved,
          rejectedLeaves: rejected,
          total: (d.total || 0) + timesheets.length + expenses.length + profileChanges.filter(x => x.canAct).length,
        });

        if (!silent && !hadExplicitTab.current && !autoSwitched.current) {
          autoSwitched.current = true;
          // Action-needed tabs only, in the order their cards appear — never
          // the Approved/Rejected history tabs, which are not what "Total
          // Pending" is counting.
          const byTab = [
            ['leaves', leaves], ['permissions', permissions],
            ['regularizations', regularizations], ['wfh', wfhRequests],
            ['compoff', compOffs], ['onduty', onDuty],
            ['timesheets', timesheets],
            ['expenses', expenses],
            ['profileChanges', profileChanges.filter(x => x.canAct)],
          ];
          const currentIsEmpty = !(byTab.find(([id]) => id === tab)?.[1]?.length);
          if (currentIsEmpty) {
            const firstNonEmpty = byTab.find(([, arr]) => arr.length > 0);
            if (firstNonEmpty) setTab(firstNonEmpty[0], { keepParams: true });
          }
        }
      })
      .catch(err => { if (!silent) toast.error(err.response?.data?.message || 'Failed to load approvals'); })
      .finally(() => { if (!silent) setLoading(false); });
  };

  // Re-fetches whenever the month switcher moves, same as the summary tiles
  // below — otherwise the stat tiles say September while the list underneath
  // keeps showing whatever month the page happened to load on.
  useEffect(load, [sumMonth, sumYear]);


  // Picks up newly submitted / approved requests without a manual refresh.
  usePolling(() => load(true), 5000);

  /* Shared by the month-switch effect below and every successful approve /
   * reject / approve-all action (see `action()`) — previously only the month
   * switcher re-fetched this, so an approved-count card stayed stale after
   * settling a request until something else (a full page reload) happened to
   * trigger this same effect again. No local increment on success: the
   * backend only counts a request once its status is 'approved', which for a
   * multi-level request means every level is done — a number this page
   * can't reliably compute itself from one action's response, so it asks the
   * backend again instead of guessing. */
  const loadSummary = () => {
    api.get(`/approvals/summary?month=${sumMonth}&year=${sumYear}`)
      .then(res => setSummary(res.data.data || null))
      .catch(err => toast.error(err.response?.data?.message || 'Failed to load approval summary'));
  };

  // Month-bound history, so it is fetched when the month changes, not polled.
  useEffect(() => {
    setSummary(null);
    loadSummary();
  }, [sumMonth, sumYear]);

  const shiftMonth = (delta) => {
    let m = sumMonth + delta, y = sumYear;
    if (m < 1)  { m = 12; y -= 1; }
    if (m > 12) { m = 1;  y += 1; }
    setSumMonth(m); setSumYear(y);
  };

  /* ── Auto-open modal from ?openId= URL param (email/notification deep-link) ── */
  useEffect(() => {
    const openId = searchParams.get('openId');
    if (!openId || loading) return;
    const allItems = [
      ...data.leaves,
      ...(data.permissions || []),
      ...(data.regularizations || []),
      ...(data.approvedLeaves || []),
      ...(data.rejectedLeaves || []),
      ...(data.wfhRequests || []),
      ...(data.compOffs || []),
      ...(data.onDuty || []),
      ...(data.timesheets || []),
      ...(data.expenses || []),
      ...(data.profileChanges || []),
    ];
    const found = allItems.find(item => item._id === openId);
    if (!found) return;
    const typeToTab = { permission: 'permissions' };
    const keep = { keepParams: true };
    if (data.onDuty?.find(o => o._id === openId)) setTab('onduty', keep);
    else if (data.timesheets?.find(t => t._id === openId)) setTab('timesheets', keep);
    else if (data.expenses?.find(e => e._id === openId)) setTab('expenses', keep);
    else if (data.profileChanges?.find(p => p._id === openId)) setTab('profileChanges', keep);
    else if (data.regularizations?.find(r => r._id === openId)) setTab('regularizations', keep);
    else if (data.permissions?.find(p => p._id === openId)) setTab('permissions', keep);
    else if (data.approvedLeaves?.find(l => l._id === openId)) setTab('approvedLeaves', keep);
    else if (data.rejectedLeaves?.find(l => l._id === openId)) setTab('rejectedLeaves', keep);
    else setTab(typeToTab[found.leaveType] || 'leaves', keep);
    if (data.timesheets?.find(t => t._id === openId) || found.kind === 'timesheet') setDetailTimesheet(found);
    else if (data.expenses?.find(e => e._id === openId) || found.kind === 'expense') setDetailExpense(found);
    else if (data.profileChanges?.find(p => p._id === openId) || found.kind === 'profile_change') setDetailProfileChange(found);
    else setDetailLeave(found);
    setDetailBalance(null);
    if (found.status === 'pending' && found.employee?._id) {
      api.get(`/leaves/balance?employeeId=${found.employee._id}&year=${new Date(found.startDate || Date.now()).getFullYear()}`)
        .then(r => setDetailBalance(r.data.data || []))
        .catch(() => setDetailBalance(null));
    }
  }, [loading, searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  // The 'leaves' tab is the default open one — auto-mark it as seen
  // whenever fresh data arrives so the user never sees a badge on the
  // tab they're already looking at.
  useEffect(() => {
    if (!loading) markTabSeen('leaves', data.leaves?.length || 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, data.leaves?.length]);

  const action = async (endpoint, id, act, reason, approveAll = false) => {
    setActionLoading(id);
    try {
      // Regularizations (and any other multi-level type) return their own
      // message distinguishing a final approval from one that only cleared
      // this approver's level — read it when present instead of always
      // claiming the generic "successfully", which implied the request was
      // fully settled even when another approver was still pending.
      const wireAction = endpoint === 'compensation'
        ? (act === 'approved' ? 'approve' : act === 'rejected' ? 'reject' : act)
        : act;
      const payload = endpoint === 'record-approvals/queue'
        ? { action: wireAction, note: reason }
        : { action: wireAction, rejectionReason: reason, approveAll };
      const res = await api.put(`/${endpoint}/${id}/action`, payload);
      toast.success(res.data?.message || (approveAll ? 'All levels approved' : `${act.charAt(0).toUpperCase() + act.slice(1)} successfully`));
      // A lingering ?openId= from a notification-link visit otherwise makes
      // the auto-open effect above reopen THIS request's popup on the very
      // next poll, for a request the user just acted on and already closed.
      if (searchParams.get('openId')) {
        setSearchParams(prev => { const p = new URLSearchParams(prev); p.delete('openId'); return p; }, { replace: true });
      }
      // Every level now settled: land on Approved Requests so the user sees
      // where it went, without opening its popup. Still pending another
      // level: stay exactly where they were — nothing here is finished yet.
      if (act === 'approved' && res.data?.status === 'approved') setTab('approvedLeaves');
      load();
      loadSummary();
    } catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
    finally { setActionLoading(''); }
  };

  const openExpenseReceipt = async (claim) => {
    try {
      const r = await api.get(`/compensation/${claim._id}/receipt`, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) { toast.error(err.response?.data?.message || 'Could not open receipt'); }
  };

  const leaveTypeColors = {
    casual: 'bg-blue-50 text-blue-700',
    comp_off: 'bg-green-50 text-green-700',
    unpaid: 'bg-slate-50 text-slate-600',
    permission: 'bg-purple-50 text-purple-700'
  };

  const tabCounts = {
    leaves: data.leaves?.length,
    permissions: data.permissions?.length,
    approvedLeaves: data.approvedLeaves?.length,
    rejectedLeaves: data.rejectedLeaves?.length,
    regularizations: data.regularizations?.length,
    wfh: data.wfhRequests?.length,
    compoff: data.compOffs?.length,
    onduty: data.onDuty?.length,
    timesheets: data.timesheets?.length,
    expenses: data.expenses?.length,
    profileChanges: data.profileChanges?.filter(x => x.canAct).length,
  };
  const TABS = APPROVALS_TABS.map(t => [t.id, t.label, tabCounts[t.id]]);

  // History tabs never need action — everything in them is already decided —
  // so a badge there would read as "this needs you" when nothing does. The
  // "unseen" badge is for the queues that are actually waiting on somebody.
  const NO_BADGE_TABS = new Set(['approvedLeaves', 'rejectedLeaves']);

  // Show the badge only if there's at least one item the user hasn't seen
  // yet — i.e. the current count is bigger than what they last viewed. After
  // a hard refresh the seenCounts come back from localStorage, so the badge
  // stays cleared until new items actually arrive.
  const unseenCount = (id) => {
    if (NO_BADGE_TABS.has(id)) return 0;
    const currentCount = tabCounts[id] || 0;
    return currentCount > 0 && currentCount > (seenCounts[id] || 0) ? currentCount : 0;
  };

  /* The navy bar has no click handler of ours to mark a tab seen, so arriving
   * on one does it — the same thing clicking it in the in-page strip does. */
  useEffect(() => {
    if (inWorkspace && !loading) markTabSeen(tab, tabCounts[tab] || 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inWorkspace, loading, tab, tabCounts[tab]]);

  const badgeKey = APPROVALS_TABS.map(t => unseenCount(t.id)).join(',');
  useEffect(() => {
    if (!inWorkspace) return;
    setWorkspaceBadges(LEAVE_APPROVALS_BASE, Object.fromEntries(APPROVALS_TABS.map(t => [t.id, unseenCount(t.id)])));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inWorkspace, badgeKey]);
  useEffect(() => {
    if (!inWorkspace) return;
    return () => clearWorkspaceBadges(LEAVE_APPROVALS_BASE);
  }, [inWorkspace]);

  // Routes a card in the merged Approved/Rejected Requests list to the popup
  // built for its actual kind. 'leave' and 'regularization' already share
  // detailLeave/LeaveDetailModal's own isReg inference (a regularization has
  // no leaveType, a leave always does) — the other three kinds get their own
  // modal instance, the same way WFH already did before this list existed.
  const openSettledDetail = (item) => {
    if (item.kind === 'wfh') setDetailWfh(item);
    else if (item.kind === 'comp_off') setDetailCompOff(item);
    else if (item.kind === 'on_duty') setDetailOnDuty(item);
    else if (item.kind === 'timesheet') setDetailTimesheet(item);
    else if (item.kind === 'expense') setDetailExpense(item);
    else if (item.kind === 'profile_change') setDetailProfileChange(item);
    else setDetailLeave(item);
  };

  /* ── Visual language for each request kind ── */
  const LOOK = {
    leave:          { icon: CalendarDays, bg: '#ecebf6', fg: '#2a2260', label: 'Leave' },
    permission:     { icon: KeyRound,     bg: '#f4eefb', fg: '#6b4ba8', label: 'Permission' },
    regularization: { icon: Clock,        bg: '#e6f6fc', fg: '#1b7fa6', label: 'Regularization' },
    wfh:            { icon: Home,         bg: '#e8f5ec', fg: '#2f8f4e', label: 'Work from home' },
    on_duty:        { icon: Briefcase,    bg: '#fdf4e3', fg: '#a06a0a', label: 'On duty' },
    comp_off:       { icon: Gift,         bg: '#fdeeee', fg: '#b84a4a', label: 'Comp-off' },
    timesheet:      { icon: Clock3,       bg: '#e6f6fc', fg: '#117c99', label: 'Timesheet' },
    expense:        { icon: Wallet,       bg: '#fff3d9', fg: '#9a6500', label: 'Expense claim' },
    profile_change: { icon: UserRound,    bg: '#f4eefb', fg: '#6b4ba8', label: 'Profile change' },
  };
  const initials = (e) => `${e?.firstName?.[0] || ''}${e?.lastName?.[0] || ''}`.toUpperCase() || '?';
  const PILL = { approved: 'bg-[#e8f5ec] text-[#2f8f4e]', rejected: 'bg-[#fdecec] text-[#c43b3b]', pending: 'bg-[#fdf4e3] text-[#a06a0a]', submitted: 'bg-[#e6f6fc] text-[#117c99]' };

  const ActionBtns = ({ endpoint, id, canActLeave, status }) => {
    const canAct = ['leaves', 'regularizations', 'comp-off', 'wfh', 'on-duty'].includes(endpoint)
      ? status === 'pending' && !!canActLeave
      : (status === 'pending' || status === 'submitted');
    if (!canAct) {
      return <span className={`min-w-[78px] text-center text-[11.5px] px-2.5 py-1 rounded-full font-semibold capitalize ${PILL[status] || 'bg-[#f1f1f5] text-[#6b6b7b]'}`}>{status || 'pending'}</span>;
    }
    return (
      <>
        <button onClick={(e) => { e.stopPropagation(); action(endpoint, id, 'approved'); }} disabled={!!actionLoading} className="hm-act hm-act-ok"><Check size={14} strokeWidth={2.5} /> Approve</button>
        {(endpoint === 'leaves' || endpoint === 'comp-off' || endpoint === 'wfh') && canApproveAll && (
          <button title="Approve every remaining level" onClick={async (e) => { e.stopPropagation(); if (await askConfirm('Approve all remaining levels for this request? This skips any other pending approvers.')) action(endpoint, id, 'approved', undefined, true); }} disabled={!!actionLoading}
            className="hm-act hm-act-view"><CheckCheck size={14} /></button>
        )}
        <button title="Reject" onClick={(e) => { e.stopPropagation(); setRejectModal({ endpoint, id, reasonRequired: ['timesheets', 'compensation', 'record-approvals/queue'].includes(endpoint) }); setRejectReason(''); }} disabled={!!actionLoading} className="hm-act hm-act-no"><X size={14} strokeWidth={2.5} /></button>
      </>
    );
  };

  /* Where a multi-level request has got to, as dots: ● done, ◉ waiting, ○ ahead. */
  const Levels = ({ levels, status }) => {
    if (!Array.isArray(levels) || levels.length === 0) return null;
    const done = levels.filter(a => a.status === 'approved').length;
    return (
      <div className="flex flex-col items-start gap-1">
        <div className="flex items-center gap-1">
          {levels.map((a, i) => (
            <span key={i} className={`h-1.5 rounded-full transition-all ${a.status === 'approved' ? 'w-5 bg-[#2f8f4e]' : a.status === 'rejected' ? 'w-5 bg-[#d64545]' : i === done && status === 'pending' ? 'w-5 bg-[#e3a21a]' : 'w-3 bg-[#e6e6ee]'}`} />
          ))}
        </div>
        <span className="text-[11px] text-[#9a9aa8]">{status === 'pending' ? `Level ${Math.min(done + 1, levels.length)} of ${levels.length}` : `${levels.length} level${levels.length === 1 ? '' : 's'}`}</span>
      </div>
    );
  };

  /* One row shape for every kind of request. */
  const pkey = (pk) => `${pk.endpoint}:${pk.id}`;
  const togglePick = (pk) => setPicked(prev => { const n = { ...prev }; const k = pkey(pk); if (n[k]) delete n[k]; else n[k] = pk; return n; });
  /* Others off on any of the same days (approved or still asked). */
  const clashOf = (l) => {
    if (!l?.startDate) return [];
    const a = String(l.startDate).slice(0, 10), b = String(l.endDate || l.startDate).slice(0, 10);
    const seen = new Set();
    return teamLeaves.filter(x => x._id !== l._id && String(x.employee?._id) !== String(l.employee?._id)
      && ['approved', 'pending'].includes(x.status) && x.leaveType !== 'permission'
      && String(x.startDate).slice(0, 10) <= b && String(x.endDate || x.startDate).slice(0, 10) >= a)
      .filter(x => { const k = String(x.employee?._id); if (seen.has(k)) return false; seen.add(k); return true; });
  };
  const ClashNote = ({ l }) => {
    const c = clashOf(l);
    if (!c.length) return null;
    const names = c.map(x => x.employee?.firstName).filter(Boolean);
    return (
      <p className="mt-1 inline-flex items-center gap-1.5 text-[11.5px] font-semibold px-2 py-0.5 rounded-full bg-[#fdf4e3] text-[#8a5a06]" title={c.map(x => `${x.employee?.firstName} ${x.employee?.lastName} · ${x.status}`).join('\n')}>
        ⚠ {c.length} other{c.length === 1 ? '' : 's'} off then: {names.slice(0, 3).join(', ')}{names.length > 3 ? '…' : ''}
      </p>
    );
  };

  const row = ({ key, emp, look, title, when, sub, reason, levels, status, notes, onView, actions, clickable, pick }) => (
    <div key={key} onClick={clickable ? onView : undefined}
      className={`group px-5 py-4 flex items-center gap-4 transition-colors ${pick && picked[pkey(pick)] ? 'bg-[#f7f6fd]' : 'hover:bg-[#fafafc]'} ${clickable ? 'cursor-pointer' : ''}`}>
      {pick && (
        <button type="button" onClick={(e) => { e.stopPropagation(); togglePick(pick); }} aria-label="Select"
          className={`w-5 h-5 rounded-md border-2 flex items-center justify-center flex-shrink-0 transition-all ${picked[pkey(pick)] ? 'bg-[#2a2260] border-[#2a2260] text-white scale-105' : 'border-[#d2d1dd] hover:border-[#2a2260] bg-white'}`}>
          {picked[pkey(pick)] && <Check size={12} strokeWidth={3} />}
        </button>
      )}
      <div className="relative flex-shrink-0">
        <span className="w-11 h-11 rounded-full bg-[#f1f1f7] text-[#2a2260] text-[14px] font-semibold flex items-center justify-center">{initials(emp)}</span>
        <span className="absolute -bottom-1 -right-1 w-[22px] h-[22px] rounded-lg ring-2 ring-white flex items-center justify-center" style={{ background: look.bg, color: look.fg }}>
          <look.icon size={12} strokeWidth={2.2} />
        </span>
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-[14px] font-semibold text-[#17113d] truncate">
          {emp?.firstName} {emp?.lastName}
          <span className="font-normal text-[12px] text-[#9a9aa8]"> · {emp?.employeeId}{emp?.department ? ` · ${emp.department}` : ''}</span>
        </p>
        <p className="text-[13px] text-[#4a4a5a] mt-0.5 flex items-center gap-1.5 flex-wrap">
          <span className="font-semibold capitalize" style={{ color: look.fg }}>{title}</span>
          {when && <><span className="text-[#c4c4cf]">·</span><span>{when}</span></>}
          {sub && <><span className="text-[#c4c4cf]">·</span><span className="text-[#8a8a98]">{sub}</span></>}
        </p>
        {reason && <p className="text-[12.5px] text-[#8a8a98] mt-0.5 truncate">{reason}</p>}
        {notes}
      </div>
      <div className="hidden lg:block w-[130px] flex-shrink-0"><Levels levels={levels} status={status} /></div>
      <div className="flex items-center gap-2 flex-shrink-0" onClick={e => e.stopPropagation()}>
        {actions}
        <button onClick={onView} className="att-icon-btn" title="View details"><Eye size={15} /></button>
      </div>
    </div>
  );

  const behalf = (levels) => pendingBehalfNote(levels) && <p className="text-[12px] text-[#a06a0a] mt-0.5">{pendingBehalfNote(levels)}</p>;
  const range = (a, b) => (String(a).slice(0, 10) === String(b).slice(0, 10) || !b)
    ? fmtDay(a, { weekday: 'short', day: 'numeric', month: 'short' })
    : `${fmtDay(a, { day: 'numeric', month: 'short' })} – ${fmtDay(b, { day: 'numeric', month: 'short' })}`;
  const openLeave = (l) => {
    setDetailLeave(l); setDetailBalance(null);
    if (l.status === 'pending' && l.employee?._id) {
      api.get(`/leaves/balance?employeeId=${l.employee._id}&year=${new Date(l.startDate || Date.now()).getFullYear()}`)
        .then(r => setDetailBalance(r.data.data || [])).catch(() => setDetailBalance(null));
    }
  };
  const lookOf = (l) => l.kind && LOOK[l.kind] ? LOOK[l.kind] : l.leaveType === 'permission' ? LOOK.permission : LOOK.leave;

  /* A settled request (Approved / Rejected tabs) of any kind. */
  const settledRow = (l) => {
    const look = lookOf(l);
    const meta = KIND_META[l.kind];
    const title = meta ? look.label : (LEAVE_TYPE_LABELS[l.leaveType] || `${l.leaveType} leave`);
    let when, sub;
    if (l.kind === 'regularization') { when = fmtDay(l.date, { weekday: 'short', day: 'numeric', month: 'short' }); sub = [l.checkIn && `In ${fmt.time(l.checkIn)}`, l.checkOut && `Out ${fmt.time(l.checkOut)}`].filter(Boolean).join(' · '); }
    else if (l.kind === 'wfh') when = fmtDay(l.date, { weekday: 'short', day: 'numeric', month: 'short' });
    else if (l.kind === 'on_duty') { when = range(l.startDate, l.endDate); sub = l.unit === 'hours' && l.startTime ? `${fmt.time(l.startTime)} – ${fmt.time(l.endTime)}` : null; }
    else if (l.kind === 'comp_off') { when = `Worked ${fmtDay(l.workedDate, { day: 'numeric', month: 'short' })}`; sub = l.compOffDate ? `Off ${fmtDay(l.compOffDate, { day: 'numeric', month: 'short' })}` : null; }
    else if (l.kind === 'timesheet') { when = range(l.weekStartDate, l.weekEndDate); sub = `${Number(l.totalHours || 0).toFixed(1)} hours`; }
    else if (l.kind === 'expense') { when = fmtDay(l.claimDate, { weekday: 'short', day: 'numeric', month: 'short' }); sub = `₹${Number(l.amount || 0).toLocaleString('en-IN')}`; }
    else if (l.kind === 'profile_change') { when = fmtDay(l.createdAt, { day: 'numeric', month: 'short' }); sub = `${(l.changes || []).length} field${(l.changes || []).length === 1 ? '' : 's'}`; }
    else { when = range(l.startDate, l.endDate); sub = `${amountLabel(l, fmt.timeFormat)}${l.isHalfDay ? ` · ${halfDayLabel(l.halfDayType)}` : ''}`; }
    return row({
      key: l._id, emp: l.employee, look, title, when, sub, reason: l.reason, levels: l.approvalLevels, status: l.status, clickable: true,
      onView: () => openSettledDetail(l),
      notes: <>
        {l.rejectionReason && <p className="text-[12px] text-[#c43b3b] mt-0.5 truncate">Reason: {l.rejectionReason}</p>}
        {decisionLabel(l) && <p className="text-[11.5px] text-[#9a9aa8] mt-0.5">{decisionLabel(l)}</p>}
      </>,
      actions: <ActionBtns endpoint={meta?.endpoint || 'leaves'} id={l._id} canActLeave={false} status={l.status} />,
    });
  };

  const pickedList = Object.values(picked);
  useEffect(() => { setPicked({}); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const bulk = async (act) => {
    if (!pickedList.length) return;
    let reason;
    if (act === 'rejected') {
      const reasonRequired = pickedList.some(x => ['timesheets', 'compensation', 'record-approvals/queue'].includes(x.endpoint));
      reason = window.prompt(`Reject ${pickedList.length} request${pickedList.length === 1 ? '' : 's'}? Add a reason${reasonRequired ? '' : ' (optional)'}:`, '');
      if (reason === null) return;
      if (reasonRequired && !reason.trim()) { toast.error('Add a reason before rejecting these requests.'); return; }
    }
    setBulkBusy(true);
    let ok = 0, fail = 0;
    for (const it of pickedList) {
      try {
        const wireAction = it.endpoint === 'compensation' ? (act === 'approved' ? 'approve' : 'reject') : act;
        const payload = it.endpoint === 'record-approvals/queue'
          ? { action: wireAction, note: reason || undefined }
          : { action: wireAction, rejectionReason: reason || undefined };
        await api.put(`/${it.endpoint}/${it.id}/action`, payload); ok++;
      }
      catch (_) { fail++; }
    }
    setBulkBusy(false);
    setPicked({});
    toast[fail ? 'error' : 'success'](`${ok} ${act === 'approved' ? 'approved' : 'rejected'}${fail ? ` · ${fail} could not be updated` : ''}`);
    load(); loadSummary();
  };
  const selectAllOn = (list, endpoint) => {
    const n = { ...picked };
    (list || []).filter(x => ['pending', 'submitted'].includes(x.status) && x.canAct && x.employee?._id !== user?._id)
      .forEach(x => { n[`${endpoint}:${x._id}`] = { endpoint, id: x._id, name: x.employee?.firstName }; });
    setPicked(n);
  };
  const TAB_LIST = { leaves: [data.leaves, 'leaves'], permissions: [data.permissions, 'leaves'], regularizations: [data.regularizations, 'regularizations'],
    wfh: [data.wfhRequests, 'wfh'], onduty: [data.onDuty, 'on-duty'], compoff: [data.compOffs, 'comp-off'], timesheets: [data.timesheets, 'timesheets'], expenses: [data.expenses, 'compensation'], profileChanges: [data.profileChanges, 'record-approvals/queue'] };

  const EmptyState = ({ icon: Icon, message }) => (
    <div className="text-center py-16 px-6">
      <div className="w-14 h-14 mx-auto rounded-2xl bg-[#e8f5ec] flex items-center justify-center text-[#2f8f4e]"><Icon size={24} /></div>
      <p className="text-[14.5px] font-semibold text-[#17113d] mt-4">{message}</p>
      <p className="text-[12.5px] text-[#8a8a98] mt-1">New requests from your team will appear here.</p>
    </div>
  );

  const ShowMoreFooter = ({ tabId, total, shown }) => shown >= total ? null : (
    <div className="p-4 text-center">
      <button onClick={() => showMore(tabId)} className="h-9 px-4 rounded-xl border border-[#e2e2ea] text-[12.5px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8]">
        Show {Math.min(PAGE_SIZE, total - shown)} more · {total - shown} left
      </button>
    </div>
  );

  /* The queue, broken down — each line jumps to its tab. */
  const queue = [
    ['leaves', 'Leave', LOOK.leave, data.leaves?.length || 0],
    ['permissions', 'Permission', LOOK.permission, data.permissions?.length || 0],
    ['regularizations', 'Regularization', LOOK.regularization, data.regularizations?.length || 0],
    ['wfh', 'Work from home', LOOK.wfh, data.wfhRequests?.length || 0],
    ['onduty', 'On duty', LOOK.on_duty, data.onDuty?.length || 0],
    ['compoff', 'Comp-off', LOOK.comp_off, data.compOffs?.length || 0],
    ['timesheets', 'Timesheets', LOOK.timesheet, data.timesheets?.length || 0],
    ['expenses', 'Expenses', LOOK.expense, data.expenses?.length || 0],
    ['profileChanges', 'Profile changes', LOOK.profile_change, data.profileChanges?.filter(x => x.canAct).length || 0],
  ];
  const queueMax = Math.max(1, ...queue.map(q => q[3]));
  const approvedTiles = [
    ['Casual leave', summary?.casual, LOOK.leave, { kind: 'leave', leaveType: 'casual' }],
    ['Permission', summary?.permissions, LOOK.permission, { kind: 'leave', leaveType: 'permission' }],
    ['Regularization', summary?.regularizations, LOOK.regularization, { kind: 'regularization' }],
    ['Loss of pay', summary?.lop, { ...LOOK.leave, icon: Wallet, bg: '#f1f1f5', fg: '#4a4a5a' }, { kind: 'leave', leaveType: 'unpaid' }],
    ['Work from home', summary?.wfh, LOOK.wfh, { kind: 'wfh' }],
    ['Comp-off', summary?.compOff, LOOK.comp_off, { kind: 'comp_off' }],
    ['On duty', summary?.onDuty, LOOK.on_duty, { kind: 'on_duty' }],
    ['Timesheets', data.approvedLeaves?.filter(x => x.kind === 'timesheet').length || 0, LOOK.timesheet, { kind: 'timesheet' }],
    ['Expenses', data.approvedLeaves?.filter(x => x.kind === 'expense').length || 0, LOOK.expense, { kind: 'expense' }],
    ['Profile changes', data.approvedLeaves?.filter(x => x.kind === 'profile_change').length || 0, LOOK.profile_change, { kind: 'profile_change' }],
  ];
  const openApproved = (label, f) => {
    setApprovedFilter({ ...f, label: `${label} approved` });
    setTab('approvedLeaves'); markTabSeen('approvedLeaves', tabCounts.approvedLeaves || 0); setSearchFilter('');
  };

  /* Department + From/To Date + name filters (from main) applied to every
   * pending tab, each matched on the request's own date. */
  const passes = (l, from, to) => {
    if (deptFilter && l.employee?.department !== deptFilter) return false;
    if (!matchesDateRange(from, to, dateFilter)) return false;
    return !searchFilter || `${l.employee?.firstName} ${l.employee?.lastName}`.toLowerCase().includes(searchFilter.toLowerCase());
  };
  const fd = {
    leaves: (data.leaves || []).filter(l => passes(l, l.startDate, l.endDate)),
    permissions: (data.permissions || []).filter(l => passes(l, l.startDate, l.endDate)),
    regularizations: (data.regularizations || []).filter(l => passes(l, l.date, l.date)),
    wfhRequests: (data.wfhRequests || []).filter(l => passes(l, l.date, l.date)),
    onDuty: (data.onDuty || []).filter(l => passes(l, l.startDate, l.endDate)),
    compOffs: (data.compOffs || []).filter(l => passes(l, l.workedDate, l.workedDate)),
  };

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      {/* ── Header ── */}
      {!embedded && (
        <div className="flex flex-wrap items-end gap-4">
          <div className="mr-auto">
            <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Approvals</h1>
            <p className="text-[13px] text-[#8a8a98] mt-0.5">
              {loading ? 'Gathering your queue…' : data.total > 0 ? `${data.total} request${data.total === 1 ? ' is' : 's are'} waiting for your decision.` : "You're all caught up. Nice work."}
            </p>
          </div>
          <button onClick={load} className="h-10 px-3.5 rounded-xl border border-[#e2e2ea] bg-white text-[13px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] flex items-center gap-1.5">
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      )}

      {/* ── Queue + this month ── */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.5fr] gap-5">
        <section className="att-today !p-6 flex flex-col">
          <p className="text-[11px] font-bold uppercase tracking-[.18em] text-white/55">Waiting for you</p>
          <div className="flex items-end gap-3 mt-2">
            <span className="text-[44px] font-semibold leading-none tabular-nums">{loading ? '–' : data.total}</span>
            <span className="text-[13px] text-white/60 mb-1.5">request{data.total === 1 ? '' : 's'} to review</span>
          </div>
          <div className="mt-5 space-y-2.5">
            {queue.map(([id, label, look, n]) => (
              <button key={id} onClick={() => { setTab(id); markTabSeen(id, tabCounts[id] || 0); setSearchFilter(''); }}
                className={`w-full flex items-center gap-3 text-left group/q ${n === 0 ? 'opacity-45' : ''}`}>
                <span className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 bg-white/10 text-white"><look.icon size={14} /></span>
                <span className="w-[112px] text-[12.5px] text-white/80 group-hover/q:text-white">{label}</span>
                <span className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <span className="block h-full rounded-full bg-gradient-to-r from-[#7fd49b] to-[#4fbf73] att-kpi-bar" style={{ width: `${(n / queueMax) * 100}%` }} />
                </span>
                <span className="w-6 text-right text-[13px] font-semibold tabular-nums">{n}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="att-kpi !p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[15px] font-semibold text-[#17113d]">Approved this month</p>
              <p className="text-[12.5px] text-[#8a8a98] mt-0.5">Tap a tile to see those requests.</p>
            </div>
            <div className="flex items-center gap-2">
            <button onClick={() => setExportOpen(true)} title="Export this month's requests"
              className="h-10 px-3 rounded-xl border border-[#e2e2ea] bg-white text-[12.5px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] flex items-center gap-1.5">
              <Download size={14} /> Export
            </button>
            <div className="inline-flex items-center rounded-xl bg-[#f1f1f6] p-1">
              <button onClick={() => shiftMonth(-1)} className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6b6b7b] hover:bg-white"><ChevronLeft size={15} /></button>
              <span className="text-[12.5px] font-semibold text-[#17113d] w-[118px] text-center">{MONTHS[sumMonth - 1]} {sumYear}</span>
              <button onClick={() => shiftMonth(1)} className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6b6b7b] hover:bg-white"><ChevronRight size={15} /></button>
            </div>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-5">
            {approvedTiles.map(([label, v, look, f]) => (
              <button key={label} onClick={() => openApproved(label, f)}
                className="text-left rounded-xl border border-[#ececf2] px-3.5 py-3 hover:border-[#cfcde0] hover:-translate-y-0.5 transition-all">
                <span className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: look.bg, color: look.fg }}><look.icon size={14} /></span>
                <p className="text-[22px] font-semibold text-[#17113d] mt-2 leading-none tabular-nums">{v ?? '–'}</p>
                <p className="text-[11.5px] text-[#8a8a98] mt-1 truncate">{label}</p>
              </button>
            ))}
            <div className="rounded-xl px-3.5 py-3 bg-[#2a2260] text-white">
              <span className="w-7 h-7 rounded-lg flex items-center justify-center bg-white/15"><CheckCheck size={14} /></span>
              <p className="text-[22px] font-semibold mt-2 leading-none tabular-nums">{approvedTiles.reduce((a, t) => a + (Number(t[1]) || 0), 0)}</p>
              <p className="text-[11.5px] text-white/65 mt-1">Approved in total</p>
            </div>
          </div>
        </section>
      </div>

      {/* ── Exit Interview approver tasks (Phase 3B.1) — separate from the
          leave/regularization/WFH/on-duty/comp-off queue above and below;
          its own fetch, its own modal, nothing shared. Only renders once
          loaded and only if GET /my-pending-tasks actually returned
          something for this user — never a role-based guess. ── */}
      {!exitTasksLoading && exitTasks.length > 0 && (
        <section className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#efeff4]">
            <h2 className="text-[15px] font-semibold text-[#17113d]">Exit Interview — waiting on you</h2>
            <p className="text-[12.5px] text-[#8a8a98] mt-0.5">Stages and no-dues items assigned to you as Reporting Authority or Division Head.</p>
          </div>
          <div className="divide-y divide-[#f4f4f8]">
            {exitTasks.map(t => (
              <button key={`${t.reportId}-${t.stageKey}`}
                onClick={() => setExitModalTarget({ employeeId: t.employeeId, employeeName: `${t.employeeFirstName} ${t.employeeLastName}`.trim(), stageKey: exitTaskStageFor(t.stageKey) })}
                className="w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-[#f6f7fa]">
                <span className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 bg-[#fdf4e3] text-[#a06a0a]"><LogOut size={16} /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] font-semibold text-[#17113d]">
                    {t.employeeCode ? `${t.employeeCode} - ${t.employeeFirstName} ${t.employeeLastName}` : `${t.employeeFirstName} ${t.employeeLastName}`}
                  </p>
                  <p className="text-[12.5px] text-[#8a8a98] mt-0.5">
                    {EXIT_STAGE_LABELS[t.stageKey] || t.stageKey}
                    {t.pendingSince && <> · Pending since {new Date(t.pendingSince).toLocaleDateString('en-GB')}</>}
                  </p>
                </div>
                <span className="text-[12.5px] font-semibold text-[#2a2260] flex-shrink-0">Open →</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* ── The list ── */}
      <section className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden">
        {!inWorkspace && (
          <div className="flex items-center gap-6 px-5 border-b border-[#efeff4] overflow-x-auto scrollbar-none">
            {TABS.map(([id, label, count]) => (
              <button key={id} onClick={() => { setTab(id); markTabSeen(id, count || 0); setSearchFilter(''); }}
                className={`relative h-[52px] flex items-center gap-1.5 text-[13.5px] whitespace-nowrap flex-shrink-0 transition-colors ${tab === id ? 'font-semibold text-[#17113d]' : 'font-medium text-[#8a8a98] hover:text-[#17113d]'}`}>
                {label}
                {unseenCount(id) > 0 && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-[#fdf4e3] text-[#a06a0a]">{count}</span>}
                {tab === id && <span className="nx-ul absolute left-0 right-0 bottom-0 h-[2.5px] rounded-t bg-[#2a2260]" />}
              </button>
            ))}
          </div>
        )}

        {(() => {
          // Approved/Rejected are already scoped to the selected month
          // server-side, so their own From/To Date inputs are clamped to
          // that month's bounds — a date outside it would otherwise look
          // like it's showing something it structurally cannot. The other
          // six tabs are the org's full backlog with no month bound, so
          // their inputs allow any date.
          const monthScoped = ['approvedLeaves', 'rejectedLeaves'].includes(tab);
          return (
          <div className="px-5 py-3 border-b border-slate-100 flex items-center gap-3 flex-wrap">
            <div className="relative w-64">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
              <input type="text" placeholder="Find a person…" value={searchFilter} onChange={e => setSearchFilter(e.target.value)}
                className="h-9 pl-8 pr-3 w-full bg-white border border-[#e6e6ee] rounded-xl text-[13px] outline-none" />
            </div>

            {/* Department — narrows whichever tab is open to one department;
                list is built from whichever employees already have a record
                loaded here, so nothing is hardcoded and no extra fetch runs. */}
            <select
              value={deptFilter}
              onChange={e => setDeptFilter(e.target.value)}
              className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-[15px] text-slate-600 outline-none focus:border-brand-400"
            >
              <option value="">All Departments</option>
              {approvalDepartments.map(d => <option key={d} value={d}>{d}</option>)}
            </select>

            {/* From/To Date — every tab, matched against each request's own
                date (see matchesDateRange/matchesItemDate), never when it
                was submitted or decided. A single date leaves "to" blank;
                filling both makes it a range. */}
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={dateFilter.from}
                min={monthScoped ? monthBounds.start : undefined}
                max={monthScoped ? monthBounds.end : undefined}
                onChange={e => setDateFilter(f => ({ ...f, from: e.target.value }))}
                className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-[15px] text-slate-600 outline-none focus:border-brand-400"
                aria-label="Date from"
              />
              <span className="text-slate-600 text-[13px]">to</span>
              <input
                type="date"
                value={dateFilter.to}
                min={monthScoped ? monthBounds.start : (dateFilter.from || undefined)}
                max={monthScoped ? monthBounds.end : undefined}
                onChange={e => setDateFilter(f => ({ ...f, to: e.target.value }))}
                className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-[15px] text-slate-600 outline-none focus:border-brand-400"
                aria-label="Date to"
              />
            </div>

            {(searchFilter || deptFilter || dateFilter.from || dateFilter.to) && (
              <button onClick={clearApprovalsFilters} className="flex items-center gap-1 text-slate-600 hover:text-slate-700 text-[13.5px] font-medium">
                <X size={13} /> Clear filters
              </button>
            )}

            {tab === 'approvedLeaves' && approvedFilter && (
              <span className="flex items-center gap-1.5 bg-[#ecebf6] text-[#2a2260] text-[12.5px] font-semibold pl-3 pr-1.5 h-8 rounded-full">
                {approvedFilter.label}
                <button onClick={() => setApprovedFilter(null)} className="w-5 h-5 rounded-full hover:bg-white flex items-center justify-center" aria-label="Clear filter"><X size={12} /></button>
              </span>
            )}
          </div>
          );
        })()}

        {TAB_LIST[tab] && (TAB_LIST[tab][0] || []).some(x => ['pending', 'submitted'].includes(x.status) && x.canAct && x.employee?._id !== user?._id) && (
          <div className="px-5 py-2.5 border-b border-[#efeff4] bg-[#fbfbfd] flex items-center gap-3 text-[12.5px]">
            <button onClick={() => selectAllOn(...TAB_LIST[tab])} className="font-semibold text-[#2a2260] hover:underline">Select all on this tab</button>
            {pickedList.length > 0 && <><span className="text-[#d2d1dd]">·</span><button onClick={() => setPicked({})} className="text-[#6e6d80] hover:text-[#17113d]">Clear selection</button></>}
            <span className="ml-auto text-[#9a9aa8]">Tick requests to approve them together</span>
          </div>
        )}
        {loading ? (
          <div className="flex justify-center py-16"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
        ) : (
          <div className="divide-y divide-[#f1f1f5]">
            {tab === 'leaves' && (fd.leaves?.length === 0
              ? <EmptyState icon={CheckCircle} message="No leave requests waiting" />
              : <>
                {getVisible('leaves', fd.leaves).map(l => row({
                  pick: (l.status === 'pending' && l.canAct && l.employee?._id !== user?._id) ? { endpoint: 'leaves', id: l._id, name: `${l.employee?.firstName || ''}` } : null,
                  key: l._id, emp: l.employee, look: LOOK.leave,
                  title: LEAVE_TYPE_LABELS[l.leaveType] || `${l.leaveType} leave`,
                  when: range(l.startDate, l.endDate),
                  sub: `${l.totalDays} day${Number(l.totalDays) !== 1 ? 's' : ''}${l.isHalfDay ? ` · ${halfDayLabel(l.halfDayType)}` : ''}`,
                  reason: l.reason, levels: l.approvalLevels, status: l.status, notes: <>{behalf(l.approvalLevels)}{l.status === 'pending' && <ClashNote l={l} />}</>,
                  onView: () => openLeave(l),
                  actions: <ActionBtns endpoint="leaves" id={l._id} canActLeave={l.canAct && l.employee?._id !== user?._id} status={l.status} />,
                }))}
                <ShowMoreFooter tabId="leaves" total={fd.leaves.length} shown={getVisible('leaves', fd.leaves).length} />
              </>)}

            {tab === 'permissions' && (fd.permissions?.length === 0
              ? <EmptyState icon={CheckCircle} message="No permission requests waiting" />
              : <>
                {getVisible('permissions', fd.permissions).map(p => row({
                  pick: (p.status === 'pending' && p.canAct && p.employee?._id !== user?._id) ? { endpoint: 'leaves', id: p._id, name: `${p.employee?.firstName || ''}` } : null,
                  key: p._id, emp: p.employee, look: LOOK.permission, title: 'Permission',
                  when: fmtDay(p.startDate, { weekday: 'short', day: 'numeric', month: 'short' }),
                  sub: `${formatHoursDuration(p.hours)}${p.startTime && p.endTime ? ` · ${fmt.time(p.startTime)}–${fmt.time(p.endTime)}` : ''}`,
                  reason: p.reason, levels: p.approvalLevels, status: p.status, notes: behalf(p.approvalLevels),
                  onView: () => openLeave(p),
                  actions: <ActionBtns endpoint="leaves" id={p._id} canActLeave={p.canAct && p.employee?._id !== user?._id} status={p.status} />,
                }))}
                <ShowMoreFooter tabId="permissions" total={fd.permissions.length} shown={getVisible('permissions', fd.permissions).length} />
              </>)}

            {tab === 'approvedLeaves' && (() => {
              const list = data.approvedLeaves?.filter(l => {
                if (approvedFilter && l.kind !== approvedFilter.kind) return false;
                if (approvedFilter?.leaveType && l.leaveType !== approvedFilter.leaveType) return false;
                if (deptFilter && l.employee?.department !== deptFilter) return false;
                if (!matchesItemDate(l, dateFilter)) return false;
                return !searchFilter || `${l.employee?.firstName} ${l.employee?.lastName}`.toLowerCase().includes(searchFilter.toLowerCase());
              }) || [];
              return list.length === 0
                ? <EmptyState icon={CheckCircle} message="No approved requests found" />
                : <>{getVisible('approvedLeaves', list).map(settledRow)}<ShowMoreFooter tabId="approvedLeaves" total={list.length} shown={getVisible('approvedLeaves', list).length} /></>;
            })()}

            {tab === 'rejectedLeaves' && (() => {
              const list = data.rejectedLeaves?.filter(l => {
                if (deptFilter && l.employee?.department !== deptFilter) return false;
                if (!matchesItemDate(l, dateFilter)) return false;
                return !searchFilter || `${l.employee?.firstName} ${l.employee?.lastName}`.toLowerCase().includes(searchFilter.toLowerCase());
              }) || [];
              return list.length === 0
                ? <EmptyState icon={XCircle} message="No rejected requests found" />
                : <>{getVisible('rejectedLeaves', list).map(settledRow)}<ShowMoreFooter tabId="rejectedLeaves" total={list.length} shown={getVisible('rejectedLeaves', list).length} /></>;
            })()}

            {tab === 'regularizations' && (fd.regularizations?.length === 0
              ? <EmptyState icon={Clock} message="No regularizations waiting" />
              : <>
                {getVisible('regularizations', fd.regularizations).map(r => row({
                  pick: (r.status === 'pending' && r.canAct && r.employee?._id !== user?._id) ? { endpoint: 'regularizations', id: r._id, name: `${r.employee?.firstName || ''}` } : null,
                  key: r._id, emp: r.employee, look: LOOK.regularization, title: 'Regularization',
                  when: fmtDay(r.date, { weekday: 'short', day: 'numeric', month: 'short' }),
                  sub: [r.checkIn && `In ${fmt.time(r.checkIn)}`, r.checkOut && `Out ${fmt.time(r.checkOut)}`, r.requestedHours != null && fmt.hours(r.requestedHours)].filter(Boolean).join(' · '),
                  reason: r.reason, levels: r.approvalLevels, status: r.status,
                  onView: () => setDetailLeave(r),
                  actions: <ActionBtns endpoint="regularizations" id={r._id} canActLeave={r.canAct && r.employee?._id !== user?._id} status={r.status} />,
                }))}
                <ShowMoreFooter tabId="regularizations" total={fd.regularizations.length} shown={getVisible('regularizations', fd.regularizations).length} />
              </>)}

            {tab === 'wfh' && (fd.wfhRequests?.length === 0
              ? <EmptyState icon={Home} message="No WFH requests waiting" />
              : <>
                {getVisible('wfh', fd.wfhRequests).map(w => row({
                  pick: (w.status === 'pending' && w.canAct && w.employee?._id !== user?._id) ? { endpoint: 'wfh', id: w._id, name: `${w.employee?.firstName || ''}` } : null,
                  key: w._id, emp: w.employee, look: LOOK.wfh, title: 'Work from home',
                  when: fmtDay(w.date, { weekday: 'short', day: 'numeric', month: 'short' }),
                  reason: w.reason, levels: w.approvalLevels, status: w.status, notes: behalf(w.approvalLevels),
                  onView: () => setDetailWfh(w),
                  actions: <ActionBtns endpoint="wfh" id={w._id} canActLeave={w.canAct && w.employee?._id !== user?._id} status={w.status} />,
                }))}
                <ShowMoreFooter tabId="wfh" total={fd.wfhRequests.length} shown={getVisible('wfh', fd.wfhRequests).length} />
              </>)}

            {tab === 'onduty' && (fd.onDuty?.length === 0
              ? <EmptyState icon={Briefcase} message="No on-duty requests waiting" />
              : <>
                {getVisible('onduty', fd.onDuty).map(o => row({
                  pick: (o.status === 'pending' && o.canAct && o.employee?._id !== user?._id) ? { endpoint: 'on-duty', id: o._id, name: `${o.employee?.firstName || ''}` } : null,
                  key: o._id, emp: o.employee, look: LOOK.on_duty,
                  title: o.requestType === 'work_from_home' ? 'On duty · from home' : 'On duty · client visit',
                  when: range(o.startDate, o.endDate),
                  sub: o.unit === 'hours' && o.startTime ? `${fmt.time(o.startTime)} – ${fmt.time(o.endTime)}` : null,
                  reason: o.reason, levels: o.approvalLevels, status: o.status, notes: behalf(o.approvalLevels),
                  onView: () => setDetailOnDuty(o),
                  actions: <ActionBtns endpoint="on-duty" id={o._id} canActLeave={o.canAct && o.employee?._id !== user?._id} status={o.status} />,
                }))}
                <ShowMoreFooter tabId="onduty" total={fd.onDuty.length} shown={getVisible('onduty', fd.onDuty).length} />
              </>)}

            {tab === 'compoff' && (fd.compOffs?.length === 0
              ? <EmptyState icon={Gift} message="No comp-off requests waiting" />
              : <>
                {getVisible('compoff', fd.compOffs).map(c => row({
                  pick: (c.status === 'pending' && c.canAct && c.employee?._id !== user?._id) ? { endpoint: 'comp-off', id: c._id, name: `${c.employee?.firstName || ''}` } : null,
                  key: c._id, emp: c.employee, look: LOOK.comp_off, title: 'Comp-off',
                  when: `Worked ${fmtDay(c.workedDate, { weekday: 'short', day: 'numeric', month: 'short' })}`,
                  sub: `${c.daysEarned} day${Number(c.daysEarned) !== 1 ? 's' : ''}${c.expiresAt ? ` · valid till ${fmtDay(c.expiresAt, { day: 'numeric', month: 'short' })}` : ''}`,
                  reason: c.reason, levels: c.approvalLevels, status: c.status,
                  onView: () => setDetailCompOff(c),
                  actions: <ActionBtns endpoint="comp-off" id={c._id} canActLeave={c.canAct && c.employee?._id !== user?._id} status={c.status} />,
                }))}
                <ShowMoreFooter tabId="compoff" total={fd.compOffs.length} shown={getVisible('compoff', fd.compOffs).length} />
              </>)}

            {tab === 'timesheets' && (data.timesheets?.length === 0
              ? <EmptyState icon={Clock3} message="No timesheets waiting" />
              : <>
                {getVisible('timesheets', data.timesheets).map(t => row({
                  pick: (t.status === 'submitted' && t.canAct && t.employee?._id !== user?._id) ? { endpoint: 'timesheets', id: t._id, name: `${t.employee?.firstName || ''}` } : null,
                  key: t._id, emp: t.employee, look: LOOK.timesheet, title: 'Weekly timesheet',
                  when: range(t.weekStartDate, t.weekEndDate),
                  sub: `${Number(t.totalHours || 0).toFixed(1)} hours · ${(t.entries || []).length} entr${(t.entries || []).length === 1 ? 'y' : 'ies'}`,
                  reason: t.notes, status: t.status,
                  onView: () => setDetailTimesheet(t), clickable: true,
                  actions: <ActionBtns endpoint="timesheets" id={t._id} canActLeave={t.canAct && t.employee?._id !== user?._id} status={t.status} />,
                }))}
                <ShowMoreFooter tabId="timesheets" total={data.timesheets.length} shown={getVisible('timesheets', data.timesheets).length} />
              </>)}

            {tab === 'expenses' && (data.expenses?.length === 0
              ? <EmptyState icon={Wallet} message="No expense claims waiting" />
              : <>
                {getVisible('expenses', data.expenses).map(e => row({
                  pick: (e.status === 'pending' && e.canAct && e.employee?._id !== user?._id) ? { endpoint: 'compensation', id: e._id, name: `${e.employee?.firstName || ''}` } : null,
                  key: e._id, emp: e.employee, look: LOOK.expense,
                  title: `${String(e.claimType || 'expense').replace(/_/g, ' ')} claim`,
                  when: fmtDay(e.claimDate, { weekday: 'short', day: 'numeric', month: 'short' }),
                  sub: `₹${Number(e.amount || 0).toLocaleString('en-IN')}`,
                  reason: e.description, status: e.status,
                  onView: () => setDetailExpense(e), clickable: true,
                  actions: <ActionBtns endpoint="compensation" id={e._id} canActLeave={e.canAct && e.employee?._id !== user?._id} status={e.status} />,
                }))}
                <ShowMoreFooter tabId="expenses" total={data.expenses.length} shown={getVisible('expenses', data.expenses).length} />
              </>)}

            {tab === 'profileChanges' && (data.profileChanges?.filter(x => x.canAct).length === 0
              ? <EmptyState icon={UserRound} message="No profile changes waiting" />
              : <>
                {getVisible('profileChanges', data.profileChanges.filter(x => x.canAct)).map(p => row({
                  pick: (p.status === 'pending' && p.canAct) ? { endpoint: 'record-approvals/queue', id: p._id, name: `${p.employee?.firstName || ''}` } : null,
                  key: p._id, emp: p.employee, look: LOOK.profile_change,
                  title: 'Sensitive profile change',
                  when: fmtDay(p.createdAt, { weekday: 'short', day: 'numeric', month: 'short' }),
                  sub: `${(p.changes || []).length} field${(p.changes || []).length === 1 ? '' : 's'} changed`,
                  reason: (p.changes || []).map(c => c.field).join(', '), status: p.status,
                  onView: () => setDetailProfileChange(p), clickable: true,
                  actions: <ActionBtns endpoint="record-approvals/queue" id={p._id} canActLeave={p.canAct} status={p.status} />,
                }))}
                <ShowMoreFooter tabId="profileChanges" total={data.profileChanges.filter(x => x.canAct).length} shown={getVisible('profileChanges', data.profileChanges.filter(x => x.canAct)).length} />
              </>)}
          </div>
        )}
      </section>

      {pickedList.length > 0 && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-12 z-[900] nx-qa">
          <div className="flex items-center gap-3 pl-5 pr-2 h-14 rounded-2xl bg-[#17113d] text-white shadow-[0_24px_48px_-16px_rgba(14,10,38,.7)]">
            <span className="w-7 h-7 rounded-full bg-white/15 flex items-center justify-center text-[12.5px] font-semibold tabular-nums">{pickedList.length}</span>
            <span className="text-[13px] text-white/80 mr-2">selected · {[...new Set(pickedList.map(x => x.name).filter(Boolean))].slice(0, 3).join(', ')}{pickedList.length > 3 ? '…' : ''}</span>
            <button disabled={bulkBusy} onClick={() => bulk('approved')} className="h-10 px-4 rounded-xl bg-[#2f8f4e] hover:bg-[#2a8146] text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-60">
              {bulkBusy ? <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" /> : <Check size={15} strokeWidth={2.5} />} Approve {pickedList.length}
            </button>
            <button disabled={bulkBusy} onClick={() => bulk('rejected')} className="h-10 px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-60"><X size={14} strokeWidth={2.5} /> Reject</button>
            <button onClick={() => setPicked({})} title="Clear" className="w-10 h-10 rounded-xl hover:bg-white/10 flex items-center justify-center text-white/60"><X size={16} /></button>
          </div>
        </div>
      )}

      {/* WFH detail + approval timeline modal */}
      {detailWfh && (
        <LeaveDetailModal
          leave={detailWfh}
          kind="wfh"
          onClose={() => setDetailWfh(null)}
          canAct={detailWfh.status === 'pending' && !!detailWfh.canAct && detailWfh.employee?._id !== user?._id}
          onApprove={(x, comment) => { setDetailWfh(null); action('wfh', x._id, 'approved', comment); }}
          onApproveAll={canApproveAll && detailWfh.status === 'pending' && !!detailWfh.canAct
            ? async (x, comment) => { if (await askConfirm('Approve all remaining levels for this request? This skips any other pending approvers.')) { setDetailWfh(null); action('wfh', x._id, 'approved', comment, true); } }
            : undefined}
          onReject={(x, comment) => { setDetailWfh(null); action('wfh', x._id, 'rejected', comment); }}
        />
      )}

      {/* Comp-Off and On-Duty only ever appear here already settled (their own
          Pending tabs have no View popup yet), so these two are read-only —
          there is nothing left to approve or reject. */}
      {detailCompOff && (
        <LeaveDetailModal
          leave={detailCompOff}
          kind="comp_off"
          onClose={() => setDetailCompOff(null)}
          canAct={false}
        />
      )}

      {detailOnDuty && (
        <LeaveDetailModal
          leave={detailOnDuty}
          kind="on_duty"
          onClose={() => setDetailOnDuty(null)}
          canAct={false}
        />
      )}

      {detailTimesheet && (
        <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4" onMouseDown={e => { if (e.target === e.currentTarget) setDetailTimesheet(null); }}>
          <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-hidden shadow-2xl flex flex-col">
            <div className="px-6 py-5 border-b border-[#ececf2] flex items-start gap-4">
              <span className="w-11 h-11 rounded-xl bg-[#e6f6fc] text-[#117c99] flex items-center justify-center"><Clock3 size={21} /></span>
              <div className="min-w-0 flex-1">
                <h3 className="text-[18px] font-semibold text-[#17113d]">{detailTimesheet.employee?.firstName} {detailTimesheet.employee?.lastName}</h3>
                <p className="text-[12.5px] text-[#8a8a98] mt-0.5">{range(detailTimesheet.weekStartDate, detailTimesheet.weekEndDate)} · {Number(detailTimesheet.totalHours || 0).toFixed(1)} hours</p>
              </div>
              <button onClick={() => setDetailTimesheet(null)} className="att-icon-btn" aria-label="Close"><X size={17} /></button>
            </div>
            <div className="overflow-y-auto px-6 py-5">
              {detailTimesheet.notes && <div className="mb-4 rounded-xl bg-[#f7f7fa] px-4 py-3 text-[13px] text-[#5f5f70]"><span className="font-semibold text-[#2a2260]">Note: </span>{detailTimesheet.notes}</div>}
              <div className="overflow-x-auto rounded-xl border border-[#ececf2]">
                <table className="w-full min-w-[620px] text-left">
                  <thead className="bg-[#f8f8fb] text-[11px] uppercase tracking-[.08em] text-[#8a8a98]"><tr><th className="px-4 py-3">Date</th><th className="px-4 py-3">Project</th><th className="px-4 py-3">Task / work</th><th className="px-4 py-3 text-right">Hours</th></tr></thead>
                  <tbody className="divide-y divide-[#f0f0f4] text-[13px]">
                    {(detailTimesheet.entries || []).map((entry, i) => <tr key={entry._id || i}><td className="px-4 py-3 whitespace-nowrap">{fmtDay(entry.date, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td className="px-4 py-3 font-semibold text-[#2a2260]">{entry.project || 'General'}</td><td className="px-4 py-3 text-[#6e6d80]">{entry.task || entry.description || '—'}{entry.task && entry.description ? <span className="block text-[11.5px] text-[#9a9aa8] mt-0.5">{entry.description}</span> : null}</td><td className="px-4 py-3 text-right font-semibold tabular-nums">{Number(entry.hours || 0).toFixed(1)}</td></tr>)}
                  </tbody>
                </table>
              </div>
            </div>
            {detailTimesheet.status === 'submitted' && detailTimesheet.canAct && detailTimesheet.employee?._id !== user?._id && (
              <div className="px-6 py-4 border-t border-[#ececf2] flex justify-end gap-2">
                <button onClick={() => { const t = detailTimesheet; setDetailTimesheet(null); setRejectModal({ endpoint: 'timesheets', id: t._id, reasonRequired: true }); setRejectReason(''); }} className="h-10 px-4 rounded-xl border border-[#f0caca] text-[#c43b3b] text-[13px] font-semibold hover:bg-[#fff6f6]">Reject</button>
                <button onClick={() => { const t = detailTimesheet; setDetailTimesheet(null); action('timesheets', t._id, 'approved'); }} className="h-10 px-4 rounded-xl bg-[#2f8f4e] text-white text-[13px] font-semibold hover:bg-[#297e45]">Approve timesheet</button>
              </div>
            )}
          </div>
        </div>
      )}

      {detailExpense && (
        <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4" onMouseDown={e => { if (e.target === e.currentTarget) setDetailExpense(null); }}>
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="px-6 py-5 border-b border-[#ececf2] flex items-start gap-4">
              <span className="w-11 h-11 rounded-xl bg-[#fff3d9] text-[#9a6500] flex items-center justify-center"><Wallet size={21} /></span>
              <div className="min-w-0 flex-1"><h3 className="text-[18px] font-semibold text-[#17113d]">{detailExpense.employee?.firstName} {detailExpense.employee?.lastName}</h3><p className="text-[12.5px] text-[#8a8a98] mt-0.5 capitalize">{String(detailExpense.claimType || 'expense').replace(/_/g, ' ')} claim</p></div>
              <button onClick={() => setDetailExpense(null)} className="att-icon-btn" aria-label="Close"><X size={17} /></button>
            </div>
            <div className="px-6 py-5 space-y-4">
              <div className="grid grid-cols-2 gap-3"><div className="rounded-xl bg-[#f8f8fb] p-4"><p className="text-[11px] uppercase tracking-[.1em] text-[#9a9aa8]">Amount</p><p className="text-[20px] font-semibold text-[#17113d] mt-1">₹{Number(detailExpense.amount || 0).toLocaleString('en-IN')}</p></div><div className="rounded-xl bg-[#f8f8fb] p-4"><p className="text-[11px] uppercase tracking-[.1em] text-[#9a9aa8]">Claim date</p><p className="text-[14px] font-semibold text-[#17113d] mt-2">{fmtDay(detailExpense.claimDate, { day: 'numeric', month: 'short', year: 'numeric' })}</p></div></div>
              {detailExpense.description && <div><p className="text-[11px] uppercase tracking-[.1em] text-[#9a9aa8] mb-1.5">Description</p><p className="text-[13px] text-[#4a4a5a]">{detailExpense.description}</p></div>}
              {detailExpense.receiptUrl && <button onClick={() => openExpenseReceipt(detailExpense)} className="inline-flex h-9 items-center px-3 rounded-xl border border-[#e2e2ea] text-[12.5px] font-semibold text-[#2a2260] hover:bg-[#f7f7fa]">View receipt</button>}
              {detailExpense.rejectionReason && <p className="rounded-xl bg-[#fff3f3] px-4 py-3 text-[12.5px] text-[#b84a4a]">Reason: {detailExpense.rejectionReason}</p>}
            </div>
            {detailExpense.status === 'pending' && detailExpense.canAct && detailExpense.employee?._id !== user?._id && <div className="px-6 py-4 border-t border-[#ececf2] flex justify-end gap-2"><button onClick={() => { const e = detailExpense; setDetailExpense(null); setRejectModal({ endpoint: 'compensation', id: e._id, reasonRequired: true }); setRejectReason(''); }} className="h-10 px-4 rounded-xl border border-[#f0caca] text-[#c43b3b] text-[13px] font-semibold hover:bg-[#fff6f6]">Reject</button><button onClick={() => { const e = detailExpense; setDetailExpense(null); action('compensation', e._id, 'approved'); }} className="h-10 px-4 rounded-xl bg-[#2f8f4e] text-white text-[13px] font-semibold hover:bg-[#297e45]">Approve claim</button></div>}
          </div>
        </div>
      )}

      {detailProfileChange && (
        <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4" onMouseDown={e => { if (e.target === e.currentTarget) setDetailProfileChange(null); }}>
          <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden">
            <div className="px-6 py-5 border-b border-[#ececf2] flex items-start gap-4"><span className="w-11 h-11 rounded-xl bg-[#f4eefb] text-[#6b4ba8] flex items-center justify-center"><UserRound size={21} /></span><div className="min-w-0 flex-1"><h3 className="text-[18px] font-semibold text-[#17113d]">{detailProfileChange.employee?.firstName} {detailProfileChange.employee?.lastName}</h3><p className="text-[12.5px] text-[#8a8a98] mt-0.5">Sensitive profile change · submitted {fmtDay(detailProfileChange.createdAt, { day: 'numeric', month: 'short', year: 'numeric' })}</p></div><button onClick={() => setDetailProfileChange(null)} className="att-icon-btn"><X size={17} /></button></div>
            <div className="px-6 py-5"><div className="overflow-hidden rounded-xl border border-[#ececf2]"><div className="grid grid-cols-[1fr_1fr_1fr] bg-[#f8f8fb] px-4 py-2.5 text-[10.5px] uppercase tracking-[.08em] text-[#8a8a98]"><span>Field</span><span>Current</span><span>Requested</span></div>{(detailProfileChange.changes || []).map((change, i) => <div key={`${change.field}-${i}`} className="grid grid-cols-[1fr_1fr_1fr] gap-3 px-4 py-3 border-t border-[#f0f0f4] text-[12.5px]"><span className="font-semibold text-[#2a2260]">{change.field}</span><span className="text-[#8a8a98] break-all">{change.from || 'Not set'}</span><span className="font-medium text-[#17113d] break-all">{change.to || 'Cleared'}</span></div>)}</div>{detailProfileChange.decisionNote && <p className="mt-4 rounded-xl bg-[#f8f8fb] px-4 py-3 text-[12.5px] text-[#5f5f70]">Decision note: {detailProfileChange.decisionNote}</p>}</div>
            {detailProfileChange.status === 'pending' && detailProfileChange.canAct && <div className="px-6 py-4 border-t border-[#ececf2] flex justify-end gap-2"><button onClick={() => { const p = detailProfileChange; setDetailProfileChange(null); setRejectModal({ endpoint: 'record-approvals/queue', id: p._id, reasonRequired: true }); setRejectReason(''); }} className="h-10 px-4 rounded-xl border border-[#f0caca] text-[#c43b3b] text-[13px] font-semibold hover:bg-[#fff6f6]">Reject</button><button onClick={() => { const p = detailProfileChange; setDetailProfileChange(null); action('record-approvals/queue', p._id, 'approved'); }} className="h-10 px-4 rounded-xl bg-[#2f8f4e] text-white text-[13px] font-semibold hover:bg-[#297e45]">Approve and apply</button></div>}
          </div>
        </div>
      )}

      {rejectModal && (
        <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl p-6">
            <h3 className="font-display font-semibold text-slate-800 mb-4">Reject Request</h3>
            <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)} rows={3} placeholder={rejectModal.reasonRequired ? 'Reason (required)...' : 'Reason (optional)...'}
              className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-base focus:outline-none focus:border-brand-400 resize-none mb-4" />
            <div className="flex gap-3">
              <button onClick={() => setRejectModal(null)} className="flex-1 border border-slate-200 text-slate-600 py-2.5 rounded-xl text-base font-medium hover:bg-slate-50">Cancel</button>
              <button onClick={() => { if (rejectModal.reasonRequired && !rejectReason.trim()) { toast.error('Add a reason before rejecting this request.'); return; } action(rejectModal.endpoint, rejectModal.id, 'rejected', rejectReason); setRejectModal(null); }} disabled={!!actionLoading}
                className="flex-1 bg-red-500 hover:bg-red-400 text-white py-2.5 rounded-xl text-base font-medium transition-colors disabled:opacity-60">
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leave details + approval timeline modal */}
      {detailLeave && (() => {
        // One modal for both request kinds — leaves vs regularizations are
        // distinguished by the presence of a leaveType, routing actions to the
        // correct endpoint (no workflow change). The optional comment typed in
        // the modal footer is forwarded as rejectionReason on approve OR reject.
        const isReg = !detailLeave.leaveType;
        const endpoint = isReg ? 'regularizations' : 'leaves';
        return (
          <LeaveDetailModal
            leave={detailLeave}
            kind={isReg ? 'regularization' : 'leave'}
            balance={!isReg && detailLeave.status === 'pending' ? detailBalance : undefined}
            onClose={() => { setDetailLeave(null); setDetailBalance(null); }}
            canAct={detailLeave.status === 'pending' && !!detailLeave.canAct && detailLeave.employee?._id !== user?._id}
            onApprove={(x, comment) => { setDetailLeave(null); action(endpoint, x._id, 'approved', comment); }}
            onApproveAll={!isReg && canApproveAll && detailLeave.status === 'pending' && !!detailLeave.canAct
              ? async (x, comment) => { if (await askConfirm('Approve all remaining levels for this request? This skips any other pending approvers.')) { setDetailLeave(null); action(endpoint, x._id, 'approved', comment, true); } }
              : undefined}
            onReject={(x, comment) => { setDetailLeave(null); action(endpoint, x._id, 'rejected', comment); }}
            /* Regularizations have their own shape and are not edited here;
               the modal already withholds the button for them. */
            onEdit={isReg ? undefined : (x) => { setDetailLeave(null); setEditing(x); }}
          />
        );
      })()}

      {/* The same dialog the Leave Tracker uses, so a request looks the same
          wherever it is opened from. In edit mode the employee and the type are
          read-only, so it needs neither list. */}
      {editing && (
        <LeaveRequestDialog
          mode="edit"
          leave={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}

      {/* Export — Leave Requests, Permissions, Approved Requests and Rejected
          Requests for the selected month, combined and deduplicated by
          request id (see buildExportRows above), independent of whichever
          tab or in-page filter happens to be active. Built entirely from
          `data`, already loaded for the tabs below — no separate fetch, so
          nothing here can drift from what's on screen. */}
      <LeaveExportModal
        open={exportOpen} onClose={() => setExportOpen(false)}
        rows={buildExportRows(data, sumMonth, sumYear, fmt.timeFormat)}
        columns={EXPORT_COLUMNS}
        sheetName="Team Approvals"
        meta={[['Month', `${MONTHS[sumMonth - 1]} ${sumYear}`]]}
        formats={['XLS', 'XLSX', 'CSV']}
        fileStub={`Team_Approvals_${MONTHS[sumMonth - 1]}_${sumYear}`}
      />

      {/* Exit Interview task modal (Phase 3B.1) — the same component Employees.jsx
          and Dashboard.jsx already open; initialStage lands the approver on the
          exact stage their task was about, not whichever stage the report's
          own currentStage happens to point at. */}
      {exitModalTarget && (
        <ExitInterviewModal
          employeeId={exitModalTarget.employeeId}
          employeeName={exitModalTarget.employeeName}
          initialStage={exitModalTarget.stageKey}
          onClose={() => { setExitModalTarget(null); loadExitTasks(); }}
          onCompleted={() => { setExitModalTarget(null); loadExitTasks(); }}
        />
      )}
    </div>
  );
}
