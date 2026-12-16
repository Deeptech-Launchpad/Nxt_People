/* Year-end leave (#57): preview and run the carry-forward / lapse that the
 * January cron does, so HR can check it first and re-run it if needed.
 *
 *   GET  /api/leave-year-end/preview?fromYear=YYYY   what would carry over and what would lapse (changes nothing)
 *   POST /api/leave-year-end/run                     {fromYear, confirm:true}  apply it (safe to repeat)
 *
 * The rules themselves are per leave type under Settings → Leave Policy
 * (carry forward on/off and the cap); this screen only runs them. */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { runYearEndRollover } = require('../utils/leaveYearEnd');

const router = express.Router();
router.use(protect, authorize('admin', 'director', 'hr_admin'));

const yearOf = (v) => { const y = Number(v); return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : new Date().getFullYear() - 1; };

router.get('/preview', async (req, res) => {
  try {
    const from = yearOf(req.query.fromYear);
    const r = await runYearEndRollover(pool, { fromYear: from, toYear: from + 1, apply: false });
    const byType = {};
    for (const c of r.carried) (byType[c.typeName] ||= { typeName: c.typeName, carried: 0, carriedDays: 0, lapsed: 0, lapsedDays: 0 }, byType[c.typeName].carried++, byType[c.typeName].carriedDays += c.carried);
    for (const l of r.lapsed) (byType[l.typeName] ||= { typeName: l.typeName, carried: 0, carriedDays: 0, lapsed: 0, lapsedDays: 0 }, byType[l.typeName].lapsed++, byType[l.typeName].lapsedDays += l.lapsed);
    const round = (n) => Math.round(n * 100) / 100;
    res.json({ success: true, data: {
      fromYear: from, toYear: from + 1,
      carriedCount: r.carried.length, lapsedCount: r.lapsed.length,
      byType: Object.values(byType).map(t => ({ ...t, carriedDays: round(t.carriedDays), lapsedDays: round(t.lapsedDays) })),
      sample: { carried: r.carried.slice(0, 15), lapsed: r.lapsed.slice(0, 15) },
    } });
  } catch (err) { serverError(res, err); }
});

router.post('/run', async (req, res) => {
  try {
    if (req.body?.confirm !== true) return res.status(400).json({ success: false, message: 'Confirm to run the year-end.' });
    const from = yearOf(req.body.fromYear);
    // Only a year that has ended can be rolled.
    if (from >= new Date().getFullYear()) return res.status(400).json({ success: false, message: `${from} has not ended yet.` });
    const r = await runYearEndRollover(pool, { fromYear: from, toYear: from + 1, apply: true });
    await logAudit(req, { action: 'UPDATE', resource: 'Leave year-end', resourceId: `${from}`,
      changes: { summary: `year-end ${from} → ${from + 1}: ${r.carried.length} carried, ${r.lapsed.length} lapsed`, fields: [{ field: 'carried', from: null, to: r.carried.length }, { field: 'lapsed', from: null, to: r.lapsed.length }] } });
    res.json({ success: true, message: `Done. ${r.carried.length} balance${r.carried.length === 1 ? '' : 's'} carried forward, ${r.lapsed.length} lapsed.` });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
