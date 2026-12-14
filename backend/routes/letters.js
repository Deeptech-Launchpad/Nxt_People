/**
 * routes/letters.js — letter templates, bulk letters and e-signature,
 * mounted at /api/letters.
 *
 *   HR      GET /placeholders, GET/POST /templates, PUT/DELETE /templates/:id,
 *           POST /templates/preview, GET /employees, POST /generate,
 *           GET /issued, GET /batches, GET /batches/:id/zip,
 *           POST /:id/void, POST /:id/remind, GET/PUT /settings,
 *           POST /requests/:requestId/fulfil
 *   Anyone  GET /my, GET /:id/pdf, GET /:id/trail (own letter, or HR),
 *           POST /:id/sign, POST /:id/decline (own letter)
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { isFullAccess } = require('../utils/roles');
const L = require('../utils/letters');
const { createNotification } = require('./notifications');

const HR = ['admin', 'director', 'hr_admin'];
const CATEGORIES = ['appointment', 'offer', 'confirmation', 'increment', 'relieving', 'experience', 'employment_verification', 'warning', 'custom'];
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const fail = (res, err) => (err.status ? res.status(err.status).json({ success: false, message: err.message }) : serverError(res, err));
const full = (req) => isFullAccess(req.user.role);

router.use(protect);

/* ── Templates ───────────────────────────────────────────────────────── */

const TPL_COLS = `t.id, t.name, t.category, t.title, t.body, t.requires_signature AS "requiresSignature",
  t.signatory_name AS "signatoryName", t.signatory_designation AS "signatoryDesignation", t.is_active AS "isActive",
  t.updated_at AS "updatedAt"`;

function cleanTemplate(b) {
  const name = String(b.name || '').trim();
  const title = String(b.title || '').trim();
  const body = String(b.body || '').replace(/\r\n/g, '\n').trim();
  if (!name || name.length > 120) throw bad('Give the template a name (up to 120 characters).');
  if (!title || title.length > 200) throw bad('Give the letter a heading (up to 200 characters).');
  if (!body) throw bad('The letter text is empty.');
  if (body.length > 20000) throw bad('The letter text is too long.');
  const category = CATEGORIES.includes(b.category) ? b.category : 'custom';
  const unknown = L.unknownTokens(`${title}\n${body}`);
  if (unknown.length) throw bad(`Unknown placeholder${unknown.length > 1 ? 's' : ''}: ${unknown.map(u => `{{${u}}}`).join(', ')}. Use the list, or {{input.name}} for a value you type when issuing.`);
  return {
    name, title, body, category, requiresSignature: !!b.requiresSignature,
    signatoryName: String(b.signatoryName || '').trim().slice(0, 120) || null,
    signatoryDesignation: String(b.signatoryDesignation || '').trim().slice(0, 120) || null,
    isActive: b.isActive !== false,
  };
}

const withInputs = (t) => ({ ...t, inputs: L.inputKeys(t.title, t.body) });

router.get('/placeholders', authorize(...HR), (req, res) => {
  res.json({ success: true, data: L.PLACEHOLDERS.map(([key, label]) => ({ key, label })), categories: CATEGORIES });
});

router.get('/templates', authorize(...HR), async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT ${TPL_COLS}, (SELECT COUNT(*)::int FROM generated_letters g WHERE g.template_id = t.id) AS "usedCount"
         FROM letter_templates t ${req.query.all === 'true' ? '' : 'WHERE t.is_active'} ORDER BY t.is_active DESC, t.name`);
    res.json({ success: true, data: r.rows.map(withInputs) });
  } catch (err) { fail(res, err); }
});

router.post('/templates', authorize(...HR), async (req, res) => {
  try {
    const t = cleanTemplate(req.body);
    const r = await pool.query(
      `INSERT INTO letter_templates AS t (name, category, title, body, requires_signature, signatory_name, signatory_designation, is_active, created_by, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING ${TPL_COLS}`,
      [t.name, t.category, t.title, t.body, t.requiresSignature, t.signatoryName, t.signatoryDesignation, t.isActive, req.user._id]);
    await logAudit(req, { action: 'CREATE', resource: 'letter_templates', resourceId: r.rows[0].id, changes: { summary: `Letter template "${t.name}" created` } });
    res.status(201).json({ success: true, data: withInputs(r.rows[0]) });
  } catch (err) { fail(res, err); }
});

router.put('/templates/:id', authorize(...HR), async (req, res) => {
  try {
    const t = cleanTemplate(req.body);
    const r = await pool.query(
      `UPDATE letter_templates t SET name=$1, category=$2, title=$3, body=$4, requires_signature=$5, signatory_name=$6,
              signatory_designation=$7, is_active=$8, updated_by=$9, updated_at=NOW() WHERE id=$10 RETURNING ${TPL_COLS}`,
      [t.name, t.category, t.title, t.body, t.requiresSignature, t.signatoryName, t.signatoryDesignation, t.isActive, req.user._id, req.params.id]);
    if (!r.rows[0]) throw bad('Template not found', 404);
    await logAudit(req, { action: 'UPDATE', resource: 'letter_templates', resourceId: req.params.id, changes: { summary: `Letter template "${t.name}" updated` } });
    res.json({ success: true, data: withInputs(r.rows[0]) });
  } catch (err) { fail(res, err); }
});

router.delete('/templates/:id', authorize(...HR), async (req, res) => {
  try {
    // Issued letters keep their own copy of the text, but the link back to
    // the template is useful history: a used template is switched off.
    const used = (await pool.query(`SELECT COUNT(*)::int AS n FROM generated_letters WHERE template_id = $1`, [req.params.id])).rows[0].n;
    if (used) {
      await pool.query(`UPDATE letter_templates SET is_active = FALSE, updated_at = NOW() WHERE id = $1`, [req.params.id]);
      return res.json({ success: true, message: `Switched off; ${used} letter(s) were issued from it.` });
    }
    await pool.query(`DELETE FROM letter_templates WHERE id = $1`, [req.params.id]);
    await logAudit(req, { action: 'DELETE', resource: 'letter_templates', resourceId: req.params.id });
    res.json({ success: true, message: 'Template deleted' });
  } catch (err) { fail(res, err); }
});

/* Preview a saved template, or unsaved text from the editor, for one employee. */
router.post('/templates/preview', authorize(...HR), async (req, res) => {
  try {
    let tpl;
    if (req.body.templateId) {
      tpl = (await pool.query(`SELECT * FROM letter_templates WHERE id = $1`, [req.body.templateId])).rows[0];
      if (!tpl) throw bad('Template not found', 404);
    } else {
      const t = cleanTemplate({ name: 'Preview', ...req.body });
      tpl = { title: t.title, body: t.body, requires_signature: t.requiresSignature, signatory_name: t.signatoryName, signatory_designation: t.signatoryDesignation };
    }
    if (!req.body.employeeId) throw bad('Pick an employee to preview with.');
    const { ctx, employee } = await L.buildContext(req.body.employeeId, req.body.extra || {});
    ctx['signatory.name'] = tpl.signatory_name || 'HR Department';
    ctx['signatory.designation'] = tpl.signatory_designation || '';
    ctx['letter.refNo'] = 'LTR/PREVIEW';
    const title = L.render(tpl.title, ctx);
    const body = L.render(tpl.body, ctx);
    const missing = [...new Set([...title.missing, ...body.missing])].filter(k => k !== 'signatory.designation');
    const requiresSignature = req.body.requiresSignature === undefined ? tpl.requires_signature : !!req.body.requiresSignature;
    if (req.body.format === 'pdf') {
      const row = { ref_no: 'LTR/PREVIEW', title: title.text, body: body.text, signatory_name: ctx['signatory.name'], signatory_designation: ctx['signatory.designation'], requires_signature: requiresSignature, issued_at: new Date() };
      const buf = await L.toBuffer(doc => L.drawLetter(doc, L.pdfFields(row, employee)));
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="preview.pdf"' });
      return res.send(buf);
    }
    res.json({ success: true, data: { title: title.text, body: body.text, missing, missingText: missing.length ? L.missingLabel(missing) : '' } });
  } catch (err) { fail(res, err); }
});

/* ── Issue ───────────────────────────────────────────────────────────── */

router.get('/employees', authorize(...HR), async (req, res) => {
  try {
    const scope = req.query.scope === 'exited' ? `e.status IN ('resigned','terminated','relieved','inactive')`
      : req.query.scope === 'all' ? 'TRUE' : `e.status IN ('active','notice_period')`;
    const r = await pool.query(
      `SELECT e.id, e.employee_id AS code, TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS name, e.department, e.designation,
              e.work_location AS location, e.status, e.login_enabled AS "canSignIn"
         FROM employees e WHERE e.deleted_at IS NULL AND ${scope} ORDER BY e.first_name, e.last_name`);
    res.json({ success: true, data: r.rows });
  } catch (err) { fail(res, err); }
});

router.post('/generate', authorize(...HR), async (req, res) => {
  try {
    const tpl = (await pool.query(`SELECT * FROM letter_templates WHERE id = $1 AND is_active`, [req.body.templateId])).rows[0];
    if (!tpl) throw bad('Choose an active template.');
    const ids = [...new Set((Array.isArray(req.body.employeeIds) ? req.body.employeeIds : []).map(String))];
    if (!ids.length) throw bad('Pick at least one employee.');
    if (ids.length > 500) throw bad('Up to 500 letters at a time.');
    const extra = req.body.extra && typeof req.body.extra === 'object' ? req.body.extra : {};
    const batch = (await pool.query(`INSERT INTO letter_batches (template_id, total, created_by) VALUES ($1,$2,$3) RETURNING id`, [tpl.id, ids.length, req.user._id])).rows[0];

    const issued = [];
    const failed = [];
    for (const employeeId of ids) {
      try {
        const g = await L.issueLetter({ template: tpl, employeeId, extra, issuedBy: req.user._id, batchId: batch.id, requiresSignature: req.body.requiresSignature });
        issued.push({ employeeId, letterId: g.id, refNo: g.ref_no });
      } catch (err) {
        const who = (await pool.query(`SELECT employee_id AS code, TRIM(CONCAT(first_name, ' ', last_name)) AS name FROM employees WHERE id = $1`, [employeeId]).catch(() => ({ rows: [] }))).rows[0];
        failed.push({ employeeId, name: who ? `${who.code} - ${who.name}` : employeeId, reason: err.status ? err.message : 'Could not create the letter' });
        if (!err.status) console.error('[letters] issue failed', err);
      }
    }
    await pool.query(`UPDATE letter_batches SET issued = $2, failed = $3::jsonb WHERE id = $1`, [batch.id, issued.length, JSON.stringify(failed)]);
    await logAudit(req, { action: 'CREATE', resource: 'generated_letters', resourceId: batch.id, changes: { summary: `Issued ${issued.length} "${tpl.name}" letter(s)${failed.length ? `, ${failed.length} failed` : ''}`, template: tpl.name } });
    res.status(201).json({
      success: true, data: { batchId: batch.id, issued, failed },
      message: `${issued.length} letter${issued.length === 1 ? '' : 's'} issued${failed.length ? `, ${failed.length} could not be made` : ''}`,
    });
  } catch (err) { fail(res, err); }
});

const LETTER_COLS = `g.id, g.ref_no AS "refNo", g.category, g.title, g.status, g.requires_signature AS "requiresSignature", g.auto,
  g.issued_at AS "issuedAt", g.viewed_at AS "viewedAt", g.signed_at AS "signedAt", g.signed_name AS "signedName",
  g.declined_reason AS "declinedReason", g.voided_reason AS "voidedReason", g.emailed_at AS "emailedAt",
  g.batch_id AS "batchId", (g.signed_doc_id IS NOT NULL) AS "hasSigned"`;

router.get('/issued', authorize(...HR), async (req, res) => {
  try {
    const where = ['TRUE'];
    const params = [];
    const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
    if (req.query.status) add('g.status = ?', req.query.status);
    if (req.query.templateId) add('g.template_id = ?', req.query.templateId);
    if (req.query.batchId) add('g.batch_id = ?', req.query.batchId);
    if (req.query.employeeId) add('g.employee_id = ?', req.query.employeeId);
    if (req.query.q) add(`(g.ref_no ILIKE ? OR e.first_name ILIKE $${params.length + 1} OR e.last_name ILIKE $${params.length + 1} OR e.employee_id ILIKE $${params.length + 1} OR g.title ILIKE $${params.length + 1})`, `%${req.query.q}%`);
    const r = await pool.query(
      `SELECT ${LETTER_COLS}, e.id AS "employeeId", e.employee_id AS "employeeCode", TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS "employeeName",
              NULLIF(TRIM(CONCAT(i.first_name, ' ', i.last_name)), '') AS "issuedBy"
         FROM generated_letters g JOIN employees e ON e.id = g.employee_id LEFT JOIN employees i ON i.id = g.issued_by
        WHERE ${where.join(' AND ')} ORDER BY g.issued_at DESC LIMIT 500`, params);
    const counts = (await pool.query(`SELECT status, COUNT(*)::int AS n FROM generated_letters GROUP BY status`)).rows;
    res.json({ success: true, data: r.rows, counts: Object.fromEntries(counts.map(c => [c.status, c.n])) });
  } catch (err) { fail(res, err); }
});

router.get('/batches', authorize(...HR), async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT b.id, b.total, b.issued, b.failed, b.created_at AS "createdAt", t.name AS "templateName",
              NULLIF(TRIM(CONCAT(c.first_name, ' ', c.last_name)), '') AS "createdBy"
         FROM letter_batches b LEFT JOIN letter_templates t ON t.id = b.template_id LEFT JOIN employees c ON c.id = b.created_by
        ORDER BY b.created_at DESC LIMIT 30`);
    res.json({ success: true, data: r.rows });
  } catch (err) { fail(res, err); }
});

/* Every letter of one run in a ZIP, for printing or sending on. */
router.get('/batches/:id/zip', authorize(...HR), async (req, res) => {
  try {
    const rows = (await pool.query(
      `SELECT g.ref_no, g.title, COALESCE(g.signed_doc_id, g.original_doc_id) AS doc_id, e.employee_id AS code
         FROM generated_letters g JOIN employees e ON e.id = g.employee_id WHERE g.batch_id = $1 AND g.status <> 'void' ORDER BY e.employee_id`, [req.params.id])).rows;
    if (!rows.length) throw bad('No letters in this run.', 404);
    const archiver = require('archiver');
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="letters-${req.params.id.slice(0, 8)}.zip"` });
    const zip = archiver('zip', { zlib: { level: 6 } });
    zip.on('error', (err) => { console.error('[letters] zip', err); res.end(); });
    zip.pipe(res);
    for (const r of rows) {
      const buf = await L.readLetterFile(r.doc_id);
      if (buf) zip.append(buf, { name: `${r.code || 'employee'} ${r.title} ${r.ref_no.replace(/\//g, '-')}.pdf`.replace(/[\\/:*?"<>|]+/g, ' ') });
    }
    await logAudit(req, { action: 'EXPORT', resource: 'generated_letters', resourceId: req.params.id, changes: { summary: `Downloaded ${rows.length} letters as ZIP` } }).catch(() => {});
    await zip.finalize();
  } catch (err) { if (!res.headersSent) fail(res, err); }
});

/* Answer an employee's letter request with a letter made from a template. */
router.post('/requests/:requestId/fulfil', authorize(...HR), async (req, res) => {
  try {
    const rq = (await pool.query(`SELECT * FROM hr_letter_requests WHERE id = $1`, [req.params.requestId])).rows[0];
    if (!rq) throw bad('Request not found', 404);
    if (['issued', 'rejected'].includes(rq.status)) throw bad('This request is already closed.');
    const tpl = (await pool.query(`SELECT * FROM letter_templates WHERE id = $1 AND is_active`, [req.body.templateId])).rows[0];
    if (!tpl) throw bad('Choose an active template.');
    const extra = { purpose: rq.purpose || 'official purposes', ...(req.body.extra || {}) };
    const g = await L.issueLetter({ template: tpl, employeeId: rq.employee_id, extra, issuedBy: req.user._id, requestId: rq.id, requiresSignature: req.body.requiresSignature });
    await pool.query(
      `UPDATE hr_letter_requests SET status = 'issued', processed_by = $2, processed_at = NOW(), generated_letter_id = $3 WHERE id = $1`,
      [rq.id, req.user._id, g.id]);
    await L.logEvent(g.id, 'fulfilled', { actorId: req.user._id, detail: { requestId: rq.id } });
    await logAudit(req, { action: 'UPDATE', resource: 'hr_letter_requests', resourceId: rq.id, changes: { summary: `Letter request answered with ${g.ref_no}` } });
    res.json({ success: true, message: `Letter ${g.ref_no} issued`, data: { letterId: g.id, refNo: g.ref_no } });
  } catch (err) { fail(res, err); }
});

/* ── Settings ────────────────────────────────────────────────────────── */

router.get('/settings', authorize(...HR), async (req, res) => {
  try {
    const s = (await pool.query(`SELECT auto_relieving AS "autoRelieving", relieving_template_id AS "relievingTemplateId", email_if_no_login AS "emailIfNoLogin" FROM letter_settings WHERE id = 1`)).rows[0];
    res.json({ success: true, data: s || { autoRelieving: false, relievingTemplateId: null, emailIfNoLogin: true } });
  } catch (err) { fail(res, err); }
});

router.put('/settings', authorize(...HR), async (req, res) => {
  try {
    const auto = !!req.body.autoRelieving;
    const tplId = req.body.relievingTemplateId || null;
    if (auto && !tplId) throw bad('Choose the template for the automatic relieving letter.');
    if (tplId && !(await pool.query(`SELECT 1 FROM letter_templates WHERE id = $1 AND is_active`, [tplId])).rows[0]) throw bad('That template is not active.');
    await pool.query(
      `INSERT INTO letter_settings (id, auto_relieving, relieving_template_id, email_if_no_login, updated_by, updated_at) VALUES (1,$1,$2,$3,$4,NOW())
       ON CONFLICT (id) DO UPDATE SET auto_relieving = $1, relieving_template_id = $2, email_if_no_login = $3, updated_by = $4, updated_at = NOW()`,
      [auto, tplId, req.body.emailIfNoLogin !== false, req.user._id]);
    await logAudit(req, { action: 'UPDATE', resource: 'letter_settings', resourceId: '1', changes: { autoRelieving: auto, relievingTemplateId: tplId } });
    res.json({ success: true, message: 'Settings saved' });
  } catch (err) { fail(res, err); }
});

/* ── The employee's own letters ──────────────────────────────────────── */

router.get('/my', async (req, res) => {
  try {
    const r = await pool.query(`SELECT ${LETTER_COLS} FROM generated_letters g WHERE g.employee_id = $1 ORDER BY g.issued_at DESC`, [req.user._id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { fail(res, err); }
});

async function letterFor(req) {
  const g = (await pool.query(`SELECT * FROM generated_letters WHERE id = $1`, [req.params.id])).rows[0];
  if (!g) throw bad('Letter not found', 404);
  const own = String(g.employee_id) === String(req.user._id);
  if (!own && !full(req)) throw bad('Letter not found', 404);
  return { g, own };
}

router.get('/:id/pdf', async (req, res) => {
  try {
    const { g, own } = await letterFor(req);
    const signed = req.query.version !== 'original' && g.signed_doc_id;
    const buf = await L.readLetterFile(signed ? g.signed_doc_id : g.original_doc_id);
    if (!buf) throw bad('The letter file is missing from the server.', 404);
    if (own && !g.viewed_at) {
      await pool.query(`UPDATE generated_letters SET viewed_at = NOW() WHERE id = $1 AND viewed_at IS NULL`, [g.id]);
      await L.logEvent(g.id, 'viewed', { actorId: req.user._id, ip: req.ip, userAgent: req.get('user-agent') });
    } else if (!own) {
      await logAudit(req, { action: 'VIEW', resource: 'generated_letters', resourceId: g.id, changes: { summary: `Viewed letter ${g.ref_no}` } }).catch(() => {});
    }
    const name = `${g.title} ${g.ref_no.replace(/\//g, '-')}${signed ? ' signed' : ''}.pdf`.replace(/[^\w .-]+/g, ' ');
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="${name}"`, 'Cache-Control': 'private, no-store' });
    res.send(buf);
  } catch (err) { fail(res, err); }
});

router.get('/:id/trail', async (req, res) => {
  try {
    const { g } = await letterFor(req);
    const events = await L.eventsFor(g.id);
    res.json({
      success: true,
      data: {
        refNo: g.ref_no, title: g.title, status: g.status, originalSha256: g.original_sha256, signedSha256: g.signed_sha256,
        signedName: g.signed_name, signedAt: g.signed_at, signedIp: g.signed_ip,
        events: events.map(e => ({ event: e.event, label: e.label, at: e.at, actor: e.actor, ip: e.ip, detail: e.detail })),
      },
    });
  } catch (err) { fail(res, err); }
});

router.post('/:id/sign', async (req, res) => {
  try {
    const r = await L.signLetter(req.params.id, req.user._id, {
      typedName: req.body.typedName, consent: req.body.consent === true, ip: req.ip, userAgent: req.get('user-agent'),
    });
    await logAudit(req, { action: 'UPDATE', resource: 'generated_letters', resourceId: req.params.id, changes: { summary: 'Signed letter electronically' } }).catch(() => {});
    res.json({ success: true, message: 'Signed. A signed copy is in your Documents.', data: r });
  } catch (err) { fail(res, err); }
});

router.post('/:id/decline', async (req, res) => {
  try {
    const { g, own } = await letterFor(req);
    if (!own) throw bad('Only the employee can decline their letter.', 403);
    if (g.status !== 'pending_signature') throw bad('This letter is not waiting for your signature.');
    const reason = String(req.body.reason || '').trim().slice(0, 1000);
    if (!reason) throw bad('Tell HR why you are not signing.');
    await pool.query(`UPDATE generated_letters SET status = 'declined', declined_reason = $2, declined_at = NOW() WHERE id = $1`, [g.id, reason]);
    await L.logEvent(g.id, 'declined', { actorId: req.user._id, ip: req.ip, userAgent: req.get('user-agent'), detail: { reason } });
    if (g.issued_by) await createNotification(g.issued_by, 'alert', `Letter declined: ${g.title}`, `${g.ref_no}: ${reason}`, '/more-services/hr-letters/issue').catch(() => {});
    res.json({ success: true, message: 'HR has been told.' });
  } catch (err) { fail(res, err); }
});

router.post('/:id/remind', authorize(...HR), async (req, res) => {
  try {
    const { g } = await letterFor(req);
    if (g.status !== 'pending_signature') throw bad('Only a letter waiting for a signature can be chased.');
    await createNotification(g.employee_id, 'alert', `Reminder: please sign ${g.title}`, `${g.ref_no} is waiting for your signature.`, '/more-services/hr-letters/my-letters');
    await L.logEvent(g.id, 'reminded', { actorId: req.user._id });
    res.json({ success: true, message: 'Reminder sent' });
  } catch (err) { fail(res, err); }
});

router.post('/:id/void', authorize(...HR), async (req, res) => {
  try {
    const { g } = await letterFor(req);
    if (g.status === 'void') throw bad('Already withdrawn.');
    const reason = String(req.body.reason || '').trim().slice(0, 1000);
    if (!reason) throw bad('Give a reason for withdrawing the letter.');
    await pool.query(`UPDATE generated_letters SET status = 'void', voided_reason = $2, voided_at = NOW(), voided_by = $3 WHERE id = $1`, [g.id, reason, req.user._id]);
    // The files stay (they are evidence) but are labelled, so nobody relies on them.
    await pool.query(`UPDATE employee_documents SET name = name || ' (withdrawn)' WHERE id = ANY($1) AND name NOT LIKE '%(withdrawn)'`, [[g.original_doc_id, g.signed_doc_id].filter(Boolean)]);
    await L.logEvent(g.id, 'voided', { actorId: req.user._id, detail: { reason } });
    if (g.status === 'pending_signature') {
      await createNotification(g.employee_id, 'info', `Letter withdrawn: ${g.title}`, `${g.ref_no} no longer needs your signature.`, '/more-services/hr-letters/my-letters').catch(() => {});
    }
    await logAudit(req, { action: 'UPDATE', resource: 'generated_letters', resourceId: g.id, changes: { summary: `Withdrew letter ${g.ref_no}: ${reason}` } });
    res.json({ success: true, message: 'Letter withdrawn' });
  } catch (err) { fail(res, err); }
});

module.exports = router;
