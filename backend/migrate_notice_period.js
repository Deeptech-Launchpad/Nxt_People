/* Notice period: an optional company-wide notice period (days) and the numbers
 * stored on each resignation. A NULL notice_days means no policy, so nothing
 * changes until HR sets one. Idempotent. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS exit_policy (
        id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        notice_days INT CHECK (notice_days IS NULL OR (notice_days >= 0 AND notice_days <= 365)),
        updated_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await pool.query(`INSERT INTO exit_policy (id) VALUES (1) ON CONFLICT DO NOTHING`);
    await pool.query(`ALTER TABLE exit_requests
      ADD COLUMN IF NOT EXISTS notice_days_required INT,
      ADD COLUMN IF NOT EXISTS notice_shortfall_days INT NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS shortfall_decision VARCHAR(20),
      ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ`);
    console.log('notice period ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
