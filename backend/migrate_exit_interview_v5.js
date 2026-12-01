/* ── Exit Interview workflow v5 — encrypt confidential fields at rest ──────
 *  Phase 4A. The spec (section 11) requires exit_interview_response and
 *  exit_interview_panel_note content to be encrypted at rest. exit_survey_
 *  answer.comment_enc and exit_sensitive_flag.*_enc already are (Phase 1/2),
 *  via utils/exitDataCrypto.js — untouched here. The six fields below, on
 *  exit_interview_reports itself, were not: `interview` (Section B answers —
 *  free text, reasons, eNPS, the employee's own signature/consent block) and
 *  five plain panel-note/signature columns (panel_comments, special_remarks,
 *  retention_risk_for_team, attrition_class, hr_signature_name).
 *
 *  `interview` moves from jsonb to text, since AES-256-GCM ciphertext is not
 *  valid JSON and can't live in a jsonb column. The other five were already
 *  text/varchar — no type change, they just start holding ciphertext instead
 *  of plaintext.
 *
 *  Backfill is a format-sniff, not a one-time flag: any value that already
 *  matches exitDataCrypto's "<ivHex>:<authTagHex>:<cipherHex>" shape is left
 *  alone, so re-running this migration (interrupted, or by mistake) never
 *  double-encrypts or crashes trying to decrypt plaintext as ciphertext.
 *  Everything — the column type change and the backfill of however many
 *  rows still need it — runs in one transaction, so a crash midway leaves
 *  either the old state or the new one, never a column that's text-typed
 *  with some rows encrypted and some not.
 *
 *  Purely additive to the data, destructive to nothing: no row is dropped,
 *  no column is removed, and every value's plaintext is preserved exactly,
 *  just re-encoded.
 *      node migrate_exit_interview_v5.js
 * ───────────────────────────────────────────────────────────────────────── */

const pool = require('./db');
const { encrypt, encryptJSON } = require('./utils/exitDataCrypto');

const CIPHERTEXT_SHAPE = /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/i;
const isAlreadyEncrypted = (v) => typeof v === 'string' && CIPHERTEXT_SHAPE.test(v);

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // interview: jsonb -> text. A plain ::text cast on an already-text
    // column (a re-run) is a harmless no-op.
    await client.query(`ALTER TABLE exit_interview_reports ALTER COLUMN interview TYPE text USING interview::text`);
    // retention_risk_for_team (varchar(10)) and attrition_class (varchar(20))
    // are both far too short to hold "<iv>:<authTag>:<ciphertext>" hex —
    // confirmed live (varchar(10) rejected a ciphertext write outright, the
    // first time this migration ran). Widened to text; existing short enum
    // values round-trip through ::text unchanged, so this loses nothing.
    await client.query(`ALTER TABLE exit_interview_reports ALTER COLUMN retention_risk_for_team TYPE text USING retention_risk_for_team::text`);
    await client.query(`ALTER TABLE exit_interview_reports ALTER COLUMN attrition_class TYPE text USING attrition_class::text`);

    const { rows } = await client.query(`
      SELECT id, interview, panel_comments, special_remarks, retention_risk_for_team, attrition_class, hr_signature_name
        FROM exit_interview_reports
    `);

    let encryptedRows = 0;
    let alreadyDone = 0;
    for (const row of rows) {
      const sets = [];
      const params = [];
      let i = 1;
      let touched = false;

      // `interview` was jsonb a moment ago, so a fresh run sees it as the
      // JSON text representation of the original object (e.g. "{}" or
      // "{...}") — not yet ciphertext-shaped, so it always gets encrypted
      // on a first run. On a re-run it's already ciphertext and is skipped.
      if (row.interview != null && !isAlreadyEncrypted(row.interview)) {
        let parsed;
        try { parsed = JSON.parse(row.interview); } catch { parsed = {}; }
        sets.push(`interview = $${i++}`); params.push(encryptJSON(parsed)); touched = true;
      }
      for (const col of ['panel_comments', 'special_remarks', 'retention_risk_for_team', 'attrition_class', 'hr_signature_name']) {
        const v = row[col];
        if (v != null && !isAlreadyEncrypted(v)) {
          sets.push(`${col} = $${i++}`); params.push(encrypt(v)); touched = true;
        }
      }

      if (touched) {
        params.push(row.id);
        await client.query(`UPDATE exit_interview_reports SET ${sets.join(', ')} WHERE id = $${i}`, params);
        encryptedRows++;
      } else {
        alreadyDone++;
      }
    }

    await client.query('COMMIT');

    const counts = await pool.query('SELECT COUNT(*) AS n FROM exit_interview_reports');
    console.log('✅ Exit Interview v5 (encryption at rest) ready.');
    console.log(`   ${counts.rows[0].n} report(s) total — ${encryptedRows} row(s) encrypted this run, ${alreadyDone} already encrypted (re-run-safe).`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Exit Interview v5 migration failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit(process.exitCode || 0);
  }
}

migrate();
