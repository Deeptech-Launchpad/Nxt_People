/* Confidential cases: workplace grievances, harassment complaints and personal-data
 * requests (see / correct / delete my data). One thread per case, with HR-only
 * internal notes kept apart from replies the employee can see. Idempotent. */
const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS hr_cases (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        case_no BIGSERIAL,
        kind TEXT NOT NULL CHECK (kind IN ('grievance','harassment','data_access','data_correction','data_erasure')),
        employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_review','resolved','closed')),
        due_date DATE,
        resolution TEXT,
        resolved_at TIMESTAMPTZ,
        resolved_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_hr_cases_employee ON hr_cases(employee_id, created_at DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_hr_cases_status ON hr_cases(status, created_at DESC)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS hr_case_notes (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        case_id UUID NOT NULL REFERENCES hr_cases(id) ON DELETE CASCADE,
        author_id UUID REFERENCES employees(id) ON DELETE SET NULL,
        body TEXT NOT NULL,
        internal BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_hr_case_notes_case ON hr_case_notes(case_id, created_at)`);
    await client.query('COMMIT');
    console.log('Cases schema ready');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Cases migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
