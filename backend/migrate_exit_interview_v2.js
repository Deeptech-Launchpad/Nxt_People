/* ── Exit Interview workflow v2 — data model from the spec ──────────────────
 *  Extends the Phase 0 tables (migrate_exit_interview.js: exit_interview_reports,
 *  exit_interview_stage_approvals) to match every section of
 *  "Exit Interview Process Developer Specification.docx". Purely additive:
 *  every statement is `IF NOT EXISTS` / idempotent, nothing here drops,
 *  renames or rewrites an existing column, table or row. The six existing
 *  exit_interview_reports rows (and their stage rows) are untouched.
 *
 *  New columns on exit_interview_reports:
 *    Section C (Reporting Authority review)      — performance_rating, rehire_*,
 *                                                   handover_assessment/remarks,
 *                                                   successor_id, reporting_review_*
 *    Section D (Panel note additions)             — retention_risk_for_team,
 *                                                   attrition_class
 *      NOTE: left UNENCRYPTED, deliberately, alongside the Phase 0
 *      panel_comments/special_remarks/hr_signature_name columns already on
 *      this row — those already hold live plaintext data for existing
 *      reports, so encrypting only the two new columns here would both
 *      under-protect the row (the older plaintext columns are the more
 *      sensitive free text) and require a data-migration pass on live rows,
 *      which is outside this additive-only phase. Flagged as an open
 *      decision for Phase 2, not silently resolved.
 *    Section F (Final HR Approval / Full & Final) — fnf_*, docs_*,
 *                                                   final_rehire_eligibility,
 *                                                   rehire_override_reason,
 *                                                   alumni_opt_in, final_approved_*
 *
 *  New tables (brand new — no existing data, so their confidential columns
 *  ARE encrypted from the start via utils/exitDataCrypto.js):
 *    exit_survey_question        Q01–Q17 seed data, section 6.1
 *    exit_survey_answer          comment_enc encrypted
 *    exit_sensitive_flag         category_enc / details_text_enc encrypted
 *    exit_handover_item          per-category handover checklist (section 4/5)
 *    exit_handover_project       planned-vs-actual project handover rows
 *    exit_access_transfer        password-free access-transfer checklist
 *    exit_handover_signoff       the 4 fixed sign-offs
 *    exit_no_dues_template       the 12-row configurable template, section 6.2
 *    exit_no_dues_item           per-process no-dues rows
 *    exit_document               generated/uploaded exit documents
 *
 *  settings.exit_no_dues_owner_departments — JSONB mapping IT/ADMIN/ACCOUNTS
 *  to a real departments.id, matching the existing mfa_required_roles
 *  JSONB-on-settings convention. No org_id/multi-tenant column anywhere —
 *  this app is confirmed single-tenant.
 *
 *  Idempotent. Safe to re-run.
 *      node migrate_exit_interview_v2.js
 * ───────────────────────────────────────────────────────────────────────── */

const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // ── exit_interview_reports: Section C, D-additions, F ─────────────────
    await client.query(`
      ALTER TABLE exit_interview_reports
        ADD COLUMN IF NOT EXISTS performance_rating            SMALLINT,
        ADD COLUMN IF NOT EXISTS rehire_eligibility             VARCHAR(20),
        ADD COLUMN IF NOT EXISTS rehire_condition_text          VARCHAR(500),
        ADD COLUMN IF NOT EXISTS handover_assessment            VARCHAR(20),
        ADD COLUMN IF NOT EXISTS handover_remarks                TEXT,
        ADD COLUMN IF NOT EXISTS successor_id                   UUID REFERENCES employees(id),
        ADD COLUMN IF NOT EXISTS reporting_review_approved_by   UUID REFERENCES employees(id),
        ADD COLUMN IF NOT EXISTS reporting_review_approved_at   TIMESTAMPTZ,

        ADD COLUMN IF NOT EXISTS retention_risk_for_team        VARCHAR(10),
        ADD COLUMN IF NOT EXISTS attrition_class                VARCHAR(20),

        ADD COLUMN IF NOT EXISTS fnf_status                     VARCHAR(20) NOT NULL DEFAULT 'NOT_STARTED',
        ADD COLUMN IF NOT EXISTS fnf_dues_payable                NUMERIC(12,2),
        ADD COLUMN IF NOT EXISTS fnf_recoveries                  NUMERIC(12,2),
        ADD COLUMN IF NOT EXISTS fnf_notice_shortfall_recovery   NUMERIC(12,2),
        ADD COLUMN IF NOT EXISTS fnf_leave_encashment            NUMERIC(12,2),
        ADD COLUMN IF NOT EXISTS fnf_net_amount                  NUMERIC(12,2),
        ADD COLUMN IF NOT EXISTS fnf_paid_on                     DATE,
        ADD COLUMN IF NOT EXISTS docs_relieving_letter           BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS docs_experience_letter          BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS docs_service_certificate        BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS docs_form16_pf_details          BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS final_rehire_eligibility        VARCHAR(20),
        ADD COLUMN IF NOT EXISTS rehire_override_reason          TEXT,
        ADD COLUMN IF NOT EXISTS alumni_opt_in                   BOOLEAN,
        ADD COLUMN IF NOT EXISTS final_approved_by               UUID REFERENCES employees(id),
        ADD COLUMN IF NOT EXISTS final_approved_at               TIMESTAMPTZ
    `);

    // ── exit_survey_question (config/seed, section 6.1) ───────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_survey_question (
        id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        code           VARCHAR(10) NOT NULL UNIQUE,
        category       VARCHAR(30) NOT NULL,
        text           VARCHAR(300) NOT NULL,
        scale_type     VARCHAR(20) NOT NULL DEFAULT 'LIKERT_5',
        display_order  SMALLINT NOT NULL,
        is_active      BOOLEAN NOT NULL DEFAULT true,
        version        SMALLINT NOT NULL DEFAULT 1,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ── exit_survey_answer — confidential, comment encrypted ──────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_survey_answer (
        id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id   UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        question_id       UUID NOT NULL REFERENCES exit_survey_question(id),
        question_version  SMALLINT NOT NULL,
        rating            SMALLINT,
        not_applicable    BOOLEAN NOT NULL DEFAULT false,
        comment_enc       TEXT,
        created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (exit_process_id, question_id)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_survey_answer_report ON exit_survey_answer (exit_process_id)`);

    // ── exit_sensitive_flag — confidential, category/details encrypted ────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_sensitive_flag (
        id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id   UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        flag_answer       VARCHAR(20) NOT NULL,
        category_enc      TEXT,
        details_text_enc  TEXT,
        escalated_to      UUID REFERENCES employees(id),
        escalated_at      TIMESTAMPTZ,
        status            VARCHAR(20) NOT NULL DEFAULT 'OPEN',
        created_by        UUID REFERENCES employees(id),
        created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_sensitive_flag_report ON exit_sensitive_flag (exit_process_id)`);

    // ── exit_handover_item (section 4.10 / 5) ──────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_handover_item (
        id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id   UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        category          VARCHAR(50) NOT NULL,
        details           TEXT,
        status            VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        remarks           VARCHAR(500),
        taken_over_by     UUID REFERENCES employees(id),
        created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (exit_process_id, category)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_handover_item_report ON exit_handover_item (exit_process_id)`);

    // ── exit_handover_project (section 4.11) ───────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_handover_project (
        id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id       UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        project_name          VARCHAR(200) NOT NULL,
        planned_progress_pct  NUMERIC(5,2),
        actual_progress_pct   NUMERIC(5,2),
        handed_over_to        UUID REFERENCES employees(id),
        status                VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        remarks               VARCHAR(500),
        created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_handover_project_report ON exit_handover_project (exit_process_id)`);

    // ── exit_access_transfer (section 4.12 — no passwords, ever) ───────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_access_transfer (
        id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id   UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        access_type       VARCHAR(40) NOT NULL,
        system_name       VARCHAR(150),
        new_owner_id      UUID REFERENCES employees(id),
        is_done           BOOLEAN NOT NULL DEFAULT false,
        done_by           UUID REFERENCES employees(id),
        done_at           TIMESTAMPTZ,
        created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_access_transfer_report ON exit_access_transfer (exit_process_id)`);

    // ── exit_handover_signoff (section 4.13 — fixed 4-role order, V9) ──────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_handover_signoff (
        id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id    UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        signoff_role       VARCHAR(30) NOT NULL,
        signed_by          UUID REFERENCES employees(id),
        confirmation_text  VARCHAR(300) NOT NULL DEFAULT '',
        signed_at          TIMESTAMPTZ,
        signed_ip          VARCHAR(45),
        created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (exit_process_id, signoff_role)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_handover_signoff_report ON exit_handover_signoff (exit_process_id)`);

    // ── exit_no_dues_template (section 6.2 — configurable, org-less) ───────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_no_dues_template (
        id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        sl_no       SMALLINT NOT NULL UNIQUE,
        particular  VARCHAR(200) NOT NULL,
        owner_role  VARCHAR(20) NOT NULL,
        is_active   BOOLEAN NOT NULL DEFAULT true,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // ── exit_no_dues_item (section 4.14, per-process) ──────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_no_dues_item (
        id                     UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id        UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        sl_no                  SMALLINT NOT NULL,
        particular             VARCHAR(200) NOT NULL,
        owner_role             VARCHAR(20) NOT NULL,
        assigned_approver_id   UUID REFERENCES employees(id),
        details                VARCHAR(500),
        amount                 NUMERIC(12,2),
        status                 VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        remarks                VARCHAR(500),
        cleared_by             UUID REFERENCES employees(id),
        cleared_at             TIMESTAMPTZ,
        created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (exit_process_id, sl_no)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_no_dues_item_report ON exit_no_dues_item (exit_process_id)`);

    // ── exit_document (section 4.16) ───────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_document (
        id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id   UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        doc_type          VARCHAR(30) NOT NULL,
        file_url          VARCHAR(500) NOT NULL,
        generated         BOOLEAN NOT NULL DEFAULT false,
        uploaded_by       UUID REFERENCES employees(id),
        created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_document_report ON exit_document (exit_process_id)`);

    // ── settings: no-dues IT/Admin/Accounts owner departments ──────────────
    // Maps category -> a real departments.id, HR Head's choice (Settings UI,
    // Phase 3) — resolved to that department's head_id at Stage 5 start
    // (Phase 2), never a string match against employees.department.
    await client.query(`
      ALTER TABLE settings
        ADD COLUMN IF NOT EXISTS exit_no_dues_owner_departments JSONB NOT NULL DEFAULT '{}'::jsonb
    `);

    // ── Seed: 17 survey questions (section 6.1) ────────────────────────────
    const QUESTIONS = [
      ['Q01', 'ROLE_GROWTH', 'My role matched what I was told when I joined.', 1],
      ['Q02', 'ROLE_GROWTH', 'I had clear goals and knew what was expected of me.', 2],
      ['Q03', 'ROLE_GROWTH', 'I had opportunities to learn and upgrade my skills.', 3],
      ['Q04', 'ROLE_GROWTH', 'I could see a clear career path at AltiusNxt.', 4],
      ['Q05', 'ROLE_GROWTH', 'My work was recognised and appreciated.', 5],
      ['Q06', 'MANAGER_LEADERSHIP', 'I could approach my reporting authority or Division Head at any time with a problem.', 6],
      ['Q07', 'MANAGER_LEADERSHIP', 'I received regular, constructive feedback.', 7],
      ['Q08', 'MANAGER_LEADERSHIP', 'I was treated fairly and with respect.', 8],
      ['Q09', 'MANAGER_LEADERSHIP', 'Leadership communicated company direction clearly.', 9],
      ['Q10', 'CULTURE_WELLBEING', 'The policies are employee-friendly.', 10],
      ['Q11', 'CULTURE_WELLBEING', 'Complaints from staff or customers were acted upon promptly.', 11],
      ['Q12', 'CULTURE_WELLBEING', 'My workload was manageable and I could maintain work-life balance.', 12],
      ['Q13', 'CULTURE_WELLBEING', 'I felt included and safe to voice my opinions.', 13],
      ['Q14', 'CULTURE_WELLBEING', 'The tools, systems and infrastructure helped me do my job well.', 14],
      ['Q15', 'COMPENSATION_HR', 'My compensation was fair for my role and the market.', 15],
      ['Q16', 'COMPENSATION_HR', 'Benefits and leave policies met my needs.', 16],
      ['Q17', 'COMPENSATION_HR', 'HR processes (onboarding, payroll, queries) were smooth and responsive.', 17],
    ];
    for (const [code, category, text, order] of QUESTIONS) {
      await client.query(
        `INSERT INTO exit_survey_question (code, category, text, scale_type, display_order)
         VALUES ($1, $2, $3, 'LIKERT_5', $4)
         ON CONFLICT (code) DO NOTHING`,
        [code, category, text, order]
      );
    }

    // ── Seed: 12-row no-dues template (section 6.2) ────────────────────────
    // All 12 active per sign-off: items 9-12 (IT/Admin/Accounts) enabled by
    // default for all companies, same as items 1-8.
    const NO_DUES_TEMPLATE = [
      [1, 'Loss of Pay', 'DIVISION_HEAD'],
      [2, 'Loans / Advances', 'DIVISION_HEAD'],
      [3, 'Documents Pertaining to Corporate Office', 'DIVISION_HEAD'],
      [4, 'ISO Documents', 'DIVISION_HEAD'],
      [5, 'Library (Division)', 'DIVISION_HEAD'],
      [6, 'Library (HR)', 'HR'],
      [7, 'Pending Correspondence', 'DIVISION_HEAD'],
      [8, 'Pending Commitments to Customers', 'DIVISION_HEAD'],
      [9, 'Laptop, hardware and software licences returned', 'IT'],
      [10, 'Email, VPN, repository and cloud access revoked on last working day', 'IT'],
      [11, 'ID card / access card returned', 'ADMIN'],
      [12, 'Expense claims and advances settled', 'ACCOUNTS'],
    ];
    for (const [slNo, particular, ownerRole] of NO_DUES_TEMPLATE) {
      await client.query(
        `INSERT INTO exit_no_dues_template (sl_no, particular, owner_role, is_active)
         VALUES ($1, $2, $3, true)
         ON CONFLICT (sl_no) DO NOTHING`,
        [slNo, particular, ownerRole]
      );
    }

    await client.query('COMMIT');

    const counts = await pool.query(`
      SELECT (SELECT COUNT(*) FROM exit_survey_question) AS questions,
             (SELECT COUNT(*) FROM exit_no_dues_template) AS template_rows,
             (SELECT COUNT(*) FROM exit_interview_reports) AS reports`);
    console.log('✅ Exit Interview v2 data model ready.');
    console.log(`   ${counts.rows[0].questions} survey question(s), ${counts.rows[0].template_rows} no-dues template row(s) seeded.`);
    console.log(`   ${counts.rows[0].reports} existing exit_interview_reports row(s) — untouched by this migration.`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Exit Interview v2 migration failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit(process.exitCode || 0);
  }
}

migrate();
