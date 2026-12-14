/* Schema-only companion to migrate_employee_documents.js.
 *
 * The latter is an operational, dry-run-by-default file relocation tool and
 * must not run automatically during every deploy. Routes still require its
 * storage metadata columns on a clean database, so this idempotent migration
 * owns only those columns and indexes. It never reads, moves or deletes a
 * document on disk. */
const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS original_name VARCHAR(255)`);
    await client.query(`ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS folder VARCHAR(200)`);
    await client.query(`ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS stored_name VARCHAR(255)`);
    await client.query(`ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS is_encrypted BOOLEAN NOT NULL DEFAULT FALSE`);
    await client.query(`ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS checksum VARCHAR(64)`);
    await client.query(`ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS file_missing BOOLEAN NOT NULL DEFAULT FALSE`);
    await client.query(`ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS migrated_at TIMESTAMP`);
    await client.query(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS document_folder VARCHAR(200)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_employee_documents_employee ON employee_documents (employee_id)`);
    await client.query('COMMIT');
    console.log('Employee document storage schema ready (no files moved)');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Employee document schema migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
