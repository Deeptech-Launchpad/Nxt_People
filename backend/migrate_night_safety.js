/* Night-shift safety for women (#40). Idempotent. Mode defaults to off, so
 * nothing changes until HR switches it on. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS night_safety_settings (
      id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      mode VARCHAR(10) NOT NULL DEFAULT 'off' CHECK (mode IN ('off','warn','require')),
      night_from VARCHAR(5) NOT NULL DEFAULT '20:00',
      night_to VARCHAR(5) NOT NULL DEFAULT '06:00',
      updated_by UUID, updated_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`INSERT INTO night_safety_settings (id) VALUES (1) ON CONFLICT DO NOTHING`);
    await pool.query(`CREATE TABLE IF NOT EXISTS night_safety_records (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      consent_on DATE NOT NULL,
      transport_note TEXT NOT NULL,
      valid_until DATE,
      recorded_by UUID, recorded_at TIMESTAMPTZ DEFAULT NOW(), revoked_at TIMESTAMPTZ)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_night_safety_emp ON night_safety_records (employee_id)`);
    console.log('night safety ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
