/* ── Exit Interview workflow v10 — NC Server Details "Not Applicable" ──────
 *  UAT polish fix: Stage 6 v2's Access Transfer checklist has no way to mark
 *  "NC Server Details" as not applicable (some exits genuinely have none to
 *  hand over) — it could only be left undone forever or force-marked Done
 *  with no real system to name. Adds a plain boolean column, additive and
 *  idempotent; only the NC_SERVER_DETAILS row is ever expected to use it —
 *  the other two v2 access-transfer types (EMAIL_PASSWORD_ACCESS, ASSETS)
 *  and every v1 row simply never set it.
 *      node migrate_exit_interview_v10.js
 * ───────────────────────────────────────────────────────────────────────── */

const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      ALTER TABLE exit_access_transfer
        ADD COLUMN IF NOT EXISTS is_not_applicable BOOLEAN NOT NULL DEFAULT false
    `);

    await client.query('COMMIT');

    const counts = await pool.query(`
      SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE is_not_applicable) AS not_applicable
        FROM exit_access_transfer
    `);
    const c = counts.rows[0];
    console.log('✅ Exit Interview v10 (Access Transfer "Not Applicable") ready.');
    console.log(`   ${c.total} access-transfer row(s) total, ${c.not_applicable} already marked Not Applicable (expected 0 — brand new column).`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Exit Interview v10 migration failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit(process.exitCode || 0);
  }
}

migrate();
