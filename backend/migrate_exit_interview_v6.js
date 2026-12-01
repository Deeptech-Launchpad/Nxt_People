/* ── Exit Interview workflow v6 — exit_document storage metadata ───────────
 *  Phase 4D-B Part A. exit_document has held only `file_url` since Phase 2.1
 *  — enough to record a reference, not enough to actually read a file back
 *  through utils/documentStore.js, which needs `folder`/`storedName`/
 *  `encrypted` specifically (see readDocument()'s signature) to find a file
 *  on disk and decrypt it correctly. Without these columns, the only way to
 *  serve an exit document would be the same "legacy flat file" guess
 *  routes/documents.js keeps only for its own pre-migration rows — and that
 *  guess always assumes plaintext, which would silently stop being true the
 *  moment DOCUMENT_ENCRYPTION_KEY is ever configured.
 *
 *  Three new, nullable, additive columns — mirrors employee_documents'
 *  already-proven folder/stored_name/is_encrypted columns exactly, so the
 *  same documentStore.storeDocument()/readDocument() pair works unchanged
 *  for exit documents too.
 *
 *  The one existing row (a synthetic test row from earlier-phase API
 *  testing, file_url '/uploads/test-relieving-letter.pdf', no real file
 *  behind it) is left completely untouched — these columns simply stay
 *  NULL for it, exactly as a legacy row should. Nothing is backfilled,
 *  nothing is guessed for it.
 *
 *  Purely additive. Nothing dropped, renamed or rewritten.
 *      node migrate_exit_interview_v6.js
 * ───────────────────────────────────────────────────────────────────────── */

const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      ALTER TABLE exit_document
        ADD COLUMN IF NOT EXISTS folder VARCHAR,
        ADD COLUMN IF NOT EXISTS stored_name VARCHAR,
        ADD COLUMN IF NOT EXISTS is_encrypted BOOLEAN DEFAULT false
    `);
    await client.query('COMMIT');

    const counts = await pool.query(`
      SELECT COUNT(*) AS total, COUNT(folder) AS with_folder FROM exit_document`);
    console.log('✅ Exit Interview v6 (exit_document storage metadata) ready.');
    console.log(`   ${counts.rows[0].total} existing row(s) — untouched. ${counts.rows[0].with_folder} already have folder/stored_name set (expected: 0).`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Exit Interview v6 migration failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit(process.exitCode || 0);
  }
}

migrate();
