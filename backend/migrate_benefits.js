/* Benefits & wellbeing (idempotent): insurance, yearly check-up, counselling
 * line details, weekly wellbeing check-in, flexible benefits, night cab. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS benefit_settings (
      id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      counselling_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      counselling_name VARCHAR(120), counselling_phone VARCHAR(40), counselling_hours VARCHAR(120), counselling_note VARCHAR(400),
      checkup_enabled BOOLEAN NOT NULL DEFAULT TRUE, checkup_note VARCHAR(400),
      checkin_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      flex_enabled BOOLEAN NOT NULL DEFAULT FALSE, flex_pool_annual NUMERIC(10,2) NOT NULL DEFAULT 0,
      cab_enabled BOOLEAN NOT NULL DEFAULT FALSE, cab_cutoff_hours INT NOT NULL DEFAULT 4,
      updated_by UUID, updated_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`INSERT INTO benefit_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);

    await pool.query(`CREATE TABLE IF NOT EXISTS insurance_policies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(120) NOT NULL, provider VARCHAR(120), policy_no VARCHAR(60),
      cover_amount NUMERIC(12,2), valid_from DATE, valid_to DATE,
      covers_dependants BOOLEAN NOT NULL DEFAULT TRUE, max_dependants INT NOT NULL DEFAULT 4,
      notes VARCHAR(600), is_active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE TABLE IF NOT EXISTS insurance_enrolments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      policy_id UUID NOT NULL REFERENCES insurance_policies(id) ON DELETE CASCADE,
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      member_id VARCHAR(60), status VARCHAR(10) NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ DEFAULT NOW(), UNIQUE (policy_id, employee_id))`);
    await pool.query(`CREATE TABLE IF NOT EXISTS insurance_dependants (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      enrolment_id UUID NOT NULL REFERENCES insurance_enrolments(id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL, relation VARCHAR(30) NOT NULL, dob DATE,
      verified BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW())`);

    await pool.query(`CREATE TABLE IF NOT EXISTS checkup_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      year INT NOT NULL, preferred_date DATE, preferred_slot VARCHAR(10),
      status VARCHAR(10) NOT NULL DEFAULT 'requested', scheduled_for TIMESTAMPTZ, note VARCHAR(300),
      decided_by UUID, created_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_checkup_year ON checkup_requests (employee_id, year) WHERE status <> 'cancelled'`);

    await pool.query(`CREATE TABLE IF NOT EXISTS wellbeing_checkins (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      week_start DATE NOT NULL, mood SMALLINT NOT NULL CHECK (mood BETWEEN 1 AND 5),
      note VARCHAR(500), share_note BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW(), UNIQUE (employee_id, week_start))`);

    await pool.query(`CREATE TABLE IF NOT EXISTS flex_benefits (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(120) NOT NULL, description VARCHAR(300), annual_limit NUMERIC(10,2) NOT NULL DEFAULT 0,
      is_active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE TABLE IF NOT EXISTS flex_selections (
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      benefit_id UUID NOT NULL REFERENCES flex_benefits(id) ON DELETE CASCADE,
      year INT NOT NULL, amount NUMERIC(10,2) NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (employee_id, benefit_id, year))`);

    await pool.query(`CREATE TABLE IF NOT EXISTS cab_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      travel_date DATE NOT NULL, direction VARCHAR(8) NOT NULL, shift_label VARCHAR(60),
      pickup_time VARCHAR(5), pickup_address VARCHAR(300), drop_address VARCHAR(300), reason VARCHAR(200),
      status VARCHAR(10) NOT NULL DEFAULT 'requested',
      vehicle VARCHAR(60), driver_name VARCHAR(80), driver_phone VARCHAR(30), decision_note VARCHAR(200),
      decided_by UUID, created_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_cab_date ON cab_requests (travel_date, status)`);
    console.log('Benefits schema ready');
    process.exit(0);
  } catch (e) { console.error(e); process.exit(1); }
})();
