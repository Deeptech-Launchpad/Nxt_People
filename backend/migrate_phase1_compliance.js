/* Phase 1 (payroll and legal correctness) schema. Idempotent: safe to re-run.
 *
 *  payroll_tax_params — the per-financial-year, per-regime tax rules that are
 *  not slabs: standard deduction, the Section 87A rebate (income limit and
 *  maximum), marginal relief and cess. They change with every Budget, so they
 *  are settings, not code. Past years keep their own row, so an old payroll
 *  month recomputes with the rules that applied then.
 */
const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      CREATE TABLE IF NOT EXISTS payroll_tax_params (
        financial_year       VARCHAR(7)  NOT NULL,
        regime               VARCHAR(3)  NOT NULL CHECK (regime IN ('new','old')),
        standard_deduction   NUMERIC(12,2) NOT NULL,
        rebate_income_limit  NUMERIC(14,2) NOT NULL,
        rebate_max           NUMERIC(12,2) NOT NULL,
        marginal_relief      BOOLEAN NOT NULL DEFAULT FALSE,
        cess_rate            NUMERIC(6,4) NOT NULL DEFAULT 0.04,
        updated_by           UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (financial_year, regime)
      )`);
    // Budget 2025 rules, unchanged for 2026-27: new regime ₹75,000 standard
    // deduction and a rebate of up to ₹60,000 when taxable income is at most
    // ₹12 lakh (with marginal relief just above it); old regime ₹50,000 and
    // ₹12,500 up to ₹5 lakh. Earlier years keep the rules they had.
    await client.query(`
      INSERT INTO payroll_tax_params (financial_year, regime, standard_deduction, rebate_income_limit, rebate_max, marginal_relief)
      VALUES ('2023-24','new', 50000,  700000, 25000, TRUE),
             ('2023-24','old', 50000,  500000, 12500, FALSE),
             ('2024-25','new', 75000,  700000, 25000, TRUE),
             ('2024-25','old', 50000,  500000, 12500, FALSE),
             ('2025-26','new', 75000, 1200000, 60000, TRUE),
             ('2025-26','old', 50000,  500000, 12500, FALSE),
             ('2026-27','new', 75000, 1200000, 60000, TRUE),
             ('2026-27','old', 50000,  500000, 12500, FALSE)
      ON CONFLICT (financial_year, regime) DO NOTHING`);

    /* Wage rules (Code on Wages). One settings row: the half-of-pay share,
     * whether the deemed wage also drives PF (off by default so switching
     * this on is a deliberate HR decision), and which salary components are
     * dearness allowance. */
    await client.query(`
      CREATE TABLE IF NOT EXISTS payroll_wage_rules (
        id                  INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        min_wage_share      NUMERIC(4,3) NOT NULL DEFAULT 0.5,
        apply_to_pf         BOOLEAN NOT NULL DEFAULT FALSE,
        da_component_names  TEXT[] NOT NULL DEFAULT ARRAY['DA','Dearness Allowance'],
        updated_by          UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`INSERT INTO payroll_wage_rules (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);

    /* Minimum wages per state and skill level, versioned by date. HR enters
     * the notified monthly rate (basic + DA); no rates are seeded because
     * they change twice a year and differ by industry. */
    await client.query(`
      CREATE TABLE IF NOT EXISTS minimum_wages (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        state           VARCHAR(100) NOT NULL,
        skill_level     VARCHAR(20) NOT NULL CHECK (skill_level IN ('unskilled','semi_skilled','skilled','highly_skilled')),
        monthly_amount  NUMERIC(12,2) NOT NULL CHECK (monthly_amount > 0),
        effective_from  DATE NOT NULL,
        notes           TEXT,
        created_by      UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (state, skill_level, effective_from)
      )`);
    await client.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS skill_category VARCHAR(20) DEFAULT 'skilled'`);

    /* Gratuity rules: 15/26 × wage × years, eligibility years for permanent
     * and fixed-term staff, the cap, and which employment types are fixed-term. */
    await client.query(`
      CREATE TABLE IF NOT EXISTS gratuity_rules (
        id                    INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        days_per_year         NUMERIC(5,2) NOT NULL DEFAULT 15,
        divisor               NUMERIC(5,2) NOT NULL DEFAULT 26,
        min_years_permanent   NUMERIC(4,2) NOT NULL DEFAULT 5,
        min_years_fixed_term  NUMERIC(4,2) NOT NULL DEFAULT 1,
        cap                   NUMERIC(14,2) NOT NULL DEFAULT 2000000,
        fixed_term_types      TEXT[] NOT NULL DEFAULT ARRAY['On Contract','Fixed Term','Contract'],
        updated_by            UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`INSERT INTO gratuity_rules (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);

    /* Full & final settlement. The Code on Wages wants it paid within two
     * working days of the last day; how many days, which leave is paid out and
     * what each day is worth are all settings. */
    await client.query(`
      CREATE TABLE IF NOT EXISTS fnf_rules (
        id                     INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        deadline_working_days  INT NOT NULL DEFAULT 2 CHECK (deadline_working_days >= 0),
        encash_leave_codes     TEXT[] NOT NULL DEFAULT ARRAY['casual'],
        encash_basis           VARCHAR(10) NOT NULL DEFAULT 'basic_da' CHECK (encash_basis IN ('basic_da','gross')),
        encash_divisor         NUMERIC(5,2) NOT NULL DEFAULT 30 CHECK (encash_divisor > 0),
        notice_basis           VARCHAR(10) NOT NULL DEFAULT 'gross' CHECK (notice_basis IN ('basic_da','gross')),
        notice_divisor         NUMERIC(5,2) NOT NULL DEFAULT 30 CHECK (notice_divisor > 0),
        include_gratuity       BOOLEAN NOT NULL DEFAULT TRUE,
        updated_by             UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`INSERT INTO fnf_rules (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
    await client.query(`
      ALTER TABLE exit_interview_reports
        ADD COLUMN IF NOT EXISTS fnf_salary_due     NUMERIC(12,2),
        ADD COLUMN IF NOT EXISTS fnf_gratuity       NUMERIC(12,2),
        ADD COLUMN IF NOT EXISTS fnf_breakdown      JSONB,
        ADD COLUMN IF NOT EXISTS fnf_computed_at    TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS fnf_due_by         DATE,
        ADD COLUMN IF NOT EXISTS fnf_alert_sent_at  TIMESTAMPTZ`);

    await client.query('COMMIT');
    console.log('Phase 1 compliance schema ready');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 1 compliance migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
