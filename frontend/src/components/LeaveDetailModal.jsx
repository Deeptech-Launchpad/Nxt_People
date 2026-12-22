/**
 * LeaveDetailModal — request detail popup (leave OR regularization).
 *
 * Layout (Zoho-style):
 *   • Header  — employee · name · type, status badge, a View/Details toggle, close.
 *   • Body    — "details" view: Leave Details (left) + Leave Balance panel (right,
 *               for pending when `balance` is passed). "timeline" view (via the
 *               View toggle): the Approval Timeline.
 *   • Footer  — optional Comment box + Approve/Reject (when `canAct`), Cancel Leave
 *               (when `onCancel` + pending), and Close.
 *
 * Presentation only — no workflow logic. All action props are optional:
 *   onApprove(comment) / onReject(comment)  — receive the optional comment string.
 *   onApproveAll(comment)                   — Super-Admin only: approve every remaining level at once.
 *   onCancel()                              — owner cancels their own pending request.
 *   balance                                 — array of {code,name,available,booked}.
 *   kind                                    — 'leave' (default) | 'regularization' | 'wfh' | 'on_duty' | 'comp_off'.
 */
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { X, CheckCircle, CheckCheck, XCircle, Calendar, Clock, FileText, User, Hash, LogIn, LogOut, Eye, ArrowLeft, MessageSquare, Scissors, Pencil } from 'lucide-react';
import ApprovalTimeline, { actionNote } from './ApprovalTimeline';
import { useFormat } from '../utils/datetime';

const TYPE_LABEL = { casual: 'Casual Leave', comp_off: 'Compensatory Off', unpaid: 'Leave Without Pay', permission: 'Permission', sick: 'Sick Leave', earned: 'Earned Leave' };

// "Half Day" alone doesn't say which half, and a first-half absence reads
// very differently from a second-half one when deciding whether to approve.
const halfDayLabel = (halfDayType) =>
  halfDayType === 'first_half' ? 'Half Day (First Half)'
    : halfDayType === 'second_half' ? 'Half Day (Second Half)'
    : 'Half Day';

const STATUS_PILL = {
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rejected: 'bg-rose-50 text-rose-700 border-rose-200',
  pending:  'bg-amber-50 text-amber-700 border-amber-200',
};

const fmtDate = (d) => {
  if (!d) return '—';
  const dt = new Date(String(d).slice(0, 10) + 'T00:00:00');
  return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
const initialsOf = (name) => (name || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();

function DetailRow({ icon: Icon, label, children }) {
  return (
    <div className="flex items-start gap-3 py-2.5 border-b border-slate-50 last:border-0">
      <Icon size={15} className="text-slate-400 mt-0.5 flex-shrink-0" />
      <div className="min-w-0">
        <p className="text-[13px] font-semibold uppercase tracking-wide text-slate-600">{label}</p>
        <div className="text-[15px] text-slate-700 mt-0.5">{children}</div>
      </div>
    </div>
  );
}

function BalanceCard({ leave, balanceCards }) {
  const card = balanceCards.find(c => c.code === leave.leaveType);
  const isPerm = leave.leaveType === 'permission';
  // Round to 2 dp so float subtraction doesn't show 1.9399999999999997.
  const r2 = (n) => (n === null || n === undefined) ? n : Math.round((n + Number.EPSILON) * 100) / 100;
  const avail = card ? r2(card.available) : undefined;
  const booking = r2(isPerm ? (parseFloat(leave.hours) || 0) : (parseFloat(leave.totalDays ?? leave.total_days) || 0));
  const unlimited = avail === null || avail === undefined;
  /* The available figure already has this request in it, so subtracting the
   * request again charged the same days twice: a pending 1-day casual against
   * 5 granted and 1 already approved read "available 3, booking 1, after 2"
   * where the person in fact had 4 and will have 3.
   *
   * Permission's monthly figure counts pending the same way now — filing a
   * permission is what actually takes the time, approval or not, so a
   * pending request is already reflected in `avail` exactly like a pending
   * day leave is (see routes/leaves.js's GET /balance). */
  const countedAlready = ['pending', 'approved'].includes(leave.status);
  const before = unlimited ? null : r2(avail + (countedAlready ? booking : 0));
  const after = unlimited ? null : r2(before - booking);
  // Convert decimal hours to "Xh Ym" / "Ym" for permission leaves
  const fmtPerm = (h) => {
    if (h === null || h === undefined) return '—';
    const totalMins = Math.round(h * 60);
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (hrs === 0) return `${mins} min`;
    if (mins === 0) return `${hrs}h`;
    return `${hrs}h ${mins}m`;
  };
  const fmt = (n) => isPerm ? fmtPerm(n) : `${n}`;
  const Row = ({ label, value, strong, muted }) => (
    <div className="flex items-center justify-between py-1.5">
      <span className={`text-[14px] ${muted ? 'text-slate-400' : 'text-slate-500'}`}>{label}</span>
      <span className={`text-[17px] ${strong ? 'font-bold text-blue-600' : muted ? 'font-medium text-slate-400' : 'font-semibold text-slate-700'}`}>{value}</span>
    </div>
  );
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4">
      <div className="flex items-center justify-between mb-2">
        <p className="text-[14px] font-bold text-slate-700">{isPerm ? 'Permission Balance' : 'Leave Balance'}</p>
        <span className="text-[13px] text-slate-600">{TYPE_LABEL[leave.leaveType] || leave.leaveType}</span>
      </div>
      <Row label="Current booking" value={fmt(booking)} />
      <Row label={isPerm ? 'Available this month' : 'Available balance'} value={unlimited ? (leave.leaveType === 'unpaid' ? '0' : 'Unlimited') : fmt(before)} />
      <div className="border-t border-slate-100 my-1.5" />
      <Row label="Balance after current booking" value={unlimited ? '—' : fmt(after)} strong />
      {!isPerm && <Row label="Estimated balance (year-end)" value={unlimited ? '—' : avail} muted />}
      {isPerm && <Row label="Monthly allowance" value="4h" muted />}
    </div>
  );
}

export default function LeaveDetailModal({ leave, kind, balance, onClose, canAct = false, onApprove, onApproveAll, onReject, onCancel, onCancelPart, onEdit, editableStatuses = ['pending', 'approved'], defaultView = 'details' }) {
  const [view, setView] = useState(defaultView);   // 'details' | 'timeline'
  const [comment, setComment] = useState('');
  const [acting, setActing] = useState(false);
  const fmt = useFormat();
  if (!leave) return null;

  const runAction = (handler) => async (...args) => {
    if (acting) return;
    setActing(true);
    try {
      const result = handler(...args);
      if (result && typeof result.then === 'function') await result;
    } finally {
      // no-op when fire-and-forget; if the handler closed the modal this
      // component has already unmounted by the time we'd reset `acting`
    }
  };

  const balanceCards = Array.isArray(balance) ? balance : null;
  const emp = leave.employee;
  const status = leave.status === 'pending' ? 'pending' : leave.status;
  const isWfh = kind === 'wfh';
  const isOnDuty = kind === 'on_duty';
  const isCompOff = kind === 'comp_off';
  const isReg = !isWfh && !isCompOff && ((kind === 'regularization') || (!kind && !leave.leaveType && (leave.checkIn !== undefined || leave.checkOut !== undefined || (leave.date && !leave.startDate))));
  const typeLabel = isWfh ? 'WFH Request' : isOnDuty ? 'On Duty Request' : isCompOff ? 'Comp-Off Request' : isReg ? 'Attendance Regularization' : (TYPE_LABEL[leave.leaveType] || `${(leave.leaveType || '').replace(/_/g, ' ')}`);
  const empName = emp ? `${emp.firstName} ${emp.lastName}` : null;
  const showBalance = !!balanceCards && status === 'pending' && !isReg && !isOnDuty && !isCompOff;
  const noteText = leave.rejectionReason;                    // doubles as approver comment
  const noteLabel = status === 'rejected' ? 'Rejection Reason' : 'Comment';
  // Same fact the Approvals list row already flags next to a request
  // ("Approved by X on your behalf") — surfaced here too, in the plain
  // details view, not only inside the Approval Timeline.
  const behalfLevel = Array.isArray(leave.approvalLevels)
    ? leave.approvalLevels.find(l => (l.status === 'approved' || l.status === 'rejected') && (l.onBehalf || l.byHr))
    : null;
  const showActions = canAct && (onApprove || onReject);
  // Approved leave is cancellable too — that is the case the Leave Tracker
  // cancellation rules are written for ("leave from today onwards", "past
  // leave in the current pay period"). Whether this particular person may
  // cancel this particular leave is the server's call; it answers 403 with a
  // reason, which surfaces as a toast.
  const showCancel = typeof onCancel === 'function' && ['pending', 'approved'].includes(status);
  /* Editing is offered on the same states cancelling is, and for the same
   * reason: a live request can still be corrected, a resolved one is history.
   * Regularizations, WFH and Comp-Off have their own shapes and are not
   * edited here.
   *
   * editableStatuses narrows which of those states actually offers the
   * button — defaults to both, matching every existing caller (Approvals,
   * where an admin may still correct an already-approved request). The
   * employee's own Leave Summary/Leave Requests pages pass ['pending'] only:
   * once approved, the request is no longer theirs to change — see
   * routes/leaves.js's PUT /:id, which enforces exactly that boundary
   * server-side regardless of what this button shows. */
  const showEdit = typeof onEdit === 'function' && editableStatuses.includes(status) && !isReg && !isWfh && !isOnDuty && !isCompOff;
  // Only offered on a range: cancelling "part" of a single day is just
  // cancelling it, and offering both would be two buttons for one outcome.
  const isRange = String(leave.startDate || '').slice(0, 10) !== String(leave.endDate || '').slice(0, 10);
  const showCancelPart = typeof onCancelPart === 'function' && showCancel && isRange && !isReg && !isWfh && !isOnDuty && !isCompOff;
  const c = () => comment.trim() || undefined;

  // Portalled straight to <body> — same convention components/page/Modal.jsx
  // uses — so this popup's fixed positioning can never be hijacked by a
  // transformed/animated ancestor further up the page (Approvals' own
  // scroll-reveal motion, in particular): the header staying reachable no
  // longer depends on every ancestor between here and <body> behaving.
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/40 backdrop-blur-[1px] p-4 sm:py-10" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] my-auto flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 text-[15px] font-bold flex items-center justify-center flex-shrink-0">
              {initialsOf(empName || 'Leave')}
            </div>
            <div className="min-w-0">
              <h3 className="text-[17px] font-bold text-slate-800 truncate">{empName || 'Leave Request'}</h3>
              <p className="text-[14px] text-slate-400 truncate">{emp?.employeeId ? `${emp.employeeId} · ` : ''}{typeLabel}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <span className={`text-[13px] font-semibold px-2.5 py-1 rounded-full border capitalize ${STATUS_PILL[status] || STATUS_PILL.pending}`}>{status}</span>
            <button
              onClick={() => setView(v => v === 'timeline' ? 'details' : 'timeline')}
              className="flex items-center gap-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 px-3 py-1.5 rounded-lg text-[14px] font-semibold transition-colors"
            >
              {view === 'timeline' ? <><ArrowLeft size={13} /> Details</> : <><Eye size={13} /> View</>}
            </button>
            {showEdit && (
              <button
                onClick={() => onEdit(leave)}
                className="flex items-center gap-1.5 bg-slate-50 text-slate-600 hover:bg-slate-100 px-3 py-1.5 rounded-lg text-[14px] font-semibold transition-colors"
              >
                <Pencil size={13} /> Edit
              </button>
            )}
            <button onClick={onClose} className="text-slate-400 hover:text-slate-600 transition-colors"><X size={18} /></button>
          </div>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1">
          {view === 'timeline' ? (
            <div className="p-6">
              <h4 className="text-[15px] font-bold text-slate-700 mb-3">Approval Timeline</h4>
              <ApprovalTimeline leave={leave} />
            </div>
          ) : (
            <div className={`grid grid-cols-1 ${showBalance ? 'md:grid-cols-2' : ''} gap-0`}>
              {/* Details */}
              <div className={`p-6 ${showBalance ? 'md:border-r border-slate-100' : ''}`}>
                <h4 className="text-[15px] font-bold text-slate-700 mb-3">{isOnDuty ? 'On Duty Details' : isCompOff ? 'Comp-Off Details' : isReg ? 'Regularization Details' : 'Leave Details'}</h4>

                {emp?.employeeId && <DetailRow icon={Hash} label="Employee ID">{emp.employeeId}</DetailRow>}
                {empName && (
                  <DetailRow icon={User} label="Employee Name">
                    {empName}
                  </DetailRow>
                )}
                {emp?.department && (
                  <DetailRow icon={User} label="Employee Department">
                    {emp.department}
                  </DetailRow>
                )}
                <DetailRow icon={FileText} label="Request Type">
                  {typeLabel}
                  {isOnDuty && leave.requestType && <span className="ml-2 text-[13px] text-slate-600">{leave.requestType}</span>}
                  {!isReg && !isWfh && !isOnDuty && !isCompOff && leave.isHalfDay && <span className="ml-2 text-[13px] bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded-full">{halfDayLabel(leave.halfDayType)}</span>}
                </DetailRow>

                {isWfh ? (
                  <DetailRow icon={Calendar} label="Date">{fmtDate(leave.date)}</DetailRow>
                ) : isCompOff ? (
                  <>
                    <DetailRow icon={Calendar} label="Worked On">{fmtDate(leave.workedDate)}</DetailRow>
                    {leave.compOffDate && <DetailRow icon={Calendar} label="Comp-Off Date">{fmtDate(leave.compOffDate)}</DetailRow>}
                    <DetailRow icon={Clock} label="Days Earned">{leave.daysEarned} day{Number(leave.daysEarned) !== 1 ? 's' : ''}</DetailRow>
                  </>
                ) : isOnDuty ? (
                  <>
                    <DetailRow icon={Calendar} label="Date">
                      {fmtDate(leave.startDate)}
                      {leave.endDate && String(leave.endDate).slice(0, 10) !== String(leave.startDate || '').slice(0, 10) && <> <span className="text-slate-600">→</span> {fmtDate(leave.endDate)}</>}
                    </DetailRow>
                    {leave.unit === 'hours' ? (
                      <>
                        <DetailRow icon={Clock} label="Time">
                          {fmt.time(leave.startTime) || '—'} <span className="text-slate-600">–</span> {fmt.time(leave.endTime) || '—'}
                        </DetailRow>
                        <DetailRow icon={Clock} label="Duration">{leave.hours ? fmt.hours(leave.hours) : '—'}</DetailRow>
                      </>
                    ) : (
                      <DetailRow icon={Clock} label="Unit">Days</DetailRow>
                    )}
                  </>
                ) : isReg ? (
                  <>
                    <DetailRow icon={Calendar} label="Date">{fmtDate(leave.date)}</DetailRow>
                    <DetailRow icon={LogIn} label="Check-in">{fmt.time(leave.checkIn) || '—'}</DetailRow>
                    <DetailRow icon={LogOut} label="Check-out">{fmt.time(leave.checkOut) || '—'}</DetailRow>
                    {leave.requestedHours != null && (
                      <DetailRow icon={Clock} label="Duration">{fmt.hours(leave.requestedHours)}</DetailRow>
                    )}
                  </>
                ) : leave.leaveType === 'permission' ? (
                  <>
                    <DetailRow icon={Calendar} label="Date">{fmtDate(leave.startDate)}</DetailRow>
                    <DetailRow icon={Clock} label="Time">
                      {fmt.time(leave.startTime) || '—'} <span className="text-slate-600">–</span> {fmt.time(leave.endTime) || '—'}
                    </DetailRow>
                    <DetailRow icon={Clock} label="Duration">{leave.hours ? fmt.hours(leave.hours) : '—'}</DetailRow>
                  </>
                ) : (
                  <>
                    <DetailRow icon={Calendar} label="Date">
                      {fmtDate(leave.startDate)} <span className="text-slate-600">→</span> {fmtDate(leave.endDate)}
                    </DetailRow>
                    <DetailRow icon={Clock} label="Duration">{leave.totalDays} day{leave.totalDays !== 1 ? 's' : ''}</DetailRow>
                  </>
                )}

                <DetailRow icon={FileText} label="Reason"><span className="text-slate-600">{leave.reason || '—'}</span></DetailRow>
                {leave.createdAt && <DetailRow icon={Calendar} label="Requested On">{fmtDate(leave.createdAt)}</DetailRow>}
                {behalfLevel && (
                  <DetailRow icon={User} label="Approval Note">
                    <span className="text-amber-700">{actionNote(behalfLevel)}</span>
                  </DetailRow>
                )}
                {noteText && (
                  <DetailRow icon={MessageSquare} label={noteLabel}>
                    <span className={status === 'rejected' ? 'text-rose-600' : 'text-slate-600'}>{noteText}</span>
                  </DetailRow>
                )}
              </div>

              {/* Balance panel (pending) */}
              {showBalance && (
                <div className="p-6 bg-slate-50/50">
                  <BalanceCard leave={leave} balanceCards={balanceCards} />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {(showActions || showCancel) && (
          <div className="border-t border-slate-100 bg-white px-6 py-3 space-y-3">
            {showActions && (
              <textarea
                value={comment}
                onChange={e => setComment(e.target.value)}
                rows={2}
                placeholder="Add an optional comment (visible in the request history)…"
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[15px] focus:outline-none focus:border-blue-400 resize-none"
              />
            )}
            <div className="flex items-center justify-end gap-2">
              {/* The dismiss button doubles as Cancel Leave when a cancel handler
                  is provided — cancelling marks the request 'cancelled'. */}
              {showCancelPart && (
                <button onClick={() => onCancelPart(leave)} className="flex items-center gap-1.5 border border-slate-200 text-slate-600 hover:bg-slate-50 px-4 py-2 rounded-lg text-[15px] font-medium transition-colors">
                  <Scissors size={15} /> Cancel part
                </button>
              )}
              {showCancel ? (
                <button onClick={() => onCancel(leave)} className="flex items-center gap-1.5 border border-red-200 text-red-600 hover:bg-red-50 px-4 py-2 rounded-lg text-[15px] font-semibold transition-colors">
                  <XCircle size={15} /> Cancel Leave
                </button>
              ) : (
                <button onClick={onClose} className="border border-slate-200 text-slate-600 hover:bg-slate-50 px-4 py-2 rounded-lg text-[15px] font-medium transition-colors">Close</button>
              )}
              {showActions && onReject && (
                <button disabled={acting} onClick={runAction(() => onReject(leave, c()))} className="flex items-center gap-1.5 bg-red-50 text-red-600 hover:bg-red-100 px-4 py-2 rounded-lg text-[15px] font-semibold transition-colors disabled:opacity-60">
                  <XCircle size={15} /> Reject
                </button>
              )}
              {showActions && onApprove && (
                <button disabled={acting} onClick={runAction(() => onApprove(leave, c()))} className="flex items-center gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700 px-4 py-2 rounded-lg text-[15px] font-semibold transition-colors disabled:opacity-60">
                  <CheckCircle size={15} /> Approve
                </button>
              )}
              {/* Super-Admin only: finalise every remaining level in one click. */}
              {showActions && onApproveAll && (
                <button disabled={acting} onClick={runAction(() => onApproveAll(leave, c()))} className="flex items-center gap-1.5 bg-blue-600 text-white hover:bg-blue-700 px-4 py-2 rounded-lg text-[15px] font-semibold transition-colors disabled:opacity-60">
                  <CheckCheck size={15} /> Approve All
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
