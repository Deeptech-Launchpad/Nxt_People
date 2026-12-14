/* Headcount plan (idempotent): how many people each department is meant to have in a year. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS headcount_plans (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      department VARCHAR(120) NOT NULL,
      year INT NOT NULL CHECK (year BETWEEN 2000 AND 2100),
      planned INT NOT NULL CHECK (planned >= 0 AND planned <= 5000),
      budget NUMERIC(14,2) CHECK (budget IS NULL OR budget >= 0),
      notes VARCHAR(400),
      updated_by UUID, updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (department, year))`);
    console.log('Headcount schema ready');
    process.exit(0);
  } catch (e) { console.error(e); process.exit(1); }
})();
