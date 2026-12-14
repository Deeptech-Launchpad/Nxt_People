/**
 * routes/ux.js — in-app feedback and light usage tracking.
 *
 *   POST /api/ux/feedback        anyone signed in: send feedback from a page
 *   POST /api/ux/events          anyone signed in: a batch of page views / clicks
 *   GET  /api/ux/summary         full access: the insights dashboard data
 *   GET  /api/ux/feedback        full access: feedback list (filterable)
 *   PATCH /api/ux/feedback/:id   full access: mark new / seen / planned / done
 *
 * Pages are stored as route patterns (ids stripped) so "/employees/<uuid>"
 * counts as one page, and nothing typed into forms is ever recorded.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { serverError } = require('../utils/serverError');

router.use(protect);
const ADMIN = ['admin', 'director', 'hr_admin'];

const CATEGORIES = ['confusing', 'slow', 'hard_to_find', 'looks', 'bug', 'idea', 'praise'];
const STATUSES = ['new', 'seen', 'planned', 'done'];

/* "/employees/6abda046-…" → "/employees/:id", query strings dropped. */
const cleanPage = (p) => String(p || '/').split(/[?#]/)[0]
  .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:id')
  .replace(/\/\d+(?=\/|$)/g, '/:n')
  .slice(0, 200) || '/';
const clip = (s, n) => (s == null ? null : String(s).slice(0, n));

router.post('/feedback', async (req, res) => {
  try {
    const b = req.body || {};
    const rating = b.rating == null ? null : Math.round(Number(b.rating));
    if (rating != null && (rating < 1 || rating > 5)) return res.status(400).json({ success: false, message: 'Rating must be 1 to 5' });
    const category = CATEGORIES.includes(b.category) ? b.category : null;
    const message = clip((b.message || '').trim(), 2000);
    if (!rating && !message) return res.status(400).json({ success: false, message: 'Add a rating or a few words' });
    await pool.query(
      `INSERT INTO ux_feedback (employee_id, role, page, page_title, rating, category, message, viewport)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [req.user._id, req.user.role, cleanPage(b.page), clip(b.pageTitle, 200), rating, category, message || null, clip(b.viewport, 20)]
    );
    res.json({ success: true, message: 'Thanks — your feedback reached the team' });
  } catch (err) { serverError(res, err); }
});

router.post('/events', async (req, res) => {
  try {
    const list = Array.isArray(req.body?.events) ? req.body.events.slice(0, 100) : [];
    const rows = list
      .filter(e => ['view', 'click'].includes(e?.type) && e.page)
      .map(e => [req.user._id, req.user.role, e.type, cleanPage(e.page), clip(e.label, 120),
        e.duration == null ? null : Math.max(0, Math.min(3600000, Math.round(Number(e.duration) || 0)))]);
    if (rows.length) {
      const vals = rows.map((_, i) => `($${i * 6 + 1},$${i * 6 + 2},$${i * 6 + 3},$${i * 6 + 4},$${i * 6 + 5},$${i * 6 + 6})`).join(',');
      await pool.query(`INSERT INTO ux_events (employee_id, role, type, page, label, duration_ms) VALUES ${vals}`, rows.flat());
    }
    // keep the table small: drop anything older than 180 days, occasionally
    if (Math.random() < 0.02) pool.query(`DELETE FROM ux_events WHERE created_at < now() - interval '180 days'`).catch(() => {});
    res.json({ success: true, stored: rows.length });
  } catch (err) { serverError(res, err); }
});

router.get('/summary', authorize(...ADMIN), async (req, res) => {
  try {
    const days = Math.min(180, Math.max(1, Number(req.query.days) || 30));
    const since = `now() - interval '${days} days'`;
    const q = (sql, p = []) => pool.query(sql, p).then(r => r.rows);
    const [totals, fbTotals, pages, byRole, clicks, ratingByPage, cats, daily] = await Promise.all([
      q(`SELECT COUNT(*) FILTER (WHERE type='view')::int AS views,
                COUNT(DISTINCT employee_id)::int AS users,
                COUNT(*) FILTER (WHERE type='click')::int AS clicks
           FROM ux_events WHERE created_at > ${since}`),
      q(`SELECT COUNT(*)::int AS total, ROUND(AVG(rating)::numeric, 2) AS avg,
                COUNT(*) FILTER (WHERE status='new')::int AS unread
           FROM ux_feedback WHERE created_at > ${since}`),
      q(`SELECT page, COUNT(*)::int AS views, COUNT(DISTINCT employee_id)::int AS users,
                ROUND(AVG(duration_ms) FILTER (WHERE duration_ms > 0) / 1000.0)::int AS avg_sec
           FROM ux_events WHERE type='view' AND created_at > ${since}
          GROUP BY page ORDER BY views DESC LIMIT 40`),
      q(`SELECT COALESCE(role,'unknown') AS role, COUNT(DISTINCT employee_id)::int AS users, COUNT(*)::int AS views
           FROM ux_events WHERE type='view' AND created_at > ${since} GROUP BY 1 ORDER BY views DESC`),
      q(`SELECT page, label, COUNT(*)::int AS n FROM ux_events
          WHERE type='click' AND label IS NOT NULL AND created_at > ${since}
          GROUP BY page, label ORDER BY n DESC LIMIT 15`),
      q(`SELECT page, COUNT(*)::int AS n, ROUND(AVG(rating)::numeric, 2) AS avg
           FROM ux_feedback WHERE rating IS NOT NULL AND created_at > ${since}
          GROUP BY page ORDER BY avg ASC, n DESC LIMIT 10`),
      q(`SELECT COALESCE(category,'other') AS category, COUNT(*)::int AS n
           FROM ux_feedback WHERE created_at > ${since} GROUP BY 1 ORDER BY n DESC`),
      q(`SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
                COUNT(*) FILTER (WHERE type='view')::int AS views, COUNT(DISTINCT employee_id)::int AS users
           FROM ux_events WHERE created_at > ${since} GROUP BY 1 ORDER BY 1`),
    ]);
    res.json({ success: true, data: { days, totals: totals[0], feedback: fbTotals[0], pages, byRole, clicks, ratingByPage, categories: cats, daily } });
  } catch (err) { serverError(res, err); }
});

router.get('/feedback', authorize(...ADMIN), async (req, res) => {
  try {
    const params = [];
    let where = 'WHERE 1=1';
    if (STATUSES.includes(req.query.status)) { params.push(req.query.status); where += ` AND f.status = $${params.length}`; }
    if (CATEGORIES.includes(req.query.category)) { params.push(req.query.category); where += ` AND f.category = $${params.length}`; }
    if (req.query.page) { params.push(cleanPage(req.query.page)); where += ` AND f.page = $${params.length}`; }
    const r = await pool.query(
      `SELECT f.id AS "_id", f.page, f.page_title AS "pageTitle", f.rating, f.category, f.message, f.status, f.role,
              f.viewport, f.created_at AS "createdAt",
              e.first_name AS "firstName", e.last_name AS "lastName", e.department
         FROM ux_feedback f LEFT JOIN employees e ON e.id = f.employee_id
        ${where} ORDER BY f.created_at DESC LIMIT 300`, params);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.patch('/feedback/:id', authorize(...ADMIN), async (req, res) => {
  try {
    if (!STATUSES.includes(req.body?.status)) return res.status(400).json({ success: false, message: 'Unknown status' });
    await pool.query(`UPDATE ux_feedback SET status = $1 WHERE id = $2`, [req.body.status, req.params.id]);
    res.json({ success: true });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
