/**
 * AttendanceContext.jsx
 * Global state for check-in/check-out timer persistence across navigation.
 * Timer survives tab switches. On refresh, recalculates from DB check_in timestamp.
 */
import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import api from '../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from './AuthContext';
import { startLocationCapture, capturePosition, getGeoPref, getLastCaptureError, isGeoGranted } from '../utils/geoPermission';
import LateCheckinChoiceModal from '../components/LateCheckinChoiceModal';
import ApplyLeaveModal from '../components/requests/ApplyLeaveModal';
import DaySummaryCard from '../components/DaySummaryCard';
import SelfieCaptureModal from '../components/SelfieCapture';

const AttendanceContext = createContext();

export const useAttendance = () => useContext(AttendanceContext);

const TZ = 'Asia/Kolkata';
const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });

/* Past this, a session is not live — somebody forgot to check out. Ticking on
 * to 26:00:00 states something false and, worse, hides the fact that the day
 * needs regularizing. 18h clears the longest real shift including overtime. */
const STALE_SESSION_HOURS = 18;

export const AttendanceProvider = ({ children }) => {
  const { user } = useAuth();
  const [record, setRecord]           = useState(null);   // today's attendance record
  const [loading, setLoading]         = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [elapsed, setElapsed]         = useState(0);      // seconds elapsed
  // loadError lets consumers (Dashboard, MyAttendance) render a banner
  // when /attendance/today fails — previously the call silently dropped
  // to `record=null` and the UI showed stale state with no signal.
  const [loadError, setLoadError]     = useState(null);
  /* True when the open session is too old to be real — the person forgot to
   * check out. Consumers use it to prompt for regularization instead of
   * showing a clock nobody should trust. */
  const [forgotCheckout, setForgotCheckout] = useState(false);
  const timerRef = useRef(null);
  const currentDateRef = useRef(todayStr());
  // Guards refresh() against overlap — the 30s poll, a focus/visibility
  // resync and a manual action can all land within the same moment, and two
  // in-flight /attendance/today calls racing to setRecord() is worse than
  // just skipping the later one; the next tick asks again anyway.
  const refreshInFlightRef = useRef(false);

  /* ── Employee-only late check-in: Apply Permission ──────────────────────
   * Self-contained here — not exposed through the context value — so the
   * entire feature lives in this one file. `/attendance/checkin` is the sole
   * authority on whether a decision is required (role + General Shift + the
   * 9:45 AM cutoff, see routes/attendance.js); this just reacts to its
   * LATE_CHECKIN_DECISION_REQUIRED response by showing the choice instead of
   * a generic "Check-in failed" toast. */
  const [showLateChoice, setShowLateChoice] = useState(false);
  // Selfie at check-in (only when HR has switched it on). The photo is kept for two
  // minutes so a late-check-in detour does not ask for it twice.
  const [selfieAsk, setSelfieAsk] = useState(null);
  const selfieCache = useRef(null);
  const [showPermissionAfterLateCheckin, setShowPermissionAfterLateCheckin] = useState(false);

  /* ── Start/restart the live timer ─────────────────────────────── */
  /* Takes the whole record and works out both halves itself.
   *
   * It used to take a start time and a base, and every caller decided which
   * start time to pass. Two of them did, one was corrected and the other was
   * not, so re-checking in still counted from the day's arrival on top of the
   * hours already banked: 34 minutes worked, back at the desk, and the clock
   * read 1:07 immediately. Deriving it here means a third caller cannot get it
   * wrong.
   *
   * checkIn is when they arrived and is what lateness is measured from.
   * sessionStartedAt is when the current stretch began — the same instant on a
   * day with one stretch, and the only correct basis on a day with more. */
  const startTimer = useCallback((rec) => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (!rec?.checkIn) return;

    /* Two guards, both against the same failure: a clock counting from a punch
     * that is not today's.
     *
     * The record now carries the day it is about, so a body that arrived from
     * a cache instead of the network is recognisable. This is what employees
     * were hitting — restore the browser the next morning and the timer picked
     * up yesterday's check-in and ran, until a hard refresh. Nobody should
     * have to know that. The date makes the stale body inert. */
    if (rec.date && rec.date !== todayStr()) {
      setElapsed(0);
      setForgotCheckout(false);
      return;
    }

    const from = new Date(rec.sessionStartedAt || rec.checkIn).getTime();
    const baseSeconds = Math.round((parseFloat(rec.workingHours) || 0) * 3600);

    /* And the belt: even a today-dated session stops being credible after
     * STALE_SESSION_HOURS. Freeze it rather than run on, and say why. */
    if (Date.now() - from > STALE_SESSION_HOURS * 3600 * 1000) {
      setElapsed(baseSeconds);
      setForgotCheckout(true);
      return;
    }

    setForgotCheckout(false);
    const tick = () => {
      setElapsed(baseSeconds + Math.max(0, Math.floor((Date.now() - from) / 1000)));
    };
    tick(); // Set immediately to avoid 1s delay
    timerRef.current = setInterval(tick, 1000);
  }, []);

  /* ── Stop the timer ────────────────────────────────────────────── */
  const stopTimer = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  }, []);

  /* ── Load today's record (shared by mount, date rollover, and refocus) ── */
  const refresh = useCallback(() => {
    const token = localStorage.getItem('nxt_token');
    if (!token) {
      stopTimer();
      setRecord(null);
      setElapsed(0);
      setLoading(false);
      return Promise.resolve();
    }
    if (refreshInFlightRef.current) return Promise.resolve();
    refreshInFlightRef.current = true;

    setLoadError(null);
    return api.get('/attendance/today')
      .then(r => {
        const rec = r.data.data;

        /* The day the SERVER answered for, checked against the day the device
         * thinks it is. A response replayed from the browser's cache is the
         * one case where these disagree, and it is the case that had people
         * hard-refreshing every morning. Discard it: the record shown is then
         * "not checked in", which is both true for today and recoverable —
         * pressing Check In goes to the server, which is the real authority. */
        const serverDay = r.data.date || rec?.date;
        if (serverDay && serverDay !== todayStr()) {
          stopTimer();
          setRecord(null);
          setElapsed(0);
          setForgotCheckout(false);
          return;
        }

        setRecord(rec);
        if (rec?.checkIn && !rec?.checkOut) {
          startTimer(rec);
        } else if (rec?.checkOut) {
          // Show total worked hours (static, no live tick)
          setElapsed(Math.round(parseFloat(rec.workingHours || 0) * 3600));
          setForgotCheckout(false);
          stopTimer();
        } else {
          stopTimer();
          setElapsed(0);
          setForgotCheckout(false);
        }
      })
      .catch((err) => {
        stopTimer();
        setRecord(null);
        setElapsed(0);
        setForgotCheckout(false);
        // Surface the failure so consumers can render a "couldn't load
        // today's attendance — try refresh" banner instead of pretending
        // the user simply hasn't checked in.
        setLoadError(err?.response?.data?.message || err?.message || 'Failed to load attendance');
      })
      .finally(() => { setLoading(false); refreshInFlightRef.current = false; });
  }, [startTimer, stopTimer]);

  /* ── Fetch today's record on mount and when user changes ────────── */
  useEffect(() => {
    refresh();
    return () => stopTimer();
  }, [user?._id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Re-sync on date rollover, on regaining focus, AND every 30s while
     visible ───────────────────────────────────────────────────────────
     /attendance/today only ever returns the row for the day it's asked
     about, so a tab left open overnight keeps live-ticking yesterday's
     check-in — a check-in at 10:15 still reads "24:16:28" the next
     morning. Re-syncing on visibilitychange/focus/pageshow catches that,
     which previously only a manual reload could clear.

     The 30s poll below closes a second, same-day gap: this tab's `record`
     otherwise never changes once loaded, short of one of those events — so
     checking in or out from a second device (or having HR/admin act on this
     record) left an already-open tab showing stale status indefinitely.
     Skipped while hidden (nothing to show anyone, and the visibility/focus
     handlers above already resync the moment the tab is shown again). */
  useEffect(() => {
    const resync = () => {
      const today = todayStr();
      if (today !== currentDateRef.current) {
        currentDateRef.current = today;
        stopTimer();
        setRecord(null);
        setElapsed(0);
        setForgotCheckout(false);
      }
      refresh();
    };
    const onVisible = () => { if (document.visibilityState === 'visible') resync(); };

    /* The page being restored, which is the journey people actually described:
     * close the browser, shut down, open it the next day, let it restore the
     * tabs. `persisted` marks a restore from the back/forward cache, where the
     * whole page comes back frozen mid-tick. visibilitychange covers this on
     * desktop Chrome; Safari and iOS restore WITHOUT firing it, so phones were
     * relying on nothing at all. pageshow fires on every one of them. */
    const onPageShow = (e) => { if (e.persisted) resync(); };

    const id = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      resync();
    }, 30000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [refresh, stopTimer]);

  /* ── A request that survives the tab closing right underneath it ─────────
     Check-out is the one punch where the user routinely closes the tab or
     browser within a second or two of seeing "Checked out successfully" —
     they are leaving for the day, not staying to browse. The consent modal
     and GPS fix below can together take several seconds, and an ordinary
     axios/XHR call gets silently aborted the moment the page unloads mid-
     flight: the punch itself is safe (already written before any of this
     starts), but the coordinate PATCH that was on its way never lands, and
     that day's checkout is left with a location label and no coordinates —
     "Office" with no map, no address. fetch's `keepalive` flag is the
     browser's own answer to exactly this: the request is hand off to the
     browser to finish sending even after the page is gone. axios (built on
     XHR here) has no equivalent, so this bypasses it for just this call. */
  /* ── Pending-location-patch persistence ──────────────────────────────
     fetch(..., {keepalive:true}) survives a page navigating away, but not
     the tab/device being killed outright before the GPS fix even resolves
     — there's no request to keep alive yet in that case. This is a cheap,
     separate safety net: the moment we're ABOUT to send a patch, remember
     it here first; clear it the instant the request succeeds. If the app
     is reopened later today with a leftover entry still sitting here, that
     means the browser never got confirmation the last attempt landed —
     try it exactly once more, then drop it regardless (never retry forever;
     a stale entry for a day that's since been checked out or regularized
     has nothing useful left to confirm). */
  const PENDING_PATCH_KEY = 'nxt_pending_location_patch';
  const savePendingPatch = (body) => {
    try { localStorage.setItem(PENDING_PATCH_KEY, JSON.stringify({ ...body, date: todayStr(), ts: Date.now(), uid: user?._id || null })); } catch {}
  };
  const clearPendingPatch = () => { try { localStorage.removeItem(PENDING_PATCH_KEY); } catch {} };

  const keepAliveRequest = (method, path, body) => {
    const token = localStorage.getItem('nxt_token');
    return fetch(`/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      keepalive: true,
    });
  };

  /* ── Additive location log ──────────────────────────────────────────
     Records where the check-in/out happened to the location-history table.
     Fire-and-forget: a failure here must NEVER break the attendance flow. */
  const logLocation = (type, coords, permissionStatus) => {
    keepAliveRequest('POST', '/attendance/location', {
      type,
      latitude:  coords?.latitude  ?? null,
      longitude: coords?.longitude ?? null,
      accuracy:  coords?.accuracy  ?? null,
      location: 'Office',
      permissionStatus,
    }).catch(() => { /* additive — ignore */ });
  };

  /* ── Keep a fix warm all day, not just after check-in ────────────────────
     Check-out used to be where a location most often went missing, because
     it was the one punch that had to acquire a fix cold, in the handful of
     seconds before the person actually left. Check-in has the identical
     problem for the opposite reason — it's the FIRST thing that happens,
     so there is nothing earlier in the day to have already warmed the
     cache. Running this whenever the day isn't already closed out (not
     "only once checked in") covers both: refreshing quietly every couple
     of minutes means capturePositionCached() usually already has something
     on hand the moment either button is clicked, instead of starting the
     whole GPS negotiation from zero at that exact moment. Scoped to
     employees who already chose "Allow Always", OR whose browser has
     already granted geolocation permanently regardless of that choice
     (isGeoGranted) — someone who keeps picking "Allow This Time" still
     gets no popup from a background poll once the browser itself
     remembers the grant, so there is nothing to ask by running it for
     them too. Nobody who has never granted the browser permission at all
     gets asked or polled in the background. */
  useEffect(() => {
    if (record?.checkOut) return;
    let cancelled = false;
    let id;
    (async () => {
      const canWarm = getGeoPref() === 'always' || await isGeoGranted();
      if (cancelled || !canWarm) return;
      const tick = () => {
        capturePosition().then(coords => {
          /* The warm cache exists so the NEXT button press has a fix ready.
           * But if today's punch is still unclassified — the original GPS
           * attempt timed out, failed, or the consent prompt was answered
           * late — there may never BE a next press before the day closes.
           * A background fix landing here is itself worth submitting, not
           * just caching: same patch this is for already protects a
           * confident earlier verdict from being downgraded server-side, so
           * there's no harm in trying again every 90s until it sticks. */
          if (!coords || !record?.checkIn || record?.checkOut || (record?.workMode && record.workMode !== 'unknown') || cancelled) return;
          const patchBody = { type: 'checkin', latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy };
          savePendingPatch(patchBody);
          keepAliveRequest('PATCH', '/attendance/location', patchBody)
            .then(() => { clearPendingPatch(); refresh(); })
            .catch(() => {});
        }).catch(() => {});
      };
      tick();
      id = setInterval(tick, 90000);
    })();
    return () => { cancelled = true; if (id) clearInterval(id); };
  }, [record?.checkIn, record?.checkOut, record?.workMode]);

  /* ── Retry a patch the app never heard back on ───────────────────────
     Runs once per mount. If the tab/device was closed between savePendingPatch
     and the request actually completing, the entry is still here — try it
     once more, for the same employee, same day only (a leftover from
     yesterday has nothing left to confirm), then drop it either way. */
  useEffect(() => {
    if (!user?._id) return;   // wait until we know who is signed in
    let stored;
    try { stored = JSON.parse(localStorage.getItem(PENDING_PATCH_KEY) || 'null'); } catch { stored = null; }
    // Someone else's leftover (shared PC), an old entry with no owner, or a
    // previous day's: never send it under this person's token.
    if (!stored || stored.date !== todayStr() || stored.uid !== user._id) { clearPendingPatch(); return; }
    const { date, ts, uid, ...patchBody } = stored;
    keepAliveRequest('PATCH', '/attendance/location', patchBody)
      .then(() => refresh())
      .catch(() => {})
      .finally(() => clearPendingPatch());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?._id]);

  /* ── Location consent + GPS, entirely off the attendance critical path ──
     Consent is a modal the user may never answer, and awaiting it before
     the punch meant a pending (or invisible, or orphaned) prompt silently
     swallowed the whole check-in/check-out: the request was never sent, the
     button spun forever, and the day was left open — which the nightly cron
     then marked Absent. A browser-level location block was even worse: it
     returned early and refused to record attendance at all, even though the
     backend happily accepts GPS-less punches unless require_gps is set.

     Attendance is still recorded first, unconditionally, exactly as before —
     location is patched on afterwards if and when a fix arrives, and every
     failure here stays silent rather than surfacing as an attendance error.
     The one thing that now runs BEFORE the punch is the consent QUESTION
     itself (never the GPS fix, and never a raw timeout): HR asked that an
     employee who explicitly clicks Deny cannot check in or out. Silence
     (nobody answers the popup) is deliberately NOT treated as a refusal —
     only an actual click is — so this does not reopen the exact hang this
     file's history describes above. */
  const finishLocationCapture = (type, gate) => {
    const { gpsPromise, permissionStatus } = gate;

    /* A search that gets cut off mid-flight — the page closed or navigated
     * away before the browser ever answered success or failure — used to
     * log NOTHING at all, which looked identical to a request that simply
     * never fired. pagehide (not visibilitychange: switching tabs doesn't
     * kill a desktop search, only actually leaving the page does) is the
     * one reliable signal that this specific attempt is never coming back.
     * Firing the log from there, rather than waiting on a promise that will
     * now never settle, is exactly what fetch's keepalive flag exists for. */
    let settled = false;
    const onPageHide = () => {
      if (settled) return;
      settled = true;
      logLocation(type, null, 'interrupted');
    };
    window.addEventListener('pagehide', onPageHide);

    gpsPromise.then(coords => {
      if (settled) return; // already logged as interrupted — don't double-log
      settled = true;
      window.removeEventListener('pagehide', onPageHide);
      /* A failed or refused capture used to log nothing at all, which made
       * every miss look identical — denied, ignored and "GPS just couldn't
       * get a fix" all landed in the same silent gap. Logging the null
       * result too, tagged with the real permissionStatus, is what lets a
       * denial be told apart from a technical failure afterwards. */
      if (!coords) {
        /* permissionStatus alone said "always" or "once" for a failure that
         * was really a dead GPS signal or a timeout — every miss with
         * consent granted looked identical. Appending the browser's own
         * reason (see geoPermission.js) turns that into something a report
         * can actually explain without someone re-running a console test. */
        const reason = (permissionStatus === 'always' || permissionStatus === 'once')
          ? `${permissionStatus}:${getLastCaptureError() || 'unavailable'}`
          : permissionStatus;
        logLocation(type, null, reason);
        return;
      }
      /* accuracy travels with the fix: the server refuses to place a punch
       * whose uncertainty is wider than the fence it is measured against,
       * and it cannot judge that without being told. */
      const patchBody = { type, latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy };
      savePendingPatch(patchBody);
      keepAliveRequest('PATCH', '/attendance/location', patchBody)
        .then(() => { clearPendingPatch(); refresh(); })
        .catch(() => {});
      logLocation(type, coords, permissionStatus);
    }).catch(() => {
      if (!settled) { settled = true; window.removeEventListener('pagehide', onPageHide); }
      /* additive — never breaks the punch */
    });
  };

  // An explicit refusal blocks the punch; anything else (granted, silence,
  // a technical failure once granted) does not. Kept to exactly the two
  // outcomes that mean "this person said no" — a denial typed into our own
  // modal, or the browser itself reporting the site is blocked.
  const isExplicitDenial = (status) => status === 'denied' || status === 'browser_denied';

  const DENIAL_MESSAGE = {
    denied: 'Location access is required to check in/out. Please allow location and try again.',
    browser_denied: 'Location is blocked for this site in your browser. Click the lock icon in the address bar → Location → Allow, then try again.',
  };

  /* ── Check In ─────────────────────────────────────────────────── */
  // `decision` is only ever passed internally, by handlePermissionSubmitted
  // below — only once a real Permission application exists: { action:
  // 'permission', leaveId }. A plain call with no argument behaves exactly
  // as before for every check-in the server doesn't flag.
  const checkIn = async (decision) => {
    setActionLoading(true);
    try {
      const gate = await startLocationCapture();
      if (isExplicitDenial(gate.permissionStatus)) {
        logLocation('checkin', null, gate.permissionStatus);
        toast.error(DENIAL_MESSAGE[gate.permissionStatus]);
        return;
      }

      const body = { location: 'Office', latitude: null, longitude: null };
      let selfie = null;
      if (selfieCache.current && Date.now() - selfieCache.current.at < 120000) selfie = selfieCache.current.data;
      else {
        let cfg = { selfieMode: 'off' };
        try { cfg = (await api.get('/attendance-methods/config')).data.data || cfg; } catch { /* no selfie rule → carry on */ }
        if (cfg.selfieMode !== 'off') {
          const got = await new Promise(resolve => setSelfieAsk({ required: cfg.selfieMode === 'required', resolve }));
          setSelfieAsk(null);
          if (got === undefined) return; // closed without a photo — no check-in
          selfie = got;
          if (got) selfieCache.current = { data: got, at: Date.now() };
        }
      }
      if (selfie) body.selfie = selfie;
      if (decision?.action) {
        body.lateCheckinAction = decision.action;
        if (decision.reason) body.lateReason = decision.reason;
        if (decision.leaveId) body.lateCheckinLeaveId = decision.leaveId;
      }

      const r = await api.post('/attendance/checkin', body);
      const rec = r.data.data;
      setRecord(rec);
      selfieCache.current = null;

      startTimer(rec);
      toast.success(r.data.lateMessage || 'Checked in successfully!');

      finishLocationCapture('checkin', gate);
      return rec;
    } catch (err) {
      const code = err.response?.data?.code;
      // The server is asking for a decision we haven't made yet — show the
      // choice instead of a bare failure toast. No punch was written.
      if (code === 'LATE_CHECKIN_DECISION_REQUIRED') {
        setShowLateChoice(true);
        return;
      }
      toast.error(err.response?.data?.message || 'Check-in failed');
      throw err;
    } finally { setActionLoading(false); }
  };

  /* ── Resolve the late check-in choice: Apply Permission ───────────────
   * Picking this option does NOT check in — it only opens the existing
   * Apply Leave modal (closing the choice popup). Nothing is written to
   * attendance yet. */
  const openPermissionApplication = () => {
    setShowLateChoice(false);
    setShowPermissionAfterLateCheckin(true);
  };

  /* Called from ApplyLeaveModal's onDone, so only once POST /leaves has
   * actually succeeded (onDone is never called on cancel/close or a failed
   * submission — see ApplyLeaveModal.jsx). `leave` is the created row,
   * `leave._id` the proof check-in needs to supply the server. If it's
   * somehow missing, this refuses to check in rather than silently
   * completing it on the strength of the choice alone — the exact bug this
   * whole flow exists to close. */
  const handlePermissionSubmitted = async (leave) => {
    setShowPermissionAfterLateCheckin(false);
    if (!leave?._id) {
      toast.error('Could not confirm the Permission application. Please try checking in again.');
      return;
    }
    try {
      await checkIn({ action: 'permission', leaveId: leave._id });
    } catch (err) {
      // The Permission request itself is real and already submitted — only
      // the check-in call failed. Told explicitly, rather than left to look
      // like nothing happened, so the employee doesn't re-apply by mistake.
      toast.error(
        err.response?.data?.message
        || 'Your Permission request was submitted, but check-in could not be completed. Please try checking in again.'
      );
    }
  };

  /* ── Check Out ────────────────────────────────────────────────── */
  const [daySummary, setDaySummary] = useState(null);
  const checkOut = async () => {
    setActionLoading(true);
    try {
      const gate = await startLocationCapture();
      if (isExplicitDenial(gate.permissionStatus)) {
        logLocation('checkout', null, gate.permissionStatus);
        toast.error(DENIAL_MESSAGE[gate.permissionStatus]);
        return;
      }

      const r = await api.post('/attendance/checkout', { location: 'Office', latitude: null, longitude: null });
      const rec = r.data.data;
      setRecord(rec);
      stopTimer();
      setElapsed(Math.round(parseFloat(rec.workingHours || 0) * 3600));
      /* "Your day" card instead of a one-line toast — today's hours, arrival,
         on-time streak and the week so far. Falls back to the toast if the
         record came back without a check-in to summarise. */
      if (rec?.checkIn) setDaySummary(rec);
      else toast.success('Checked out successfully!');

      finishLocationCapture('checkout', gate);
      return rec;
    } catch (err) {
      toast.error(err.response?.data?.message || 'Check-out failed');
      throw err;
    } finally { setActionLoading(false); }
  };

  /* ── Computed values ────────────────────────────────────────────── */
  const isCheckedIn  = !!(record?.checkIn && !record?.checkOut);
  const isCheckedOut = !!record?.checkOut;

  const hrs  = String(Math.floor(elapsed / 3600)).padStart(2, '0');
  const mins = String(Math.floor((elapsed % 3600) / 60)).padStart(2, '0');
  const secs = String(elapsed % 60).padStart(2, '0');
  const timerDisplay = `${hrs} : ${mins} : ${secs}`;

  return (
    <AttendanceContext.Provider value={{
      record, loading, actionLoading, elapsed, isCheckedIn, isCheckedOut,
      timerDisplay, hrs, mins, secs, loadError, forgotCheckout,
      checkIn, checkOut, setRecord,
    }}>
      {children}

      {selfieAsk && (
        <SelfieCaptureModal required={selfieAsk.required} onDone={(d) => selfieAsk.resolve(d)} onCancel={() => selfieAsk.resolve(undefined)} />
      )}

      {showLateChoice && (
        <LateCheckinChoiceModal
          onChoosePermission={openPermissionApplication}
          onClose={() => setShowLateChoice(false)}
        />
      )}

      {daySummary && <DaySummaryCard record={daySummary} user={user} onClose={() => setDaySummary(null)} />}

      {showPermissionAfterLateCheckin && (
        <ApplyLeaveModal
          mode="permission"
          onClose={() => setShowPermissionAfterLateCheckin(false)}
          onDone={handlePermissionSubmitted}
        />
      )}
    </AttendanceContext.Provider>
  );
};
