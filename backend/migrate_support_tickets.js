const pool = require('./db');

const statements = [
  `CREATE TABLE IF NOT EXISTS support_tickets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
    category VARCHAR(30) NOT NULL DEFAULT 'it',
    subject VARCHAR(180) NOT NULL,
    description TEXT NOT NULL,
    priority VARCHAR(20) NOT NULL DEFAULT 'normal',
    status VARCHAR(20) NOT NULL DEFAULT 'open',
    owner_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    due_at TIMESTAMPTZ,
    resolution TEXT,
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT support_ticket_category_check CHECK (category IN ('it','hr','payroll','facilities','other')),
    CONSTRAINT support_ticket_priority_check CHECK (priority IN ('low','normal','high','urgent')),
    CONSTRAINT support_ticket_status_check CHECK (status IN ('open','in_progress','resolved','closed'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_support_tickets_requester ON support_tickets(requester_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_support_tickets_queue ON support_tickets(status, priority, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_support_tickets_owner ON support_tickets(owner_id, status)`,
];

async function run() {
  for (const sql of statements) await pool.query(sql);
  console.log('support_tickets migration complete');
  await pool.end();
}

run().catch(err => { console.error(err); process.exit(1); });
