/* ═══════════════════════════════════════════════════════════════════════════
 * Public, read-only facts for the sign-in screen — no login needed.
 *
 *   GET /api/public/today
 *
 * Only company-wide calendar facts that every employee sees on the wall
 * anyway: today's date, whether the office is open today (weekend rules and
 * holidays), the next holiday, and the default shift's hours. Nothing about
 * any person, no counts, no names of employees. Cached in memory for five
 * minutes so an unauthenticated page cannot be used to hammer the database.
 * ═══════════════════════════════════════════════════════════════════════════ */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { isNonWorkingDay } = require('../utils/workingDays');
const logger = require('../logger');

const TZ = 'Asia/Kolkata';
const ymdIn = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

let cache = { at: 0, key: '', body: null };

router.get('/today', async (req, res) => {
  try {
    const s = await pool.query(`SELECT company_name, timezone FROM settings LIMIT 1`).catch(() => ({ rows: [] }));
    const tz = s.rows[0]?.timezone || TZ;
    const today = ymdIn(new Date(), tz);
    if (cache.body && cache.key === today && Date.now() - cache.at < 5 * 60 * 1000) return res.json(cache.body);

    const todayDate = new Date(`${today}T00:00:00`);
    const closed = await isNonWorkingDay(todayDate);
    const [hol, next, shift] = await Promise.all([
      pool.query(`SELECT name, type FROM holidays WHERE date = $1::date AND COALESCE(type,'') <> 'working_day' LIMIT 1`, [today]),
      pool.query(`SELECT name, date::text AS date FROM holidays
                   WHERE date > $1::date AND COALESCE(type,'') NOT IN ('working_day','optional')
                   ORDER BY date LIMIT 1`, [today]),
      pool.query(`SELECT start_time, end_time FROM shifts WHERE is_default = TRUE ORDER BY start_time LIMIT 1`).catch(() => ({ rows: [] })),
    ]);
    const n = next.rows[0];
    const body = {
      success: true,
      data: {
        date: today,
        weekday: todayDate.toLocaleDateString('en-GB', { weekday: 'long' }),
        isWorkingDay: !closed,
        closedBecause: closed ? (hol.rows[0]?.name || 'Weekend') : null,
        nextHoliday: n ? {
          name: n.name, date: n.date,
          daysAway: Math.round((new Date(`${n.date}T00:00:00`) - todayDate) / 86400000),
        } : null,
        office: shift.rows[0] ? { start: shift.rows[0].start_time, end: shift.rows[0].end_time } : null,
      },
    };
    cache = { at: Date.now(), key: today, body };
    res.json(body);
  } catch (err) {
    logger.warn({ err: err.message }, '[public] today failed');
    res.status(500).json({ success: false, message: 'Unavailable' });
  }
});

module.exports = router;
