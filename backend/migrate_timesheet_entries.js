/**
 * Persist the dated project/task rows collected by the timesheet screens.
 * The original table kept only a weekly total, so saved rows disappeared and
 * project hours could not be reported.
 */
const pool = require('./db');

(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS timesheet_entries (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        timesheet_id UUID NOT NULL REFERENCES timesheets(id) ON DELETE CASCADE,
        work_date DATE NOT NULL,
        project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
        task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
        project_name VARCHAR(255) NOT NULL,
        task_name VARCHAR(255),
        hours NUMERIC(5,2) NOT NULL CHECK (hours > 0 AND hours <= 24),
        description TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_timesheet_entries_timesheet
        ON timesheet_entries(timesheet_id, work_date);
      CREATE INDEX IF NOT EXISTS idx_timesheet_entries_project
        ON timesheet_entries(project_id, work_date) WHERE project_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_timesheet_entries_task
        ON timesheet_entries(task_id, work_date) WHERE task_id IS NOT NULL;
    `);
    console.log('timesheet_entries migration complete');
  } catch (err) {
    console.error('timesheet_entries migration failed:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
