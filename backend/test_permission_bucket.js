// Verifies the "permission bleeds into Paid Leave" fix on the Daily
// Attendance Status report (routes/reports.js, GET /attendance/daily-status).
//
// A permission-only day used to fall back into the 'paidLeave' bucket
// (resolveDayLeave has no other leave record to prefer that day). This test
// creates a synthetic employee with ONLY a permission leave + a normal
// check-in/check-out on a future date, hits the real HTTP endpoint, and
// confirms the response now reports them under a separate 'permission'
// bucket instead of 'paidLeave'.
//
// Uses a FUTURE date (no real employee could have real historical data
// there) and cleans up every row it writes in `finally`, matching this
// session's established safe-testing pattern.

const pool = require('./db');
const bcrypt = require('bcryptjs');

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:5000';
const TEST_DATE = '2027-04-01';
let passed = 0, failed = 0;
function check(label, cond, extra) {
  if (cond) { passed++; console.log('  PASS  ' + label); }
  else { failed++; console.log('  FAIL  ' + label, extra !== undefined ? JSON.stringify(extra) : ''); }
}

async function main() {
  const stamp = Date.now();
  const email = `permission-bucket-${stamp}@test.local`;
  let employeeId;

  try {
    // Reuse an admin login so authorize() passes.
    const hash = await bcrypt.hash('TestAdmin123!', 12);
    const adminEmail = `permission-bucket-admin-${stamp}@test.local`;
    const adminRes = await pool.query(
      `INSERT INTO employees (first_name, last_name, email, password, role, status, is_user, attendance_tracked)
       VALUES ('Test', 'Admin', $1, $2, 'admin', 'active', true, true) RETURNING id`,
      [adminEmail, hash]
    );
    const adminId = adminRes.rows[0].id;

    const empRes = await pool.query(
      `INSERT INTO employees (first_name, last_name, email, password, role, status, is_user, attendance_tracked)
       VALUES ('Permission', 'TestEmp', $1, 'x', 'team_member', 'active', true, true) RETURNING id`,
      [email]
    );
    employeeId = empRes.rows[0].id;

    // Approved permission leave, the only leave-table row for this day.
    await pool.query(
      `INSERT INTO leaves (employee_id, leave_type, start_date, end_date, total_days, reason, status, start_time, end_time, hours)
       VALUES ($1, 'permission', $2::date, $2::date, 0, 'test permission', 'approved', '11:00', '12:00', 1)`,
      [employeeId, TEST_DATE]
    );
    // Worked the rest of the day — a real check-in/out, same as the scenario
    // the fix's comment describes ("worked the rest of the day").
    await pool.query(
      `INSERT INTO attendance (employee_id, date, check_in, check_out, working_hours, status)
       VALUES ($1, $2::date, ($2::date + TIME '09:30'), ($2::date + TIME '18:00'), 7.5, 'present')`,
      [employeeId, TEST_DATE]
    );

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

    const byStatus = body.byStatus || [];
    const permissionEntry = byStatus.find(s => s.key === 'permission');
    const paidLeaveEntry = byStatus.find(s => s.key === 'paidLeave');
    check('a "permission" bucket exists in byStatus', !!permissionEntry, byStatus);
    check('permission bucket count is 1 (our synthetic employee)', permissionEntry?.count === 1, permissionEntry);
    check('paidLeave bucket count is 0 (not absorbed into it)', paidLeaveEntry?.count === 0, paidLeaveEntry);
    check('permission bucket label is "Permission"', permissionEntry?.label === 'Permission', permissionEntry);

    const row = (body.employees || []).find(e => e._id === employeeId);
    check('employee row resolved', !!row, row);
    check('row statusKey is "permission", not "paidLeave"', row?.statusKey === 'permission', row);
    check('row status text still names the actual leave record', /Permission/.test(row?.status || ''), row);
    // Our synthetic row never set a work_mode column, so it lands in
    // 'notClassified' rather than 'office'/'wfh' — what matters here is that
    // the permission-only day is still TALLIED into the where-working donut
    // at all (the exact gap the fix's isPermissionOnly check preserves),
    // not which specific slice it lands in.
    check('they still count in the "Where People Are Working" tally (not dropped)', body.workMode?.notClassified === 1, body.workMode);

    await pool.query(`DELETE FROM employees WHERE id = $1`, [adminId]);
  } finally {
    if (employeeId) {
      await pool.query(`DELETE FROM attendance WHERE employee_id = $1 AND date = $2::date`, [employeeId, TEST_DATE]);
      await pool.query(`DELETE FROM leaves WHERE employee_id = $1`, [employeeId]);
      await pool.query(`DELETE FROM employees WHERE id = $1`, [employeeId]);
    }
    await pool.query(`DELETE FROM employees WHERE email LIKE 'permission-bucket-admin-%@test.local'`);
    console.log(`\n  ${passed}/${passed + failed} passed`);
    process.exit(failed ? 1 : 0);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
