/* Shift swap with a colleague (#48).
 *
 *   GET  /api/shift-swap/colleagues?date=   people in my department and the shift each has that day
 *   GET  /api/shift-swap/my                 swaps I asked for or was asked for
 *   POST /api/shift-swap                    {partnerId, date, reason}
 *   PUT  /api/shift-swap/:id/respond        {accept}      the colleague agrees or declines
 *   DELETE /api/shift-swap/:id              the requester withdraws
 *   GET  /api/shift-swap/team               agreed swaps waiting for a manager         (manager / HR)
 *   PUT  /api/shift-swap/:id/decide         {action, note?}  manager or HR approves or rejects
 *
 * Flow: A asks B → B agrees → A's manager (or HR) approves → the two roster
 * rows for that day are swapped. Nothing changes in the roster until the
 * manager approves, and the swap is re-checked at that moment. */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { reportsScope } = require('../utils/roles');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { blockIfLocked } = require('../utils/attendanceLock');
const { createNotification } = require('./notifications');
const { DEFAULT_TZ } = require('../utils/timezone');
const night = require('../utils/nightSafety');

const router = express.Router();
router.use(protect);

const APPROVERS = ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'];
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (res, m, c = 400) => res.status(c).json({ success: false, message: m });
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: DEFAULT_TZ });
const notify = (id, title, msg, link = '/attendance/shift-swap') => createNotification(id, 'alert', title, msg, link).catch(() => {});

/* The shift somebody works on a date: the roster row, else their own shift. */
async function shiftOn(db, employeeId, date) {
  const r = (await db.query(
    `SELECT COALESCE(sr.shift_id, e.shift_id) AS shift_id
       FROM employees e LEFT JOIN shift_roster sr ON sr.employee_id = e.id AND sr.date = $2::date
      WHERE e.id = $1`, [employeeId, date])).rows[0];
  return r?.shift_id || null;
}

const SWAP_SQL = `
  SELECT w.id AS "_id", w.swap_date::text AS date, w.reason, w.status, w.decision_note AS "decisionNote",
         w.created_at AS "createdAt", w.requester_id AS "requesterId", w.partner_id AS "partnerId",
         json_build_object('_id', a.id, 'firstName', a.first_name, 'lastName', a.last_name) AS requester,
         json_build_object('_id', b.id, 'firstName', b.first_name, 'lastName', b.last_name) AS partner,
         json_build_object('name', sa.name, 'startTime', sa.start_time, 'endTime', sa.end_time) AS "requesterShift",
         json_build_object('name', sb.name, 'startTime', sb.start_time, 'endTime', sb.end_time) AS "partnerShift"
    FROM shift_swaps w
    JOIN employees a ON a.id = w.requester_id JOIN employees b ON b.id = w.partner_id
    JOIN shifts sa ON sa.id = w.requester_shift_id JOIN shifts sb ON sb.id = w.partner_shift_id`;

router.get('/colleagues', async (req, res) => {
  try {
    const date = DATE_RE.test(req.query.date || '') ? req.query.date : today();
    const r = await pool.query(
      `SELECT e.id AS "_id", e.first_name AS "firstName", e.last_name AS "lastName", e.employee_id AS code,
              s.id AS "shiftId", s.name AS "shiftName", s.start_time AS "startTime", s.end_time AS "endTime"
         FROM employees e
         LEFT JOIN shift_roster sr ON sr.employee_id = e.id AND sr.date = $2::date
         LEFT JOIN shifts s ON s.id = COALESCE(sr.shift_id, e.shift_id)
        WHERE e.status = 'active' AND e.deleted_at IS NULL AND e.id <> $1
          AND e.department IS NOT NULL AND e.department = (SELECT department FROM employees WHERE id = $1)
        ORDER BY e.first_name LIMIT 300`, [req.user._id, date]);
    const mine = await shiftOn(pool, req.user._id, date);
    res.json({ success: true, data: { myShiftId: mine, colleagues: r.rows } });
  } catch (err) { serverError(res, err); }
});

router.get('/my', async (req, res) => {
  try {
    const r = await pool.query(`${SWAP_SQL} WHERE w.requester_id = $1 OR w.partner_id = $1 ORDER BY w.swap_date DESC, w.created_at DESC LIMIT 100`, [req.user._id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.post('/', async (req, res) => {
  try {
    const { partnerId, date, reason } = req.body || {};
    if (!UUID_RE.test(partnerId || '')) return bad(res, 'Choose a colleague to swap with.');
    if (!DATE_RE.test(date || '')) return bad(res, 'Pick the day you want to swap.');
    if (partnerId === String(req.user._id)) return bad(res, 'Pick a colleague, not yourself.');
    if (date < today()) return bad(res, 'You can only swap a day that has not happened yet.');
    if (await blockIfLocked(res, date)) return;

    const partner = (await pool.query(`SELECT first_name, status, department FROM employees WHERE id=$1 AND deleted_at IS NULL`, [partnerId])).rows[0];
    if (!partner || partner.status !== 'active') return bad(res, 'That colleague is not available for a swap.');
    const mine = (await shiftOn(pool, req.user._id, date)), theirs = (await shiftOn(pool, partnerId, date));
    if (!mine || !theirs) return bad(res, 'Both of you need a shift on that day to swap.');
    if (String(mine) === String(theirs)) return bad(res, 'You are both on the same shift that day, so there is nothing to swap.');

    const clash = await pool.query(
      `SELECT 1 FROM shift_swaps WHERE swap_date = $1::date AND status IN ('pending_partner','pending_manager','approved')
          AND (requester_id = ANY($2::uuid[]) OR partner_id = ANY($2::uuid[])) LIMIT 1`, [date, [req.user._id, partnerId]]);
    if (clash.rowCount) return bad(res, 'One of you already has a swap for that day.', 409);

    const r = await pool.query(
      `INSERT INTO shift_swaps (requester_id, partner_id, swap_date, requester_shift_id, partner_shift_id, reason)
       VALUES ($1,$2,$3::date,$4,$5,$6) RETURNING id`,
      [req.user._id, partnerId, date, mine, theirs, String(reason || '').trim().slice(0, 500) || null]);
    const who = (await pool.query(`SELECT first_name FROM employees WHERE id=$1`, [req.user._id])).rows[0]?.first_name || 'A colleague';
    notify(partnerId, 'Shift swap request', `${who} would like to swap shifts with you on ${date}.`);
    res.status(201).json({ success: true, message: `Sent to ${partner.first_name}. They need to agree first.`, id: r.rows[0].id });
  } catch (err) { serverError(res, err); }
});

router.put('/:id/respond', async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return bad(res, 'Not found', 404);
    const accept = req.body?.accept === true;
    const w = (await pool.query(`SELECT * FROM shift_swaps WHERE id=$1 AND partner_id=$2`, [req.params.id, req.user._id])).rows[0];
    if (!w) return bad(res, 'That request is not addressed to you.', 404);
    if (w.status !== 'pending_partner') return bad(res, `This request is already ${w.status.replace('_', ' ')}.`, 409);
    await pool.query(`UPDATE shift_swaps SET status=$1, partner_responded_at=NOW() WHERE id=$2`, [accept ? 'pending_manager' : 'declined', w.id]);
    const me = (await pool.query(`SELECT first_name FROM employees WHERE id=$1`, [req.user._id])).rows[0]?.first_name || 'Your colleague';
    notify(w.requester_id, accept ? 'Swap agreed' : 'Swap declined',
      accept ? `${me} agreed to swap on ${String(w.swap_date).slice(0, 10)}. Your manager will confirm.` : `${me} can’t swap on that day.`);
    if (accept) {
      const boss = (await pool.query(`SELECT COALESCE(approving_authority_id, reporting_manager_id) AS m FROM employees WHERE id=$1`, [w.requester_id])).rows[0]?.m;
      if (boss) notify(boss, 'Shift swap to approve', 'Two colleagues agreed to swap shifts. Please review.');
    }
    res.json({ success: true, message: accept ? 'You agreed. Their manager will confirm.' : 'Declined' });
  } catch (err) { serverError(res, err); }
});

router.delete('/:id', async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return bad(res, 'Not found', 404);
    const r = await pool.query(
      `UPDATE shift_swaps SET status='cancelled' WHERE id=$1 AND requester_id=$2 AND status IN ('pending_partner','pending_manager') RETURNING id`,
      [req.params.id, req.user._id]);
    if (!r.rowCount) return bad(res, 'Only your own open requests can be withdrawn.', 404);
    res.json({ success: true, message: 'Request withdrawn' });
  } catch (err) { serverError(res, err); }
});

router.get('/team', authorize(...APPROVERS), async (req, res) => {
  try {
    const sc = reportsScope(req.user, 'a', 1, 'direct');
    const r = await pool.query(`${SWAP_SQL} WHERE w.status = 'pending_manager'${sc.clause} AND w.requester_id <> $${sc.params.length + 1} AND w.partner_id <> $${sc.params.length + 1} ORDER BY w.swap_date LIMIT 200`,
      [...sc.params, req.user._id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.put('/:id/decide', authorize(...APPROVERS), async (req, res) => {
  const client = await pool.connect();
  try {
    if (!UUID_RE.test(req.params.id)) return bad(res, 'Not found', 404);
    const { action, note } = req.body || {};
    if (!['approve', 'reject'].includes(action)) return bad(res, 'Choose approve or reject.');
    const sc = reportsScope(req.user, 'a', 2, 'direct');
    const w = (await pool.query(
      `SELECT w.*, w.swap_date::text AS d FROM shift_swaps w JOIN employees a ON a.id = w.requester_id WHERE w.id=$1${sc.clause}`,
      [req.params.id, ...sc.params])).rows[0];
    if (!w) return bad(res, 'That swap is not in your team.', 404);
    if ([w.requester_id, w.partner_id].map(String).includes(String(req.user._id))) return bad(res, 'You can’t decide a swap you are part of.', 403);
    if (w.status !== 'pending_manager') return bad(res, `This swap is ${w.status.replace('_', ' ')}.`, 409);
    if (action === 'reject' && String(note || '').trim().length < 3) return bad(res, 'Add a short reason.');

    if (action === 'approve') {
      if (w.d < today()) return bad(res, 'That day has already passed.');
      if (await blockIfLocked(res, w.d)) return;
      const [a, b] = await Promise.all([shiftOn(pool, w.requester_id, w.d), shiftOn(pool, w.partner_id, w.d)]);
      if (String(a) !== String(w.requester_shift_id) || String(b) !== String(w.partner_shift_id)) {
        return bad(res, 'One of the shifts changed since this was requested. Ask them to send a new request.', 409);
      }
      for (const [emp, sh] of [[w.requester_id, w.partner_shift_id], [w.partner_id, w.requester_shift_id]]) {
        const safety = await night.assess(pool, [emp], sh, w.d);
        if (safety.flagged.length && safety.mode === 'require') return bad(res, night.describe(safety), 422);
      }
      await client.query('BEGIN');
      const put = (emp, shift) => client.query(
        `INSERT INTO shift_roster (employee_id, shift_id, date, created_by) VALUES ($1,$2,$3::date,$4)
         ON CONFLICT (employee_id, date) DO UPDATE SET shift_id=$2, created_by=$4`, [emp, shift, w.d, req.user._id]);
      await put(w.requester_id, w.partner_shift_id);
      await put(w.partner_id, w.requester_shift_id);
      await client.query(`UPDATE shift_swaps SET status='approved', decided_by=$1, decided_at=NOW(), decision_note=$2 WHERE id=$3`,
        [req.user._id, String(note || '').trim().slice(0, 500) || null, w.id]);
      await client.query('COMMIT');
    } else {
      await pool.query(`UPDATE shift_swaps SET status='rejected', decided_by=$1, decided_at=NOW(), decision_note=$2 WHERE id=$3`,
        [req.user._id, String(note).trim().slice(0, 500), w.id]);
    }
    await logAudit(req, { action: 'DECIDE', resource: 'Shift swap', resourceId: w.id,
      changes: { summary: `${action} shift swap for ${w.d}`, fields: [{ field: 'status', from: 'pending_manager', to: action === 'approve' ? 'approved' : 'rejected' }] } });
    const title = action === 'approve' ? 'Shift swap approved' : 'Shift swap not approved';
    const msg = action === 'approve' ? `Your swap on ${w.d} is confirmed. Check the roster.` : `The swap on ${w.d} was not approved: ${String(note).trim()}`;
    notify(w.requester_id, title, msg); notify(w.partner_id, title, msg);
    res.json({ success: true, message: action === 'approve' ? 'Approved. The roster is updated.' : 'Rejected' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, err);
  } finally { client.release(); }
});

module.exports = router;
