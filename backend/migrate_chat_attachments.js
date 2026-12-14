/**
 * Chat attachments — images, files, GIFs and voice notes on direct messages.
 *
 * One optional attachment per message. The file lives in uploads/chat and is
 * only ever served through GET /api/chat/attachments/:messageId, which checks
 * that the caller is one of the two people in the conversation.
 *
 * Idempotent; safe to run again.
 */
const pool = require('./db');

const STEPS = [
  `ALTER TABLE chat_dm_messages ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'text'`,
  `ALTER TABLE chat_dm_messages ADD COLUMN IF NOT EXISTS attachment_path TEXT`,
  `ALTER TABLE chat_dm_messages ADD COLUMN IF NOT EXISTS attachment_name VARCHAR(255)`,
  `ALTER TABLE chat_dm_messages ADD COLUMN IF NOT EXISTS attachment_mime VARCHAR(120)`,
  `ALTER TABLE chat_dm_messages ADD COLUMN IF NOT EXISTS attachment_size INTEGER`,
  `ALTER TABLE chat_dm_messages ADD COLUMN IF NOT EXISTS duration_sec NUMERIC(6,1)`,
];

(async () => {
  let applied = 0;
  for (const sql of STEPS) {
    try { await pool.query(sql); applied++; }
    catch (err) { console.error(`  failed: ${sql.slice(0, 60)}…\n  ${err.message}`); }
  }
  console.log(`chat attachments migration: ${applied}/${STEPS.length} statements applied`);
  await pool.end();
})();
