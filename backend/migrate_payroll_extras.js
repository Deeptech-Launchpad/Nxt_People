/* Payroll extras (idempotent): pay groups, failed bank transfers, labour
 * welfare fund rules, opening balances for people who moved over mid-year. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS pay_groups (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(80) NOT NULL UNIQUE,
      description VARCHAR(300),
      created_by UUID, created_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS pay_group_id UUID`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_employees_pay_group ON employees (pay_group_id)`);

    await pool.query(`ALTER TABLE payroll_payslips ADD COLUMN IF NOT EXISTS payment_status VARCHAR(10)`);
    await pool.query(`ALTER TABLE payroll_payslips ADD COLUMN IF NOT EXISTS payment_failed_at TIMESTAMPTZ`);
    await pool.query(`ALTER TABLE payroll_payslips ADD COLUMN IF NOT EXISTS payment_failure_reason VARCHAR(300)`);
    await pool.query(`ALTER TABLE payroll_payslips ADD COLUMN IF NOT EXISTS payment_retry_count INT NOT NULL DEFAULT 0`);

    // Amounts are entered by HR — the law differs by state and changes, so none are pre-filled.
    await pool.query(`CREATE TABLE IF NOT EXISTS lwf_rules (
      state VARCHAR(80) PRIMARY KEY,
      enabled BOOLEAN NOT NULL DEFAULT FALSE,
      employee_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
      employer_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
      months JSONB NOT NULL DEFAULT '[]'::jsonb,
      note VARCHAR(300),
      updated_by UUID, updated_at TIMESTAMPTZ DEFAULT NOW())`);

    await pool.query(`CREATE TABLE IF NOT EXISTS payroll_opening_balances (
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      financial_year VARCHAR(9) NOT NULL,
      gross NUMERIC(14,2) NOT NULL DEFAULT 0,
      tds NUMERIC(14,2) NOT NULL DEFAULT 0,
      pf NUMERIC(14,2) NOT NULL DEFAULT 0,
      pt NUMERIC(14,2) NOT NULL DEFAULT 0,
      esi NUMERIC(14,2) NOT NULL DEFAULT 0,
      note VARCHAR(200),
      updated_by UUID, updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (employee_id, financial_year))`);
    // How many months of the year the opening gross/TDS cover, so TDS for the
    // rest of the year is projected over the months still to be paid.
    await pool.query(`ALTER TABLE payroll_opening_balances ADD COLUMN IF NOT EXISTS months_covered SMALLINT`);
    console.log('payroll extras ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
