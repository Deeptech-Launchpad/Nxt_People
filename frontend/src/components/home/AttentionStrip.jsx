import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Fingerprint, Clock, Gift, CheckSquare, Hourglass, PartyPopper, LogOut, ArrowRight, X, Minus, BellRing } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { useAttendance } from '../../context/AttendanceContext';
import { isApprover } from '../../utils/roles';

/* ─────────────────────────────────────────────────────────────────────────
 *  "Needs your attention" — the few things this person should act on today,
 *  each with the one button that fixes it. Built only from live data:
 *    • today's punch vs. the shift and the late-mark setting
 *    • a session left open on an earlier day (missed check-out)
 *    • recent working days with no attendance (regularize)
 *    • comp-off about to expire
 *    • requests waiting on you (approvers)
 *    • your own requests still pending
 *    • a holiday in the next few days
 *  Nothing to show → the strip does not render at all.
 * ──────────────────────────────────────────────────────────────────────── */

const ymd = (d) => d.toLocaleDateString('en-CA');
const nice = (s) => new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const toMin = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };

export default function AttentionStrip({ manager = null, popup = false }) {
  // Popup mode: a small floating panel, minimisable to a pill (remembered for the session).
  const [mini, setMini] = useState(() => { try { return sessionStorage.getItem('nx-attn-mini') === '1'; } catch { return false; } });
  const setMiniSaved = (v) => { setMini(v); try { sessionStorage.setItem('nx-attn-mini', v ? '1' : '0'); } catch { /* private mode */ } };
  const navigate = useNavigate();
  const { user } = useAuth();
  const att = useAttendance();
  const [items, setItems] = useState([]);
  // Snoozed alerts: { id: untilTimestamp }. Survives a reload, ends at midnight.
  const [hidden, setHidden] = useState(() => {
    try {
      const all = JSON.parse(localStorage.getItem('nx-attn-snooze') || '{}');
      return Object.fromEntries(Object.entries(all).filter(([, t]) => t > Date.now()));
    } catch { return {}; }
  });
  const approverName = manager ? `${manager.firstName || ''} ${manager.lastName || ''}`.trim() : null;
  const askWho = approverName ? `${approverName} (your manager) will be asked to approve.` : 'Your reporting manager will be asked to approve.';
  const [busy, setBusy] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!user) return;
    let live = true;
    const now = new Date();
    const today = ymd(now);
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const approver = isApprover(user);

    Promise.all([
      api.get(`/attendance/my?month=${now.getMonth()}&year=${now.getFullYear()}`).then(r => r.data).catch(() => null),
      now.getDate() <= 7 ? api.get(`/attendance/my?month=${(now.getMonth() + 11) % 12}&year=${now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear()}`).then(r => r.data).catch(() => null) : null,
      api.get('/settings').then(r => r.data.data).catch(() => null),
      api.get('/comp-off/my').then(r => r.data.data || []).catch(() => []),
      api.get('/leaves/my').then(r => r.data.data || []).catch(() => []),
      approver ? api.get('/approvals/pending').then(r => r.data.data || {}).catch(() => ({})) : null,
      api.get(`/holidays?year=${now.getFullYear()}`).then(r => r.data.data || []).catch(() => []),
      api.get('/pending-actions').then(r => r.data.data || []).catch(() => []),
    ]).then(([cur, prev, settings, comps, leaves, queue, hols, extra]) => {
      if (!live) return;
      const out = [];
      const recs = [...(prev?.data || []), ...(cur?.data || [])];
      const cal = [...(prev?.calendar || []), ...(cur?.calendar || [])];
      const byDate = Object.fromEntries(recs.map(r => [String(r.date).slice(0, 10), r]));
      const isWorking = (d) => (cal.find(c => c.date === d)?.kind || 'working') === 'working';
      const onLeave = (d) => leaves.some(l => ['approved', 'pending'].includes(l.status) && l.leaveType !== 'permission'
        && String(l.startDate).slice(0, 10) <= d && String(l.endDate || l.startDate).slice(0, 10) >= d);

      // 1. A session left open on an earlier day.
      const open = recs.filter(r => String(r.date).slice(0, 10) < today && r.checkIn && !r.checkOut)
        .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
      if (open) {
        const d = String(open.date).slice(0, 10);
        out.push({ id: `open-${d}`, tone: 'red', icon: LogOut, title: `You didn't check out on ${nice(d)}`,
          text: 'Raise a regularization with your real out-time so the day counts correctly.',
          why: "Without a check-out, the day's hours can't be counted.",
          next: `Opens a regularization for that day. ${askWho}`,
          cta: 'Fix it', go: () => navigate('/attendance/regularization', { state: { openNew: true, date: d } }) });
      }

      // 2. Not checked in yet today.
      const startMin = toMin(user?.shift?.start_time) ?? toMin(settings?.workStartTime);
      const lateAfter = settings?.lateAfterMinutes != null ? Number(settings.lateAfterMinutes) : null;
      if (isWorking(today) && !onLeave(today) && !att?.record?.checkIn && startMin != null && nowMin >= startMin && nowMin < (toMin(user?.shift?.end_time) ?? 1080)) {
        const late = lateAfter != null && nowMin > lateAfter;
        out.push({ id: `ci-${today}`, tone: late ? 'red' : 'amber', icon: Fingerprint,
          title: late ? 'You are past the late mark — check in now' : 'You haven\'t checked in yet',
          text: late ? `The late mark was ${String(Math.floor(lateAfter / 60)).padStart(2, '0')}:${String(lateAfter % 60).padStart(2, '0')}. Today will show as late.` : 'Your shift has started.',
          why: 'Without a check-in, today counts as absent.',
          next: 'Checks you in right here, from this page.',
          cta: 'Check in', action: 'checkin' });
      }

      // 3. Working days THIS WEEK (Sun–Sat, the same week the "This week" tile
      //    shows) before today with no attendance. Weekends and holidays come
      //    from the calendar the attendance API returns, so a working Saturday
      //    (only the 1st and 3rd are off here) is still counted.
      const missing = [];
      const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
      for (let i = 1; i <= now.getDay(); i++) {
        const d = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
        if (d < ymd(weekStart)) break;
        const r = byDate[d];
        if (isWorking(d) && !onLeave(d) && (!r || (!r.checkIn && ['absent', undefined, null].includes(r.status)))) missing.push(d);
      }
      if (missing.length) {
        out.push({ id: `miss-${missing[0]}`, tone: 'amber', icon: Clock,
          title: missing.length === 1 ? `${nice(missing[0])}: no check-in recorded` : `${missing.length} working days this week have no check-in`,
          text: missing.length === 1 ? 'Forgot to punch? Regularize it, or apply leave for that day.' : `${missing.map(nice).join(', ')}. Regularize each, or apply leave.`,
          why: 'Until fixed, these days count as absent.',
          next: `Opens a regularization for ${nice(missing[missing.length - 1])}. ${askWho}`,
          cta: 'Regularize', go: () => navigate('/attendance/regularization', { state: { openNew: true, date: missing[missing.length - 1] } }) });
      }

      // 4. Comp-off about to expire.
      const expiring = comps.filter(c => c.status === 'approved' && !c.expired && c.expiresAt && (Number(c.daysEarned) - Number(c.daysUsed || 0)) > 0)
        .map(c => ({ ...c, left: Math.round((new Date(String(c.expiresAt).slice(0, 10) + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000) }))
        .filter(c => c.left <= 30).sort((a, b) => a.left - b.left)[0];
      if (expiring) {
        out.push({ id: `comp-${expiring._id}`, tone: expiring.left <= 7 ? 'red' : 'amber', icon: Gift,
          title: `Comp-off expires in ${expiring.left} day${expiring.left === 1 ? '' : 's'}`,
          text: `Expires on ${nice(String(expiring.expiresAt).slice(0, 10))}. After that it is lost.`,
          next: `Opens the leave form to apply it. ${askWho}`, cta: 'Use it', go: () => navigate('/leave-tracker/requests?apply=1') });
      }

      // 5. Requests waiting on you.
      if (queue) {
        const n = ['leaves', 'regularizations', 'wfhRequests', 'onDuty', 'compOffs']
          .reduce((s, k) => s + (queue[k] || []).filter(x => x.status === 'pending' && x.canAct && String(x.employee?._id) !== String(user?._id)).length, 0);
        if (n) out.push({ id: `appr-${n}`, tone: 'navy', icon: CheckSquare, title: `${n} request${n === 1 ? ' is' : 's are'} waiting for your approval`,
          text: 'People are waiting on your decision.',
          next: 'Opens your approval queue. You can also approve from the bell.', cta: 'Review', go: () => navigate('/team/approvals') });
      }

      // 6. Your own requests still pending.
      const mine = leaves.filter(l => l.status === 'pending').length + comps.filter(c => c.status === 'pending').length;
      if (mine) out.push({ id: `mine-${mine}`, tone: 'soft', icon: Hourglass, title: `${mine} of your request${mine === 1 ? ' is' : 's are'} awaiting approval`,
        text: 'See who has it now and how long it has waited.', cta: 'Track', go: () => navigate('/requests') });

      // 7. A holiday coming up.
      const soon = hols.map(h => ({ ...h, d: String(h.date).slice(0, 10) })).filter(h => h.d > today)
        .map(h => ({ ...h, left: Math.round((new Date(h.d + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000) }))
        .filter(h => h.left <= 5).sort((a, b) => a.left - b.left)[0];
      if (soon) out.push({ id: `hol-${soon.d}`, tone: 'green', icon: PartyPopper, title: `${soon.name} ${soon.left === 1 ? 'is tomorrow' : `in ${soon.left} days`}`,
        text: `${nice(soon.d)} — office closed. Plan around it.`, next: 'Opens the holiday list.', cta: 'Holidays', go: () => navigate('/leave-tracker/holidays') });

      // 8. Newer modules: overtime, swaps, data requests, due dates, night safety.
      (extra || []).forEach(x => out.push({ id: x.id, tone: x.tone, icon: x.tone === 'red' ? AlertTriangle : CheckSquare,
        title: x.title, text: x.text, cta: x.cta, go: () => navigate(x.link) }));

      setItems(out);
    });
    return () => { live = false; };
  }, [user?._id, att?.record?.checkIn, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const TONE = {
    red:   { bar: '#d64545', bg: '#fdecec', fg: '#b83a3a', btn: 'bg-[#c43b3b] hover:bg-[#a83030] text-white' },
    amber: { bar: '#e3a21a', bg: '#fdf4e3', fg: '#a06a0a', btn: 'bg-[#2a2260] hover:bg-[#1f184d] text-white' },
    navy:  { bar: '#2a2260', bg: '#ecebf6', fg: '#2a2260', btn: 'bg-[#2a2260] hover:bg-[#1f184d] text-white' },
    soft:  { bar: '#7a74a0', bg: '#f1f1f7', fg: '#4f4880', btn: 'bg-white border border-[#e2e2ea] text-[#2a2260] hover:bg-[#f4f4f8]' },
    green: { bar: '#2f8f4e', bg: '#e8f5ec', fg: '#2f8f4e', btn: 'bg-white border border-[#e2e2ea] text-[#2a2260] hover:bg-[#f4f4f8]' },
  };

  const visible = items.filter(i => !(hidden[i.id] > Date.now()));
  if (!visible.length) return null;

  const save = (next) => { setHidden(next); try { localStorage.setItem('nx-attn-snooze', JSON.stringify(next)); } catch (_) { /* private mode */ } };
  const dismiss = (it) => {
    const midnight = new Date(); midnight.setHours(24, 0, 0, 0);
    const before = hidden;
    save({ ...hidden, [it.id]: midnight.getTime() });
    toast((t) => (
      <span className="flex items-center gap-3 text-[13px]">
        Hidden until tomorrow.
        <button onClick={() => { save(before); toast.dismiss(t.id); }} className="font-semibold text-[#2a2260] underline underline-offset-2">Undo</button>
      </span>
    ), { duration: 5000 });
  };
  const run = async (it) => {
    if (it.action === 'checkin') {
      setBusy(it.id);
      try { await att.checkIn(); setTick(t => t + 1); } catch (_) {} finally { setBusy(null); }
    } else it.go?.();
  };

  /* Popup: one slim row per item — icon, one-line title, small action. The
   * explanation lives in the tooltip so the popup stays tiny. */
  const compact = (
    <div className="attn-mini-list">
      {visible.map((it, i) => {
        const T = TONE[it.tone] || TONE.soft;
        return (
          <div key={it.id} className="attn-mini" style={{ '--bar': T.bar, '--bg': T.bg, '--fg': T.fg, animationDelay: `${700 + i * 80}ms` }}
            title={[it.text, it.why, it.next].filter(Boolean).join(' ')}>
            <span className="attn-mini-ico">{it.tone === 'red' ? <AlertTriangle size={13} /> : <it.icon size={13} />}</span>
            <span className="attn-mini-t">{it.title}</span>
            <button onClick={() => run(it)} disabled={busy === it.id} className={`attn-mini-go ${it.tone === 'red' ? 'is-red' : ''}`}>
              {busy === it.id ? <span className="w-2.5 h-2.5 border-2 border-white/40 border-t-white rounded-full animate-spin" /> : it.cta}
            </button>
            <button onClick={() => dismiss(it)} className="attn-mini-x" title="Hide until tomorrow" aria-label={`Hide "${it.title}" until tomorrow`}><X size={11} /></button>
          </div>
        );
      })}
    </div>
  );

  const list = (
      <div className={popup ? "attn-pop-list" : "grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-3"}>
        {visible.map((it, i) => {
          const T = TONE[it.tone] || TONE.soft;
          return (
            <div key={it.id} className="attn-card relative bg-white rounded-2xl border border-[#ececf2] shadow-[0_14px_30px_-24px_rgba(23,17,61,.45)] overflow-hidden flex"
              style={{ animationDelay: `${i * 70}ms` }}>
              <span className="w-1 flex-shrink-0" style={{ background: T.bar }} />
              <div className="flex-1 min-w-0 p-4 flex gap-3">
                <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: T.bg, color: T.fg }}>
                  {it.tone === 'red' ? <AlertTriangle size={18} /> : <it.icon size={18} />}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-[13.5px] font-semibold text-[#17113d] leading-snug">{it.title}</p>
                  <p className="text-[12px] text-[#6b6b7b] mt-0.5 leading-snug">{it.text}{it.why ? <span className="text-[#a06a0a]"> {it.why}</span> : null}</p>
                  {it.next && <p className="text-[11.5px] text-[#8a8a98] mt-1 leading-snug">{it.next}</p>}
                  <button onClick={() => run(it)} disabled={busy === it.id}
                    className={`mt-2.5 h-8 px-3 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60 ${T.btn}`}>
                    {busy === it.id ? <span className="w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" /> : null}
                    {it.cta} <ArrowRight size={13} />
                  </button>
                </div>
                <button onClick={() => dismiss(it)} title="Hide until tomorrow" aria-label={`Hide "${it.title}" until tomorrow`} className="w-6 h-6 -mr-1 -mt-1 rounded-md text-[#c4c4cf] hover:text-[#6e6d80] hover:bg-[#f4f4f8] flex items-center justify-center flex-shrink-0"><X size={13} /></button>
              </div>
            </div>
          );
        })}
      </div>
  );

  if (popup) {
    return createPortal(
      mini ? (
        <button onClick={() => setMiniSaved(false)} className="attn-pill" aria-label={`${visible.length} things need your attention — open`}>
          <span className="attn-pill-ico"><BellRing size={15} /></span>
          <span>{visible.length} need{visible.length === 1 ? 's' : ''} attention</span>
        </button>
      ) : (
        <aside className="attn-pop" role="region" aria-label="Needs your attention">
          <div className="attn-pop-head">
            <span className="relative flex w-2.5 h-2.5"><span className="absolute inline-flex h-full w-full rounded-full bg-[#e3a21a] opacity-60 animate-ping" /><span className="relative inline-flex w-2.5 h-2.5 rounded-full bg-[#e3a21a]" /></span>
            <p>Needs your attention</p>
            <span className="attn-pop-count">{visible.length}</span>
            <button onClick={() => setMiniSaved(true)} className="attn-pop-min" title="Minimise" aria-label="Minimise"><Minus size={13} /></button>
          </div>
          {compact}
        </aside>
      ),
      document.body
    );
  }

  return (
    <section className="attn-strip relative">
      <div className="flex items-center gap-2 mb-2.5">
        <span className="relative flex w-2.5 h-2.5"><span className="absolute inline-flex h-full w-full rounded-full bg-[#e3a21a] opacity-60 animate-ping" /><span className="relative inline-flex w-2.5 h-2.5 rounded-full bg-[#e3a21a]" /></span>
        <p className="text-[12px] font-bold uppercase tracking-[.16em] text-[#17113d]">Needs your attention</p>
        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-[#17113d] text-white">{visible.length}</span>
      </div>
      {list}
    </section>
  );
}
