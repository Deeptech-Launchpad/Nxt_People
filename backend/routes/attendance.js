const express = require('express');
const router = express.Router();
const logger = require('../logger');
const { getMethodSettings, parseSelfie, saveSelfie } = require('../utils/selfies');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { shiftForCheckIn, autoAssignEnabled } = require('../utils/shiftPatterns');
const { isFullAccess, reportsScope, teamScope } = require('../utils/roles');
const { resolveEmployeeId } = require('../utils/employeeScope');
const { sendCheckOutReminderEmail } = require('../utils/mailer');
const { DEFAULT_TZ } = require('../utils/timezone');
const { classifyDay } = require('../utils/attendanceRule');
const { loadWeekendResolver, holidayTypeFor, holidayClosesOffice } = require('../utils/workingDays');
const { classifyPunch, classifyMany, config: geofenceConfig } = require('../utils/geofence');
const attendanceAlerts = require('../utils/attendanceAlerts');
const { serverError } = require('../utils/serverError');
const { dueInMinutes, lateMinutesFor } = require('../utils/lateness');
const { evaluateCheckoutGate, isGeneralShift } = require('../utils/checkoutMinHours');
const { isLateCheckinEligible, validateLateCheckinDecision, LATE_CHECKIN_CUTOFF_MINS, isEmployeeRole } = require('../utils/lateCheckinCompensate');

router.use(protect);

// Helper: returns today's date as a YYYY-MM-DD string in the org's default timezone
function todayStr() {
  return new Date().toLocaleDateString('en-CA', { timeZone: DEFAULT_TZ });
}
function toDateStr(date) {
  return date.toLocaleDateString('en-CA', { timeZone: DEFAULT_TZ });
}

// ── GET today's attendance record ──────────────────────────────────────────────
router.get('/today', async (req, res) => {
  try {
    const today = todayStr();
    const [result, sessionsRes] = await Promise.all([
      pool.query(
        /* The mode the SERVER resolved. The check-in screen used to work this
         * out for itself by reverse-geocoding the browser's position to a
         * place name and string-matching it against a configured keyword —
         * which was NULL, so it read "Not configured" for everybody. Reading
         * the recorded answer means the label and the record agree. */
        `SELECT id as "_id", check_in as "checkIn", check_out as "checkOut",
         session_started_at as "sessionStartedAt",
         working_hours as "workingHours", status, late_minutes as "lateMinutes",
         late_checkin_action as "lateCheckinAction", late_checkin_reason as "lateCheckinReason",
         late_checkin_leave_id as "lateCheckinLeaveId",
         check_in_location as "checkInLocation", check_out_location as "checkOutLocation",
         work_mode as "workMode", location_distance_meters as "locationDistance",
         location_accuracy_meters as "locationAccuracy",
         check_in_latitude IS NOT NULL AS "hasCoords",
         (SELECT name FROM work_locations w WHERE w.id = attendance.work_location_resolved_id) AS "workLocationName"
         FROM attendance WHERE employee_id = $1 AND date = $2::date`,
        [req.user._id, today]
      ),
      pool.query(
        `SELECT id, check_in as "checkIn", check_out as "checkOut", session_hours as "sessionHours"
         FROM attendance_sessions WHERE employee_id = $1 AND date = $2 ORDER BY check_in ASC`,
        [req.user._id, today]
      ),
    ]);
    const row = result.rows[0] || null;
    if (row) {
      const wh = parseFloat(row.workingHours);
      row.workingHours = isFinite(wh) ? wh : 0;
      row.sessions = sessionsRes.rows;
      /* The day this payload is about. It was absent, which meant a client
       * holding a stale body could not tell — an open row from yesterday
       * looks exactly like an open row from this morning, and the timer
       * ticked from yesterday's punch. With the date here the client can
       * refuse to run a clock for a day that is not today. */
      row.date = today;
    }
    /* Sent even when there is no row, so a client that gets nothing back
     * still knows which day the server answered for. */
    res.json({ success: true, data: row, date: today });
  } catch (err) {
    serverError(res, err);
  }
});

// ── GET attendance for a specific date (used by Regularization autofill) ────────
// Works for all roles: employee, manager, admin — always for the logged-in user.
router.get('/by-date', async (req, res) => {
  try {
    const { date } = req.query;
    if (!date) return res.status(400).json({ success: false, message: 'date query param required (YYYY-MM-DD)' });
    const result = await pool.query(
      `SELECT check_in as "checkIn", check_out as "checkOut", status
       FROM attendance WHERE employee_id = $1 AND date = $2::date`,
      [req.user._id, date]
    );
    const row = result.rows[0] || null;
    res.json({ success: true, data: row });
  } catch (err) {
    serverError(res, err);
  }
});

// ── POST check-in ──────────────────────────────────────────────────────────────
router.post('/checkin', async (req, res) => {
  try {
    const { latitude, longitude } = req.body;
    // GPS is validated against settings — not required by default
    const today = todayStr();

    // Run all three read queries in parallel — eliminates 3 sequential
    // round-trips that were adding latency before the UPSERT.
    // Timezone-adjusted check-in minutes are merged into the settings query
    // so the separate tzNowRes round-trip is no longer needed.
    const [existingRes, settingsRes, shiftRes] = await Promise.all([
      pool.query(
        'SELECT * FROM attendance WHERE employee_id = $1 AND date = $2::date',
        [req.user._id, today]
      ),
      pool.query(
        `SELECT late_after_minutes, require_gps, enforce_geofence, office_latitude, office_longitude, gps_radius_meters,
          (EXTRACT(HOUR FROM NOW() AT TIME ZONE COALESCE(timezone, '${DEFAULT_TZ}')) * 60
          + EXTRACT(MINUTE FROM NOW() AT TIME ZONE COALESCE(timezone, '${DEFAULT_TZ}')))::int AS check_in_mins
         FROM settings LIMIT 1`
      ),
      // A rostered shift for today wins over the employee's standing one.
      // shift_roster has been written by the roster screen since it was built
      // and read by nothing, so assigning someone a different shift for a day
      // changed neither their expected start nor when they counted as late.
      // COALESCE, so with no roster row the answer is exactly what it was.
      pool.query(
        `SELECT COALESCE(rs.id, s.id) AS id,
                COALESCE(rs.start_time, s.start_time) AS start_time,
                -- The shift's actual NAME, resolved the same rostered-wins-
                -- over-standing way as id/start_time above — never guessed
                -- from the employee's name or any other text. Used only to
                -- decide whether the late-check-in / Apply Permission
                -- workflow applies (General Shift only).
                COALESCE(rs.name, s.name) AS "shiftName",
                rs.id AS "rosteredId",
                -- Whether this person is expected at an office at all. Read
                -- here rather than in a query of its own: the row is already
                -- being fetched.
                e.is_remote AS "isRemote"
           FROM employees e
           LEFT JOIN shifts s ON s.id = e.shift_id
           LEFT JOIN shift_roster r ON r.employee_id = e.id AND r.date = $2::date
           LEFT JOIN shifts rs ON rs.id = r.shift_id
          WHERE e.id = $1`, [req.user._id, today]
      ),
    ]);
    const existing = existingRes.rows[0];
    const settings = settingsRes.rows[0] || {};
    let shift = shiftRes.rows[0];
    // Tracked separately from `shift` (which auto-assignment below replaces
    // wholesale without a name) — the one thing the late-check-in gate
    // further down needs from this resolution.
    let effectiveShiftName = shiftRes.rows[0]?.shiftName;

    // Auto shift assignment. Only when it is switched on, only when nothing
    // has already decided — a rostered shift, or one a pattern generated, is
    // an explicit answer and wins — and only for today, which is the only date
    // this route writes. Wrapped, because failing to guess a shift must never
    // fail a check-in.
    try {
      const rostered = shiftRes.rows[0]?.rosteredId;
      if (!rostered && await autoAssignEnabled()) {
        const picked = await shiftForCheckIn(settings.check_in_mins ?? 0);
        if (picked) { shift = { id: picked.id, start_time: shift?.start_time }; effectiveShiftName = picked.name; }
      }
    } catch (err) {
      logger.warn({ err: err.message }, '[attendance] auto shift assignment skipped');
    }

    if (existing && existing.check_in && !existing.check_out) {
      return res.status(400).json({ success: false, message: 'Already checked in today' });
    }

    // Selfie at check-in. When HR has made it required, a punch without a usable
    // photo is refused here (not just in the screen), so a direct API call cannot
    // skip it. Off by default.
    const methodCfg = await getMethodSettings().catch(() => ({ selfieMode: 'off' }));
    const selfieGiven = parseSelfie(req.body.selfie);
    if (methodCfg.selfieMode === 'required' && !selfieGiven) {
      return res.status(400).json({ success: false, code: 'SELFIE_REQUIRED', message: 'Please take a selfie to check in.' });
    }

    // ── Employee-only Late Check-in: Apply Permission ──────────────────────
    // Applies only when ALL of: this is the day's FIRST check-in (no
    // `existing` row at all — a re-check-in later in the day never re-asks
    // this), the caller's role is Employee (`team_member` — see
    // utils/roles.js's single-source-of-truth role model), their resolved
    // shift (never guessed from a name or any other text — always the
    // actual joined shifts.name, rostered-first, same as id/start_time
    // above) is General Shift specifically, the check-in clock time is 9:46
    // AM or later, AND there is no valid First-Half Leave for today (see
    // below). Validated here, before anything is written, so the requirement
    // to submit a Permission application can't be bypassed by a direct API
    // call that skips the frontend's choice screen.
    const nowForLateGate = new Date();
    const checkInMinsForLateGate = Number(settings.check_in_mins)
      || (nowForLateGate.getHours() * 60 + nowForLateGate.getMinutes());

    // A valid First-Half Leave (is_half_day + half_day_type='first_half',
    // status pending-or-approved — rejected/cancelled never qualifies, per
    // spec) for today fully explains the late arrival and bypasses the
    // whole decision: no popup, no reason, no record. Checked only when the
    // cheap, DB-free prerequisites already hold, so this query never runs
    // for the overwhelming majority of check-ins (on time, wrong role,
    // wrong shift, or a same-day re-check-in).
    let hasValidFirstHalfLeaveToday = false;
    const mightNeedFirstHalfLeaveCheck = !existing
      && isEmployeeRole(req.user.role)
      && isGeneralShift(effectiveShiftName)
      && checkInMinsForLateGate > LATE_CHECKIN_CUTOFF_MINS;
    if (mightNeedFirstHalfLeaveCheck) {
      try {
        const fhl = await pool.query(
          `SELECT 1 FROM leaves
            WHERE employee_id = $1 AND is_half_day = true AND half_day_type = 'first_half'
              AND status IN ('pending', 'pending_approval', 'approved')
              AND $2::date BETWEEN start_date AND end_date
            LIMIT 1`,
          [req.user._id, today]
        );
        hasValidFirstHalfLeaveToday = fhl.rows.length > 0;
      } catch (err) {
        /* Failing to read it must never cost somebody their punch — falls
         * back to the normal late-check-in decision, same "wrapped, must
         * never fail a check-in" convention this route already uses for
         * the permission-lookup and auto-shift-assignment reads above. */
        logger.warn({ err: err.message }, '[attendance] first-half-leave check skipped');
      }
    }

    let lateCheckinAction = null;
    let lateCheckinReason = null;
    let lateCheckinLeaveId = null;
    if (isLateCheckinEligible({
      role: req.user.role, shiftName: effectiveShiftName,
      checkInMins: checkInMinsForLateGate, isFirstCheckin: !existing,
      hasValidFirstHalfLeaveToday,
    })) {
      // A Permission request already submitted for today (pending OR
      // approved — never rejected/cancelled) settles this decision on its
      // own, without asking again. This covers two cases: the employee
      // already went through this exact flow moments ago and the
      // check-in call that was meant to follow automatically never
      // landed (so this is really a retry, not a fresh decision — a
      // second Permission application would be a duplicate, not a fix),
      // or they applied for today's Permission independently, outside
      // this flow, before trying to check in. Either way the request
      // body's own lateCheckinAction/lateCheckinLeaveId are ignored in
      // favour of what's actually on file, so nothing here can be
      // spoofed by a direct API call either.
      let existingPermission = null;
      try {
        const existingPerm = await pool.query(
          `SELECT id FROM leaves
            WHERE employee_id = $1 AND leave_type = 'permission'
              AND status IN ('pending', 'pending_approval', 'approved')
              AND $2::date BETWEEN start_date AND end_date
            ORDER BY created_at DESC LIMIT 1`,
          [req.user._id, today]
        );
        existingPermission = existingPerm.rows[0] || null;
      } catch (err) {
        // Failing to read it must never cost somebody their punch — falls
        // back to requiring a fresh decision, same "wrapped" convention
        // the first-half-leave check above already uses.
        logger.warn({ err: err.message }, '[attendance] existing-permission check skipped');
      }

      const decision = existingPermission
        ? { ok: true, action: 'permission', reason: null, leaveId: existingPermission.id }
        : validateLateCheckinDecision({
            action: req.body.lateCheckinAction, reason: req.body.lateReason, leaveId: req.body.lateCheckinLeaveId,
          });
      if (!decision.ok) {
        return res.status(400).json({ success: false, code: decision.code, message: decision.message });
      }
      // The Permission link is more than "was something sent" (already
      // checked above) — it has to be a REAL leave that belongs to this
      // employee and is actually a Permission request, or a direct API call
      // could claim the link with someone else's id, or with an id that
      // isn't a Permission application at all (e.g. an unrelated casual
      // leave). This is the actual proof the application was submitted —
      // without it, 'permission' is refused the same as if nothing had been
      // chosen at all.
      if (decision.action === 'permission') {
        const leaveCheck = await pool.query(
          `SELECT id FROM leaves WHERE id = $1 AND employee_id = $2 AND leave_type = 'permission'`,
          [decision.leaveId, req.user._id]
        );
        if (leaveCheck.rows.length === 0) {
          return res.status(400).json({
            success: false, code: 'LATE_CHECKIN_PERMISSION_INVALID',
            message: 'The referenced Permission application could not be verified.',
          });
        }
        lateCheckinLeaveId = decision.leaveId;
      }
      lateCheckinAction = decision.action;
      lateCheckinReason = decision.reason;
    }

    /* ── Where this punch happened ────────────────────────────────────────
     *
     * This used to measure against settings.office_latitude — ONE point for
     * the whole instance, NULL on live, so the branch never ran and nobody
     * was ever classified. The fence now belongs to the location, because an
     * organisation with two offices cannot have one office_latitude.
     *
     * The answer is computed here and stored on the row, never taken from
     * the client: a mode the browser could assert is a mode anybody could
     * assert. utils/geofence.js holds the rule so the admin screen's "test
     * from where I am" gives the same answer this does.
     *
     * Outside the fence is working-from-home, not an error. Blocking the
     * punch would strand anybody whose GPS is poor, and the whole point of
     * classifying is that both answers are legitimate. */
    const { location, accuracy } = req.body;
    let gpsWarning = null;
    let placement = { mode: null };

    try {
      placement = await classifyPunch({
        latitude, longitude, accuracy, ip: req.ip, date: today,
        employee: { id: req.user._id, isRemote: shiftRes.rows[0]?.isRemote === true },
      });
    } catch (err) {
      /* Classification must never cost somebody their punch. */
      logger.warn({ err: err.message }, '[attendance] work mode not resolved');
      placement = { mode: null, reason: 'classification failed' };
    }

    if (placement.mode === 'wfh' && placement.distance !== undefined) {
      gpsWarning = placement.reason;
      /* Blocking is off by default and has to be asked for. Even then a
       * punch that could not be placed is never blocked — refusing somebody
       * because their phone could not see the sky is punishing the wrong
       * thing. */
      const geoCfg = await geofenceConfig();
      if (geoCfg.blockOutsideFence && !placement.unknown) {
        return res.status(403).json({
          success: false, code: 'OUT_OF_RANGE',
          message: `${placement.reason}. Your organisation requires check-in from an office location.`,
        });
      }
    }

    const now = new Date();
    const checkInMins = Number(settings.check_in_mins) || (now.getHours() * 60 + now.getMinutes());

    // ── Late detection ──────────────────────────────────────────────────────────
    // ALWAYS compute lateMinutes from the actual minutes past shift start —
    // even 1 minute late shows "Late by 00:01" in the UI (Zoho parity). The
    // grace period only decides whether status flips to 'late' (which has
    // downstream effects on policy / reports). Display lateness != status
    // lateness.
    let lateMinutes = 0;
    let status = 'present';

    /* Approved permission covering the start of the shift moves the deadline
     * — being away on time the company has already granted is not lateness.
     * Wrapped, because failing to read it must never cost somebody a punch;
     * the fallback is the old shift-start-only answer. */
    let dayPermissions = [];
    try {
      dayPermissions = (await pool.query(
        `SELECT start_time AS "startTime", end_time AS "endTime"
           FROM leaves
          WHERE employee_id = $1 AND leave_type = 'permission' AND status = 'approved'
            AND start_date <= $2::date AND end_date >= $2::date`,
        [req.user._id, today]
      )).rows;
    } catch (err) {
      logger.warn({ err: err.message }, '[attendance] permission lookup for lateness skipped');
    }

    if (shift && shift.start_time) {
      const [shiftH, shiftM] = shift.start_time.split(':').map(Number);
      const shiftStartMins = shiftH * 60 + (shiftM || 0);
      const dueMins = dueInMinutes(shiftStartMins, dayPermissions);
      const graceMins = 15;
      if (checkInMins > dueMins) {
        lateMinutes = checkInMins - dueMins;
        if (checkInMins > dueMins + graceMins) status = 'late';
      }
    } else {
      // Fall back to settings.late_after_minutes
      const lateAfter = dueInMinutes(settings.late_after_minutes || 570, dayPermissions); // 9:30 AM default
      if (checkInMins > lateAfter) {
        lateMinutes = checkInMins - lateAfter;
        status = 'late';
      }
    }

    /* The label follows the classification when there is one: writing
     * "Office" onto a punch three kilometres away was the old default and it
     * contradicted the very column beside it. */
    const locLabel = location
      || placement.locationName
      || (placement.mode === 'wfh' ? 'Work From Home' : null)
      || (latitude ? `GPS (${parseFloat(latitude).toFixed(4)}, ${parseFloat(longitude).toFixed(4)})` : 'Office');

    // ── Race-safe UPSERT ──────────────────────────────────────────────────
    // Two concurrent check-in requests (rapid double-tap, two devices)
    // both passed the early SELECT-and-400 guard above and used to race on
    // INSERT/UPDATE: one INSERT would 500 with a unique-constraint
    // violation; UPDATE-after-update could clobber an already-clean row.
    // ON CONFLICT (employee_id, date) DO UPDATE collapses both paths into
    // one atomic statement.
    //
    // The WHERE clause on the conflict branch is the safety belt: only
    // overwrite if the existing row already has check_out set (i.e.,
    // user closed the day and is re-checking-in). If a concurrent peer
    // checked in microseconds earlier, the WHERE fails, RETURNING is
    // empty, and we surface the "already checked in" error instead of
    // silently double-writing.
    const upRes = await pool.query(
      `INSERT INTO attendance
         (employee_id, date, check_in, session_started_at, status, late_minutes,
          check_in_location, check_in_latitude, check_in_longitude, shift_id,
          work_mode, work_location_resolved_id, location_distance_meters, location_accuracy_meters,
          work_mode_source, check_in_ip, late_checkin_action, late_checkin_reason, late_checkin_leave_id)
       VALUES ($1, $2::date, $3, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       ON CONFLICT (employee_id, date) DO UPDATE
         -- check_in stays the day's arrival, which is what lateness is
         -- measured from. session_started_at moves to NOW, because the stretch
         -- being timed starts here. Leaving it at check_in is what made a
         -- re-check-in count the first session a second time.
         SET check_in           = LEAST(attendance.check_in, EXCLUDED.check_in),
             session_started_at = EXCLUDED.session_started_at,
             check_out          = NULL,
             -- Reopening the day withdraws the verdict but keeps the arrival.
             --
             -- status carries two different things: how late somebody arrived,
             -- which is settled the moment they first punch and must survive a
             -- second one, and what the day came to, which is computed at
             -- checkout from the hours worked. Preserving the whole column
             -- preserved both -- so somebody who punched out after forty
             -- minutes (short enough to be written 'absent') and then came back
             -- for their real shift stayed 'absent' for as long as the session
             -- stayed open. They were at their desk, and every status report
             -- said otherwise.
             --
             -- The verdict is not knowable while the day is still open, so it
             -- goes back to the arrival state and checkout settles it again from
             -- the full hours. late_minutes is untouched.
             status             = CASE WHEN attendance.late_minutes > 0 THEN 'late' ELSE 'present' END,
             late_minutes       = attendance.late_minutes,
             check_in_location  = EXCLUDED.check_in_location,
             check_in_latitude  = EXCLUDED.check_in_latitude,
             check_in_longitude = EXCLUDED.check_in_longitude,
             shift_id           = EXCLUDED.shift_id,
             /* A second stretch is placed by where it started, so the day's
              * mode follows the punch that reopened it. Written as a CASE,
              * not a plain COALESCE: EXCLUDED.work_mode can now legitimately
              * BE the string 'unknown' (see below), and 'unknown' is a worse
              * answer than an already-confident 'office'/'wfh' sitting on the
              * row — COALESCE would let it overwrite that; this won't. */
             work_mode = CASE
               WHEN EXCLUDED.work_mode IS NULL THEN attendance.work_mode
               WHEN EXCLUDED.work_mode_source IS NULL AND (attendance.work_mode_source IS NOT NULL OR (attendance.work_mode IN ('office','wfh') AND EXCLUDED.work_mode = 'unknown')) THEN attendance.work_mode
               ELSE EXCLUDED.work_mode
             END,
             work_location_resolved_id = CASE
               WHEN EXCLUDED.work_mode IS NULL THEN attendance.work_location_resolved_id
               WHEN EXCLUDED.work_mode_source IS NULL AND (attendance.work_mode_source IS NOT NULL OR (attendance.work_mode IN ('office','wfh') AND EXCLUDED.work_mode = 'unknown')) THEN attendance.work_location_resolved_id
               ELSE EXCLUDED.work_location_resolved_id
             END,
             work_mode_source = CASE
               WHEN EXCLUDED.work_mode IS NULL THEN attendance.work_mode_source
               WHEN EXCLUDED.work_mode_source IS NULL AND (attendance.work_mode_source IS NOT NULL OR (attendance.work_mode IN ('office','wfh') AND EXCLUDED.work_mode = 'unknown')) THEN attendance.work_mode_source
               ELSE EXCLUDED.work_mode_source
             END,
             check_in_ip               = COALESCE(EXCLUDED.check_in_ip, attendance.check_in_ip),
             location_distance_meters  = EXCLUDED.location_distance_meters,
             location_accuracy_meters  = EXCLUDED.location_accuracy_meters,
             -- late_checkin_action / late_checkin_reason / late_checkin_leave_id
             -- are deliberately NOT listed here, on either side: the
             -- late-check-in decision belongs to the day's first arrival,
             -- settled once above (same as late_minutes), and a re-check-in
             -- later in the day must neither re-ask it nor overwrite it
             -- with NULL.
             updated_at         = NOW()
         WHERE attendance.check_out IS NOT NULL
       RETURNING id as "_id", check_in as "checkIn", check_out as "checkOut",
                 session_started_at as "sessionStartedAt",
                 working_hours as "workingHours", status, late_minutes as "lateMinutes"`,
      [req.user._id, today, now, status, lateMinutes, locLabel,
       latitude || null, longitude || null, shift?.id || null,
       /* Writes the real verdict, including the literal string 'unknown' —
        * the UPSERT's CASE above (not a plain COALESCE) is what keeps a
        * later, less-certain 'unknown' from overwriting an already-confident
        * 'office'/'wfh' already on the row; a bare NULL still means "classifyPunch
        * never ran at all" (classification switched off, or it threw), which
        * stays genuinely distinct from "ran and couldn't place it". */
       placement.mode || null,
       placement.locationId || null,
       placement.distance ?? null, placement.accuracy ?? null,
       placement.source || null, req.ip || null,
       lateCheckinAction, lateCheckinReason, lateCheckinLeaveId]
    );
    if (upRes.rows.length === 0) {
      // Conflict + WHERE rejected = someone else just checked in for this
      // employee+date in the gap between our SELECT and our UPSERT.
      return res.status(409).json({ success: false, message: 'Already checked in today' });
    }
    const record = upRes.rows[0];
    if (selfieGiven) await saveSelfie({ employeeId: req.user._id, attendanceId: record._id, date: today, dataUrl: req.body.selfie, source: req.body.selfieSource === 'kiosk' ? 'kiosk' : 'app' });

    // Fire-and-forget: the check-in is already committed and an alert must
    // never be able to fail it. Does nothing unless the switch is on.
    attendanceAlerts.fire('late_check_in', {
      employeeId: req.user._id, date: today, lateMinutes: record.lateMinutes,
    });

    // Insert a session row for this check-in (soft-fail — must not break the response)
    // Carries the same locLabel/latitude/longitude just written to the day-level
    // row above — leaving these out meant a session's OWN location stayed NULL
    // until a GPS fix later patched it in, so anyone whose GPS never resolved
    // saw no location at all here even though the day row already said "Office"
    // (from the IP-network fallback) or "Work From Home".
    try {
      await pool.query(
        `INSERT INTO attendance_sessions (attendance_id, employee_id, date, check_in, check_in_location, check_in_latitude, check_in_longitude)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [record._id, req.user._id, today, now, locLabel, latitude || null, longitude || null]
      );
    } catch (err) {
      logger.error({ err: err.message, attendanceId: record._id }, '[attendance] session insert failed');
    }

    const isReCheckin = !!(existing && existing.check_out);

    const effectiveLate = Number(record.lateMinutes) || 0;
    const lateMsg = !isReCheckin && effectiveLate > 0
      ? `Late by ${Math.floor(effectiveLate/60)}h ${effectiveLate%60}m`
      : null;
    const toastMsg = isReCheckin ? 'Re-checked in successfully' : lateMsg;

    res.status(201).json({
      success: true, data: record,
      message: isReCheckin ? 'Re-checked in successfully' : (lateMsg ? `Checked in — ${lateMsg}` : 'Checked in successfully'),
      gpsWarning, lateMinutes: effectiveLate, lateMessage: toastMsg
    });

    // ── Notify Manager (if late) & Feed Entry — fire after response ──
    setImmediate(async () => {
      try {
        const { createFeedEntry } = require('./feeds');
        const { createNotification } = require('./notifications');
        const timeLabel = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
        const feedMsg = effectiveLate > 0
          ? `Late check-in at ${timeLabel} — ${Math.floor(effectiveLate/60)}h ${effectiveLate%60}m late`
          : `Checked in at ${timeLabel}`;

        await createFeedEntry(req.user._id, effectiveLate > 0 ? 'late_checkin' : 'checkin', 'Attendance', feedMsg, effectiveLate > 0 ? '🟠' : '🟢');

        if (effectiveLate > 0) {
          const emp = await pool.query('SELECT reporting_manager_id FROM employees WHERE id=$1', [req.user._id]);
          if (emp.rows[0]?.reporting_manager_id) {
            await createNotification(
              emp.rows[0].reporting_manager_id,
              'late_arrival',
              'Late Arrival',
              `${req.user.firstName} checked in ${Math.floor(effectiveLate/60)}h ${effectiveLate%60}m late.`,
              '/attendance/team'
            );
          }
        }
      } catch (e) { logger.error({ err: e.message }, '[attendance] notify/feed soft-fail'); }
    });
  } catch (err) {
    serverError(res, err);
  }
});

// ── POST check-out ─────────────────────────────────────────────────────────────
router.post('/checkout', async (req, res) => {
  try {
    const { latitude, longitude } = req.body;

    const today = todayStr();
    const existingRes = await pool.query(
      'SELECT * FROM attendance WHERE employee_id = $1 AND date = $2::date',
      [req.user._id, today]
    );
    const record = existingRes.rows[0];

    if (!record || !record.check_in) {
      return res.status(400).json({ success: false, message: 'No check-in found for today' });
    }
    if (record.check_out) {
      return res.status(400).json({ success: false, message: 'Already checked out' });
    }

    // Pull half_day_hours AND require_gps in one round-trip so check-out
    // honours the same GPS rule as check-in. Previously this route blocked
    // every check-out when GPS was missing, even though check-in defaults
    // to allowing GPS-less attendance unless settings.require_gps = TRUE.
    // The policy that decides what this day gets called, plus the two facts the
    // day itself cannot supply: what the company had already approved for it.
    // Without those, someone on half-day leave or two hours of permission is
    // measured against a full eight hours and marked short for time off that
    // was granted.
    const [settingsRes, dayRes, minHoursRes] = await Promise.all([
      pool.query(
        `SELECT expected_hours_mode AS "expectedMode",
                expected_hours_per_day AS "expectedFullDay",
                expected_half_day_hours AS "expectedHalfDay",
                attendance_policy_config AS policy
           FROM settings LIMIT 1`),
      pool.query(
        `SELECT COALESCE((
                  SELECT MAX(CASE WHEN l.is_half_day THEN 0.5 ELSE 1 END)
                    FROM leaves l
                   WHERE l.employee_id = $1 AND l.status = 'approved'
                     AND l.leave_type <> 'permission'
                     AND $2::date BETWEEN l.start_date AND l.end_date), 0) AS leave_portion,
                COALESCE((
                  SELECT SUM(COALESCE(l.hours, 0))
                    FROM leaves l
                   WHERE l.employee_id = $1 AND l.status = 'approved'
                     AND l.leave_type = 'permission'
                     AND $2::date BETWEEN l.start_date AND l.end_date), 0) AS permission_hours,
                EXISTS (
                  SELECT 1 FROM on_duty_requests o
                   WHERE o.employee_id = $1 AND o.status = 'approved'
                     AND $2::date BETWEEN o.start_date AND o.end_date) AS on_duty,
                (SELECT EXTRACT(EPOCH FROM (s.end_time::time - s.start_time::time))/3600.0
                   FROM employees e LEFT JOIN shifts s ON s.id = e.shift_id
                  WHERE e.id = $1) AS shift_hours,
                (SELECT COALESCE(s.grace_minutes, 15)
                   FROM employees e LEFT JOIN shifts s ON s.id = e.shift_id
                  WHERE e.id = $1) AS grace`,
        [req.user._id, today]),
      // Minimum-working-hours check-out gate (General Shift / UK Shift only).
      // Deliberately separate from dayRes above: that query only counts
      // APPROVED leave/permission (feeds day classification/payroll, must
      // stay exactly as-is). This one counts anything not yet REJECTED,
      // because the gate's own rule is "don't wait for approval or
      // rejection to calculate the required attendance."
      pool.query(
        `SELECT
                (SELECT s.name FROM employees e LEFT JOIN shifts s ON s.id = e.shift_id
                  WHERE e.id = $1) AS shift_name,
                -- Permanent, admin-set exemption from this whole gate
                -- (Update 1 — see migrate_checkout_exemption.js).
                (SELECT e.checkout_min_hours_exempt FROM employees e WHERE e.id = $1) AS exempt,
                COALESCE((
                  SELECT SUM(COALESCE(l.hours, 0))
                    FROM leaves l
                   WHERE l.employee_id = $1 AND l.status IN ('pending', 'pending_approval', 'approved')
                     AND l.leave_type = 'permission'
                     AND $2::date BETWEEN l.start_date AND l.end_date), 0) AS permission_hours_pending_or_approved,
                (SELECT l.half_day_type
                   FROM leaves l
                  WHERE l.employee_id = $1 AND l.status IN ('pending', 'pending_approval', 'approved')
                    AND l.leave_type <> 'permission' AND l.is_half_day = true
                    AND $2::date BETWEEN l.start_date AND l.end_date
                  ORDER BY l.created_at DESC LIMIT 1) AS half_day_type_pending_or_approved,
                -- A full-day (not permission, not half-day) leave request
                -- covering today, submitted and still live (pending
                -- OR approved) -- Update 2's checkout exception. Same
                -- still-live rule (pending or approved, never rejected or cancelled) as the two facts above, so "submitted"
                -- means the same thing everywhere on this route.
                EXISTS (
                  SELECT 1 FROM leaves l
                   WHERE l.employee_id = $1 AND l.status IN ('pending', 'pending_approval', 'approved')
                     AND l.leave_type <> 'permission'
                     AND (l.is_half_day IS NOT TRUE)
                     AND $2::date BETWEEN l.start_date AND l.end_date
                ) AS full_day_leave_submitted_today`,
        [req.user._id, today]),
    ]);
    const cfgRow = settingsRes.rows[0] || {};
    const dayFacts = dayRes.rows[0] || {};
    const minHoursFacts = minHoursRes.rows[0] || {};
    const ruleCfg = {
      ...(cfgRow.policy || {}),
      expectedMode: cfgRow.expectedMode || 'manual',
      expectedFullDay: Number(cfgRow.expectedFullDay ?? 8),
      expectedHalfDay: Number(cfgRow.expectedHalfDay ?? 4),
    };

    const now = new Date();
    const location = req.body.location ||
      (latitude && longitude
        ? `GPS (${parseFloat(latitude).toFixed(4)}, ${parseFloat(longitude).toFixed(4)})`
        : 'Office');

    // pg returns TIMESTAMP columns as JS Date objects, not strings.
    // String(dateObj) produces an unstructured locale string that breaks ISO parsing.
    // If it's already a Date, use it directly; if it's a string (older pg configs),
    // convert the "YYYY-MM-DD HH:MM:SS" format to ISO before parsing.
    const asDate = (v) => v instanceof Date
      ? v
      : new Date(String(v).replace(' ', 'T')
          + (String(v).includes('+') || String(v).endsWith('Z') ? '' : 'Z'));

    /* Measure the session from when the session began, not from when the
     * person arrived. On a day with one check-in those are the same instant.
     * On a day somebody checked out and came back they are not, and using
     * check_in charged the first stretch again on top of the hours already
     * banked — 2:02 PM to 6:21, back at 6:23, and the day read 8:39 worked
     * before five hours had passed.
     *
     * Falling back to check_in keeps rows written before the column existed
     * working exactly as they did. */
    const sessionStart = asDate(record.session_started_at || record.check_in);

    // Round to nearest minute logic (if seconds >= 35, count as a full minute)
    const diffSeconds = isFinite(sessionStart) ? (now - sessionStart) / 1000 : 0;
    let diffMinutes = Math.floor(diffSeconds / 60);
    const remainderSeconds = diffSeconds % 60;
    if (remainderSeconds >= 35) {
      diffMinutes += 1;
    }
    const sessionHours = diffMinutes / 60;

    const prevHoursRaw = parseFloat(record.working_hours);
    const safePrev = isFinite(prevHoursRaw) ? prevHoursRaw : 0;
    const workingHours = parseFloat((safePrev + sessionHours).toFixed(8));

    // Minimum-working-hours check-out gate — General Shift / UK Shift only,
    // unless this employee is permanently exempt (Update 1) or has a
    // full-day leave request submitted for today, pending or approved
    // (Update 2). Blocks before anything is written, so a rejected
    // check-out leaves the open session untouched and can simply be
    // retried later the same day.
    const gate = evaluateCheckoutGate({
      shiftName: minHoursFacts.shift_name,
      workedMinutes: workingHours * 60,
      permissionHours: Number(minHoursFacts.permission_hours_pending_or_approved) || 0,
      halfDayType: minHoursFacts.half_day_type_pending_or_approved || null,
      exempt: minHoursFacts.exempt === true,
      fullDayLeaveSubmitted: minHoursFacts.full_day_leave_submitted_today === true,
    });
    if (gate.blocked) {
      return res.status(400).json({
        success: false,
        code: 'MIN_HOURS_NOT_MET',
        message: gate.message,
        data: {
          requiredMinutes: gate.requiredMinutes,
          workedMinutes: gate.workedMinutes,
          shortfallMinutes: gate.shortfallMinutes,
        },
      });
    }

    // One engine decides this, the same one the reports and the "update older
    // entries" sweep use. Three separate implementations of "was this a full
    // day" is how the calendar and the report come to disagree.
    //
    // Days before the effective date keep the old rule, so switching the policy
    // on cannot change how this afternoon is judged against a month that has
    // already been reported.
    let status = record.status;
    const ruleLive = !ruleCfg.ruleEffectiveFrom || today >= ruleCfg.ruleEffectiveFrom;
    if (isFinite(workingHours) && record.status !== 'on_duty') {
      if (ruleLive) {
        status = classifyDay({
          workedHours: workingHours,
          hasPunch: true,
          leavePortion: Number(dayFacts.leave_portion) || 0,
          permissionHours: Number(dayFacts.permission_hours) || 0,
          onDuty: dayFacts.on_duty === true,
          lateMinutes: Number(record.late_minutes) || 0,
          graceMinutes: Number(dayFacts.grace) || 0,
          cfg: ruleCfg,
          shiftHours: dayFacts.shift_hours === null || dayFacts.shift_hours === undefined
            ? null : Number(dayFacts.shift_hours),
        }).status;
      } else {
        const legacy = await pool.query('SELECT half_day_hours, full_day_hours FROM settings LIMIT 1');
        const halfDayHours = parseFloat(legacy.rows[0]?.half_day_hours) || 4;
        const fullDayHours = parseFloat(legacy.rows[0]?.full_day_hours) || 7.5;
        if (workingHours < halfDayHours) status = 'absent';
        else if (workingHours < fullDayHours) status = 'half-day';
        else status = record.late_minutes > 0 ? 'late' : 'present';
      }
    }

    // Race-safe: only write check_out if it's still NULL. Two concurrent
    // checkout requests both passed the SELECT-and-400 guard above; one
    // will succeed and one will return a 409 instead of double-writing
    // working_hours (which used to overstate the day).
    const up = await pool.query(
      `UPDATE attendance
       SET check_out=$1, check_out_location=$2, check_out_latitude=$3, check_out_longitude=$4,
           working_hours=$5, status=$6, updated_at=NOW()
       WHERE id=$7 AND check_out IS NULL
       RETURNING id as "_id", check_in as "checkIn", check_out as "checkOut",
                 working_hours as "workingHours", status, late_minutes as "lateMinutes"`,
      [now, location, latitude||null, longitude||null, workingHours, status, record.id]
    );
    if (up.rows.length === 0) {
      return res.status(409).json({ success: false, message: 'Already checked out' });
    }

    // The shift end is resolved inside the alert rather than fetched here — the
    // checkout handler should not grow a join to satisfy a switch that is off
    // by default.
    attendanceAlerts.fire('early_check_out', {
      employeeId: req.user._id, date: today, checkOutAt: now,
    });

    // Update the open session with checkout time and hours (soft-fail)
    // Carries the same location/latitude/longitude just written to the
    // day-level row above, for the same reason the check-in session insert
    // now does too — otherwise a session with no GPS fix never got any
    // location at all, even though the day row already had one.
    try {
      await pool.query(
        `UPDATE attendance_sessions SET check_out = $1, session_hours = $2,
                check_out_location = $3, check_out_latitude = $4, check_out_longitude = $5
         WHERE id = (SELECT id FROM attendance_sessions WHERE attendance_id = $6 AND check_out IS NULL ORDER BY check_in DESC LIMIT 1)`,
        [now, sessionHours, location, latitude || null, longitude || null, up.rows[0]._id]
      );
    } catch (err) {
      logger.error({ err: err.message, attendanceId: up.rows[0]._id }, '[attendance] session checkout update failed');
    }

    res.json({ success: true, data: up.rows[0], message: 'Checked out successfully' });

    // ── Feed Entry — fire after response ──
    setImmediate(async () => {
      try {
        const { createFeedEntry } = require('./feeds');
        const totalH = Math.floor(workingHours);
        const totalM = Math.round((workingHours - totalH) * 60);
        const timeLabel = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
        await createFeedEntry(
          req.user._id,
          'checkout',
          'Attendance',
          `Checked out at ${timeLabel} — ${totalH}h ${totalM}m worked`,
          '🔵'
        );
      } catch (_) {}
    });
  } catch (err) {
    serverError(res, err);
  }
});

// ── PATCH location (background GPS update after fast check-in/out) ───────────
// The frontend fires check-in/out immediately with null coords, then patches
// the location once GPS resolves (~2-5s later) so the UI never waits for GPS.
router.patch('/location', async (req, res) => {
  try {
    const { type, latitude, longitude, accuracy } = req.body;
    // A legitimate fix of exactly 0 is falsy in JS — != null is required so
    // it isn't rejected as "missing" alongside the real missing cases.
    if (latitude == null || longitude == null || !['checkin', 'checkout'].includes(type)) {
      return res.status(400).json({ success: false });
    }
    const today = todayStr();
    let locLabel = `GPS (${parseFloat(latitude).toFixed(4)}, ${parseFloat(longitude).toFixed(4)})`;
    if (type === 'checkin') {
      /* WHERE THE CLASSIFICATION ACTUALLY LANDS, most of the time.
       *
       * The punch is recorded before location is asked for, on purpose: a
       * consent prompt nobody answers must never swallow somebody's
       * check-in. That means the row is written with no coordinates and
       * cannot be placed yet. The fix arrives here a second or two later,
       * and this is the first moment the question can be answered at all.
       *
       * So the mode is resolved again here and written over whatever the
       * punch could manage — which for anyone who grants location is the
       * difference between every day reading "unknown" and every day
       * reading the truth. */
      let placement = { mode: null };
      try {
        const who = await pool.query(`SELECT is_remote AS "isRemote" FROM employees WHERE id=$1`, [req.user._id]);
        placement = await classifyPunch({
          latitude, longitude, accuracy, ip: req.ip, date: today,
          employee: { id: req.user._id, isRemote: who.rows[0]?.isRemote === true },
        });
      } catch (err) {
        logger.warn({ err: err.message }, '[attendance] work mode not resolved on location patch');
      }
      if (placement.locationName) locLabel = placement.locationName;
      else if (placement.mode === 'wfh') locLabel = 'Work From Home';

      await pool.query(
        `UPDATE attendance
            SET check_in_location=$1, check_in_latitude=$2, check_in_longitude=$3,
                /* Same rule as the UPSERT in POST /checkin: 'unknown' is a
                 * worse answer than an already-confident 'office'/'wfh', so a
                 * vague GPS fix arriving after the office network already
                 * placed the punch must not be allowed to erase that. */
                work_mode = CASE
                  WHEN $6::varchar IS NULL THEN work_mode
                  WHEN $10::varchar IS NULL AND (work_mode_source IS NOT NULL OR (work_mode IN ('office','wfh') AND $6 = 'unknown')) THEN work_mode
                  ELSE $6
                END,
                work_mode_source = CASE
                  WHEN $6::varchar IS NULL THEN work_mode_source
                  WHEN $10::varchar IS NULL AND (work_mode_source IS NOT NULL OR (work_mode IN ('office','wfh') AND $6 = 'unknown')) THEN work_mode_source
                  ELSE $10
                END,
                work_location_resolved_id = CASE
                  WHEN $6::varchar IS NULL THEN work_location_resolved_id
                  WHEN $10::varchar IS NULL AND (work_mode_source IS NOT NULL OR (work_mode IN ('office','wfh') AND $6 = 'unknown')) THEN work_location_resolved_id
                  ELSE $7
                END,
                location_distance_meters = COALESCE($8, location_distance_meters),
                location_accuracy_meters = COALESCE($9, location_accuracy_meters),
                updated_at=NOW()
          WHERE employee_id=$4 AND date=$5::date`,
        [locLabel, latitude, longitude, req.user._id, today,
         // Writes the real verdict, including the literal 'unknown' — the
         // CASE above (not a plain COALESCE) is what protects an existing
         // confident answer from being overwritten by it.
         placement.mode || null,
         placement.locationId || null,
         placement.distance ?? null, placement.accuracy ?? null,
         placement.source || null]
      );
      /* The day's attendance row only ever has room for one check-in
       * location, so a re-check-in later the same day would otherwise
       * silently overwrite an earlier session's location with its own.
       * attendance_sessions has one row per check-in/check-out pair
       * already — this gives each of those its own place to keep it,
       * matching whichever session this location arrived for: the most
       * recently opened one. */
      await pool.query(
        `UPDATE attendance_sessions
            SET check_in_location=$1, check_in_latitude=$2, check_in_longitude=$3, check_in_accuracy_meters=$6
          WHERE id = (SELECT id FROM attendance_sessions
                       WHERE employee_id=$4 AND date=$5::date
                       ORDER BY check_in DESC LIMIT 1)`,
        [locLabel, latitude, longitude, req.user._id, today, accuracy ?? null]
      );
    } else {
      await pool.query(
        `UPDATE attendance SET check_out_location=$1, check_out_latitude=$2, check_out_longitude=$3, updated_at=NOW()
         WHERE employee_id=$4 AND date=$5::date`,
        [locLabel, latitude, longitude, req.user._id, today]
      );
      await pool.query(
        `UPDATE attendance_sessions
            SET check_out_location=$1, check_out_latitude=$2, check_out_longitude=$3, check_out_accuracy_meters=$6
          WHERE id = (SELECT id FROM attendance_sessions
                       WHERE employee_id=$4 AND date=$5::date AND check_out IS NOT NULL
                       ORDER BY check_out DESC LIMIT 1)`,
        [locLabel, latitude, longitude, req.user._id, today, accuracy ?? null]
      );
    }
    res.json({ success: true });
  } catch (err) {
    /* Was a bare `{ success: false }` with no message and nothing logged — the
     * browser learned nothing and neither did the log, so a broken location
     * update would have stayed invisible indefinitely. */
    serverError(res, err);
  }
});

// ── GET my attendance (monthly) ───────────────────────────────────────────────
// Computes lateMinutes ON THE FLY from check-in vs. the employee's current
// shift start time. This handles two cases the stored late_minutes can't:
//   • Older rows from before the late-detection logic existed (NULL in DB).
//   • New rows where the check-in fell inside the 15-min grace period — we
//     don't flip status to 'late' in that case (preserves the grace-period
//     semantics) but the UI still wants to show "Late by 00:02" like Zoho.
// The stored column remains the source of truth for the status flag and
// daily reports; the computed value is purely a display helper.
router.get('/my', async (req, res) => {
  try {
    const { month, year, employeeId } = req.query;
    const now = new Date();
    const parsedM = parseInt(month, 10);
    const m = Number.isFinite(parsedM) ? parsedM : now.getMonth();
    const y = parseInt(year, 10) || now.getFullYear();

    const start = toDateStr(new Date(y, m, 1));
    const end   = toDateStr(new Date(y, m + 1, 0));

    const empId = await resolveEmployeeId(req, res, employeeId);
    if (!empId) return;

    // Read the org timezone from settings (defaults to DEFAULT_TZ) so the
    // SQL EXTRACT below returns the wall-clock time the employee actually
    // saw when they checked in, not whatever timezone the backend container
    // happens to be running in. Without this, a UTC server treats a 10:17
    // IST check-in as 04:47 and computes negative lateness → "Late by"
    // never renders for legitimately-late rows.
    const [attRes, shiftRes, sRes] = await Promise.all([
      pool.query(
        /* date is rendered, so it leaves here as a plain YYYY-MM-DD string.
         * As a DATE column pg hands back a JS Date, which JSON turns into
         * "2026-09-01T00:00:00.000Z" — and every caller that built a date
         * from it got Invalid Date. Fixed at the source rather than by making
         * each screen slice the string. */
        `SELECT id as "_id", to_char(date, 'YYYY-MM-DD') as date,
                check_in as "checkIn", check_out as "checkOut",
                session_started_at as "sessionStartedAt",
                working_hours as "workingHours", status,
                late_minutes as "lateMinutes",
                check_in_location as "checkInLocation",
                check_out_location as "checkOutLocation",
                -- The punch's coordinates, for the day-detail panel. The
                -- *_location columns hold a LABEL ('Office', 'GPS (12.9716,
                -- 77.5946)'), never a street address — only these can be
                -- resolved to one or opened on a map.
                check_in_latitude  as "checkInLat",  check_in_longitude  as "checkInLng",
                check_out_latitude as "checkOutLat", check_out_longitude as "checkOutLng",
                location_accuracy_meters as "checkInAccuracy",
                source,
                -- Compute minutes-past-midnight in IST (default; overridden
                -- below if settings.timezone differs). PG's AT TIME ZONE on
                -- a TIMESTAMPTZ converts to that zone's wall clock.
                -- check_in is a plain TIMESTAMP storing the UTC wall-clock
                -- (Node sends NOW() as TIMESTAMPTZ, PG drops the TZ on insert
                -- into a TIMESTAMP column using the session TZ — UTC in
                -- Docker). So we first tag it AS UTC, then convert TO the
                -- org timezone. A single AT TIME ZONE on a TIMESTAMP runs
                -- the conversion the WRONG way (treats the value as being
                -- in that zone, converts to UTC) — that's the bug that
                -- showed "Late by 13:47" for a real 47-min lateness.
                CASE WHEN check_in IS NULL THEN NULL ELSE
                  (EXTRACT(HOUR   FROM check_in AT TIME ZONE 'UTC' AT TIME ZONE COALESCE($4::text, '${DEFAULT_TZ}')) * 60 +
                   EXTRACT(MINUTE FROM check_in AT TIME ZONE 'UTC' AT TIME ZONE COALESCE($4::text, '${DEFAULT_TZ}')))::int
                END AS "checkInMins"
           FROM attendance
          WHERE employee_id=$1 AND date>=$2::date AND date<=$3::date
          ORDER BY date ASC`,
        [empId, start, end, null]
      ),
      pool.query(
        `SELECT s.start_time
           FROM employees e LEFT JOIN shifts s ON s.id = e.shift_id
          WHERE e.id = $1`,
        [empId]
      ),
      pool.query(`SELECT late_after_minutes, timezone FROM settings LIMIT 1`),
    ]);

    const tz         = sRes.rows[0]?.timezone || DEFAULT_TZ;
    const shiftStart = shiftRes.rows[0]?.start_time || null;
    const lateAfter  = sRes.rows[0]?.late_after_minutes || 570; // 09:30 AM default

    const shiftStartMins = shiftStart
      ? (() => { const [h, mi] = String(shiftStart).split(':').map(Number); return h * 60 + (mi || 0); })()
      : lateAfter;

    // Re-run the same query with the resolved tz so EXTRACT uses the org's
    // configured timezone instead of the default (only matters for orgs
    // that override the default; the extra round-trip cost is negligible).
    let rows = attRes.rows;
    if (tz !== DEFAULT_TZ) {
      const r2 = await pool.query(
        `SELECT id as "_id", to_char(date, 'YYYY-MM-DD') as date,
                check_in as "checkIn", check_out as "checkOut",
                session_started_at as "sessionStartedAt",
                working_hours as "workingHours", status,
                late_minutes as "lateMinutes",
                check_in_location as "checkInLocation",
                check_out_location as "checkOutLocation",
                check_in_latitude  as "checkInLat",  check_in_longitude  as "checkInLng",
                check_out_latitude as "checkOutLat", check_out_longitude as "checkOutLng",
                location_accuracy_meters as "checkInAccuracy",
                source,
                CASE WHEN check_in IS NULL THEN NULL ELSE
                  (EXTRACT(HOUR   FROM check_in AT TIME ZONE $4::text) * 60 +
                   EXTRACT(MINUTE FROM check_in AT TIME ZONE $4::text))::int
                END AS "checkInMins"
           FROM attendance
          WHERE employee_id=$1 AND date>=$2::date AND date<=$3::date
          ORDER BY date ASC`,
        [empId, start, end, tz]
      );
      rows = r2.rows;
    }

    /* One migration created the coordinate columns as DOUBLE PRECISION and
     * another as NUMERIC, and pg hands NUMERIC back as a string — so whether a
     * caller receives a number or a string depends on which migration built
     * the database it is talking to. Settled here, once. */
    const coord = v => (v === null || v === undefined || v === '' ? null : Number(v));

    // Fetch sessions for each attendance record in the date range. Each
    // session carries its own location now — the day-level attendance row
    // only ever has one check-in and one check-out slot, so a re-check-in
    // later the same day used to silently overwrite an earlier session's
    // location with its own. See migrate_session_location.js.
    const sessionsByAtt = {};
    try {
      const sessRes = await pool.query(
        `SELECT attendance_id, id, check_in as "checkIn", check_out as "checkOut", session_hours as "sessionHours",
                check_in_location as "checkInLocation", check_in_latitude as "checkInLat", check_in_longitude as "checkInLng",
                check_in_accuracy_meters as "checkInAccuracy",
                check_out_location as "checkOutLocation", check_out_latitude as "checkOutLat", check_out_longitude as "checkOutLng",
                check_out_accuracy_meters as "checkOutAccuracy"
         FROM attendance_sessions WHERE employee_id = $1 AND date >= $2 AND date <= $3 ORDER BY check_in ASC`,
        [empId, start, end]
      );
      sessRes.rows.forEach(s => {
        if (!sessionsByAtt[s.attendance_id]) sessionsByAtt[s.attendance_id] = [];
        const { attendance_id, ...sData } = s;
        sessionsByAtt[s.attendance_id].push({
          ...sData,
          checkInLat:  coord(sData.checkInLat),
          checkInLng:  coord(sData.checkInLng),
          checkInAccuracy: coord(sData.checkInAccuracy),
          checkOutLat: coord(sData.checkOutLat),
          checkOutLng: coord(sData.checkOutLng),
          checkOutAccuracy: coord(sData.checkOutAccuracy),
        });
      });
    } catch (err) {
      logger.error({ err: err.message, employeeId: empId }, '[attendance] sessions range query failed');
    }

    /* Approved permission covering the start of the shift moves the deadline
     * a punch is judged against — see utils/lateness.js. Read for the whole
     * range in one query and bucketed by date, so this stays one round trip
     * however long the month is. */
    const permsByDate = {};
    try {
      const permRes = await pool.query(
        `SELECT to_char(start_date, 'YYYY-MM-DD') AS date,
                start_time AS "startTime", end_time AS "endTime"
           FROM leaves
          WHERE employee_id = $1 AND leave_type = 'permission' AND status = 'approved'
            AND start_date >= $2::date AND start_date <= $3::date`,
        [empId, start, end]
      );
      permRes.rows.forEach(p => {
        (permsByDate[p.date] = permsByDate[p.date] || []).push(p);
      });
    } catch (err) {
      logger.error({ err: err.message, employeeId: empId }, '[attendance] permission range query failed');
    }

    const mapped = rows.map(r => {
      /* Compute lateness from the SQL-extracted check-in minutes
       * (timezone-correct), against the deadline approved permission leaves
       * them with rather than the bare shift start.
       *
       * The stored value is no longer max()'d in. It was written by an older
       * check-in that measured from shift start and knew nothing about
       * permission, so taking the larger of the two would reinstate exactly
       * the figure this is correcting — "never under-report" and "do not
       * count approved time off as lateness" point opposite ways, and the
       * approval is the stronger claim. */
      const lateMinutes = lateMinutesFor({
        checkInMins: r.checkInMins,
        shiftStartMins,
        permissions: permsByDate[r.date] || [],
      });
      const { checkInMins, ...rest } = r; // drop the helper column from response
      return {
        ...rest,
        workingHours: Number(rest.workingHours) || 0,
        lateMinutes,
        checkInLat:  coord(rest.checkInLat),
        checkInLng:  coord(rest.checkInLng),
        checkInAccuracy: coord(rest.checkInAccuracy),
        checkOutLat: coord(rest.checkOutLat),
        checkOutLng: coord(rest.checkOutLng),
        sessions: sessionsByAtt[r._id] || [],
      };
    });

    /* The month's SHAPE, not only its punches.
     *
     * This returned rows from the attendance table and nothing else, so a
     * screen drawing it showed three lines for a seven-day week: a weekend
     * looked identical to a day somebody simply did not come in, and an
     * absence was invisible because absence is the absence of a row. The
     * reference draws every day of the period and labels the ones nobody was
     * expected to work.
     *
     * Sent alongside `data` rather than merged into it: the punches are still
     * exactly what they were, so every existing caller is unaffected. */
    let calendar = [];
    try {
      const [weekend, holRes, empScopeRes] = await Promise.all([
        loadWeekendResolver(),
        // Scoped the same way sandwichLeave.js reads holidays: one row per
        // date can carry several holidays.holiday_scopes entries, because a
        // holiday (or an Exception Working Day override) can be limited to a
        // location and/or a shift rather than applying company-wide.
        pool.query(
          `SELECT h.date::text AS ymd, h.name, h.type, h.preference,
                  COALESCE(ARRAY_AGG(s.ref_id::text) FILTER (WHERE s.kind = 'location'), '{}') AS location_ids,
                  COALESCE(ARRAY_AGG(s.ref_id::text) FILTER (WHERE s.kind = 'shift'), '{}') AS shift_ids
             FROM holidays h
             LEFT JOIN holiday_scopes s ON s.holiday_id = h.id
            WHERE h.date >= $1::date AND h.date <= $2::date
            GROUP BY h.id, h.date, h.name, h.type, h.preference`,
          [start, end]),
        pool.query(
          `SELECT work_location_id AS "workLocationId", shift_id AS "shiftId" FROM employees WHERE id = $1`,
          [empId]),
      ]);
      const employee = empScopeRes.rows[0] || {};
      const holMap = new Map();
      for (const h of holRes.rows) {
        if (!holMap.has(h.ymd)) holMap.set(h.ymd, []);
        holMap.get(h.ymd).push({ name: h.name, type: h.type, preference: h.preference, locationIds: h.location_ids || [], shiftIds: h.shift_ids || [] });
      }
      const last = new Date(y, m + 1, 0).getDate();
      for (let d = 1; d <= last; d++) {
        const ymd = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        // The type actually in force for THIS employee on this date — a
        // working_day exception scoped to a different location/shift must
        // not touch somebody it was never meant for.
        const type = holidayTypeFor(holMap, ymd, employee);
        const closes = holidayClosesOffice(type);
        // An explicit working-day override beats the weekend rules; it must
        // read as an ordinary working day even on a day they'd otherwise be off.
        const kind = closes ? 'holiday'
          : type === 'working_day' ? 'working'
          : (weekend.isWeekend(new Date(y, m, d)) ? 'weekend' : 'working');
        const holidayRow = closes ? (holMap.get(ymd) || []).find(h => h.type === type) : null;
        calendar.push({ date: ymd, kind, holidayName: holidayRow?.name || null });
      }
    } catch (err) {
      /* Additive. A month still lists its punches if the calendar cannot be
       * resolved — an empty array reads as "not known", and the screen falls
       * back to showing the days it does have. */
      logger.warn({ err: err.message }, '[attendance] month calendar unavailable');
    }

    res.json({ success: true, data: mapped, calendar });
  } catch (err) {
    serverError(res, err);
  }
});

// ── GET team attendance ───────────────────────────────────────────────────────
router.get('/team', authorize('admin', 'director', 'hr_admin', 'manager', 'team_incharge'), async (req, res) => {
  try {
    const { date, department, employeeId } = req.query;
    const targetDate = date || todayStr();

    let empQuery = 'WHERE e.status = \'active\'';
    let empParams = [];
    let empIdx = 1;

    if (department) { empQuery += ` AND e.department = $${empIdx++}`; empParams.push(department); }
    // The same people every other Team read shows: reporting manager OR
    // approving authority, and with ?scope=all everybody below them.
    const team = reportsScope(req.user, 'e', empIdx, teamScope(req));
    empQuery += team.clause; empParams.push(...team.params); empIdx += team.params.length;

    const [employeesRes, weekend] = await Promise.all([
      pool.query(
        `SELECT e.id as "_id", e.first_name as "firstName", e.last_name as "lastName",
         e.department, e.employee_id as "employeeId", e.designation, e.photo_url as "photoUrl",
         e.phone,
         json_build_object('name', s.name, 'start_time', s.start_time, 'end_time', s.end_time) as shift
         FROM employees e
         LEFT JOIN shifts s ON e.shift_id = s.id
         ${empQuery}`,
        empParams
      ),
      loadWeekendResolver(),
    ]);

    // Same weekend determination as /summary — org-wide rule, so one flag
    // covers the whole team view rather than a per-employee lookup. The
    // resolver prefers weekend_rules and falls back to the work calendar's
    // work week, which is Mon-Sat here rather than the old hardcoded Mon-Fri.
    const isWeekendDay = weekend.isWeekend(new Date(targetDate));

    let attQuery = 'WHERE a.date = $1::date';
    let attParams = [targetDate];
    let attIdx = 2;

    // ?employeeId= used to skip the reporting-line narrowing applied to the
    // employee list above, so a manager could name anybody in the org and get
    // their day back. The override is scoped like every other one now.
    if (employeeId) {
      const empId = await resolveEmployeeId(req, res, employeeId);
      if (!empId) return;
      attQuery += ` AND a.employee_id = $${attIdx++}`;
      attParams.push(empId);
    } else if (employeesRes.rows.length > 0) {
      const ids = employeesRes.rows.map(e => e._id);
      attQuery += ` AND a.employee_id = ANY($${attIdx++})`;
      attParams.push(ids);
    } else {
      return res.json({ success: true, data: [], employees: [] });
    }

    const attRes = await pool.query(
      `SELECT a.id as "_id", a.date, a.check_in as "checkIn", a.check_out as "checkOut",
       a.working_hours as "workingHours", a.status, a.late_minutes as "lateMinutes",
       a.check_in_location as "checkInLocation",
       json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
         'department', e.department, 'employeeId', e.employee_id, 'photoUrl', e.photo_url) as employee
       FROM attendance a
       JOIN employees e ON a.employee_id = e.id
       ${attQuery}`,
      attParams
    );

    const mapped = attRes.rows.map(r => ({
      ...r,
      workingHours: Number(r.workingHours) || 0
    }));

    res.json({ success: true, data: mapped, employees: employeesRes.rows, isWeekend: isWeekendDay });
  } catch (err) {
    serverError(res, err);
  }
});

// ── GET attendance summary ─────────────────────────────────────────────────────
// Accepts EITHER (startDate, endDate) OR legacy (month, year). The week-view
// in MyAttendance passes a 7-day range so the counts reflect what's visible —
// previously /summary always ran a full-month query, which is why a weekly
// view was showing "Weekend 10 Days" (the whole month, not the week).
//
// Counts returned: present, absent, late, halfDay, leave, holidays, onDuty,
// weekend, payableDays, totalHours, totalLateMinutes.
//   • Weekend uses weekend_rules when available, otherwise settings.working_days,
//     otherwise falls back to Sun + (1st/3rd Sat). Whatever convention is
//     active at the rest of the app applies here too.
//   • Holidays is a separate count via the holidays table for the same range.
//   • payableDays excludes future days (a day in the future isn't payable yet)
//     AND today if the day is still in progress (no check-out).
router.get('/summary', async (req, res) => {
  try {
    const { startDate, endDate, month, year, employeeId } = req.query;
    const now = new Date();

    // Resolve the date range. If startDate+endDate provided, honour them;
    // otherwise compute the full month from month+year (legacy callers).
    let start, end;
    if (startDate && endDate) {
      start = startDate;
      end   = endDate;
    } else {
      const m = month !== undefined ? parseInt(month) : now.getMonth();
      const y = parseInt(year) || now.getFullYear();
      start = toDateStr(new Date(y, m, 1));
      end   = toDateStr(new Date(y, m + 1, 0));
    }

    const empId = await resolveEmployeeId(req, res, employeeId);
    if (!empId) return;

    // Pull attendance + holidays + settings + weekend_rules in parallel.
    // settings.working_days is the simplest weekend source; if weekend_rules
    // is populated we prefer that (richer recurrence patterns).
    const [attRes, hRes, weekend, leavesRes, empScopeRes] = await Promise.all([
      pool.query(
        'SELECT date, status, working_hours, late_minutes, check_in, check_out FROM attendance WHERE employee_id=$1 AND date>=$2::date AND date<=$3::date',
        [empId, start, end]
      ),
      // Scoped the same way /my reads holidays — a working_day exception (or
      // a closing holiday) can be limited to a location and/or shift rather
      // than applying to everybody.
      pool.query(
        `SELECT h.date::text AS ymd, h.type, h.preference,
                COALESCE(ARRAY_AGG(s.ref_id::text) FILTER (WHERE s.kind = 'location'), '{}') AS location_ids,
                COALESCE(ARRAY_AGG(s.ref_id::text) FILTER (WHERE s.kind = 'shift'), '{}') AS shift_ids
           FROM holidays h
           LEFT JOIN holiday_scopes s ON s.holiday_id = h.id
          WHERE h.date >= $1::date AND h.date <= $2::date
          GROUP BY h.id, h.date, h.type, h.preference`,
        [start, end]
      ),
      loadWeekendResolver(),
      // Approved leaves overlapping the range, clipped to it and prorated the
      // same way payroll's lopDaysForRange does — a leave that only partially
      // falls inside [start,end] shouldn't count its full total_days here.
      pool.query(
        `SELECT l.leave_type,
                COALESCE(SUM(
                  ROUND(
                    l.total_days::numeric *
                    (LEAST(l.end_date, $3::date) - GREATEST(l.start_date, $2::date) + 1.0) /
                    NULLIF((l.end_date - l.start_date + 1)::numeric, 0)
                  , 2)
                ), 0) AS days
           FROM leaves l
          WHERE l.employee_id = $1
            AND l.status = 'approved'
            AND l.leave_type != 'permission'
            AND l.start_date <= $3::date AND l.end_date >= $2::date
          GROUP BY l.leave_type`,
        [empId, start, end]
      ),
      pool.query(
        `SELECT work_location_id AS "workLocationId", shift_id AS "shiftId" FROM employees WHERE id = $1`,
        [empId]
      ),
    ]);

    // weekend_rules takes precedence; with none configured this falls back to
    // the work calendar's work week rather than a hardcoded Mon-Fri, which
    // was counting every Saturday as a weekend in a Mon-Sat organisation.
    const isWeekend = d => weekend.isWeekend(d);

    const employee = empScopeRes.rows[0] || {};
    const holMap = new Map();
    for (const h of hRes.rows) {
      if (!holMap.has(h.ymd)) holMap.set(h.ymd, []);
      holMap.get(h.ymd).push({ type: h.type, preference: h.preference, locationIds: h.location_ids || [], shiftIds: h.shift_ids || [] });
    }
    const attByDate    = new Map(attRes.rows.map(r => [toDateStr(new Date(r.date)), r]));

    const today = toDateStr(now);
    let weekendDays = 0, holidayDays = 0, payableDays = 0;

    const cur = new Date(start);
    const stop = new Date(end);
    while (cur <= stop) {
      const dStr = toDateStr(cur);
      // The type actually in force for THIS employee on this date — see /my
      // for why this has to be scope-aware. An explicit working-day override
      // beats the weekend rules, so it must never inflate the weekend count.
      const type = holidayTypeFor(holMap, dStr, employee);
      const wknd = type === 'working_day' ? false : isWeekend(cur);
      const hol  = holidayClosesOffice(type);
      if (wknd) weekendDays++;
      if (hol)  holidayDays++;

      // Payable: any past-or-today day that isn't a weekend. Future days don't
      // count; "today" counts even if check-out hasn't happened yet (Zoho
      // treats the current day as payable once it begins).
      //
      // A company holiday is deliberately INSIDE this count. It isn't a working
      // day, but it is a paid day off, and this figure is about what the month
      // pays for, not about who was expected at a desk. `hol` is read and not
      // tested here for exactly that reason — leaving it out would quietly cut
      // a day's pay for every holiday in the range.
      if (!wknd && dStr <= today) payableDays++;
      cur.setDate(cur.getDate() + 1);
    }

    // Paid vs unpaid leave days come from the leaves table directly — nothing
    // ever writes status='leave' into the attendance table on approval, so
    // deriving these from attendance rows would always read zero.
    let paidLeaveDays = 0, unpaidLeaveDays = 0;
    leavesRes.rows.forEach(r => {
      const days = parseFloat(r.days) || 0;
      if (r.leave_type === 'unpaid') unpaidLeaveDays += days;
      else paidLeaveDays += days;
    });

    const summary = {
      present: 0, absent: 0, late: 0, halfDay: 0, leave: paidLeaveDays, unpaid: unpaidLeaveDays,
      onDuty: 0, holidays: holidayDays, weekend: weekendDays,
      payableDays,
      totalHours: 0, totalLateMinutes: 0,
    };
    // Present-day counting follows Zoho's convention: a day only counts
    // once the employee has checked OUT. An in-progress day (checked in
    // but not yet out) is still on the clock and doesn't tally — otherwise
    // a week with one fully-worked day + one in-progress day would
    // misleadingly say "Present 2 Days".
    attRes.rows.forEach(r => {
      const completed = !!r.check_out;
      switch (r.status) {
        case 'present':  if (completed) summary.present++; break;
        case 'absent':   summary.absent++; break;
        case 'late':     summary.late++; if (completed) summary.present++; break;
        case 'half-day': if (completed) summary.halfDay++; break;
        case 'on_duty':
        case 'on-duty':  summary.onDuty++; break;
        default: break;
      }
      summary.totalHours       += Number(r.working_hours) || 0;
      summary.totalLateMinutes += r.late_minutes || 0;
    });
    summary.totalHours = Math.round(summary.totalHours * 100) / 100;

    res.json({ success: true, data: summary, range: { start, end } });
  } catch (err) {
    serverError(res, err);
  }
});

// Recurrence-aware weekend rule matcher (matches the frontend's
// utils/weekendRules.js logic — kept simple, no end-date handling because
// that wasn't enforced on the frontend either).
function ruleMatches(rule, date) {
  const dayMap = ['sun','mon','tue','wed','thu','fri','sat'];
  const dow = dayMap[date.getDay()];
  const days = Array.isArray(rule.days_of_week) ? rule.days_of_week.map(d => String(d).toLowerCase()) : [];
  if (!days.includes(dow)) return false;

  const startDate = rule.start_date ? new Date(rule.start_date) : null;
  if (startDate && date < startDate) return false;

  const weeksOfMonth = Array.isArray(rule.weeks_of_month) ? rule.weeks_of_month.map(Number) : [];
  if (weeksOfMonth.length > 0) {
    // Which occurrence of this weekday is it in the month? (1st, 2nd, 3rd …)
    const occurrence = Math.floor((date.getDate() - 1) / 7) + 1;
    if (!weeksOfMonth.includes(occurrence)) return false;
  }

  const interval = Math.max(1, parseInt(rule.interval_weeks) || 1);
  if (interval > 1 && startDate) {
    const msPerWeek = 7 * 24 * 60 * 60 * 1000;
    const weeksSinceStart = Math.floor((date - startDate) / msPerWeek);
    if (weeksSinceStart % interval !== 0) return false;
  }
  return true;
}

// ── GET /attendance/export?startDate=&endDate= ──────────────────────────────
// CSV export of the caller's own attendance for the given range. Columns match
// what Zoho's export gives: Employee Id, Name, Date, First Check-In, Last
// Check-Out, Total Hours, Payable Hours, Status, Shift, Reason, Description.
router.get('/export', async (req, res) => {
  try {
    const { startDate, endDate, employeeId } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({ success: false, message: 'startDate and endDate required (YYYY-MM-DD)' });
    }
    const empId = await resolveEmployeeId(req, res, employeeId);
    if (!empId) return;

    const r = await pool.query(
      `SELECT e.employee_id AS "employeeId",
              e.first_name || ' ' || COALESCE(e.last_name,'') AS name,
              a.date, a.check_in AS "checkIn", a.check_out AS "checkOut",
              a.working_hours AS "workingHours", a.status,
              s.name AS "shiftName", s.start_time AS "shiftStart", s.end_time AS "shiftEnd",
              a.late_minutes AS "lateMinutes", a.notes
         FROM attendance a
         JOIN employees e ON e.id = a.employee_id
    -- The shift stamped on the row when it was created, falling back to the
    -- employee's current one for rows written before stamping existed. Reading
    -- e.shift_id alone rewrote history: move someone to a new shift and every
    -- past report showed them against hours they were never on.
    LEFT JOIN shifts s    ON s.id = COALESCE(a.shift_id, e.shift_id)
        WHERE a.employee_id = $1::uuid
          AND a.date >= $2::date AND a.date <= $3::date
        ORDER BY a.date ASC`,
      [empId, startDate, endDate]
    );

    const fmtTime = (t) => (t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
    const csvEscape = (v) => {
      if (v == null) return '';
      const s = String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const header = ['Employee Id','Name','Date','First Check-In','Last Check-Out',
                    'Total Hours','Status','Shift','Late By (min)','Notes'];
    const lines = [header.join(',')];

    for (const row of r.rows) {
      const shift = row.shiftName ? `${row.shiftName} (${row.shiftStart || ''}-${row.shiftEnd || ''})` : '';
      lines.push([
        csvEscape(row.employeeId),
        csvEscape(row.name),
        csvEscape(toDateStr(new Date(row.date))),
        csvEscape(fmtTime(row.checkIn)),
        csvEscape(fmtTime(row.checkOut)),
        csvEscape(row.workingHours != null ? Number(row.workingHours).toFixed(2) : ''),
        csvEscape(row.status || ''),
        csvEscape(shift),
        csvEscape(row.lateMinutes || 0),
        csvEscape(row.notes || ''),
      ].join(','));
    }

    const filename = `attendance_${startDate}_to_${endDate}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(lines.join('\n'));
  } catch (err) {
    serverError(res, err);
  }
});

// ── GET holidays via attendance route (alias for leave summary) ───────────────
router.get('/holidays', async (req, res) => {
  try {
    const year = parseInt(req.query.year) || new Date().getFullYear();
    // `is_optional` was selected here and the column has never existed, so this
    // route answered 500 to every request it ever served. Optionality lives in
    // `type`: a restricted holiday is the one an employee may choose to take.
    const r = await pool.query(
      `SELECT id as "_id", name, date, description, type,
              (type = 'restricted') AS "isOptional"
       FROM holidays
       WHERE EXTRACT(YEAR FROM date) = $1
       ORDER BY date ASC`,
      [year]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) {
    // Logged, not just swallowed. The generic reply with no log is why a
    // permanently broken query went unnoticed.
    logger.error({ err: err.message }, '[attendance] holidays list failed');
    serverError(res, err);
  }
});

// ── Attendance location logs ────────────────────────────────────────────────
// Additive history of where each check-in / check-out happened. POSTed by the
// client right after a successful check-in/out (never blocks that flow), and
// listed back on the Location page. The existing check-in/out endpoints above
// are untouched.

// Log a captured location for the signed-in user.
router.post('/location', async (req, res) => {
  try {
    const { type, latitude, longitude, accuracy, location, permissionStatus } = req.body;
    if (!['checkin', 'checkout'].includes(type)) {
      return res.status(400).json({ success: false, message: 'Invalid type — use checkin or checkout' });
    }
    const r = await pool.query(
      `INSERT INTO attendance_location_logs
         (employee_id, type, latitude, longitude, accuracy, location_label, permission_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [req.user._id, type,
       latitude ?? null, longitude ?? null, accuracy ?? null,
       location || null, permissionStatus || null]
    );
    res.json({ success: true, id: r.rows[0].id });
  } catch (err) {
    logger.error({ err: err.message }, '[attendance] location log failed');
    res.status(500).json({ success: false, message: 'Failed to log location' });
  }
});

// Location history. Scope: HR / Super Admin see everyone (optionally filtered by
// employeeId); Employees and Team Leads see only their own records.
router.get('/location', async (req, res) => {
  try {
    const { employeeId, startDate, endDate, type } = req.query;
    const full = isFullAccess(req.user.role);
    const page  = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, parseInt(req.query.limit, 10) || 30);
    const offset = (page - 1) * limit;

    const where = [];
    const params = [];
    let idx = 1;

    // The same silent fallback in a different spelling: a non-full-access
    // caller who asked for somebody else's trail was quietly given their own.
    if (employeeId) {
      const empId = await resolveEmployeeId(req, res, employeeId);
      if (!empId) return;
      where.push(`l.employee_id = $${idx++}`); params.push(empId);
    } else if (!full) {
      where.push(`l.employee_id = $${idx++}`); params.push(req.user._id);
    }
    if (type && ['checkin', 'checkout'].includes(type)) { where.push(`l.type = $${idx++}`); params.push(type); }
    if (startDate) { where.push(`l.captured_at >= $${idx++}::date`); params.push(startDate); }
    if (endDate)   { where.push(`l.captured_at < ($${idx++}::date + INTERVAL '1 day')`); params.push(endDate); }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const totalRes = await pool.query(
      `SELECT COUNT(*)::int AS n FROM attendance_location_logs l ${whereSql}`, params
    );
    const total = totalRes.rows[0].n;

    const dataRes = await pool.query(
      `SELECT l.id as "_id", l.type, l.latitude, l.longitude, l.accuracy, l.employee_id as "employeeId",
              l.location_label as "locationLabel", l.permission_status as "permissionStatus",
              l.captured_at as "capturedAt",
              json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                'department', e.department, 'employeeId', e.employee_id) as employee
         FROM attendance_location_logs l
         JOIN employees e ON l.employee_id = e.id
         ${whereSql}
         ORDER BY l.captured_at DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, limit, offset]
    );

    // Work Mode keyword — graceful fallback if the column hasn't been migrated yet.
    let officeAreaName = null;
    try {
      const areaRes = await pool.query('SELECT office_area_name FROM settings LIMIT 1');
      officeAreaName = areaRes.rows[0]?.office_area_name || null;
    } catch (_) { /* column not yet migrated — work mode shows "—" until migration runs */ }

    /* The same verdict the punch itself got, computed by the same rule. The
     * screen used to reverse-geocode each fix in the browser and string-match
     * the place name against a configured keyword — so this table and the
     * attendance record could disagree about the same moment. */
    const modes = await classifyMany(dataRes.rows.map(r => ({
      latitude: r.latitude, longitude: r.longitude, accuracy: r.accuracy,
      employeeId: r.employeeId, date: r.capturedAt ? new Date(r.capturedAt).toISOString().slice(0, 10) : null,
    }))).catch(() => dataRes.rows.map(() => ({ mode: null })));
    const rows = dataRes.rows.map((r, i) => ({
      ...r,
      workMode: modes[i]?.mode || null,
      workLocationName: modes[i]?.locationName || null,
      workModeDistance: modes[i]?.distance ?? null,
    }));

    res.json({ success: true, data: rows, total, page, limit, scope: full ? 'all' : 'self', officeAreaName });
  } catch (err) {
    logger.error({ err: err.message }, '[attendance] location history failed');
    res.status(500).json({ success: false, message: 'Failed to load location history' });
  }
});

// ── POST send check-out reminder email ──────────────────────────────────────────
// Endpoint for HR/Admin to send check-out reminders to employee(s).
// Used to remind employees to log out of Zoho and update daily production report.
router.post('/reminder/checkout', authorize('admin', 'director', 'hr_admin'), async (req, res) => {
  try {
    const { employeeIds } = req.body;
    if (!employeeIds || !Array.isArray(employeeIds) || employeeIds.length === 0) {
      return res.status(400).json({ success: false, message: 'employeeIds array is required' });
    }

    const result = await pool.query(
      `SELECT id, email, first_name AS "firstName", last_name AS "lastName"
       FROM employees
       WHERE id = ANY($1::uuid[]) AND email IS NOT NULL AND status = 'active' AND LOWER(email) != 'vellayan@altiusnxt.com'`,
      [employeeIds]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ success: false, message: 'No valid employee emails found' });
    }

    const successCount = await Promise.all(
      result.rows.map(emp =>
        sendCheckOutReminderEmail({
          to: emp.email,
          employeeName: `${emp.firstName || ''} ${emp.lastName || ''}`.trim(),
        })
          .then(() => 1)
          .catch(err => {
            logger.warn({ err: err.message, employeeId: emp.id }, '[attendance] checkout reminder email failed');
            return 0;
          })
      )
    ).then(counts => counts.reduce((a, b) => a + b, 0));

    res.json({
      success: true,
      message: `Check-out reminders sent to ${successCount} of ${result.rows.length} employee(s)`,
      sent: successCount,
      total: result.rows.length,
    });
  } catch (err) {
    logger.error({ err: err.message }, '[attendance] checkout reminder endpoint failed');
    res.status(500).json({ success: false, message: 'Failed to send reminders' });
  }
});

// ── POST send checkout reminder to self ──────────────────────────────────────────
// Employee can request their own check-out reminder email.
router.post('/reminder/checkout-self', async (req, res) => {
  try {
    const empRes = await pool.query(
      `SELECT email, first_name AS "firstName", last_name AS "lastName" FROM employees WHERE id = $1`,
      [req.user._id]
    );
    if (!empRes.rows[0]?.email) {
      return res.status(400).json({ success: false, message: 'No email address on file' });
    }

    const emp = empRes.rows[0];
    await sendCheckOutReminderEmail({
      to: emp.email,
      employeeName: `${emp.firstName || ''} ${emp.lastName || ''}`.trim(),
    });

    res.json({ success: true, message: 'Check-out reminder email sent' });
  } catch (err) {
    logger.error({ err: err.message }, '[attendance] self checkout reminder failed');
    res.status(500).json({ success: false, message: 'Failed to send reminder' });
  }
});

// ── GET late check-in / Compensate Working Hours records (Admin/HR) ────────
// A deliberately separate, additive read endpoint — not folded into any
// existing attendance report — so Admin/HR can audit the late-check-in
// decision (Permission vs. Compensate) and whether a Compensate day actually
// reached 8h30m, without touching the queries any existing report runs.
// Optional ?startDate/?endDate (YYYY-MM-DD, inclusive); defaults to the
// current calendar month, same convention routes/reports.js uses elsewhere.
router.get('/late-checkin-records', authorize('admin', 'director', 'hr_admin'), async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const todayISO = todayStr();
    const defaultStart = `${todayISO.slice(0, 8)}01`; // first of this month, same date string this file uses everywhere
    const start = /^\d{4}-\d{2}-\d{2}$/.test(startDate || '') ? startDate : defaultStart;
    const end = /^\d{4}-\d{2}-\d{2}$/.test(endDate || '') ? endDate : todayISO;

    const r = await pool.query(
      `SELECT e.employee_id AS "employeeId",
              e.first_name || ' ' || e.last_name AS "employeeName",
              a.date::text AS "date",
              a.check_in AS "checkIn",
              a.late_checkin_action AS "action",
              a.late_checkin_reason AS "reason",
              a.late_checkin_leave_id AS "permissionLeaveId",
              -- Genuinely linked only when a real leaves row backs it —
              -- see migrate_late_checkin_leave_link.js. Historical rows
              -- written before that fix shipped have action='permission'
              -- but no link; this tells the two apart without rewriting
              -- those old rows (they are left exactly as they were).
              (a.late_checkin_action = 'permission' AND a.late_checkin_leave_id IS NOT NULL) AS "permissionLinked",
              COALESCE(a.working_hours, 0)::float AS "workingHours",
              (COALESCE(a.working_hours, 0) * 60 >= 510) AS "requirementMet"
         FROM attendance a
         JOIN employees e ON e.id = a.employee_id
        WHERE a.late_checkin_action IS NOT NULL
          AND a.date BETWEEN $1::date AND $2::date
        ORDER BY a.date DESC, e.first_name ASC`,
      [start, end]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) {
    serverError(res, err);
  }
});

module.exports = router;
