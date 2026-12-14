/* Phase 2 (My Pay and employee records) schema. Idempotent: safe to re-run.
 *
 *  Tax:
 *   - payroll_tax_params.limits: the old-regime deduction caps and the HRA
 *     rule percentages, per financial year, so a Budget change is a setting.
 *   - payroll_tax_declarations: metro city and landlord details for HRA,
 *     previous-employer income for mid-year joiners, and the proof (Form
 *     12BB) review state with the amounts HR verified.
 *   - payroll_tax_proofs: one uploaded proof per row, stored through
 *     utils/documentStore (encrypted, in the employee's folder).
 */
const pool = require('./db');

const DEFAULT_LIMITS = {
  sec80c: 150000, sec80d: 25000, homeLoan: 200000,
  hraMetroPct: 0.5, hraOtherPct: 0.4, hraRentOverBasicPct: 0.1,
  landlordPanAboveRent: 100000,
};

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`ALTER TABLE payroll_tax_params ADD COLUMN IF NOT EXISTS limits JSONB`);
    await client.query(`UPDATE payroll_tax_params SET limits = $1::jsonb WHERE limits IS NULL`, [JSON.stringify(DEFAULT_LIMITS)]);

    await client.query(`
      ALTER TABLE payroll_tax_declarations
        ADD COLUMN IF NOT EXISTS metro_city          BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS landlord_name       VARCHAR(150),
        ADD COLUMN IF NOT EXISTS landlord_pan        VARCHAR(10),
        ADD COLUMN IF NOT EXISTS prev_employer_name  VARCHAR(200),
        ADD COLUMN IF NOT EXISTS prev_employer_tan   VARCHAR(10),
        ADD COLUMN IF NOT EXISTS prev_gross          NUMERIC(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS prev_tds            NUMERIC(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS prev_pf             NUMERIC(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS prev_pt             NUMERIC(12,2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS proof_status        VARCHAR(20) NOT NULL DEFAULT 'not_submitted',
        ADD COLUMN IF NOT EXISTS proof_note          TEXT,
        ADD COLUMN IF NOT EXISTS proof_submitted_at  TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS verified_amounts    JSONB,
        ADD COLUMN IF NOT EXISTS proof_verified_by   UUID REFERENCES employees(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS proof_verified_at   TIMESTAMPTZ`);
    await client.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_tax_declarations_proof_status_check') THEN
          ALTER TABLE payroll_tax_declarations ADD CONSTRAINT payroll_tax_declarations_proof_status_check
            CHECK (proof_status IN ('not_submitted','submitted','verified','returned'));
        END IF;
      END $$`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS payroll_tax_proofs (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        employee_id      UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        financial_year   VARCHAR(9) NOT NULL,
        section          VARCHAR(20) NOT NULL CHECK (section IN ('hra','80c','80d','80e','home_loan','other','prev_employer')),
        description      VARCHAR(200),
        amount           NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
        folder           TEXT,
        stored_name      TEXT,
        original_name    TEXT,
        is_encrypted     BOOLEAN NOT NULL DEFAULT FALSE,
        file_size        INT,
        status           VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
        accepted_amount  NUMERIC(12,2),
        review_note      TEXT,
        reviewed_by      UUID REFERENCES employees(id) ON DELETE SET NULL,
        reviewed_at      TIMESTAMPTZ,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tax_proofs_emp_fy ON payroll_tax_proofs (employee_id, financial_year)`);

    /* Salary advance: the employee asks, HR approves, and the approved
     * amount becomes a payroll_loans row so the existing monthly recovery
     * takes it back. Limits are settings in advance_rules. */
    await client.query(`
      CREATE TABLE IF NOT EXISTS advance_rules (
        id                  INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        enabled             BOOLEAN NOT NULL DEFAULT TRUE,
        max_times_net       NUMERIC(5,2) NOT NULL DEFAULT 1 CHECK (max_times_net > 0),
        max_months          INT NOT NULL DEFAULT 3 CHECK (max_months BETWEEN 1 AND 24),
        min_service_days    INT NOT NULL DEFAULT 90 CHECK (min_service_days >= 0),
        one_open_at_a_time  BOOLEAN NOT NULL DEFAULT TRUE,
        updated_by          UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`INSERT INTO advance_rules (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS salary_advances (
        id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        employee_id    UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        amount         NUMERIC(12,2) NOT NULL CHECK (amount > 0),
        months         INT NOT NULL CHECK (months >= 1),
        reason         TEXT,
        status         VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
        approved_amount NUMERIC(12,2),
        approved_months INT,
        review_note    TEXT,
        reviewed_by    UUID REFERENCES employees(id) ON DELETE SET NULL,
        reviewed_at    TIMESTAMPTZ,
        loan_id        UUID REFERENCES payroll_loans(id) ON DELETE SET NULL,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_salary_advances_emp ON salary_advances (employee_id, status)`);

    /* Form 16 Part A comes from TRACES; HR uploads one per employee per year.
     * Part B is generated from payroll. */
    await client.query(`
      CREATE TABLE IF NOT EXISTS form16_part_a (
        id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        employee_id    UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        financial_year VARCHAR(9) NOT NULL,
        folder         TEXT, stored_name TEXT, original_name TEXT,
        is_encrypted   BOOLEAN NOT NULL DEFAULT FALSE,
        uploaded_by    UUID REFERENCES employees(id) ON DELETE SET NULL,
        uploaded_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (employee_id, financial_year)
      )`);

    /* ── Employee records ─────────────────────────────────────────────── */

    // Nominees per purpose (PF, gratuity, insurance...); shares per purpose
    // add up to 100.
    await client.query(`
      CREATE TABLE IF NOT EXISTS employee_nominees (
        id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        employee_id    UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        purpose        VARCHAR(20) NOT NULL CHECK (purpose IN ('pf','gratuity','insurance','general')),
        name           VARCHAR(150) NOT NULL,
        relationship   VARCHAR(60),
        date_of_birth  DATE,
        share_pct      NUMERIC(5,2) NOT NULL CHECK (share_pct > 0 AND share_pct <= 100),
        address        TEXT,
        guardian_name  VARCHAR(150),
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_nominees_emp ON employee_nominees (employee_id, purpose)`);

    // Document expiry (passport, visa, work permit, licences...).
    await client.query(`
      ALTER TABLE employee_documents
        ADD COLUMN IF NOT EXISTS expires_on        DATE,
        ADD COLUMN IF NOT EXISTS expiry_alerted_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS expiry_alert_step INT`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS document_expiry_rules (
        id          INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        alert_days  INT[] NOT NULL DEFAULT ARRAY[60,30,7],
        notify_hr   BOOLEAN NOT NULL DEFAULT TRUE,
        updated_by  UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`INSERT INTO document_expiry_rules (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);

    // Transfers between company / unit / division / department / location /
    // manager, with history. A future-dated one is applied by the daily job.
    await client.query(`
      CREATE TABLE IF NOT EXISTS employee_transfers (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        employee_id     UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        effective_date  DATE NOT NULL,
        from_values     JSONB NOT NULL,
        to_values       JSONB NOT NULL,
        reason          TEXT,
        status          VARCHAR(10) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','applied','cancelled')),
        applied_at      TIMESTAMPTZ,
        created_by      UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_transfers_emp ON employee_transfers (employee_id, effective_date DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_transfers_due ON employee_transfers (effective_date) WHERE status = 'scheduled'`);

    // Rehire: the same record comes back; each earlier stint is kept here.
    await client.query(`
      CREATE TABLE IF NOT EXISTS employee_tenures (
        id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        employee_id    UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        employee_code  VARCHAR(50),
        joined_on      DATE,
        exited_on      DATE,
        exit_status    VARCHAR(30),
        exit_reason    TEXT,
        designation    VARCHAR(150),
        department     VARCHAR(150),
        rehired_on     DATE NOT NULL,
        rehired_by     UUID REFERENCES employees(id) ON DELETE SET NULL,
        note           TEXT,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tenures_emp ON employee_tenures (employee_id)`);

    // Custom fields HR defines on the employee record.
    await client.query(`
      CREATE TABLE IF NOT EXISTS custom_field_defs (
        id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        label               VARCHAR(80) NOT NULL,
        field_type          VARCHAR(10) NOT NULL CHECK (field_type IN ('text','number','date','select','checkbox')),
        options             TEXT[] NOT NULL DEFAULT '{}',
        required            BOOLEAN NOT NULL DEFAULT FALSE,
        visible_to_employee BOOLEAN NOT NULL DEFAULT TRUE,
        employee_can_edit   BOOLEAN NOT NULL DEFAULT FALSE,
        sort_order          INT NOT NULL DEFAULT 0,
        is_active           BOOLEAN NOT NULL DEFAULT TRUE,
        created_by          UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS employee_custom_values (
        employee_id  UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        field_id     UUID NOT NULL REFERENCES custom_field_defs(id) ON DELETE CASCADE,
        value        TEXT,
        updated_by   UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (employee_id, field_id)
      )`);

    await client.query('COMMIT');
    console.log('Phase 2 records schema ready');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 2 records migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
