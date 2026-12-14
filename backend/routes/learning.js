/**
 * Learning — a course catalogue, assignments and progress.
 *   GET   /api/learning/courses                catalogue + my enrolment (HR: ?all=1 includes inactive)
 *   GET   /api/learning/mine                   my enrolments
 *   POST  /api/learning/courses                HR: create
 *   PATCH /api/learning/courses/:id            HR: edit / deactivate
 *   POST  /api/learning/courses/:id/enroll     me: join a course
 *   POST  /api/learning/courses/:id/assign     HR: {employeeIds[] | all:true, dueDate?}
 *   GET   /api/learning/courses/:id/people     HR: who is where
 *   PATCH /api/learning/enrollments/:id        me: {progress, rating?}  (100 = completed)
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');

const router = express.Router();
router.use(protect);
const HR = ['admin', 'director', 'hr_admin'];
const bad = (res, m, c = 400) => res.status(c).json({ success: false, message: m });
const clean = (v, max) => { const t = String(v ?? '').trim(); return t ? t.slice(0, max) : null; };
const goodUrl = (u) => !u || /^https?:\/\//i.test(u);

const SELECT = `
  SELECT c.id AS "_id", c.title, c.provider, c.category, c.description, c.url, c.duration_hours::float AS "durationHours",
         c.mandatory, c.active,
         en.id AS "enrollmentId", en.status AS "myStatus", en.progress AS "myProgress", en.due_date::text AS "dueDate",
         en.completed_at AS "completedAt", en.rating AS "myRating",
         (SELECT COUNT(*)::int FROM course_enrollments x WHERE x.course_id = c.id) AS enrolled,
         (SELECT COUNT(*)::int FROM course_enrollments x WHERE x.course_id = c.id AND x.status = 'completed') AS completed
    FROM courses c
    LEFT JOIN course_enrollments en ON en.course_id = c.id AND en.employee_id = $1`;

router.get('/courses', async (req, res) => {
  try {
    const all = HR.includes(req.user.role) && req.query.all === '1';
    const r = await pool.query(`${SELECT} ${all ? '' : 'WHERE c.active'} ORDER BY c.mandatory DESC, c.category, c.title`, [req.user._id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.get('/mine', async (req, res) => {
  try {
    const r = await pool.query(`${SELECT} WHERE en.id IS NOT NULL ORDER BY (en.status = 'completed'), en.due_date NULLS LAST, c.title`, [req.user._id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.post('/courses', authorize(...HR), async (req, res) => {
  try {
    const title = clean(req.body?.title, 160);
    if (!title) return bad(res, 'Give the course a title');
    const url = clean(req.body?.url, 500);
    if (!goodUrl(url)) return bad(res, 'The link must start with http:// or https://');
    const hours = req.body?.durationHours === '' || req.body?.durationHours == null ? null : Number(req.body.durationHours);
    if (hours != null && (!Number.isFinite(hours) || hours < 0 || hours > 1000)) return bad(res, 'Duration looks wrong');
    const r = await pool.query(
      `INSERT INTO courses (title, provider, category, description, url, duration_hours, mandatory, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [title, clean(req.body?.provider, 120), clean(req.body?.category, 60) || 'General', clean(req.body?.description, 2000), url, hours, !!req.body?.mandatory, req.user._id]);
    await logAudit(req, { action: 'course.create', resource: 'course', resourceId: r.rows[0].id, changes: { title } });
    res.status(201).json({ success: true, data: { _id: r.rows[0].id }, message: 'Course added' });
  } catch (err) { serverError(res, err); }
});

router.patch('/courses/:id', authorize(...HR), async (req, res) => {
  try {
    const cur = (await pool.query('SELECT * FROM courses WHERE id=$1', [req.params.id])).rows[0];
    if (!cur) return bad(res, 'Course not found', 404);
    const b = req.body || {};
    const url = b.url !== undefined ? clean(b.url, 500) : cur.url;
    if (!goodUrl(url)) return bad(res, 'The link must start with http:// or https://');
    const title = b.title !== undefined ? clean(b.title, 160) : cur.title;
    if (!title) return bad(res, 'Give the course a title');
    const hours = b.durationHours !== undefined ? (b.durationHours === '' || b.durationHours == null ? null : Number(b.durationHours)) : cur.duration_hours;
    await pool.query(
      `UPDATE courses SET title=$2, provider=$3, category=$4, description=$5, url=$6, duration_hours=$7, mandatory=$8, active=$9 WHERE id=$1`,
      [cur.id, title, b.provider !== undefined ? clean(b.provider, 120) : cur.provider, b.category !== undefined ? (clean(b.category, 60) || 'General') : cur.category,
       b.description !== undefined ? clean(b.description, 2000) : cur.description, url, hours,
       b.mandatory !== undefined ? !!b.mandatory : cur.mandatory, b.active !== undefined ? !!b.active : cur.active]);
    await logAudit(req, { action: 'course.update', resource: 'course', resourceId: cur.id, changes: { title } });
    res.json({ success: true, message: 'Saved' });
  } catch (err) { serverError(res, err); }
});

router.post('/courses/:id/enroll', async (req, res) => {
  try {
    const c = (await pool.query('SELECT id, title FROM courses WHERE id=$1 AND active', [req.params.id])).rows[0];
    if (!c) return bad(res, 'Course not found', 404);
    const r = await pool.query(
      `INSERT INTO course_enrollments (course_id, employee_id, self_enrolled) VALUES ($1,$2,TRUE) ON CONFLICT DO NOTHING RETURNING id`, [c.id, req.user._id]);
    res.status(r.rowCount ? 201 : 200).json({ success: true, message: r.rowCount ? `You’re in — “${c.title}” is on your list` : 'You’re already on this course' });
  } catch (err) { serverError(res, err); }
});

router.post('/courses/:id/assign', authorize(...HR), async (req, res) => {
  try {
    const c = (await pool.query('SELECT id, title FROM courses WHERE id=$1 AND active', [req.params.id])).rows[0];
    if (!c) return bad(res, 'Course not found', 404);
    const due = req.body?.dueDate || null;
    if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return bad(res, 'Due date looks wrong');
    const ids = Array.isArray(req.body?.employeeIds) ? req.body.employeeIds.filter(Boolean) : [];
    if (!req.body?.all && !ids.length) return bad(res, 'Choose who to assign this to');
    const r = await pool.query(
      `INSERT INTO course_enrollments (course_id, employee_id, due_date, assigned_by)
       SELECT $1, e.id, $2::date, $3 FROM employees e
        WHERE e.status = 'active' AND ($4::boolean OR e.id = ANY($5::uuid[]))
       ON CONFLICT (course_id, employee_id) DO NOTHING
       RETURNING employee_id`, [c.id, due, req.user._id, !!req.body?.all, ids]);
    const who = r.rows.map(x => x.employee_id);
    if (who.length) {
      try {
        await pool.query(
          `INSERT INTO notifications (employee_id, type, title, message, link)
           SELECT x, 'learning', 'New course assigned', $2, '/more-services/learning' FROM unnest($1::uuid[]) x`,
          [who, `“${c.title}” was assigned to you${due ? ` — due ${due}` : ''}.`]);
      } catch (e) { /* notification is best-effort */ }
    }
    await logAudit(req, { action: 'course.assign', resource: 'course', resourceId: c.id, changes: { title: c.title, assigned: who.length } });
    res.json({ success: true, message: who.length ? `Assigned to ${who.length} ${who.length === 1 ? 'person' : 'people'}` : 'Everyone you chose was already on this course' });
  } catch (err) { serverError(res, err); }
});

router.get('/courses/:id/people', authorize(...HR), async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT en.id AS "_id", en.status, en.progress, en.due_date::text AS "dueDate", en.completed_at AS "completedAt",
              e.first_name AS "firstName", e.last_name AS "lastName", e.department, e.photo_url AS "photoUrl"
         FROM course_enrollments en JOIN employees e ON e.id = en.employee_id
        WHERE en.course_id = $1 ORDER BY (en.status = 'completed'), e.first_name`, [req.params.id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.patch('/enrollments/:id', async (req, res) => {
  try {
    const en = (await pool.query('SELECT * FROM course_enrollments WHERE id=$1 AND employee_id=$2', [req.params.id, req.user._id])).rows[0];
    if (!en) return bad(res, 'Not found', 404);
    const progress = req.body?.progress === undefined ? en.progress : Math.round(Number(req.body.progress));
    if (!Number.isFinite(progress) || progress < 0 || progress > 100) return bad(res, 'Progress must be 0–100');
    const rating = req.body?.rating == null ? en.rating : Math.round(Number(req.body.rating));
    if (rating != null && (rating < 1 || rating > 5)) return bad(res, 'Rating must be 1–5');
    const status = progress >= 100 ? 'completed' : progress > 0 ? 'in_progress' : 'assigned';
    await pool.query(
      `UPDATE course_enrollments SET progress=$2, status=$3, rating=$4,
              completed_at = CASE WHEN $3='completed' THEN COALESCE(completed_at, NOW()) ELSE NULL END WHERE id=$1`,
      [en.id, progress, status, rating]);
    res.json({ success: true, message: status === 'completed' ? 'Course completed — well done!' : 'Progress saved' });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
