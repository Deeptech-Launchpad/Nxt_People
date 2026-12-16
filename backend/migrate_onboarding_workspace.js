/* P1 onboarding workspace: owned checklists, generated letters, verified
 * documents and probation review/decision. Idempotent and schema-only. */
const pool = require('./db');

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS onboarding_plans (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        employee_id UUID NOT NULL UNIQUE REFERENCES employees(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'in_progress'
          CHECK (status IN ('preboarding','in_progress','completed','cancelled')),
        joining_date DATE,
        buddy_id UUID REFERENCES employees(id) ON DELETE SET NULL,
        probation_end_date DATE,
        probation_status TEXT NOT NULL DEFAULT 'not_started'
          CHECK (probation_status IN ('not_started','pending_review','reviewed','confirmed','extended')),
        probation_extended_to DATE,
        probation_review JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS onboarding_tasks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        plan_id UUID NOT NULL REFERENCES onboarding_plans(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'hr'
          CHECK (category IN ('hr','it','admin','manager','employee')),
        owner_id UUID REFERENCES employees(id) ON DELETE SET NULL,
        due_date DATE,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending','in_progress','completed','blocked','waived')),
        notes TEXT,
        sort_order INT NOT NULL DEFAULT 0,
        completed_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_onboarding_tasks_plan ON onboarding_tasks(plan_id, status)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_onboarding_tasks_owner ON onboarding_tasks(owner_id, status)`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS onboarding_letter_templates (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        letter_type TEXT NOT NULL UNIQUE
          CHECK (letter_type IN ('offer','appointment','confirmation','probation_extension')),
        name TEXT NOT NULL,
        body TEXT NOT NULL,
        is_system BOOLEAN NOT NULL DEFAULT TRUE,
        updated_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS onboarding_letters (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        plan_id UUID NOT NULL REFERENCES onboarding_plans(id) ON DELETE CASCADE,
        letter_type TEXT NOT NULL,
        template_id UUID REFERENCES onboarding_letter_templates(id) ON DELETE SET NULL,
        content TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('draft','issued','revoked')),
        title TEXT NOT NULL,
        file_path TEXT,
        generated_by UUID REFERENCES employees(id) ON DELETE SET NULL,
        generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_onboarding_letters_plan ON onboarding_letters(plan_id, generated_at DESC)`);

    await client.query(`ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'pending'`);
    await client.query(`ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES employees(id) ON DELETE SET NULL`);
    await client.query(`ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ`);
    await client.query(`ALTER TABLE employee_documents ADD COLUMN IF NOT EXISTS verification_note TEXT`);

    await client.query(`CREATE TABLE IF NOT EXISTS probation_reminder_deliveries (
      plan_id UUID NOT NULL REFERENCES onboarding_plans(id) ON DELETE CASCADE,
      due_date DATE NOT NULL, recipient UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      PRIMARY KEY (plan_id,due_date,recipient))`);

    const templates = [
      ['offer', 'Offer Letter', `Dear {{employeeName}},\n\nWe are pleased to offer you the position of {{designation}} in {{department}}. Your proposed joining date is {{joiningDate}}.\n\nThis offer is subject to successful verification of the documents and information you provide.\n\nSincerely,\nHuman Resources`],
      ['appointment', 'Appointment Letter', `Dear {{employeeName}},\n\nWe are pleased to appoint you as {{designation}} in {{department}} with effect from {{joiningDate}}. Your employment will be governed by company policies and the terms communicated to you.\n\nYour probation review is due on {{probationEndDate}}.\n\nSincerely,\nHuman Resources`],
      ['confirmation', 'Probation Confirmation Letter', `Dear {{employeeName}},\n\nFollowing the successful completion of your probation and review, your employment as {{designation}} is confirmed with effect from {{effectiveDate}}.\n\nWe look forward to your continued contribution.\n\nSincerely,\nHuman Resources`],
      ['probation_extension', 'Probation Extension Letter', `Dear {{employeeName}},\n\nFollowing your probation review, your probation period has been extended until {{probationEndDate}}. Your manager will discuss the goals and support for this period with you.\n\nSincerely,\nHuman Resources`],
    ];
    for (const row of templates) {
      await client.query(`INSERT INTO onboarding_letter_templates (letter_type, name, body)
        VALUES ($1,$2,$3) ON CONFLICT (letter_type) DO NOTHING`, row);
    }

    await client.query('COMMIT');
    console.log('Onboarding workspace schema ready');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Onboarding workspace migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
