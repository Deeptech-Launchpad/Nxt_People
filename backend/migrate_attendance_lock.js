/* Month-end attendance lock: HR closes a finished month so no one can change
 * its attendance afterwards (payroll reads frozen numbers). Reopening needs a
 * reason. A month with no row is open, so nothing changes until HR locks one.
 * Idempotent. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS attendance_month_locks (
        month CHAR(7) PRIMARY KEY CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
        is_locked BOOLEAN NOT NULL DEFAULT TRUE,
        locked_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        locked_at TIMESTAMPTZ,
        pending_at_lock JSONB,
        reopened_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        reopened_at TIMESTAMPTZ,
        reopen_reason TEXT
      )`);
    console.log('attendance month lock ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
