import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { X, Pencil, Hourglass, CheckCircle2, XCircle, Palmtree, Gift, Wallet, Clock, CalendarDays, Check, Mail, Send, Info, AlertTriangle, Loader2 } from 'lucide-react';
import { Portal } from '../../../components/celebrate/Celebrate';
import { undoToast } from '../../../components/UndoToast';
import api from '../../../utils/api';
import EmployeePicker from './EmployeePicker';
import TimeInput from '../../../components/TimeInput';
import { useLocaleFormat, formatDate, formatTime } from '../../../utils/datetime';

/* Apply, edit and view a leave request — one dialog, three modes.
 *
 * These were three separate screens with three different layouts, which is how
 * the same request could look like three different records depending on which
 * button you pressed to reach it. The reference uses ONE form and changes only
 * whether the fields are writable: the same rows in the same order, the same
 * duration table, the same balance panel beside it. Reading a request and
 * correcting it should not feel like two different products.
 *
 * mode:
 *   apply   empty and writable
 *   edit    filled and writable — what the API will accept depends on status
 *           and role, and it answers plainly when it will not
 *   view    filled and read-only, with an Edit control in the header
 *
 * The day rows come from the server (GET /leaves/day-breakdown). The browser
 * has neither the weekend rules nor the holiday calendar, so a table built here
 * would show three rows against a total of two with no way to tell which was
 * right.
 *
 * Still not per-day portions: `leaves` holds ONE is_half_day for the whole
 * request and prices it 0.5 or the working-day count, so the control appears on
 * a single date where it means what it says and is withheld on a range where it
 * would not. That one is a schema change and a change to how days are priced.
 */

const TYPE_LABEL = {
  casual: 'Casual Leave', comp_off: 'Compensatory Off',
  unpaid: 'Leave Without Pay', permission: 'Permission',
};

// Contract employees lose Casual Leave and Permission from this date — only
// Leave Without Pay and Compensatory Off remain for them. Mirrors the same
// cutoff backend/routes/leaves.js enforces on the actual submit, so a
// Contract employee never sees a tile here that the server would refuse.
const CONTRACT_LEAVE_RESTRICTION_FROM = '2027-01-01';
const CONTRACT_RESTRICTED_LEAVE_TYPES = new Set(['casual', 'permission']);

const STATUS = {
  pending:   { text: 'Pending',   cls: 'text-amber-600',   Icon: Hourglass },
  approved:  { text: 'Approved',  cls: 'text-emerald-600', Icon: CheckCircle2 },
  rejected:  { text: 'Rejected',  cls: 'text-rose-600',    Icon: XCircle },
  cancelled: { text: 'Cancelled', cls: 'text-slate-500',   Icon: XCircle },
};

const ymd = (d) => (d ? String(d).slice(0, 10) : '');
const hhmm = (t) => (t ? String(t).slice(0, 5) : '');
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

/** "0.5" -> "0:30 Hr(s)", the way the reference writes a duration. */
function hoursLabel(h) {
  const total = Math.round((Number(h) || 0) * 60);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')} Hr(s)`;
}

/** Label left, field right — every row in the form is one of these. */
function Field({ label, required, children, hint }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[150px_1fr] sm:items-start gap-1 sm:gap-4 px-5 py-2.5 border-b border-slate-50 last:border-0">
      <label className="text-[14px] text-slate-500 sm:pt-1.5">
        {label}{required && <span className="text-rose-500"> *</span>}
      </label>
      <div className="min-w-0">{children}{hint}</div>
    </div>
  );
}

/** Read-only value, so view mode keeps the row rhythm of the writable one. */
const Read = ({ children }) => (
  <p className="text-[14px] text-slate-800 pt-1.5">{children || '-'}</p>
);

export default function LeaveRequestDialog({
  mode: initialMode = 'apply',
  leave = null,
  people = [],
  peopleLoading = false,
  types = [],
  onClose,
  onSaved,
  onCancelLeave,
  // Self-service callers (the Home page's own Apply Leave, not the Ops
  // Leave Tracker's on-behalf "Add Request") have no business asking who the
  // request is for — the answer is always the person filing it. Passing
  // selfOnly swaps the Employee ID field to a fixed label instead of the
  // on-behalf EmployeePicker; every existing caller omits it and is
  // unaffected.
  selfOnly = false,
  selfEmployeeId = '',
  selfLabel = 'You',
  // Preselects the type in apply mode — e.g. the Home page opens this from a
  // specific leave-type card and shouldn't hand back an empty dropdown.
  initialLeaveType = '',
}) {
  const { dateFormat, timeFormat } = useLocaleFormat();
  const [mode, setMode] = useState(initialMode);
  const editable = mode !== 'view';

  const [employeeId, setEmployeeId] = useState(
    leave?.employee?._id || leave?.employeeId || (selfOnly ? selfEmployeeId : '') || '');
  // selfEmployeeId can arrive one tick after mount (it comes from the
  // caller's own auth/profile fetch), so this catches it if the state above
  // initialised empty.
  useEffect(() => {
    if (selfOnly && selfEmployeeId && !employeeId) setEmployeeId(selfEmployeeId);
  }, [selfOnly, selfEmployeeId, employeeId]);
  const [leaveType, setLeaveType] = useState(leave?.leaveType || initialLeaveType || '');
  const [startDate, setStartDate] = useState(ymd(leave?.startDate));
  const [endDate, setEndDate] = useState(ymd(leave?.endDate || leave?.startDate));
  const [applyWith, setApplyWith] = useState('range');
  const [startTime, setStartTime] = useState(hhmm(leave?.startTime));
  const [endTime, setEndTime] = useState(hhmm(leave?.endTime));
  const [totalHours, setTotalHours] = useState('1');
  const [isHalfDay, setIsHalfDay] = useState(!!leave?.isHalfDay);
  const [halfDayType, setHalfDayType] = useState(leave?.halfDayType || 'first_half');
  const [teamEmail, setTeamEmail] = useState(leave?.teamEmail || '');
  const [reason, setReason] = useState(leave?.reason || '');
  const [saving, setSaving] = useState(false);

  const [breakdown, setBreakdown] = useState(null);
  const [balances, setBalances] = useState(null);

  const isPermission = leaveType === 'permission';
  const isCompOff = leaveType === 'comp_off';
  const singleDay = !!startDate && startDate === endDate;
  const status = leave?.status || 'pending';
  const S = STATUS[status] || STATUS.pending;

  const effectiveEndTime = useMemo(() => {
    if (!isPermission) return '';
    if (applyWith === 'range') return endTime;
    if (!startTime) return '';
    const [h, m] = startTime.split(':').map(Number);
    const mins = (h || 0) * 60 + (m || 0) + Math.round((parseFloat(totalHours) || 0) * 60);
    if (mins >= 24 * 60) return '';      // a window cannot run past midnight
    return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  }, [isPermission, applyWith, startTime, endTime, totalHours]);

  const permHours = useMemo(() => {
    if (!isPermission) return 0;
    if (!editable) return Number(leave?.hours) || 0;
    if (!startTime || !effectiveEndTime) return 0;
    const m = (t) => { const [h, mm] = t.split(':').map(Number); return (h || 0) * 60 + (mm || 0); };
    return Math.max(0, (m(effectiveEndTime) - m(startTime)) / 60);
  }, [isPermission, editable, leave, startTime, effectiveEndTime]);

  useEffect(() => {
    if (isPermission || !startDate || !endDate) { setBreakdown(null); return; }
    let live = true;
    api.get(`/leaves/day-breakdown?startDate=${startDate}&endDate=${endDate}`)
      .then(r => { if (live) setBreakdown(r.data.data); })
      .catch(() => { if (live) setBreakdown(null); });
    return () => { live = false; };
  }, [isPermission, startDate, endDate]);

  /* Who on my team is already away on these days — shaded on the day tiles so
     a clash is visible before the request goes in. Self-service only: the
     endpoint answers for the caller's own department. */
  const [team, setTeam] = useState(null);
  useEffect(() => {
    if (!selfOnly || !editable || isPermission || !startDate || !endDate) { setTeam(null); return; }
    let live = true;
    api.get(`/leaves/team-availability?from=${startDate}&to=${endDate}`)
      .then(r => { if (live) setTeam(r.data.data); })
      .catch(() => { if (live) setTeam(null); });
    return () => { live = false; };
  }, [selfOnly, editable, isPermission, startDate, endDate]);

  useEffect(() => {
    if (!employeeId) { setBalances(null); return; }
    let live = true;
    const year = new Date(startDate || Date.now()).getFullYear();
    api.get(`/leaves/balance?employeeId=${employeeId}&year=${year}`)
      .then(r => { if (live) setBalances(r.data.data || []); })
      .catch(() => { if (live) setBalances(null); });
    return () => { live = false; };
  }, [employeeId, startDate]);

  const card = useMemo(() => (balances || []).find(b => b.code === leaveType) || null, [balances, leaveType]);

  /* Both times set, and the end is not after the start. Called out on its own
   * rather than left as a dash in the Duration column, because "0.00 Hr(s)"
   * does not tell anybody which of the two fields is wrong. */
  const endBeforeStart = isPermission && editable && applyWith === 'range'
    && !!startTime && !!endTime && permHours <= 0;

  const days = isPermission ? 0 : (isHalfDay ? 0.5 : (breakdown?.workingDays ?? 0));
  const booking = isPermission ? permHours : days;
  const unit = isPermission ? 'Hour(s)' : 'Day(s)';
  const available = card ? card.available : undefined;
  const unlimited = available === null || available === undefined;

  const pickType = (code) => {
    setLeaveType(code);
    if (code === 'permission') { setEndDate(startDate); setIsHalfDay(false); }
    else { setStartTime(''); setEndTime(''); }
  };

  const canSubmit = employeeId && leaveType && startDate && reason.trim().length >= 3
    && (isPermission ? permHours > 0 : days > 0);

  const submit = async (e) => {
    e.preventDefault();
    if (!editable) return;
    setSaving(true);
    try {
      const body = isPermission
        ? { employeeId, leaveType, startDate, endDate: startDate, reason, teamEmail,
            startTime, endTime: effectiveEndTime }
        : { employeeId, leaveType, startDate, endDate: endDate || startDate, reason, teamEmail,
            isHalfDay: singleDay ? isHalfDay : false,
            halfDayType: singleDay && isHalfDay ? halfDayType : null };

      let created = null;
      if (mode === 'edit') await api.put(`/leaves/${leave._id || leave.id}`, body);
      else created = (await api.post('/leaves', body)).data?.data || null;

      /* Undo for 10 seconds — only for your own request (the cancel endpoint
         withdraws your own leave; an on-behalf request goes through Ops). */
      if (mode !== 'edit' && selfOnly && created?._id) {
        const what = isPermission
          ? `Permission applied · ${hoursLabel(permHours).replace(' Hr(s)', ' hrs')}`
          : `Leave applied · ${days} day${days === 1 ? '' : 's'}`;
        undoToast(what, async () => {
          await api.put(`/leaves/${created._id}/cancel`, { reason: 'Withdrawn right after applying (undo)' });
          toast.success('Request withdrawn');
          onSaved?.();
        }, { sub: 'Sent to your manager' });
      } else {
        toast.success(mode === 'edit' ? 'Request updated' : 'Leave applied');
      }
      onSaved?.();
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not save that request');
    } finally { setSaving(false); }
  };

  const input = 'w-full border border-slate-200 rounded-lg px-3 py-1.5 text-[14px] focus:outline-none focus:border-brand-400';
  const todayStr = new Date().toLocaleDateString('en-CA');
  const isBackdated = !!startDate && startDate < todayStr;
  const who = people.find(p => String(p._id) === String(employeeId));
  const empLabel = leave?.employee
    ? `${leave.employee.firstName} ${leave.employee.lastName} ${leave.employee.employeeId || ''}`.trim()
    : (who ? `${who.firstName} ${who.lastName} ${who.employeeId || ''}`.trim() : '');

  const title = mode === 'apply' ? (isPermission ? 'Apply Permission' : 'Apply Leave')
    : mode === 'edit' ? 'Edit Leave' : `${leave?.employee?.employeeId || ''} - ${leave?.employee?.firstName || 'Leave'}`;


  /* ── Presentation helpers (logic above is unchanged) ───────────────── */
  const TYPE_LOOK = {
    casual:     [Palmtree, '#e8f5ec', '#2f8f4e'],
    comp_off:   [Gift, '#fdeeee', '#b84a4a'],
    unpaid:     [Wallet, '#f1f1f6', '#4a4a5a'],
    permission: [Clock, '#e6f0fc', '#2f6fc0'],
  };
  const lookOf = (code) => TYPE_LOOK[code] || [CalendarDays, '#ecebf6', '#2a2260'];
  const balOf = (code) => (balances || []).find(b => b.code === code);
  /* The caller passes the types; when it has none yet (Home before its balance
     cards load), fall back to the balance list this dialog already fetched. */
  const typeList = types.length ? types : (balances || []).filter(x => x.code).map(x => ({ code: x.code, name: x.name || TYPE_LABEL[x.code] || x.code }));
  // Only meaningful for the on-behalf picker (`who`) — self-service callers
  // don't pass `people`, so this simply has nothing to hide there and the
  // server has the final say regardless.
  const isContractRestricted = (code) => CONTRACT_RESTRICTED_LEAVE_TYPES.has(code)
    && who?.employmentType === 'Contract'
    && (startDate || todayStr) >= CONTRACT_LEAVE_RESTRICTION_FROM;
  const visibleTypeList = typeList.filter(t => !isContractRestricted(t.code));

  // Clears a selection the employee/date combination just made restricted —
  // e.g. switching the on-behalf picker to a Contract employee while Casual
  // Leave was already highlighted.
  useEffect(() => {
    if (mode === 'apply' && leaveType && isContractRestricted(leaveType)) setLeaveType('');
  }, [employeeId, startDate, leaveType, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const tomorrowStr = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toLocaleDateString('en-CA'); })();
  const setDay = (d) => { setStartDate(d); setEndDate(d); };
  const REASONS = isPermission ? ['Personal work', 'Doctor appointment', 'Bank work', 'Commute delay'] : ['Personal work', 'Not feeling well', 'Family function', 'Travel', 'Medical appointment'];
  const missing = !employeeId ? 'Pick who this is for' : !leaveType ? 'Pick a leave type' : !startDate ? 'Pick a date'
    : (isPermission ? permHours <= 0 : days <= 0) ? (isPermission ? 'Set the time window' : 'Pick at least one working day') : reason.trim().length < 3 ? 'Add a short reason' : '';
  const submitLabel = mode === 'edit' ? 'Save changes'
    : isPermission ? (permHours > 0 ? `Apply for ${hoursLabel(permHours).replace(' Hr(s)', ' hrs')}` : 'Apply')
    : days > 0 ? `Apply for ${days} day${days === 1 ? '' : 's'}` : 'Apply';
  const after = unlimited ? null : r2(available - booking);
  const usePct = unlimited || !available ? 0 : Math.min(100, (booking / Math.max(available, 0.0001)) * 100);
  const [TI, tbg, tfg] = lookOf(leaveType);
  const label = 'block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5';
  const ctl = 'w-full h-10 px-3 rounded-xl border border-[#e4e4ec] bg-white text-[13.5px] text-[#17113d] outline-none focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10 disabled:bg-[#f7f7fa] disabled:text-[#9a9aa8]';

  return (
    <Portal>
    <div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form onSubmit={submit} className="bd-modal lv-modal w-full max-w-[980px] !overflow-hidden flex flex-col">

        {/* ── Header ─────────────────────────────────────────────────── */}
        <div className="flex items-center gap-3 px-6 py-4 border-b border-[#efeff4] flex-shrink-0">
          <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: tbg, color: tfg }}><TI size={19} /></span>
          <div className="min-w-0 mr-auto">
            <h3 className="text-[16px] font-semibold text-[#17113d] truncate">{title}</h3>
            <p className="text-[12px] text-[#8a8a98] truncate">{selfOnly ? `For ${selfLabel}` : empLabel ? `For ${empLabel}` : 'Choose who this request is for'}</p>
          </div>
          {mode === 'view' && (
            <span className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[12px] font-semibold bg-[#f6f6f9] ${S.cls}`}><S.Icon size={14} /> {S.text}</span>
          )}
          {/* Editing is offered on the states that are still live. A resolved
              request is history, and the API refuses it anyway. */}
          {mode === 'view' && ['pending', 'approved'].includes(status) && (
            <button type="button" onClick={() => setMode('edit')} className="pro-btn is-sm"><Pencil size={13} /> Edit</button>
          )}
          <button type="button" onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-lg hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={17} /></button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px]">

            {/* ── The request ──────────────────────────────────────── */}
            <div className="p-6 space-y-5 min-w-0">
              {!selfOnly && editable && mode === 'apply' && (
                <div>
                  <span className={label}>Employee <span className="text-[#b84a4a]">*</span></span>
                  <EmployeePicker people={people} loading={peopleLoading} value={employeeId} onChange={setEmployeeId} required />
                </div>
              )}

              {/* Leave type — tiles with what's left, in apply mode */}
              <div>
                <span className={label}>Leave type {editable && <span className="text-[#b84a4a]">*</span>}</span>
                {editable && mode === 'apply' ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {typeList.length === 0 && <p className="col-span-full text-[12.5px] text-[#9a9aa8]">Loading leave types…</p>}
                    {visibleTypeList.map(t => {
                      const [I, bg, fg] = lookOf(t.code);
                      const b = balOf(t.code);
                      const left = !b ? null : (b.available === null || b.available === undefined) ? 'No limit' : `${r2(b.available)} ${t.code === 'permission' ? 'hrs' : 'days'} left`;
                      const on = leaveType === t.code;
                      return (
                        <button type="button" key={t.id || t.code} onClick={() => pickType(t.code)} aria-pressed={on} className={`lv-type ${on ? 'is-on' : ''}`}>
                          <span className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: bg, color: fg }}><I size={15} /></span>
                          <span className="min-w-0 flex-1 text-left">
                            <span className="block text-[13px] font-semibold text-[#17113d] truncate">{t.name}</span>
                            <span className={`block text-[11.5px] truncate ${b && b.available !== null && b.available !== undefined && b.available <= 0 ? 'text-[#b84a4a]' : 'text-[#8a8a98]'}`}>{left || (employeeId ? '…' : 'Balance')}</span>
                          </span>
                          {on && <Check size={15} className="text-[#2a2260] flex-shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[14px] font-medium text-[#17113d]">{TYPE_LABEL[leaveType] || leaveType || '—'}</p>
                )}
                {isCompOff && editable && card && (card.available || 0) <= 0 && <p className="text-[12px] text-[#a06a0a] mt-1.5">No comp-off credits to spend yet.</p>}
              </div>

              {/* Permission: how the window is given */}
              {isPermission && editable && (
                <div>
                  <span className={label}>Set the time by</span>
                  <div className="inline-flex rounded-xl bg-[#f1f1f6] p-1">
                    {[['range', 'Start & end time'], ['total', 'Start time & hours']].map(([v, t]) => (
                      <button type="button" key={v} onClick={() => setApplyWith(v)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium ${applyWith === v ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b]'}`}>{t}</button>
                    ))}
                  </div>
                </div>
              )}

              {/* Dates */}
              <div>
                <div className="flex items-center justify-between">
                  <span className={label}>{isPermission ? 'Date' : 'Dates'} <span className="text-[#b84a4a]">*</span></span>
                  {editable && (
                    <span className="flex gap-1.5 mb-1.5">
                      {[['Today', todayStr], ['Tomorrow', tomorrowStr]].map(([l, d]) => (
                        <button type="button" key={l} onClick={() => setDay(d)} className={`hc-chip !h-7 !text-[12px] ${startDate === d && endDate === d ? '!border-[#2a2260] !bg-[#f3f2f9]' : ''}`}>{l}</button>
                      ))}
                    </span>
                  )}
                </div>
                {editable ? (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block"><span className="block text-[11px] text-[#9a9aa8] mb-1">From</span>
                      <input type="date" value={startDate} required className={ctl}
                        onChange={e => { setStartDate(e.target.value); if (isPermission || !endDate || endDate < e.target.value) setEndDate(e.target.value); }} /></label>
                    <label className="block"><span className="block text-[11px] text-[#9a9aa8] mb-1">To</span>
                      <input type="date" value={endDate} required min={startDate} className={ctl} disabled={isPermission} onChange={e => setEndDate(e.target.value)} /></label>
                  </div>
                ) : (
                  <p className="text-[14px] font-medium text-[#17113d]">{formatDate(startDate, dateFormat)}{!singleDay && ` – ${formatDate(endDate, dateFormat)}`}</p>
                )}
              </div>

              {/* Duration */}
              {startDate && (
                <div className="lv-duration">
                  {isPermission ? (
                    <div className="flex flex-wrap items-center gap-3">
                      {editable ? (
                        <>
                          <label className="block"><span className="block text-[11px] text-[#9a9aa8] mb-1">Start</span>
                            <TimeInput value={startTime} onChange={setStartTime} className={`${ctl} !w-[130px] pr-7`} /></label>
                          {applyWith === 'range' ? (
                            <label className="block"><span className="block text-[11px] text-[#9a9aa8] mb-1">End</span>
                              <TimeInput value={endTime} onChange={setEndTime} assumePm invalid={endBeforeStart} className={`${ctl} !w-[130px] pr-7`} /></label>
                          ) : (
                            <label className="block"><span className="block text-[11px] text-[#9a9aa8] mb-1">Hours</span>
                              <input type="number" min="0.25" step="0.25" value={totalHours} onChange={e => setTotalHours(e.target.value)} className={`${ctl} !w-[110px]`} /></label>
                          )}
                        </>
                      ) : (
                        <span className="text-[13.5px] text-[#17113d]">{formatTime(startTime, timeFormat)} – {formatTime(endTime, timeFormat)}</span>
                      )}
                      <span className="ml-auto text-right">
                        <span className="block text-[11px] text-[#9a9aa8]">Total</span>
                        <span className="block text-[18px] font-semibold text-[#17113d] tabular-nums">{permHours > 0 ? hoursLabel(permHours).replace(' Hr(s)', ' hrs') : '—'}</span>
                      </span>
                      {(startTime && (endTime || effectiveEndTime)) && (
                        <span className="basis-full block h-1.5 rounded-full bg-[#eef0f4] relative mt-1">
                          <span className="absolute inset-y-0 rounded-full bg-[#2f6fc0]" style={barStyle(startTime, effectiveEndTime || endTime)} />
                        </span>
                      )}
                    </div>
                  ) : (
                    <>
                      {editable && singleDay && breakdown?.workingDays > 0 && (
                        <div className="flex flex-wrap items-center gap-3 mb-3">
                          <span className="text-[12.5px] text-[#4a4a5a]">How much of the day?</span>
                          <div className="inline-flex rounded-xl bg-[#f1f1f6] p-1">
                            {[['full', 'Full day'], ['first_half', '1st half'], ['second_half', '2nd half']].map(([v, t]) => {
                              const on = v === 'full' ? !isHalfDay : isHalfDay && halfDayType === v;
                              return <button type="button" key={v} onClick={() => { if (v === 'full') setIsHalfDay(false); else { setIsHalfDay(true); setHalfDayType(v); } }}
                                className={`h-8 px-3 rounded-lg text-[12.5px] font-medium ${on ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b]'}`}>{t}</button>;
                            })}
                          </div>
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1.5">
                        {(breakdown?.days || []).map(d => {
                          const away = d.counts && team ? (team.days.find(x => x.date === d.date)?.people || []) : [];
                          const heavy = team && team.teamSize > 0 && away.length / team.teamSize >= 0.3;
                          const base = d.counts ? 'Counts as leave' : (d.label || (d.kind === 'weekend' ? 'Weekend' : 'Not a working day'));
                          return (
                          <span key={d.date} title={away.length ? `${base} · Away: ${away.map(p => p.firstName).join(', ')}` : base}
                            className={`lv-day ${d.counts ? 'is-on' : 'is-off'} ${away.length ? (heavy ? 'has-clash' : 'has-away') : ''}`}>
                            {away.length > 0 && <span className="lv-away">{away.length}</span>}
                            <span className="text-[10px] font-semibold uppercase">{String(d.weekday).slice(0, 3)}</span>
                            <span className="text-[14px] font-semibold leading-none">{Number(String(d.date).slice(8, 10))}</span>
                            <span className="text-[9.5px]">{d.counts ? (isHalfDay ? '½ day' : '1 day') : (d.kind === 'weekend' ? 'Off' : 'Holiday')}</span>
                          </span>
                          );
                        })}
                        {!breakdown && <span className="text-[12.5px] text-[#9a9aa8]">Working out those days…</span>}
                      </div>
                      {team && team.teamSize > 0 && breakdown?.workingDays > 0 && (() => {
                        const working = (breakdown.days || []).filter(d => d.counts).map(d => d.date);
                        const busiest = (team.days || []).filter(x => working.includes(x.date)).sort((a, b) => b.away - a.away)[0];
                        if (!busiest) return <p className="lv-team is-clear"><CheckCircle2 size={14} /> No one else in {team.department} is away on these days.</p>;
                        const heavy = busiest.away / team.teamSize >= 0.3;
                        const when = new Date(`${busiest.date}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
                        return (
                          <p className={`lv-team ${heavy ? 'is-clash' : 'is-some'}`}>
                            <span className="lv-faces">{busiest.people.slice(0, 4).map(p => (
                              <span key={p._id} className="lv-face" title={`${p.firstName} ${p.lastName || ''}`}>{(p.firstName?.[0] || '') + (p.lastName?.[0] || '')}</span>
                            ))}</span>
                            <span><b>{busiest.away} of {team.teamSize}</b> teammates in {team.department} are away on {when}{heavy ? ' — that is a lot of the team' : ''}.</span>
                          </p>
                        );
                      })()}
                      <p className="text-[12.5px] text-[#4a4a5a] mt-3"><b className="font-semibold text-[#17113d]">{days} day{days === 1 ? '' : 's'}</b> of leave{breakdown && breakdown.days?.length > (breakdown.workingDays || 0) ? ' — weekends and holidays in the range are not counted' : ''}.</p>
                    </>
                  )}
                  {endBeforeStart && <p className="text-[12px] text-[#b84a4a] mt-2">The end time must be after the start time.</p>}
                  {editable && breakdown && breakdown.workingDays === 0 && !isPermission && <p className="text-[12px] text-[#b84a4a] mt-2">Every day in that range is a weekend or a holiday, so there is nothing to book.</p>}
                  {editable && isBackdated && <p className="text-[12px] text-[#a06a0a] mt-2 inline-flex items-start gap-1.5"><AlertTriangle size={13} className="flex-shrink-0 mt-px" /> Past date — recorded in the audit log under your name, and refused if that month's payroll is already finalised.</p>}
                </div>
              )}

              {/* Reason */}
              <div>
                <span className={label}>Reason {editable && <span className="text-[#b84a4a]">*</span>}</span>
                {editable ? (
                  <>
                    <div className="relative">
                      <textarea value={reason} onChange={e => setReason(e.target.value)} required rows={3} minLength={3} maxLength={500}
                        className="bd-textarea w-full px-3.5 py-2.5 text-[13.5px] resize-none" placeholder={isPermission ? 'Why do you need this time?' : 'Why is this leave being taken?'} />
                      <span className="absolute right-3 bottom-2.5 text-[10.5px] text-[#b0b0bc] tabular-nums">{reason.length}/500</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {REASONS.map(r => <button type="button" key={r} onClick={() => setReason(r)} className={`hc-chip !h-7 !text-[12px] ${reason === r ? '!border-[#2a2260] !bg-[#f3f2f9]' : ''}`}>{r}</button>)}
                    </div>
                  </>
                ) : <p className="text-[14px] text-[#17113d]">{reason || '—'}</p>}
              </div>

              {/* Team email */}
              <div>
                <span className={label}>Notify a team email <span className="font-normal text-[#9a9aa8]">(optional)</span></span>
                {editable ? (
                  <div className="relative">
                    <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
                    <input type="email" value={teamEmail} onChange={e => setTeamEmail(e.target.value)} className={`${ctl} pl-9`} placeholder="e.g. team@company.com" />
                  </div>
                ) : <p className="text-[14px] text-[#17113d]">{teamEmail || '—'}</p>}
              </div>

              {leave?.createdAt && <p className="text-[12px] text-[#9a9aa8]">Requested on {formatDate(leave.createdAt, dateFormat)}</p>}
              {status === 'rejected' && leave?.rejectionReason && (
                <p className="text-[13px] text-[#b84a4a] bg-[#fdeeee] rounded-xl px-3.5 py-2.5"><b className="font-semibold">Rejected:</b> {leave.rejectionReason}</p>
              )}
            </div>

            {/* ── What it costs ────────────────────────────────────── */}
            <aside className="lv-side p-6 space-y-4">
              <p className="pro-label">Balance · as on {formatDate(startDate || todayStr, dateFormat)}</p>
              {!employeeId || !leaveType ? (
                <div className="rounded-2xl border border-dashed border-[#d6d4e4] p-5 text-center">
                  <span className="w-11 h-11 mx-auto rounded-xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center"><Info size={18} /></span>
                  <p className="text-[12.5px] text-[#8a8a98] mt-3">Pick {employeeId ? 'a leave type' : 'an employee and a leave type'} to see the balance.</p>
                </div>
              ) : (
                <div className="rounded-2xl bg-white border border-[#ececf2] p-5">
                  <p className="text-[12px] text-[#8a8a98]">Available</p>
                  <p className="text-[32px] font-semibold text-[#17113d] leading-none tabular-nums mt-1">{unlimited ? '∞' : r2(available)} <span className="text-[13px] font-medium text-[#9a9aa8]">{isPermission ? 'hrs' : 'days'}</span></p>
                  {!unlimited && (
                    <div className="lv-meter mt-4"><span className={after < 0 ? 'is-over' : ''} style={{ width: `${Math.max(booking > 0 ? 4 : 0, usePct)}%` }} /></div>
                  )}
                  <div className="mt-4 space-y-2 text-[13px]">
                    <div className="flex justify-between"><span className="text-[#6b6b7b]">This request</span><span className="font-semibold text-[#17113d] tabular-nums">− {r2(booking)}</span></div>
                    <div className="flex justify-between pt-2 border-t border-[#efeff4]"><span className="text-[#6b6b7b]">Left after</span>
                      <span className={`font-bold tabular-nums ${after !== null && after < 0 ? 'text-[#b84a4a]' : 'text-[#2f8f4e]'}`}>{unlimited ? 'No limit' : after}</span></div>
                  </div>
                  {editable && after !== null && after < 0 && <p className="text-[12px] text-[#b84a4a] mt-3 inline-flex items-start gap-1.5"><AlertTriangle size={13} className="flex-shrink-0 mt-px" /> That is more than is available. The request will be refused.</p>}
                  {isPermission && card?.monthlyLimit != null && <p className="text-[12px] text-[#8a8a98] mt-3">Capped at {card.monthlyLimit} hours a month; does not carry forward.</p>}
                </div>
              )}
              {editable && (
                <ul className="text-[12px] text-[#6b6b7b] space-y-1.5">
                  <li className="flex gap-2"><CheckCircle2 size={13} className="text-[#2f8f4e] flex-shrink-0 mt-px" /> Your manager is notified straight away.</li>
                  <li className="flex gap-2"><CheckCircle2 size={13} className="text-[#2f8f4e] flex-shrink-0 mt-px" /> You can cancel while it's pending.</li>
                </ul>
              )}
            </aside>
          </div>
        </div>

        {/* ── Footer ─────────────────────────────────────────────────── */}
        <div className="flex items-center gap-2.5 px-6 py-4 border-t border-[#efeff4] bg-[#fafafc] flex-shrink-0">
          {editable ? (
            <>
              <p className="text-[12px] text-[#9a9aa8] mr-auto">{missing ? <span className="inline-flex items-center gap-1.5"><Info size={13} /> {missing}</span> : <span className="text-[#2f8f4e] inline-flex items-center gap-1.5"><CheckCircle2 size={13} /> Ready to send</span>}</p>
              <button type="button" onClick={() => (mode === 'edit' && initialMode === 'view' ? setMode('view') : onClose())} className="pro-btn !h-10">Cancel</button>
              <button type="submit" disabled={saving || !canSubmit} className="pro-btn is-primary !h-10 !px-5 disabled:opacity-50">
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} {saving ? 'Saving…' : submitLabel}
              </button>
            </>
          ) : (
            <>
              {typeof onCancelLeave === 'function' && ['pending', 'approved'].includes(status) && (
                <button type="button" onClick={() => onCancelLeave(leave)} className="pro-btn !h-10 hover:!text-[#b84a4a] hover:!border-[#f1c9c9]">Cancel leave</button>
              )}
              <button type="button" onClick={onClose} className="pro-btn is-primary !h-10 ml-auto">Close</button>
            </>
          )}
        </div>
      </form>
    </div>
    </Portal>
  );
}

/* The window as a proportion of the working day, so a 30-minute permission at
 * 9:30 reads differently from one at 4pm. Clamped to 8:00–20:00, which is the
 * band any of these actually fall in. */
function barStyle(from, to) {
  const m = (t) => { const [h, mm] = String(t || '').split(':').map(Number); return (h || 0) * 60 + (mm || 0); };
  const DAY_START = 8 * 60, DAY_END = 20 * 60, SPAN = DAY_END - DAY_START;
  const a = Math.max(0, Math.min(1, (m(from) - DAY_START) / SPAN));
  const b = Math.max(0, Math.min(1, (m(to) - DAY_START) / SPAN));
  return { left: `${a * 100}%`, width: `${Math.max(2, (b - a) * 100)}%` };
}

function Row({ label, value, tone = 'text-slate-700', bold = false }) {
  return (
    <div className="flex items-center justify-between py-0.5">
      <span className="text-[13px] text-slate-500">{label}</span>
      <span className={`text-[14px] tabular-nums ${tone} ${bold ? 'font-bold' : 'font-medium'}`}>{value}</span>
    </div>
  );
}
