/* Phase 2 letters and e-signature schema. Idempotent: safe to re-run.
 *
 *   letter_templates   HR-editable letter text with {{placeholders}}.
 *   letter_settings    one row: issue the relieving letter automatically at exit.
 *   letter_batches     one bulk generation run.
 *   generated_letters  one letter issued to one employee; its PDF lives in the
 *                      employee's encrypted document folder. When it needs the
 *                      employee's signature, the signed copy is a second file.
 *   letter_events      the audit trail of a letter: issued, viewed, signed,
 *                      declined, reminded, voided — with IP and device.
 *   hr_letter_requests.generated_letter_id: a request fulfilled from a template.
 */
const pool = require('./db');

const SEEDS = [
  {
    name: 'Relieving letter', category: 'relieving', title: 'Relieving Letter', requiresSignature: false,
    body: `To,
{{employee.name}}
Employee ID: {{employee.code}}

Dear {{employee.firstName}},

This is to confirm that you have been relieved from the services of {{company.name}} with effect from the close of business hours on **{{employee.exitDate}}**.

You were with us from {{employee.joiningDate}} to {{employee.exitDate}}. At the time of leaving you held the position of {{employee.designation}} in the {{employee.department}} department.

We confirm that you have completed your exit formalities. We thank you for your contribution and wish you every success in the future.`,
  },
  {
    name: 'Experience certificate', category: 'experience', title: 'Experience Certificate', requiresSignature: false,
    body: `TO WHOM IT MAY CONCERN

This is to certify that {{employee.name}} (Employee ID: {{employee.code}}) worked with {{company.name}} from {{employee.joiningDate}} to {{employee.exitDate}}.

At the time of leaving, {{employee.firstName}} held the position of {{employee.designation}} in the {{employee.department}} department.

During this period we found {{employee.firstName}} sincere and committed to the work. We wish {{employee.firstName}} all the best.`,
  },
  {
    name: 'Employment verification', category: 'employment_verification', title: 'Employment Verification Letter', requiresSignature: false,
    body: `TO WHOM IT MAY CONCERN

This is to certify that {{employee.name}} (Employee ID: {{employee.code}}) has been working with {{company.name}} since {{employee.joiningDate}} and currently holds the position of {{employee.designation}} in the {{employee.department}} department, based at {{employee.location}}.

This letter is issued at the request of the employee for {{input.purpose}}.`,
  },
  {
    name: 'Confirmation letter', category: 'confirmation', title: 'Confirmation of Employment', requiresSignature: false,
    body: `Dear {{employee.firstName}},

We are pleased to inform you that you have successfully completed your probation period. Your employment with {{company.name}} as {{employee.designation}} is confirmed with effect from **{{input.confirmationDate}}**.

All other terms and conditions of your appointment remain unchanged.

We look forward to your continued contribution.`,
  },
  {
    name: 'Salary revision letter', category: 'increment', title: 'Salary Revision Letter', requiresSignature: true,
    body: `Dear {{employee.firstName}},

In recognition of your contribution, we are pleased to revise your annual compensation (CTC) to **Rs. {{input.newCtc}}** with effect from **{{input.effectiveDate}}**.

The detailed salary break-up will be reflected in your payslip. All other terms of your employment remain unchanged.

Please sign this letter electronically to confirm that you have received it.`,
  },
  {
    name: 'Appointment letter', category: 'appointment', title: 'Letter of Appointment', requiresSignature: true,
    body: `Dear {{employee.name}},

We are pleased to appoint you as **{{employee.designation}}** in the {{employee.department}} department of {{company.name}}, with effect from {{employee.joiningDate}}.

- Place of work: {{employee.location}}
- Reporting to: {{employee.managerName}}
- Annual compensation (CTC): Rs. {{salary.ctcAnnual}}

Your employment is governed by the company's policies, as amended from time to time.

Please sign this letter electronically to confirm your acceptance.`,
  },
];

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      CREATE TABLE IF NOT EXISTS letter_templates (
        id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name                  VARCHAR(120) NOT NULL,
        category              VARCHAR(40)  NOT NULL DEFAULT 'custom',
        title                 VARCHAR(200) NOT NULL,
        body                  TEXT NOT NULL,
        requires_signature    BOOLEAN NOT NULL DEFAULT FALSE,
        signatory_name        VARCHAR(120),
        signatory_designation VARCHAR(120),
        is_active             BOOLEAN NOT NULL DEFAULT TRUE,
        created_by            UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_by            UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS letter_settings (
        id                     INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        auto_relieving         BOOLEAN NOT NULL DEFAULT TRUE,
        relieving_template_id  UUID REFERENCES letter_templates(id) ON DELETE SET NULL,
        email_if_no_login      BOOLEAN NOT NULL DEFAULT TRUE,
        updated_by             UUID REFERENCES employees(id) ON DELETE SET NULL,
        updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS letter_batches (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        template_id  UUID REFERENCES letter_templates(id) ON DELETE SET NULL,
        total        INT NOT NULL DEFAULT 0,
        issued       INT NOT NULL DEFAULT 0,
        failed       JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_by   UUID REFERENCES employees(id) ON DELETE SET NULL,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);

    await client.query(`CREATE SEQUENCE IF NOT EXISTS letter_ref_seq`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS generated_letters (
        id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        ref_no             VARCHAR(40) NOT NULL UNIQUE,
        template_id        UUID REFERENCES letter_templates(id) ON DELETE SET NULL,
        batch_id           UUID REFERENCES letter_batches(id) ON DELETE SET NULL,
        request_id         UUID,
        employee_id        UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        category           VARCHAR(40) NOT NULL,
        title              VARCHAR(200) NOT NULL,
        body               TEXT NOT NULL,
        extra              JSONB NOT NULL DEFAULT '{}'::jsonb,
        signatory_name     VARCHAR(120),
        signatory_designation VARCHAR(120),
        requires_signature BOOLEAN NOT NULL DEFAULT FALSE,
        status             VARCHAR(20) NOT NULL DEFAULT 'issued'
                           CHECK (status IN ('issued','pending_signature','signed','declined','void')),
        auto               BOOLEAN NOT NULL DEFAULT FALSE,
        original_doc_id    UUID REFERENCES employee_documents(id) ON DELETE SET NULL,
        original_sha256    CHAR(64),
        signed_doc_id      UUID REFERENCES employee_documents(id) ON DELETE SET NULL,
        signed_sha256      CHAR(64),
        signed_name        VARCHAR(200),
        signed_at          TIMESTAMPTZ,
        signed_ip          VARCHAR(80),
        signed_user_agent  TEXT,
        declined_reason    TEXT,
        declined_at        TIMESTAMPTZ,
        voided_reason      TEXT,
        voided_at          TIMESTAMPTZ,
        voided_by          UUID REFERENCES employees(id) ON DELETE SET NULL,
        viewed_at          TIMESTAMPTZ,
        emailed_at         TIMESTAMPTZ,
        issued_by          UUID REFERENCES employees(id) ON DELETE SET NULL,
        issued_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_gen_letters_emp ON generated_letters(employee_id, issued_at DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_gen_letters_batch ON generated_letters(batch_id)`);
    // One live automatic relieving letter per person, however often the job runs.
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_gen_letters_auto_relieving
      ON generated_letters(employee_id) WHERE auto AND category = 'relieving' AND status <> 'void'`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS letter_events (
        id          BIGSERIAL PRIMARY KEY,
        letter_id   UUID NOT NULL REFERENCES generated_letters(id) ON DELETE CASCADE,
        event       VARCHAR(30) NOT NULL,
        actor_id    UUID REFERENCES employees(id) ON DELETE SET NULL,
        ip          VARCHAR(80),
        user_agent  TEXT,
        detail      JSONB,
        at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_letter_events_letter ON letter_events(letter_id, at)`);

    await client.query(`ALTER TABLE hr_letter_requests ADD COLUMN IF NOT EXISTS generated_letter_id UUID REFERENCES generated_letters(id) ON DELETE SET NULL`);

    const have = (await client.query(`SELECT COUNT(*)::int AS n FROM letter_templates`)).rows[0].n;
    if (!have) {
      for (const t of SEEDS) {
        await client.query(
          `INSERT INTO letter_templates (name, category, title, body, requires_signature, signatory_name, signatory_designation)
           VALUES ($1,$2,$3,$4,$5,'HR Department','Human Resources')`,
          [t.name, t.category, t.title, t.body, t.requiresSignature]);
      }
    }
    await client.query(`
      INSERT INTO letter_settings (id, relieving_template_id)
      SELECT 1, (SELECT id FROM letter_templates WHERE category = 'relieving' AND is_active ORDER BY created_at LIMIT 1)
      ON CONFLICT (id) DO NOTHING`);

    await client.query('COMMIT');
    console.log('Phase 2 letters schema ready');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Phase 2 letters migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate();
