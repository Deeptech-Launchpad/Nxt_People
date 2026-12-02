/* ── Backfill attendance rows for already-approved no-punch leave days ─────
 *  UAT fix (Attendance → Team hiding leaves/LOP) root cause: reclassifyRange
 *  (utils/attendanceReprocess.js) only ever UPDATEd an attendance row that
 *  already existed — a day nobody punched on had no row, so a plain full-day
 *  Casual/Sick/LOP leave taken without a punch never got classified, on
 *  My Attendance OR Attendance → Team, both of which render from the same
 *  `attendance` rows. That gap is now closed going forward: reclassifyRange
 *  calls the new backfillMissingLeaveDays() helper at approval time, which
 *  inserts the missing row and nothing else.
 *
 *  This is the one-time catch-up for leaves that were already approved
 *  BEFORE that fix existed — the EXACT SAME helper, so there is no second
 *  implementation to drift from the live one. For every employee with at
 *  least one approved, non-permission leave, it runs backfillMissingLeave-
 *  Days over the full span their approved leaves cover.
 *
 *  Safety — deliberately NOT reclassifyRange (which also re-verifies and
 *  rewrites the `status` of days that already have a row against today's
 *  policy — fine for the narrow range one leave approval just touched, far
 *  too wide a blast radius for a whole employee's leave history run in
 *  bulk, since it would silently re-judge ordinary present/absent days that
 *  have nothing to do with this bug). backfillMissingLeaveDays only ever
 *  INSERTs: it is structurally incapable of touching a date that already
 *  has an attendance row (NOT EXISTS in its own query, plus the table's
 *  UNIQUE(employee_id, date) + ON CONFLICT DO NOTHING as a second guard).
 *  No check_in/check_out value, and no already-recorded status, is ever
 *  read, written or overwritten.
 *
 *  Idempotent — safe to run again; the second run finds nothing left to
 *  insert.
 *      node migrate_backfill_approved_leaves_attendance.js
 * ───────────────────────────────────────────────────────────────────────── */

const pool = require('./db');
const { backfillMissingLeaveDays } = require('./utils/attendanceReprocess');

async function migrate() {
  try {
    const cfgRes = await pool.query(`SELECT attendance_policy_config AS policy, timezone FROM settings LIMIT 1`);
    const cfg = cfgRes.rows[0]?.policy || {};
    const tz = cfgRes.rows[0]?.timezone || 'Asia/Kolkata';

    // One row per employee: the span their approved, non-permission leaves
    // cover. backfillMissingLeaveDays only ever inserts a row for a date
    // that has none, so handing it the full span is safe regardless of how
    // wide it is.
    const spans = await pool.query(`
      SELECT l.employee_id, MIN(l.start_date)::text AS "from", MAX(l.end_date)::text AS "to"
        FROM leaves l
        JOIN employees e ON e.id = l.employee_id AND e.deleted_at IS NULL
       WHERE l.status = 'approved' AND l.leave_type <> 'permission'
       GROUP BY l.employee_id
    `);

    let employeesTouched = 0;
    let daysInserted = 0;
    for (const row of spans.rows) {
      const out = await backfillMissingLeaveDays(pool, {
        employeeId: row.employee_id, from: row.from, to: row.to, cfg, tz,
      });
      if (out.changed) employeesTouched++;
      daysInserted += out.changed;
    }

    console.log('✅ Backfill of already-approved leave days complete.');
    console.log(`   ${spans.rows.length} employee(s) with approved leave history scanned.`);
    console.log(`   ${employeesTouched} employee(s) had at least one day inserted.`);
    console.log(`   ${daysInserted} day(s) newly given an attendance row (none existed before — no existing row was ever touched).`);
  } catch (err) {
    console.error('❌ Backfill migration failed:', err);
    process.exitCode = 1;
  } finally {
    process.exit(process.exitCode || 0);
  }
}

migrate();
