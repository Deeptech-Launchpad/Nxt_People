/* ── A check-in-only regularization, on a day still open ───────────────────
 *  Found on live: an employee's real check-in attempt stamped session_
 *  started_at a few minutes later than it should have (the attempt that
 *  "didn't take"). They applied Permission for the gap, then — since the
 *  day never showed as checked in — filed a Regularization to fix the
 *  check-in time. It approved and the attendance row's check_in looked
 *  right, but checkout that evening still came up short: the regularization
 *  rewrote check_in but never moved session_started_at, which is the field
 *  /checkout actually measures hours from (see attendance.js's "Falling
 *  back to check_in" comment — it exists specifically so a re-check-in
 *  after a break doesn't double-count the first stretch, which also means
 *  a stale value silently overrides a corrected check_in forever after).
 *
 *  Runs the real route over HTTP against nxt_people_dev (whatever DB_NAME
 *  the environment / .env already points at), and removes everything it
 *  made. Sends no mail.
 *
 *    node test_regularization_session_anchor.js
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
const REASON = 'session-anchor test';
const DATE = '2026-07-20';

(async () => {
  console.log('\n  CHECK-IN-ONLY REGULARIZATION ON AN OPEN DAY  [session anchor v1]\n');

  const admin = (await pool.query(
    `SELECT id FROM employees WHERE role = 'admin' AND status = 'active' AND deleted_at IS NULL LIMIT 1`)).rows[0];
  const emp = (await pool.query(
    `SELECT id FROM employees WHERE status = 'active' AND deleted_at IS NULL AND id <> $1 LIMIT 1`,
    [admin.id])).rows[0];
  if (!admin || !emp) { console.log('  Needs an admin and one other employee.\n'); await pool.end(); return; }

  const token = jwt.sign({ id: admin.id }, process.env.JWT_SECRET, { expiresIn: '5m' });
  const app = require('./app');
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // The real check-in attempt: landed at 09:51, not the 09:45 it should
    // have, and the day is still open (no check-out yet).
    await pool.query('DELETE FROM attendance WHERE employee_id=$1 AND date=$2::date', [emp.id, DATE]);
    await pool.query(
      `INSERT INTO attendance (employee_id, date, check_in, session_started_at, status, working_hours)
       VALUES ($1, $2::date,
               (($2::date + '09:51:00'::time) AT TIME ZONE '${TZ}' AT TIME ZONE 'UTC'),
               (($2::date + '09:51:00'::time) AT TIME ZONE '${TZ}' AT TIME ZONE 'UTC'),
               'present', 0)`,
      [emp.id, DATE]);

    const readRow = async () => (await pool.query(
      `SELECT working_hours::float AS hours,
              TO_CHAR(check_in AT TIME ZONE 'UTC' AT TIME ZONE '${TZ}', 'HH24:MI') AS cin,
              TO_CHAR(session_started_at AT TIME ZONE 'UTC' AT TIME ZONE '${TZ}', 'HH24:MI') AS anchor,
              check_out
         FROM attendance WHERE employee_id=$1 AND date=$2::date`, [emp.id, DATE])).rows[0];

    const before = await readRow();
    check('before: check-in and anchor both read 09:51', before.cin === '09:51' && before.anchor === '09:51', before);

    // Regularization: check-in only, correcting it to 09:45. No check-out —
    // this is filed mid-day, exactly like the live case.
    const regRow = (await pool.query(
      `INSERT INTO attendance_regularizations (employee_id, date, check_in, check_out, reason, status)
       VALUES ($1, $2::date, '09:45:00', NULL, $3, 'pending') RETURNING id`,
      [emp.id, DATE, REASON])).rows[0];

    const res = await fetch(`${base}/api/regularizations/${regRow.id}/action`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approved' }),
    });
    check('the regularization approves', res.status === 200, res.status);

    const after = await readRow();
    check('check_in is corrected to 09:45', after.cin === '09:45', after);
    check('the anchor checkout actually reads moves to 09:45 too, not left at 09:51',
      after.anchor === '09:45', after);
    check('the day is still open (no check-out)', after.check_out === null, after);

    console.log(`\n  ${checks.filter(Boolean).length}/${checks.length} passed\n`);
  } finally {
    server.close();
    await pool.query('DELETE FROM attendance_regularizations WHERE reason = $1', [REASON]);
    const rows = (await pool.query(
      'SELECT id FROM attendance WHERE employee_id=$1 AND date=$2::date', [emp.id, DATE])).rows;
    for (const r of rows) await pool.query('DELETE FROM attendance_sessions WHERE attendance_id=$1', [r.id]);
    await pool.query('DELETE FROM attendance WHERE employee_id=$1 AND date=$2::date', [emp.id, DATE]);
    await pool.end();
  }
})().catch(async (e) => { console.error(e); await pool.end().catch(() => {}); });
