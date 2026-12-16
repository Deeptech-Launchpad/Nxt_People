/* Attendance methods (idempotent): selfie at check-in, and the entrance
 * tablet (kiosk) with per-person PINs. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS attendance_method_settings (
      id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      selfie_mode VARCHAR(10) NOT NULL DEFAULT 'off' CHECK (selfie_mode IN ('off','optional','required')),
      selfie_retention_days INT NOT NULL DEFAULT 90,
      kiosk_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      updated_by UUID, updated_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`INSERT INTO attendance_method_settings (id) VALUES (1) ON CONFLICT DO NOTHING`);

    await pool.query(`CREATE TABLE IF NOT EXISTS attendance_selfies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      attendance_id UUID, date DATE NOT NULL,
      kind VARCHAR(8) NOT NULL DEFAULT 'in',
      source VARCHAR(8) NOT NULL DEFAULT 'app',
      mime VARCHAR(30) NOT NULL DEFAULT 'image/jpeg',
      image BYTEA NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_selfie_emp_date ON attendance_selfies (employee_id, date)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_selfie_created ON attendance_selfies (created_at)`);

    await pool.query(`CREATE TABLE IF NOT EXISTS attendance_kiosks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(80) NOT NULL, location_name VARCHAR(120),
      latitude NUMERIC(10,7), longitude NUMERIC(10,7),
      token_hash VARCHAR(64) NOT NULL UNIQUE,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      last_seen_at TIMESTAMPTZ, created_by UUID, created_at TIMESTAMPTZ DEFAULT NOW())`);

    await pool.query(`CREATE TABLE IF NOT EXISTS employee_kiosk_pins (
      employee_id UUID PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
      pin_hash VARCHAR(100) NOT NULL,
      failed_attempts INT NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ,
      updated_at TIMESTAMPTZ DEFAULT NOW())`);

    await pool.query(`CREATE TABLE IF NOT EXISTS kiosk_punches (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      kiosk_id UUID REFERENCES attendance_kiosks(id) ON DELETE SET NULL,
      employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
      code_entered VARCHAR(40), action VARCHAR(10), outcome VARCHAR(12) NOT NULL, detail VARCHAR(200),
      created_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_kiosk_punch_time ON kiosk_punches (created_at DESC)`);
    console.log('Attendance methods schema ready');
    process.exit(0);
  } catch (e) { console.error(e); process.exit(1); }
})();
