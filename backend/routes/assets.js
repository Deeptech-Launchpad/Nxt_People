/**
 * Company assets — HR keeps the inventory and hands items out; employees see
 * what they hold and confirm they received it.
 *
 *   GET    /api/assets                         HR: every item with its current holder
 *   POST   /api/assets                         HR: add an item
 *   PUT    /api/assets/:id                     HR: edit / send to repair / retire
 *   POST   /api/assets/:id/assign              HR: give to an employee
 *   POST   /api/assets/:id/return              HR: take back
 *   GET    /api/assets/my                      anyone: items I hold now + history
 *   POST   /api/assets/assignments/:id/ack     employee: "I have received this"
 *   GET    /api/assets/employee/:employeeId    HR / their manager: what this person holds
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { isFullAccess, canActOnEmployee } = require('../utils/roles');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');

const router = express.Router();
router.use(protect);

const HR = ['admin', 'director', 'hr_admin'];
const CATEGORIES = ['laptop', 'desktop', 'monitor', 'phone', 'sim', 'id_card', 'access_card', 'accessory', 'other'];
const CONDITIONS = ['new', 'good', 'fair', 'poor'];
const STATUSES = ['available', 'assigned', 'repair', 'retired'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const bad = (res, message, code = 400) => res.status(code).json({ success: false, message });
const clean = (v) => { const t = String(v ?? '').trim(); return t || null; };
const dateOrNull = (v) => (v && DATE_RE.test(String(v)) ? String(v) : null);

const ASSET_SELECT = `
  SELECT a.id AS "_id", a.tag, a.name, a.category, a.serial_no AS "serialNo", a.notes, a.status,
         a.condition, a.purchased_on::text AS "purchasedOn", a.created_at AS "createdAt",
         CASE WHEN g.id IS NULL THEN NULL ELSE json_build_object(
           'assignmentId', g.id, 'assignedOn', g.assigned_on::text, 'acknowledgedAt', g.acknowledged_at,
           'employee', json_build_object('_id', e.id, 'employeeId', e.employee_id,
             'firstName', e.first_name, 'lastName', e.last_name, 'department', e.department, 'photoUrl', e.photo_url)) END AS holder
    FROM company_assets a
    LEFT JOIN asset_assignments g ON g.asset_id = a.id AND g.returned_on IS NULL
    LEFT JOIN employees e ON e.id = g.employee_id`;

const MINE_SELECT = `
  SELECT g.id AS "_id", g.assigned_on::text AS "assignedOn", g.condition_out AS "conditionOut", g.assign_note AS "assignNote",
         g.acknowledged_at AS "acknowledgedAt", g.returned_on::text AS "returnedOn", g.condition_in AS "conditionIn",
         json_build_object('_id', a.id, 'tag', a.tag, 'name', a.name, 'category', a.category, 'serialNo', a.serial_no) AS asset
    FROM asset_assignments g JOIN company_assets a ON a.id = g.asset_id
   WHERE g.employee_id = $1
   ORDER BY (g.returned_on IS NULL) DESC, g.assigned_on DESC, g.created_at DESC`;

router.get('/my', async (req, res) => {
  try { res.json({ success: true, data: (await pool.query(MINE_SELECT, [req.user._id])).rows }); }
  catch (err) { serverError(res, err); }
});

router.get('/employee/:employeeId', async (req, res) => {
  try {
    if (String(req.params.employeeId) !== String(req.user._id) && !isFullAccess(req.user.role)) {
      const target = (await pool.query(`SELECT reporting_manager_id, approving_authority_id FROM employees WHERE id=$1`, [req.params.employeeId])).rows[0];
      if (!canActOnEmployee(req.user, target)) return bad(res, 'You cannot view this person’s items', 403);
    }
    res.json({ success: true, data: (await pool.query(MINE_SELECT, [req.params.employeeId])).rows });
  } catch (err) { serverError(res, err); }
});

router.get('/', authorize(...HR), async (_req, res) => {
  try { res.json({ success: true, data: (await pool.query(`${ASSET_SELECT} ORDER BY a.created_at DESC`)).rows }); }
  catch (err) { serverError(res, err); }
});

router.post('/', authorize(...HR), async (req, res) => {
  try {
    const tag = clean(req.body?.tag), name = clean(req.body?.name);
    const category = String(req.body?.category || 'other'), condition = String(req.body?.condition || 'good');
    if (!tag || !name) return bad(res, 'Give the item a tag and a name');
    if (!CATEGORIES.includes(category)) return bad(res, 'Pick a valid category');
    if (!CONDITIONS.includes(condition)) return bad(res, 'Pick a valid condition');
    const r = await pool.query(
      `INSERT INTO company_assets (tag,name,category,serial_no,notes,condition,purchased_on,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id AS "_id"`,
      [tag, name, category, clean(req.body?.serialNo), clean(req.body?.notes), condition, dateOrNull(req.body?.purchasedOn), req.user._id]);
    await logAudit(req, { action: 'CREATE', resource: 'Company asset', resourceId: r.rows[0]._id, changes: { tag, name, category } });
    res.status(201).json({ success: true, data: r.rows[0], message: 'Item added' });
  } catch (err) {
    if (err.code === '23505') return bad(res, 'An item with this tag already exists', 409);
    serverError(res, err);
  }
});

router.put('/:id', authorize(...HR), async (req, res) => {
  try {
    const cur = (await pool.query(`SELECT * FROM company_assets WHERE id=$1`, [req.params.id])).rows[0];
    if (!cur) return bad(res, 'Item not found', 404);
    const status = req.body?.status ?? cur.status, condition = req.body?.condition ?? cur.condition;
    const category = req.body?.category ?? cur.category;
    if (!STATUSES.includes(status) || !CONDITIONS.includes(condition) || !CATEGORIES.includes(category)) return bad(res, 'Invalid value');
    // Assigned is decided by handing out / taking back — not by editing.
    if (status === 'assigned' && cur.status !== 'assigned') return bad(res, 'Use “Assign” to give this item to someone');
    if (cur.status === 'assigned' && status !== 'assigned') return bad(res, 'Take the item back before changing its status');
    await pool.query(
      `UPDATE company_assets SET name=$1, category=$2, serial_no=$3, notes=$4, status=$5, condition=$6, purchased_on=$7, updated_at=NOW() WHERE id=$8`,
      [clean(req.body?.name) || cur.name, category, req.body?.serialNo !== undefined ? clean(req.body.serialNo) : cur.serial_no,
        req.body?.notes !== undefined ? clean(req.body.notes) : cur.notes, status, condition,
        req.body?.purchasedOn !== undefined ? dateOrNull(req.body.purchasedOn) : cur.purchased_on, req.params.id]);
    await logAudit(req, { action: 'UPDATE', resource: 'Company asset', resourceId: req.params.id, changes: { status, condition } });
    res.json({ success: true, message: 'Item updated' });
  } catch (err) { serverError(res, err); }
});

router.post('/:id/assign', authorize(...HR), async (req, res) => {
  const client = await pool.connect();
  try {
    const employeeId = String(req.body?.employeeId || '');
    if (!employeeId) return bad(res, 'Choose who is getting this item');
    await client.query('BEGIN');
    const a = (await client.query(`SELECT id, status, condition FROM company_assets WHERE id=$1 FOR UPDATE`, [req.params.id])).rows[0];
    if (!a) { await client.query('ROLLBACK'); return bad(res, 'Item not found', 404); }
    if (a.status !== 'available') { await client.query('ROLLBACK'); return bad(res, a.status === 'assigned' ? 'This item is already with someone' : `This item is ${a.status} and can’t be assigned`, 409); }
    const emp = (await client.query(`SELECT id FROM employees WHERE id=$1 AND deleted_at IS NULL`, [employeeId])).rows[0];
    if (!emp) { await client.query('ROLLBACK'); return bad(res, 'Employee not found', 404); }
    const g = (await client.query(
      `INSERT INTO asset_assignments (asset_id,employee_id,assigned_on,assigned_by,condition_out,assign_note)
       VALUES ($1,$2,COALESCE($3::date,CURRENT_DATE),$4,$5,$6) RETURNING id`,
      [a.id, employeeId, dateOrNull(req.body?.assignedOn), req.user._id, CONDITIONS.includes(req.body?.conditionOut) ? req.body.conditionOut : a.condition, clean(req.body?.note)])).rows[0];
    await client.query(`UPDATE company_assets SET status='assigned', updated_at=NOW() WHERE id=$1`, [a.id]);
    await client.query('COMMIT');
    await logAudit(req, { action: 'ASSIGN', resource: 'Company asset', resourceId: a.id, changes: { employeeId } });
    res.status(201).json({ success: true, data: { _id: g.id }, message: 'Item assigned' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') return bad(res, 'This item is already with someone', 409);
    serverError(res, err);
  } finally { client.release(); }
});

router.post('/:id/return', authorize(...HR), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const g = (await client.query(`SELECT id FROM asset_assignments WHERE asset_id=$1 AND returned_on IS NULL FOR UPDATE`, [req.params.id])).rows[0];
    if (!g) { await client.query('ROLLBACK'); return bad(res, 'This item is not assigned to anyone', 409); }
    const cond = CONDITIONS.includes(req.body?.conditionIn) ? req.body.conditionIn : 'good';
    await client.query(`UPDATE asset_assignments SET returned_on=CURRENT_DATE, returned_to=$1, condition_in=$2, return_note=$3 WHERE id=$4`,
      [req.user._id, cond, clean(req.body?.note), g.id]);
    // Back on the shelf unless it came back needing repair.
    await client.query(`UPDATE company_assets SET status=$1, condition=$2, updated_at=NOW() WHERE id=$3`,
      [req.body?.needsRepair ? 'repair' : 'available', cond, req.params.id]);
    await client.query('COMMIT');
    await logAudit(req, { action: 'RETURN', resource: 'Company asset', resourceId: req.params.id, changes: { condition: cond } });
    res.json({ success: true, message: 'Item taken back' });
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); serverError(res, err); } finally { client.release(); }
});

router.post('/assignments/:id/ack', async (req, res) => {
  try {
    const r = await pool.query(
      `UPDATE asset_assignments SET acknowledged_at=COALESCE(acknowledged_at,NOW())
        WHERE id=$1 AND employee_id=$2 AND returned_on IS NULL RETURNING id`, [req.params.id, req.user._id]);
    if (!r.rows.length) return bad(res, 'This item is not assigned to you', 404);
    res.json({ success: true, message: 'Thanks — marked as received' });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
