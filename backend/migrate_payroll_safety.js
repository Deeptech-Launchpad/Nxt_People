/* Payroll safety layer: settings, two-person sign-off per month, and salary
 * holds. Everything is off / empty by default, so payroll behaves exactly as it
 * did until HR switches something on. Idempotent. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS payroll_safety_settings (
        id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        big_change_pct INT NOT NULL DEFAULT 20 CHECK (big_change_pct BETWEEN 1 AND 500),
        require_two_person BOOLEAN NOT NULL DEFAULT FALSE,
        updated_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await pool.query(`INSERT INTO payroll_safety_settings (id) VALUES (1) ON CONFLICT DO NOTHING`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS payroll_run_signoffs (
        pay_year INT NOT NULL,
        pay_month INT NOT NULL CHECK (pay_month BETWEEN 1 AND 12),
        status TEXT NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','approved')),
        prepared_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        prepared_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        approved_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        approved_at TIMESTAMPTZ,
        note TEXT,
        PRIMARY KEY (pay_year, pay_month)
      )`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS payroll_holds (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        pay_year INT NOT NULL,
        pay_month INT NOT NULL CHECK (pay_month BETWEEN 1 AND 12),
        reason TEXT NOT NULL,
        held_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        held_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        released_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        released_at TIMESTAMPTZ,
        release_note TEXT
      )`);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_hold_active ON payroll_holds(employee_id, pay_year, pay_month) WHERE released_at IS NULL`);
    console.log('payroll safety ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
