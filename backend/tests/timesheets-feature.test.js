const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../app');
const pool = require('../db');

const MEMBER_ID = '33333333-0000-0000-0000-000000000003';
const MANAGER_ID = '33333333-0000-0000-0000-000000000002';
const tokenFor = id => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '10m' });

let projectId;
let taskId;
let sheetId;

beforeAll(async () => {
  await pool.query(
    `UPDATE employees SET reporting_manager_id = $1, approving_authority_id = $1,
            role = 'team_member', status = 'active', deleted_at = NULL
      WHERE id = $2`,
    [MANAGER_ID, MEMBER_ID]
  );
  const project = await pool.query(
    `INSERT INTO projects (name, description, status, created_by)
     VALUES ('Timesheet feature verification', 'Automated isolated test project', 'active', $1)
     RETURNING id`, [MANAGER_ID]
  );
  projectId = project.rows[0].id;
  const task = await pool.query(
    `INSERT INTO tasks (project_id, title, status, assignee_id, created_by)
     VALUES ($1, 'Verify persisted line items', 'todo', $2, $2) RETURNING id`,
    [projectId, MEMBER_ID]
  );
  taskId = task.rows[0].id;
});

afterAll(async () => {
  if (projectId) await pool.query('DELETE FROM projects WHERE id = $1', [projectId]);
  await pool.query(
    `UPDATE employees SET reporting_manager_id = NULL, approving_authority_id = NULL WHERE id = $1`,
    [MEMBER_ID]
  );
  await new Promise(resolve => setTimeout(resolve, 75));
  await pool.end();
});

describe('working project timesheets', () => {
  it('rejects a line that exceeds 24 hours', async () => {
    const response = await request(app)
      .post('/api/timesheets')
      .set('Authorization', `Bearer ${tokenFor(MEMBER_ID)}`)
      .send({
        weekStartDate: '2026-11-23', weekEndDate: '2026-11-29', status: 'draft',
        entries: [{ date: '2026-11-24', projectId, project: 'ignored', hours: 25 }],
      });
    expect(response.statusCode).toBe(400);
    expect(response.body.message).toMatch(/no more than 24/i);
  });

  it('persists project/task/day rows and computes the total on the server', async () => {
    const response = await request(app)
      .post('/api/timesheets')
      .set('Authorization', `Bearer ${tokenFor(MEMBER_ID)}`)
      .send({
        weekStartDate: '2026-11-23', weekEndDate: '2026-11-29', status: 'submitted',
        totalHours: 999,
        notes: 'Isolated feature test',
        entries: [
          { date: '2026-11-24', projectId, project: 'ignored', taskId, task: 'ignored', hours: 4.5, description: 'API and database work' },
          { date: '2026-11-25', projectId, project: 'ignored', taskId, task: 'ignored', hours: 3, description: 'Responsive UI verification' },
        ],
      });
    expect(response.statusCode).toBe(201);
    expect(response.body.data.totalHours).toBe(7.5);
    expect(response.body.data.entries).toHaveLength(2);
    expect(response.body.data.entries[0]).toMatchObject({ projectId, taskId, hours: 4.5 });
    sheetId = response.body.data._id;
  });

  it('returns persisted entries to the employee', async () => {
    const response = await request(app)
      .get('/api/timesheets/my')
      .set('Authorization', `Bearer ${tokenFor(MEMBER_ID)}`);
    expect(response.statusCode).toBe(200);
    const sheet = response.body.data.find(row => row._id === sheetId);
    expect(sheet.entries).toHaveLength(2);
    expect(sheet.totalHours).toBe(7.5);
  });

  it('scopes the submitted queue to the employee manager', async () => {
    const response = await request(app)
      .get('/api/timesheets?status=submitted')
      .set('Authorization', `Bearer ${tokenFor(MANAGER_ID)}`);
    expect(response.statusCode).toBe(200);
    expect(response.body.data.some(row => row._id === sheetId)).toBe(true);
  });

  it('prevents the employee from approving their own sheet', async () => {
    const response = await request(app)
      .put(`/api/timesheets/${sheetId}/action`)
      .set('Authorization', `Bearer ${tokenFor(MEMBER_ID)}`)
      .send({ action: 'approve' });
    expect(response.statusCode).toBe(403);
  });

  it('lets the direct manager approve and returns the saved line items', async () => {
    const response = await request(app)
      .put(`/api/timesheets/${sheetId}/action`)
      .set('Authorization', `Bearer ${tokenFor(MANAGER_ID)}`)
      .send({ action: 'approve' });
    expect(response.statusCode).toBe(200);
    expect(response.body.data.status).toBe('approved');
    expect(response.body.data.entries).toHaveLength(2);
  });
});
