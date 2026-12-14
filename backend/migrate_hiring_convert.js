/* Link a hired candidate to the employee record created from them. Idempotent. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`ALTER TABLE candidates ADD COLUMN IF NOT EXISTS converted_employee_id UUID REFERENCES employees(id) ON DELETE SET NULL`);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS candidates_converted_employee_uq ON candidates(converted_employee_id) WHERE converted_employee_id IS NOT NULL`);
    console.log('hiring convert ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
