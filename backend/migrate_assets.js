/* Company assets (laptops, phones, SIMs, ID cards…): what exists, who holds it,
 * and what condition it went out and came back in. Idempotent, schema-only. */
const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS company_assets (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tag TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'other'
          CHECK (category IN ('laptop','desktop','monitor','phone','sim','id_card','access_card','accessory','other')),
        serial_no TEXT,
        notes TEXT,
        status TEXT NOT NULL DEFAULT 'available'
          CHECK (status IN ('available','assigned','repair','retired')),
        condition TEXT NOT NULL DEFAULT 'good' CHECK (condition IN ('new','good','fair','poor')),
        purchased_on DATE,
        created_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS asset_assignments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        asset_id UUID NOT NULL REFERENCES company_assets(id) ON DELETE CASCADE,
        employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        assigned_on DATE NOT NULL DEFAULT CURRENT_DATE,
        assigned_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        condition_out TEXT,
        assign_note TEXT,
        acknowledged_at TIMESTAMPTZ,
        returned_on DATE,
        returned_to UUID REFERENCES employees(id) ON DELETE SET NULL,
        condition_in TEXT,
        return_note TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    // An asset can only be with one person at a time.
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_asset_open_assignment ON asset_assignments(asset_id) WHERE returned_on IS NULL`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_asset_assign_employee ON asset_assignments(employee_id, returned_on)`);
    await client.query('COMMIT');
    console.log('Assets schema ready');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Assets migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
