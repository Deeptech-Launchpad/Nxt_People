const pool = require('./db');
async function run() {
  // These sub-tabs were hard-removed from the People and Services nav in
  // round 6. This migration reintroduces their flags so an admin can switch
  // them back on, but each is seeded `false` — and only while that exact key
  // has never been set (the jsonb `?` "has key" check) — so nothing visibly
  // reappears just from shipping the flag. A later admin change is never
  // overwritten by a re-run, because by then the key already exists.
  const offByDefault = ['inbox', 'privacy', 'travel', 'compensation', 'concerns', 'desks', 'perks', 'benefits'];
  for (const key of offByDefault) {
    await pool.query(
      `UPDATE settings
          SET feature_flags = COALESCE(feature_flags, '{}'::jsonb) || jsonb_build_object($1::text, false)
        WHERE NOT (COALESCE(feature_flags, '{}'::jsonb) ? $1)`,
      [key]
    );
  }
  console.log('migrate_feature_flags_subtabs: sub-tab flags pre-seeded off (inbox/privacy/travel/compensation/concerns/desks/perks/benefits)');
  await pool.end();
}
run().catch(e => { console.error(e); process.exit(1); });
