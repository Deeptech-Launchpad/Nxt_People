/* ── Exit Interview workflow v3 — Phase 2.1 gap closure ─────────────────────
 *  Closes three schema gaps left open after Phase 2, per the spec:
 *
 *   V2  — HR panel membership. New table exit_panel_member. Stage 1 submit
 *         (POST /) now requires at least one member tagged role='HR' whose
 *         real employees.role is admin/hr_admin (never a client-supplied
 *         label), plus a resolved division_head_id and reporting authority.
 *
 *   V14 — Absconding/Termination skip path. New column
 *         exit_interview_reports.separation_type (default 'RESIGNATION' —
 *         every existing report is a normal resignation; nothing about an
 *         existing row's meaning changes). HR_HEAD may skip Stage 2 only
 *         when separation_type is ABSCONDING or TERMINATION, with a
 *         mandatory reason recorded as the stage's own `comments` field —
 *         no new column needed for that, exit_interview_stage_approvals
 *         already has one.
 *
 *   V13 — Per-document completion states. New table
 *         exit_document_requirement, one row per (report, required letter),
 *         status PENDING|GENERATED|NOT_APPLICABLE, with marked_by/marked_at
 *         set server-side only. Replaces the old "at least one of four
 *         booleans is true" soft check at Stage 6. Backfilled for every
 *         existing report from its current docs_* booleans — GENERATED
 *         where a flag is already true, PENDING otherwise. Backfilled rows
 *         are left with marked_by/marked_at = NULL rather than inventing a
 *         name or timestamp nobody recorded; the legacy docs_* booleans
 *         themselves are left untouched (nothing dropped or overwritten).
 *
 *  Purely additive: ADD COLUMN IF NOT EXISTS / CREATE TABLE IF NOT EXISTS /
 *  ON CONFLICT DO NOTHING throughout. Nothing here drops, renames or
 *  rewrites an existing column, table or row.
 *
 *  Idempotent. Safe to re-run.
 *      node migrate_exit_interview_v3.js
 * ───────────────────────────────────────────────────────────────────────── */

const pool = require('./db');

const REQUIRED_DOC_TYPES = ['RELIEVING_LETTER', 'EXPERIENCE_LETTER', 'SERVICE_CERTIFICATE', 'FORM_16'];
const DOC_TYPE_TO_LEGACY_COLUMN = {
  RELIEVING_LETTER: 'docs_relieving_letter',
  EXPERIENCE_LETTER: 'docs_experience_letter',
  SERVICE_CERTIFICATE: 'docs_service_certificate',
  FORM_16: 'docs_form16_pf_details',
};

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // ── V14: separation_type ────────────────────────────────────────────
    await client.query(`
      ALTER TABLE exit_interview_reports
        ADD COLUMN IF NOT EXISTS separation_type VARCHAR(20) NOT NULL DEFAULT 'RESIGNATION'
    `);
    await client.query(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'exit_interview_reports_separation_type_check'
        ) THEN
          ALTER TABLE exit_interview_reports
            ADD CONSTRAINT exit_interview_reports_separation_type_check
            CHECK (separation_type IN ('RESIGNATION','TERMINATION','RETIREMENT','END_OF_CONTRACT','ABSCONDING','DEATH'));
        END IF;
      END $$;
    `);

    // ── V2: HR panel membership ─────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_panel_member (
        id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id   UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        panel_member_id   UUID NOT NULL REFERENCES employees(id),
        role              VARCHAR(20) NOT NULL,
        created_by        UUID REFERENCES employees(id),
        created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (exit_process_id, panel_member_id)
      )
    `);
    await client.query(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'exit_panel_member_role_check'
        ) THEN
          ALTER TABLE exit_panel_member
            ADD CONSTRAINT exit_panel_member_role_check
            CHECK (role IN ('HR','REPORTING_AUTHORITY','OTHER'));
        END IF;
      END $$;
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_panel_member_report ON exit_panel_member (exit_process_id)`);

    // ── V13: per-document completion states ─────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_document_requirement (
        id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id   UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        doc_type          VARCHAR(30) NOT NULL,
        status            VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        marked_by         UUID REFERENCES employees(id),
        marked_at         TIMESTAMPTZ,
        created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (exit_process_id, doc_type)
      )
    `);
    await client.query(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'exit_document_requirement_doc_type_check'
        ) THEN
          ALTER TABLE exit_document_requirement
            ADD CONSTRAINT exit_document_requirement_doc_type_check
            CHECK (doc_type IN ('RELIEVING_LETTER','EXPERIENCE_LETTER','SERVICE_CERTIFICATE','FORM_16'));
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'exit_document_requirement_status_check'
        ) THEN
          ALTER TABLE exit_document_requirement
            ADD CONSTRAINT exit_document_requirement_status_check
            CHECK (status IN ('PENDING','GENERATED','NOT_APPLICABLE'));
        END IF;
      END $$;
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_document_requirement_report ON exit_document_requirement (exit_process_id)`);

    // Backfill: every existing report gets its 4 requirement rows. GENERATED
    // where the corresponding legacy boolean is already true (preserves what
    // was already recorded), PENDING otherwise. marked_by/marked_at are left
    // NULL — we don't know who or when for history that predates this table,
    // and inventing a name or timestamp would misrepresent the record.
    const reports = await client.query(`SELECT id, docs_relieving_letter, docs_experience_letter, docs_service_certificate, docs_form16_pf_details FROM exit_interview_reports`);
    for (const r of reports.rows) {
      for (const docType of REQUIRED_DOC_TYPES) {
        const legacyFlag = r[DOC_TYPE_TO_LEGACY_COLUMN[docType]];
        await client.query(
          `INSERT INTO exit_document_requirement (exit_process_id, doc_type, status)
           VALUES ($1, $2, $3)
           ON CONFLICT (exit_process_id, doc_type) DO NOTHING`,
          [r.id, docType, legacyFlag ? 'GENERATED' : 'PENDING']
        );
      }
    }

    await client.query('COMMIT');

    const counts = await pool.query(`
      SELECT (SELECT COUNT(*) FROM exit_interview_reports) AS reports,
             (SELECT COUNT(*) FROM exit_document_requirement) AS doc_reqs,
             (SELECT COUNT(*) FROM exit_panel_member) AS panel_members`);
    console.log('✅ Exit Interview v3 (Phase 2.1) data model ready.');
    console.log(`   ${counts.rows[0].reports} existing exit_interview_reports row(s) — untouched.`);
    console.log(`   ${counts.rows[0].doc_reqs} exit_document_requirement row(s) after backfill.`);
    console.log(`   ${counts.rows[0].panel_members} exit_panel_member row(s) (0 expected — new table, nothing to backfill).`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Exit Interview v3 migration failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit(process.exitCode || 0);
  }
}

migrate();
