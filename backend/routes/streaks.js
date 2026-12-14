/* On-time streak and badges (#43).
 *
 *   GET /api/attendance-streak     { current, best, next, badges }
 *
 * A streak is the number of working days in a row, counting back from today,
 * on which the person checked in on time. Days the office is closed and days
 * on approved leave are skipped (they neither add to nor break it); a late
 * check-in, an absence or a missing day ends it. Today does not count against
 * you until you have checked in. Read-only, personal, nothing is stored. */
const express = require('express');
const pool = require('../db');
const { protect } = require('../middleware/auth');
const { ruleMatchesDate, holidayClosesOffice } = require('../utils/workingDays');
const { serverError } = require('../utils/serverError');
const { DEFAULT_TZ } = require('../utils/timezone');

const router = express.Router();
router.use(protect);

const MILESTONES = [5, 10, 20, 50, 100];
const SPAN = 180;
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

router.get('/', async (req, res) => {
  try {
    const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: DEFAULT_TZ });
    const start = new Date(`${todayStr}T00:00:00`); start.setDate(start.getDate() - SPAN);
    const from = ymd(start);
    const [att, hol, rules, lv] = await Promise.all([
      pool.query(`SELECT date::text AS d, status, check_in FROM attendance WHERE employee_id=$1 AND date >= $2::date`, [req.user._id, from]),
      pool.query(`SELECT date::text AS d, type FROM holidays WHERE date >= $1::date`, [from]),
      pool.query(`SELECT days_of_week, weeks_of_month, interval_weeks, start_date, end_type, end_date, end_count, is_active FROM weekend_rules WHERE is_active = TRUE`),
      pool.query(`SELECT start_date::text AS s, end_date::text AS e FROM leaves WHERE employee_id=$1 AND status='approved' AND is_half_day IS NOT TRUE AND end_date >= $2::date`, [req.user._id, from]),
    ]);
    const A = new Map(att.rows.map(r => [r.d, r]));
    const H = new Map(hol.rows.map(r => [r.d, r.type]));
    const onLeave = (d) => lv.rows.some(l => l.s <= d && d <= l.e);
    const skip = (d, date) => {
      const t = H.get(d);
      if (holidayClosesOffice(t)) return true;
      if (t !== 'working_day' && rules.rows.some(rule => ruleMatchesDate(rule, date))) return true;
      return onLeave(d);
    };

    let current = 0, best = 0, run = 0, broken = false;
    for (let i = 0; i <= SPAN; i++) {
      const date = new Date(`${todayStr}T00:00:00`); date.setDate(date.getDate() - i);
      const d = ymd(date);
      if (skip(d, date)) continue;
      const row = A.get(d);
      if (i === 0 && !row?.check_in) continue;                       // today, not in yet
      const onTime = row && row.check_in && row.status === 'present';
      if (onTime) { run += 1; if (!broken) current = run; best = Math.max(best, run); }
      else { broken = true; run = 0; }
    }
    const next = MILESTONES.find(m => m > current) || null;
    res.json({ success: true, data: { current, best, next, toNext: next ? next - current : null, badges: MILESTONES.filter(m => best >= m) } });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
