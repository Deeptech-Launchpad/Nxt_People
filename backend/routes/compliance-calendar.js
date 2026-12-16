/* Compliance / due-date calendar (plan #97, #107). HR only.
 *
 *   GET  /api/compliance-calendar?days=      upcoming and overdue items, with done / overdue / soon status
 *   GET  /api/compliance-calendar/obligations   the editable list
 *   PUT  /api/compliance-calendar/obligations/:key   {enabled, dueDay, dueDates, note}
 *   POST /api/compliance-calendar/done        {key, period, reference?, note?}  mark filed / paid
 *   DELETE /api/compliance-calendar/done      {key, period}                      undo
 *
 * The due dates are the usual Indian statutory ones, seeded as editable
 * defaults. They are guidance, not legal advice — rules differ by state and
 * company size, so HR can change any date and the accountant should confirm. */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { DEFAULT_TZ } = require('../utils/timezone');

const router = express.Router();
router.use(protect, authorize('admin', 'director', 'hr_admin'));

const bad = (res, m, c = 400) => res.status(c).json({ success: false, message: m });
const pad = (n) => String(n).padStart(2, '0');
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: DEFAULT_TZ });
const MMDD = /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const diffDays = (a, b) => Math.round((new Date(`${a}T00:00:00Z`) - new Date(`${b}T00:00:00Z`)) / 864e5);
const QTR = { '07': 'April – June', '10': 'July – September', '01': 'October – December', '05': 'January – March' };

function occurrences(ob, now) {
  const [y, m] = [+now.slice(0, 4), +now.slice(5, 7)];
  const out = [];
  if (ob.frequency === 'monthly') {
    // work month w is due in month w+1; look 4 months back to 1 ahead
    for (let k = -4; k <= 1; k++) {
      const d = new Date(Date.UTC(y, m - 1 + k, 1));
      const wy = d.getUTCFullYear(), wm = d.getUTCMonth() + 1;
      const due = new Date(Date.UTC(wy, wm, ob.due_day || 7));
      out.push({ period: `${wy}-${pad(wm)}`, date: `${due.getUTCFullYear()}-${pad(due.getUTCMonth() + 1)}-${pad(due.getUTCDate())}`, detail: `For ${MONTHS[wm - 1]} ${wy}` });
    }
  } else {
    const list = Array.isArray(ob.due_dates) ? ob.due_dates : [];
    for (const yy of [y - 1, y, y + 1]) {
      list.forEach((md, i) => {
        if (!MMDD.test(md)) return;
        out.push({
          period: ob.frequency === 'quarterly' ? `${yy}-Q${i + 1}` : String(yy),
          date: `${yy}-${md}`,
          detail: ob.frequency === 'quarterly' ? (QTR[md.slice(0, 2)] ? `Quarter: ${QTR[md.slice(0, 2)]}` : 'Quarterly return') : '',
        });
      });
    }
  }
  return out;
}

async function build(horizonDays) {
  const horizon = Math.min(365, Math.max(7, Number(horizonDays) || 120));
  const now = today();
  const obs = (await pool.query(`SELECT * FROM compliance_obligations WHERE enabled ORDER BY sort_order, name`)).rows;
  const filed = (await pool.query(
    `SELECT f.obligation_key AS key, f.period, f.done_at AS "doneAt", f.reference, f.note,
            (SELECT first_name || ' ' || COALESCE(last_name,'') FROM employees e WHERE e.id = f.done_by) AS "doneBy"
       FROM compliance_filings f`)).rows;
  const fmap = new Map(filed.map(f => [`${f.key}|${f.period}`, f]));
  const items = [];
  for (const ob of obs) {
    for (const o of occurrences(ob, now)) {
      const left = diffDays(o.date, now);
      if (left > horizon || left < -45) continue;
      const f = fmap.get(`${ob.key}|${o.period}`);
      items.push({
        key: ob.key, name: ob.name, category: ob.category, note: ob.note, period: o.period, detail: o.detail,
        date: o.date, daysLeft: left,
        status: f ? 'done' : left < 0 ? 'overdue' : left <= 7 ? 'soon' : 'upcoming',
        done: f ? { at: f.doneAt, by: f.doneBy, reference: f.reference, note: f.note } : null,
      });
    }
  }
  items.sort((a, b) => a.date.localeCompare(b.date));
  const counts = { overdue: 0, soon: 0, upcoming: 0, done: 0 };
  items.forEach(i => { counts[i.status] += 1; });
  return { today: now, counts, items };
}

router.get('/', async (req, res) => {
  try {
    res.json({ success: true, data: await build(req.query.days) });
  } catch (err) { serverError(res, err); }
});

router.get('/obligations', async (req, res) => {
  try {
    const r = await pool.query(`SELECT key, name, category, frequency, due_day AS "dueDay", due_dates AS "dueDates", enabled, note FROM compliance_obligations ORDER BY sort_order, name`);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.put('/obligations/:key', async (req, res) => {
  try {
    const ob = (await pool.query(`SELECT * FROM compliance_obligations WHERE key = $1`, [req.params.key])).rows[0];
    if (!ob) return bad(res, 'Not found', 404);
    const b = req.body || {};
    let dueDay = ob.due_day, dueDates = ob.due_dates;
    if (ob.frequency === 'monthly' && b.dueDay != null) {
      dueDay = Number(b.dueDay);
      if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) return bad(res, 'Pick a day between 1 and 28.');
    }
    if (ob.frequency !== 'monthly' && Array.isArray(b.dueDates)) {
      dueDates = b.dueDates.map(String);
      if (!dueDates.length || dueDates.length > 4 || dueDates.some(d => !MMDD.test(d))) return bad(res, 'Dates must look like 07-31 (month-day).');
      if (ob.frequency === 'yearly' && dueDates.length !== 1) return bad(res, 'A yearly item has one date.');
      if (ob.frequency === 'quarterly' && dueDates.length !== 4) return bad(res, 'A quarterly item needs four dates.');
    }
    const enabled = b.enabled == null ? ob.enabled : !!b.enabled;
    const note = b.note == null ? ob.note : String(b.note).slice(0, 400);
    await pool.query(`UPDATE compliance_obligations SET enabled=$1, due_day=$2, due_dates=$3::jsonb, note=$4, updated_by=$5, updated_at=NOW() WHERE key=$6`,
      [enabled, dueDay, dueDates == null ? null : JSON.stringify(dueDates), note, req.user._id, ob.key]);
    await logAudit(req, { action: 'UPDATE', resource: 'Compliance calendar', resourceId: ob.key,
      changes: { summary: `${ob.name} schedule`, fields: [{ field: 'enabled', from: ob.enabled, to: enabled }, { field: 'dueDay', from: ob.due_day, to: dueDay }, { field: 'dueDates', from: JSON.stringify(ob.due_dates), to: JSON.stringify(dueDates) }] } });
    res.json({ success: true, message: 'Saved' });
  } catch (err) { serverError(res, err); }
});

router.post('/done', async (req, res) => {
  try {
    const { key, period, reference, note } = req.body || {};
    if (!key || !period) return bad(res, 'key and period required');
    if (!(await pool.query(`SELECT 1 FROM compliance_obligations WHERE key=$1`, [key])).rowCount) return bad(res, 'Not found', 404);
    await pool.query(
      `INSERT INTO compliance_filings (obligation_key, period, done_by, reference, note) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (obligation_key, period) DO UPDATE SET done_by=$3, done_at=NOW(), reference=$4, note=$5`,
      [key, String(period).slice(0, 12), req.user._id, String(reference || '').slice(0, 120) || null, String(note || '').slice(0, 400) || null]);
    await logAudit(req, { action: 'UPDATE', resource: 'Compliance filing', resourceId: `${key}:${period}`, changes: { summary: 'marked done', fields: [{ field: 'status', from: 'open', to: 'done' }] } });
    res.json({ success: true, message: 'Marked as done' });
  } catch (err) { serverError(res, err); }
});

router.delete('/done', async (req, res) => {
  try {
    const { key, period } = req.body || {};
    await pool.query(`DELETE FROM compliance_filings WHERE obligation_key=$1 AND period=$2`, [key, period]);
    await logAudit(req, { action: 'UPDATE', resource: 'Compliance filing', resourceId: `${key}:${period}`, changes: { summary: 'marked not done', fields: [{ field: 'status', from: 'done', to: 'open' }] } });
    res.json({ success: true, message: 'Marked as not done' });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
module.exports.build = build;
