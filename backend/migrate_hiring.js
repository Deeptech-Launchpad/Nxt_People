/* Hiring: job openings, a candidate pipeline, interview notes and employee
 * referrals (with the referral bonus tracked). Idempotent. */
const pool = require('./db');

async function migrate() {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`
      CREATE TABLE IF NOT EXISTS job_openings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title TEXT NOT NULL,
        department TEXT,
        location TEXT,
        employment_type TEXT NOT NULL DEFAULT 'full_time' CHECK (employment_type IN ('full_time','part_time','contract','intern')),
        experience TEXT,
        description TEXT,
        positions INT NOT NULL DEFAULT 1 CHECK (positions > 0),
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft','open','on_hold','closed')),
        referral_bonus NUMERIC(12,2),
        hiring_manager_id UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        closed_at TIMESTAMPTZ
      )`);
    await c.query(`
      CREATE TABLE IF NOT EXISTS candidates (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        opening_id UUID NOT NULL REFERENCES job_openings(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT,
        resume_url TEXT,
        source TEXT NOT NULL DEFAULT 'direct' CHECK (source IN ('direct','referral','portal','agency')),
        referred_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        referral_note TEXT,
        stage TEXT NOT NULL DEFAULT 'applied' CHECK (stage IN ('applied','screening','interview','offer','hired','rejected')),
        reject_reason TEXT,
        bonus_amount NUMERIC(12,2),
        bonus_status TEXT NOT NULL DEFAULT 'none' CHECK (bonus_status IN ('none','eligible','paid')),
        created_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        stage_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await c.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_candidate_email_opening ON candidates(opening_id, lower(email))`);
    await c.query(`CREATE INDEX IF NOT EXISTS idx_candidates_opening ON candidates(opening_id, stage)`);
    await c.query(`CREATE INDEX IF NOT EXISTS idx_candidates_referrer ON candidates(referred_by)`);
    await c.query(`
      CREATE TABLE IF NOT EXISTS candidate_notes (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
        author_id UUID REFERENCES employees(id) ON DELETE SET NULL,
        body TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await c.query('COMMIT');
    console.log('hiring tables ready');
  } catch (e) { await c.query('ROLLBACK'); console.error(e); process.exitCode = 1; }
  finally { c.release(); await pool.end(); }
}
migrate();
