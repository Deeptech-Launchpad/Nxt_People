const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { audit } = require('../middleware/audit');
const { serverError } = require('../utils/serverError');

router.use(protect);

const ADMINS = ['admin', 'director', 'hr_admin'];
const CATEGORIES = new Set(['it', 'hr', 'payroll', 'facilities', 'other']);
const PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);
const STATUSES = new Set(['open', 'in_progress', 'resolved', 'closed']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const columns = `t.id AS "_id", t.category, t.subject, t.description,
  t.priority, t.status, t.due_at AS "dueAt", t.resolution,
  t.resolved_at AS "resolvedAt", t.created_at AS "createdAt", t.updated_at AS "updatedAt",
  json_build_object('_id', r.id, 'firstName', r.first_name, 'lastName', r.last_name,
    'employeeId', r.employee_id, 'department', r.department) AS requester,
  CASE WHEN o.id IS NULL THEN NULL ELSE json_build_object('_id', o.id, 'firstName', o.first_name,
    'lastName', o.last_name, 'employeeId', o.employee_id) END AS owner`;
const joins = `FROM support_tickets t JOIN employees r ON r.id = t.requester_id
  LEFT JOIN employees o ON o.id = t.owner_id`;

router.get('/my', async (req, res) => {
  try {
    const result = await pool.query(`SELECT ${columns} ${joins} WHERE t.requester_id = $1 ORDER BY t.created_at DESC`, [req.user._id]);
    res.json({ success: true, data: result.rows });
  } catch (err) { serverError(res, err); }
});

router.get('/', authorize(...ADMINS), async (req, res) => {
  try {
    const params = [];
    const where = [];
    if (req.query.status && STATUSES.has(req.query.status)) { params.push(req.query.status); where.push(`t.status = $${params.length}`); }
    if (req.query.category && CATEGORIES.has(req.query.category)) { params.push(req.query.category); where.push(`t.category = $${params.length}`); }
    const result = await pool.query(`SELECT ${columns} ${joins} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY CASE t.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END, t.created_at`, params);
    res.json({ success: true, data: result.rows });
  } catch (err) { serverError(res, err); }
});

router.post('/', audit('CREATE', 'support_ticket'), async (req, res) => {
  try {
    const category = String(req.body?.category || 'it').toLowerCase();
    const priority = String(req.body?.priority || 'normal').toLowerCase();
    const subject = String(req.body?.subject || '').trim().slice(0, 180);
    const description = String(req.body?.description || '').trim().slice(0, 5000);
    if (!CATEGORIES.has(category) || !PRIORITIES.has(priority)) return res.status(400).json({ success: false, message: 'Choose a valid category and priority.' });
    if (subject.length < 3 || description.length < 10) return res.status(400).json({ success: false, message: 'Add a clear subject and at least 10 characters of detail.' });
    const inserted = await pool.query(
      `INSERT INTO support_tickets (requester_id, category, subject, description, priority)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [req.user._id, category, subject, description, priority]
    );
    const result = await pool.query(`SELECT ${columns} ${joins} WHERE t.id = $1`, [inserted.rows[0].id]);
    res.status(201).json({ success: true, data: result.rows[0], message: 'Support ticket submitted' });
  } catch (err) { serverError(res, err); }
});

router.put('/:id', authorize(...ADMINS), audit('UPDATE', 'support_ticket'), async (req, res) => {
  try {
    const status = String(req.body?.status || '').toLowerCase();
    const ownerId = req.body?.ownerId || null;
    const dueAt = req.body?.dueAt || null;
    const resolution = String(req.body?.resolution || '').trim().slice(0, 5000) || null;
    if (!STATUSES.has(status)) return res.status(400).json({ success: false, message: 'Choose a valid ticket status.' });
    if (ownerId && !UUID.test(String(ownerId))) return res.status(400).json({ success: false, message: 'Choose a valid owner.' });
    if (dueAt && Number.isNaN(new Date(dueAt).getTime())) return res.status(400).json({ success: false, message: 'Choose a valid due date.' });
    if (['resolved', 'closed'].includes(status) && !resolution) return res.status(400).json({ success: false, message: 'Add a resolution before closing the ticket.' });
    if (ownerId) {
      const owner = await pool.query(`SELECT 1 FROM employees WHERE id = $1 AND role IN ('admin','director','hr_admin') AND status = 'active' AND deleted_at IS NULL`, [ownerId]);
      if (!owner.rows.length) return res.status(400).json({ success: false, message: 'Ticket owner must be an active HR or admin user.' });
    }
    const result = await pool.query(
      `UPDATE support_tickets SET status = $1::varchar, owner_id = $2::uuid, due_at = $3::timestamptz, resolution = $4::text,
         resolved_at = CASE WHEN $1::varchar IN ('resolved','closed') THEN COALESCE(resolved_at, NOW()) ELSE NULL END,
         updated_at = NOW() WHERE id = $5 RETURNING id`,
      [status, ownerId, dueAt || null, resolution, req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ success: false, message: 'Ticket not found' });
    const saved = await pool.query(`SELECT ${columns} ${joins} WHERE t.id = $1`, [req.params.id]);
    res.json({ success: true, data: saved.rows[0], message: 'Ticket updated' });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
