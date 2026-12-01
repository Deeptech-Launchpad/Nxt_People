/* ── Exit Interview workflow v7 — 8-stage restructuring (dual-version) ─────
 *  UAT feedback asked for the 6-stage workflow to become 8 stages (new TL
 *  Review + standalone Taking-Over Associate stages, Handover ownership
 *  moving to HR + IT Support, HR Verification moving to the final HR
 *  Approval stage, a read-only Division-Head final-approval stage).
 *
 *  There is a real, in-progress 6-stage report (#74244b5b) being tested
 *  live right now, so this cannot be a rewrite — it's a dual-version split.
 *  `workflow_version` selects which stage-key set/logic a report uses:
 *  existing reports default to 1 (untouched, 6-stage logic, forever), new
 *  reports get 2 (8-stage logic). The route-layer code mints 8 brand-new
 *  stage_key strings for v2 rather than reusing any v1 key, so this
 *  migration only needs to ADD new, nullable/defaulted columns and new,
 *  empty-until-used child tables — nothing existing is read differently.
 *
 *  New columns on exit_interview_reports:
 *    - workflow_version: NOT NULL DEFAULT 1, so every existing row (incl.
 *      #74244b5b) is explicitly pinned to v1 behaviour by this migration
 *      itself, not by an absence of a value.
 *    - tl_id: the new Stage-1 "Team Lead" selector (v2 only — no existing
 *      employees.tl_id concept exists anywhere in the codebase to resolve
 *      this automatically, so it's a plain HR-picked FK per report).
 *    - taking_over_associate_id: promotes the v1 handover JSONB hack
 *      (`handover.takingOverAssociateId`) to a first-class column for v2,
 *      so canView()/my-pending-tasks need no special-case JSONB reads for
 *      this role in the new flow — a real assigned_approver_id FK on the
 *      new `taking_over_associate` stage row does that job for free.
 *    - original_certificates_returned: new Stage-7 (HR Approval) yes/no
 *      field, replacing the removed SERVICE_CERTIFICATE document row.
 *
 *  New tables, both v2-only (never written for a v1 report):
 *    - exit_project_summary: Stage-2 employee-authored project rows,
 *      Stage-3/5 TL+Reporting-Authority shared review, Stage-4/8 read-only
 *      preview. Deliberately separate from exit_handover_project (that
 *      table's planned/actual-% and status columns belong to the old,
 *      v1-only "Add project" feature and don't fit this field shape).
 *    - exit_benefit_closure: Stage-7's new 8-item Employee Benefits
 *      Closure Checklist (Provident Fund, ESI, EDLI, Accident Insurance,
 *      EPF Admin Charges, Gratuity, Mediclaim, TDS).
 *
 *  Purely additive — nothing dropped, renamed or rewritten. Every existing
 *  row on every existing table keeps every existing value exactly as-is.
 *      node migrate_exit_interview_v7.js
 * ───────────────────────────────────────────────────────────────────────── */

const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      ALTER TABLE exit_interview_reports
        ADD COLUMN IF NOT EXISTS workflow_version SMALLINT NOT NULL DEFAULT 1,
        ADD COLUMN IF NOT EXISTS tl_id UUID REFERENCES employees(id),
        ADD COLUMN IF NOT EXISTS taking_over_associate_id UUID REFERENCES employees(id),
        ADD COLUMN IF NOT EXISTS original_certificates_returned VARCHAR(10)
    `);

    // ── exit_project_summary (Stage 2/3/5/8 — repeating project rows) ──────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_project_summary (
        id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id    UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        project_name       VARCHAR(255),
        special_interest   TEXT,
        remarks            TEXT,
        display_order      INT NOT NULL DEFAULT 0,
        created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_project_summary_report ON exit_project_summary (exit_process_id)`);

    // ── exit_benefit_closure (Stage 7 — 8-item benefits checklist) ─────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_benefit_closure (
        id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        exit_process_id UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        benefit_key     VARCHAR(40) NOT NULL,
        status          VARCHAR(20) NOT NULL DEFAULT 'NOT_CLOSED',
        updated_by      UUID REFERENCES employees(id),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (exit_process_id, benefit_key)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_benefit_closure_report ON exit_benefit_closure (exit_process_id)`);

    await client.query('COMMIT');

    const counts = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM exit_interview_reports) AS total_reports,
        (SELECT COUNT(*) FROM exit_interview_reports WHERE workflow_version = 1) AS v1_reports,
        (SELECT COUNT(*) FROM exit_interview_reports WHERE workflow_version = 2) AS v2_reports,
        (SELECT COUNT(*) FROM exit_project_summary) AS project_summary_rows,
        (SELECT COUNT(*) FROM exit_benefit_closure) AS benefit_closure_rows
    `);
    const c = counts.rows[0];
    console.log('✅ Exit Interview v7 (8-stage restructuring scaffolding) ready.');
    console.log(`   ${c.total_reports} existing report(s) — all pinned to workflow_version=1 (expected v1=${c.total_reports}, v2=0). project_summary rows: ${c.project_summary_rows} (expected 0). benefit_closure rows: ${c.benefit_closure_rows} (expected 0).`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Exit Interview v7 migration failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit(process.exitCode || 0);
  }
}

migrate();
