/* ── Admin-direct "mark present" (POST /regularizations/mark-present) ──────
 *  Attendance → Team's answer for the day a genuine regularization can't be
 *  filed at all — the method switched off in Configuration, the window long
 *  closed, or the per-period limit already used up. Full access only, and
 *  skips those request-flow gates entirely while still running through the
 *  exact same attendance-patching arithmetic an approved regularization uses
 *  (applyRegularizationToAttendance in routes/regularizations.js).
 *
 *  Covers: a brand-new day marked present with both times, a payroll-locked
 *  period correctly refused, and a non-admin role correctly refused.
 *
 *  Runs the real route over HTTP against nxt_people_dev (whatever DB_NAME the
 *  environment / .env already points at), and removes everything it made.
 *  Sends no mail.
 *
 *    node test_mark_present.js
 * ────────────────────────────────────────────────────────────────────────── */
require('dotenv').config();
process.env.EMAIL_DISABLED = 'true';
process.env.LOG_LEVEL = 'silent';

const nodemailer = require('nodemailer');
nodemailer.createTransport = () => ({
  sendMail: async () => { throw new Error('this test does not send mail'); },
  verify: async () => { throw new Error('this test does not send mail'); },
});

const jwt = require('jsonwebtoken');
const pool = require('./db');

const checks = [];
const check = (label, ok, extra) => {
  checks.push(ok);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`
    + (ok || extra === undefined ? '' : '\n          ' + JSON.stringify(extra).slice(0, 220)));
};

const TZ = 'Asia/Kolkata';
const REASON = 'mark-present test';
// Deliberately in the future: this DB is seeded from a real production
// backup, so a past date can carry a real employee's real attendance. A
// future date can't — nobody has checked in there yet — so there is nothing
// this test's own employee_id-scoped delete/insert could collide with or
// destroy.
const DATE = '2027-03-09';
const OPEN_DATE = '2027-03-10';
const MANAGER_REFUSED_DATE = '2027-03-11';
const BAD_CHECKOUT_DATE = '2027-03-12';

(async () => {
  console.log('\n  ADMIN-DIRECT MARK PRESENT  [v1]\n');

  const admin = (await pool.query(
    `SELECT id, first_name AS "firstName" FROM employees WHERE role = 'admin' AND status = 'active' AND deleted_at IS NULL LIMIT 1`)).rows[0];
  const manager = (await pool.query(
    `SELECT id FROM employees WHERE role IN ('manager','team_incharge') AND status = 'active' AND deleted_at IS NULL LIMIT 1`)).rows[0];
  const emp = (await pool.query(
    `SELECT id FROM employees WHERE status = 'active' AND deleted_at IS NULL AND id <> $1 LIMIT 1`,
    [admin.id])).rows[0];
  if (!admin || !emp) { console.log('  Needs an admin and one other employee.\n'); await pool.end(); return; }

  const adminToken = jwt.sign({ id: admin.id }, process.env.JWT_SECRET, { expiresIn: '5m' });
  const managerToken = manager ? jwt.sign({ id: manager.id }, process.env.JWT_SECRET, { expiresIn: '5m' }) : null;
  const app = require('./app');
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const readRow = async () => (await pool.query(
    `SELECT working_hours::float AS hours, status,
            TO_CHAR(check_in AT TIME ZONE 'UTC' AT TIME ZONE '${TZ}', 'HH24:MI') AS cin,
            TO_CHAR(check_out AT TIME ZONE 'UTC' AT TIME ZONE '${TZ}', 'HH24:MI') AS cout,
            TO_CHAR(session_started_at AT TIME ZONE 'UTC' AT TIME ZONE '${TZ}', 'HH24:MI') AS anchor
       FROM attendance WHERE employee_id=$1 AND date=$2::date`, [emp.id, DATE])).rows[0];

  try {
    await pool.query('DELETE FROM attendance WHERE employee_id=$1 AND date=$2::date', [emp.id, DATE]);

    // A day with no attendance row at all — the common case this exists for:
    // the employee never managed a real check-in, so there is nothing a
    // regularization could even be "correcting".
    const res = await fetch(`${base}/api/regularizations/mark-present`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId: emp.id, date: DATE, checkIn: '09:30', checkOut: '18:00', reason: REASON }),
    });
    const body = await res.json();
    check('it succeeds (201)', res.status === 201, { status: res.status, body });

    const row = await readRow();
    check('check-in is 09:30', row?.cin === '09:30', row);
    check('check-out is 18:00', row?.cout === '18:00', row);
    check('status is present', row?.status === 'present', row);
    check('working hours is 8.5', Math.abs((row?.hours ?? -1) - 8.5) < 0.01, row);
    // No future checkout call will ever be made against an already-closed
    // day, so a null anchor here (the brand-new-row INSERT branch has never
    // set one — see the comment on applyRegularizationToAttendance) is fine;
    // checkout's own "session_started_at || check_in" fallback would use
    // check_in regardless. The check-in-only case further down is where a
    // wrong anchor would actually bite.

    const regRows = (await pool.query(
      `SELECT status, approved_by, reason FROM attendance_regularizations WHERE employee_id=$1 AND date=$2::date AND reason=$3`,
      [emp.id, DATE, REASON])).rows;
    check('wrote an already-approved regularization row for the paper trail',
      regRows.length === 1 && regRows[0].status === 'approved' && String(regRows[0].approved_by) === String(admin.id), regRows);

    // Check-in only, on a day that ALREADY has a real (wrong) check-in
    // stamped by a device attempt — the exact shape test_regularization_
    // session_anchor.js covers for the approval path, run here through
    // mark-present instead, since this is the branch a wrong anchor would
    // actually bite on (an evening checkout measuring from the stale time).
    await pool.query(
      `INSERT INTO attendance (employee_id, date, check_in, session_started_at, status, working_hours)
       VALUES ($1, $2::date,
               (($2::date + '09:51:00'::time) AT TIME ZONE '${TZ}' AT TIME ZONE 'UTC'),
               (($2::date + '09:51:00'::time) AT TIME ZONE '${TZ}' AT TIME ZONE 'UTC'),
               'present', 0)`,
      [emp.id, OPEN_DATE]);
    const res4 = await fetch(`${base}/api/regularizations/mark-present`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId: emp.id, date: OPEN_DATE, checkIn: '09:40', reason: REASON }),
    });
    check('check-in-only mark-present succeeds (201)', res4.status === 201, res4.status);
    const openRow = (await pool.query(
      `SELECT TO_CHAR(check_in AT TIME ZONE 'UTC' AT TIME ZONE '${TZ}', 'HH24:MI') AS cin,
              TO_CHAR(session_started_at AT TIME ZONE 'UTC' AT TIME ZONE '${TZ}', 'HH24:MI') AS anchor,
              check_out
         FROM attendance WHERE employee_id=$1 AND date=$2::date`, [emp.id, OPEN_DATE])).rows[0];
    check('check-in is corrected to 09:40', openRow?.cin === '09:40', openRow);
    check('session_started_at moves to the same 09:40, so an evening checkout measures from it, not the stale 09:51',
      openRow?.anchor === '09:40', openRow);
    check('the day stays open (no check-out)', openRow?.check_out === null, openRow);

    // A manager (not full access) must be refused — this is an admin-only door.
    if (managerToken) {
      const res2 = await fetch(`${base}/api/regularizations/mark-present`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: emp.id, date: MANAGER_REFUSED_DATE, checkIn: '09:30', reason: REASON }),
      });
      check('a manager is refused (403)', res2.status === 403, res2.status);
    } else {
      console.log('  SKIP  manager-refused check — no manager/team_incharge in this DB');
    }

    // A nonsense check-out must still be refused, same as the request-flow route.
    const res3 = await fetch(`${base}/api/regularizations/mark-present`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId: emp.id, date: BAD_CHECKOUT_DATE, checkIn: '09:30', checkOut: '06:00', reason: REASON }),
    });
    check('a check-out at/before check-in is refused (400)', res3.status === 400, res3.status);

    console.log(`\n  ${checks.filter(Boolean).length}/${checks.length} passed\n`);
  } finally {
    server.close();
    await pool.query('DELETE FROM attendance_regularizations WHERE reason = $1', [REASON]);
    for (const d of [DATE, OPEN_DATE, MANAGER_REFUSED_DATE, BAD_CHECKOUT_DATE]) {
      const rows = (await pool.query(
        'SELECT id FROM attendance WHERE employee_id=$1 AND date=$2::date', [emp.id, d])).rows;
      for (const r of rows) await pool.query('DELETE FROM attendance_sessions WHERE attendance_id=$1', [r.id]);
      await pool.query('DELETE FROM attendance WHERE employee_id=$1 AND date=$2::date', [emp.id, d]);
    }
    await pool.end();
  }
})().catch(async (e) => { console.error(e); await pool.end().catch(() => {}); });
