/* Policy library: policies HR writes and publishes, and a record of who has read
 * and accepted which version. Editing a published policy in a way that matters
 * bumps its version, which asks everyone to accept it again. Idempotent. */
const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS policy_docs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'General',
        summary TEXT,
        body TEXT NOT NULL,
        version INT NOT NULL DEFAULT 1,
        requires_ack BOOLEAN NOT NULL DEFAULT TRUE,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
        effective_date DATE,
        published_at TIMESTAMPTZ,
        created_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS policy_acks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        policy_id UUID NOT NULL REFERENCES policy_docs(id) ON DELETE CASCADE,
        employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        version INT NOT NULL,
        acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (policy_id, employee_id, version)
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_policy_acks_emp ON policy_acks(employee_id)`);
    await client.query('COMMIT');
    console.log('policy library tables ready');
  } catch (e) { await client.query('ROLLBACK'); console.error(e); process.exitCode = 1; }
  finally { client.release(); await pool.end(); }
}
migrate();
