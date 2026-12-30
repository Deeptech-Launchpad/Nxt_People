const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const pool = require('../db');
const { blockIfLocked, monthsBetween } = require('../utils/attendanceLock');
const { fire } = require('../utils/workflowEngine');
const { protect, authorize } = require('../middleware/auth');
const { deadlineFor, isClosed: deadlinePassed } = require('../utils/regularizationWindow');
const { isFullAccess, subtreeClause, teamScope } = require('../utils/roles');
const { resolveFilingSubject } = require('../utils/onBehalf');
const { logAudit } = require('../utils/audit');
const { resolveEmployeeId } = require('../utils/employeeScope');
const { DEFAULT_TZ } = require('../utils/timezone');
const { classifyDay } = require('../utils/attendanceRule');
const { createNotification } = require('./notifications');
const { createLevels, canUserAct, applyApproval, applyRejection, approvalLevelsJson } = require('../utils/leaveApproval');
const { sendLeaveApprovalEmail } = require('../utils/mailer');
const attendanceConfig = require('../utils/attendanceConfig');
const logger = require('../logger');
const { serverError } = require('../utils/serverError');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

/* Attachments go in the same uploads directory on-duty uses, so there is one
 * folder to persist rather than a second nobody backs up. Settings already
 * offered a `document` field on regularization; the table had nowhere to put
 * one, so switching it on did nothing. */
const uploadsDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const ALLOWED_ATTACHMENTS = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png', '.xlsx', '.xls'];
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `regularization-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, ALLOWED_ATTACHMENTS.includes(path.extname(file.originalname).toLowerCase())),
});

// multer rejects an oversized or wrong-typed file by erroring out of the
// middleware, which without this lands as an unexplained 500.
const uploadAttachment = (req, res, next) => upload.single('attachment')(req, res, err => {
  if (!err) return next();
  const message = err.code === 'LIMIT_FILE_SIZE'
    ? 'The attachment must be 5 MB or smaller'
    : 'That attachment could not be accepted';
  res.status(400).json({ success: false, message });
});
router.use(protect);

// Regularization can be switched off in Attendance → Configuration → Methods.
// The check lives on the write, not only in the UI, so a tab left open on the
// request form cannot still file one.
async function requireRegularizationEnabled(req, res, next) {
  if (await attendanceConfig.methodEnabled('regularization')) return next();
  res.status(403).json({ success: false, message: 'Regularization is switched off for this organization' });
}

// The rules the request form renders against.
router.get('/config', async (req, res) => {
  try {
    const cfg = await attendanceConfig.section('regularization');
    res.json({
      success: true,
      data: {
        enabled: await attendanceConfig.methodEnabled('regularization'),
        entryMode: cfg.entryMode,
        reasons: cfg.reasons || [],
        reasonMandatory: !!cfg.reasonMandatory,
        fields: cfg.fields,
        restrictions: cfg.restrictions,
      },
    });
  } catch (err) { serverError(res, err); }
});

// Regularizations use the SAME hierarchy approval engine as leaves
// (utils/leaveApproval.js + the shared approval_levels table, request_type='regularization').
const REG_LEVELS_JSON = approvalLevelsJson('regularization', 'r');

// GET my regularization requests
router.get('/my', async (req, res) => {
  try {
    // Same guard as elsewhere: full access may look at anybody's history, a
    // manager at their reporting line's (Attendance -> Team -> a reportee),
    // anybody else is refused. It refuses rather than quietly substituting the
    // caller's own history, which is what this line did until now.
    const empId = await resolveEmployeeId(req, res, req.query.employeeId);
    if (!empId) return;
    const result = await pool.query(
      /* Carries the same before-and-after the approval queue shows.
       *
       * This listed only the requested times, so the one thing a reader wants
       * — what the correction actually changes — was the one thing missing:
       * "09:30 to 19:00" says nothing without the 00:00 it replaces. The
       * attendance row supplies the old side; null is the ordinary case for a
       * day somebody never checked in at all. */
      `SELECT r.id as "_id", to_char(r.date, 'YYYY-MM-DD') as date,
       r.check_in as "checkIn", r.check_out as "checkOut",
       -- The hours the requested check-in/check-out would total, once
       -- approved — shown beside the two times themselves, which on their
       -- own say nothing about how long a day that actually is. Null
       -- whenever either side is missing (a request that only corrects one
       -- punch) rather than a fabricated number.
       CASE WHEN r.check_in IS NOT NULL AND r.check_out IS NOT NULL AND r.check_out > r.check_in
            THEN ROUND(EXTRACT(EPOCH FROM (r.check_out - r.check_in)) / 3600.0, 2)
            ELSE NULL END AS "requestedHours",
       r.reason, r.description, r.status, r.rejection_reason as "rejectionReason", r.created_at as "createdAt",
       a.working_hours as "oldHours", a.status as "oldStatus",
       json_build_object('firstName', m.first_name, 'lastName', m.last_name) as "approvedBy",
       ${REG_LEVELS_JSON} as "approvalLevels"
       FROM attendance_regularizations r
       LEFT JOIN employees m ON r.approved_by = m.id
       LEFT JOIN attendance a ON a.employee_id = r.employee_id AND a.date = r.date
       WHERE r.employee_id = $1 ORDER BY r.date DESC, r.created_at DESC`,
      [empId]
    );
    res.json({ success: true, data: result.rows });
  } catch (err) { serverError(res, err); }
});

// GET pending regularizations for the current approver (hierarchy-scoped).
router.get('/pending', authorize('admin', 'director', 'hr_admin', 'manager', 'team_incharge'), async (req, res) => {
  try {
    // Full-access sees the whole pending queue; everyone else sees regularizations
    // where they are an assigned approver of a still-pending hierarchy level.
    // ?scope=all (Team, All) adds everybody below the caller, to read only.
    const full = isFullAccess(req.user.role);
    const below = teamScope(req) === 'all' ? ` OR ${subtreeClause('e', 1)}` : '';
    const result = await pool.query(
      `SELECT r.id as "_id", r.date, r.check_in as "checkIn", r.check_out as "checkOut",
       CASE WHEN r.check_in IS NOT NULL AND r.check_out IS NOT NULL AND r.check_out > r.check_in
            THEN ROUND(EXTRACT(EPOCH FROM (r.check_out - r.check_in)) / 3600.0, 2)
            ELSE NULL END AS "requestedHours",
       r.reason, r.description, r.status, r.created_at as "createdAt",
       json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name, 'employeeId', e.employee_id, 'department', e.department) as employee,
       -- What the day says NOW, so a queue can show the correction as the
       -- before-and-after it actually is rather than only the requested
       -- times. Null where no attendance row exists at all — which is the
       -- ordinary case for the day somebody forgot to check in entirely.
       a.working_hours as "oldHours", a.status as "oldStatus",
       ${REG_LEVELS_JSON} as "approvalLevels",
       ($2::boolean OR EXISTS (
          SELECT 1 FROM approval_levels x
           WHERE x.request_type = 'regularization' AND x.request_id = r.id AND x.approver_id = $1 AND x.status = 'pending'
       )) as "canAct"
       FROM attendance_regularizations r
       JOIN employees e ON r.employee_id = e.id
       LEFT JOIN attendance a ON a.employee_id = r.employee_id AND a.date = r.date
       WHERE r.status = 'pending'
         AND ($2::boolean OR EXISTS (
              SELECT 1 FROM approval_levels x
               WHERE x.request_type = 'regularization' AND x.request_id = r.id AND x.approver_id = $1 AND x.status = 'pending'
         )${below})
       ORDER BY r.date DESC`,
      [req.user._id, full]
    );
    res.json({ success: true, data: result.rows });
  } catch (err) { serverError(res, err); }
});

// POST submit request
router.post('/', requireRegularizationEnabled, uploadAttachment, [
  body('date').isISO8601().withMessage('Date must be YYYY-MM-DD'),
  body('reason').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('description').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('checkIn').optional({ nullable: true }).matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('checkIn must be HH:MM'),
  body('checkOut').optional({ nullable: true }).matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('checkOut must be HH:MM'),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg, errors: errors.array() });
  try {
    const { date, checkIn, checkOut, reason, description } = req.body;

    /* WHOSE request this is.
     *
     * Operations → User-specific Operations lets HR raise a correction for
     * somebody who cannot raise it themselves — the biometric that never
     * registered, the person on leave when the window closed. The reference
     * puts a Request button on exactly that screen.
     *
     * The subject is the employee the request is ABOUT, and everything that
     * follows keys off it: the row, the per-period allowance, and above all
     * the approval chain, which must be built from the subject's hierarchy
     * and not the admin's. An admin raising a request that routes to the
     * admin's own manager would be an approval no one intended.
     *
     * Who may name somebody else — full access for anybody, a manager for
     * their own reports — is utils/onBehalf.js. */
    const subject = await resolveFilingSubject(pool, req.user, req.body.employeeId);
    if (subject.error) return res.status(subject.error).json({ success: false, message: subject.message });
    const subjectId = subject.id;
    const onBehalf = subject.onBehalf;

    const cfg = await attendanceConfig.section('regularization');
    const restrictions = cfg.restrictions || {};

    // Date strings throughout. new Date('YYYY-MM-DD') is UTC midnight while the
    // working day is local, which east of Greenwich makes today look future.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    if (await blockIfLocked(res, String(date).slice(0, 10))) { if (req.file) fs.unlink(req.file.path, () => {}); return; }
    if (!restrictions.allowFutureDates && date > today) {
      return res.status(400).json({ success: false, message: 'Cannot regularize a future date' });
    }

    // Every unmarked absence in a week is due by the Monday after it, moved
    // for a holiday and again for anything that kept this person from acting.
    // The old "within N days" check that stood here did its arithmetic in UTC
    // against an IST today, so its window was a day out — the shift this
    // project has been caught by four times.
    //
    // Full access can still act after the deadline. A biometric that never
    // registered is exactly the case a hard close would strand, and the
    // override is written to the audit trail rather than being silent.
    //
    // Anybody else meets the deadline exactly as the employee would, and it is
    // the employee's deadline that applies, not the filer's.
    if (!isFullAccess(req.user.role) && await deadlinePassed(subjectId, date)) {
      const missed = await deadlineFor(subjectId, date);
      return res.status(400).json({
        success: false,
        message: `The window for ${date} closed on ${missed}. It now counts as an unregularized absence — ask HR if it needs correcting.`,
      });
    }

    /* A check-out that is not after the check-in.
     *
     * Live carries two approved requests like this — 09:30 to 06:00, and
     * 10:21 to 03:30. Somebody meant 6 PM and typed 6. Nothing refused it,
     * the approval computed no hours (see the diffMs > 0 branch further
     * down), and the day was stamped present with 00:00 worked. A day
     * approved AS WORKED that pays nothing is the worst of both: the
     * employee is told it was fixed and the hours never arrive.
     *
     * A night shift crossing midnight is the one case where an earlier
     * clock time is right, so the shift decides. Everything else is a typo
     * and is refused where it is made, with the correction spelled out. */
    if (checkIn && checkOut && checkOut <= checkIn) {
      const s = await pool.query(
        `SELECT sh.start_time AS start, sh.end_time AS "end"
           FROM employees e LEFT JOIN shifts sh ON sh.id = e.shift_id
          WHERE e.id = $1`, [subjectId]);
      const shift = s.rows[0] || {};
      const overnight = shift.start && shift.end && String(shift.end) < String(shift.start);
      if (!overnight) {
        const [h, m] = checkOut.split(':').map(Number);
        const suggestion = h < 12 ? ` Did you mean ${String(h + 12).padStart(2, '0')}:${String(m).padStart(2, '0')}?` : '';
        return res.status(400).json({
          success: false,
          message: `Check-out (${checkOut}) must be later than check-in (${checkIn}).${suggestion}`,
        });
      }
    }

    const reasonText = String(reason || '').trim();
    const descriptionText = String(description || '').trim();
    if (cfg.reasonMandatory && !reasonText) {
      return res.status(400).json({ success: false, message: 'A reason is required for a regularization request' });
    }
    // A configured reason list is a closed set. Free text alongside it would
    // make the list decorative and the reports ungroupable.
    if (reasonText && Array.isArray(cfg.reasons) && cfg.reasons.length && !cfg.reasons.includes(reasonText)) {
      return res.status(400).json({ success: false, message: 'Choose one of the configured reasons' });
    }

    const perPeriod = restrictions.perPeriod || {};
    if (perPeriod.enabled) {
      // Counted over the calendar period the requested date falls in, not a
      // rolling window — "1 per month" has to mean the month on the form.
      const starts = { week: "date_trunc('week', $2::date)", month: "date_trunc('month', $2::date)", year: "date_trunc('year', $2::date)" };
      const start = starts[perPeriod.period] || starts.month;
      const used = await pool.query(
        `SELECT COUNT(*)::int AS n FROM attendance_regularizations
          WHERE employee_id = $1 AND status IN ('pending','approved')
            AND date >= ${start} AND date < (${start} + ('1 ' || $3)::interval)`,
        [subjectId, date, perPeriod.period || 'month']
      );
      if (used.rows[0].n >= Number(perPeriod.count || 0)) {
        return res.status(400).json({
          success: false,
          message: `Only ${perPeriod.count} regularization request(s) are allowed per ${perPeriod.period}`,
        });
      }
    }

    let reg;
    let levels = [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      /* The document field can be switched off in Settings. A file arriving
       * while it is off is discarded rather than stored, so turning the field
       * off really does stop collecting documents. */
      const docField = (cfg.fields && cfg.fields.document) || {};
      const keepFile = !!req.file && docField.show !== false;
      if (req.file && !keepFile) fs.unlink(req.file.path, () => {});
      const attachmentPath = keepFile ? `/uploads/${req.file.filename}` : null;
      const attachmentName = keepFile ? req.file.originalname.slice(0, 255) : null;

      const result = await client.query(
        `INSERT INTO attendance_regularizations
           (employee_id, date, check_in, check_out, reason, description, attachment_path, attachment_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id as "_id", date, check_in as "checkIn", check_out as "checkOut", reason, description, status,
                   attachment_path as "attachmentPath", attachment_name as "attachmentName",
                   created_at as "createdAt"`,
        [subjectId, date, checkIn || null, checkOut || null, reasonText || null, descriptionText || null,
         attachmentPath, attachmentName]
      );
      reg = result.rows[0];
      /* The SUBJECT's chain, not the raiser's. */
      levels = await createLevels(client, 'regularization', reg._id, subjectId, {
        date,
        reason: reasonText,
        // How stale the entry is, which is the condition an org most often
        // wants to route on.
        ageInDays: Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000),
      });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    if (onBehalf) {
      await logAudit(req, {
        action: 'APPLY_ON_BEHALF',
        resource: 'Regularization',
        resourceId: reg._id,
        changes: { employee: subject.name || subjectId, date, checkIn: checkIn || null, checkOut: checkOut || null },
      });
    }

    // ── Notify all levels ──

    try {
      /* The request is about the subject, so it is their name an approver
       * needs to read — not the name of the administrator who typed it. */
      let empName = `${req.user.firstName} ${req.user.lastName}`;
      if (onBehalf) {
        const s = await pool.query(
          `SELECT first_name AS "firstName", last_name AS "lastName" FROM employees WHERE id=$1`, [subjectId]);
        if (s.rows.length) empName = `${s.rows[0].firstName} ${s.rows[0].lastName || ''}`.trim();
      }
      const dateLabel = new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
      const approverIds = levels.map(l => l.approverId).filter(Boolean);
      let hierarchyApprovers = [];
      if (approverIds.length > 0) {
        const r = await pool.query(`SELECT id, email, first_name AS "firstName" FROM employees WHERE id = ANY($1::uuid[])`, [approverIds]);
        hierarchyApprovers = r.rows;
      } else {
        const r = await pool.query(
          `SELECT id, email, first_name AS "firstName" FROM employees
            WHERE role IN ('admin','hr_admin') AND COALESCE(status,'active')='active' AND deleted_at IS NULL`
        );
        hierarchyApprovers = r.rows;
      }

      // Broadcast: Admin + HR & Administration + employees with designation 'Business Unit Head'. Director excluded for now.
      const broadcastRes = await pool.query(
        `SELECT id, email, first_name AS "firstName" FROM employees
          WHERE (role IN ('admin','hr_admin') OR LOWER(designation) = 'business unit head')
            AND COALESCE(status,'active')='active' AND deleted_at IS NULL`
      );
      const BLOCKED_EMAILS = new Set(['vellayan@altiusnxt.com']);
      const seenIds = new Set();
      const allRecipients = [];
      for (const a of [...hierarchyApprovers, ...broadcastRes.rows]) {
        if (!seenIds.has(String(a.id)) && !BLOCKED_EMAILS.has((a.email || '').toLowerCase())) {
          seenIds.add(String(a.id));
          allRecipients.push(a);
        }
      }

      await Promise.all(allRecipients.map(a => createNotification(
        a.id, 'approval', 'Regularization Approval Required',
        `${empName} requested an attendance regularization for ${dateLabel}.`,
        `/approvals?tab=regularizations&openId=${reg._id}`
      ).catch(err => logger.warn({ err: err.message }, '[regularizations] notify approver failed'))));

      const baseUrl = process.env.APP_URL || 'https://nxtpeople.altiusnxt.tech';
      const approvalLink = `${baseUrl}/approvals?tab=regularizations`;
      const regReason = `${[reasonText, descriptionText].filter(Boolean).join(' — ')}${checkIn ? ` | Check-in: ${checkIn}` : ''}${checkOut ? ` | Check-out: ${checkOut}` : ''}`;
      await Promise.all(allRecipients.filter(a => a.email).map(a => sendLeaveApprovalEmail({
        to: a.email,
        employeeName: empName,
        leaveType: 'Attendance Regularization',
        requestType: 'regularization', // picks the blue theme + correct heading, see utils/mailer.js
        startDate: date,
        endDate: date,
        totalDays: 1,
        reason: regReason,
        approvalLink,
        customSubject: `[Action Required] ${empName} - Attendance Regularization`,
      }).catch(err => logger.warn({ err: err.message }, '[regularizations] approver email failed'))));
    } catch (e) { logger.error({ err: e.message }, '[regularizations] notify soft-fail'); }

    res.status(201).json({ success: true, data: reg });
  } catch (err) { serverError(res, err); }
});

/* Patches `attendance` (+ `attendance_sessions`) for an approved
 * regularization's check-in/check-out, recomputing working_hours, status,
 * late_minutes and session_started_at — the exact arithmetic /:id/action has
 * always run on full approval. Pulled out to a shared function so the
 * admin-direct "mark present" endpoint further down (which skips the
 * approval queue entirely) runs through this same, already-hardened code
 * rather than a second copy that could silently drift from it.
 *
 * Throws { status: 400, message } for the one case this was already
 * refusing inline (a check-out at or before its check-in on a non-overnight
 * shift) — the caller is expected to roll back and answer with it, same as
 * before. */
async function applyRegularizationToAttendance(client, reg) {
  const [settingsRes, shiftRes] = await Promise.all([
    client.query('SELECT half_day_hours, full_day_hours, late_after_minutes FROM settings LIMIT 1'),
    client.query(
      'SELECT s.start_time, s.grace_minutes FROM employees e LEFT JOIN shifts s ON s.id = e.shift_id WHERE e.id = $1',
      [reg.employee_id]
    ),
  ]);
  const halfDayHours = parseFloat(settingsRes.rows[0]?.half_day_hours) || 4;
  const fullDayHours = parseFloat(settingsRes.rows[0]?.full_day_hours) || 7.5;
  const lateAfterMins = parseInt(settingsRes.rows[0]?.late_after_minutes, 10) || 570;
  const shiftStartRaw = shiftRes.rows[0]?.start_time || null;
  // The shift's own grace period, not a literal 15. The column has always
  // existed and defaulted to 15, so behaviour is unchanged until someone
  // edits a shift — at which point it now takes effect.
  const graceMinutes = Number.isFinite(Number(shiftRes.rows[0]?.grace_minutes))
    ? Number(shiftRes.rows[0].grace_minutes) : 15;
  const shiftStartMins = shiftStartRaw
    ? (() => { const [h, m] = String(shiftStartRaw).split(':').map(Number); return h * 60 + (m || 0); })()
    : lateAfterMins;

  // The policy, and what the company had already approved for that day.
  // Fetched here rather than inside the branch so the regularized day is
  // judged on exactly the facts a punched day would be.
  const policyRes = await client.query(
    `SELECT expected_hours_mode AS "expectedMode",
            expected_hours_per_day AS "expectedFullDay",
            expected_half_day_hours AS "expectedHalfDay",
            attendance_policy_config AS policy
       FROM settings LIMIT 1`);
  const pRow = policyRes.rows[0] || {};
  const ruleCfg = {
    ...(pRow.policy || {}),
    expectedMode: pRow.expectedMode || 'manual',
    expectedFullDay: Number(pRow.expectedFullDay ?? 8),
    expectedHalfDay: Number(pRow.expectedHalfDay ?? 4),
  };
  const factsRes = await client.query(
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
              WHERE e.id = $1) AS shift_hours`,
    [reg.employee_id, reg.date]);
  const dayFacts = factsRes.rows[0] || {};

  // pg returns a DATE column as a JS Date, so `${reg.date}` renders as
  // "Mon Jul 20 2026 00:00:00 GMT+0530 (India Standard Time)" and
  // new Date(that + "T09:30:00") is Invalid. Every approved
  // regularization therefore computed NaN hours, left working_hours null
  // and stamped the day 'present' whatever was claimed — which is the
  // zero-hours rows found on live.
  //
  // Rebuilt from the local date parts, which is exactly how pg built it:
  // toISOString would render UTC and land on the previous day in IST.
  const regDate = reg.date instanceof Date
    ? `${reg.date.getFullYear()}-${String(reg.date.getMonth() + 1).padStart(2, '0')}-${String(reg.date.getDate()).padStart(2, '0')}`
    : String(reg.date).slice(0, 10);

  /* The day as it stands. Read here rather than further down because a
   * request that supplies only a check-out has to be measured from the
   * check-in ALREADY recorded — that is precisely what "I forgot to
   * check out" means. */
  const exists = await client.query(
    `SELECT id, check_in, check_out, working_hours,
            TO_CHAR(check_in AT TIME ZONE 'UTC' AT TIME ZONE '${DEFAULT_TZ}', 'HH24:MI:SS') AS check_in_local,
            TO_CHAR(check_out AT TIME ZONE 'UTC' AT TIME ZONE '${DEFAULT_TZ}', 'HH24:MI:SS') AS check_out_local
       FROM attendance WHERE employee_id=$1 AND date=$2`,
    [reg.employee_id, reg.date]
  );
  const existingCheckIn = exists.rows[0]?.check_in_local || null;

  /* What the day actually started at: the corrected time if one was
   * given, otherwise the one already on the record. Without this a
   * check-out-only correction measured from nothing, computed no hours,
   * and stamped the day present with zero worked. */
  const effectiveCheckIn = reg.check_in || existingCheckIn;

  let workingHours = null;
  let newStatus = 'present';
  let newLateMinutes = 0;

  /* What a day of this length is called. The same engine check-out uses,
   * so a regularized day and a punched day of identical length are called
   * the same thing. Named rather than inline because the total can change
   * once the day's stints are added up, and the verdict has to follow it. */
  const verdictFor = (hours, minsLate) => {
    if (!ruleCfg.ruleEffectiveFrom || regDate >= ruleCfg.ruleEffectiveFrom) {
      return classifyDay({
        workedHours: hours,
        hasPunch: true,
        leavePortion: Number(dayFacts.leave_portion) || 0,
        permissionHours: Number(dayFacts.permission_hours) || 0,
        onDuty: dayFacts.on_duty === true,
        lateMinutes: newLateMinutes,
        graceMinutes,
        cfg: ruleCfg,
        shiftHours: dayFacts.shift_hours === null || dayFacts.shift_hours === undefined
          ? null : Number(dayFacts.shift_hours),
      }).status;
    }
    if (hours < halfDayHours) return 'absent';
    if (hours < fullDayHours) return 'half-day';
    return (minsLate > graceMinutes) ? 'late' : 'present';
  };

  if (effectiveCheckIn) {
    const ciTime = new Date(`${regDate}T${effectiveCheckIn}`);
    const checkInMins = ciTime.getHours() * 60 + ciTime.getMinutes();
    const minsLate = checkInMins - shiftStartMins;
    if (minsLate > 0) newLateMinutes = minsLate;

    if (reg.check_out) {
      const coTime = new Date(`${regDate}T${reg.check_out}`);
      let diffMs = coTime - ciTime;

      /* An out earlier than the in means one of two things: the shift
       * runs through midnight, or somebody typed 06:00 for 6 PM. New
       * requests are refused at submission now; these rows already
       * exist, so approving one has to decide rather than silently
       * leave the day at zero — which is what it used to do. */
      if (diffMs <= 0) {
        const sh = await client.query(
          `SELECT sh.start_time AS start, sh.end_time AS "end"
             FROM employees e LEFT JOIN shifts sh ON sh.id = e.shift_id
            WHERE e.id = $1`, [reg.employee_id]);
        const shift = sh.rows[0] || {};
        if (shift.start && shift.end && String(shift.end) < String(shift.start)) {
          diffMs += 24 * 3600 * 1000;          // a night shift: the out is tomorrow
        } else {
          throw Object.assign(new Error(
            `This request has a check-out (${String(reg.check_out).slice(0, 5)}) at or before its `
            + `check-in (${String(effectiveCheckIn).slice(0, 5)}), so it would record a day worked with no `
            + `hours. Reject it and ask for one with the correct times.`
          ), { status: 400 });
        }
      }

      if (diffMs > 0) {
        workingHours = parseFloat((diffMs / 3600000).toFixed(8));
        newStatus = verdictFor(workingHours, minsLate);
      }
    } else {
      newStatus = (minsLate > graceMinutes) ? 'late' : 'present';
    }
  }

  // Configuration → Regularization decides what an approved request does
  // to the day. 'replace' overwrites the first check-in / last check-out;
  // 'create' adds another pair alongside whatever is already there, which
  // is what the reference does by default.
  const regCfg = await attendanceConfig.section('regularization');
  const addsEntry = regCfg.entryMode === 'create';

  /* A second request over hours the day ALREADY covers is a correction of
   * that stint, not a second stint worked. Added as a new entry its hours
   * landed on top of the first: two approved requests for one day put
   * 17.7 hours on a day nobody could have worked, and every later
   * approval would have added more. Overlap is what tells them apart —
   * 10:29-19:15 corrected to 10:29-19:25 overlaps; a genuine second
   * stint, 09:00-13:00 then 18:00-21:00, does not. */
  const sessionRows = (reg.check_in && reg.check_out && exists.rows.length > 0)
    ? (await client.query(
        `SELECT id, session_hours,
                TO_CHAR(check_in  AT TIME ZONE 'UTC' AT TIME ZONE '${DEFAULT_TZ}', 'HH24:MI:SS') AS in_local,
                TO_CHAR(check_out AT TIME ZONE 'UTC' AT TIME ZONE '${DEFAULT_TZ}', 'HH24:MI:SS') AS out_local
           FROM attendance_sessions
          WHERE employee_id = $1 AND date = $2
          ORDER BY check_in ASC`,
        [reg.employee_id, reg.date])).rows
    : [];
  const overlaps = (aIn, aOut, bIn, bOut) =>
    !!aIn && !!bIn && String(aIn) <= String(bOut || bIn) && String(aOut || aIn) >= String(bIn);
  const correctsSession = sessionRows.find(
    r => overlaps(reg.check_in, reg.check_out, r.in_local, r.out_local));
  /* A day recorded before stints were kept separately has no session rows
   * at all, so the day's own pair is what the request is measured against. */
  const correctsDay = !sessionRows.length && exists.rows.length > 0
    && overlaps(reg.check_in, reg.check_out,
                exists.rows[0].check_in_local, exists.rows[0].check_out_local);

  if (correctsSession) {
    // The stint this request corrects, rewritten to the times asked for.
    await client.query(
      `UPDATE attendance_sessions
          SET check_in  = (($2::date + $3::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC'),
              check_out = (($2::date + $4::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC'),
              session_hours = COALESCE($5::numeric, 0)
        WHERE id = $1`,
      [correctsSession.id, reg.date, reg.check_in, reg.check_out, workingHours]);

    /* The day loses what that stint used to be worth and gains what it is
     * worth now — rather than gaining the whole stint a second time. The
     * hours of other stints are left alone, including hours from days
     * recorded before stints were kept separately. */
    const credited = parseFloat(correctsSession.session_hours) || 0;
    const previous = parseFloat(exists.rows[0].working_hours) || 0;
    /* Whether the day begins and ends with this stint. A day can hold
     * hours that are in no session row at all — every day recorded before
     * stints were kept separately does — so "the only session" is not the
     * same as "the whole day", and treating it that way threw the morning
     * away when the evening was corrected. */
    const startsDay = exists.rows[0].check_in_local === correctsSession.in_local;
    const endsDay = !exists.rows[0].check_out_local
      || exists.rows[0].check_out_local === correctsSession.out_local;
    const wholeDay = sessionRows.length === 1 && startsDay && endsDay;
    const dayHours = wholeDay
      ? (workingHours || 0)
      : Math.max(0, parseFloat((previous - credited + (workingHours || 0)).toFixed(8)));
    await client.query(
      `UPDATE attendance
          SET check_in = CASE WHEN $8 THEN (($2::date + $1::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC')
                              ELSE LEAST(check_in, (($2::date + $1::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC')) END,
              check_out = CASE WHEN $9 OR check_out IS NULL THEN (($2::date + $3::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC')
                               ELSE GREATEST(check_out, (($2::date + $3::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC')) END,
              working_hours = $5,
              status = $6,
              late_minutes = $7,
              updated_at = NOW()
        WHERE employee_id = $4 AND date = $2`,
      [reg.check_in, reg.date, reg.check_out, reg.employee_id, dayHours,
       verdictFor(dayHours, newLateMinutes), newLateMinutes, startsDay, endsDay]);
  } else if (exists.rows.length > 0 && addsEntry && exists.rows[0].check_in
      && reg.check_in && reg.check_out && !correctsDay) {
    const row = exists.rows[0];
    // The day now spans the earliest check-in to the latest check-out,
    // and its hours are the sum of both pairs rather than either one.
    /* session_hours is cast explicitly. Without ::numeric Postgres types
     * the parameter from the bare 0 beside it in COALESCE — as an
     * INTEGER — so a real day of 8.6 hours was rejected outright.
     * Whole-hour test data hid it; live data is never that tidy. */
    await client.query(
      `INSERT INTO attendance_sessions (attendance_id, employee_id, date, check_in, check_out, session_hours)
       VALUES ($1, $2, $3::date,
         (($3::date + $4::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC'),
         CASE WHEN $5::time IS NOT NULL THEN (($3::date + $5::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC') END,
         COALESCE($6::numeric, 0))`,
      [row.id, reg.employee_id, reg.date, reg.check_in, reg.check_out, workingHours]
    );
    /* Where the day already keeps its stints, add them up rather than
       adding to a running total — a total that was itself wrong stays
       wrong otherwise. Only a day recorded before stints were kept has
       nothing to count, and there the running total is all there is. */
    {
      const combined = workingHours === null
        ? row.working_hours
        : parseFloat(((parseFloat(row.working_hours) || 0) + workingHours).toFixed(8));
      await client.query(
        `UPDATE attendance
         SET check_in = LEAST(check_in, (($2::date + $1::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC')),
             check_out = CASE
               WHEN $3::time IS NULL THEN check_out
               WHEN check_out IS NULL THEN (($2::date + $3::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC')
               ELSE GREATEST(check_out, (($2::date + $3::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC')) END,
             working_hours = $5,
             status = $6,
             updated_at = NOW()
         WHERE employee_id=$4 AND date=$2`,
        [reg.check_in, reg.date, reg.check_out, reg.employee_id, combined, verdictFor(
          workingHours === null ? (parseFloat(row.working_hours) || 0) : combined, newLateMinutes)]
      );
    }
  } else if (exists.rows.length > 0) {
    /* Checkout measures hours from session_started_at, not from
     * check_in (see attendance.js's /checkout — session_started_at is
     * the live /checkin route's own anchor, moved there specifically so
     * a re-check-in after a break doesn't double-count the first
     * stretch). A regularization that corrects check_in on a day still
     * open must move that same anchor, or the correction changes what
     * the day *shows* without changing what checkout actually counts —
     * exactly the gap that let an approved Permission lower the
     * requirement while an approved Regularization silently failed to
     * credit the time it was meant to add back.
     * Scoped to a day that stays open after this update (no check_out,
     * neither supplied here nor already on the row): a day this
     * request closes needs no anchor, since the next real check-in
     * overwrites it anyway, exactly like the live route already does. */
    const staysOpen = !reg.check_out && !exists.rows[0].check_out;
    await client.query(
      `UPDATE attendance
       SET check_in = CASE WHEN $1::time IS NOT NULL THEN (($2::date + $1::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC') ELSE check_in END,
           check_out = CASE WHEN $3::time IS NOT NULL THEN (($2::date + $3::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC') ELSE check_out END,
           session_started_at = CASE WHEN $1::time IS NOT NULL AND $8 THEN (($2::date + $1::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC') ELSE session_started_at END,
           working_hours = CASE WHEN $5::numeric IS NOT NULL THEN $5 ELSE working_hours END,
           status = $6,
           late_minutes = $7,
           updated_at = NOW()
       WHERE employee_id=$4 AND date=$2`,
      [reg.check_in, reg.date, reg.check_out, reg.employee_id, workingHours, newStatus, newLateMinutes, staysOpen]
    );
  } else {
    await client.query(
      `INSERT INTO attendance (employee_id, date, check_in, check_out, status, working_hours, late_minutes)
       VALUES ($1, $2,
         CASE WHEN $3::time IS NOT NULL THEN (($2::date + $3::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC') END,
         CASE WHEN $4::time IS NOT NULL THEN (($2::date + $4::time) AT TIME ZONE '${DEFAULT_TZ}' AT TIME ZONE 'UTC') END,
         $5, $6, $7)`,
      [reg.employee_id, reg.date, reg.check_in, reg.check_out, newStatus, workingHours, newLateMinutes]
    );
  }
}

// PUT approve/reject — hierarchy-based, identical engine to leaves.
// The attendance patch runs only on FULL approval (all levels approved) and is
// atomic with the status update.
router.put('/:id/action', authorize('admin', 'director', 'hr_admin', 'manager', 'team_incharge'), async (req, res) => {
  const { action, rejectionReason } = req.body;
  if (!['approved', 'rejected'].includes(action)) {
    return res.status(400).json({ success: false, message: 'Invalid action. Use: approved or rejected' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const regRes = await client.query(`SELECT * FROM attendance_regularizations WHERE id = $1 FOR UPDATE`, [req.params.id]);
    const reg = regRes.rows[0];
    if (!reg) { await client.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'Request not found' }); }

    if (String(reg.employee_id) === String(req.user._id)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ success: false, message: 'You cannot act on your own regularization request.' });
    }
    if (reg.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: `This request has already been ${reg.status}.` });
    }
    if (!(await canUserAct(client, 'regularization', reg.id, req.user))) {
      await client.query('ROLLBACK');
      return res.status(403).json({ success: false, message: 'You are not an approver for this request.' });
    }

    const dateLabel = new Date(reg.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

    if (action === 'approved' && await blockIfLocked(res, reg.date, client)) { await client.query('ROLLBACK'); return; }
    if (action === 'approved') {
      const result = await applyApproval(client, 'regularization', reg.id, req.user);
      if (!result.ok) { await client.query('ROLLBACK'); return res.status(403).json({ success: false, message: result.message }); }

      if (result.allApproved) {
        try {
          await applyRegularizationToAttendance(client, reg);
        } catch (e) {
          if (e.status === 400) {
            await client.query('ROLLBACK');
            return res.status(400).json({ success: false, message: e.message });
          }
          throw e;
        }
        await client.query(
          // Optional approver comment reuses rejection_reason; COALESCE keeps any earlier note.
          `UPDATE attendance_regularizations SET status='approved', approved_by=$1, approved_at=NOW(), rejection_reason=COALESCE($2, rejection_reason), updated_at=NOW() WHERE id=$3`,
          [req.user._id, rejectionReason || null, reg.id]
        );
      } else {
        await client.query(
          `UPDATE attendance_regularizations SET rejection_reason=COALESCE($1, rejection_reason), updated_at=NOW() WHERE id=$2`,
          [rejectionReason || null, reg.id]
        );
      }
      await client.query('COMMIT');

      if (result.allApproved) {
        await createNotification(reg.employee_id, 'info', 'Regularization Approved ✓',
          `Your attendance regularization for ${dateLabel} has been approved.`, '/attendance/my');
      }
      // Fire-and-forget: the approval is committed, and a workflow must never
      // be able to fail or delay it. Only when every level has approved.
      if (result.allApproved) fire('regularization', 'approved', { recordId: reg.id, actorId: req.user._id });
      return res.json({
        success: true,
        status: result.status,
        message: result.allApproved ? 'Regularization approved.' : 'Your approval has been recorded. Awaiting the remaining level(s).',
      });
    }

    // Reject — any single rejection rejects the whole request.
    const result = await applyRejection(client, 'regularization', reg.id, req.user);
    if (!result.ok) { await client.query('ROLLBACK'); return res.status(403).json({ success: false, message: result.message }); }
    await client.query(
      `UPDATE attendance_regularizations SET status='rejected', approved_by=$1, approved_at=NOW(), rejection_reason=$2, updated_at=NOW() WHERE id=$3`,
      [req.user._id, rejectionReason || null, reg.id]
    );
    await client.query('COMMIT');

    await createNotification(reg.employee_id, 'info', 'Regularization Rejected',
      `Your regularization for ${dateLabel} was rejected.${rejectionReason ? ` Reason: ${rejectionReason}` : ''}`, '/attendance/my');
    fire('regularization', 'rejected', { recordId: reg.id, actorId: req.user._id });
    return res.json({ success: true, status: 'rejected', message: 'Regularization rejected.' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, err);
  } finally {
    client.release();
  }
});

/* POST admin-direct "mark present" — Attendance → Team's answer for the day a
 * genuine regularization request can't be used at all: the method switched
 * off in Configuration, the window long closed, or the per-period limit
 * already used up by the very incident being corrected. Full access only,
 * and deliberately skips every one of those request-flow gates (they exist
 * to make an EMPLOYEE's self-filed request go through review, which has no
 * meaning here — an admin acting directly on someone else's day IS the
 * review). A payroll freeze is the one gate still honoured: that is a
 * deliberate freeze on the period, not a regularization-specific limit, and
 * nothing should quietly write through it.
 *
 * Writes an already-approved attendance_regularizations row (so the
 * employee's own Regularization tab shows this exactly like any other
 * approved correction, with a reason of "who did it and why") and patches
 * attendance through the exact same, already-hardened arithmetic
 * /:id/action's full approval runs — see applyRegularizationToAttendance
 * above. */
router.post('/mark-present', authorize('admin', 'director', 'hr_admin'), [
  body('date').isISO8601().withMessage('Date must be YYYY-MM-DD'),
  body('employeeId').isUUID().withMessage('A valid employeeId is required'),
  body('checkIn').matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('checkIn must be HH:MM'),
  body('checkOut').optional({ nullable: true }).matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('checkOut must be HH:MM'),
  body('reason').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg, errors: errors.array() });
  try {
    const { date, checkIn, checkOut, employeeId } = req.body;
    const reasonText = String(req.body.reason || '').trim() || 'Marked present by admin';

    if (await blockIfLocked(res, String(date).slice(0, 10))) return;

    const emp = await pool.query(
      `SELECT id, first_name AS "firstName", last_name AS "lastName" FROM employees WHERE id = $1 AND deleted_at IS NULL`,
      [employeeId]
    );
    if (!emp.rows.length) return res.status(404).json({ success: false, message: 'Employee not found' });

    // Same "did you mean PM" refusal POST '/' makes at submission — a direct
    // write has no approver downstream to catch a typo'd check-out later.
    if (checkOut && checkOut <= checkIn) {
      const s = await pool.query(
        `SELECT sh.start_time AS start, sh.end_time AS "end"
           FROM employees e LEFT JOIN shifts sh ON sh.id = e.shift_id
          WHERE e.id = $1`, [employeeId]);
      const shift = s.rows[0] || {};
      const overnight = shift.start && shift.end && String(shift.end) < String(shift.start);
      if (!overnight) {
        const [h, m] = checkOut.split(':').map(Number);
        const suggestion = h < 12 ? ` Did you mean ${String(h + 12).padStart(2, '0')}:${String(m).padStart(2, '0')}?` : '';
        return res.status(400).json({
          success: false,
          message: `Check-out (${checkOut}) must be later than check-in (${checkIn}).${suggestion}`,
        });
      }
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const ins = await client.query(
        `INSERT INTO attendance_regularizations
           (employee_id, date, check_in, check_out, reason, status, approved_by, approved_at)
         VALUES ($1, $2, $3, $4, $5, 'approved', $6, NOW())
         RETURNING id as "_id", employee_id, date, check_in, check_out`,
        [employeeId, date, checkIn, checkOut || null, reasonText, req.user._id]
      );
      const reg = ins.rows[0];
      try {
        await applyRegularizationToAttendance(client, reg);
      } catch (e) {
        if (e.status === 400) {
          await client.query('ROLLBACK');
          return res.status(400).json({ success: false, message: e.message });
        }
        throw e;
      }
      await client.query('COMMIT');

      await logAudit(req, {
        action: 'MARK_PRESENT',
        resource: 'Attendance',
        resourceId: reg._id,
        changes: {
          employee: `${emp.rows[0].firstName} ${emp.rows[0].lastName || ''}`.trim(),
          date, checkIn, checkOut: checkOut || null, reason: reasonText,
        },
      });

      const dateLabel = new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
      createNotification(employeeId, 'info', 'Attendance Updated',
        `Your attendance for ${dateLabel} was marked Present (${checkIn}${checkOut ? ` – ${checkOut}` : ''}).`,
        '/attendance/my').catch(err => logger.warn({ err: err.message }, '[regularizations] mark-present notify failed'));

      res.status(201).json({ success: true, data: reg });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } catch (err) { serverError(res, err); }
});

module.exports = router;
