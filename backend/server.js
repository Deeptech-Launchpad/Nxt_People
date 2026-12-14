/**
 * server.js — Entry point.
 * Imports the Express app factory from app.js (single source of truth for
 * routes and middleware) then starts the HTTP server and cron jobs.
 */
const http  = require('http');
const cron  = require('node-cron');
require('dotenv').config();

const app     = require('./app');   // ← single source of truth for all routes
const pool    = require('./db');
const logger  = require('./logger');
const { deliverDueTaskReminders } = require('./utils/taskReminders');
const { applyRelievedIfDue } = require('./routes/exit-interview');
const { createNotification } = require('./routes/notifications');
const chatWs  = require('./ws-chat');
const permissions = require('./utils/permissions');
const { sweepDateWorkflows } = require('./utils/workflowEngine');
const { sweepApprovalFollowups } = require('./utils/approvalFollowups');
const { sweepAttendanceAlerts } = require('./utils/attendanceAlerts');
const { sweepRegularizationReminders } = require('./utils/regularizationReminders');
const { sweepReportEmails } = require('./utils/reportEmailSender');
const { sweepShiftRotations } = require('./utils/shiftRotation');
const { runYearEndRollover } = require('./utils/leaveYearEnd');
const { sweepHolidayReminders } = require('./utils/holidayReminders');
const { sweepFnfDeadlines } = require('./utils/fnfAlerts');
const { sweepDocumentExpiry } = require('./utils/docExpiry');
const { applyDueTransfers } = require('./utils/transfers');
const { sweepRelievingLetters } = require('./utils/letters');
const { sweepMonthlyApprovalReminder } = require('./utils/monthlyApprovalReminder');
// The email-alerts cron below has called automationConfig.* since it was
// written without this line, so every run logged "automationConfig is not
// defined" and sent nothing.
const automationConfig = require('./utils/automationConfig');
const { isNonWorkingDay } = require('./utils/workingDays');
const { sendCheckInReminderEmail, sendCheckOutReminderEmail, sendMail } = require('./utils/mailer');
const { DEFAULT_TZ } = require('./utils/timezone');

// Process-level safety nets. Without these, an unhandled promise rejection
// just prints a deprecation warning (then crashes silently in future Node
// versions), and an uncaught exception kills the process with no log.
process.on('unhandledRejection', (reason) => {
  logger.error({ reason: reason?.message || reason, stack: reason?.stack }, 'Unhandled promise rejection');
});
process.on('uncaughtException', (err) => {
  logger.error({ err: err?.message, stack: err?.stack }, 'Uncaught exception — exiting');
  // Don't try to keep running after an uncaught exception; the process
  // state is unpredictable. The Docker restart policy will bring us back.
  setTimeout(() => process.exit(1), 100);
});

// Check DB Connection + bootstrap the configured admin user.
pool.query('SELECT NOW()', async (err) => {
  if (err) { logger.error({ err }, 'PostgreSQL connection failed'); return; }
  logger.info('PostgreSQL connected');
  // Every route guard reads this map. Until it loads, permissions.js answers
  // from the six roles compiled into it, which is what the application
  // enforced before roles were records — so a request arriving in the gap is
  // answered correctly for a system role and refused for a custom one, rather
  // than being let through.
  const map = await permissions.reload();
  logger.info({ roles: map.size, fromTable: permissions.isLoaded() }, 'Role permissions loaded');
  await ensureAdminUser();
});

/**
 * Idempotent bootstrap: for every email listed in ADMIN_EMAIL (comma-separated
 * if you want more than one), if no row exists for that email, insert a
 * placeholder admin with no password. They sign in by visiting /login,
 * entering their email, clicking "Forgot password", and following the reset
 * link they receive in their inbox.
 *
 * If a row already exists (regardless of its current role) we leave it
 * alone — no privilege elevation, no overwrites. Promotion of an existing
 * employee to admin is a deliberate manual step in Employee Master.
 *
 * Examples of valid values for ADMIN_EMAIL:
 *   balaji@altiusnxt.com
 *   balaji@altiusnxt.com, manikandan@altiusnxt.com
 *   balaji@altiusnxt.com; ops@altiusnxt.com   (semicolons also accepted)
 */
async function ensureAdminUser() {
  const raw = process.env.ADMIN_EMAIL || '';
  const emails = raw
    .split(/[,;\s]+/)
    .map(e => e.trim().toLowerCase())
    .filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));

  if (emails.length === 0) return;

  for (const email of emails) {
    try {
      const existing = await pool.query('SELECT id, role FROM employees WHERE LOWER(email) = $1', [email]);
      if (existing.rows.length > 0) {
        const row = existing.rows[0];
        if (row.role !== 'admin') {
          logger.warn({ email, currentRole: row.role }, 'ADMIN_EMAIL exists with non-super_admin role — not auto-elevating. Promote manually if intended.');
        } else {
          logger.info({ email }, 'Bootstrap super admin already present');
        }
        continue;
      }
      await pool.query(
        `INSERT INTO employees
           (first_name, last_name, email, role, status,
            registration_status, has_accepted, accepted_at, employee_id)
         VALUES ('Admin', '', $1, 'admin', 'active', 'active', TRUE, NOW(),
                 'ADMIN-' || SUBSTRING(MD5(RANDOM()::text) FROM 1 FOR 6))`,
        [email]
      );
      logger.info({ email }, 'Bootstrap admin created — log in via "Forgot password" to set a password');
    } catch (e) {
      logger.error({ err: e, email }, 'Failed to bootstrap admin user');
    }
  }
}

const PORT = process.env.PORT || 5000;
// Wrap Express in an http.Server so the chat WebSocket server can share
// the same port (handles `upgrade` events on /ws/chat). The HTTP routes
// continue to work exactly as before via the Express request listener.
const server = http.createServer(app);
chatWs.attach(server);
/* A document encryption key that is too short to matter.
 *
 * scryptSync stretches any string into a valid 32-byte key, so a
 * four-character passphrase encrypts perfectly and every screen reports the
 * documents as protected. Said at boot because that is the one place nobody
 * has to go looking, and while it is still cheap: once files are encrypted,
 * changing the key means re-encrypting all of them.
 *
 * Production refuses to start over this one. A warning nobody reads is how
 * the key stayed unset the whole time the previous version of this check
 * existed — silently falling back to writing every document in plain text.
 * Development only warns, so a laptop with no key in .env still runs. */
try {
  const { encryptionStrength } = require('./utils/documentStore');
  const s = encryptionStrength();
  if (!s.ok && process.env.NODE_ENV === 'production') {
    logger.error({ key: s.detail },
      'DOCUMENT_ENCRYPTION_KEY is missing or too weak for production (needs 32+ characters) — set it with `openssl rand -hex 32`. Refusing to start.');
    process.exit(1);
  }
  if (s.kind === 'weak') {
    logger.warn({ key: s.detail },
      'DOCUMENT_ENCRYPTION_KEY is too short to protect anything — replace it with `openssl rand -hex 32` before documents are uploaded');
  } else if (s.kind === 'none') {
    logger.info('DOCUMENT_ENCRYPTION_KEY is not set — employee documents are stored unencrypted');
  }
} catch (err) {
  // A crash IN this check must never be what takes the server down — only
  // the explicit production refusal above is allowed to do that.
  logger.error({ err: err.message }, 'Could not check DOCUMENT_ENCRYPTION_KEY strength');
}

server.listen(PORT, () => logger.info({ port: PORT }, 'Server listening (HTTP + WebSocket)'));


// ── Graceful shutdown ─────────────────────────────────────────────────────────
// Docker sends SIGTERM and waits up to `stop_grace_period` (10s default)
// before SIGKILL. Without this handler, in-flight HTTP requests are
// dropped mid-response and the PG pool is yanked away without releasing
// active clients. Order matters:
//   1. Stop accepting new connections (server.close)
//   2. Let in-flight requests drain
//   3. Close the DB pool so Node can exit cleanly
let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutdown signal received — draining');

  // Hard ceiling: if shutdown hangs, force-exit before Docker sends SIGKILL.
  const forceTimer = setTimeout(() => {
    logger.warn('Graceful shutdown timed out — forcing exit');
    process.exit(1);
  }, 8000);
  forceTimer.unref();

  server.close((err) => {
    if (err) logger.warn({ err: err.message }, 'HTTP server close error');
    pool.end()
      .then(() => { logger.info('DB pool drained — exiting cleanly'); process.exit(0); })
      .catch((e) => { logger.error({ err: e.message }, 'DB pool drain failed'); process.exit(1); });
  });
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT',  () => gracefulShutdown('SIGINT'));


// ================= CRON JOBS =================
// Every cron below must explicitly pin its timezone. node-cron defaults
// to the container's system clock, which is UTC in Docker — so a `0 9
// * * 1-6` schedule was firing at 14:30 IST instead of 09:00 IST, and
// the 9 AM check-in reminder never landed when employees expected it.
// Configurable via CRON_TZ env var so non-Indian deployments can flip
// to America/New_York etc. without a code change.
const CRON_TZ = process.env.CRON_TZ || DEFAULT_TZ;
const cronOpts = { timezone: CRON_TZ };
logger.info({ CRON_TZ }, 'Cron jobs configured to run in this timezone');

// 1. Monthly Leave Accrual (Runs on the 1st of every month at midnight)
cron.schedule('0 0 1 * *', async () => {
  try {
    logger.info('Running monthly leave accrual cron');
    const settingsRes = await pool.query('SELECT * FROM settings LIMIT 1');
    const s = settingsRes.rows[0];
    if (!s?.leave_accrual_enabled) {
      logger.info('Leave accrual disabled in settings — skipping');
      return;
    }
    // Batch accrual: one UPDATE + one bulk INSERT per leave type. Avoids the
    // per-employee N+1 (was 6 round-trips × N employees). Matches the
    // payroll.js implementation so behaviour is identical between the cron
    // path and the admin-triggered POST /api/payroll/accrue path.
    const empRes = await pool.query("SELECT id FROM employees WHERE status='active'");
    const empIds = empRes.rows.map(r => r.id);
    const credited = empIds.length;

    const accrue = async (column, code, days) => {
      if (!days || days <= 0 || empIds.length === 0) return;
      await pool.query(
        `UPDATE employees SET ${column} = COALESCE(${column},0) + $1 WHERE id = ANY($2::uuid[])`,
        [days, empIds]
      );
      await pool.query(
        `INSERT INTO leave_accrual_log (employee_id, leave_type, days_added, reason)
         SELECT unnest($1::uuid[]), $2, $3, 'Auto Monthly Accrual'`,
        [empIds, code, days]
      );
    };

    await accrue('casual_leave', 'casual', s.casual_accrual_per_month);
    await accrue('sick_leave',   'sick',   s.sick_accrual_per_month);
    await accrue('earned_leave', 'earned', s.earned_accrual_per_month);

    logger.info({ credited }, 'Monthly leave accrual complete');
  } catch (err) {
    logger.error({ err }, 'Leave accrual cron failed');
  }
}, cronOpts);

// 2. Yearly Leave Carry Forward / Lapse (Runs on Jan 1st at 00:05)
cron.schedule('5 0 1 1 *', async () => {
  try {
    logger.info('Running yearly leave carry forward / lapse cron');
    // Single set-based UPDATE replaces the per-employee loop. We snapshot
    // the OLD earned_leave in a CTE first because RETURNING returns
    // post-UPDATE values, which would make the logged delta always 0.
    // TODO: read the cap from settings.leave_policy when that schema is finalised.
    const maxEarned = 15;
    const r = await pool.query(
      `WITH old_vals AS (
         SELECT id, COALESCE(earned_leave, 0)::numeric AS old_earned
           FROM employees
          WHERE status = 'active'
       ),
       ups AS (
         UPDATE employees e
            SET casual_leave = 0,
                sick_leave   = 0,
                earned_leave = LEAST(o.old_earned, $1)
           FROM old_vals o
          WHERE e.id = o.id
          RETURNING e.id, (LEAST(o.old_earned, $1) - o.old_earned) AS delta
       )
       INSERT INTO leave_accrual_log (employee_id, leave_type, days_added, reason)
       SELECT id, 'earned', delta, 'Yearly Lapse & Carry Forward' FROM ups`,
      [maxEarned]
    );
    logger.info({ affected: r.rowCount }, 'Yearly leave carry forward complete');

    // leave_balances — the store 57 of 59 active employees' casual balance
    // actually lives in — was never touched by the block above, which only
    // ever wrote to the legacy employees.* columns. See utils/leaveYearEnd.js.
    const now = new Date();
    const result = await runYearEndRollover(pool, {
      fromYear: now.getFullYear() - 1, toYear: now.getFullYear(), apply: true,
    });
    logger.info({ carried: result.carried.length, lapsed: result.lapsed.length },
      'Yearly leave_balances rollover complete');
  } catch (err) {
    logger.error({ err }, 'Yearly carry forward cron failed');
  }
}, cronOpts);

// 3 & 4. Check-in and check-out reminders.
//
// These used to be two crons pinned to 09:00 and 18:00, addressed to every
// active employee, with the wording inline. All three are now records —
// Settings → Attendance → Automation → Email Alerts — so the crons run every
// minute and each alert fires when the clock reaches its own send time.
//
// Running per-minute rather than re-scheduling on save is deliberate: a cron
// re-registered at runtime is a second source of truth about when it fires,
// and one process restarting mid-change is enough to leave the two disagreeing.
const REMINDERS = [
  {
    event: 'check_in_reminder',
    title: 'Check-in Reminder',
    notification: "Don't forget to check in for the day!",
    send: sendCheckInReminderEmail,
  },
  {
    event: 'check_out_reminder',
    title: 'Check-out Reminder',
    notification: "Your shift has ended — don't forget to check out before you leave.",
    send: sendCheckOutReminderEmail,
  },
];

/* Task reminders, delivered in-app rather than by email. Nothing in Employee
 * Information mails anybody without being asked, and live has no allowlist
 * standing between a send and a real inbox. See utils/taskReminders.js. */
cron.schedule('* * * * *', async () => {
  try { await deliverDueTaskReminders(); }
  catch (err) { logger.error({ err: err.message }, 'task reminder sweep failed'); }
}, { timezone: CRON_TZ });

// Guards against a restart inside the same minute firing an alert twice.
const remindersSentAt = new Map();

cron.schedule('* * * * *', async () => {
  const now = new Date().toLocaleTimeString('en-GB', {
    timeZone: CRON_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const stamp = `${new Date().toLocaleDateString('en-CA', { timeZone: CRON_TZ })} ${now}`;

  let configured;
  try { configured = await automationConfig.alerts(); }
  catch (err) { return logger.error({ err: err.message }, 'Could not read email alerts'); }

  for (const reminder of REMINDERS) {
    const alert = configured[reminder.event];
    if (!alert || alert.isActive === false) continue;
    if ((alert.sendAt || '').slice(0, 5) !== now) continue;
    if (remindersSentAt.get(reminder.event) === stamp) continue;
    remindersSentAt.set(reminder.event, stamp);

    try {
      // Sundays, company holidays and 1st/3rd Saturdays are not working days,
      // and nobody is expected to check in on one.
      if (await isNonWorkingDay()) {
        logger.info({ event: reminder.event }, 'Non-working day — reminder skipped');
        continue;
      }

      const recipients = await automationConfig.recipientsFor(alert);
      if (!recipients.length) {
        logger.info({ event: reminder.event }, 'Reminder has no recipients — nothing sent');
        continue;
      }

      const emails = new Set(recipients.map(r => String(r.email).toLowerCase()));
      const n = await pool.query(
        `INSERT INTO notifications (employee_id, type, title, message, link)
         SELECT id, 'attendance', $1, $2, '/attendance/my'
           FROM employees
          WHERE status = 'active' AND deleted_at IS NULL AND LOWER(email) = ANY($3::text[])`,
        [reminder.title, reminder.notification, [...emails]]
      );

      // Sent one at a time: opening every SMTP connection at once trips Gmail's
      // rate limit, and only some of the reminders arrive.
      let sent = 0;
      for (const emp of recipients) {
        if (String(emp.email).toLowerCase() === 'vellayan@altiusnxt.com') continue;
        await reminder.send({
          to: emp.email,
          employeeName: emp.name,
          subject: alert.subject ? automationConfig.render(alert.subject, { employeeName: emp.name }) : undefined,
          body: alert.body ? automationConfig.render(alert.body, { employeeName: emp.name }) : undefined,
        }).then(() => { sent += 1; })
          .catch(err => logger.warn({ err: err.message, email: emp.email, event: reminder.event }, 'Reminder email failed'));
      }
      logger.info({ event: reminder.event, notifications: n.rowCount, emails: sent }, 'Reminder sent');
    } catch (err) {
      logger.error({ err, event: reminder.event }, 'Reminder failed');
    }
  }

  // ── Absent scheduler ────────────────────────────────────────────────────
  // Marks anyone with no check-in at all as absent for the day. Leave,
  // holidays, weekends and on-duty are never touched: a day already accounted
  // for is not an absence, and the classifier decides those.
  try {
    const sched = await automationConfig.scheduler();
    if (!sched.enabled || (sched.runAt || '').slice(0, 5) !== now) return;
    if (remindersSentAt.get('absent_scheduler') === stamp) return;
    remindersSentAt.set('absent_scheduler', stamp);
    if (await isNonWorkingDay()) return;

    const today = new Date().toLocaleDateString('en-CA', { timeZone: CRON_TZ });
    const r = await pool.query(
      `INSERT INTO attendance (employee_id, date, status, working_hours)
       SELECT e.id, $1::date, 'absent', 0
         FROM employees e
        WHERE e.status = 'active' AND e.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.employee_id = e.id AND a.date = $1::date)
          AND NOT EXISTS (
                SELECT 1 FROM leaves l
                 WHERE l.employee_id = e.id AND l.status = 'approved'
                   AND $1::date BETWEEN l.start_date AND l.end_date)
          AND NOT EXISTS (
                SELECT 1 FROM on_duty_requests o
                 WHERE o.employee_id = e.id AND o.status = 'approved'
                   AND $1::date BETWEEN o.start_date AND o.end_date)
       ON CONFLICT (employee_id, date) DO NOTHING`,
      [today]
    );
    logger.info({ date: today, marked: r.rowCount }, 'Absent scheduler ran');
  } catch (err) {
    logger.error({ err }, 'Absent scheduler failed');
  }
}, cronOpts);

// 5. Auto-flip Notice Period employees past their end date → Resigned.
//    Runs daily at 00:30. This is the access-revocation trigger: once an
//    employee's status is no longer 'active', the login route rejects them.
cron.schedule('30 0 * * *', async () => {
  try {
    const r = await pool.query(
      `UPDATE employees
          SET status            = 'resigned',
              exit_date         = COALESCE(exit_date, notice_period_end_date),
              status_applied_at = NOW(),
              updated_at        = NOW()
        WHERE status = 'notice_period'
          AND notice_period_end_date IS NOT NULL
          AND notice_period_end_date < CURRENT_DATE
        RETURNING email`
    );
    if (r.rowCount > 0) {
      logger.info({ resigned: r.rowCount, emails: r.rows.map(x => x.email) }, 'Auto-flipped Notice Period → Resigned');
    }
  } catch (err) {
    logger.error({ err }, 'Notice Period auto-flip cron failed');
  }
}, cronOpts);

// 6. Auto-unpin expired announcements (Runs daily at 00:15).
//    HR sets pinned_until when posting; this flips is_pinned to FALSE once
//    that date passes. The announcement stays visible (is_active stays TRUE) —
//    it just loses the pin badge, matching Slack/Zoho behaviour.
cron.schedule('15 0 * * *', async () => {
  try {
    const r = await pool.query(
      `UPDATE announcements
          SET is_pinned = FALSE, updated_at = NOW()
        WHERE is_pinned = TRUE
          AND pinned_until IS NOT NULL
          AND pinned_until <= NOW()
        RETURNING id`
    );
    if (r.rowCount > 0) {
      logger.info({ unpinned: r.rowCount }, 'Auto-unpinned expired announcements');
    }
  } catch (err) {
    logger.error({ err }, 'Auto-unpin cron failed');
  }
}, cronOpts);

// 6b. Holiday reminder emails — "No of day(s) before... reminder is to be
//     sent" from the Holiday popup. Runs daily at 07:00, well before anyone's
//     in for the day. See utils/holidayReminders.js.
cron.schedule('0 7 * * *', async () => {
  try {
    const { checked, sent } = await sweepHolidayReminders();
    if (sent > 0) logger.info({ checked, sent }, 'Holiday reminder emails sent');
  } catch (err) {
    logger.error({ err }, 'Holiday reminder cron failed');
  }
}, cronOpts);

// 6c. Full & final settlement deadline — HR is told every morning about any
//     unpaid settlement due today or tomorrow, or already late (Code on Wages:
//     2 working days after the last day). See utils/fnfAlerts.js.
cron.schedule('0 9 * * *', async () => {
  try {
    const { checked, sent } = await sweepFnfDeadlines();
    if (sent > 0) logger.info({ checked, sent }, 'F&F deadline alerts sent');
  } catch (err) {
    logger.error({ err }, 'F&F deadline cron failed');
  }
}, cronOpts);

// 6d. Employee records: apply transfers whose date has come (00:15), and
//     remind employees and HR about documents nearing expiry (08:00).
cron.schedule('15 0 * * *', async () => {
  try {
    const n = await applyDueTransfers(pool);
    if (n > 0) logger.info({ applied: n }, 'Scheduled transfers applied');
  } catch (err) {
    logger.error({ err }, 'Transfer cron failed');
  }
}, cronOpts);
// A short morning note to HR when attendance alerts of high priority exist.
cron.schedule('10 9 * * 1-6', async () => {
  try {
    const n = await require('./routes/insights').sendAlertDigest();
    if (n > 0) logger.info({ notified: n }, 'Attendance alert digest sent');
  } catch (err) {
    logger.error({ err }, 'Alert digest failed');
  }
}, cronOpts);
// Selfies are personal data — kept only for the period HR set, then deleted.
cron.schedule('40 1 * * *', async () => {
  try {
    const n = await require('./utils/selfies').purgeOldSelfies();
    if (n > 0) logger.info({ deleted: n }, 'Old attendance selfies deleted');
  } catch (err) {
    logger.error({ err }, 'Selfie purge failed');
  }
}, cronOpts);
cron.schedule('0 8 * * *', async () => {
  try {
    const { checked, sent } = await sweepDocumentExpiry();
    if (sent > 0) logger.info({ checked, sent }, 'Document expiry reminders sent');
  } catch (err) {
    logger.error({ err }, 'Document expiry cron failed');
  }
}, cronOpts);

// 6e. Relieving letters for anyone relieved in the last 30 days who has
//     none yet (backs up the one issued the moment they are relieved).
cron.schedule('30 9 * * *', async () => {
  try {
    const r = await sweepRelievingLetters();
    if (r.issued || r.failed.length) logger.info(r, 'Relieving letter sweep');
  } catch (err) {
    logger.error({ err }, 'Relieving letter cron failed');
  }
}, cronOpts);

// 7. Auto-draft payroll on the 1st of each month at 00:30 — generates
//    draft payslips for the *previous* month. Admins still need to lock
//    each slip manually (so a final review step exists before employees
//    see them), but the heavy lifting is automated. Idempotent: re-running
//    skips existing drafts unless force=true is passed manually.
cron.schedule('30 0 1 * *', async () => {
  try {
    logger.info('Running monthly auto-draft payroll cron');
    const today = new Date();
    const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const month = prev.getMonth() + 1;
    const year = prev.getFullYear();
    // Calls the SAME function POST /api/payroll/admin/run-month calls — this
    // used to be an inlined, simplified duplicate of that logic (no LOP
    // proration, no reimbursements/adjustments/loans/TDS, no arrears) that
    // had drifted from the real thing. One implementation now, actorId=null
    // marks these payslips as system-generated rather than admin-triggered.
    const { runMonthlyPayroll } = require('./routes/payroll');
    const results = await runMonthlyPayroll({ month, year, force: false, actorId: null });
    logger.info({ month, year, ...results }, 'Auto-draft payroll cron complete');
  } catch (err) {
    logger.error({ err }, 'Auto-draft payroll cron failed');
  }
}, cronOpts);

// 8. Nightly Zoho People sync (runs daily at 02:30 — quiet hours).
//    Re-uses the same runEmployeeSync() function the admin's manual
//    "Sync Now" button calls, so behaviour is identical. Disabled if
//    ZOHO_REFRESH_TOKEN isn't set (org doesn't have Zoho integration).
cron.schedule('30 2 * * *', async () => {
  if (!process.env.ZOHO_REFRESH_TOKEN) return;
  try {
    const { runEmployeeSync } = require('./routes/admin-zoho');
    if (typeof runEmployeeSync !== 'function') return;
    logger.info('Running nightly Zoho employee sync');
    const stats = await runEmployeeSync('cron');
    logger.info({ stats }, 'Nightly Zoho sync complete');

    // Surface partial failures to admins. Previously these only landed in
    // stdout — silent in production. If any record failed, raise a
    // notification on each admin so HR can fix the Zoho records.
    if (stats?.errors?.length > 0) {
      try {
        const { createNotification } = require('./routes/notifications');
        const admins = await pool.query(`SELECT id FROM employees WHERE role IN ('admin','director') AND status='active'`);
        const sample = stats.errors.slice(0, 3).map(e => `${e.email}: ${e.message}`).join('; ');
        const body =
          `${stats.errors.length} record(s) failed during last night's Zoho sync. ` +
          `First few: ${sample}${stats.errors.length > 3 ? ` …and ${stats.errors.length - 3} more.` : ''}`;
        for (const a of admins.rows) {
          await createNotification(a.id, 'system', 'Zoho Sync — Partial Failure', body, '/admin/zoho');
        }
      } catch (e) { logger.error({ err: e.message }, 'Failed to notify admins about Zoho sync errors'); }
    }
  } catch (err) {
    logger.error({ err }, 'Nightly Zoho sync failed');
    // Whole-sync failure (auth, network, etc.) — also notify admins.
    try {
      const { createNotification } = require('./routes/notifications');
      const admins = await pool.query(`SELECT id FROM employees WHERE role IN ('admin','director') AND status='active'`);
      for (const a of admins.rows) {
        await createNotification(a.id, 'system', 'Zoho Sync Failed',
          `Last night's Zoho sync did not complete: ${err.message}`,
          '/admin/zoho');
      }
    } catch (_) {}
  }
}, cronOpts);

// 8b. Nightly backup: pg_dump + the uploads/ tree (where every encrypted
//     employee document lives), both shipped to S3, old ones pruned after.
//     Runs at 03:00 — after the Zoho sync (02:30) so the two aren't
//     fighting over DB connections, still well inside quiet hours.
//     Logs the same way every other cron here does: one INFO line with a
//     summary on success, one ERROR with the reason on failure — never
//     silent, which is exactly the gap this cron exists to close.
cron.schedule('0 3 * * *', async () => {
  try {
    logger.info('Running nightly backup');
    const { runBackup } = require('./utils/backup');
    const summary = await runBackup();
    logger.info(summary, 'Nightly backup complete');
  } catch (err) {
    logger.error({ err: err.message }, 'Nightly backup failed');
    try {
      const { createNotification } = require('./routes/notifications');
      const admins = await pool.query(`SELECT id FROM employees WHERE role IN ('admin','director') AND status='active'`);
      for (const a of admins.rows) {
        await createNotification(a.id, 'system', 'Nightly Backup Failed',
          `Last night's backup did not complete: ${err.message}`, '/settings');
      }
    } catch (_) {}
  }
}, cronOpts);

// 9. Auto-mark Absent for forgotten check-outs (runs daily at 00:10).
//    An open attendance session (checked in, never checked out) must not be
//    allowed to bleed into a new day — anything computing "hours since
//    check-in" for an open session (the live check-in timer, the Reports
//    Hours column) has no natural stopping point, so a forgotten checkout
//    from yesterday shows a runaway number like "22h" when viewed today.
//    Once the day it belongs to has ended, close the book on it: mark it
//    Absent. The employee raises a Regularization to recover the day —
//    regularizations.js already recomputes working_hours/status/late_minutes
//    from the corrected times on approval, so that recovery path needs no
//    changes here.
//    `date < today` (not "= yesterday") makes this self-healing: any row
//    that was already stale before this cron existed gets swept up the
//    first time it runs, not just ones created going forward.
cron.schedule('10 0 * * *', async () => {
  try {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: CRON_TZ });
    // These are days the employee actually checked in for — they only look
    // like absences because a check-out never landed. Log exactly who and
    // which date, so a run of them points at a check-out failure rather than
    // at genuine absenteeism, and HR can chase the regularisations. Logged
    // at warn precisely because a silent count hid a real bug for weeks.
    const r = await pool.query(
      `UPDATE attendance a
          SET status = 'absent', working_hours = 0, updated_at = NOW()
         FROM employees e
        WHERE e.id = a.employee_id
          AND a.check_in IS NOT NULL AND a.check_out IS NULL AND a.date < $1::date
        RETURNING a.date::text AS date, e.employee_id AS code`,
      [today]
    );
    if (r.rowCount > 0) {
      logger.warn(
        { marked: r.rowCount, affected: r.rows.map(x => `${x.code}@${x.date}`) },
        'Auto-marked forgotten check-outs as Absent — worked days with a missing check-out; these need regularisation'
      );
    }
  } catch (err) {
    logger.error({ err }, 'Auto-absent cron failed');
  }
}, cronOpts);

// ── Date-based workflows ─────────────────────────────────────────────────────
// Every 15 minutes rather than once a day, because a workflow can name any time
// of execution. Each run looks back over the interval just elapsed, so a
// workflow due at 09:07 fires in the 09:15 sweep rather than being skipped for
// not landing exactly on a scheduled minute.
//
// Wrapped whole: a failing sweep must log and be picked up again 15 minutes
// later, never take the process down.
const WORKFLOW_SWEEP_MINUTES = 15;
cron.schedule(`*/${WORKFLOW_SWEEP_MINUTES} * * * *`, async () => {
  const startedAt = Date.now();
  try {
    const summary = await sweepDateWorkflows({ windowMinutes: WORKFLOW_SWEEP_MINUTES });
    // Only worth a row when it actually did something. A log with 96 "nothing
    // to do" entries a day is a log nobody reads.
    if (summary.considered > 0) {
      await pool.query(
        `INSERT INTO scheduler_logs (job_key, name, kind, status, message, duration_ms)
         VALUES ('workflow_date_sweep', 'Date-based workflows', 'Workflow Scheduler', 'success', $1, $2)`,
        [`${summary.fired} fired, ${summary.skipped} skipped of ${summary.considered} record(s)`,
         Date.now() - startedAt]
      );
    }
  } catch (err) {
    logger.error({ err: err.message }, 'Date-based workflow sweep failed');
    try {
      await pool.query(
        `INSERT INTO scheduler_logs (job_key, name, kind, status, message, duration_ms)
         VALUES ('workflow_date_sweep', 'Date-based workflows', 'Workflow Scheduler', 'failed', $1, $2)`,
        [err.message, Date.now() - startedAt]
      );
    } catch { /* the log failing must not take the cron down too */ }
  }
}, cronOpts);

// ── Approval follow-up reminders ─────────────────────────────────────────────
// approval_rules.follow_up was a boolean nothing read. It is a schedule now,
// and this is what reads it: a rule can chase its pending approver once, or
// every N days, at a chosen time.
//
// Same 15-minute cadence and same look-back window as the workflow sweep, so a
// rule due at 10:07 is chased in the 10:15 run rather than skipped for not
// landing on a scheduled minute.
cron.schedule(`*/${WORKFLOW_SWEEP_MINUTES} * * * *`, async () => {
  const startedAt = Date.now();
  try {
    const summary = await sweepApprovalFollowups({ windowMinutes: WORKFLOW_SWEEP_MINUTES });
    if (summary.considered > 0) {
      await pool.query(
        `INSERT INTO scheduler_logs (job_key, name, kind, status, message, duration_ms)
         VALUES ('approval_followups', 'Approval follow-ups', 'Approval Scheduler', $1, $2, $3)`,
        [summary.failed ? 'failed' : 'success',
         `${summary.sent} sent, ${summary.skipped} already chased, ${summary.failed} failed of ${summary.considered} pending`,
         Date.now() - startedAt]
      );
    }
  } catch (err) {
    logger.error({ err: err.message }, 'Approval follow-up sweep failed');
    try {
      await pool.query(
        `INSERT INTO scheduler_logs (job_key, name, kind, status, message, duration_ms)
         VALUES ('approval_followups', 'Approval follow-ups', 'Approval Scheduler', 'failed', $1, $2)`,
        [err.message, Date.now() - startedAt]
      );
    } catch { /* the log failing must not take the cron down too */ }
  }
}, cronOpts);

// ── Attendance deviation sweeps ──────────────────────────────────────────────
// Missed check-in and insufficient hours have no event to hang off — nothing
// happens when somebody fails to turn up — so they are swept.
//
// Every minute, not every fifteen: both alerts are due on an exact minute
// derived from the shift (start + window, or the shift end), and a coarser
// cadence would miss the minute entirely rather than fire late. Both switches
// default to off, so this does nothing at all until an admin turns one on.
cron.schedule('* * * * *', async () => {
  const startedAt = Date.now();
  try {
    const summary = await sweepAttendanceAlerts({ tz: CRON_TZ });
    const total = summary.missedCheckIn + summary.insufficientHours;
    if (total > 0) {
      await pool.query(
        `INSERT INTO scheduler_logs (job_key, name, kind, status, message, duration_ms)
         VALUES ('attendance_alerts', 'Attendance deviation alerts', 'Attendance Scheduler', 'success', $1, $2)`,
        [`${summary.missedCheckIn} missed check-in, ${summary.insufficientHours} short hours`,
         Date.now() - startedAt]
      ).catch(() => {});
    }
  } catch (err) {
    logger.error({ err: err.message }, 'Attendance alert sweep failed');
  }
}, cronOpts);

// ── Recycle bin retention ────────────────────────────────────────────────────
// "Recycle bin preference" on Organization > Policy names how long a deleted
// record is recoverable. Nothing purged, so the retention period described
// something that never happened.
//
// Deliberately conservative: it removes only employees soft-deleted longer ago
// than the retention window, and only when a retention has actually been set.
// An unset preference purges nothing at all rather than falling back to a
// default nobody chose — this is the one job here that destroys data.
cron.schedule('30 2 * * *', async () => {
  const startedAt = Date.now();
  try {
    const cfg = (await pool.query(`SELECT organization_policy_config AS c FROM settings LIMIT 1`)).rows[0]?.c;
    const months = Number(cfg?.recycleBin?.retentionMonths);
    if (!Number.isInteger(months) || months < 1) return;

    const r = await pool.query(
      `DELETE FROM employees
        WHERE deleted_at IS NOT NULL
          AND deleted_at < NOW() - ($1 || ' months')::interval
        RETURNING id`,
      [String(months)]
    );
    if (r.rowCount > 0) {
      logger.info({ purged: r.rowCount, months }, 'Recycle bin purged');
      await pool.query(
        `INSERT INTO scheduler_logs (job_key, name, kind, status, message, duration_ms)
         VALUES ('recycle_bin', 'Recycle bin retention', 'Housekeeping', 'success', $1, $2)`,
        [`${r.rowCount} record(s) past ${months} month(s) removed`, Date.now() - startedAt]
      ).catch(() => {});
    }
  } catch (err) {
    logger.error({ err: err.message }, 'Recycle bin purge failed');
  }
}, cronOpts);

// ── Shift rotation ───────────────────────────────────────────────────────────
// Moves people between shifts on the schedule each rotation names. Same
// cadence and window as the other sweeps, so a rotation due at 00:07 runs in
// the 00:15 pass rather than being skipped.
//
// A rotation reassigns real people, so it is guarded twice: it only runs on
// its own day inside its own window, and it refuses to run again on a day it
// has already run.
cron.schedule(`*/${WORKFLOW_SWEEP_MINUTES} * * * *`, async () => {
  const startedAt = Date.now();
  try {
    const summary = await sweepShiftRotations({ windowMinutes: WORKFLOW_SWEEP_MINUTES });
    if (summary.ran > 0) {
      await pool.query(
        `INSERT INTO scheduler_logs (job_key, name, kind, status, message, duration_ms)
         VALUES ('shift_rotation', 'Shift rotation', 'Shift Scheduler', 'success', $1, $2)`,
        [`${summary.ran} rotation(s) ran, ${summary.moved} employee(s) moved`, Date.now() - startedAt]
      );
    }
  } catch (err) {
    logger.error({ err: err.message }, 'Shift rotation sweep failed');
    try {
      await pool.query(
        `INSERT INTO scheduler_logs (job_key, name, kind, status, message, duration_ms)
         VALUES ('shift_rotation', 'Shift rotation', 'Shift Scheduler', 'failed', $1, $2)`,
        [err.message, Date.now() - startedAt]
      );
    } catch { /* the log failing must not take the cron down too */ }
  }
}, cronOpts);

module.exports = app;

// Regularization deadline reminders.
//
// Every minute for the same reason as the sweep above: the send time is a
// configured clock reading, and the sweep itself returns immediately unless
// the minute matches. Off by default — switching it on writes to every
// employee holding an open unmarked absence, so a deploy must not start
// doing it unasked.
cron.schedule('* * * * *', async () => {
  const startedAt = Date.now();
  try {
    const summary = await sweepRegularizationReminders({ tz: CRON_TZ });
    const total = summary.warned + summary.deadline;
    if (total > 0) {
      await pool.query(
        `INSERT INTO scheduler_logs (job_key, name, kind, status, message, duration_ms)
         VALUES ('regularization_reminders', 'Regularization deadline reminders', 'Attendance Scheduler', 'success', $1, $2)`,
        [`${summary.warned} warned, ${summary.deadline} on their last day`,
         Date.now() - startedAt]
      ).catch(() => {});
    }
  } catch (err) {
    logger.error({ err: err.message }, 'Regularization reminder sweep failed');
  }
}, { timezone: CRON_TZ });

// Scheduled report emails — Daily/Weekly/Monthly Attendance, Onboarding Data,
// Muster Roll, Payroll Feed, LOP Data, and the regularization-pending
// reminder to Team Incharge/Manager/HR Admin/Admin. Runs once a day; each
// cadence check inside sweepReportEmails() decides on its own whether today
// is actually its day (daily on a working day, weekly on the first working
// day of the week, monthly on the 26th/27th/28th cutoff).
//
// Every report defaults to disabled in settings.report_email_config — this
// cron firing does not, by itself, send anything until an admin switches a
// report on in Settings -> Attendance -> Automation -> Scheduled Reports.
cron.schedule('0 8 * * *', async () => {
  const startedAt = Date.now();
  try {
    const summary = await sweepReportEmails();
    const sent = summary.filter(s => s.sent);
    if (sent.length) {
      await pool.query(
        `INSERT INTO scheduler_logs (job_key, name, kind, status, message, duration_ms)
         VALUES ('report_emails', 'Scheduled report emails', 'Attendance Scheduler', 'success', $1, $2)`,
        [sent.map(s => s.key).join(', '), Date.now() - startedAt]
      ).catch(() => {});
    }
  } catch (err) {
    logger.error({ err: err.message }, 'Scheduled report email sweep failed');
  }
}, cronOpts);

// Monthly approval reminder — one digest per eligible approver (Admin,
// Director, HR Admin, Manager, Team Incharge) covering every Casual Leave /
// LOP / Permission / Attendance Regularization request still pending their
// action, at whatever stage. Runs on the 27th; see
// utils/monthlyApprovalReminder.js for the full design notes — in short,
// each send is claimed in monthly_approval_reminders (UNIQUE on recipient +
// month) before it goes out, so an overlapping fire or a second backend
// instance running the same schedule cannot double-send for the same month.
// Unlike the opt-in "Regularization reminder" scheduled report above (which
// an admin must switch on, covers regularization only, and is a separate,
// untouched feature), this one is unconditional and covers all four types.
cron.schedule('0 9 27 * *', async () => {
  const startedAt = Date.now();
  try {
    const summary = await sweepMonthlyApprovalReminder({ tz: CRON_TZ });
    logger.info(summary, 'Monthly approval reminder sweep complete');
    if (summary.sent > 0) {
      await pool.query(
        `INSERT INTO scheduler_logs (job_key, name, kind, status, message, duration_ms)
         VALUES ('monthly_approval_reminder', 'Monthly approval reminder', 'Approval Scheduler', 'success', $1, $2)`,
        [`${summary.sent} sent, ${summary.skipped} skipped, ${summary.failed} failed (of ${summary.eligibleApprovers} eligible)`,
         Date.now() - startedAt]
      ).catch(() => {});
    }
  } catch (err) {
    logger.error({ err: err.message }, 'Monthly approval reminder sweep failed');
  }
}, cronOpts);

// Phase 4E — duplicate-send protection for the two Exit Interview cron jobs
// below. Both re-scan every currently-matching row on every run, so without
// this guard a second run on the same day (a backend restart mid-window, a
// manual re-trigger while testing) would re-notify the same still-pending
// task or still-open stage all over again. notifications has no resource_id
// column to key a "has this fired already" check on directly, so the check
// is keyed off a short reference tag embedded in the message text of the
// notification this same guard protects — no new table, no new column.
async function exitAlreadyNotifiedToday(employeeId, dedupTag) {
  const r = await pool.query(
    `SELECT 1 FROM notifications WHERE employee_id = $1 AND message LIKE $2 AND created_at > NOW() - INTERVAL '20 hours' LIMIT 1`,
    [employeeId, `%${dedupTag}%`]
  );
  return r.rows.length > 0;
}
// The email half of these same two jobs' §9 rows (both "Email" only, no
// in-app required, but the existing in-app calls are kept too — strictly
// more visible, never less compliant). Logs failure instead of swallowing
// it, same as Phase 4E's other new email call sites.
async function exitNotifyEmailOnce(employeeId, subject, text) {
  try {
    const r = await pool.query('SELECT email FROM employees WHERE id = $1', [employeeId]);
    const email = r.rows[0]?.email;
    if (email) await sendMail({ to: email, subject, text });
  } catch (err) {
    logger.error({ err: err.message }, 'Exit Interview notification email failed');
  }
}

// Exit Interview — daily last-working-day job (00:30 IST, section 9). The
// ONE other call site of applyRelievedIfDue besides Stage 6's own approve
// handler — covers a final approval that happened early, waiting for the
// day itself to arrive. If the day has arrived but the process is NOT yet
// COMPLETED, this never touches employees.status; it only alerts HR.
cron.schedule('30 0 * * *', async () => {
  try {
    const due = await pool.query(
      // A completed process whose last working day is today OR EARLIER and who
      // is not yet relieved: catches up a missed run (server down or restarting
      // at 00:30), which an exact-date match would skip for good.
      // applyRelievedIfDue is idempotent. The HR alert stays on the day itself.
      `SELECT r.id, r.employee_id, r.overall_status
         FROM exit_interview_reports r JOIN employees e ON e.id = r.employee_id
        WHERE (r.overall_status = 'completed' AND r.final_relieving_date <= CURRENT_DATE AND e.status <> 'relieved')
           OR (r.overall_status = 'in_progress' AND r.final_relieving_date = CURRENT_DATE)`
    );
    for (const row of due.rows) {
      if (row.overall_status === 'completed') {
        const result = await applyRelievedIfDue(row.id);
        if (result.applied) logger.info({ exitReportId: row.id, employeeId: row.employee_id }, 'Exit Interview: employee marked Relieved on last working day');
      } else {
        const hh = await pool.query(`SELECT id FROM employees WHERE role IN ('director','admin') AND status='active' ORDER BY (role='director') DESC, created_at ASC LIMIT 1`);
        const dedupTag = `(ref: ${String(row.id).slice(0, 8)})`;
        if (hh.rows[0]?.id && !(await exitAlreadyNotifiedToday(hh.rows[0].id, dedupTag))) {
          await createNotification(hh.rows[0].id, 'alert', 'Exit process incomplete on last working day',
            `An employee's last working day has arrived but their Exit Interview process is not yet complete. ${dedupTag}`, '/?section=exit');
          exitNotifyEmailOnce(hh.rows[0].id, 'Exit process incomplete on last working day',
            'An employee\'s last working day has arrived but their Exit Interview process is not yet complete. Please review it in NxtPeople.');
        }
        logger.warn({ exitReportId: row.id, employeeId: row.employee_id }, 'Exit Interview: last working day reached but process not completed');
      }
    }
  } catch (err) {
    logger.error({ err: err.message }, 'Exit Interview last-working-day job failed');
  }
}, cronOpts);

// Exit Interview — daily reminder/escalation sweep (08:00 IST, section 9).
// Any stage sitting 'pending' for more than 2 working days reminds its own
// assignee; past 4 days it also escalates to HR. Separately, flags any exit
// whose last working day is within 7 days while stages are still open.
cron.schedule('0 8 * * *', async () => {
  try {
    const stale = await pool.query(
      `SELECT sa.report_id, sa.stage_key, sa.assigned_approver_id, sa.unlocked_at,
              EXTRACT(DAY FROM NOW() - sa.unlocked_at)::int AS days_pending
         FROM exit_interview_stage_approvals sa
         JOIN exit_interview_reports r ON r.id = sa.report_id
        WHERE sa.status = 'pending' AND r.overall_status = 'in_progress'
          AND sa.unlocked_at IS NOT NULL AND sa.unlocked_at < NOW() - INTERVAL '2 days'`
    );
    let hrHeadId = null;
    for (const row of stale.rows) {
      const dedupTag = `(ref: ${String(row.report_id).slice(0, 8)}:${row.stage_key})`;
      if (row.assigned_approver_id && !(await exitAlreadyNotifiedToday(row.assigned_approver_id, dedupTag))) {
        await createNotification(row.assigned_approver_id, 'alert', 'Exit Interview task pending',
          `A task on an exit interview has been pending for ${row.days_pending} day(s). Please action it. ${dedupTag}`, '/?section=exit');
        exitNotifyEmailOnce(row.assigned_approver_id, 'Exit Interview task pending',
          `A task on an exit interview has been pending for ${row.days_pending} day(s). Please action it in NxtPeople.`);
      }
      if (row.days_pending >= 4) {
        if (hrHeadId === null) {
          const hh = await pool.query(`SELECT id FROM employees WHERE role IN ('director','admin') AND status='active' ORDER BY (role='director') DESC, created_at ASC LIMIT 1`);
          hrHeadId = hh.rows[0]?.id || false;
        }
        if (hrHeadId && !(await exitAlreadyNotifiedToday(hrHeadId, dedupTag))) {
          await createNotification(hrHeadId, 'alert', 'Exit Interview task overdue',
            `A task on an exit interview has been pending ${row.days_pending} day(s) with no action. ${dedupTag}`, '/?section=exit');
          exitNotifyEmailOnce(hrHeadId, 'Exit Interview task overdue',
            `A task on an exit interview has been pending ${row.days_pending} day(s) with no action. Please review it in NxtPeople.`);
        }
      }
    }

    const atRisk = await pool.query(
      `SELECT r.id, r.employee_id FROM exit_interview_reports r
        WHERE r.overall_status = 'in_progress' AND r.final_relieving_date = CURRENT_DATE + INTERVAL '7 days'`
    );
    for (const row of atRisk.rows) {
      const ra = await pool.query(`SELECT reporting_manager_id FROM employees WHERE id = $1`, [row.employee_id]);
      const targets = [ra.rows[0]?.reporting_manager_id].filter(Boolean);
      if (hrHeadId === null) {
        const hh = await pool.query(`SELECT id FROM employees WHERE role IN ('director','admin') AND status='active' ORDER BY (role='director') DESC, created_at ASC LIMIT 1`);
        hrHeadId = hh.rows[0]?.id || false;
      }
      if (hrHeadId) targets.push(hrHeadId);
      const dedupTag = `(ref: ${String(row.id).slice(0, 8)}:atrisk)`;
      for (const t of targets) {
        if (await exitAlreadyNotifiedToday(t, dedupTag)) continue;
        await createNotification(t, 'alert', 'At-risk exit — 7 days to last working day',
          `An exit process has open stages with only 7 days left until the last working day. ${dedupTag}`, '/?section=exit');
        exitNotifyEmailOnce(t, 'At-risk exit — 7 days to last working day',
          'An exit process has open stages with only 7 days left until the last working day. Please review it in NxtPeople.');
      }
    }
  } catch (err) {
    logger.error({ err: err.message }, 'Exit Interview reminder sweep failed');
  }
}, cronOpts);
