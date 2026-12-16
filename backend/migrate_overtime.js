/* Overtime (#38) and shift allowance (#39). Idempotent.
 * Nothing changes until HR switches overtime on and sets a shift allowance. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS overtime_settings (
      id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      enabled BOOLEAN NOT NULL DEFAULT FALSE,
      multiplier NUMERIC(4,2) NOT NULL DEFAULT 1.5 CHECK (multiplier >= 1 AND multiplier <= 5),
      min_minutes INT NOT NULL DEFAULT 30 CHECK (min_minutes >= 0 AND min_minutes <= 480),
      max_hours_per_day NUMERIC(4,2) CHECK (max_hours_per_day IS NULL OR (max_hours_per_day > 0 AND max_hours_per_day <= 16)),
      rate_basis VARCHAR(10) NOT NULL DEFAULT 'basic' CHECK (rate_basis IN ('basic','gross')),
      divisor_days INT NOT NULL DEFAULT 26 CHECK (divisor_days BETWEEN 20 AND 31),
      hours_per_day NUMERIC(4,2) NOT NULL DEFAULT 8 CHECK (hours_per_day > 0 AND hours_per_day <= 16),
      updated_by UUID, updated_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`INSERT INTO overtime_settings (id) VALUES (1) ON CONFLICT DO NOTHING`);

    await pool.query(`CREATE TABLE IF NOT EXISTS overtime_entries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      work_date DATE NOT NULL,
      hours NUMERIC(5,2) NOT NULL CHECK (hours > 0 AND hours <= 16),
      reason TEXT,
      status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','paid')),
      decided_by UUID, decided_at TIMESTAMPTZ, decision_note TEXT,
      adjustment_id UUID,
      created_by UUID, created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (employee_id, work_date))`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_ot_status_date ON overtime_entries (status, work_date)`);

    await pool.query(`ALTER TABLE shifts ADD COLUMN IF NOT EXISTS allowance_amount NUMERIC(10,2)
      CHECK (allowance_amount IS NULL OR (allowance_amount >= 0 AND allowance_amount <= 100000))`);

    // One payout per employee per month, so "Add to payroll" can never pay twice.
    await pool.query(`CREATE TABLE IF NOT EXISTS shift_allowance_payouts (
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      pay_year INT NOT NULL, pay_month INT NOT NULL,
      days INT NOT NULL, amount NUMERIC(12,2) NOT NULL,
      adjustment_id UUID, paid_by UUID, paid_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (employee_id, pay_year, pay_month))`);
    console.log('overtime + shift allowance ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
