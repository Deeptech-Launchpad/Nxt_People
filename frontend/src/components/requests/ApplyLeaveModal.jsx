import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { X, Sun, Star, ClipboardList, KeyRound, HeartPulse, Briefcase, CalendarDays, Clock, Users, Check, ArrowRight, AlertTriangle, Mail, Circle } from 'lucide-react';
import { createPortal } from 'react-dom';
import api from '../../utils/api';
import { DateField, useFormat } from '../../utils/datetime';
import TimeInput from '../TimeInput';
import { inputClass } from './RequestShell';
import { undoToast } from '../UndoToast';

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
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

const DURATIONS = ['Full Day', 'First Half', 'Second Half'];

/* Module scope on purpose: defined inside the component it would be a new
 * type every render and the reason box would lose focus on each keystroke. */
const Step = ({ n, title, required, done, hint, children }) => (
  <div>
    <p className="flex items-center gap-2 text-[12.5px] font-semibold text-[#17113d] mb-2">
      <span className={`w-5 h-5 rounded-full text-[11px] flex items-center justify-center transition-colors ${done ? 'bg-[#2f8f4e] text-white' : 'bg-[#2a2260] text-white'}`}>
        {done ? <Check size={11} strokeWidth={3} /> : n}
      </span>
      {title}
      {required && <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-px rounded-md bg-[#fdecec] text-[#c43b3b]">Required</span>}
      {hint && <span className="ml-auto text-[11px] font-normal text-[#9a9aa8]">{hint}</span>}
    </p>
    {children}
  </div>
);

/* One or more addresses, comma separated. */
const EMAIL_RE = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
const emailsValid = (v) => {
  const parts = String(v || '').split(',').map(x => x.trim()).filter(Boolean);
  return parts.length > 0 && parts.every(x => EMAIL_RE.test(x));
};
const LAST_TEAM_KEY = 'nx-last-team-email';

export default function ApplyLeaveModal({ date, mode = 'leave', existing = null, preferOptional = false, onClose, onDone }) {
  const fmt = useFormat();
  const [types, setTypes] = useState([]);
  const [typeQuery, setTypeQuery] = useState('');
  const [type, setType] = useState(existing?.leaveType || '');
  const [balances, setBalances] = useState(null);
  const [from, setFrom] = useState(existing ? String(existing.startDate).slice(0, 10) : (date || iso(new Date())));
  const [to, setTo] = useState(existing ? String(existing.endDate).slice(0, 10) : (date || iso(new Date())));
  const [teamEmail, setTeamEmail] = useState(() => {
    if (existing?.teamEmail) return existing.teamEmail;
    try { return localStorage.getItem(LAST_TEAM_KEY) || ''; } catch { return ''; }   // remembered from last time
  });
  const [tried, setTried] = useState(false);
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

  useEffect(() => {
    api.get('/leave-types').then(r => {
      const list = r.data.data || [];
      setTypes(list);
      if (preferOptional && !existing) {
        // Taking a restricted holiday: pre-select the leave type HR set up for it, if there is one.
        const o = list.find(t => /optional|restricted|floating/i.test(`${t.name} ${t.code}`));
        if (o) setType(o.code);
      }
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

  const days = useMemo(() => {
    const out = [];
    let d = new Date(from + 'T00:00:00');
    const end = new Date(to + 'T00:00:00');
    if (Number.isNaN(d.getTime()) || Number.isNaN(end.getTime()) || end < d) return out;
    let guard = 0;
    while (d <= end && guard++ < 62) { out.push(iso(d)); d = addDays(d, 1); }
    return out;
  }, [from, to]);

  /* Half days count as half. Stated here because the total is what somebody
   * checks against their balance before submitting. */
  const totalDays = days.reduce(
    (n, d) => n + ((durations[d] || 'Full Day') === 'Full Day' ? 1 : 0.5), 0);

  const shownTypes = types.filter(t =>
    !typeQuery.trim() || t.name.toLowerCase().includes(typeQuery.trim().toLowerCase()));

  const available = useMemo(() => {
    if (!type || !balances) return null;
    const row = (Array.isArray(balances) ? balances : balances.balances || [])
      .find(b => b.code === type || b.leaveType === type || b.type === type || (/comp/i.test(b.code) && /comp/i.test(type)));
    if (!row) return null;
    return row.available ?? row.remaining ?? row.balance ?? null;
  }, [type, balances]);

  const submit = async () => {
    if (!type) return toast.error('Choose a leave type');
    if (!days.length) return toast.error('Pick a valid date range');
    if (isPermission && (!startTime || !endTime)) {
      return toast.error('Permission needs a start and end time');
    }
    if (isCompOff && compDays?.length && !compWith) {
      return toast.error('Choose the worked day this is compensated with');
    }
    setTried(true);
    if (!reasonOk) return toast.error('Add a reason for your approver (at least 3 characters)');
    if (!teamOk) return toast.error('Add your team email so they know you are away');
    setSaving(true);
    try {
      const half = days.length === 1 && (durations[days[0]] || 'Full Day') !== 'Full Day';
      const common = {
        startDate: from,
        endDate: to,
        reason: reason.trim(),
        teamEmail: teamEmail.split(',').map(x => x.trim()).filter(Boolean).join(', '),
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
        /* Undo for 10 seconds. Not for Permission: the late check-in flow
           files one here to let you check in, and withdrawing it afterwards
           would leave that check-in without the permission behind it. */
        if (created?._id && !isPermission) {
          const id = created._id;
          undoToast('Leave applied', async () => {
            await api.put(`/leaves/${id}/cancel`, { reason: 'Withdrawn right after applying (undo)' });
            toast.success('Request withdrawn');
            onDone();
          }, { sub: 'Sent to your manager' });
        } else {
          toast.success('Leave applied');
        }
      }
      // Callers that don't care (every existing one) simply ignore this —
      // onDone() was always called with no arguments before, so this is
      // additive. The late-check-in flow (AttendanceContext.jsx) is the one
      // caller that reads it, to confirm a real Permission application now
      // exists before it will complete check-in.
      try { localStorage.setItem(LAST_TEAM_KEY, teamEmail.trim()); } catch { /* private mode */ }
      onDone(created);
    } catch (err) {
      toast.error(err.response?.data?.message || `Could not ${existing ? 'update' : 'apply'} that leave`);
    } finally { setSaving(false); }
  };

  const TYPE_LOOK = {
    casual: { icon: Sun, fg: '#d97a1a', bg: '#fdf1e4' }, sick: { icon: HeartPulse, fg: '#d64545', bg: '#fdecec' },
    earned: { icon: Briefcase, fg: '#2563c9', bg: '#e8f1fd' }, comp_off: { icon: Star, fg: '#1f8f7a', bg: '#e6f6f3' },
    permission: { icon: KeyRound, fg: '#6a48c9', bg: '#f1edfc' }, unpaid: { icon: ClipboardList, fg: '#6b6b7b', bg: '#f1f1f5' },
  };
  const look = (code) => TYPE_LOOK[code] || (/comp/i.test(code) ? TYPE_LOOK.comp_off : TYPE_LOOK.unpaid);
  const balOf = (code) => {
    const norm = (c) => (/comp/i.test(c) ? 'comp' : c);
    const row = (Array.isArray(balances) ? balances : balances?.balances || []).find(b => norm(b.code) === norm(code));
    if (!row) return null;
    if (/permission/i.test(code)) return `${row.available ?? '—'}h this month`;
    return row.available == null ? 'No limit' : `${row.available} left`;
  };
  const selType = types.find(t => t.code === type);
  const single = days.length === 1;
  const dur = durations[days[0]] || 'Full Day';
  const setRange = (f, t) => { setFrom(f); setTo(t || f); };
  const today = new Date();
  const nextMon = (() => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return d; })();
  const QUICK = [
    ['Today', iso(today), iso(today)],
    ['Tomorrow', iso(addDays(today, 1)), iso(addDays(today, 1))],
    ['Next Monday', iso(nextMon), iso(nextMon)],
  ];
  const REASONS = ['Personal work', 'Not feeling well', 'Family function', 'Travel', 'Medical appointment'];
  const reasonOk = reason.trim().length >= 3;
  const teamOk = emailsValid(teamEmail);
  const checks = [
    ['Leave type', !!type],
    ['Dates', days.length > 0 && (!isPermission || (!!startTime && !!endTime))],
    ['Reason', reasonOk],
    ['Team email', teamOk],
  ];
  const ready = checks.every(([, ok]) => ok);
  const fmtDay = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const amountText = isPermission
    ? (startTime && endTime ? `${startTime} – ${endTime}` : 'Pick a time')
    : `${totalDays} day${totalDays === 1 ? '' : 's'}`;
  const after = available != null && !isPermission ? Math.round((available - totalDays) * 100) / 100 : null;
  const over = after != null && after < 0;
  const chip = (on) => `h-7 px-2.5 rounded-full text-[12px] font-medium border transition-all ${on ? 'bg-[#2a2260] border-[#2a2260] text-white' : 'bg-white border-[#e2e2ea] text-[#4a4a5a] hover:border-[#a9a5c4]'}`;

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-[#0e0a26]/50 backdrop-blur-[3px]"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-[860px] max-h-[94vh] flex rounded-3xl overflow-hidden shadow-[0_50px_100px_-30px_rgba(14,10,38,.45)] bg-white"
        style={{ animation: 'hm-rise .35s cubic-bezier(.2,.8,.2,1) both' }}>

        {/* ── Left: three short steps ── */}
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="flex items-center justify-between px-6 pt-5 pb-1">
            <div>
              <h3 className="text-[17px] font-semibold text-[#17113d]">{existing ? 'Edit your leave' : mode === 'compoff' ? 'Take a comp-off' : mode === 'permission' ? 'Take permission' : 'Take time off'}</h3>
            </div>
            <button onClick={onClose} className="md:hidden w-8 h-8 rounded-lg flex items-center justify-center text-[#9a9aa8] hover:bg-[#f4f4f8]"><X size={17} /></button>
          </div>

          <div className="flex-1 overflow-y-auto scrollbar-none px-6 py-3 space-y-4 req-body">
            <Step n={1} title="What kind of leave?">
              <div className="grid grid-cols-2 gap-2">
                {shownTypes.map(t => {
                  const L = look(t.code); const on = type === t.code; const Icon = L.icon;
                  return (
                    <button key={t.code} type="button" disabled={!!existing || mode === 'compoff' || mode === 'permission'} onClick={() => setType(t.code)}
                      className={`flex items-center gap-2.5 text-left rounded-xl px-2.5 py-2 border-[1.5px] transition-all disabled:cursor-not-allowed ${on ? 'border-[#2a2260] bg-[#f7f6fd]' : 'border-[#ececf2] hover:border-[#cfcde0] disabled:opacity-50'}`}>
                      <span className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: L.bg, color: L.fg }}><Icon size={15} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[12.5px] font-semibold text-[#17113d] truncate">{t.name}</span>
                        <span className="block text-[11px] text-[#8a8a98]">{balOf(t.code) || '—'}</span>
                      </span>
                      {on && <span className="w-[18px] h-[18px] rounded-full bg-[#2a2260] text-white flex items-center justify-center flex-shrink-0"><Check size={11} strokeWidth={3} /></span>}
                    </button>
                  );
                })}
              </div>
            </Step>

            <Step n={2} title="When?">
              {!isPermission && (
                <div className="flex flex-wrap gap-1.5 mb-2.5">
                  {QUICK.map(([l, f, t]) => <button key={l} type="button" onClick={() => setRange(f, t)} className={chip(from === f && to === t)}>{l}</button>)}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div><DateField value={from} onChange={setFrom} /></div>
                {!isPermission
                  ? <div><DateField value={to} onChange={setTo} min={from} /></div>
                  : <div className="grid grid-cols-2 gap-2">
                      <div><p className="text-[11.5px] text-[#8a8a98] mb-1">From</p><TimeInput value={startTime} onChange={setStartTime} /></div>
                      <div><p className="text-[11.5px] text-[#8a8a98] mb-1">To</p><TimeInput value={endTime} onChange={setEndTime} assumePm /></div>
                    </div>}
              </div>
              {!isPermission && single && (
                <div className="inline-flex rounded-xl bg-[#f1f1f6] p-1 mt-2">
                  {DURATIONS.map(o => (
                    <button key={o} type="button" onClick={() => setDurations({ [days[0]]: o })}
                      className={`h-7 px-3 rounded-lg text-[12px] font-medium transition-all ${dur === o ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b]'}`}>
                      {o === 'Full Day' ? 'Full day' : o === 'First Half' ? 'Morning off' : 'Afternoon off'}
                    </button>
                  ))}
                </div>
              )}
              {!isPermission && days.length > 1 && (
                <p className="text-[12px] text-[#8a8a98] mt-2.5">{days.length} days · {fmtDay(days[0])} to {fmtDay(days[days.length - 1])}</p>
              )}
              {isCompOff && (
                <div className="mt-3">
                  <p className="text-[11.5px] text-[#8a8a98] mb-1">Compensated with</p>
                  {compDays === null ? <p className="text-[12.5px] text-[#9a9aa8]">Loading…</p>
                    : compDays.length === 0 ? <p className="text-[12.5px] text-[#a06a0a] bg-[#fdf4e3] rounded-xl px-3 py-2">There are no valid compensatory work days to use yet.</p>
                    : <select className={inputClass} value={compWith} onChange={e => setCompWith(e.target.value)}>
                        <option value="">Choose a worked day</option>
                        {compDays.map(c => <option key={c._id} value={c._id}>{fmt.date(c.workedDate)} · {(parseFloat(c.daysEarned) - parseFloat(c.daysUsed))} day(s) left</option>)}
                      </select>}
                </div>
              )}
            </Step>

            <Step n={3} title="Why are you taking it?" required done={reasonOk} hint={`${reason.trim().length}/500`}>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {REASONS.map(r => <button key={r} type="button" onClick={() => setReason(r)} className={chip(reason === r)}>{r}</button>)}
              </div>
              <textarea className={`${inputClass} !h-[56px] resize-none ${tried && !reasonOk ? '!border-[#e48a8a] !bg-[#fff8f8]' : ''}`} value={reason} maxLength={500}
                placeholder="Pick one above, or write a short note for your approver"
                aria-invalid={tried && !reasonOk} aria-describedby="reason-err"
                onChange={e => setReason(e.target.value)} />
              {tried && !reasonOk && <p id="reason-err" className="mt-1.5 text-[11.5px] font-medium text-[#c43b3b] flex items-center gap-1"><AlertTriangle size={12} /> A reason helps your approver decide faster — at least 3 characters.</p>}
            </Step>

            <Step n={4} title="Who should know?" required done={teamOk}>
              <div className="relative">
                <Mail size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8] pointer-events-none" />
                <input className={`${inputClass} !pl-9 ${tried && !teamOk ? '!border-[#e48a8a] !bg-[#fff8f8]' : ''}`} type="text" inputMode="email" autoComplete="email"
                  placeholder="team@altiusnxt.com — separate several with commas" value={teamEmail}
                  aria-invalid={tried && !teamOk} aria-describedby="team-help"
                  onChange={e => setTeamEmail(e.target.value)} />
              </div>
              <p id="team-help" className={`mt-1.5 text-[11.5px] flex items-center gap-1 ${tried && !teamOk ? 'font-medium text-[#c43b3b]' : 'text-[#8a8a98]'}`}>
                {tried && !teamOk ? <><AlertTriangle size={12} /> Enter a valid email, e.g. content-team@altiusnxt.com</> : <><Users size={12} /> Copied on the notification so your team can plan around it. We'll remember it next time.</>}
              </p>
            </Step>
          </div>
          <div className="md:hidden flex justify-end gap-2 px-7 py-4 border-t border-[#efeff4]">
            <button onClick={onClose} className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-[#4a4a5a]">Cancel</button>
            <button onClick={submit} disabled={saving || !type} className="h-10 px-5 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] disabled:opacity-40">{saving ? 'Sending…' : 'Send request'}</button>
          </div>
        </div>

        {/* ── Right: live summary + the one action ── */}
        <aside className="hidden md:flex w-[280px] flex-shrink-0 flex-col p-6 bg-[#f7f7fb] border-l border-[#efeff4] text-[#17113d]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-[.2em] text-[#9a9aa8]">Summary</span>
            <button onClick={onClose} className="w-8 h-8 rounded-lg flex items-center justify-center text-[#9a9aa8] hover:bg-white hover:text-[#17113d]"><X size={17} /></button>
          </div>

          <div className="mt-5">
            <p className="text-[12.5px] text-[#8a8a98]">You're taking</p>
            <p className="text-[32px] font-semibold leading-tight tabular-nums text-[#17113d]">{amountText}</p>
            <p className="text-[13px] text-[#4a4a5a] mt-1 flex items-center gap-1.5 flex-wrap"><CalendarDays size={14} />
              {days.length ? (single ? fmtDay(days[0]) : `${fmtDay(days[0])} → ${fmtDay(days[days.length - 1])}`) : 'Pick dates'}
              {!isPermission && single && dur !== 'Full Day' && <span className="text-[#9a9aa8]">· {dur === 'First Half' ? 'morning' : 'afternoon'}</span>}
            </p>
          </div>

          <div className="mt-5 rounded-2xl bg-white border border-[#ececf2] p-4">
            {selType ? (
              <>
                <p className="text-[13px] font-semibold">{selType.name}</p>
                {available != null && !isPermission ? (
                  <div className="flex items-center gap-3 mt-3">
                    <div className="text-center"><p className="text-[20px] font-semibold tabular-nums">{available}</p><p className="text-[10.5px] text-[#9a9aa8]">now</p></div>
                    <ArrowRight size={16} className="text-[#c4c4cf]" />
                    <div className="text-center"><p className={`text-[20px] font-semibold tabular-nums ${over ? 'text-[#d97a1a]' : 'text-[#2f8f4e]'}`}>{after}</p><p className="text-[10.5px] text-[#9a9aa8]">after</p></div>
                    <p className="text-[11.5px] text-[#9a9aa8] ml-auto text-right leading-snug">days<br />left</p>
                  </div>
                ) : isPermission ? (
                  <p className="text-[12.5px] text-[#4a4a5a] mt-2 flex items-center gap-1.5"><Clock size={13} /> {permAvail ? `${permAvail.available}h left this month` : 'Checking your hours…'}</p>
                ) : <p className="text-[12.5px] text-[#4a4a5a] mt-2">No fixed limit for this type.</p>}
                {over && <p className="text-[11.5px] text-[#a06a0a] mt-3 flex items-start gap-1.5"><AlertTriangle size={13} className="mt-0.5 flex-shrink-0" /> More than your balance — it may be refused or become unpaid.</p>}
              </>
            ) : <p className="text-[12.5px] text-[#8a8a98]">Choose a leave type to see your balance.</p>}
          </div>

          <ul className="mt-4 space-y-1.5" aria-label="Before you send">
            {checks.map(([label, ok]) => (
              <li key={label} className={`flex items-center gap-2 text-[12.5px] transition-colors ${ok ? 'text-[#1f7a3e]' : 'text-[#9a9aa8]'}`}>
                <span className={`w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 ${ok ? 'bg-[#2f8f4e] text-white' : 'border border-[#d6d5e2]'}`}>
                  {ok ? <Check size={10} strokeWidth={3} /> : <Circle size={4} className="fill-[#d6d5e2] text-[#d6d5e2]" />}
                </span>
                {label}
              </li>
            ))}
          </ul>

          <p className="text-[11.5px] text-[#9a9aa8] mt-4 leading-relaxed">Goes to your reporting manager for approval. You'll get a notification when it's decided.</p>

          <div className="mt-auto pt-6 space-y-2">
            <button onClick={submit} disabled={saving || !type} aria-disabled={!ready}
              title={ready ? undefined : `Still needed: ${checks.filter(([, ok]) => !ok).map(([l]) => l).join(', ')}`}
              className={`${ready ? '' : 'opacity-60'} w-full h-11 rounded-xl text-[14px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] disabled:opacity-35 disabled:cursor-not-allowed transition-colors shadow-[0_12px_24px_-14px_rgba(42,34,96,.8)]`}>
              {saving ? 'Sending…' : existing ? 'Save changes' : `Request ${isPermission ? 'permission' : amountText}`}
            </button>
            <button onClick={onClose} className="w-full h-10 rounded-xl text-[13px] font-medium text-[#6b6b7b] hover:bg-white">Cancel</button>
          </div>
        </aside>
      </div>
    </div>,
    document.body
  );
}
