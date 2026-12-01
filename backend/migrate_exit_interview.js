/* ── HR-initiated Exit Interview workflow ──────────────────────────────────
 *  Separate from the pre-existing, employee-initiated `exit_requests` table
 *  (routes/exit.js) — that flow is untouched. This one is triggered from
 *  Employees → Edit Employee → Employment Status = Resigned and runs a
 *  sequential, stage-based approval process (HR Initiation → Employee Exit
 *  Interview → Reporting Authority → Handover → Division Head/No Dues →
 *  Final HR Approval) before employees.status is ever touched.
 *
 *  exit_interview_reports   one persistent row per exit process. Every stage
 *                           autosaves into this same row (JSONB sections +
 *                           a few scalar columns), so reopening always shows
 *                           exactly what was last saved. `version` backs
 *                           optimistic-concurrency checks on autosave.
 *  exit_interview_stage_approvals
 *                           one row per (report, stage) — the actual gate.
 *                           locked -> pending -> approved | rejected.
 *
 *  Idempotent. Safe to re-run.
 *      node migrate_exit_interview.js
 * ───────────────────────────────────────────────────────────────────────── */

const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_interview_reports (
        id                       UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        employee_id              UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        overall_status           VARCHAR(20) NOT NULL DEFAULT 'in_progress', -- in_progress | completed | cancelled
        current_stage            VARCHAR(30) NOT NULL DEFAULT 'employee_interview',

        initiated_by             UUID REFERENCES employees(id),
        initiated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),

        reason_for_leaving       TEXT,
        prepared_by              TEXT,
        proposed_relieving_date  DATE,
        final_relieving_date     DATE,
        relieving_date_history   JSONB NOT NULL DEFAULT '[]',

        performance_entries      JSONB NOT NULL DEFAULT '[]',

        interview                JSONB NOT NULL DEFAULT '{}',
        panel_comments           TEXT,
        special_remarks          TEXT,
        hr_signature_name        TEXT,
        hr_signature_date        DATE,

        handover                 JSONB NOT NULL DEFAULT '{}',
        division_head_id         UUID REFERENCES employees(id),

        no_dues_items            JSONB NOT NULL DEFAULT '[]',

        submitted_at             TIMESTAMPTZ,
        version                  INTEGER NOT NULL DEFAULT 1,

        created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // One open process per employee at a time. Completed/cancelled rows stay
    // as history and never block a later process (e.g. a rehire resigning
    // again), which is why this is a partial index, not a plain UNIQUE.
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS exit_interview_reports_one_open_per_employee
        ON exit_interview_reports (employee_id) WHERE overall_status = 'in_progress'
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_interview_reports_employee ON exit_interview_reports (employee_id)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS exit_interview_stage_approvals (
        id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        report_id             UUID NOT NULL REFERENCES exit_interview_reports(id) ON DELETE CASCADE,
        stage_key             VARCHAR(30) NOT NULL,
        assigned_approver_id  UUID REFERENCES employees(id),
        status                VARCHAR(12) NOT NULL DEFAULT 'locked', -- locked | pending | approved | rejected
        comments              TEXT,
        acted_by              UUID REFERENCES employees(id),
        acted_at              TIMESTAMPTZ,
        unlocked_at           TIMESTAMPTZ,
        created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(report_id, stage_key)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_exit_interview_stages_report ON exit_interview_stage_approvals (report_id)`);

    await client.query('COMMIT');

    const r = await pool.query(`
      SELECT (SELECT COUNT(*) FROM exit_interview_reports) AS reports,
             (SELECT COUNT(*) FROM exit_interview_stage_approvals) AS stages`);
    console.log('✅ Exit Interview workflow tables ready.');
    console.log(`   ${r.rows[0].reports} report(s), ${r.rows[0].stages} stage row(s) currently on file.`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Exit Interview migration failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit(process.exitCode || 0);
  }
}

migrate();
