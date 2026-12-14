/**
 * Perks & benefits — what the company offers, and requests to use them.
 *   GET   /api/perks                       catalogue + my request (HR: ?all=1 includes inactive)
 *   POST  /api/perks                       HR: create
 *   PATCH /api/perks/:id                   HR: edit / deactivate
 *   POST  /api/perks/:id/request           me: {note?}   (no-approval perks are approved straight away)
 *   GET   /api/perks/requests              HR: everyone's requests (?status=)
 *   PATCH /api/perks/requests/:id          HR: {status: approved|rejected|fulfilled, note?}
 *   POST  /api/perks/requests/:id/withdraw me: withdraw an open request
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

router.get('/', async (req, res) => {
  try {
    const all = HR.includes(req.user.role) && req.query.all === '1';
    const r = await pool.query(
      `SELECT p.id AS "_id", p.title, p.category, p.partner, p.description, p.how_to AS "howTo", p.needs_approval AS "needsApproval",
              p.valid_till::text AS "validTill", p.active,
              q.id AS "requestId", q.status AS "myStatus", q.decision_note AS "decisionNote"
         FROM perks p
         LEFT JOIN LATERAL (SELECT id, status, decision_note FROM perk_requests
                             WHERE perk_id = p.id AND employee_id = $1 ORDER BY created_at DESC LIMIT 1) q ON TRUE
        WHERE ${all ? 'TRUE' : '(p.active AND (p.valid_till IS NULL OR p.valid_till >= CURRENT_DATE))'}
        ORDER BY p.category, p.title`, [req.user._id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.post('/', authorize(...HR), async (req, res) => {
  try {
    const title = clean(req.body?.title, 160);
    if (!title) return bad(res, 'Give the perk a title');
    const r = await pool.query(
      `INSERT INTO perks (title, category, partner, description, how_to, needs_approval, valid_till, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [title, clean(req.body?.category, 60) || 'General', clean(req.body?.partner, 120), clean(req.body?.description, 2000), clean(req.body?.howTo, 2000),
       req.body?.needsApproval !== false, req.body?.validTill || null, req.user._id]);
    await logAudit(req, { action: 'perk.create', resource: 'perk', resourceId: r.rows[0].id, changes: { title } });
    res.status(201).json({ success: true, data: { _id: r.rows[0].id }, message: 'Perk added' });
  } catch (err) { serverError(res, err); }
});

router.patch('/:id', authorize(...HR), async (req, res) => {
  try {
    const cur = (await pool.query('SELECT * FROM perks WHERE id=$1', [req.params.id])).rows[0];
    if (!cur) return bad(res, 'Perk not found', 404);
    const b = req.body || {};
    const title = b.title !== undefined ? clean(b.title, 160) : cur.title;
    if (!title) return bad(res, 'Give the perk a title');
    await pool.query(
      `UPDATE perks SET title=$2, category=$3, partner=$4, description=$5, how_to=$6, needs_approval=$7, valid_till=$8, active=$9 WHERE id=$1`,
      [cur.id, title, b.category !== undefined ? (clean(b.category, 60) || 'General') : cur.category,
       b.partner !== undefined ? clean(b.partner, 120) : cur.partner, b.description !== undefined ? clean(b.description, 2000) : cur.description,
       b.howTo !== undefined ? clean(b.howTo, 2000) : cur.how_to, b.needsApproval !== undefined ? !!b.needsApproval : cur.needs_approval,
       b.validTill !== undefined ? (b.validTill || null) : cur.valid_till, b.active !== undefined ? !!b.active : cur.active]);
    await logAudit(req, { action: 'perk.update', resource: 'perk', resourceId: cur.id, changes: { title } });
    res.json({ success: true, message: 'Saved' });
  } catch (err) { serverError(res, err); }
});

router.post('/:id/request', async (req, res) => {
  try {
    const p = (await pool.query(`SELECT id, title, needs_approval FROM perks WHERE id=$1 AND active AND (valid_till IS NULL OR valid_till >= CURRENT_DATE)`, [req.params.id])).rows[0];
    if (!p) return bad(res, 'This perk is not available', 404);
    try {
      await pool.query(
        `INSERT INTO perk_requests (perk_id, employee_id, note, status) VALUES ($1,$2,$3,$4)`,
        [p.id, req.user._id, clean(req.body?.note, 500), p.needs_approval ? 'requested' : 'approved']);
    } catch (e) { if (e.code === '23505') return bad(res, 'You already have this one', 409); throw e; }
    res.status(201).json({ success: true, message: p.needs_approval ? 'Request sent to HR' : 'Done — it’s yours. See “How to use” on the card.' });
  } catch (err) { serverError(res, err); }
});

router.get('/requests', authorize(...HR), async (req, res) => {
  try {
    const status = ['requested', 'approved', 'rejected', 'fulfilled'].includes(req.query.status) ? req.query.status : null;
    const r = await pool.query(
      `SELECT q.id AS "_id", q.status, q.note, q.decision_note AS "decisionNote", q.created_at AS "createdAt", q.decided_at AS "decidedAt",
              p.title AS "perkTitle", p.category,
              json_build_object('firstName', e.first_name, 'lastName', e.last_name, 'department', e.department, 'photoUrl', e.photo_url) AS employee
         FROM perk_requests q JOIN perks p ON p.id = q.perk_id JOIN employees e ON e.id = q.employee_id
        WHERE ($1::text IS NULL OR q.status = $1) ORDER BY (q.status = 'requested') DESC, q.created_at DESC LIMIT 300`, [status]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.patch('/requests/:id', authorize(...HR), async (req, res) => {
  try {
    const status = String(req.body?.status || '');
    if (!['approved', 'rejected', 'fulfilled'].includes(status)) return bad(res, 'Choose approve, reject or fulfilled');
    const note = clean(req.body?.note, 500);
    if (status === 'rejected' && !note) return bad(res, 'Tell them why');
    const r = await pool.query(
      `UPDATE perk_requests SET status=$2, decision_note=COALESCE($3, decision_note), decided_by=$4, decided_at=NOW() WHERE id=$1 RETURNING employee_id, perk_id`,
      [req.params.id, status, note, req.user._id]);
    if (!r.rows[0]) return bad(res, 'Request not found', 404);
    const perk = (await pool.query('SELECT title FROM perks WHERE id=$1', [r.rows[0].perk_id])).rows[0];
    try {
      await pool.query(`INSERT INTO notifications (employee_id, type, title, message, link) VALUES ($1,'perk','Perk request update',$2,'/more-services/perks')`,
        [r.rows[0].employee_id, `Your request for “${perk?.title}” was ${status}${note ? ` — ${note}` : ''}.`]);
    } catch (e) { /* best-effort */ }
    await logAudit(req, { action: `perk.request.${status}`, resource: 'perk_request', resourceId: req.params.id, changes: { status } });
    res.json({ success: true, message: `Marked ${status}` });
  } catch (err) { serverError(res, err); }
});

router.post('/requests/:id/withdraw', async (req, res) => {
  try {
    const r = await pool.query(`DELETE FROM perk_requests WHERE id=$1 AND employee_id=$2 AND status='requested'`, [req.params.id, req.user._id]);
    if (!r.rowCount) return bad(res, 'Only an open request can be withdrawn', 404);
    res.json({ success: true, message: 'Request withdrawn' });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
