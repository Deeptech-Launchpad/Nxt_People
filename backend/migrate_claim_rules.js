/* Expense claim rules: optional per-claim-type limits. No row = no rule, so nothing
 * changes for anyone until HR sets one. Idempotent. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS claim_rules (
        claim_type TEXT PRIMARY KEY,
        monthly_limit NUMERIC(12,2) CHECK (monthly_limit IS NULL OR monthly_limit > 0),
        receipt_above NUMERIC(12,2) CHECK (receipt_above IS NULL OR receipt_above >= 0),
        max_age_days INT CHECK (max_age_days IS NULL OR max_age_days > 0),
        updated_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    console.log('claim_rules ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
