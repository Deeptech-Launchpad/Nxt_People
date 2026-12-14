/**
 * Policy library — policies HR publishes, and who has read and accepted them.
 *
 *   GET   /api/policy-library              published policies + my acceptance (HR: ?all=1 adds drafts/archived)
 *   GET   /api/policy-library/pending      how many required policies I still have to accept
 *   POST  /api/policy-library              HR: create a draft
 *   PATCH /api/policy-library/:id          HR: edit (newVersion:true on a published policy asks everyone again)
 *   POST  /api/policy-library/:id/publish  HR
 *   POST  /api/policy-library/:id/archive  HR
 *   POST  /api/policy-library/:id/accept   me: accept the current version
 *   GET   /api/policy-library/:id/status   HR: who has / hasn't accepted the current version
 *   POST  /api/policy-library/:id/remind   HR: nudge everyone who hasn't
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');

const router = express.Router();
router.use(protect);
const HR = ['admin', 'director', 'hr_admin'];
const bad = (res, message, code = 400) => res.status(code).json({ success: false, message });
const clean = (v, max) => { const t = String(v ?? '').trim(); return t ? t.slice(0, max) : null; };
const isHr = (req) => HR.includes(req.user.role);

const SELECT = `
  SELECT p.id AS "_id", p.title, p.category, p.summary, p.body, p.version, p.requires_ack AS "requiresAck", p.status,
         p.effective_date::text AS "effectiveDate", p.published_at AS "publishedAt", p.updated_at AS "updatedAt",
         a.acknowledged_at AS "acceptedAt", (a.id IS NOT NULL) AS accepted,
         EXISTS (SELECT 1 FROM policy_acks o WHERE o.policy_id = p.id AND o.employee_id = $1 AND o.version < p.version) AS "acceptedOlder"
    FROM policy_docs p
    LEFT JOIN policy_acks a ON a.policy_id = p.id AND a.employee_id = $1 AND a.version = p.version`;

router.get('/', async (req, res) => {
  try {
    const all = isHr(req) && req.query.all === '1';
    const r = await pool.query(`${SELECT} ${all ? "WHERE p.status <> 'archived' OR $2::boolean" : "WHERE p.status = 'published'"} ORDER BY p.category, p.title`, all ? [req.user._id, req.query.archived === '1'] : [req.user._id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.get('/pending', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT p.id AS "_id", p.title FROM policy_docs p
        WHERE p.status = 'published' AND p.requires_ack
          AND NOT EXISTS (SELECT 1 FROM policy_acks a WHERE a.policy_id = p.id AND a.employee_id = $1 AND a.version = p.version)
        ORDER BY p.published_at DESC`, [req.user._id]);
    res.json({ success: true, count: r.rows.length, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.post('/', authorize(...HR), async (req, res) => {
  try {
    const title = clean(req.body?.title, 160), body = clean(req.body?.body, 60000);
    if (!title) return bad(res, 'Give the policy a title');
    if (!body || body.length < 20) return bad(res, 'Write the policy text');
    const r = await pool.query(
      `INSERT INTO policy_docs (title, category, summary, body, requires_ack, effective_date, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [title, clean(req.body?.category, 60) || 'General', clean(req.body?.summary, 300), body,
       req.body?.requiresAck !== false, req.body?.effectiveDate || null, req.user._id]);
    await logAudit(req, { action: 'policy.create', resource: 'policy', resourceId: r.rows[0].id, changes: { title } });
    res.status(201).json({ success: true, data: { _id: r.rows[0].id }, message: 'Draft saved' });
  } catch (err) { serverError(res, err); }
});

router.patch('/:id', authorize(...HR), async (req, res) => {
  try {
    const cur = (await pool.query('SELECT * FROM policy_docs WHERE id=$1', [req.params.id])).rows[0];
    if (!cur) return bad(res, 'Policy not found', 404);
    const b = req.body || {};
    const title = b.title !== undefined ? clean(b.title, 160) : cur.title;
    const text = b.body !== undefined ? clean(b.body, 60000) : cur.body;
    if (!title) return bad(res, 'Give the policy a title');
    if (!text || text.length < 20) return bad(res, 'Write the policy text');
    const bump = cur.status === 'published' && b.newVersion === true;
    await pool.query(
      `UPDATE policy_docs SET title=$2, category=$3, summary=$4, body=$5, requires_ack=$6, effective_date=$7,
              version = version + $8, published_at = CASE WHEN $8 = 1 THEN NOW() ELSE published_at END, updated_at = NOW()
        WHERE id=$1`,
      [cur.id, title, b.category !== undefined ? (clean(b.category, 60) || 'General') : cur.category,
       b.summary !== undefined ? clean(b.summary, 300) : cur.summary, text,
       b.requiresAck !== undefined ? !!b.requiresAck : cur.requires_ack,
       b.effectiveDate !== undefined ? (b.effectiveDate || null) : cur.effective_date, bump ? 1 : 0]);
    await logAudit(req, { action: bump ? 'policy.new_version' : 'policy.update', resource: 'policy', resourceId: cur.id, changes: { title } });
    if (bump) await notifyAll(cur.id, title, `“${title}” was updated — please read and accept the new version.`, req.user._id);
    res.json({ success: true, message: bump ? 'New version published — everyone will be asked to accept it again' : 'Saved' });
  } catch (err) { serverError(res, err); }
});

async function notifyAll(policyId, title, message, exceptId) {
  try {
    await pool.query(
      `INSERT INTO notifications (employee_id, type, title, message, link)
       SELECT e.id, 'policy', 'Policy to accept', $1, '/policy-library?open=' || $2::text
         FROM employees e
        WHERE e.status = 'active' AND e.id <> $3
          AND NOT EXISTS (SELECT 1 FROM policy_acks a JOIN policy_docs p ON p.id = a.policy_id
                           WHERE a.policy_id = $2 AND a.employee_id = e.id AND a.version = p.version)`,
      [message, policyId, exceptId]);
  } catch (e) { /* a notification glitch must not undo the publish */ }
}

router.post('/:id/publish', authorize(...HR), async (req, res) => {
  try {
    const r = await pool.query(
      `UPDATE policy_docs SET status='published', published_at = COALESCE(published_at, NOW()), updated_at = NOW()
        WHERE id=$1 AND status <> 'published' RETURNING id, title, requires_ack`, [req.params.id]);
    if (!r.rows[0]) return bad(res, 'Already published, or not found', 404);
    await logAudit(req, { action: 'policy.publish', resource: 'policy', resourceId: r.rows[0].id, changes: { title: r.rows[0].title } });
    if (r.rows[0].requires_ack) await notifyAll(r.rows[0].id, r.rows[0].title, `“${r.rows[0].title}” is published — please read and accept it.`, req.user._id);
    res.json({ success: true, message: 'Published' });
  } catch (err) { serverError(res, err); }
});

router.post('/:id/archive', authorize(...HR), async (req, res) => {
  try {
    const r = await pool.query(`UPDATE policy_docs SET status='archived', updated_at=NOW() WHERE id=$1 RETURNING title`, [req.params.id]);
    if (!r.rows[0]) return bad(res, 'Policy not found', 404);
    await logAudit(req, { action: 'policy.archive', resource: 'policy', resourceId: req.params.id, changes: { title: r.rows[0].title } });
    res.json({ success: true, message: 'Archived' });
  } catch (err) { serverError(res, err); }
});

router.post('/:id/accept', async (req, res) => {
  try {
    const p = (await pool.query(`SELECT id, version, title FROM policy_docs WHERE id=$1 AND status='published'`, [req.params.id])).rows[0];
    if (!p) return bad(res, 'This policy is not open for acceptance', 404);
    await pool.query(
      `INSERT INTO policy_acks (policy_id, employee_id, version) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [p.id, req.user._id, p.version]);
    await logAudit(req, { action: 'policy.accept', resource: 'policy', resourceId: p.id, changes: { title: p.title, version: p.version } });
    res.json({ success: true, message: 'Thanks — recorded' });
  } catch (err) { serverError(res, err); }
});

router.get('/:id/status', authorize(...HR), async (req, res) => {
  try {
    const p = (await pool.query('SELECT id, title, version FROM policy_docs WHERE id=$1', [req.params.id])).rows[0];
    if (!p) return bad(res, 'Policy not found', 404);
    const r = await pool.query(
      `SELECT e.id AS "_id", e.employee_id AS "employeeId", e.first_name AS "firstName", e.last_name AS "lastName",
              e.department, e.photo_url AS "photoUrl", a.acknowledged_at AS "acceptedAt"
         FROM employees e
         LEFT JOIN policy_acks a ON a.employee_id = e.id AND a.policy_id = $1 AND a.version = $2
        WHERE e.status = 'active'
        ORDER BY (a.id IS NULL) DESC, e.first_name`, [p.id, p.version]);
    const accepted = r.rows.filter(x => x.acceptedAt).length;
    res.json({ success: true, data: { policy: p, accepted, total: r.rows.length, people: r.rows } });
  } catch (err) { serverError(res, err); }
});

router.post('/:id/remind', authorize(...HR), async (req, res) => {
  try {
    const p = (await pool.query(`SELECT id, title FROM policy_docs WHERE id=$1 AND status='published'`, [req.params.id])).rows[0];
    if (!p) return bad(res, 'Publish the policy first', 404);
    const r = await pool.query(
      `INSERT INTO notifications (employee_id, type, title, message, link)
       SELECT e.id, 'policy', 'Reminder: policy to accept', $1, '/policy-library?open=' || $2::text
         FROM employees e JOIN policy_docs d ON d.id = $2
        WHERE e.status = 'active'
          AND NOT EXISTS (SELECT 1 FROM policy_acks a WHERE a.policy_id = d.id AND a.employee_id = e.id AND a.version = d.version)`,
      [`Please read and accept “${p.title}”.`, p.id]);
    await logAudit(req, { action: 'policy.remind', resource: 'policy', resourceId: p.id, changes: { sent: r.rowCount } });
    res.json({ success: true, message: `Reminder sent to ${r.rowCount} ${r.rowCount === 1 ? 'person' : 'people'}` });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
