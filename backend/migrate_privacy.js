/* Privacy: notice + consent (#169), my data requests (#170), data clean-up and
 * incident response (#171), pay privacy (#172). Idempotent. Nothing changes
 * for anyone until HR publishes a notice or switches a setting. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS privacy_settings (
      id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      managers_see_team_pay BOOLEAN NOT NULL DEFAULT TRUE,
      candidate_retention_months INT CHECK (candidate_retention_months IS NULL OR candidate_retention_months BETWEEN 1 AND 120),
      updated_by UUID, updated_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`INSERT INTO privacy_settings (id) VALUES (1) ON CONFLICT DO NOTHING`);

    await pool.query(`CREATE TABLE IF NOT EXISTS privacy_notices (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      version INT NOT NULL UNIQUE,
      title VARCHAR(160) NOT NULL,
      body TEXT NOT NULL,
      published_by UUID, published_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE TABLE IF NOT EXISTS privacy_consents (
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      notice_id UUID NOT NULL REFERENCES privacy_notices(id) ON DELETE CASCADE,
      accepted_at TIMESTAMPTZ DEFAULT NOW(), ip TEXT,
      PRIMARY KEY (employee_id, notice_id))`);

    await pool.query(`CREATE TABLE IF NOT EXISTS data_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      kind VARCHAR(12) NOT NULL CHECK (kind IN ('access','correction','erasure','restrict')),
      details TEXT,
      status VARCHAR(12) NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','completed','rejected')),
      response_note TEXT, handled_by UUID, handled_at TIMESTAMPTZ,
      due_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
      created_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_data_requests_status ON data_requests (status, due_at)`);

    await pool.query(`CREATE TABLE IF NOT EXISTS privacy_incidents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title VARCHAR(160) NOT NULL,
      description TEXT,
      discovered_on DATE NOT NULL DEFAULT CURRENT_DATE,
      data_types TEXT,
      affected_count INT CHECK (affected_count IS NULL OR affected_count >= 0),
      status VARCHAR(12) NOT NULL DEFAULT 'open' CHECK (status IN ('open','contained','closed')),
      actions TEXT,
      authority_notified_on DATE, people_notified_on DATE,
      created_by UUID, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW())`);

    await pool.query(`ALTER TABLE candidates ADD COLUMN IF NOT EXISTS anonymised_at TIMESTAMPTZ`);
    console.log('privacy ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
