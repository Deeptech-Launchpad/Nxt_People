/* ── Per-request ceiling on an hourly leave type ──────────────────────────
 *  Permission already had a monthly allowance (leave_types.accrual_amount) and,
 *  separately, a tighter cap on any ONE request. That second number was a
 *  constant in routes/leaves.js — 2 hours — so every organisation on this code
 *  got the same one. A client whose policy is "permission, maximum 1 hour"
 *  could not be configured, only edited in source.
 *
 *  This adds the column the constant should have been. NULL means "not set",
 *  and the code then falls back to the old 2 hours, so every existing instance
 *  behaves exactly as before until somebody chooses a number. Applies to hourly
 *  types only; for a day-based type it is ignored.
 *
 *  Idempotent — safe to run more than once.
 *    node migrate_leave_type_request_cap.js
 * ───────────────────────────────────────────────────────────────────────── */
require('dotenv').config();
const pool = require('./db');

(async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS max_hours_per_request NUMERIC(5,2)`);

    // A ceiling of zero or less would make the type impossible to apply for,
    // which is a switch-off, and there is already one of those (is_active).
    await client.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_types_max_hours_per_request_positive') THEN
          ALTER TABLE leave_types ADD CONSTRAINT leave_types_max_hours_per_request_positive
            CHECK (max_hours_per_request IS NULL OR max_hours_per_request > 0);
        END IF;
      END $$;`);

    await client.query('COMMIT');

    const col = await client.query(
      `SELECT data_type FROM information_schema.columns
        WHERE table_name = 'leave_types' AND column_name = 'max_hours_per_request'`);
    console.log(`  ok   leave_types.max_hours_per_request ${col.rows[0]?.data_type || 'MISSING'}`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
})();
