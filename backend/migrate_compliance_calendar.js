/* Compliance / due-date calendar (#97, #107). Idempotent.
 * Seeds the usual Indian statutory due dates. They are editable and must be
 * confirmed with the company's accountant — rules differ by state and size. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS compliance_obligations (
      key VARCHAR(40) PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      category VARCHAR(20) NOT NULL DEFAULT 'payroll',
      frequency VARCHAR(10) NOT NULL CHECK (frequency IN ('monthly','quarterly','yearly')),
      due_day INT CHECK (due_day IS NULL OR due_day BETWEEN 1 AND 28),
      due_dates JSONB,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      note TEXT, sort_order INT NOT NULL DEFAULT 100,
      updated_by UUID, updated_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE TABLE IF NOT EXISTS compliance_filings (
      obligation_key VARCHAR(40) NOT NULL REFERENCES compliance_obligations(key) ON DELETE CASCADE,
      period VARCHAR(12) NOT NULL,
      done_by UUID, done_at TIMESTAMPTZ DEFAULT NOW(), reference VARCHAR(120), note TEXT,
      PRIMARY KEY (obligation_key, period))`);
    const seed = [
      ['salary', 'Salary payment', 'payroll', 'monthly', 7, null, true, 'Wages for the month are due by the 7th of the next month (10th for 1,000+ employees). Confirm with your accountant.', 10],
      ['tds', 'TDS payment (challan 281)', 'tax', 'monthly', 7, null, true, 'Tax deducted from salary, paid by the 7th of the next month.', 20],
      ['pf', 'PF contribution and ECR', 'statutory', 'monthly', 15, null, true, 'Provident fund payment and return by the 15th of the next month.', 30],
      ['esi', 'ESI contribution', 'statutory', 'monthly', 15, null, true, 'ESI payment by the 15th of the next month.', 40],
      ['pt', 'Professional tax', 'statutory', 'monthly', 20, null, false, 'Due date differs by state. Switch on and set your state’s day.', 50],
      ['q24', '24Q — quarterly TDS return', 'tax', 'quarterly', null, JSON.stringify(['07-31', '10-31', '01-31', '05-31']), true, 'Due after each quarter: 31 Jul, 31 Oct, 31 Jan, 31 May.', 60],
      ['form16', 'Form 16 to employees', 'tax', 'yearly', null, JSON.stringify(['06-15']), true, 'Issue to every employee by 15 June for the year that ended in March.', 70],
      ['lwf', 'Labour welfare fund', 'statutory', 'yearly', null, JSON.stringify(['01-15']), false, 'Due date and rate differ by state. Switch on and set your date.', 80],
    ];
    for (const s of seed) {
      await pool.query(`INSERT INTO compliance_obligations (key,name,category,frequency,due_day,due_dates,enabled,note,sort_order)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9) ON CONFLICT (key) DO NOTHING`, s);
    }
    console.log('compliance calendar ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
