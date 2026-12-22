import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Search } from 'lucide-react';
import api from '../../utils/api';
import { DateField, useFormat } from '../../utils/datetime';
import TimeInput from '../TimeInput';
import RequestShell, { Field, inputClass } from './RequestShell';
import LeavePass, { UndoButton } from './LeavePass';
import { useLeaveInsights, LeaveInsights } from './LeaveInsights';
import { useAuth } from '../../context/AuthContext';

/* Apply Leave, over the day you pressed.
 *
 * The reference shows the remaining balance the moment a type is chosen —
 * "Available Leave 0 Day(s)" — which is the one number that decides whether to
 * carry on. Ours made you file the request and find out from the rejection.
 *
 * Compensatory Off swaps in "Compensated with", the list of worked days that
 * earned the day off. When there are none it says so rather than presenting an
 * empty picker.
 *
 * `mode` picks which door this opened from: 'leave' offers every type,
 * 'compoff' opens straight on Compensatory Off, matching the two separate
 * entries in the Add Request menu. 'permission' opens straight on
 * Permission the same way, for AttendanceContext.jsx's late-check-in flow
 * -- that flow's auto-check-in only succeeds for an actual Permission
 * application, so the type is locked rather than left for the employee to
 * (possibly wrongly) choose.
 *
 * `existing` turns this into an edit of that leave instead of a new one — same
 * form, pre-filled, PUT instead of POST. The leave type is locked once set:
 * routes/leaves.js's PUT /:id refuses to change it (a type change is honestly
 * a different request), so there's nothing to gain from leaving it editable.
 * Only ever passed for a leave the caller already knows is still editable —
 * this component doesn't re-check status, the server does.
 */
const iso = d => d.toLocaleDateString('en-CA');

const DURATIONS = ['Full Day', 'First Half', 'Second Half'];

export default function ApplyLeaveModal({ date, mode = 'leave', existing = null, onClose, onDone }) {
  const fmt = useFormat();
  const [types, setTypes] = useState([]);
  const [typeQuery, setTypeQuery] = useState('');
  const [type, setType] = useState(existing?.leaveType || '');
  const [balances, setBalances] = useState(null);
  const [from, setFrom] = useState(existing ? String(existing.startDate).slice(0, 10) : (date || iso(new Date())));
  const [to, setTo] = useState(existing ? String(existing.endDate).slice(0, 10) : (date || iso(new Date())));
  const [teamEmail, setTeamEmail] = useState(existing?.teamEmail || '');
  const [reason, setReason] = useState(existing?.reason || '');
  const [durations, setDurations] = useState(() => {
    if (!existing?.isHalfDay) return {};
    const d = String(existing.startDate).slice(0, 10);
    return { [d]: existing.halfDayType === 'second_half' ? 'Second Half' : 'First Half' };
  });
  const [startTime, setStartTime] = useState(existing?.startTime || '');
  const [endTime, setEndTime] = useState(existing?.endTime || '');
  const [compDays, setCompDays] = useState(null);   // null = not loaded
  const [compWith, setCompWith] = useState('');
  const [saving, setSaving] = useState(false);
  const [permAvail, setPermAvail] = useState(null);  // hours remaining for the selected month
  const { user } = useAuth();
  // After a new request goes through, the dialog becomes its boarding pass.
  const [sent, setSent] = useState(null);           // { created, pass }
  const [undoing, setUndoing] = useState(false);
  // Longer-break and team-overlap tips (not for Permission: a few hours is not "away").
  const insights = useLeaveInsights(from, to, !!type && !/permission/i.test(type));

  useEffect(() => {
    api.get('/leave-types').then(r => {
      const list = r.data.data || [];
      setTypes(list);
      if (mode === 'compoff') {
        const c = list.find(t => /comp/i.test(t.code) || /compensat/i.test(t.name));
        if (c) setType(c.code);
      }
      if (mode === 'permission') {
        // The late-check-in flow (AttendanceContext.jsx) only ever reads
        // back a Permission application's id — if the employee were free
        // to pick a different type here, the leave would be created, but
        // check-in would then reject it as unverified. Locking the type
        // the same way 'compoff' already locks Compensatory Off closes
        // that off at the source.
        const p = list.find(t => /permission/i.test(t.code) || /permission/i.test(t.name));
        if (p) setType(p.code);
      }
    }).catch(() => {});
    api.get('/leaves/balance').then(r => setBalances(r.data.data || null)).catch(() => {});
  }, [mode]);

  const isCompOff = useMemo(
    () => /comp/i.test(type) || /comp/i.test(types.find(t => t.code === type)?.name || ''),
    [type, types]);
  const isPermission = /permission/i.test(type);

  /* Permission is capped per calendar month (not year, like the other
   * types), so its remaining-hours figure has to follow whichever month
   * `from` falls in rather than the single /leaves/balance snapshot taken
   * on mount — applying for a future month must show that month's
   * availability, not the current one's.
   *
   * `cancelled` guards against an older request resolving after a newer
   * one: if `from` changes twice in quick succession, the first request's
   * response must not overwrite the second's once it lands late. It also
   * covers switching away from Permission entirely — the stale flip to
   * `!isPermission` below already clears the value synchronously, but this
   * stops an in-flight Permission request from writing a value back in
   * after that. */
  useEffect(() => {
    if (!isPermission) { setPermAvail(null); return; }
    let cancelled = false;
    const leaveId = existing?._id;
    api.get('/leaves/permission-availability', { params: { date: from, ...(leaveId ? { leaveId } : {}) } })
      .then(r => { if (!cancelled) setPermAvail(r.data.data || null); })
      .catch(() => { if (!cancelled) setPermAvail(null); });
    return () => { cancelled = true; };
  }, [isPermission, from, existing?._id]);

  useEffect(() => {
    if (!isCompOff) { setCompDays(null); return; }
    /* The credits that can actually be spent: approved, not expired, and with
     * days left on them. /comp-off/my already computes `expired` and carries
     * daysEarned/daysUsed, so the filter lives here rather than in a new
     * endpoint that would duplicate the same rule. */
    api.get('/comp-off/my')
      .then(r => setCompDays((r.data.data || []).filter(
        c => c.status === 'approved' && !c.expired &&
             (parseFloat(c.daysEarned) - parseFloat(c.daysUsed)) > 0)))
      .catch(() => setCompDays([]));
  }, [isCompOff]);

  useEffect(() => { if (to < from) setTo(from); }, [from]);

  /* Which days in the range actually cost leave, decided by the server.
   *
   * This used to walk the calendar in the browser and charge for every date it
   * passed, so Friday-to-Tuesday read as five days when only three are working
   * ones — and the balance warning underneath quoted that same wrong number.
   * Weekends come from weekend_rules, holidays from the holidays table, and
   * either can be overridden per date (an exception working day is a Saturday
   * that does count); none of that is knowable here. GET /leaves/day-breakdown
   * is the same endpoint the admin-side LeaveRequestDialog already asks, and
   * its workingDays comes from countWorkingDays() — the very function POST
   * /leaves will use to store total_days, so what is shown and what is
   * charged cannot drift. */
  const [breakdown, setBreakdown] = useState(null);
  const [breakdownFailed, setBreakdownFailed] = useState(false);

  useEffect(() => {
    if (isPermission || !from || !to) { setBreakdown(null); setBreakdownFailed(false); return; }
    let live = true;
    setBreakdownFailed(false);
    api.get(`/leaves/day-breakdown?startDate=${from}&endDate=${to}`)
      .then(r => { if (live) setBreakdown(r.data.data); })
      .catch(() => { if (live) { setBreakdown(null); setBreakdownFailed(true); } });
    return () => { live = false; };
  }, [isPermission, from, to]);

  const dayRows = breakdown?.days || [];
  // Only these can carry a duration or be charged for.
  const days = useMemo(() => dayRows.filter(d => d.counts).map(d => d.date), [dayRows]);

  /* A half day is only offered on a single working day, so the total is the
   * server's working-day count unless that one day was halved. */
  const isHalf = days.length === 1 && (durations[days[0]] || 'Full Day') !== 'Full Day';
  const totalDays = isHalf ? 0.5 : (breakdown?.workingDays ?? 0);

  const shownTypes = types.filter(t =>
    !typeQuery.trim() || t.name.toLowerCase().includes(typeQuery.trim().toLowerCase()));

  const available = useMemo(() => {
    if (!type || !balances) return null;
    const row = (Array.isArray(balances) ? balances : balances.balances || [])
      .find(b => b.code === type || b.leaveType === type || b.type === type);
    if (!row) return null;
    return row.available ?? row.remaining ?? row.balance ?? null;
  }, [type, balances]);

  const submit = async () => {
    if (!type) return toast.error('Choose a leave type');
    /* Permission is hours inside one day, so it has no working-day list to
       check — the time fields below are its validation. */
    if (!isPermission && !days.length) {
      return toast.error(breakdown
        ? 'That range has no working days — it is all weekends or holidays.'
        : 'Still checking which days are working days. Try again in a moment.');
    }
    if (isPermission && (!startTime || !endTime)) {
      return toast.error('Permission needs a start and end time');
    }
    if (isCompOff && compDays?.length && !compWith) {
      return toast.error('Choose the worked day this is compensated with');
    }
    setSaving(true);
    try {
      const half = isHalf;
      const common = {
        startDate: from,
        endDate: to,
        reason: reason.trim(),
        teamEmail: teamEmail.trim() || undefined,
        isHalfDay: half,
        halfDayType: half
          ? ((durations[days[0]] === 'First Half') ? 'first_half' : 'second_half')
          : null,
        ...(isPermission ? { startTime, endTime } : {}),
        ...(isCompOff && compWith ? { compensatedWith: compWith } : {}),
      };
      let created = null;
      if (existing) {
        // Type is locked and never sent — the server refuses a type change
        // outright, and there's nothing here for it to disagree with anyway.
        await api.put(`/leaves/${existing._id}`, common);
        toast.success('Request updated');
      } else {
        const r = await api.post('/leaves', { leaveType: type, ...common });
        created = r.data?.data || null;
        /* Show the boarding pass instead of a toast. onDone still runs — when
           the pass is closed (Done, ✕, Escape) — so every caller, including
           the late-check-in flow, gets exactly what it got before. */
        const minutes = isPermission
          ? (([h1, m1], [h2, m2]) => (h2 * 60 + m2) - (h1 * 60 + m1))(startTime.split(':').map(Number), endTime.split(':').map(Number))
          : 0;
        setSent({
          created,
          pass: {
            typeCode: type,
            typeName: types.find(t => t.code === type)?.name || type,
            from, to: isPermission ? from : to,
            days: totalDays, half: isHalf,
            isPermission, startTime, endTime, minutes,
            balanceLeft: isPermission
              ? (permAvail ? permAvail.available - minutes / 60 : null)
              : (available !== null ? available - totalDays : null),
            balanceUnit: isPermission ? 'hours' : 'days',
          },
        });
        return;
      }
      // Callers that don't care (every existing one) simply ignore this —
      // onDone() was always called with no arguments before, so this is
      // additive. The late-check-in flow (AttendanceContext.jsx) is the one
      // caller that reads it, to confirm a real Permission application now
      // exists before it will complete check-in.
      onDone(created);
    } catch (err) {
      toast.error(err.response?.data?.message || `Could not ${existing ? 'update' : 'apply'} that leave`);
    } finally { setSaving(false); }
  };

  if (sent) {
    const finish = () => onDone(sent.created);
    const createdId = sent.created?._id || sent.created?.id;
    // Offered only when the organisation's cancellation policy allows it (the
    // server says so on the created row), and never in the late-check-in flow,
    // which checks in on the strength of this Permission.
    const canUndo = !!createdId && sent.created?.cancellable === true && mode !== 'permission';
    const undo = async () => {
      setUndoing(true);
      try {
        await api.put(`/leaves/${createdId}/cancel`, { reason: 'Withdrawn straight after applying (undo)' });
        toast.success('Request withdrawn');
        onDone(null);
      } catch (err) {
        toast.error(err.response?.data?.message || 'Could not withdraw that request');
        setUndoing(false);
      }
    };
    return (
      <RequestShell title="Request sent" onClose={finish}
        footer={<>
          {canUndo && <UndoButton undoing={undoing} onUndo={undo} />}
          <button onClick={finish} disabled={undoing}
            className="h-10 px-6 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] disabled:opacity-50">
            Done
          </button>
        </>}>
        <LeavePass pass={sent.pass} user={user} ins={insights} />
      </RequestShell>
    );
  }

  return (
    <RequestShell
      title={existing ? 'Edit Leave' : (mode === 'compoff' ? 'Apply Compensatory Off' : mode === 'permission' ? 'Apply Permission' : 'Apply Leave')}
      submitLabel={existing ? 'Save Changes' : 'Submit'}
      onClose={onClose} onSubmit={submit} submitting={saving}>
      <div className="space-y-4 max-w-2xl">
        <Field label="Leave type" required>
          {/* The reference puts a search inside the dropdown; with a handful of
              types it only earns its place once the list grows, so it appears
              above the select rather than inside it. */}
          {types.length > 6 && (
            <div className="relative mb-2">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className={`${inputClass} pl-8`} placeholder="Search"
                value={typeQuery} onChange={e => setTypeQuery(e.target.value)} />
            </div>
          )}
          <select className={inputClass} value={type} onChange={e => setType(e.target.value)}
            disabled={mode === 'compoff' || mode === 'permission' || !!existing}>
            <option value="">Select</option>
            {shownTypes.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}
          </select>
          {type && isPermission && (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#f4f4f8] px-2.5 py-0.5 text-[12.5px] text-slate-600">
              Available permission
              <span className="font-semibold text-[#2a2260]">
                {permAvail === null ? '—' : `${permAvail.available} hours`}
              </span>
            </p>
          )}
          {type && !isPermission && (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#f4f4f8] px-2.5 py-0.5 text-[12.5px] text-slate-600">
              Available leave
              <span className="font-semibold text-[#2a2260]">
                {available === null ? '—' : `${available} day(s)`}
              </span>
            </p>
          )}
        </Field>

        <Field label="Date" required>
          <div className="grid grid-cols-2 gap-3">
            <DateField value={from} onChange={setFrom} />
            <DateField value={to} onChange={setTo} min={from} />
          </div>
          {!isPermission && <LeaveInsights ins={insights} />}
        </Field>

        {isPermission && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="From" required><TimeInput value={startTime} onChange={setStartTime} className={`${inputClass} pr-8`} placeholder="e.g. 9:30 AM" /></Field>
            <Field label="To" required><TimeInput value={endTime} onChange={setEndTime} assumePm after={startTime} className={`${inputClass} pr-8`} placeholder="e.g. 11:00 AM" invalid={!!(startTime && endTime && endTime <= startTime)} /></Field>
          </div>
        )}
        {/* the length of the permission, worked out as the times are set */}
        {isPermission && startTime && endTime && (() => {
          const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
          const d = mins(endTime) - mins(startTime);
          if (d <= 0) return <p className="-mt-2 text-[12.5px] text-rose-600">End time must be after the start time.</p>;
          const left = permAvail ? permAvail.available - d / 60 : null;
          return (
            <p className="-mt-2 flex flex-wrap items-center gap-x-2 text-[12.5px] text-slate-600">
              <span className="inline-flex items-center rounded-full bg-[#f1eefd] px-2.5 py-0.5 font-semibold text-[#4b3ca8]">
                Duration {Math.floor(d / 60)}h {String(d % 60).padStart(2, '0')}m
              </span>
              {left !== null && (left >= 0
                ? <span>{Math.round(left * 100) / 100} h of permission left after this</span>
                : <span className="text-amber-700">More than the {permAvail.available} h available this month</span>)}
            </p>
          );
        })()}

        {isCompOff && (
          <Field label="Compensated with" required>
            {compDays === null ? (
              <p className="text-[14px] text-slate-400">Loading…</p>
            ) : compDays.length === 0 ? (
              /* The reference's exact wording, because it is the right message:
                 there is nothing to pick, and saying so beats an empty select. */
              <p className="text-[14px] text-slate-600 border border-slate-200 rounded-lg px-3 py-2.5">
                There are no valid compensatory work days to list here
              </p>
            ) : (
              <select className={inputClass} value={compWith} onChange={e => setCompWith(e.target.value)}>
                <option value="">Select</option>
                {compDays.map(c => (
                  <option key={c._id} value={c._id}>
                    {fmt.date(c.workedDate)} · {(parseFloat(c.daysEarned) - parseFloat(c.daysUsed))} day(s) left
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}

        {!isPermission && (
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-[14px]">
              <tbody>
                {dayRows.map(row => (
                  <tr key={row.date}
                    className={`border-b border-slate-100 last:border-0 ${row.counts ? '' : 'bg-slate-50/70'}`}>
                    <td className={`px-3 py-2 whitespace-nowrap ${row.counts ? 'text-slate-800' : 'text-slate-400'}`}>
                      {row.weekday} {fmt.date(row.date)}
                    </td>
                    <td className="px-3 py-2 w-[180px]">
                      {row.counts ? (
                        <select className={inputClass} value={durations[row.date] || 'Full Day'}
                          disabled={days.length > 1}
                          title={days.length > 1 ? 'Half days apply to a single-day request' : undefined}
                          onChange={e => setDurations(x => ({ ...x, [row.date]: e.target.value }))}>
                          {DURATIONS.map(o => <option key={o} value={o}>{o}</option>)}
                        </select>
                      ) : (
                        /* Named, not just greyed — "Weekend" and "Diwali" are
                           different reasons for the same zero. */
                        <span className="text-[13px] text-slate-500">
                          {row.label || (row.kind === 'weekend' ? 'Weekend' : 'Not a working day')}
                        </span>
                      )}
                    </td>
                    <td className={`px-3 py-2 w-[120px] ${row.counts ? 'text-slate-600' : 'text-slate-400'}`}>
                      {row.counts ? `${isHalf ? 0.5 : 1} Day(s)` : '—'}
                    </td>
                  </tr>
                ))}
                {!dayRows.length && (
                  <tr className="border-b border-slate-100 last:border-0">
                    <td className="px-3 py-3 text-slate-400" colSpan={3}>
                      {breakdownFailed
                        ? 'Could not work out which of these days are working days. Check your connection and try again.'
                        : 'Checking which days are working days…'}
                    </td>
                  </tr>
                )}
                <tr className="bg-slate-50">
                  <td className="px-3 py-2.5 font-medium text-slate-700">Total</td>
                  <td className="px-3 py-2.5 text-right font-medium text-slate-800" colSpan={2}>
                    {totalDays} Day(s)
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        <Field label="Team Email ID"
          hint="Copied on the notification, so your team knows you are away.">
          <input className={inputClass} value={teamEmail} onChange={e => setTeamEmail(e.target.value)} placeholder="team@company.com" />
        </Field>

        <Field label="Reason for leave">
          <textarea className={`${inputClass} h-20 resize-none`} value={reason} placeholder="A short note for your approver (optional)"
            onChange={e => setReason(e.target.value)} />
        </Field>

        {available !== null && totalDays > available && !isPermission && (
          <p className="text-[13.5px] text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
            This is {totalDays} day(s) against a balance of {available}. It may be refused or fall to
            unpaid leave.
          </p>
        )}
      </div>
    </RequestShell>
  );
}
