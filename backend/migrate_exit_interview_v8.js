/* ── Exit Interview workflow v8 — separate TL vs Reporting Authority data ──
 *  UAT on the 8-stage (workflow_version=2) flow found that Stage 3 (TL
 *  Review) and Stage 5 (Reporting Authority Review) were sharing the same
 *  performance_rating/rehire_eligibility/rehire_condition_text columns —
 *  whichever of TL or RA saved last silently overwrote the other's values.
 *  Each needs its own, independently-saved perspective.
 *
 *  Purely additive, purely for workflow_version=2 going forward:
 *    - tl_performance_rating / tl_rehire_eligibility / tl_rehire_condition_text
 *      on exit_interview_reports — Stage 3's own columns. The existing
 *      performance_rating/rehire_eligibility/rehire_condition_text columns
 *      become Stage 5 (Reporting Authority)'s own, exclusively, for v2 —
 *      they are untouched here and keep meaning exactly what they always
 *      have for v1 reports.
 *    - exit_project_summary.perspective — lets the same table hold TL's
 *      project rows and Reporting Authority's project rows as separate
 *      sets instead of one shared list two roles were overwriting. Existing
 *      rows (all written by the employee/TL under the old shared-list
 *      design) are backfilled to 'EMPLOYEE_TL' so nothing already saved is
 *      lost or silently reassigned to the wrong perspective.
 *
 *  Nothing dropped, renamed or rewritten. v1 reports never read or write
 *  any of these columns.
 *      node migrate_exit_interview_v8.js
 * ───────────────────────────────────────────────────────────────────────── */

const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      ALTER TABLE exit_interview_reports
        ADD COLUMN IF NOT EXISTS tl_performance_rating SMALLINT,
        ADD COLUMN IF NOT EXISTS tl_rehire_eligibility VARCHAR(20),
        ADD COLUMN IF NOT EXISTS tl_rehire_condition_text TEXT
    `);

    await client.query(`
      ALTER TABLE exit_project_summary
        ADD COLUMN IF NOT EXISTS perspective VARCHAR(20) NOT NULL DEFAULT 'EMPLOYEE_TL'
    `);
    // Backfill is a no-op in practice (the column default already covers
    // every existing row), spelled out explicitly for clarity/idempotency.
    await client.query(`UPDATE exit_project_summary SET perspective = 'EMPLOYEE_TL' WHERE perspective IS NULL`);

    await client.query('COMMIT');

    const counts = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM exit_interview_reports WHERE tl_performance_rating IS NOT NULL) AS reports_with_tl_rating,
        (SELECT COUNT(*) FROM exit_project_summary) AS project_summary_rows,
        (SELECT COUNT(*) FROM exit_project_summary WHERE perspective = 'EMPLOYEE_TL') AS employee_tl_rows,
        (SELECT COUNT(*) FROM exit_project_summary WHERE perspective = 'RA') AS ra_rows
    `);
    const c = counts.rows[0];
    console.log('✅ Exit Interview v8 (TL vs Reporting Authority data separation) ready.');
    console.log(`   project_summary rows: ${c.project_summary_rows} (EMPLOYEE_TL: ${c.employee_tl_rows}, RA: ${c.ra_rows}). reports with tl_performance_rating set: ${c.reports_with_tl_rating} (expected 0 — brand new column).`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Exit Interview v8 migration failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit(process.exitCode || 0);
  }
}

migrate();
