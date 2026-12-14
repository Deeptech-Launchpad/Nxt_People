/* Month-end attendance lock (plan #45).
 *
 *   GET  /api/attendance-lock?year=YYYY      the 12 months with their state        (anyone: so screens can explain a refusal)
 *   GET  /api/attendance-lock/:month/check   what is still open in that month      (HR)
 *   POST /api/attendance-lock/:month/lock    {force?}  close a finished month      (HR)
 *   POST /api/attendance-lock/:month/reopen  {reason}  reopen it, reason required  (HR)
 *
 * Only a month that has ended can be locked. If requests are still pending the
 * lock is refused with the counts unless HR passes force:true, so closing a
 * month is a decision, not an accident. Every lock and reopen is audited.
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { label } = require('../utils/attendanceLock');
const { DEFAULT_TZ } = require('../utils/timezone');

const router = express.Router();
router.use(protect);
const HR = ['admin', 'director', 'hr_admin'];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const bad = (res, m, c = 400) => res.status(c).json({ success: false, message: m });
const currentMonth = () => new Date().toLocaleDateString('en-CA', { timeZone: DEFAULT_TZ }).slice(0, 7);
const nextMonthStart = (m) => { const y = +m.slice(0, 4), mo = +m.slice(5, 7); return mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`; };

async function openItems(month) {
  const from = `${month}-01`, to = nextMonthStart(month);   // [from, to)
  const q = async (sql) => Number((await pool.query(sql, [from, to])).rows[0].n);
  const [regularizations, onDuty, leaves, openPunches] = await Promise.all([
    q(`SELECT COUNT(*) n FROM attendance_regularizations WHERE status='pending' AND date >= $1 AND date < $2`),
    q(`SELECT COUNT(*) n FROM on_duty_requests WHERE status='pending' AND start_date < $2 AND end_date >= $1`),
    q(`SELECT COUNT(*) n FROM leaves WHERE status='pending' AND start_date < $2 AND end_date >= $1`),
    q(`SELECT COUNT(*) n FROM attendance WHERE check_in IS NOT NULL AND check_out IS NULL AND date >= $1 AND date < $2`),
  ]);
  return { regularizations, onDuty, leaves, openPunches, total: regularizations + onDuty + leaves + openPunches };
}

router.get('/', async (req, res) => {
  try {
    const year = /^\d{4}$/.test(String(req.query.year || '')) ? String(req.query.year) : currentMonth().slice(0, 4);
    const r = await pool.query(
      `SELECT l.month, l.is_locked AS "isLocked", l.locked_at AS "lockedAt", l.reopened_at AS "reopenedAt", l.reopen_reason AS "reopenReason",
              TRIM(CONCAT(lb.first_name,' ',lb.last_name)) AS "lockedBy", TRIM(CONCAT(rb.first_name,' ',rb.last_name)) AS "reopenedBy"
         FROM attendance_month_locks l
         LEFT JOIN employees lb ON lb.id = l.locked_by LEFT JOIN employees rb ON rb.id = l.reopened_by
        WHERE l.month LIKE $1`, [`${year}-%`]);
    const by = Object.fromEntries(r.rows.map(x => [x.month, x]));
    const cur = currentMonth();
    const months = Array.from({ length: 12 }, (_, i) => {
      const m = `${year}-${String(i + 1).padStart(2, '0')}`;
      return { month: m, label: label(m), isLocked: false, ...(by[m] || {}), canLock: m < cur };
    });
    res.json({ success: true, data: { year, months } });
  } catch (err) { serverError(res, err); }
});

router.get('/:month/check', authorize(...HR), async (req, res) => {
  try {
    if (!MONTH_RE.test(req.params.month)) return bad(res, 'Month must be YYYY-MM');
    res.json({ success: true, data: await openItems(req.params.month) });
  } catch (err) { serverError(res, err); }
});

router.post('/:month/lock', authorize(...HR), async (req, res) => {
  try {
    const month = req.params.month;
    if (!MONTH_RE.test(month)) return bad(res, 'Month must be YYYY-MM');
    if (month >= currentMonth()) return bad(res, 'A month can be closed only after it has ended');
    const existing = (await pool.query('SELECT is_locked FROM attendance_month_locks WHERE month=$1', [month])).rows[0];
    if (existing?.is_locked) return bad(res, `${label(month)} is already closed`, 409);
    const items = await openItems(month);
    if (items.total > 0 && req.body?.force !== true) {
      return res.status(409).json({ success: false, needsConfirm: true, items,
        message: `${items.total} item${items.total === 1 ? ' is' : 's are'} still open in ${label(month)}. Clear them, or close the month anyway.` });
    }
    await pool.query(
      `INSERT INTO attendance_month_locks (month, is_locked, locked_by, locked_at, pending_at_lock)
       VALUES ($1, TRUE, $2, NOW(), $3)
       ON CONFLICT (month) DO UPDATE SET is_locked=TRUE, locked_by=$2, locked_at=NOW(), pending_at_lock=$3`,
      [month, req.user._id, JSON.stringify(items)]);
    await logAudit(req, { action: 'attendance.lock', resource: 'attendance_month', resourceId: month, changes: { openAtLock: items, forced: items.total > 0 } });
    res.json({ success: true, message: `${label(month)} attendance is now closed` });
  } catch (err) { serverError(res, err); }
});

router.post('/:month/reopen', authorize(...HR), async (req, res) => {
  try {
    const month = req.params.month;
    if (!MONTH_RE.test(month)) return bad(res, 'Month must be YYYY-MM');
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    if (reason.length < 5) return bad(res, 'Say why you are reopening it (at least a few words)');
    const r = await pool.query(
      `UPDATE attendance_month_locks SET is_locked=FALSE, reopened_by=$2, reopened_at=NOW(), reopen_reason=$3
        WHERE month=$1 AND is_locked RETURNING month`, [month, req.user._id, reason]);
    if (!r.rows[0]) return bad(res, `${label(month)} is not closed`, 404);
    await logAudit(req, { action: 'attendance.reopen', resource: 'attendance_month', resourceId: month, changes: { reason } });
    res.json({ success: true, message: `${label(month)} reopened` });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
module.exports.openItems = openItems;
