const express = require('express');
const path = require('path');
const fs = require('fs');
const PDFDocument = require('pdfkit');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { isFullAccess, isManager } = require('../utils/roles');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');

const router = express.Router();
router.use(protect);

const HR_ROLES = ['admin', 'director', 'hr_admin'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LETTER_TYPES = ['offer', 'appointment', 'confirmation', 'probation_extension'];
const TASK_STATUSES = ['pending', 'in_progress', 'completed', 'blocked', 'waived'];
const TASK_CATEGORIES = ['hr', 'it', 'admin', 'manager', 'employee'];
const outputDir = path.join(__dirname, '..', 'uploads', 'onboarding');
fs.mkdirSync(outputDir, { recursive: true });

const dateOrNull = (value, label) => {
  if (value == null || value === '') return null;
  const text = String(value);
  if (!DATE_RE.test(text)) throw new Error(`${label} must be a date`);
  return text;
};

const planSelect = `
  SELECT p.id AS "_id", p.status, p.joining_date::text AS "joiningDate",
         p.probation_end_date::text AS "probationEndDate",
         p.probation_status AS "probationStatus",
         p.probation_extended_to::text AS "probationExtendedTo",
         p.probation_review AS "probationReview", p.created_at AS "createdAt",
         json_build_object('_id', e.id, 'employeeId', e.employee_id,
           'firstName', e.first_name, 'lastName', e.last_name, 'email', e.email,
           'designation', e.designation, 'department', e.department,
           'photoUrl', e.photo_url, 'reportingManagerId', e.reporting_manager_id) AS employee,
         CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object('_id', b.id,
           'firstName', b.first_name, 'lastName', b.last_name) END AS buddy,
         (SELECT COUNT(*)::int FROM onboarding_tasks t WHERE t.plan_id=p.id) AS "taskCount",
         (SELECT COUNT(*)::int FROM onboarding_tasks t WHERE t.plan_id=p.id AND t.status='completed') AS "completedTaskCount",
         (SELECT COUNT(*)::int FROM onboarding_letters l WHERE l.plan_id=p.id AND l.status='issued') AS "letterCount",
         (SELECT COUNT(*)::int FROM employee_documents d WHERE d.employee_id=e.id) AS "documentCount",
         (SELECT COUNT(*)::int FROM employee_documents d WHERE d.employee_id=e.id AND d.verification_status='verified') AS "verifiedDocumentCount"
    FROM onboarding_plans p
    JOIN employees e ON e.id=p.employee_id
    LEFT JOIN employees b ON b.id=p.buddy_id`;

async function rawPlan(id) {
  return (await pool.query(
    `SELECT p.*, e.reporting_manager_id, e.approving_authority_id
       FROM onboarding_plans p JOIN employees e ON e.id=p.employee_id WHERE p.id=$1`, [id])).rows[0];
}

async function accessFor(user, id) {
  const plan = await rawPlan(id);
  if (!plan) return { plan: null, mayRead: false, mayManage: false };
  const full = isFullAccess(user.role);
  const direct = isManager(user.role) && (
    String(plan.reporting_manager_id) === String(user._id)
    || String(plan.approving_authority_id) === String(user._id));
  const owned = (await pool.query(
    `SELECT 1 FROM onboarding_tasks WHERE plan_id=$1 AND owner_id=$2 LIMIT 1`, [id, user._id])).rows.length > 0;
  const self = String(plan.employee_id) === String(user._id);
  return { plan, mayRead: full || direct || owned || self, mayManage: full || direct, full, direct };
}

router.get('/plans', async (req, res) => {
  try {
    const params = [];
    let where = '';
    if (!isFullAccess(req.user.role)) {
      params.push(req.user._id);
      where = ` WHERE e.id=$1 OR e.reporting_manager_id=$1 OR e.approving_authority_id=$1
        OR EXISTS (SELECT 1 FROM onboarding_tasks mine WHERE mine.plan_id=p.id AND mine.owner_id=$1)`;
    }
    const r = await pool.query(`${planSelect}${where} ORDER BY COALESCE(p.joining_date, e.joining_date) DESC NULLS LAST`, params);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.post('/plans', authorize(...HR_ROLES), async (req, res) => {
  const client = await pool.connect();
  try {
    const employeeId = String(req.body?.employeeId || '');
    if (!employeeId) return res.status(400).json({ success: false, message: 'Choose an employee' });
    const employee = (await client.query(
      `SELECT id, joining_date, reporting_manager_id FROM employees WHERE id=$1 AND deleted_at IS NULL`, [employeeId])).rows[0];
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });
    const joining = dateOrNull(req.body?.joiningDate, 'Joining date') || employee.joining_date;
    const probationEnd = dateOrNull(req.body?.probationEndDate, 'Probation end date');
    await client.query('BEGIN');
    const p = (await client.query(
      `INSERT INTO onboarding_plans (employee_id, joining_date, probation_end_date, buddy_id, created_by)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (employee_id) DO UPDATE SET
         joining_date=COALESCE(EXCLUDED.joining_date,onboarding_plans.joining_date),
         probation_end_date=COALESCE(EXCLUDED.probation_end_date,onboarding_plans.probation_end_date),
         buddy_id=COALESCE(EXCLUDED.buddy_id,onboarding_plans.buddy_id), updated_at=NOW()
       RETURNING id`, [employeeId, joining, probationEnd, req.body?.buddyId || null, req.user._id])).rows[0];
    const count = Number((await client.query(`SELECT COUNT(*) n FROM onboarding_tasks WHERE plan_id=$1`, [p.id])).rows[0].n);
    if (!count) {
      const defaults = [
        ['Collect and verify joining documents', 'hr', null, -3, 10],
        ['Create email and application accounts', 'it', null, -1, 20],
        ['Prepare laptop and required equipment', 'it', null, -1, 30],
        ['Prepare ID card and access', 'admin', null, 0, 40],
        ['Share induction plan and policies', 'hr', null, 0, 50],
        ['Schedule role induction and first-week goals', 'manager', employee.reporting_manager_id, 1, 60],
        ['Complete personal profile and bank details', 'employee', employeeId, 2, 70],
      ];
      for (const [title, category, owner, offset, order] of defaults) {
        await client.query(
          `INSERT INTO onboarding_tasks (plan_id,title,category,owner_id,due_date,sort_order)
           VALUES ($1,$2,$3,$4,CASE WHEN $5::date IS NULL THEN NULL ELSE $5::date + $6::int END,$7)`,
          [p.id, title, category, owner, joining, offset, order]);
      }
    }
    await client.query('COMMIT');
    await logAudit(req, { action: 'CREATE', resource: 'Onboarding plan', resourceId: p.id,
      changes: { employeeId, taskTemplate: count ? 'existing' : 'standard' } });
    res.status(201).json({ success: true, data: { _id: p.id }, message: count ? 'Onboarding plan updated' : 'Onboarding plan and checklist created' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (/must be a date/.test(err.message || '')) return res.status(400).json({ success: false, message: err.message });
    serverError(res, err);
  } finally { client.release(); }
});

router.get('/templates', authorize(...HR_ROLES), async (_req, res) => {
  try {
    const r = await pool.query(`SELECT id AS "_id", letter_type AS "letterType", name, body, updated_at AS "updatedAt" FROM onboarding_letter_templates ORDER BY name`);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.put('/templates/:id', authorize(...HR_ROLES), async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const body = String(req.body?.body || '').trim();
    if (!name || !body) return res.status(400).json({ success: false, message: 'Template name and body are required' });
    const r = await pool.query(
      `UPDATE onboarding_letter_templates SET name=$1, body=$2, updated_by=$3, updated_at=NOW() WHERE id=$4 RETURNING id`,
      [name, body, req.user._id, req.params.id]);
    if (!r.rows.length) return res.status(404).json({ success: false, message: 'Template not found' });
    res.json({ success: true, message: 'Template updated' });
  } catch (err) { serverError(res, err); }
});

router.get('/plans/:id', async (req, res) => {
  try {
    const access = await accessFor(req.user, req.params.id);
    if (!access.plan) return res.status(404).json({ success: false, message: 'Onboarding plan not found' });
    if (!access.mayRead) return res.status(403).json({ success: false, message: 'You do not have access to this onboarding plan' });
    const plan = (await pool.query(`${planSelect} WHERE p.id=$1`, [req.params.id])).rows[0];
    const tasks = (await pool.query(
      `SELECT t.id AS "_id", t.title, t.category, t.status, t.due_date::text AS "dueDate", t.notes,
              t.completed_at AS "completedAt", CASE WHEN o.id IS NULL THEN NULL ELSE
              json_build_object('_id',o.id,'firstName',o.first_name,'lastName',o.last_name,'department',o.department) END AS owner
         FROM onboarding_tasks t LEFT JOIN employees o ON o.id=t.owner_id
        WHERE t.plan_id=$1 ORDER BY t.sort_order,t.due_date NULLS LAST,t.created_at`, [req.params.id])).rows;
    const letters = (await pool.query(
      `SELECT l.id AS "_id", l.letter_type AS "letterType", l.status, l.generated_at AS "generatedAt",
              t.name AS "templateName" FROM onboarding_letters l
         LEFT JOIN onboarding_letter_templates t ON t.id=l.template_id
        WHERE l.plan_id=$1 ORDER BY l.generated_at DESC`, [req.params.id])).rows;
    const documents = (await pool.query(
      `SELECT id AS "_id", name, type, verification_status AS "verificationStatus",
              verification_note AS "verificationNote", verified_at AS "verifiedAt", created_at AS "createdAt"
         FROM employee_documents WHERE employee_id=$1 ORDER BY created_at DESC`, [access.plan.employee_id])).rows;
    res.json({ success: true, data: { ...plan, tasks, letters, documents,
      permissions: { manage: access.mayManage, hr: access.full, taskOwnerId: req.user._id } } });
  } catch (err) { serverError(res, err); }
});

router.patch('/plans/:id', authorize(...HR_ROLES), async (req, res) => {
  try {
    const status = req.body?.status;
    if (status && !['preboarding','in_progress','completed','cancelled'].includes(status))
      return res.status(400).json({ success: false, message: 'Invalid onboarding status' });
    const r = await pool.query(
      `UPDATE onboarding_plans SET status=COALESCE($1,status), buddy_id=$2,
         probation_end_date=COALESCE($3::date,probation_end_date),
         completed_at=CASE WHEN $1='completed' THEN NOW() ELSE completed_at END, updated_at=NOW()
       WHERE id=$4 RETURNING id`, [status || null, req.body?.buddyId || null,
        dateOrNull(req.body?.probationEndDate, 'Probation end date'), req.params.id]);
    if (!r.rows.length) return res.status(404).json({ success: false, message: 'Plan not found' });
    res.json({ success: true, message: 'Onboarding plan updated' });
  } catch (err) {
    if (/must be a date/.test(err.message || '')) return res.status(400).json({ success: false, message: err.message });
    serverError(res, err);
  }
});

router.post('/plans/:id/tasks', authorize(...HR_ROLES), async (req, res) => {
  try {
    const title = String(req.body?.title || '').trim();
    const category = String(req.body?.category || 'hr');
    if (!title) return res.status(400).json({ success: false, message: 'Task title is required' });
    if (!TASK_CATEGORIES.includes(category)) return res.status(400).json({ success: false, message: 'Invalid task category' });
    const r = await pool.query(
      `INSERT INTO onboarding_tasks (plan_id,title,category,owner_id,due_date,sort_order)
       SELECT $1,$2,$3,$4,$5::date,COALESCE(MAX(sort_order),0)+10 FROM onboarding_tasks WHERE plan_id=$1
       RETURNING id AS "_id"`, [req.params.id, title, category, req.body?.ownerId || null,
        dateOrNull(req.body?.dueDate, 'Due date')]);
    res.status(201).json({ success: true, data: r.rows[0] });
  } catch (err) {
    if (/must be a date/.test(err.message || '')) return res.status(400).json({ success: false, message: err.message });
    serverError(res, err);
  }
});

router.patch('/plans/:id/tasks/:taskId', async (req, res) => {
  try {
    const access = await accessFor(req.user, req.params.id);
    if (!access.plan) return res.status(404).json({ success: false, message: 'Plan not found' });
    const task = (await pool.query(`SELECT * FROM onboarding_tasks WHERE id=$1 AND plan_id=$2`, [req.params.taskId, req.params.id])).rows[0];
    if (!task) return res.status(404).json({ success: false, message: 'Task not found' });
    const owner = String(task.owner_id) === String(req.user._id);
    if (!access.mayManage && !owner) return res.status(403).json({ success: false, message: 'Only the task owner or onboarding manager can update this task' });
    const status = req.body?.status || task.status;
    if (!TASK_STATUSES.includes(status)) return res.status(400).json({ success: false, message: 'Invalid task status' });
    const ownerId = access.mayManage && req.body?.ownerId !== undefined ? (req.body.ownerId || null) : task.owner_id;
    const due = access.mayManage && req.body?.dueDate !== undefined ? dateOrNull(req.body.dueDate, 'Due date') : task.due_date;
    const title = access.mayManage && req.body?.title ? String(req.body.title).trim() : task.title;
    const notes = req.body?.notes !== undefined ? String(req.body.notes || '').trim() || null : task.notes;
    await pool.query(
      `UPDATE onboarding_tasks SET title=$1,owner_id=$2,due_date=$3,status=$4,notes=$5,
         completed_by=CASE WHEN $4='completed' THEN $6::uuid ELSE NULL END,
         completed_at=CASE WHEN $4='completed' THEN COALESCE(completed_at,NOW()) ELSE NULL END,updated_at=NOW()
       WHERE id=$7`, [title, ownerId, due, status, notes, req.user._id, task.id]);
    res.json({ success: true, message: status === 'completed' ? 'Task completed' : 'Task updated' });
  } catch (err) {
    if (/must be a date/.test(err.message || '')) return res.status(400).json({ success: false, message: err.message });
    serverError(res, err);
  }
});

const merge = (body, values) => String(body).replace(/{{\s*([A-Za-z]+)\s*}}/g, (all, key) => values[key] ?? all);
const displayDate = value => value ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' }) : 'To be confirmed';

async function writePdf(filename, title, employeeName, content) {
  const destination = path.join(outputDir, filename);
  await new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 64, info: { Title: title, Author: process.env.COMPANY_NAME || 'Nxt People' } });
    const out = fs.createWriteStream(destination);
    out.on('finish', resolve); out.on('error', reject); doc.on('error', reject);
    doc.pipe(out);
    doc.fontSize(10).fillColor('#6b7280').text(process.env.COMPANY_NAME || 'Nxt People', { align: 'right' });
    doc.moveDown(2).fontSize(18).fillColor('#17113d').text(title, { align: 'center' });
    doc.moveDown(0.5).fontSize(10).fillColor('#6b7280').text(`Issued to ${employeeName}`, { align: 'center' });
    doc.moveDown(2).fontSize(11).fillColor('#1f2937').text(content, { lineGap: 6, align: 'left' });
    doc.moveDown(3).fontSize(9).fillColor('#9ca3af').text('Generated securely by Nxt People.', { align: 'center' });
    doc.end();
  });
  return destination;
}

router.post('/plans/:id/letters', authorize(...HR_ROLES), async (req, res) => {
  try {
    const letterType = String(req.body?.letterType || '');
    if (!LETTER_TYPES.includes(letterType)) return res.status(400).json({ success: false, message: 'Invalid letter type' });
    const context = (await pool.query(
      `SELECT p.*, e.first_name, e.last_name, e.designation, e.department, e.joining_date,
              t.id AS template_id, t.name AS template_name, t.body
         FROM onboarding_plans p JOIN employees e ON e.id=p.employee_id
         JOIN onboarding_letter_templates t ON t.letter_type=$2 WHERE p.id=$1`, [req.params.id, letterType])).rows[0];
    if (!context) return res.status(404).json({ success: false, message: 'Plan or letter template not found' });
    const employeeName = `${context.first_name || ''} ${context.last_name || ''}`.trim();
    const content = merge(context.body, {
      employeeName, designation: context.designation || 'Team Member', department: context.department || 'the organisation',
      joiningDate: displayDate(context.joining_date || context.joining_date),
      probationEndDate: displayDate(context.probation_extended_to || context.probation_end_date),
      effectiveDate: displayDate(req.body?.effectiveDate || new Date().toISOString().slice(0, 10)),
    });
    const inserted = (await pool.query(
      `INSERT INTO onboarding_letters (plan_id,letter_type,template_id,title,content,generated_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [req.params.id, letterType, context.template_id, context.template_name, content, req.user._id])).rows[0];
    const filename = `${letterType}-${inserted.id}.pdf`;
    try {
      await writePdf(filename, context.template_name, employeeName, content);
      await pool.query(`UPDATE onboarding_letters SET file_path=$1 WHERE id=$2`, [`onboarding/${filename}`, inserted.id]);
    } catch (err) {
      await pool.query(`DELETE FROM onboarding_letters WHERE id=$1`, [inserted.id]).catch(() => {});
      throw err;
    }
    await logAudit(req, { action: 'ISSUE', resource: 'Onboarding letter', resourceId: inserted.id,
      changes: { letterType, employeeId: context.employee_id } });
    res.status(201).json({ success: true, data: { _id: inserted.id }, message: `${context.template_name} generated` });
  } catch (err) { serverError(res, err); }
});

router.get('/plans/:id/letters/:letterId/file', async (req, res) => {
  try {
    const access = await accessFor(req.user, req.params.id);
    if (!access.mayRead) return res.status(access.plan ? 403 : 404).json({ success: false, message: 'Letter not available' });
    const row = (await pool.query(`SELECT file_path,letter_type FROM onboarding_letters WHERE id=$1 AND plan_id=$2 AND status='issued'`,
      [req.params.letterId, req.params.id])).rows[0];
    if (!row?.file_path) return res.status(404).json({ success: false, message: 'Letter file not found' });
    const file = path.resolve(path.join(__dirname, '..', 'uploads'), row.file_path);
    if (!file.startsWith(path.resolve(outputDir)) || !fs.existsSync(file)) return res.status(404).json({ success: false, message: 'Letter file not found' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${row.letter_type}-letter.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(file).pipe(res);
  } catch (err) { serverError(res, err); }
});

router.post('/plans/:id/probation/review', async (req, res) => {
  try {
    const access = await accessFor(req.user, req.params.id);
    if (!access.plan) return res.status(404).json({ success: false, message: 'Plan not found' });
    if (!access.mayManage) return res.status(403).json({ success: false, message: 'Only the reporting manager or HR can submit this review' });
    const recommendation = String(req.body?.recommendation || '');
    const comments = String(req.body?.comments || '').trim();
    const rating = Number(req.body?.rating);
    if (!['confirm','extend'].includes(recommendation) || !comments || !Number.isFinite(rating) || rating < 1 || rating > 5)
      return res.status(400).json({ success: false, message: 'Add a 1–5 rating, recommendation and review comments' });
    const review = { rating, recommendation, comments, reviewedBy: req.user._id, reviewedAt: new Date().toISOString() };
    await pool.query(`UPDATE onboarding_plans SET probation_review=$1::jsonb,probation_status='reviewed',updated_at=NOW() WHERE id=$2`,
      [JSON.stringify(review), req.params.id]);
    res.json({ success: true, message: 'Probation review sent to HR' });
  } catch (err) { serverError(res, err); }
});

router.post('/plans/:id/probation/decision', authorize(...HR_ROLES), async (req, res) => {
  try {
    const decision = String(req.body?.decision || '');
    if (!['confirmed','extended'].includes(decision)) return res.status(400).json({ success: false, message: 'Choose confirm or extend' });
    const extendedTo = decision === 'extended' ? dateOrNull(req.body?.extendedTo, 'Extension date') : null;
    if (decision === 'extended' && !extendedTo) return res.status(400).json({ success: false, message: 'Choose the new probation end date' });
    const r = await pool.query(
      `UPDATE onboarding_plans SET probation_status=$1,probation_extended_to=$2,
         probation_review=probation_review || jsonb_build_object('decisionComment',$3::text,'decidedBy',$4::text,'decidedAt',NOW()::text),updated_at=NOW()
       WHERE id=$5 RETURNING id`, [decision, extendedTo, String(req.body?.comment || '').trim(), req.user._id, req.params.id]);
    if (!r.rows.length) return res.status(404).json({ success: false, message: 'Plan not found' });
    res.json({ success: true, message: decision === 'confirmed' ? 'Employment confirmed' : 'Probation extended' });
  } catch (err) {
    if (/must be a date/.test(err.message || '')) return res.status(400).json({ success: false, message: err.message });
    serverError(res, err);
  }
});

module.exports = router;
