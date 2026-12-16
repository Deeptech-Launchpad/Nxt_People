/* Travel policy: optional company-wide limits on a trip, plus an optional
 * estimated cost on each request. A NULL limit means no limit, so nothing changes
 * until HR sets one. Idempotent. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`ALTER TABLE travel_requests ADD COLUMN IF NOT EXISTS estimated_cost NUMERIC(12,2)`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS travel_policy (
        id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        max_trip_days INT CHECK (max_trip_days IS NULL OR max_trip_days > 0),
        advance_notice_days INT CHECK (advance_notice_days IS NULL OR advance_notice_days >= 0),
        max_cost_per_trip NUMERIC(12,2) CHECK (max_cost_per_trip IS NULL OR max_cost_per_trip > 0),
        max_cost_per_day NUMERIC(12,2) CHECK (max_cost_per_day IS NULL OR max_cost_per_day > 0),
        updated_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await pool.query(`INSERT INTO travel_policy (id) VALUES (1) ON CONFLICT DO NOTHING`);
    console.log('travel policy ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
