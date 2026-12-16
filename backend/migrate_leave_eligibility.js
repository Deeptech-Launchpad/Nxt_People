/* Leave eligibility: an optional "available only after N days of service" per
 * leave type. NULL = no waiting period, so nothing changes until HR sets one.
 * Idempotent. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS eligible_after_days INT
      CHECK (eligible_after_days IS NULL OR (eligible_after_days >= 0 AND eligible_after_days <= 3650))`);
    console.log('leave eligibility ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
