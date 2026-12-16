/* Increment planning + automatic revision letters (idempotent). */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`ALTER TABLE letter_settings ADD COLUMN IF NOT EXISTS auto_increment_letter BOOLEAN NOT NULL DEFAULT TRUE`);
    await pool.query(`ALTER TABLE letter_settings ADD COLUMN IF NOT EXISTS increment_template_id UUID`);
    await pool.query(`ALTER TABLE payroll_increments ADD COLUMN IF NOT EXISTS letter_id UUID`);
    await pool.query(`ALTER TABLE payroll_increments ADD COLUMN IF NOT EXISTS plan_id UUID`);

    await pool.query(`CREATE TABLE IF NOT EXISTS increment_plans (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(120) NOT NULL,
      effective_date DATE NOT NULL,
      budget_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
      status VARCHAR(12) NOT NULL DEFAULT 'draft',
      created_by UUID, submitted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE TABLE IF NOT EXISTS increment_plan_items (
      plan_id UUID NOT NULL REFERENCES increment_plans(id) ON DELETE CASCADE,
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      percent NUMERIC(6,2) NOT NULL DEFAULT 0,
      note VARCHAR(300),
      increment_id UUID, skip_reason VARCHAR(200),
      PRIMARY KEY (plan_id, employee_id))`);
    console.log('Increment planning schema ready');
    process.exit(0);
  } catch (e) { console.error(e); process.exit(1); }
})();
