/**
 * Record-approval rejection reason — optional, per form, off by default.
 *
 * Rejecting a pending profile-change request used to accept a blank reason.
 * Requiring one is a stricter behaviour an HR admin may want, not something
 * that should change for every org the moment this ships — so the gate only
 * fires when `require_rejection_reason` is explicitly turned on for that
 * form, same convention as `is_enabled` / `skip_for_full_access` already on
 * this table.
 */
const pool = require('./db');

const STEPS = [
  `ALTER TABLE record_approval_configs
     ADD COLUMN IF NOT EXISTS require_rejection_reason BOOLEAN NOT NULL DEFAULT FALSE`,
];

(async () => {
  let applied = 0;
  for (const sql of STEPS) {
    try { await pool.query(sql); applied++; }
    catch (err) { console.error(`  failed: ${sql.slice(0, 60)}…\n  ${err.message}`); }
  }
  console.log(`record-approval reason migration: ${applied}/${STEPS.length} statements applied`);
  await pool.end();
})().catch(e => { console.error(e); process.exit(1); });
