import React, { useState, useEffect, useRef, useMemo } from 'react';
import { CheckCircle, CheckCheck, XCircle, Clock, Home, RefreshCw, Gift, Search, Eye, Briefcase, ChevronLeft, ChevronRight, X, Download, LogOut } from 'lucide-react';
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
  const [data, setData] = useState({ leaves: [], permissions: [], regularizations: [], wfhRequests: [], compOffs: [], onDuty: [], total: 0 });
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
    api.get(`/approvals/pending?month=${sumMonth}&year=${sumYear}`)
      .then(res => {
        const d = res.data.data || {};
        const allLeaves = d.leaves || [];
        const permissions = allLeaves.filter(l => l.leaveType === 'permission');
        const leaves = allLeaves.filter(l => l.leaveType !== 'permission');
        const regularizations = d.regularizations || [];
        const wfhRequests = d.wfhRequests || [];
        const compOffs = d.compOffs || [];
        const onDuty = d.onDuty || [];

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
          approvedLeaves: approved,
          rejectedLeaves: rejected,
          total: d.total || 0,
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
    ];
    const found = allItems.find(item => item._id === openId);
    if (!found) return;
    const typeToTab = { permission: 'permissions' };
    const keep = { keepParams: true };
    if (data.onDuty?.find(o => o._id === openId)) setTab('onduty', keep);
    else if (data.regularizations?.find(r => r._id === openId)) setTab('regularizations', keep);
    else if (data.permissions?.find(p => p._id === openId)) setTab('permissions', keep);
    else if (data.approvedLeaves?.find(l => l._id === openId)) setTab('approvedLeaves', keep);
    else if (data.rejectedLeaves?.find(l => l._id === openId)) setTab('rejectedLeaves', keep);
    else setTab(typeToTab[found.leaveType] || 'leaves', keep);
    setDetailLeave(found);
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
      const res = await api.put(`/${endpoint}/${id}/action`, { action: act, rejectionReason: reason, approveAll });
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
    else setDetailLeave(item);
  };

  const ActionBtns = ({ endpoint, id, type, canActLeave, status }) => {
    let canAct = false;
    if (endpoint === 'leaves' || endpoint === 'regularizations' || endpoint === 'comp-off' || endpoint === 'wfh' || endpoint === 'on-duty') {
      canAct = status === 'pending' && !!canActLeave;
    } else {
      canAct = (status === 'pending' || status === 'submitted');
    }

    if (!canAct) {
      const displayStatus = status || 'Pending';
      const statusColor = displayStatus === 'approved' ? 'text-emerald-600 bg-emerald-50 border-emerald-200' : 
                          displayStatus === 'rejected' ? 'text-red-600 bg-red-50 border-red-200' :
                          'text-slate-500 bg-slate-50 border-slate-200';
      return (
        <div className="flex-shrink-0">
          <span className={`text-[13px] font-medium px-3 py-1.5 rounded-lg border capitalize ${statusColor}`}>
            {displayStatus}
          </span>
        </div>
      );
    }

    // Show Approve/Reject buttons
    return (
      <div className="flex items-center gap-2 flex-shrink-0">
        <button onClick={() => action(endpoint, id, 'approved')} disabled={!!actionLoading}
          className="flex items-center gap-1.5 bg-emerald-50 text-emerald-600 hover:bg-emerald-100 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50">
          <CheckCircle size={13} /> Approve
        </button>
        {/* Approve every remaining level at once (leaves + comp-offs + wfh) — HR/SA + Team Leads. */}
        {(endpoint === 'leaves' || endpoint === 'comp-off' || endpoint === 'wfh') && canApproveAll && (
          <button onClick={() => { if (confirm('Approve all remaining levels for this request? This skips any other pending approvers.')) action(endpoint, id, 'approved', undefined, true); }} disabled={!!actionLoading}
            className="flex items-center gap-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50">
            <CheckCheck size={13} /> Approve All
          </button>
        )}
        <button onClick={() => { setRejectModal({ endpoint, id }); setRejectReason(''); }} disabled={!!actionLoading}
          className="flex items-center gap-1.5 bg-red-50 text-red-500 hover:bg-red-100 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50">
          <XCircle size={13} /> Reject
        </button>
      </div>
    );
  };

  const EmptyState = ({ icon: Icon, message }) => (
    <div className="text-center py-16">
      <Icon size={40} className="text-slate-200 mx-auto mb-3" />
      <p className="text-slate-600">{message}</p>
    </div>
  );

  const ShowMoreFooter = ({ tabId, total, shown }) => shown >= total ? null : (
    <div className="p-4 text-center">
      <button onClick={() => showMore(tabId)} className="text-brand-600 hover:text-brand-700 text-sm font-semibold">
        Show more ({total - shown} remaining)
      </button>
    </div>
  );

  return (
    <div className="p-5 space-y-5">
      {/* Month switcher — governs the approved/rejected counts only; Total
          Pending is the live queue and has no month. Export sits beside it:
          it covers all four request-bearing tabs for the selected month —
          Leave Requests, Permissions, Approved Requests, Rejected Requests —
          not just whichever tab happens to be open. */}
      <div className="flex items-center justify-end gap-2">
        <button onClick={() => setExportOpen(true)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 text-sm font-medium transition-colors">
          <Download size={14} /> Export
        </button>
        <button onClick={() => shiftMonth(-1)} className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"><ChevronLeft size={15} /></button>
        <span className="text-[15px] font-semibold text-slate-700 w-36 text-center">{MONTHS[sumMonth - 1]} {sumYear}</span>
        <button onClick={() => shiftMonth(1)} className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"><ChevronRight size={15} /></button>
      </div>

      {/* Summary cards. Total Pending opens no tab — it is the live queue
          (see the comment on `load`), not a slice of the Approved Requests
          history below, so there is nothing for it to filter into. The seven
          Approved counts now mean exactly the same thing Approved Requests
          does below them (same approved_at + month scoping, same visibility
          rules), so clicking one jumps there pre-filtered to just that type. */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
        {[
          ['Total Pending',           loading ? null : data.total,  'bg-amber-50 text-amber-700',  null],
          ['Casual Leave Approved',   summary?.casual,              'bg-blue-50 text-blue-700',    { kind: 'leave', leaveType: 'casual' }],
          ['Permissions Approved',    summary?.permissions,         'bg-purple-50 text-purple-700',{ kind: 'leave', leaveType: 'permission' }],
          ['Regularization Approved', summary?.regularizations,     'bg-slate-50 text-slate-600',  { kind: 'regularization' }],
          ['LOP Approved',            summary?.lop,                 'bg-brand-50 text-brand-700',  { kind: 'leave', leaveType: 'unpaid' }],
          ['WFH Approved',            summary?.wfh,                 'bg-green-50 text-green-700',  { kind: 'wfh' }],
          ['Comp-Off Approved',       summary?.compOff,             'bg-orange-50 text-orange-700',{ kind: 'comp_off' }],
          ['On Duty Approved',        summary?.onDuty,              'bg-violet-50 text-violet-700',{ kind: 'on_duty' }],
        ].map(([l, v, c, f]) => (
          <div key={l}
            onClick={f ? () => {
              setApprovedFilter({ ...f, label: l });
              setTab('approvedLeaves'); markTabSeen('approvedLeaves', tabCounts.approvedLeaves || 0);
            } : undefined}
            className={`bg-white rounded-2xl p-4 border border-slate-100 shadow-sm transition-colors ${f ? 'cursor-pointer hover:border-slate-300 hover:shadow-md' : ''}`}>
            <p className="text-sm text-slate-500 mb-2">{l}</p>
            <p className={`text-4xl font-display font-bold px-3 py-1 rounded-lg w-fit ${c}`}>{v ?? '—'}</p>
          </div>
        ))}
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

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        {/* Tabs — drawn by the navy bar instead when under Operations. */}
        {!inWorkspace && (
        <div className="flex border-b border-slate-100 overflow-x-auto items-center">
          {TABS.map(([id, label, count]) => {
            const currentCount = count || 0;
            const showBadge   = unseenCount(id) > 0;
            return (
              <button key={id} onClick={() => { setTab(id); markTabSeen(id, currentCount); }}
                className={`flex items-center gap-2 px-5 py-4 text-base font-medium border-b-2 transition-colors whitespace-nowrap flex-shrink-0 ${tab === id ? 'border-brand-600 text-brand-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
                {label}
                {showBadge && (
                  <span className={`w-5 h-5 rounded-full text-sm flex items-center justify-center font-bold ${tab === id ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                    {currentCount}
                  </span>
                )}
              </button>
            );
          })}
          <div className="ml-auto flex items-center gap-2 pr-4 flex-shrink-0">
            <button onClick={load} className="p-2 text-slate-400 hover:text-brand-600 transition-colors">
              <RefreshCw size={14} />
            </button>
          </div>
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
              <input
                type="text"
                placeholder="Filter by name..."
                value={searchFilter}
                onChange={e => setSearchFilter(e.target.value)}
                className="pl-8 pr-3 py-1.5 w-full border border-slate-200 rounded-lg text-[15px] outline-none focus:border-brand-400"
              />
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-600" />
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
              <span className="flex items-center gap-1.5 bg-brand-50 text-brand-700 text-[13.5px] font-medium px-3 py-1.5 rounded-full">
                {approvedFilter.label}
                <button onClick={() => setApprovedFilter(null)} className="hover:text-brand-900" aria-label="Clear filter">
                  <X size={13} />
                </button>
              </span>
            )}
          </div>
          );
        })()}

        {loading ? (
          <div className="flex justify-center py-12"><div className="w-6 h-6 border-4 border-brand-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : (
          <div className="divide-y divide-slate-50">

            {/* Leave Requests */}
            {tab === 'leaves' && (() => {
              const list = (data.leaves || []).filter(l => {
                if (deptFilter && l.employee?.department !== deptFilter) return false;
                if (!matchesDateRange(l.startDate, l.endDate, dateFilter)) return false;
                return !searchFilter || `${l.employee?.firstName} ${l.employee?.lastName}`.toLowerCase().includes(searchFilter.toLowerCase());
              });
              return list.length === 0
                ? <EmptyState icon={CheckCircle} message="No pending leave requests" />
                : <>
                {getVisible('leaves', list).map(l => (
                  <div key={l._id} className="p-5 flex items-start justify-between gap-4">
                    <div className="flex items-start gap-4">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 text-base font-bold ${leaveTypeColors[l.leaveType] || 'bg-slate-50 text-slate-600'}`}>
                        {l.leaveType?.[0]?.toUpperCase()}
                      </div>
                       <div>
                         <div className="flex items-center gap-2 flex-wrap">
                           <p className="font-semibold text-slate-700">{l.employee?.firstName} {l.employee?.lastName}</p>
                           <span className="text-sm text-slate-600">{l.employee?.employeeId}</span>
                           <span className="text-sm bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">{l.employee?.department}</span>
                           {l.status === 'pending' && l.approvalLevels?.length > 0 && (
                              <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-600 border border-blue-200">
                                {l.approvalLevels.filter(a => a.status === 'approved').length} of {l.approvalLevels.length} level{l.approvalLevels.length !== 1 ? 's' : ''} approved
                              </span>
                            )}
                         </div>
                         {pendingBehalfNote(l.approvalLevels) && (
                           <p className="text-[12.5px] text-amber-700 mt-0.5">{pendingBehalfNote(l.approvalLevels)}</p>
                         )}
                         <p className="text-base text-slate-700 mt-1 capitalize">
                           {l.leaveType} Leave · {l.totalDays} day{l.totalDays !== 1 ? 's' : ''}
                           {l.isHalfDay && <span className="ml-1 text-sm bg-amber-50 text-amber-700 px-1.5 rounded-full">{halfDayLabel(l.halfDayType)}</span>}
                         </p>
                        <p className="text-base text-slate-600 mt-0.5">
                          {fmtDay(l.startDate, { month: 'short', day: 'numeric' })} – {fmtDay(l.endDate, { month: 'short', day: 'numeric', year: 'numeric' })}
                        </p>
                        <p className="text-sm text-slate-600 mt-1">{l.reason}</p>
                      </div>
                     </div>
                     <div className="flex items-center gap-2 flex-shrink-0">
                       <button onClick={() => {
                         setDetailLeave(l); setDetailBalance(null);
                         if (l.status === 'pending' && l.employee?._id) {
                           api.get(`/leaves/balance?employeeId=${l.employee._id}&year=${new Date(l.startDate || Date.now()).getFullYear()}`)
                             .then(r => setDetailBalance(r.data.data || [])).catch(() => setDetailBalance(null));
                         }
                       }} className="flex items-center gap-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-colors">
                         <Eye size={13} /> View
                       </button>
                       <ActionBtns endpoint="leaves" id={l._id} type="Leave" canActLeave={l.canAct && l.employee?._id !== user?._id} status={l.status} />
                     </div>
                   </div>
                ))}
                <ShowMoreFooter tabId="leaves" total={list.length} shown={getVisible('leaves', list).length} />
                </>;
            })()}

            {/* Permissions */}
            {tab === 'permissions' && (() => {
              const list = (data.permissions || []).filter(p => {
                if (deptFilter && p.employee?.department !== deptFilter) return false;
                if (!matchesDateRange(p.startDate, p.endDate, dateFilter)) return false;
                return !searchFilter || `${p.employee?.firstName} ${p.employee?.lastName}`.toLowerCase().includes(searchFilter.toLowerCase());
              });
              return list.length === 0
                ? <EmptyState icon={CheckCircle} message="No pending permission requests" />
                : <>
                {getVisible('permissions', list).map(p => (
                  <div key={p._id} className="p-5 flex items-start justify-between gap-4">
                    <div className="flex items-start gap-4">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 text-base font-bold ${leaveTypeColors[p.leaveType] || 'bg-slate-50 text-slate-600'}`}>
                        {p.leaveType?.[0]?.toUpperCase()}
                      </div>
                       <div>
                         <div className="flex items-center gap-2 flex-wrap">
                           <p className="font-semibold text-slate-700">{p.employee?.firstName} {p.employee?.lastName}</p>
                           <span className="text-sm text-slate-600">{p.employee?.employeeId}</span>
                           <span className="text-sm bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full">{p.employee?.department}</span>
                           {p.status === 'pending' && p.approvalLevels?.length > 0 && (
                              <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-purple-50 text-purple-600 border border-purple-200">
                                {p.approvalLevels.filter(a => a.status === 'approved').length} of {p.approvalLevels.length} level{p.approvalLevels.length !== 1 ? 's' : ''} approved
                              </span>
                            )}
                         </div>
                         {pendingBehalfNote(p.approvalLevels) && (
                           <p className="text-[12.5px] text-amber-700 mt-0.5">{pendingBehalfNote(p.approvalLevels)}</p>
                         )}
                         <p className="text-base text-slate-500 mt-1 capitalize">
                           Permission · {formatHoursDuration(p.hours)} {p.startTime && p.endTime && `(${fmt.time(p.startTime)}–${fmt.time(p.endTime)})`}
                         </p>
                        <p className="text-base text-slate-600 mt-0.5">
                          {fmtDay(p.startDate, { month: 'short', day: 'numeric', year: 'numeric' })}
                        </p>
                        <p className="text-sm text-slate-400 mt-1">{p.reason}</p>
                      </div>
                     </div>
                     <div className="flex items-center gap-2 flex-shrink-0">
                       <button onClick={() => {
                         setDetailLeave(p); setDetailBalance(null);
                         if (p.status === 'pending' && p.employee?._id) {
                           api.get(`/leaves/balance?employeeId=${p.employee._id}&year=${new Date(p.startDate || Date.now()).getFullYear()}`)
                             .then(r => setDetailBalance(r.data.data || [])).catch(() => setDetailBalance(null));
                         }
                       }} className="flex items-center gap-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-colors">
                         <Eye size={13} /> View
                       </button>
                       <ActionBtns endpoint="leaves" id={p._id} type="Permission" canActLeave={p.canAct && p.employee?._id !== user?._id} status={p.status} />
                     </div>
                   </div>
                ))}
                <ShowMoreFooter tabId="permissions" total={list.length} shown={getVisible('permissions', list).length} />
                </>;
            })()}

            {/* Approved Requests — every type whose approval chain can settle:
                Leave/Permission, Regularization, WFH, On-Duty, Comp-Off. */}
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
                : <>
                {getVisible('approvedLeaves', list).map(l => {
                  const meta = KIND_META[l.kind];
                  return (
                  <div key={l._id} onClick={() => openSettledDetail(l)}
                    className="p-5 flex items-start justify-between gap-4 overflow-hidden cursor-pointer hover:bg-slate-50 transition-colors">
                    <div className="flex items-start gap-4 min-w-0">
                      {meta ? (
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${meta.bg} ${meta.text}`}>
                          <meta.icon size={18} />
                        </div>
                      ) : (
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 text-base font-bold ${leaveTypeColors[l.leaveType] || 'bg-slate-50 text-slate-600'}`}>
                          {l.leaveType?.[0]?.toUpperCase()}
                        </div>
                      )}
                       <div>
                         <div className="flex items-center gap-2 flex-wrap">
                           <p className="font-semibold text-slate-700">{l.employee?.firstName} {l.employee?.lastName}</p>
                           <span className="text-sm text-slate-600">{l.employee?.employeeId}</span>
                           <span className="text-sm bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">{l.employee?.department}</span>
                         </div>
                         <p className="text-base text-slate-700 mt-1">
                           {meta ? meta.label : (<>{LEAVE_TYPE_LABELS[l.leaveType] || l.leaveType} · {amountLabel(l, fmt.timeFormat)}</>)}
                           {!meta && l.isHalfDay && <span className="ml-1 text-sm bg-amber-50 text-amber-700 px-1.5 rounded-full">{halfDayLabel(l.halfDayType)}</span>}
                         </p>
                        {l.kind === 'regularization' ? (
                          <>
                            <p className="text-base text-slate-600 mt-0.5">{fmtDay(l.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</p>
                            <p className="text-sm text-slate-600 mt-0.5">
                              {l.checkIn ? `In: ${fmt.time(l.checkIn)}` : ''}{l.checkIn && l.checkOut ? ' · ' : ''}{l.checkOut ? `Out: ${fmt.time(l.checkOut)}` : ''}{l.requestedHours != null ? ` · ${fmt.hours(l.requestedHours)}` : ''}
                            </p>
                          </>
                        ) : l.kind === 'wfh' ? (
                          <p className="text-base text-slate-600 mt-0.5">{fmtDay(l.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
                        ) : l.kind === 'on_duty' ? (
                          <p className="text-base text-slate-600 mt-0.5">
                            {l.startDate === l.endDate
                              ? fmtDay(l.startDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
                              : `${fmtDay(l.startDate)} – ${fmtDay(l.endDate)}`}
                            {l.unit === 'hours' && l.startTime && <span className="text-slate-400"> · {fmt.time(l.startTime)} – {fmt.time(l.endTime)}</span>}
                          </p>
                        ) : l.kind === 'comp_off' ? (
                          <>
                            <p className="text-base text-slate-600 mt-0.5">Worked on: {fmtDay(l.workedDate)}</p>
                            {l.compOffDate && <p className="text-base text-slate-600 mt-0.5">Comp-off requested for: <span className="font-medium text-slate-700">{fmtDay(l.compOffDate)}</span></p>}
                          </>
                        ) : (
                          <p className="text-base text-slate-600 mt-0.5">
                            {fmtDay(l.startDate, { month: 'short', day: 'numeric' })} – {fmtDay(l.endDate, { month: 'short', day: 'numeric', year: 'numeric' })}
                          </p>
                        )}
                        <p className="text-sm text-slate-600 mt-1">{l.reason}</p>
                      </div>
                     </div>
                     <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                       <div className="flex items-center gap-2">
                         <button onClick={e => { e.stopPropagation(); openSettledDetail(l); }} className="flex items-center gap-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-colors">
                           <Eye size={13} /> View
                         </button>
                         <ActionBtns endpoint={meta?.endpoint || 'leaves'} id={l._id} type={meta?.label || 'Leave'} canActLeave={false} status={l.status} />
                       </div>
                       {decisionLabel(l) && <p className="text-xs text-slate-500 text-right">{decisionLabel(l)}</p>}
                     </div>
                   </div>
                  );
                })}
                <ShowMoreFooter tabId="approvedLeaves" total={list.length} shown={getVisible('approvedLeaves', list).length} />
                </>;
            })()}

            {/* Rejected Requests — same merge as Approved, across all five types. */}
            {tab === 'rejectedLeaves' && (() => {
              const list = data.rejectedLeaves?.filter(l => {
                if (deptFilter && l.employee?.department !== deptFilter) return false;
                if (!matchesItemDate(l, dateFilter)) return false;
                return !searchFilter || `${l.employee?.firstName} ${l.employee?.lastName}`.toLowerCase().includes(searchFilter.toLowerCase());
              }) || [];
              return list.length === 0
                ? <EmptyState icon={XCircle} message="No rejected requests found" />
                : <>
                {getVisible('rejectedLeaves', list).map(l => {
                  const meta = KIND_META[l.kind];
                  return (
                  <div key={l._id} onClick={() => openSettledDetail(l)}
                    className="p-5 flex items-start justify-between gap-4 overflow-hidden cursor-pointer hover:bg-slate-50 transition-colors">
                    <div className="flex items-start gap-4 min-w-0">
                      {meta ? (
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${meta.bg} ${meta.text}`}>
                          <meta.icon size={18} />
                        </div>
                      ) : (
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 text-base font-bold ${leaveTypeColors[l.leaveType] || 'bg-slate-50 text-slate-600'}`}>
                          {l.leaveType?.[0]?.toUpperCase()}
                        </div>
                      )}
                       <div>
                         <div className="flex items-center gap-2 flex-wrap">
                           <p className="font-semibold text-slate-700">{l.employee?.firstName} {l.employee?.lastName}</p>
                           <span className="text-sm text-slate-600">{l.employee?.employeeId}</span>
                           <span className="text-sm bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">{l.employee?.department}</span>
                         </div>
                         <p className="text-base text-slate-700 mt-1">
                           {meta ? meta.label : (<>{LEAVE_TYPE_LABELS[l.leaveType] || l.leaveType} · {amountLabel(l, fmt.timeFormat)}</>)}
                           {!meta && l.isHalfDay && <span className="ml-1 text-sm bg-amber-50 text-amber-700 px-1.5 rounded-full">{halfDayLabel(l.halfDayType)}</span>}
                         </p>
                        {l.kind === 'regularization' ? (
                          <>
                            <p className="text-base text-slate-600 mt-0.5">{fmtDay(l.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</p>
                            <p className="text-sm text-slate-600 mt-0.5">
                              {l.checkIn ? `In: ${fmt.time(l.checkIn)}` : ''}{l.checkIn && l.checkOut ? ' · ' : ''}{l.checkOut ? `Out: ${fmt.time(l.checkOut)}` : ''}{l.requestedHours != null ? ` · ${fmt.hours(l.requestedHours)}` : ''}
                            </p>
                          </>
                        ) : l.kind === 'wfh' ? (
                          <p className="text-base text-slate-600 mt-0.5">{fmtDay(l.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
                        ) : l.kind === 'on_duty' ? (
                          <p className="text-base text-slate-600 mt-0.5">
                            {l.startDate === l.endDate
                              ? fmtDay(l.startDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
                              : `${fmtDay(l.startDate)} – ${fmtDay(l.endDate)}`}
                            {l.unit === 'hours' && l.startTime && <span className="text-slate-400"> · {fmt.time(l.startTime)} – {fmt.time(l.endTime)}</span>}
                          </p>
                        ) : l.kind === 'comp_off' ? (
                          <>
                            <p className="text-base text-slate-600 mt-0.5">Worked on: {fmtDay(l.workedDate)}</p>
                            {l.compOffDate && <p className="text-base text-slate-600 mt-0.5">Comp-off requested for: <span className="font-medium text-slate-700">{fmtDay(l.compOffDate)}</span></p>}
                          </>
                        ) : (
                          <p className="text-base text-slate-600 mt-0.5">
                            {fmtDay(l.startDate, { month: 'short', day: 'numeric' })} – {fmtDay(l.endDate, { month: 'short', day: 'numeric', year: 'numeric' })}
                          </p>
                        )}
                        <p className="text-sm text-slate-600 mt-1">{l.reason}</p>
                        {l.rejectionReason && (
                          <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded px-2.5 py-1.5 mt-2 font-medium w-fit">
                            Rejection Reason: {l.rejectionReason}
                          </p>
                        )}
                      </div>
                     </div>
                     <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                       <div className="flex items-center gap-2">
                         <button onClick={e => { e.stopPropagation(); openSettledDetail(l); }} className="flex items-center gap-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-colors">
                           <Eye size={13} /> View
                         </button>
                         <ActionBtns endpoint={meta?.endpoint || 'leaves'} id={l._id} type={meta?.label || 'Leave'} canActLeave={false} status={l.status} />
                       </div>
                       {decisionLabel(l) && <p className="text-xs text-slate-500 text-right">{decisionLabel(l)}</p>}
                     </div>
                   </div>
                  );
                })}
                <ShowMoreFooter tabId="rejectedLeaves" total={list.length} shown={getVisible('rejectedLeaves', list).length} />
                </>;
            })()}

            {/* Regularizations */}
            {tab === 'regularizations' && (() => {
              const list = (data.regularizations || []).filter(r => {
                if (deptFilter && r.employee?.department !== deptFilter) return false;
                if (!matchesDateRange(r.date, r.date, dateFilter)) return false;
                return !searchFilter || `${r.employee?.firstName} ${r.employee?.lastName}`.toLowerCase().includes(searchFilter.toLowerCase());
              });
              return list.length === 0
                ? <EmptyState icon={Clock} message="No pending regularizations" />
                : <>
                {getVisible('regularizations', list).map(r => (
                  <div key={r._id} className="p-5 flex items-start justify-between gap-4">
                    <div className="flex items-start gap-4">
                      <div className="w-10 h-10 bg-purple-50 rounded-xl flex items-center justify-center text-purple-600 flex-shrink-0">
                        <Clock size={18} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-slate-700">{r.employee?.firstName} {r.employee?.lastName}</p>
                          <span className="text-sm text-slate-600">{r.employee?.employeeId}</span>
                          <span className="text-sm bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full">{r.employee?.department}</span>
                        </div>
                        <p className="text-base text-slate-600 mt-1">
                          {fmtDay(r.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                        </p>
                        <p className="text-sm text-slate-600 mt-0.5">
                          {r.checkIn ? `In: ${fmt.time(r.checkIn)}` : ''}{r.checkIn && r.checkOut ? ' · ' : ''}{r.checkOut ? `Out: ${fmt.time(r.checkOut)}` : ''}{r.requestedHours != null ? ` · ${fmt.hours(r.requestedHours)}` : ''}
                        </p>
                        <p className="text-sm text-slate-600 mt-0.5 max-w-xs">{r.reason}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button onClick={() => setDetailLeave(r)} className="flex items-center gap-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-colors">
                        <Eye size={13} /> View
                      </button>
                      <ActionBtns endpoint="regularizations" id={r._id} type="Regularization" canActLeave={r.canAct && r.employee?._id !== user?._id} status={r.status} />
                    </div>
                  </div>
                ))}
                <ShowMoreFooter tabId="regularizations" total={list.length} shown={getVisible('regularizations', list).length} />
                </>;
            })()}

            {/* WFH Requests */}
            {tab === 'wfh' && (() => {
              const list = (data.wfhRequests || []).filter(w => {
                if (deptFilter && w.employee?.department !== deptFilter) return false;
                if (!matchesDateRange(w.date, w.date, dateFilter)) return false;
                return !searchFilter || `${w.employee?.firstName} ${w.employee?.lastName}`.toLowerCase().includes(searchFilter.toLowerCase());
              });
              return list.length === 0
                ? <EmptyState icon={Home} message="No pending WFH requests" />
                : <>
                {getVisible('wfh', list).map(w => (
                  <div key={w._id} className="p-5 flex items-start justify-between gap-4">
                    <div className="flex items-start gap-4">
                      <div className="w-10 h-10 bg-indigo-50 rounded-xl flex items-center justify-center text-indigo-600 flex-shrink-0">
                        <Home size={18} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-slate-700">{w.employee?.firstName} {w.employee?.lastName}</p>
                          <span className="text-sm text-slate-600">{w.employee?.employeeId}</span>
                          <span className="text-sm bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full">{w.employee?.department}</span>
                          {w.status === 'pending' && w.approvalLevels?.length > 0 && (
                            <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-600 border border-indigo-200">
                              {w.approvalLevels.filter(a => a.status === 'approved').length} of {w.approvalLevels.length} level{w.approvalLevels.length !== 1 ? 's' : ''} approved
                            </span>
                          )}
                        </div>
                        {pendingBehalfNote(w.approvalLevels) && (
                          <p className="text-[12.5px] text-amber-700 mt-0.5">{pendingBehalfNote(w.approvalLevels)}</p>
                        )}
                        <p className="text-base text-slate-500 mt-1">
                          {fmtDay(w.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                        </p>
                        <p className="text-sm text-slate-400 mt-0.5 max-w-xs">{w.reason}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button onClick={() => setDetailWfh(w)} className="flex items-center gap-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-colors">
                        <Eye size={13} /> View
                      </button>
                      <ActionBtns endpoint="wfh" id={w._id} type="WFH" canActLeave={w.canAct && w.employee?._id !== user?._id} status={w.status} />
                    </div>
                  </div>
                ))}
                <ShowMoreFooter tabId="wfh" total={list.length} shown={getVisible('wfh', list).length} />
                </>;
            })()}

            {/* On Duty — work done away from the usual place of work. Not
                leave: the day is payable and counts as worked. */}
            {tab === 'onduty' && (() => {
              const list = (data.onDuty || []).filter(o => {
                if (deptFilter && o.employee?.department !== deptFilter) return false;
                if (!matchesDateRange(o.startDate, o.endDate, dateFilter)) return false;
                return !searchFilter || `${o.employee?.firstName} ${o.employee?.lastName}`.toLowerCase().includes(searchFilter.toLowerCase());
              });
              return list.length === 0
                ? <EmptyState icon={Briefcase} message="No pending on duty requests" />
                : <>
                {getVisible('onduty', list).map(o => (
                  <div key={o._id} className="p-5 flex items-start justify-between gap-4">
                    <div className="flex items-start gap-4">
                      <div className="w-10 h-10 bg-violet-50 rounded-xl flex items-center justify-center text-violet-600 flex-shrink-0">
                        <Briefcase size={18} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-slate-700">{o.employee?.firstName} {o.employee?.lastName}</p>
                          <span className="text-sm text-slate-600">{o.employee?.employeeId}</span>
                          <span className="text-sm bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full">{o.employee?.department}</span>
                          <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-violet-50 text-violet-600 border border-violet-200">
                            {o.requestType === 'work_from_home' ? 'Work from home' : 'Client visit'}
                          </span>
                          {o.status === 'pending' && o.approvalLevels?.length > 0 && (
                            <span className="text-[12px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-600 border border-indigo-200">
                              {o.approvalLevels.filter(a => a.status === 'approved').length} of {o.approvalLevels.length} level{o.approvalLevels.length !== 1 ? 's' : ''} approved
                            </span>
                          )}
                        </div>
                        {pendingBehalfNote(o.approvalLevels) && (
                          <p className="text-[12.5px] text-amber-700 mt-0.5">{pendingBehalfNote(o.approvalLevels)}</p>
                        )}
                        <p className="text-base text-slate-500 mt-1">
                          {o.startDate === o.endDate
                            ? fmtDay(o.startDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
                            : `${fmtDay(o.startDate)} – ${fmtDay(o.endDate)}`}
                          {o.unit === 'hours' && o.startTime && (
                            <span className="text-slate-400"> · {fmt.time(o.startTime)} – {fmt.time(o.endTime)}</span>
                          )}
                        </p>
                        {o.reason && <p className="text-sm text-slate-400 mt-0.5 max-w-xs">{o.reason}</p>}
                      </div>
                    </div>
                    <ActionBtns endpoint="on-duty" id={o._id} type="On Duty" canActLeave={o.canAct && o.employee?._id !== user?._id} status={o.status} />
                  </div>
                ))}
                <ShowMoreFooter tabId="onduty" total={list.length} shown={getVisible('onduty', list).length} />
                </>;
            })()}

            {/* Comp-Off Requests */}
            {tab === 'compoff' && (() => {
              const list = (data.compOffs || []).filter(c => {
                if (deptFilter && c.employee?.department !== deptFilter) return false;
                if (!matchesDateRange(c.workedDate, c.workedDate, dateFilter)) return false;
                return !searchFilter || `${c.employee?.firstName} ${c.employee?.lastName}`.toLowerCase().includes(searchFilter.toLowerCase());
              });
              return list.length === 0
                ? <EmptyState icon={Gift} message="No pending comp-off requests" />
                : <>
                {getVisible('compoff', list).map(c => (
                  <div key={c._id} className="p-5 flex items-start justify-between gap-4">
                    <div className="flex items-start gap-4">
                      <div className="w-10 h-10 bg-emerald-50 rounded-xl flex items-center justify-center text-emerald-600 flex-shrink-0">
                        <Gift size={18} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-slate-700">{c.employee?.firstName} {c.employee?.lastName}</p>
                          <span className="text-sm text-slate-600">{c.employee?.employeeId}</span>
                          <span className="text-sm bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full">{c.employee?.department}</span>
                        </div>
                        <p className="text-base text-slate-500 mt-1">
                          Worked on: {fmtDay(c.workedDate)}
                        </p>
                        {c.compOffDate && (
                          <p className="text-base text-slate-500 mt-0.5">
                            Comp-off requested for: <span className="font-medium text-slate-700">{fmtDay(c.compOffDate)}</span>
                          </p>
                        )}
                        <p className="text-sm text-slate-400 mt-0.5">
                          {c.daysEarned} day{c.daysEarned !== 1 ? 's' : ''} comp-off earned
                          {c.expiresAt ? ` · valid till ${fmtDay(c.expiresAt, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
                        </p>
                        {c.reason && <p className="text-sm text-slate-400 mt-0.5 max-w-xs">{c.reason}</p>}
                      </div>
                    </div>
                    <ActionBtns endpoint="comp-off" id={c._id} type="Comp-Off" canActLeave={c.canAct && c.employee?._id !== user?._id} status={c.status} />
                  </div>
                ))}
                <ShowMoreFooter tabId="compoff" total={list.length} shown={getVisible('compoff', list).length} />
                </>;
            })()}


          </div>
        )}
      </div>

      {/* WFH detail + approval timeline modal */}
      {detailWfh && (
        <LeaveDetailModal
          leave={detailWfh}
          kind="wfh"
          onClose={() => setDetailWfh(null)}
          canAct={detailWfh.status === 'pending' && !!detailWfh.canAct && detailWfh.employee?._id !== user?._id}
          onApprove={(x, comment) => { setDetailWfh(null); action('wfh', x._id, 'approved', comment); }}
          onApproveAll={canApproveAll && detailWfh.status === 'pending' && !!detailWfh.canAct
            ? (x, comment) => { if (confirm('Approve all remaining levels for this request? This skips any other pending approvers.')) { setDetailWfh(null); action('wfh', x._id, 'approved', comment, true); } }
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

      {rejectModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl p-6">
            <h3 className="font-display font-semibold text-slate-800 mb-4">Reject Request</h3>
            <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)} rows={3} placeholder="Reason (optional)..."
              className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-base focus:outline-none focus:border-brand-400 resize-none mb-4" />
            <div className="flex gap-3">
              <button onClick={() => setRejectModal(null)} className="flex-1 border border-slate-200 text-slate-600 py-2.5 rounded-xl text-base font-medium hover:bg-slate-50">Cancel</button>
              <button onClick={() => { action(rejectModal.endpoint, rejectModal.id, 'rejected', rejectReason); setRejectModal(null); }} disabled={!!actionLoading}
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
              ? (x, comment) => { if (confirm('Approve all remaining levels for this request? This skips any other pending approvers.')) { setDetailLeave(null); action(endpoint, x._id, 'approved', comment, true); } }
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
