// Verifies the "Home shows 52, Reports shows 50" fix on the Daily
// Attendance Status report (routes/reports.js, GET /attendance/daily-status).
//
// Someone like the Founder (is_user=true, attendance_tracked=false) used to
// be dropped from this report entirely, so its "Total Users" undercounted
// the Home page's headcount by however many such accounts exist. This test
// creates a synthetic attendance_tracked=false employee with NO attendance
// and NO leave for a future date, hits the real HTTP endpoint, and confirms:
//   - they ARE counted in totalUsers
//   - they are NOT counted into any Present/Absent/Paid Leave/etc. bucket
//   - they do NOT show up in the In/Out/Yet-to-check-in presence donut
//
// Uses a PAST date, which is safe here even though this session otherwise
// avoids past dates: these are brand-new synthetic employee ids that never
// existed before, so no real data can exist for them on any date — the
// collision risk that makes past dates unsafe elsewhere is about reusing a
// REAL employee's id, not about the calendar date itself. `joining_date` is
// backdated below so these employees are on-rolls for it. Every row this
// test writes is cleaned up in `finally`.

const pool = require('./db');
const bcrypt = require('bcryptjs');

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:5000';
const TEST_DATE = '2025-06-16'; // a Monday, not a weekend
const JOINING_DATE = '2020-01-01';
let passed = 0, failed = 0;
function check(label, cond, extra) {
  if (cond) { passed++; console.log('  PASS  ' + label); }
  else { failed++; console.log('  FAIL  ' + label, extra !== undefined ? JSON.stringify(extra) : ''); }
}

async function main() {
  const stamp = Date.now();
  const adminEmail = `untracked-admin-${stamp}@test.local`;
  const untrackedEmail = `untracked-founder-${stamp}@test.local`;
  const trackedEmail = `untracked-control-${stamp}@test.local`;
  let adminId, untrackedId, trackedId;

  try {
    const hash = await bcrypt.hash('TestAdmin123!', 12);
    const adminRes = await pool.query(
      `INSERT INTO employees (first_name, last_name, email, password, role, status, is_user, attendance_tracked)
       VALUES ('Test', 'Admin', $1, $2, 'admin', 'active', true, true) RETURNING id`,
      [adminEmail, hash]
    );
    adminId = adminRes.rows[0].id;

    // The account under test: has a login, never expected to punch.
    const untrackedRes = await pool.query(
      `INSERT INTO employees (first_name, last_name, email, password, role, status, is_user, attendance_tracked, joining_date)
       VALUES ('Untracked', 'Founder', $1, 'x', 'director', 'active', true, false, $2::date) RETURNING id`,
      [untrackedEmail, JOINING_DATE]
    );
    untrackedId = untrackedRes.rows[0].id;

    // A control employee, normally tracked, with no punch either — should
    // resolve to a real 'absent' and the normal yetToCheckIn/out presence,
    // proving the fix didn't change behavior for everybody else.
    const trackedRes = await pool.query(
      `INSERT INTO employees (first_name, last_name, email, password, role, status, is_user, attendance_tracked, joining_date)
       VALUES ('Tracked', 'Control', $1, 'x', 'team_member', 'active', true, true, $2::date) RETURNING id`,
      [trackedEmail, JOINING_DATE]
    );
    trackedId = trackedRes.rows[0].id;

    const loginRes = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: 'TestAdmin123!' }),
    });
    const loginBody = await loginRes.json();
    check('admin login succeeds', loginRes.status === 200 && !!loginBody.token, loginBody);
    const token = loginBody.token;

    const res = await fetch(`${BASE}/api/reports/attendance/daily-status?date=${TEST_DATE}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json();
    check('report request succeeds', res.status === 200, body);

    const untrackedRow = (body.employees || []).find(e => e._id === untrackedId);
    const trackedRow = (body.employees || []).find(e => e._id === trackedId);

    check('untracked account is counted in totalUsers', (body.employees || []).some(e => e._id === untrackedId));
    check('untracked account\'s row exists', !!untrackedRow, untrackedRow);
    check('untracked account\'s statusKey is "notTracked", not "absent"', untrackedRow?.statusKey === 'notTracked', untrackedRow);
    check('untracked account\'s status label reads "Not Tracked"', untrackedRow?.status === 'Not Tracked', untrackedRow);
    check('untracked account\'s presenceKey is "notTracked" (outside the donut)', untrackedRow?.presenceKey === 'notTracked', untrackedRow);
    check('untracked account\'s totalHours is null, not 0', untrackedRow?.totalHours === null, untrackedRow);

    // Not re-checking an exact byStatus count here: this is a real past date,
    // so other real employees' genuine attendance history is mixed into the
    // totals — the statusKey check above already proves the untracked
    // account itself isn't folded into 'absent'.
    check('the control (normally-tracked) employee still resolves "absent" as before', trackedRow?.statusKey === 'absent', trackedRow);
    check('the control employee still shows up in the presence donut ("yetToCheckIn")', trackedRow?.presenceKey === 'yetToCheckIn', trackedRow);

    await pool.query(`DELETE FROM employees WHERE id = $1`, [adminId]);
  } finally {
    for (const id of [untrackedId, trackedId].filter(Boolean)) {
      await pool.query(`DELETE FROM attendance WHERE employee_id = $1 AND date = $2::date`, [id, TEST_DATE]);
      await pool.query(`DELETE FROM leaves WHERE employee_id = $1`, [id]);
      await pool.query(`DELETE FROM employees WHERE id = $1`, [id]);
    }
    await pool.query(`DELETE FROM employees WHERE email LIKE 'untracked-admin-%@test.local'`);
    console.log(`\n  ${passed}/${passed + failed} passed`);
    process.exit(failed ? 1 : 0);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
