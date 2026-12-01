/* ── Exit Interview workflow v9 — two UAT cleanups, workflow_version=2 only ──
 *  Both fixes are code changes that are correct for any NEW v2 report (new
 *  seeding already excludes/uses the right values); this migration is the
 *  one-time DATA fix for v2 reports created BEFORE those code changes
 *  existed — e.g. #33180de7, caught live still showing the old values.
 *
 *  1. Stage 6 (handover_v2) No-Dues — drop the 4 items
 *     NO_DUES_EXCLUDED_PARTICULARS_V2 already excludes for new seeding
 *     (Documents Pertaining to Corporate Office, Pending Correspondence,
 *     Pending Commitments to Customers, Expense claims and advances
 *     settled) from any v2 report's exit_no_dues_item rows that still have
 *     them (seeded before the exclusion existed). 12 -> 8, matching every
 *     freshly-seeded v2 report.
 *  2. Stage 7 (hr_approval) Required Documents — rename any v2 report's
 *     FORM_16 row in exit_document_requirement to PAYSLIP (UPDATE, not
 *     delete+insert, so status/markedBy/markedAt are preserved exactly).
 *
 *  Strictly workflow_version=2 in both cases — v1 reports (incl. the live
 *  #74244b5b) are not touched by either statement.
 *      node migrate_exit_interview_v9.js
 * ───────────────────────────────────────────────────────────────────────── */

const pool = require('./db');

const EXCLUDED_PARTICULARS = [
  'Documents Pertaining to Corporate Office',
  'Pending Correspondence',
  'Pending Commitments to Customers',
  'Expense claims and advances settled',
];

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // exit_document_requirement.doc_type has a CHECK constraint (added by
    // migrate_exit_interview_v3.js) that didn't know about PAYSLIP — widen
    // it additively before the rename below, keeping every existing allowed
    // value (v1's SERVICE_CERTIFICATE/FORM_16 included).
    await client.query(`
      ALTER TABLE exit_document_requirement DROP CONSTRAINT IF EXISTS exit_document_requirement_doc_type_check;
      ALTER TABLE exit_document_requirement ADD CONSTRAINT exit_document_requirement_doc_type_check
        CHECK (doc_type IN ('RELIEVING_LETTER','EXPERIENCE_LETTER','SERVICE_CERTIFICATE','FORM_16','PAYSLIP'));
    `);

    const deleted = await client.query(
      `DELETE FROM exit_no_dues_item nd
         USING exit_interview_reports r
        WHERE r.id = nd.exit_process_id AND r.workflow_version = 2
          AND nd.particular = ANY($1)
        RETURNING nd.id`,
      [EXCLUDED_PARTICULARS]
    );

    const renamed = await client.query(
      `UPDATE exit_document_requirement dr
          SET doc_type = 'PAYSLIP'
         FROM exit_interview_reports r
        WHERE r.id = dr.exit_process_id AND r.workflow_version = 2
          AND dr.doc_type = 'FORM_16'
        RETURNING dr.id`
    );

    await client.query('COMMIT');

    console.log('✅ Exit Interview v9 (No-Dues trim + FORM_16->PAYSLIP, v2-only) applied.');
    console.log(`   no-dues rows deleted: ${deleted.rows.length}. document-requirement rows renamed: ${renamed.rows.length}.`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Exit Interview v9 migration failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit(process.exitCode || 0);
  }
}

migrate();
