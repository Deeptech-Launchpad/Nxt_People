/**
 * End-to-end timesheet verification without Jest or a browser.
 * Run only against an isolated database:
 *   DB_NAME=nxt_people_feature_test node verify_timesheets_feature.js
 */
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const app = require('./app');
const pool = require('./db');

const MEMBER_ID = '33333333-0000-0000-0000-000000000003';
const MANAGER_ID = '33333333-0000-0000-0000-000000000002';
const ADMIN_ID = '33333333-0000-0000-0000-000000000001';
const tokenFor = id => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '10m' });

async function main() {
  if (!/test/i.test(process.env.DB_NAME || '')) {
    throw new Error('Refusing to run: DB_NAME must identify an isolated test database.');
  }

  let server;
  let projectId;
  let sheetId;
  let rejectedSheetId;
  let claimId;
  let rejectedClaimId;
  let ticketId;
  let profileChangeId;
  let careerAuditId;
  let originalBankName;
  try {
    await pool.query(
      `UPDATE employees SET reporting_manager_id = $1, approving_authority_id = $1,
              role = 'team_member', status = 'active', deleted_at = NULL
        WHERE id = $2`, [MANAGER_ID, MEMBER_ID]
    );
    const project = await pool.query(
      `INSERT INTO projects (name, description, status, created_by)
       VALUES ($1, 'Automated isolated verification', 'active', $2) RETURNING id`,
      [`Timesheet verification ${Date.now()}`, MANAGER_ID]
    );
    projectId = project.rows[0].id;
    const task = await pool.query(
      `INSERT INTO tasks (project_id, title, status, assignee_id, created_by)
       VALUES ($1, 'Persist line items', 'todo', $2, $2) RETURNING id`,
      [projectId, MEMBER_ID]
    );
    const taskId = task.rows[0].id;

    server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    const root = `http://127.0.0.1:${server.address().port}/api`;
    const call = async (path, { token, method = 'GET', body } = {}) => {
      const response = await fetch(`${root}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    const member = tokenFor(MEMBER_ID);
    const manager = tokenFor(MANAGER_ID);
    const admin = tokenFor(ADMIN_ID);
    originalBankName = (await pool.query('SELECT bank_name FROM employees WHERE id = $1', [MEMBER_ID])).rows[0]?.bank_name || null;

    const invalid = await call('/timesheets', {
      token: member, method: 'POST',
      body: { weekStartDate: '2026-11-23', weekEndDate: '2026-11-29', status: 'draft',
        entries: [{ date: '2026-11-24', projectId, project: 'ignored', hours: 25 }] },
    });
    assert.equal(invalid.status, 400);

    const created = await call('/timesheets', {
      token: member, method: 'POST',
      body: {
        weekStartDate: '2026-11-23', weekEndDate: '2026-11-29', status: 'submitted', totalHours: 999,
        entries: [
          { date: '2026-11-24', projectId, project: 'ignored', taskId, task: 'ignored', hours: 4.5, description: 'API work' },
          { date: '2026-11-25', projectId, project: 'ignored', taskId, task: 'ignored', hours: 3, description: 'UI verification' },
        ],
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.data.totalHours, 7.5);
    assert.equal(created.body.data.entries.length, 2);
    sheetId = created.body.data._id;

    const mine = await call('/timesheets/my', { token: member });
    assert.equal(mine.status, 200);
    assert.equal(mine.body.data.find(row => row._id === sheetId).entries.length, 2);

    const queue = await call('/timesheets?status=submitted', { token: manager });
    assert.equal(queue.status, 200);
    assert.equal(queue.body.data.some(row => row._id === sheetId), true);
    const queued = queue.body.data.find(row => row._id === sheetId);
    assert.equal(queued.employee._id, MEMBER_ID);
    assert.equal(queued.entries.length, 2);

    const memberQueue = await call('/timesheets?status=submitted', { token: member });
    assert.equal(memberQueue.status, 403);

    const selfAction = await call(`/timesheets/${sheetId}/action`, { token: member, method: 'PUT', body: { action: 'approve' } });
    assert.equal(selfAction.status, 403);

    const approved = await call(`/timesheets/${sheetId}/action`, { token: manager, method: 'PUT', body: { action: 'approve' } });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.data.status, 'approved');
    assert.equal(approved.body.data.entries.length, 2);

    const rejectionCandidate = await call('/timesheets', {
      token: member, method: 'POST',
      body: {
        weekStartDate: '2026-11-30', weekEndDate: '2026-12-06', status: 'submitted',
        entries: [{ date: '2026-12-01', projectId, project: 'ignored', hours: 2, description: 'Rejection verification' }],
      },
    });
    assert.equal(rejectionCandidate.status, 201, JSON.stringify(rejectionCandidate.body));
    rejectedSheetId = rejectionCandidate.body.data._id;
    const missingReason = await call(`/timesheets/${rejectedSheetId}/action`, { token: manager, method: 'PUT', body: { action: 'reject' } });
    assert.equal(missingReason.status, 400);
    const rejected = await call(`/timesheets/${rejectedSheetId}/action`, { token: manager, method: 'PUT', body: { action: 'rejected', rejectionReason: 'Please split the client hours.' } });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
    assert.equal(rejected.body.data.status, 'rejected');
    assert.equal(rejected.body.data.rejectionReason, 'Please split the client hours.');

    const claim = await call('/compensation', {
      token: member, method: 'POST',
      body: { claimType: 'Equipment', amount: 1250.50, claimDate: '2026-11-25', description: 'Keyboard' },
    });
    assert.equal(claim.status, 201, JSON.stringify(claim.body));
    claimId = claim.body.data._id;
    const ownClaims = await call('/compensation/my', { token: member });
    assert.equal(ownClaims.status, 200);
    assert.equal(ownClaims.body.data.some(row => row._id === claimId), true);
    const managerClaims = await call('/compensation', { token: manager });
    assert.equal(managerClaims.status, 200);
    assert.equal(managerClaims.body.data.some(row => row._id === claimId && row.employee._id === MEMBER_ID), true);
    const selfClaimAction = await call(`/compensation/${claimId}/action`, { token: member, method: 'PUT', body: { action: 'approve' } });
    assert.equal(selfClaimAction.status, 403);
    const claimApproval = await call(`/compensation/${claimId}/action`, { token: manager, method: 'PUT', body: { action: 'approve' } });
    assert.equal(claimApproval.status, 200, JSON.stringify(claimApproval.body));

    const rejectionClaim = await call('/compensation', {
      token: member, method: 'POST',
      body: { claimType: 'Travel', amount: 400, claimDate: '2026-11-25', description: 'Taxi' },
    });
    assert.equal(rejectionClaim.status, 201, JSON.stringify(rejectionClaim.body));
    rejectedClaimId = rejectionClaim.body.data._id;
    const claimRejection = await call(`/compensation/${rejectedClaimId}/action`, { token: manager, method: 'PUT', body: { action: 'reject', rejectionReason: 'Attach the receipt.' } });
    assert.equal(claimRejection.status, 200, JSON.stringify(claimRejection.body));

    const ticket = await call('/support-tickets', {
      token: member, method: 'POST',
      body: { category: 'it', priority: 'high', subject: 'VPN access failed', description: 'The VPN client cannot connect from my laptop.' },
    });
    assert.equal(ticket.status, 201, JSON.stringify(ticket.body));
    ticketId = ticket.body.data._id;
    const myTickets = await call('/support-tickets/my', { token: member });
    assert.equal(myTickets.status, 200);
    assert.equal(myTickets.body.data.some(row => row._id === ticketId), true);
    const managerTicketQueue = await call('/support-tickets', { token: manager });
    assert.equal(managerTicketQueue.status, 403);
    const adminQueue = await call('/support-tickets', { token: admin });
    assert.equal(adminQueue.status, 200);
    assert.equal(adminQueue.body.data.some(row => row._id === ticketId), true);
    const unresolvedClose = await call(`/support-tickets/${ticketId}`, { token: admin, method: 'PUT', body: { status: 'resolved', ownerId: ADMIN_ID } });
    assert.equal(unresolvedClose.status, 400);
    const resolvedTicket = await call(`/support-tickets/${ticketId}`, {
      token: admin, method: 'PUT',
      body: { status: 'resolved', ownerId: ADMIN_ID, dueAt: '2026-11-26T12:00:00.000Z', resolution: 'VPN profile was renewed.' },
    });
    assert.equal(resolvedTicket.status, 200, JSON.stringify(resolvedTicket.body));
    assert.equal(resolvedTicket.body.data.status, 'resolved');

    const profileChange = await call('/profile/change-request', {
      token: member, method: 'POST', body: { bankName: `Verified Bank ${Date.now()}` },
    });
    assert.equal(profileChange.status, 201, JSON.stringify(profileChange.body));
    profileChangeId = profileChange.body.data._id;
    const beforeApproval = await pool.query('SELECT bank_name FROM employees WHERE id = $1', [MEMBER_ID]);
    assert.equal(beforeApproval.rows[0].bank_name, originalBankName);
    const selfProfileDecision = await call(`/record-approvals/queue/${profileChangeId}/action`, { token: member, method: 'PUT', body: { action: 'approved' } });
    assert.equal(selfProfileDecision.status, 403);
    const profileQueue = await call('/record-approvals/queue?form=employee&status=pending', { token: admin });
    assert.equal(profileQueue.status, 200);
    assert.equal(profileQueue.body.data.some(row => row._id === profileChangeId), true);
    const approvedProfile = await call(`/record-approvals/queue/${profileChangeId}/action`, { token: admin, method: 'PUT', body: { action: 'approved' } });
    assert.equal(approvedProfile.status, 200, JSON.stringify(approvedProfile.body));
    assert.equal(approvedProfile.body.applied, true);
    const afterApproval = await pool.query('SELECT bank_name FROM employees WHERE id = $1', [MEMBER_ID]);
    assert.match(afterApproval.rows[0].bank_name, /^Verified Bank /);

    const careerAudit = await pool.query(
      `INSERT INTO audit_log (actor_id, actor_role, action, resource, resource_id, changes)
       VALUES ($1, 'admin', 'UPDATE', 'Employee', $2, $3::jsonb) RETURNING id`,
      [ADMIN_ID, MEMBER_ID, JSON.stringify({ summary: 'Designation changed', fields: [
        { field: 'designation', from: 'Associate', to: 'Senior Associate' },
      ] })]
    );
    careerAuditId = careerAudit.rows[0].id;
    const career = await call(`/employee-activity/${MEMBER_ID}?limit=200`, { token: member });
    assert.equal(career.status, 200, JSON.stringify(career.body));
    assert.equal(career.body.data.some(row => row.kind === 'joined' && row.career === true), true);
    assert.equal(career.body.data.some(row => row.title === 'Designation changed'
      && row.detail === 'Associate → Senior Associate' && row.career === true), true);

    console.log('PASS: timesheets, expenses, support tickets, profile-change approvals, and career timeline — persistence, role scope, queues, self-approval guards, decisions');
  } finally {
    if (sheetId) await pool.query('DELETE FROM timesheets WHERE id = $1', [sheetId]).catch(() => {});
    if (rejectedSheetId) await pool.query('DELETE FROM timesheets WHERE id = $1', [rejectedSheetId]).catch(() => {});
    if (claimId) await pool.query('DELETE FROM compensation_claims WHERE id = $1', [claimId]).catch(() => {});
    if (rejectedClaimId) await pool.query('DELETE FROM compensation_claims WHERE id = $1', [rejectedClaimId]).catch(() => {});
    if (ticketId) await pool.query('DELETE FROM support_tickets WHERE id = $1', [ticketId]).catch(() => {});
    if (profileChangeId) await pool.query('DELETE FROM pending_record_changes WHERE id = $1', [profileChangeId]).catch(() => {});
    if (careerAuditId) await pool.query('DELETE FROM audit_log WHERE id = $1', [careerAuditId]).catch(() => {});
    if (originalBankName !== undefined) await pool.query('UPDATE employees SET bank_name = $1 WHERE id = $2', [originalBankName, MEMBER_ID]).catch(() => {});
    if (projectId) await pool.query('DELETE FROM projects WHERE id = $1', [projectId]).catch(() => {});
    await pool.query('UPDATE employees SET reporting_manager_id = NULL, approving_authority_id = NULL WHERE id = $1', [MEMBER_ID]).catch(() => {});
    if (server) await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => setTimeout(resolve, 75));
    await pool.end();
  }
}

main().catch(err => {
  console.error('FAIL:', err.stack || err.message);
  process.exitCode = 1;
});
