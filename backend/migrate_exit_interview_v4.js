/* ── Exit Interview workflow v4 — V1 (Last Working Day validation) ──────────
 *  The spec's own canonical schema (section 4.1) lists resignation_date as
 *  its own required field, distinct from last_working_day AND from any
 *  initiation timestamp: "Y" required, no "auto-filled from X" note (unlike
 *  date_of_joining, which explicitly says "Auto-filled from profile").
 *  Nothing in this codebase captures that fact today — initiated_at is when
 *  HR got to the digital process, which is not the same date as when the
 *  employee actually resigned. Rather than assume the two are interchangeable
 *  (explicitly told not to), this adds the field the spec actually asks for.
 *
 *  resignation_date is nullable — the 11 existing reports cannot have this
 *  retroactively known, and nothing here invents a date for them. V1 is
 *  enforced only going forward, for reports that have a resignation_date
 *  (new ones, which the API now requires at creation).
 *
 *  Purely additive. Nothing dropped, renamed or rewritten.
 *      node migrate_exit_interview_v4.js
 * ───────────────────────────────────────────────────────────────────────── */

const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      ALTER TABLE exit_interview_reports
        ADD COLUMN IF NOT EXISTS resignation_date DATE
    `);
    await client.query('COMMIT');

    const counts = await pool.query(`
      SELECT COUNT(*) AS reports, COUNT(resignation_date) AS with_date FROM exit_interview_reports`);
    console.log('✅ Exit Interview v4 (V1) ready.');
    console.log(`   ${counts.rows[0].reports} existing report(s) — untouched. ${counts.rows[0].with_date} already have a resignation_date (expected: 0).`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Exit Interview v4 migration failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit(process.exitCode || 0);
  }
}

migrate();
