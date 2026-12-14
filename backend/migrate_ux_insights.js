/**
 * UX insights — what people tell us about the portal, and how they use it.
 *
 * Two tables, both written by the people using the app and read only by
 * full-access admins:
 *   ux_feedback — the in-app "Tell us what's hard" form: a 1–5 rating, a
 *                 category, a free-text note, and the page it was sent from.
 *   ux_events   — light usage tracking: page views with time spent, and
 *                 clicks on named buttons. No form contents, no personal data
 *                 beyond who and when, kept 180 days.
 *
 * Idempotent; safe to run again.
 */
const pool = require('./db');

const STEPS = [
  `CREATE TABLE IF NOT EXISTS ux_feedback (
     id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
     role        VARCHAR(40),
     page        VARCHAR(200) NOT NULL,
     page_title  VARCHAR(200),
     rating      SMALLINT CHECK (rating BETWEEN 1 AND 5),
     category    VARCHAR(40),
     message     TEXT,
     status      VARCHAR(20) NOT NULL DEFAULT 'new',
     viewport    VARCHAR(20),
     created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ux_feedback_created ON ux_feedback (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_ux_feedback_page ON ux_feedback (page)`,
  `CREATE TABLE IF NOT EXISTS ux_events (
     id          BIGSERIAL PRIMARY KEY,
     employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
     role        VARCHAR(40),
     type        VARCHAR(20) NOT NULL,
     page        VARCHAR(200) NOT NULL,
     label       VARCHAR(120),
     duration_ms INTEGER,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ux_events_created ON ux_events (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_ux_events_page_type ON ux_events (page, type)`,
];

(async () => {
  let applied = 0;
  for (const sql of STEPS) {
    try { await pool.query(sql); applied++; }
    catch (err) { console.error(`  failed: ${sql.slice(0, 60)}…\n  ${err.message}`); }
  }
  console.log(`ux insights migration: ${applied}/${STEPS.length} statements applied`);
  await pool.end();
})();
