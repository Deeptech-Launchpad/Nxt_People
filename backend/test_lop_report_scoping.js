// Verifies the "LOP report counts Unmarked Absence before an employee even
// joined" fix on GET /reports/leave/lop (routes/reports.js).
//
// Reported live: two employees who joined 23/24 Dec showed "20" for
// Unmarked absence, over a report range that long predated their joining —
// every working day before they existed as employees was being counted as
// an absence. Separately, the Zoho ANXT HR / Founder-style accounts
// (attendance_tracked=false) showed the full range's working-day count too,
// since nothing about this report ever considered whether punching in was
// even expected of them.
//
// This test creates a synthetic recent joiner and reuses the real
// attendance_tracked=false Vellayan account already in the dev DB (read-
// only — never written to) to confirm both are now correct. Cleans up
// everything it writes in `finally`.

const pool = require('./db');
const bcrypt = require('bcryptjs');

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:5000';
let passed = 0, failed = 0;
function check(label, cond, extra) {
  if (cond) { passed++; console.log('  PASS  ' + label); }
  else { failed++; console.log('  FAIL  ' + label, extra !== undefined ? JSON.stringify(extra) : ''); }
}

async function main() {
  const stamp = Date.now();
  const adminEmail = `lop-admin-${stamp}@test.local`;
  const joinerEmail = `lop-new-joiner-${stamp}@test.local`;
  let adminId, joinerId;

  // Today in the dev DB is 2026-12-31. A recent joiner, 5 calendar days ago.
  const JOIN_DATE = '2026-12-26';
  const REPORT_START = '2026-12-01';
  const REPORT_END = '2026-12-31';

  try {
    const hash = await bcrypt.hash('TestAdmin123!', 12);
    const adminRes = await pool.query(
      `INSERT INTO employees (first_name, last_name, email, password, role, status, is_user, attendance_tracked)
       VALUES ('Test', 'Admin', $1, $2, 'admin', 'active', true, true) RETURNING id`,
      [adminEmail, hash]
    );
    adminId = adminRes.rows[0].id;

    const joinerRes = await pool.query(
      `INSERT INTO employees (first_name, last_name, email, password, role, status, is_user, attendance_tracked, joining_date)
       VALUES ('New', 'Joiner', $1, 'x', 'team_member', 'active', true, true, $2::date) RETURNING id`,
      [joinerEmail, JOIN_DATE]
    );
    joinerId = joinerRes.rows[0].id;

    const loginRes = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: 'TestAdmin123!' }),
    });
    const loginBody = await loginRes.json();
    check('admin login succeeds', loginRes.status === 200 && !!loginBody.token, loginBody);
    const token = loginBody.token;

    const res = await fetch(`${BASE}/api/reports/leave/lop?startDate=${REPORT_START}&endDate=${REPORT_END}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json();
    check('report request succeeds', res.status === 200, body);

    const joinerRow = (body.data || []).find(e => e._id === joinerId);
    check('new joiner row exists', !!joinerRow, joinerRow);
    // At most 5 working days between 26 and 31 Dec could ever be counted —
    // the old bug counted up to ~22 working days (the whole December range).
    check('new joiner\'s Unmarked absence is bounded by days since joining, not the whole report range',
      joinerRow && joinerRow.absentDays <= 5, joinerRow);
    check('new joiner\'s absent date ranges (if any) never predate their joining date',
      (joinerRow?.absentRanges || []).every(r => r.start >= JOIN_DATE && r.end >= JOIN_DATE), joinerRow?.absentRanges);
    check('new joiner\'s totalUnpayable matches lopDays + absentDays (no separate accounting drift)',
      joinerRow && joinerRow.totalUnpayable === Math.round((joinerRow.lopDays + joinerRow.absentDays) * 100) / 100, joinerRow);

    const vellayanRow = (body.data || []).find(e => e.firstName === 'Vellayan');
    check('Vellayan (attendance_tracked=false) row exists in this report', !!vellayanRow, vellayanRow);
    check('Vellayan\'s Unmarked absence is 0, not the whole range\'s working days', vellayanRow?.absentDays === 0, vellayanRow);
    check('Vellayan\'s LOP is 0', vellayanRow?.lopDays === 0, vellayanRow);
    check('Vellayan\'s reason explains why', vellayanRow?.reason === 'Attendance not tracked for this account', vellayanRow);

    await pool.query(`DELETE FROM employees WHERE id = $1`, [adminId]);
  } finally {
    if (joinerId) {
      await pool.query(`DELETE FROM attendance WHERE employee_id = $1`, [joinerId]);
      await pool.query(`DELETE FROM leaves WHERE employee_id = $1`, [joinerId]);
      await pool.query(`DELETE FROM employees WHERE id = $1`, [joinerId]);
    }
    await pool.query(`DELETE FROM employees WHERE email LIKE 'lop-admin-%@test.local'`);
    console.log(`\n  ${passed}/${passed + failed} passed`);
    process.exit(failed ? 1 : 0);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
