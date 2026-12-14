/**
 * Confidential cases — workplace grievances, harassment complaints, and
 * personal-data requests.
 *
 *   GET   /api/cases/mine         my cases
 *   POST  /api/cases              raise one: {kind, subject, body}
 *   GET   /api/cases              HR: everything (?status=&kind=)
 *   GET   /api/cases/:id          the case + its thread (owner or HR)
 *   POST  /api/cases/:id/notes    reply: {body, internal?}  (internal = HR only)
 *   PATCH /api/cases/:id          HR: {status, resolution}
 *
 * Only the person who raised a case and HR can ever see it. A manager cannot.
 * Internal notes are never returned to the person who raised the case.
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { isFullAccess } = require('../utils/roles');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');

const router = express.Router();
router.use(protect);

const HR = ['admin', 'director', 'hr_admin'];
const KINDS = ['grievance', 'harassment', 'data_access', 'data_correction', 'data_erasure'];
const STATUSES = ['open', 'in_review', 'resolved', 'closed'];
// A person asking about their own data gets an answer within this many days.
const DATA_REQUEST_DAYS = 30;
const bad = (res, message, code = 400) => res.status(code).json({ success: false, message });
const clean = (v, max) => { const t = String(v ?? '').trim(); return t ? t.slice(0, max) : null; };

const CASE_SELECT = `
  SELECT c.id AS "_id", c.case_no AS "caseNo", c.kind, c.subject, c.body, c.status, c.due_date::text AS "dueDate",
         c.resolution, c.resolved_at AS "resolvedAt", c.created_at AS "createdAt", c.updated_at AS "updatedAt",
         json_build_object('_id', e.id, 'employeeId', e.employee_id, 'firstName', e.first_name, 'lastName', e.last_name,
           'department', e.department, 'designation', e.designation, 'photoUrl', e.photo_url) AS employee
    FROM hr_cases c JOIN employees e ON e.id = c.employee_id`;

router.get('/mine', async (req, res) => {
  try { res.json({ success: true, data: (await pool.query(`${CASE_SELECT} WHERE c.employee_id=$1 ORDER BY c.created_at DESC`, [req.user._id])).rows }); }
  catch (err) { serverError(res, err); }
});

router.post('/', async (req, res) => {
  try {
    const kind = String(req.body?.kind || '');
    const subject = clean(req.body?.subject, 160), body = clean(req.body?.body, 4000);
    if (!KINDS.includes(kind)) return bad(res, 'Choose what this is about');
    if (!subject) return bad(res, 'Add a short title');
    if (!body || body.length < 10) return bad(res, 'Tell us a little more so we can help');
    const due = kind.startsWith('data_') ? `(CURRENT_DATE + ${DATA_REQUEST_DAYS})` : 'NULL';
    const r = await pool.query(
      `INSERT INTO hr_cases (kind,employee_id,subject,body,due_date) VALUES ($1,$2,$3,$4,${due}) RETURNING id AS "_id", case_no AS "caseNo"`,
      [kind, req.user._id, subject, body]);
    await logAudit(req, { action: 'CREATE', resource: 'HR case', resourceId: r.rows[0]._id, changes: { kind } });
    res.status(201).json({ success: true, data: r.rows[0],
      message: kind.startsWith('data_') ? `Request received. You’ll get an answer within ${DATA_REQUEST_DAYS} days.` : 'Received. Only HR can see this, and we will reply here.' });
  } catch (err) { serverError(res, err); }
});

router.get('/', authorize(...HR), async (req, res) => {
  try {
    const where = [], params = [];
    if (STATUSES.includes(req.query.status)) { params.push(req.query.status); where.push(`c.status=$${params.length}`); }
    if (KINDS.includes(req.query.kind)) { params.push(req.query.kind); where.push(`c.kind=$${params.length}`); }
    const r = await pool.query(`${CASE_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY (c.status IN ('open','in_review')) DESC, c.due_date NULLS LAST, c.created_at DESC`, params);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

async function loadFor(req, id) {
  const c = (await pool.query(`${CASE_SELECT} WHERE c.id=$1`, [id])).rows[0];
  if (!c) return { code: 404 };
  const hr = isFullAccess(req.user.role);
  if (!hr && String(c.employee._id) !== String(req.user._id)) return { code: 404 }; // never confirm it exists
  return { c, hr };
}

router.get('/:id', async (req, res) => {
  try {
    const { c, hr, code } = await loadFor(req, req.params.id);
    if (code) return bad(res, 'Case not found', 404);
    const notes = (await pool.query(
      `SELECT n.id AS "_id", n.body, n.internal, n.created_at AS "createdAt", (n.author_id = c.employee_id) AS "fromEmployee",
              CASE WHEN a.id IS NULL THEN NULL ELSE json_build_object('firstName', a.first_name, 'lastName', a.last_name) END AS author
         FROM hr_case_notes n JOIN hr_cases c ON c.id=n.case_id LEFT JOIN employees a ON a.id=n.author_id
        WHERE n.case_id=$1 ${hr ? '' : 'AND n.internal = FALSE'} ORDER BY n.created_at`, [c._id])).rows;
    res.json({ success: true, data: { ...c, notes, canManage: hr } });
  } catch (err) { if (err.code === '22P02') return bad(res, 'Case not found', 404); serverError(res, err); }
});

router.post('/:id/notes', async (req, res) => {
  try {
    const { c, hr, code } = await loadFor(req, req.params.id);
    if (code) return bad(res, 'Case not found', 404);
    const body = clean(req.body?.body, 3000);
    if (!body) return bad(res, 'Write a message first');
    if (c.status === 'closed') return bad(res, 'This case is closed', 409);
    const internal = hr && req.body?.internal === true;
    await pool.query(`INSERT INTO hr_case_notes (case_id,author_id,body,internal) VALUES ($1,$2,$3,$4)`, [c._id, req.user._id, body, internal]);
    // An employee replying to a resolved case reopens it; HR replying to a new case starts the review.
    if (!hr && c.status === 'resolved') await pool.query(`UPDATE hr_cases SET status='in_review', resolved_at=NULL, updated_at=NOW() WHERE id=$1`, [c._id]);
    else if (hr && !internal && c.status === 'open') await pool.query(`UPDATE hr_cases SET status='in_review', updated_at=NOW() WHERE id=$1`, [c._id]);
    else await pool.query(`UPDATE hr_cases SET updated_at=NOW() WHERE id=$1`, [c._id]);
    res.status(201).json({ success: true, message: internal ? 'Internal note saved' : 'Reply sent' });
  } catch (err) { serverError(res, err); }
});

router.patch('/:id', authorize(...HR), async (req, res) => {
  try {
    const status = req.body?.status;
    if (status && !STATUSES.includes(status)) return bad(res, 'Invalid status');
    const resolution = req.body?.resolution === undefined ? undefined : clean(req.body.resolution, 3000);
    const cur = (await pool.query(`SELECT id, status, resolution FROM hr_cases WHERE id=$1`, [req.params.id])).rows[0];
    if (!cur) return bad(res, 'Case not found', 404);
    const next = status || cur.status;
    if ((next === 'resolved' || next === 'closed') && !(resolution ?? cur.resolution)) return bad(res, 'Write the outcome so the person knows what was done');
    await pool.query(
      `UPDATE hr_cases SET status=$1, resolution=COALESCE($2,resolution),
         resolved_at=CASE WHEN $1 IN ('resolved','closed') THEN COALESCE(resolved_at,NOW()) ELSE NULL END,
         resolved_by=CASE WHEN $1 IN ('resolved','closed') THEN $3::uuid ELSE NULL END, updated_at=NOW() WHERE id=$4`,
      [next, resolution ?? null, req.user._id, req.params.id]);
    await logAudit(req, { action: 'UPDATE', resource: 'HR case', resourceId: req.params.id, changes: { status: next } });
    res.json({ success: true, message: 'Case updated' });
  } catch (err) { if (err.code === '22P02') return bad(res, 'Case not found', 404); serverError(res, err); }
});

module.exports = router;
