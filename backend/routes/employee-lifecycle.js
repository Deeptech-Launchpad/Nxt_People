/**
 * routes/employee-lifecycle.js — employee record extras, mounted at
 * /api/employee-lifecycle.
 *
 *   Nominees        GET/POST /:employeeId/nominees, PUT/DELETE /:employeeId/nominees/:id
 *   Transfers       GET /:employeeId/transfers, POST /:employeeId/transfers,
 *                   POST /transfers/:id/cancel, GET /transfer-options
 *   Rehire          GET /:employeeId/tenures, POST /:employeeId/rehire
 *   Custom fields   GET /custom-fields, POST /custom-fields, PUT/DELETE /custom-fields/:id,
 *                   GET/PUT /:employeeId/custom-values
 *   Document expiry GET /documents/expiring?days=, GET/PUT /documents/expiry-rules
 *
 * Reading: yourself or full access (HR). Writing: HR, except nominees (the
 * employee declares their own) and custom fields marked employee-editable.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { isFullAccess } = require('../utils/roles');
const { FIELDS, snapshot, resolveTargets, applyTransfer } = require('../utils/transfers');
const { getExpiryRules } = require('../utils/docExpiry');
const { nextIdForCompany } = require('../utils/employeeId');
const { createNotification } = require('./notifications');

const HR = ['admin', 'director', 'hr_admin'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toLocaleDateString('en-CA');
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const fail = (res, err) => (err.status ? res.status(err.status).json({ success: false, message: err.message }) : serverError(res, err));
const isSelf = (req) => String(req.user._id) === String(req.params.employeeId);
const full = (req) => isFullAccess(req.user.role);

router.use(protect);

function mayRead(req, res, next) {
  if (isSelf(req) || full(req)) return next();
  return res.status(403).json({ success: false, message: 'Not your record' });
}

/* ── Document expiry (static paths first) ────────────────────────────── */

router.get('/documents/expiring', authorize(...HR), async (req, res) => {
  try {
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 60));
    const r = await pool.query(
      `SELECT d.id, d.name, d.type, d.expires_on::text AS "expiresOn", (d.expires_on - CURRENT_DATE) AS "daysLeft",
              e.id AS "employeeId", e.employee_id AS "employeeCode", TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS "employeeName"
         FROM employee_documents d JOIN employees e ON e.id = d.employee_id
        WHERE d.expires_on IS NOT NULL AND d.expires_on <= CURRENT_DATE + $1::int
          AND e.deleted_at IS NULL AND e.status NOT IN ('inactive','resigned','terminated','relieved')
        ORDER BY d.expires_on`, [days]);
    res.json({ success: true, data: r.rows });
  } catch (err) { fail(res, err); }
});

router.get('/documents/expiry-rules', authorize(...HR), async (req, res) => {
  try { res.json({ success: true, data: await getExpiryRules() }); } catch (err) { fail(res, err); }
});

router.put('/documents/expiry-rules', authorize(...HR), async (req, res) => {
  try {
    const days = (Array.isArray(req.body.alertDays) ? req.body.alertDays : String(req.body.alertDays || '').split(','))
      .map(Number).filter(n => Number.isInteger(n) && n > 0 && n <= 365);
    if (!days.length) throw bad('Give at least one reminder, in days before expiry (1-365).');
    await pool.query(`UPDATE document_expiry_rules SET alert_days = $1, notify_hr = $2, updated_by = $3, updated_at = NOW() WHERE id = 1`,
      [[...new Set(days)].sort((a, b) => b - a), req.body.notifyHr !== false, req.user._id]);
    res.json({ success: true, data: await getExpiryRules(), message: 'Reminder settings saved' });
  } catch (err) { fail(res, err); }
});

/* ── Custom field definitions ────────────────────────────────────────── */

const DEF_COLS = `id, label, field_type AS "fieldType", options, required, visible_to_employee AS "visibleToEmployee",
  employee_can_edit AS "employeeCanEdit", sort_order AS "sortOrder", is_active AS "isActive"`;
const TYPES = ['text', 'number', 'date', 'select', 'checkbox'];

function cleanDef(b) {
  const label = String(b.label || '').trim();
  if (!label || label.length > 80) throw bad('Label is required (up to 80 characters).');
  if (!TYPES.includes(b.fieldType)) throw bad(`Type must be one of ${TYPES.join(', ')}.`);
  const options = b.fieldType === 'select'
    ? [...new Set((Array.isArray(b.options) ? b.options : String(b.options || '').split(',')).map(o => String(o).trim()).filter(Boolean))]
    : [];
  if (b.fieldType === 'select' && options.length < 2) throw bad('A list field needs at least two options.');
  const visible = b.visibleToEmployee !== false;
  return {
    label, fieldType: b.fieldType, options, required: !!b.required, visible,
    employeeCanEdit: visible && !!b.employeeCanEdit, sortOrder: Number(b.sortOrder) || 0, isActive: b.isActive !== false,
  };
}

router.get('/custom-fields', async (req, res) => {
  try {
    const all = full(req) && req.query.all === 'true';
    const r = await pool.query(`SELECT ${DEF_COLS} FROM custom_field_defs ${all ? '' : 'WHERE is_active'} ORDER BY sort_order, label`);
    res.json({ success: true, data: r.rows });
  } catch (err) { fail(res, err); }
});

router.post('/custom-fields', authorize(...HR), async (req, res) => {
  try {
    const d = cleanDef(req.body);
    const r = await pool.query(
      `INSERT INTO custom_field_defs (label, field_type, options, required, visible_to_employee, employee_can_edit, sort_order, is_active, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${DEF_COLS}`,
      [d.label, d.fieldType, d.options, d.required, d.visible, d.employeeCanEdit, d.sortOrder, d.isActive, req.user._id]);
    await logAudit(req, { action: 'CREATE', resource: 'custom_field_defs', resourceId: r.rows[0].id, changes: d });
    res.status(201).json({ success: true, data: r.rows[0] });
  } catch (err) { fail(res, err); }
});

router.put('/custom-fields/:id', authorize(...HR), async (req, res) => {
  try {
    const d = cleanDef(req.body);
    const cur = (await pool.query(`SELECT field_type FROM custom_field_defs WHERE id = $1`, [req.params.id])).rows[0];
    if (!cur) throw bad('Field not found', 404);
    if (cur.field_type !== d.fieldType) {
      const used = (await pool.query(`SELECT 1 FROM employee_custom_values WHERE field_id = $1 AND value IS NOT NULL AND value <> '' LIMIT 1`, [req.params.id])).rows[0];
      if (used) throw bad('This field already has values; its type cannot change. Add a new field instead.');
    }
    const r = await pool.query(
      `UPDATE custom_field_defs SET label=$1, field_type=$2, options=$3, required=$4, visible_to_employee=$5, employee_can_edit=$6,
              sort_order=$7, is_active=$8, updated_at=NOW() WHERE id=$9 RETURNING ${DEF_COLS}`,
      [d.label, d.fieldType, d.options, d.required, d.visible, d.employeeCanEdit, d.sortOrder, d.isActive, req.params.id]);
    await logAudit(req, { action: 'UPDATE', resource: 'custom_field_defs', resourceId: req.params.id, changes: d });
    res.json({ success: true, data: r.rows[0] });
  } catch (err) { fail(res, err); }
});

router.delete('/custom-fields/:id', authorize(...HR), async (req, res) => {
  try {
    // Deleting would erase every employee's value; switching off keeps them.
    const used = (await pool.query(`SELECT COUNT(*)::int AS n FROM employee_custom_values WHERE field_id = $1 AND value IS NOT NULL AND value <> ''`, [req.params.id])).rows[0].n;
    if (used) {
      await pool.query(`UPDATE custom_field_defs SET is_active = FALSE, updated_at = NOW() WHERE id = $1`, [req.params.id]);
      return res.json({ success: true, message: `Switched off; ${used} employee value(s) kept.` });
    }
    await pool.query(`DELETE FROM custom_field_defs WHERE id = $1`, [req.params.id]);
    await logAudit(req, { action: 'DELETE', resource: 'custom_field_defs', resourceId: req.params.id });
    res.json({ success: true, message: 'Field deleted' });
  } catch (err) { fail(res, err); }
});

/* ── Transfers: options and cancel ───────────────────────────────────── */

router.get('/transfer-options', authorize(...HR), async (req, res) => {
  try {
    const q = (sql) => pool.query(sql).then(r => r.rows);
    const [companies, businessUnits, divisions, departments, workLocations, designations, managers] = await Promise.all([
      q(`SELECT id, name FROM companies WHERE is_active IS NOT FALSE ORDER BY name`),
      q(`SELECT id, name, company_id AS "companyId" FROM business_units WHERE is_active IS NOT FALSE ORDER BY name`),
      q(`SELECT id, name, business_unit_id AS "businessUnitId" FROM divisions WHERE is_active IS NOT FALSE ORDER BY name`),
      q(`SELECT id, name, division_id AS "divisionId" FROM departments WHERE is_active IS NOT FALSE ORDER BY name`),
      q(`SELECT id, name FROM work_locations WHERE is_active IS NOT FALSE ORDER BY name`),
      q(`SELECT id, name FROM designations WHERE is_active IS NOT FALSE ORDER BY name`),
      q(`SELECT id, TRIM(CONCAT(first_name, ' ', last_name)) AS name, employee_id AS code FROM employees
          WHERE deleted_at IS NULL AND status IN ('active','notice_period') ORDER BY first_name, last_name`),
    ]);
    res.json({ success: true, data: { companies, businessUnits, divisions, departments, workLocations, designations, managers } });
  } catch (err) { fail(res, err); }
});

router.post('/transfers/:id/cancel', authorize(...HR), async (req, res) => {
  try {
    const r = await pool.query(`UPDATE employee_transfers SET status = 'cancelled' WHERE id = $1 AND status = 'scheduled' RETURNING employee_id`, [req.params.id]);
    if (!r.rows[0]) throw bad('Only a transfer that has not happened yet can be cancelled.');
    await logAudit(req, { action: 'employee.transfer_cancelled', resource: 'employee_transfers', resourceId: req.params.id });
    res.json({ success: true, message: 'Transfer cancelled' });
  } catch (err) { fail(res, err); }
});

/* ── Nominees ────────────────────────────────────────────────────────── */

const NOM_COLS = `id, purpose, name, relationship, date_of_birth::text AS "dateOfBirth", share_pct AS "sharePct", address, guardian_name AS "guardianName"`;
const PURPOSES = ['pf', 'gratuity', 'insurance', 'general'];

function cleanNominee(b) {
  const name = String(b.name || '').trim();
  if (!name || name.length > 150) throw bad('Nominee name is required.');
  if (!PURPOSES.includes(b.purpose)) throw bad('Choose what the nomination is for.');
  const share = Number(b.sharePct);
  if (!(share > 0 && share <= 100)) throw bad('Share must be above 0 and at most 100%.');
  const dob = b.dateOfBirth && DATE_RE.test(b.dateOfBirth) ? b.dateOfBirth : null;
  // A minor nominee needs a guardian to receive the money.
  const minor = dob && (new Date() - new Date(dob)) / (365.25 * 86400000) < 18;
  const guardian = String(b.guardianName || '').trim() || null;
  if (minor && !guardian) throw bad('The nominee is under 18; add a guardian.');
  return {
    purpose: b.purpose, name, relationship: String(b.relationship || '').trim().slice(0, 60) || null,
    dob, share: Math.round(share * 100) / 100, address: String(b.address || '').trim().slice(0, 500) || null, guardian,
  };
}

async function checkShares(employeeId, purpose, share, excludeId = null) {
  const r = await pool.query(
    `SELECT COALESCE(SUM(share_pct), 0) AS total FROM employee_nominees WHERE employee_id = $1 AND purpose = $2 AND ($3::uuid IS NULL OR id <> $3)`,
    [employeeId, purpose, excludeId]);
  const total = Number(r.rows[0].total) + share;
  if (total > 100.001) throw bad(`Shares for this nomination would add up to ${total}%; they must not exceed 100%.`);
}

router.get('/:employeeId/nominees', mayRead, async (req, res) => {
  try {
    const r = await pool.query(`SELECT ${NOM_COLS} FROM employee_nominees WHERE employee_id = $1 ORDER BY purpose, created_at`, [req.params.employeeId]);
    const totals = {};
    for (const n of r.rows) totals[n.purpose] = Math.round(((totals[n.purpose] || 0) + Number(n.sharePct)) * 100) / 100;
    res.json({ success: true, data: r.rows, totals });
  } catch (err) { fail(res, err); }
});

router.post('/:employeeId/nominees', mayRead, async (req, res) => {
  try {
    const v = cleanNominee(req.body);
    await checkShares(req.params.employeeId, v.purpose, v.share);
    const r = await pool.query(
      `INSERT INTO employee_nominees (employee_id, purpose, name, relationship, date_of_birth, share_pct, address, guardian_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${NOM_COLS}`,
      [req.params.employeeId, v.purpose, v.name, v.relationship, v.dob, v.share, v.address, v.guardian]);
    await logAudit(req, { action: 'CREATE', resource: 'employee_nominees', resourceId: r.rows[0].id, changes: { employeeId: req.params.employeeId, purpose: v.purpose } });
    res.status(201).json({ success: true, data: r.rows[0] });
  } catch (err) { fail(res, err); }
});

router.put('/:employeeId/nominees/:id', mayRead, async (req, res) => {
  try {
    const v = cleanNominee(req.body);
    await checkShares(req.params.employeeId, v.purpose, v.share, req.params.id);
    const r = await pool.query(
      `UPDATE employee_nominees SET purpose=$1, name=$2, relationship=$3, date_of_birth=$4, share_pct=$5, address=$6, guardian_name=$7, updated_at=NOW()
        WHERE id=$8 AND employee_id=$9 RETURNING ${NOM_COLS}`,
      [v.purpose, v.name, v.relationship, v.dob, v.share, v.address, v.guardian, req.params.id, req.params.employeeId]);
    if (!r.rows[0]) throw bad('Nominee not found', 404);
    await logAudit(req, { action: 'UPDATE', resource: 'employee_nominees', resourceId: req.params.id });
    res.json({ success: true, data: r.rows[0] });
  } catch (err) { fail(res, err); }
});

router.delete('/:employeeId/nominees/:id', mayRead, async (req, res) => {
  try {
    const r = await pool.query(`DELETE FROM employee_nominees WHERE id = $1 AND employee_id = $2 RETURNING id`, [req.params.id, req.params.employeeId]);
    if (!r.rows[0]) throw bad('Nominee not found', 404);
    await logAudit(req, { action: 'DELETE', resource: 'employee_nominees', resourceId: req.params.id });
    res.json({ success: true });
  } catch (err) { fail(res, err); }
});

/* ── Transfers ───────────────────────────────────────────────────────── */

router.get('/:employeeId/transfers', mayRead, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT t.id, t.effective_date::text AS "effectiveDate", t.from_values AS "from", t.to_values AS "to", t.reason, t.status,
              t.applied_at AS "appliedAt", t.created_at AS "createdAt", TRIM(CONCAT(c.first_name, ' ', c.last_name)) AS "createdBy"
         FROM employee_transfers t LEFT JOIN employees c ON c.id = t.created_by
        WHERE t.employee_id = $1 ORDER BY t.effective_date DESC, t.created_at DESC`, [req.params.employeeId]);
    const labels = Object.fromEntries(Object.entries(FIELDS).map(([k, f]) => [k, f.label]));
    res.json({ success: true, data: r.rows, labels });
  } catch (err) { fail(res, err); }
});

router.post('/:employeeId/transfers', authorize(...HR), async (req, res) => {
  const client = await pool.connect();
  try {
    const eff = req.body.effectiveDate;
    if (!DATE_RE.test(String(eff || ''))) throw bad('Choose the date the transfer takes effect.');
    const reason = String(req.body.reason || '').trim().slice(0, 1000);
    if (!reason) throw bad('Give a reason for the transfer.');
    await client.query('BEGIN');
    const e = (await client.query(`SELECT status, TRIM(CONCAT(first_name, ' ', last_name)) AS name FROM employees WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [req.params.employeeId])).rows[0];
    if (!e) throw bad('Employee not found', 404);
    if (!['active', 'notice_period'].includes(e.status)) throw bad('Only a current employee can be transferred.');
    const current = await snapshot(client, req.params.employeeId);
    const to = await resolveTargets(client, req.params.employeeId, req.body, current);
    if (!Object.keys(to).length) throw bad('Nothing changes: pick at least one new value.');
    const from = Object.fromEntries(Object.keys(to).map(k => [k, current[k]]));
    const t = (await client.query(
      `INSERT INTO employee_transfers (employee_id, effective_date, from_values, to_values, reason, created_by)
       VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6) RETURNING *`,
      [req.params.employeeId, eff, JSON.stringify(from), JSON.stringify(to), reason, req.user._id])).rows[0];
    const now = eff <= today();
    if (now) await applyTransfer(client, t);
    await client.query('COMMIT');
    await logAudit(req, { action: 'employee.transfer', resource: 'employee_transfers', resourceId: t.id, changes: { from, to, effectiveDate: eff, reason } });
    const summary = Object.entries(to).map(([k, v]) => `${FIELDS[k].label}: ${v.name || 'none'}`).join(', ');
    await createNotification(req.params.employeeId, 'info', now ? 'You have been transferred' : 'Transfer scheduled',
      `${now ? 'From' : `From ${eff}`}: ${summary}.`, `/employees/${req.params.employeeId}?tab=career`).catch(() => {});
    res.status(201).json({ success: true, message: now ? 'Transfer applied' : `Transfer scheduled for ${eff}` });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    fail(res, err);
  } finally { client.release(); }
});

/* ── Rehire ──────────────────────────────────────────────────────────── */

router.get('/:employeeId/tenures', mayRead, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, employee_code AS "employeeCode", joined_on::text AS "joinedOn", exited_on::text AS "exitedOn",
              exit_status AS "exitStatus", exit_reason AS "exitReason", designation, department,
              rehired_on::text AS "rehiredOn", note
         FROM employee_tenures WHERE employee_id = $1 ORDER BY joined_on DESC NULLS LAST`, [req.params.employeeId]);
    res.json({ success: true, data: r.rows });
  } catch (err) { fail(res, err); }
});

const EXITED = ['resigned', 'terminated', 'relieved', 'inactive'];

router.post('/:employeeId/rehire', authorize(...HR), async (req, res) => {
  const client = await pool.connect();
  try {
    const joinOn = req.body.joiningDate;
    if (!DATE_RE.test(String(joinOn || ''))) throw bad('Choose the new joining date.');
    await client.query('BEGIN');
    const e = (await client.query(
      `SELECT id, employee_id, status, company, designation, department, rehire_eligibility, is_blacklisted, status_reason,
              COALESCE(date_of_joining, joining_date::date)::text AS joined, exit_date::text AS exit_date
         FROM employees WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [req.params.employeeId])).rows[0];
    if (!e) throw bad('Employee not found', 404);
    if (!EXITED.includes(e.status)) throw bad('Only someone who has left can be rehired.');
    if (e.is_blacklisted) throw bad('This person is marked do-not-rehire (blacklisted).');
    if (e.exit_date && joinOn <= e.exit_date) throw bad(`The new joining date must be after the last working day (${e.exit_date}).`);
    const override = String(req.body.overrideReason || '').trim();
    if (String(e.rehire_eligibility || '').toUpperCase() === 'NO' && !override) {
      throw bad('This person was marked not eligible for rehire. Give a reason to override.');
    }

    await client.query(
      `INSERT INTO employee_tenures (employee_id, employee_code, joined_on, exited_on, exit_status, exit_reason, designation, department, rehired_on, rehired_by, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [e.id, e.employee_id, e.joined, e.exit_date, e.status, e.status_reason, e.designation, e.department, joinOn, req.user._id,
        [String(req.body.note || '').trim(), override && `Rehire eligibility overridden: ${override}`].filter(Boolean).join(' · ') || null]);

    let newCode = e.employee_id;
    if (req.body.newEmployeeCode) {
      newCode = await nextIdForCompany(client, e.company, {});
      if (!newCode) throw bad('Could not generate a new employee ID.');
    }
    await client.query(
      `UPDATE employees SET status = 'active', employee_id = $2, joining_date = $3::date, date_of_joining = $3::date,
              exit_date = NULL, notice_period_end_date = NULL, status_reason = NULL, status_applied_at = NULL,
              login_enabled = TRUE, login_disabled_at = NULL, login_disabled_reason = NULL, updated_at = NOW()
        WHERE id = $1`, [e.id, newCode, joinOn]);

    // New role, team or manager on the way back in: recorded as a transfer on the joining date.
    const current = await snapshot(client, e.id);
    const to = await resolveTargets(client, e.id, req.body, current);
    if (Object.keys(to).length) {
      const from = Object.fromEntries(Object.keys(to).map(k => [k, current[k]]));
      const t = (await client.query(
        `INSERT INTO employee_transfers (employee_id, effective_date, from_values, to_values, reason, created_by)
         VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6) RETURNING *`,
        [e.id, joinOn, JSON.stringify(from), JSON.stringify(to), 'Rehire', req.user._id])).rows[0];
      if (joinOn <= today()) await applyTransfer(client, t);
    }
    await client.query('COMMIT');
    await logAudit(req, { action: 'employee.rehire', resource: 'employees', resourceId: e.id, changes: { summary: `Rehired from ${joinOn}`, joiningDate: joinOn, previousCode: e.employee_id, newCode, override: override || null } });
    res.json({ success: true, message: `Rehired from ${joinOn}${newCode !== e.employee_id ? ` as ${newCode}` : ''}. Earlier service is kept in their history.` });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    fail(res, err);
  } finally { client.release(); }
});

/* ── Custom field values ─────────────────────────────────────────────── */

router.get('/:employeeId/custom-values', mayRead, async (req, res) => {
  try {
    const hr = full(req);
    const r = await pool.query(
      `SELECT d.id, d.label, d.field_type AS "fieldType", d.options, d.required, d.visible_to_employee AS "visibleToEmployee",
              d.employee_can_edit AS "employeeCanEdit", d.sort_order AS "sortOrder", d.is_active AS "isActive",
              v.value, v.updated_at AS "updatedAt"
         FROM custom_field_defs d LEFT JOIN employee_custom_values v ON v.field_id = d.id AND v.employee_id = $1
        WHERE d.is_active ${hr ? '' : 'AND d.visible_to_employee'}
        ORDER BY d.sort_order, d.label`, [req.params.employeeId]);
    res.json({ success: true, data: r.rows.map(f => ({ ...f, canEdit: hr || (isSelf(req) && f.employeeCanEdit) })) });
  } catch (err) { fail(res, err); }
});

function cleanValue(def, raw) {
  if (raw === null || raw === undefined || raw === '') {
    if (def.required) throw bad(`${def.label} is required.`);
    return null;
  }
  const s = String(raw).trim();
  switch (def.field_type) {
    case 'number': if (!Number.isFinite(Number(s))) throw bad(`${def.label} must be a number.`); return String(Number(s));
    case 'date': if (!DATE_RE.test(s)) throw bad(`${def.label} must be a date.`); return s;
    case 'select': if (!def.options.includes(s)) throw bad(`${def.label} must be one of: ${def.options.join(', ')}.`); return s;
    case 'checkbox': return ['true', '1', 'yes'].includes(s.toLowerCase()) ? 'true' : 'false';
    default: if (s.length > 1000) throw bad(`${def.label} is too long.`); return s;
  }
}

router.put('/:employeeId/custom-values', mayRead, async (req, res) => {
  const client = await pool.connect();
  try {
    const values = req.body.values || {};
    const ids = Object.keys(values);
    if (!ids.length) throw bad('Nothing to save.');
    const defs = (await client.query(`SELECT * FROM custom_field_defs WHERE id = ANY($1) AND is_active`, [ids])).rows;
    const hr = full(req);
    await client.query('BEGIN');
    for (const d of defs) {
      if (!hr && !(isSelf(req) && d.visible_to_employee && d.employee_can_edit)) throw bad(`You cannot change ${d.label}.`, 403);
      const v = cleanValue(d, values[d.id]);
      await client.query(
        `INSERT INTO employee_custom_values (employee_id, field_id, value, updated_by, updated_at) VALUES ($1,$2,$3,$4,NOW())
         ON CONFLICT (employee_id, field_id) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [req.params.employeeId, d.id, v, req.user._id]);
    }
    await client.query('COMMIT');
    await logAudit(req, { action: 'UPDATE', resource: 'employee_custom_values', resourceId: req.params.employeeId, changes: values });
    res.json({ success: true, message: 'Saved' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    fail(res, err);
  } finally { client.release(); }
});

module.exports = router;
