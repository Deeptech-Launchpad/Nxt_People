const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { audit } = require('../middleware/audit');
const { reportsScope, canActOnEmployee } = require('../utils/roles');
const { serverError } = require('../utils/serverError');

router.use(protect);

const APPROVERS = ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'];
const VALID_STATUSES = new Set(['draft', 'submitted']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const entryJson = alias => `COALESCE((
  SELECT json_agg(json_build_object(
    '_id', te.id, 'date', te.work_date,
    'projectId', te.project_id, 'project', te.project_name,
    'taskId', te.task_id, 'task', te.task_name,
    'hours', te.hours::float, 'description', te.description
  ) ORDER BY te.work_date, te.created_at)
  FROM timesheet_entries te WHERE te.timesheet_id = ${alias}.id
), '[]'::json)`;

// Weeks go out as plain YYYY-MM-DD text. A DATE column returned as a JS Date
// serialises as UTC, so on a server east of UTC the week appeared to start on
// the previous day ("2026-12-06T18:30:00.000Z" for Monday 7 Dec).
const sheetColumns = alias => `${alias}.id as "_id",
  to_char(${alias}.week_start_date, 'YYYY-MM-DD') as "weekStartDate",
  to_char(${alias}.week_end_date, 'YYYY-MM-DD') as "weekEndDate",
  ${alias}.total_hours::float as "totalHours",
  ${alias}.status, ${alias}.rejection_reason as "rejectionReason",
  ${alias}.notes, ${alias}.approved_at as "approvedAt",
  ${entryJson(alias)} as entries`;

function requestError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

function validateHeader(body) {
  const weekStart = String(body.weekStartDate || '').slice(0, 10);
  const weekEnd = String(body.weekEndDate || '').slice(0, 10);
  if (!ISO_DATE.test(weekStart) || !ISO_DATE.test(weekEnd) || weekEnd < weekStart) {
    throw requestError('Choose a valid timesheet week.');
  }
  return {
    weekStart,
    weekEnd,
    status: VALID_STATUSES.has(body.status) ? body.status : 'draft',
    notes: body.notes == null ? null : String(body.notes).trim().slice(0, 2000) || null,
  };
}

function validateEntries(raw, weekStart, weekEnd, requireRows) {
  const list = Array.isArray(raw) ? raw : [];
  if (requireRows && list.length === 0) throw requestError('Add at least one time entry before submitting.');
  if (list.length > 100) throw requestError('A timesheet can contain at most 100 entries.');

  const entries = list.map((row, index) => {
    const date = String(row.date || '').slice(0, 10);
    const project = String(row.project || '').trim().slice(0, 255);
    const task = String(row.task || '').trim().slice(0, 255) || null;
    const description = String(row.description || '').trim().slice(0, 2000) || null;
    const hours = Number(row.hours);
    if (!ISO_DATE.test(date) || date < weekStart || date > weekEnd) {
      throw requestError(`Entry ${index + 1} must fall inside the selected week.`);
    }
    if (!project) throw requestError(`Entry ${index + 1} needs a project.`);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) {
      throw requestError(`Entry ${index + 1} hours must be more than 0 and no more than 24.`);
    }
    return {
      date, project, task, description,
      hours: Math.round(hours * 100) / 100,
      projectId: row.projectId && UUID.test(String(row.projectId)) ? String(row.projectId) : null,
      taskId: row.taskId && UUID.test(String(row.taskId)) ? String(row.taskId) : null,
    };
  });

  const byDate = new Map();
  for (const row of entries) byDate.set(row.date, (byDate.get(row.date) || 0) + row.hours);
  for (const [date, hours] of byDate) {
    if (hours > 24) throw requestError(`Entries on ${date} total more than 24 hours.`);
  }
  const total = Math.round(entries.reduce((sum, row) => sum + row.hours, 0) * 100) / 100;
  if (total > 168) throw requestError('Weekly hours cannot exceed 168.');
  return { entries, total };
}

async function resolveReferences(client, entries) {
  for (const row of entries) {
    if (row.projectId) {
      const project = await client.query('SELECT id, name FROM projects WHERE id = $1', [row.projectId]);
      if (!project.rows.length) throw requestError(`Project "${row.project}" no longer exists.`);
      row.project = project.rows[0].name;
    } else {
      const project = await client.query(
        'SELECT id, name FROM projects WHERE LOWER(name) = LOWER($1) ORDER BY created_at DESC LIMIT 1',
        [row.project]
      );
      if (project.rows.length) {
        row.projectId = project.rows[0].id;
        row.project = project.rows[0].name;
      }
    }

    if (row.taskId) {
      const task = await client.query('SELECT id, title, project_id FROM tasks WHERE id = $1', [row.taskId]);
      if (!task.rows.length) throw requestError(`Task "${row.task || ''}" no longer exists.`);
      if (row.projectId && String(task.rows[0].project_id) !== String(row.projectId)) {
        throw requestError(`Task "${task.rows[0].title}" does not belong to project "${row.project}".`);
      }
      row.task = task.rows[0].title;
    } else if (row.task && row.projectId) {
      const task = await client.query(
        'SELECT id, title FROM tasks WHERE project_id = $1 AND LOWER(title) = LOWER($2) LIMIT 1',
        [row.projectId, row.task]
      );
      if (task.rows.length) {
        row.taskId = task.rows[0].id;
        row.task = task.rows[0].title;
      }
    }
  }
}

async function replaceEntries(client, timesheetId, entries) {
  await client.query('DELETE FROM timesheet_entries WHERE timesheet_id = $1', [timesheetId]);
  for (const row of entries) {
    await client.query(
      `INSERT INTO timesheet_entries
       (timesheet_id, work_date, project_id, task_id, project_name, task_name, hours, description)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [timesheetId, row.date, row.projectId, row.taskId, row.project, row.task, row.hours, row.description]
    );
  }
}

router.get('/my', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT ${sheetColumns('t')} FROM timesheets t
        WHERE t.employee_id = $1 ORDER BY t.week_start_date DESC, t.created_at DESC`,
      [req.user._id]
    );
    res.json({ success: true, data: result.rows });
  } catch (err) { serverError(res, err); }
});

router.get('/', authorize(...APPROVERS), async (req, res) => {
  try {
    const params = [];
    const conds = [];
    if (req.query.status) { params.push(req.query.status); conds.push(`t.status = $${params.length}`); }
    const scope = reportsScope(req.user, 'e', params.length + 1, req.query.scope);
    if (scope.clause) { conds.push(scope.clause.replace(/^ AND /, '')); params.push(...scope.params); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const result = await pool.query(
      `SELECT ${sheetColumns('t')},
              json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                'department', e.department, 'employeeId', e.employee_id) as employee
         FROM timesheets t JOIN employees e ON t.employee_id = e.id
         ${where} ORDER BY t.created_at DESC`,
      params
    );
    res.json({ success: true, data: result.rows });
  } catch (err) { serverError(res, err); }
});

router.post('/', audit('CREATE', 'timesheet'), async (req, res) => {
  const client = await pool.connect();
  try {
    const header = validateHeader(req.body || {});
    const parsed = validateEntries(req.body?.entries, header.weekStart, header.weekEnd, header.status === 'submitted');
    await client.query('BEGIN');
    await resolveReferences(client, parsed.entries);
    const result = await client.query(
      `INSERT INTO timesheets (employee_id, week_start_date, week_end_date, total_hours, status, notes, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,NOW()) RETURNING id`,
      [req.user._id, header.weekStart, header.weekEnd, parsed.total, header.status, header.notes]
    );
    const id = result.rows[0].id;
    await replaceEntries(client, id, parsed.entries);
    await client.query('COMMIT');
    const saved = await pool.query(`SELECT ${sheetColumns('t')} FROM timesheets t WHERE t.id = $1`, [id]);
    res.status(201).json({ success: true, data: saved.rows[0], message: header.status === 'submitted' ? 'Timesheet submitted' : 'Draft saved' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.statusCode === 400) return res.status(400).json({ success: false, message: err.message });
    serverError(res, err);
  } finally { client.release(); }
});

router.put('/:id', audit('UPDATE', 'timesheet'), async (req, res) => {
  const client = await pool.connect();
  try {
    const owned = await client.query(
      'SELECT week_start_date::text, week_end_date::text, status FROM timesheets WHERE id = $1 AND employee_id = $2',
      [req.params.id, req.user._id]
    );
    if (!owned.rows.length) return res.status(404).json({ success: false, message: 'Timesheet not found' });
    if (!['draft', 'rejected'].includes(owned.rows[0].status)) {
      return res.status(409).json({ success: false, message: 'Only draft or rejected timesheets can be edited.' });
    }
    const parsed = validateEntries(
      req.body?.entries,
      owned.rows[0].week_start_date.slice(0, 10),
      owned.rows[0].week_end_date.slice(0, 10),
      false
    );
    const notes = req.body?.notes == null ? null : String(req.body.notes).trim().slice(0, 2000) || null;
    await client.query('BEGIN');
    await resolveReferences(client, parsed.entries);
    await replaceEntries(client, req.params.id, parsed.entries);
    await client.query(
      `UPDATE timesheets SET total_hours = $1, notes = $2, status = 'draft',
              rejection_reason = NULL, updated_at = NOW() WHERE id = $3`,
      [parsed.total, notes, req.params.id]
    );
    await client.query('COMMIT');
    const saved = await pool.query(`SELECT ${sheetColumns('t')} FROM timesheets t WHERE t.id = $1`, [req.params.id]);
    res.json({ success: true, data: saved.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.statusCode === 400) return res.status(400).json({ success: false, message: err.message });
    serverError(res, err);
  } finally { client.release(); }
});

router.put('/:id/submit', audit('SUBMIT', 'timesheet'), async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE timesheets t SET status = 'submitted', rejection_reason = NULL, updated_at = NOW()
        WHERE t.id = $1 AND t.employee_id = $2 AND t.status IN ('draft','rejected')
          AND EXISTS (SELECT 1 FROM timesheet_entries te WHERE te.timesheet_id = t.id)
       RETURNING ${sheetColumns('t')}`,
      [req.params.id, req.user._id]
    );
    if (!result.rows.length) {
      return res.status(409).json({ success: false, message: 'Add time entries to a draft before submitting it.' });
    }
    res.json({ success: true, data: result.rows[0], message: 'Timesheet submitted' });
  } catch (err) { serverError(res, err); }
});

router.put('/:id/action', authorize(...APPROVERS), audit('DECIDE', 'timesheet'), async (req, res) => {
  try {
    const action = String(req.body?.action || '').toLowerCase();
    const status = ['approve', 'approved'].includes(action) ? 'approved'
      : ['reject', 'rejected'].includes(action) ? 'rejected' : null;
    if (!status) return res.status(400).json({ success: false, message: 'Action must be approve or reject.' });
    const rejectionReason = String(req.body?.rejectionReason || '').trim().slice(0, 2000) || null;
    if (status === 'rejected' && !rejectionReason) {
      return res.status(400).json({ success: false, message: 'Add a reason when rejecting a timesheet.' });
    }
    const owner = await pool.query(
      `SELECT t.employee_id, t.status, e.reporting_manager_id, e.approving_authority_id
         FROM timesheets t JOIN employees e ON t.employee_id = e.id WHERE t.id = $1`,
      [req.params.id]
    );
    if (!owner.rows.length) return res.status(404).json({ success: false, message: 'Timesheet not found' });
    if (owner.rows[0].status !== 'submitted') {
      return res.status(409).json({ success: false, message: 'Only submitted timesheets can be approved or rejected.' });
    }
    if (String(owner.rows[0].employee_id) === String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'You cannot approve your own timesheet.' });
    }
    if (!canActOnEmployee(req.user, owner.rows[0])) {
      return res.status(403).json({ success: false, message: 'You can only act on your direct reports’ timesheets.' });
    }
    const result = await pool.query(
      `UPDATE timesheets t SET status = $1, approved_by = $2, approved_at = NOW(),
              rejection_reason = $3, updated_at = NOW() WHERE id = $4
       RETURNING ${sheetColumns('t')}`,
      [status, req.user._id, rejectionReason, req.params.id]
    );
    res.json({ success: true, data: result.rows[0], message: `Timesheet ${status}` });
  } catch (err) { serverError(res, err); }
});

router.delete('/:id', audit('DELETE', 'timesheet'), async (req, res) => {
  try {
    const result = await pool.query(
      `DELETE FROM timesheets WHERE id = $1 AND employee_id = $2 AND status IN ('draft','rejected') RETURNING id`,
      [req.params.id, req.user._id]
    );
    if (!result.rows.length) return res.status(409).json({ success: false, message: 'Only draft or rejected timesheets can be deleted.' });
    res.json({ success: true, message: 'Timesheet deleted' });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
