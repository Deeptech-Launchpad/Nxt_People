/* Shift swap with a colleague (#48). Idempotent. */
const pool = require('./db');
(async () => {
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS shift_swaps (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      requester_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      partner_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      swap_date DATE NOT NULL,
      requester_shift_id UUID NOT NULL REFERENCES shifts(id),
      partner_shift_id UUID NOT NULL REFERENCES shifts(id),
      reason TEXT,
      status VARCHAR(20) NOT NULL DEFAULT 'pending_partner'
        CHECK (status IN ('pending_partner','pending_manager','approved','rejected','declined','cancelled')),
      partner_responded_at TIMESTAMPTZ,
      decided_by UUID, decided_at TIMESTAMPTZ, decision_note TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      CHECK (requester_id <> partner_id))`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_swap_status ON shift_swaps (status, swap_date)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_swap_people ON shift_swaps (requester_id, partner_id)`);
    console.log('shift swap ready');
  } catch (e) { console.error(e); process.exitCode = 1; }
  await pool.end();
})();
