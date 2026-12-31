// Verifies the new Casual Leave balance field on GET /api/team/reportees
// (routes/team.js), added for the Leave Tracker's Team → Reportees screen
// alongside the existing "Leave booked" figure (Reportees.jsx, showLeaveBooked).
//
// It must only be computed when the caller explicitly asks for it
// (?casualBalance=1) — the Attendance → Team → Reportees screen and the
// Home → Team widget share this same endpoint and must not pay for or
// receive this extra per-employee computation.
//
// Uses brand-new synthetic employees only (safe regardless of calendar date —
// see test_untracked_headcount.js for why). Everything written here is
// cleaned up in `finally`.

const pool = require('./db');
const bcrypt = require('bcryptjs');

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:5000';
const JOINING_DATE = '2020-01-01'; // long before this year, so the full annual grant applies
let passed = 0, failed = 0;
function check(label, cond, extra) {
  if (cond) { passed++; console.log('  PASS  ' + label); }
  else { failed++; console.log('  FAIL  ' + label, extra !== undefined ? JSON.stringify(extra) : ''); }
}

async function main() {
  const stamp = Date.now();
  const managerEmail = `casualbal-manager-${stamp}@test.local`;
  const reporteeEmail = `casualbal-reportee-${stamp}@test.local`;
  let managerId, reporteeId;

  try {
    const hash = await bcrypt.hash('TestManager123!', 12);
    const mgrRes = await pool.query(
      `INSERT INTO employees (first_name, last_name, email, password, role, status, is_user, joining_date)
       VALUES ('Casualbal', 'Manager', $1, $2, 'manager', 'active', true, $3::date) RETURNING id`,
      [managerEmail, hash, JOINING_DATE]
    );
    managerId = mgrRes.rows[0].id;

    const repRes = await pool.query(
      `INSERT INTO employees (first_name, last_name, email, password, role, status, is_user, joining_date, reporting_manager_id)
       VALUES ('Casualbal', 'Reportee', $1, 'x', 'team_member', 'active', true, $2::date, $3) RETURNING id`,
      [reporteeEmail, JOINING_DATE, managerId]
    );
    reporteeId = repRes.rows[0].id;

    const loginRes = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: managerEmail, password: 'TestManager123!' }),
    });
    const loginBody = await loginRes.json();
    check('manager login succeeds', loginRes.status === 200 && !!loginBody.token, loginBody);
    const token = loginBody.token;

    // Without the flag: existing callers (Attendance team, Home widget) see no change.
    const plainRes = await fetch(`${BASE}/api/team/reportees`, { headers: { Authorization: `Bearer ${token}` } });
    const plainBody = await plainRes.json();
    check('plain request succeeds', plainRes.status === 200, plainBody);
    const plainRow = (plainBody.data || []).find(e => e.id === reporteeId);
    check('reportee row exists (plain)', !!plainRow, plainRow);
    check('casualLeaveBalance is NOT computed without the flag', plainRow?.casualLeaveBalance === undefined, plainRow);

    // With the flag: Leave Tracker's Reportees tab.
    const res = await fetch(`${BASE}/api/team/reportees?casualBalance=1`, { headers: { Authorization: `Bearer ${token}` } });
    const body = await res.json();
    check('casualBalance=1 request succeeds', res.status === 200, body);
    const row = (body.data || []).find(e => e.id === reporteeId);
    check('reportee row exists (with flag)', !!row, row);
    check('casualLeaveBalance is a non-negative number', typeof row?.casualLeaveBalance === 'number' && row.casualLeaveBalance >= 0, row);
    check('leaveBookedThisYear is still present alongside it (unaffected)', row?.leaveBookedThisYear === 0, row);

    await pool.query(`DELETE FROM employees WHERE id = $1`, [managerId]);
  } finally {
    if (reporteeId) {
      await pool.query(`DELETE FROM leaves WHERE employee_id = $1`, [reporteeId]);
      await pool.query(`DELETE FROM employees WHERE id = $1`, [reporteeId]);
    }
    await pool.query(`DELETE FROM employees WHERE email LIKE 'casualbal-manager-%@test.local'`);
    console.log(`\n  ${passed}/${passed + failed} passed`);
    process.exit(failed ? 1 : 0);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
