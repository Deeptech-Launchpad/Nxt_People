const pool = require('./db');
async function run() {
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS feature_flags JSONB`);
  // Seed exactly once, the first time the column exists but has never been
  // written: Chat was hidden from the nav before this flag system existed
  // (round 6), so a brand-new install must come up with Chat still off
  // rather than silently reappearing the moment this ships. Once any value
  // is present — including this seed — the WHERE clause never matches again,
  // so a later admin choice is never overwritten by a re-run.
  await pool.query(`UPDATE settings SET feature_flags = '{"chat": false}'::jsonb WHERE feature_flags IS NULL`);
  console.log('migrate_feature_flags: settings.feature_flags column ready (chat pre-seeded off)');
  await pool.end();
}
run().catch(e => { console.error(e); process.exit(1); });
