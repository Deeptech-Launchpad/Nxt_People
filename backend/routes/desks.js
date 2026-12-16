/**
 * Desk & room booking.
 *   GET    /api/desks?date=YYYY-MM-DD   every active desk/room with who has it that day
 *   GET    /api/desks/mine              my upcoming bookings
 *   POST   /api/desks/book              {deskId, date}
 *   DELETE /api/desks/bookings/:id      cancel mine (HR: anyone's)
 *   POST   /api/desks                   HR: add desks {zone, prefix, count, kind, capacity}  or one {zone,label}
 *   PATCH  /api/desks/:id               HR: {label?, zone?, active?}
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');

const router = express.Router();
router.use(protect);
const HR = ['admin', 'director', 'hr_admin'];
const WINDOW_DAYS = 30;               // how far ahead a seat can be booked
const bad = (res, m, c = 400) => res.status(c).json({ success: false, message: m });
const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(new Date(`${s}T00:00:00`));
const todayYmd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (ymd, n) => { const d = new Date(`${ymd}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

router.get('/', async (req, res) => {
  try {
    const date = isYmd(req.query.date) ? req.query.date : todayYmd();
    const showAll = HR.includes(req.user.role) && req.query.all === '1';
    const r = await pool.query(
      `SELECT d.id AS "_id", d.label, d.zone, d.kind, d.capacity, d.active,
              b.id AS "bookingId", b.employee_id AS "bookedById",
              CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('firstName', e.first_name, 'lastName', e.last_name, 'photoUrl', e.photo_url) END AS "bookedBy"
         FROM desks d
         LEFT JOIN desk_bookings b ON b.desk_id = d.id AND b.booking_date = $1::date AND b.status = 'booked'
         LEFT JOIN employees e ON e.id = b.employee_id
        WHERE ($2::boolean OR d.active)
        ORDER BY d.zone, d.kind, length(d.label), d.label`, [date, showAll]);
    const mine = r.rows.find(x => String(x.bookedById) === String(req.user._id));
    res.json({ success: true, date, data: r.rows.map(x => ({ ...x, mine: String(x.bookedById) === String(req.user._id) })), myBooking: mine ? { _id: mine.bookingId, deskId: mine._id, label: mine.label, zone: mine.zone } : null, windowDays: WINDOW_DAYS });
  } catch (err) { serverError(res, err); }
});

router.get('/mine', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT b.id AS "_id", b.booking_date::text AS date, d.label, d.zone, d.kind
         FROM desk_bookings b JOIN desks d ON d.id = b.desk_id
        WHERE b.employee_id = $1 AND b.status = 'booked' AND b.booking_date >= CURRENT_DATE
        ORDER BY b.booking_date`, [req.user._id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.post('/book', async (req, res) => {
  try {
    const { deskId, date } = req.body || {};
    if (!isYmd(date)) return bad(res, 'Pick a date');
    const today = todayYmd();
    if (date < today) return bad(res, 'That day has already passed');
    if (date > addDays(today, WINDOW_DAYS)) return bad(res, `You can book up to ${WINDOW_DAYS} days ahead`);
    const d = (await pool.query('SELECT id, label, kind FROM desks WHERE id=$1 AND active', [deskId])).rows[0];
    if (!d) return bad(res, 'That seat is not available', 404);
    try {
      const r = await pool.query(
        `INSERT INTO desk_bookings (desk_id, employee_id, booking_date) VALUES ($1,$2,$3) RETURNING id`, [d.id, req.user._id, date]);
      res.status(201).json({ success: true, data: { _id: r.rows[0].id }, message: `${d.label} is yours on ${date}` });
    } catch (e) {
      if (e.code === '23505') {
        const mine = (await pool.query(`SELECT 1 FROM desk_bookings WHERE employee_id=$1 AND booking_date=$2 AND status='booked'`, [req.user._id, date])).rowCount;
        return bad(res, mine ? 'You already have a seat that day — cancel it first to change' : 'Someone just took that seat', 409);
      }
      throw e;
    }
  } catch (err) { serverError(res, err); }
});

router.delete('/bookings/:id', async (req, res) => {
  try {
    const b = (await pool.query(`SELECT id, employee_id FROM desk_bookings WHERE id=$1 AND status='booked'`, [req.params.id])).rows[0];
    if (!b) return bad(res, 'Booking not found', 404);
    if (String(b.employee_id) !== String(req.user._id) && !HR.includes(req.user.role)) return bad(res, 'Not your booking', 403);
    await pool.query(`UPDATE desk_bookings SET status='cancelled' WHERE id=$1`, [b.id]);
    res.json({ success: true, message: 'Booking cancelled' });
  } catch (err) { serverError(res, err); }
});

router.post('/', authorize(...HR), async (req, res) => {
  try {
    const zone = String(req.body?.zone || 'Main floor').trim().slice(0, 60);
    const kind = req.body?.kind === 'room' ? 'room' : 'desk';
    const capacity = kind === 'room' ? (parseInt(req.body?.capacity) || null) : null;
    const labels = [];
    if (req.body?.label) labels.push(String(req.body.label).trim().slice(0, 40));
    else {
      const count = Math.min(parseInt(req.body?.count) || 0, 200);
      if (count < 1) return bad(res, 'How many seats?');
      const prefix = String(req.body?.prefix || (kind === 'room' ? 'Room ' : 'D-')).slice(0, 20);
      const start = parseInt(req.body?.start) || 1;
      for (let i = 0; i < count; i++) labels.push(`${prefix}${start + i}`);
    }
    if (!labels.length || labels.some(l => !l)) return bad(res, 'Give it a name');
    let added = 0;
    for (const l of labels) added += (await pool.query(
      `INSERT INTO desks (label, zone, kind, capacity) VALUES ($1,$2,$3,$4) ON CONFLICT (zone, label) DO NOTHING`, [l, zone, kind, capacity])).rowCount;
    await logAudit(req, { action: 'desk.add', resource: 'desk', resourceId: zone, changes: { zone, added } });
    res.status(201).json({ success: true, message: added ? `Added ${added} ${added === 1 ? 'seat' : 'seats'}` : 'Those already exist' });
  } catch (err) { serverError(res, err); }
});

router.patch('/:id', authorize(...HR), async (req, res) => {
  try {
    const b = req.body || {};
    const r = await pool.query(
      `UPDATE desks SET label = COALESCE($2,label), zone = COALESCE($3,zone), active = COALESCE($4,active) WHERE id=$1 RETURNING id`,
      [req.params.id, b.label ? String(b.label).trim().slice(0, 40) : null, b.zone ? String(b.zone).trim().slice(0, 60) : null, typeof b.active === 'boolean' ? b.active : null]);
    if (!r.rows[0]) return bad(res, 'Seat not found', 404);
    res.json({ success: true, message: 'Saved' });
  } catch (err) {
    if (err.code === '23505') return bad(res, 'A seat with that name already exists in that zone', 409);
    serverError(res, err);
  }
});

module.exports = router;
