/* Workplace modules: desk booking, learning (courses + enrolments), perks & benefits.
 * Idempotent (CREATE TABLE IF NOT EXISTS). */
const pool = require('./db');

async function migrate() {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    // ── Desk booking ────────────────────────────────────────────────
    await c.query(`
      CREATE TABLE IF NOT EXISTS desks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        label TEXT NOT NULL,
        zone TEXT NOT NULL DEFAULT 'Main floor',
        kind TEXT NOT NULL DEFAULT 'desk' CHECK (kind IN ('desk','room')),
        capacity INT,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (zone, label)
      )`);
    await c.query(`
      CREATE TABLE IF NOT EXISTS desk_bookings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        desk_id UUID NOT NULL REFERENCES desks(id) ON DELETE CASCADE,
        employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        booking_date DATE NOT NULL,
        status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    // one live booking per desk per day, and one desk per person per day
    await c.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_desk_day ON desk_bookings(desk_id, booking_date) WHERE status='booked'`);
    await c.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_person_day ON desk_bookings(employee_id, booking_date) WHERE status='booked'`);
    // ── Learning ────────────────────────────────────────────────────
    await c.query(`
      CREATE TABLE IF NOT EXISTS courses (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title TEXT NOT NULL,
        provider TEXT,
        category TEXT NOT NULL DEFAULT 'General',
        description TEXT,
        url TEXT,
        duration_hours NUMERIC(6,1),
        mandatory BOOLEAN NOT NULL DEFAULT FALSE,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await c.query(`
      CREATE TABLE IF NOT EXISTS course_enrollments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','in_progress','completed')),
        progress INT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
        due_date DATE,
        assigned_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        self_enrolled BOOLEAN NOT NULL DEFAULT FALSE,
        completed_at TIMESTAMPTZ,
        rating INT CHECK (rating BETWEEN 1 AND 5),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (course_id, employee_id)
      )`);
    await c.query(`CREATE INDEX IF NOT EXISTS idx_enroll_emp ON course_enrollments(employee_id)`);
    // ── Perks ───────────────────────────────────────────────────────
    await c.query(`
      CREATE TABLE IF NOT EXISTS perks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'General',
        partner TEXT,
        description TEXT,
        how_to TEXT,
        needs_approval BOOLEAN NOT NULL DEFAULT TRUE,
        valid_till DATE,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await c.query(`
      CREATE TABLE IF NOT EXISTS perk_requests (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        perk_id UUID NOT NULL REFERENCES perks(id) ON DELETE CASCADE,
        employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        note TEXT,
        status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected','fulfilled')),
        decision_note TEXT,
        decided_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        decided_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await c.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_perk_open ON perk_requests(perk_id, employee_id) WHERE status IN ('requested','approved')`);
    await c.query('COMMIT');
    console.log('workplace tables ready');
  } catch (e) { await c.query('ROLLBACK'); console.error(e); process.exitCode = 1; }
  finally { c.release(); await pool.end(); }
}
migrate();
