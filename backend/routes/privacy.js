/* Privacy, consent and data rights (plan #169–#172).
 *
 * Everybody
 *   GET  /api/privacy/notice                  the current notice and whether I have accepted it
 *   POST /api/privacy/notice/accept
 *   GET  /api/privacy/my-data                 download everything held about me (JSON)
 *   GET  /api/privacy/requests/my             my data requests
 *   POST /api/privacy/requests                {kind: access|correction|erasure|restrict, details}
 * HR (admin, director, hr_admin)
 *   GET/PUT /api/privacy/settings             pay privacy, candidate retention
 *   POST /api/privacy/notice/publish          {title, body}  a new version everybody must accept
 *   GET  /api/privacy/consents                who has accepted the current notice
 *   GET  /api/privacy/requests                all requests;  PUT /requests/:id  {status, note}
 *   GET  /api/privacy/retention/preview       candidates that would be anonymised
 *   POST /api/privacy/retention/run           {confirm:true}  anonymise them
 *   GET/POST/PUT /api/privacy/incidents       the incident register;  POST /incidents/:id/notify
 *
 * Erasure requests are never carried out automatically: payroll, tax and
 * attendance records have to be kept by law for years, so HR reviews each one
 * and records the answer. Retention clean-up anonymises (never deletes rows)
 * and touches only rejected job candidates. */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { createNotification } = require('./notifications');

const router = express.Router();
router.use(protect);

const HR = ['admin', 'director', 'hr_admin'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (res, m, c = 400) => res.status(c).json({ success: false, message: m });
const SECRET_KEY = /pass|token|secret|hash|mfa|otp|salt|refresh/i;
const strip = (row) => Object.fromEntries(Object.entries(row).filter(([k]) => !SECRET_KEY.test(k)));

/* ── Notice and consent ───────────────────────────────────────────────── */

async function currentNotice() {
  return (await pool.query(`SELECT id, version, title, body, published_at AS "publishedAt" FROM privacy_notices ORDER BY version DESC LIMIT 1`)).rows[0] || null;
}

router.get('/notice', async (req, res) => {
  try {
    const n = await currentNotice();
    if (!n) return res.json({ success: true, data: { notice: null, accepted: true } });
    const c = (await pool.query(`SELECT accepted_at AS "acceptedAt" FROM privacy_consents WHERE employee_id=$1 AND notice_id=$2`, [req.user._id, n.id])).rows[0];
    res.json({ success: true, data: { notice: n, accepted: !!c, acceptedAt: c?.acceptedAt || null } });
  } catch (err) { serverError(res, err); }
});

router.post('/notice/accept', async (req, res) => {
  try {
    const n = await currentNotice();
    if (!n) return bad(res, 'There is no privacy notice to accept yet.', 404);
    // A person can only accept what is current; an old version cannot be accepted by mistake.
    await pool.query(`INSERT INTO privacy_consents (employee_id, notice_id, ip) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [req.user._id, n.id, String(req.ip || '').slice(0, 64)]);
    res.json({ success: true, message: 'Thank you. Your agreement is recorded.' });
  } catch (err) { serverError(res, err); }
});

router.post('/notice/publish', authorize(...HR), async (req, res) => {
  try {
    const title = String(req.body?.title || '').trim().slice(0, 160);
    const body = String(req.body?.body || '').trim();
    if (title.length < 3) return bad(res, 'Give the notice a title.');
    if (body.length < 40) return bad(res, 'The notice needs some actual text (at least a few sentences).');
    if (body.length > 20000) return bad(res, 'That is too long for a notice. Keep it under 20,000 characters.');
    const v = Number((await pool.query(`SELECT COALESCE(MAX(version),0)+1 AS v FROM privacy_notices`)).rows[0].v);
    const r = await pool.query(`INSERT INTO privacy_notices (version, title, body, published_by) VALUES ($1,$2,$3,$4) RETURNING id`, [v, title, body, req.user._id]);
    await logAudit(req, { action: 'CREATE', resource: 'Privacy notice', resourceId: r.rows[0].id,
      changes: { summary: `published privacy notice version ${v}`, fields: [{ field: 'version', from: v - 1, to: v }] } });
    res.status(201).json({ success: true, message: `Version ${v} published. Everyone will be asked to accept it.`, version: v });
  } catch (err) { serverError(res, err); }
});

router.get('/consents', authorize(...HR), async (req, res) => {
  try {
    const n = await currentNotice();
    if (!n) return res.json({ success: true, data: { notice: null, accepted: 0, pending: [], total: 0 } });
    const rows = (await pool.query(
      `SELECT e.id AS "_id", e.first_name AS "firstName", e.last_name AS "lastName", e.employee_id AS code, e.department,
              c.accepted_at AS "acceptedAt"
         FROM employees e LEFT JOIN privacy_consents c ON c.employee_id = e.id AND c.notice_id = $1
        WHERE e.status = 'active' AND e.deleted_at IS NULL ORDER BY e.first_name`, [n.id])).rows;
    const pending = rows.filter(r => !r.acceptedAt);
    res.json({ success: true, data: { notice: { version: n.version, title: n.title, publishedAt: n.publishedAt }, total: rows.length, accepted: rows.length - pending.length, pending: pending.slice(0, 300) } });
  } catch (err) { serverError(res, err); }
});

/* ── Settings (pay privacy, retention) ────────────────────────────────── */

const SETTINGS_SQL = `SELECT managers_see_team_pay AS "managersSeeTeamPay", candidate_retention_months AS "candidateRetentionMonths" FROM privacy_settings WHERE id = 1`;

router.get('/settings', authorize(...HR), async (req, res) => {
  try { res.json({ success: true, data: (await pool.query(SETTINGS_SQL)).rows[0] }); } catch (err) { serverError(res, err); }
});

router.put('/settings', authorize(...HR), async (req, res) => {
  try {
    const b = req.body || {};
    const before = (await pool.query(SETTINGS_SQL)).rows[0];
    let months = null;
    if (b.candidateRetentionMonths !== '' && b.candidateRetentionMonths != null) {
      months = Number(b.candidateRetentionMonths);
      if (!Number.isInteger(months) || months < 1 || months > 120) return bad(res, 'Keep rejected candidates for 1 to 120 months, or leave it empty to keep them.');
    }
    const next = { managersSeeTeamPay: b.managersSeeTeamPay !== false, candidateRetentionMonths: months };
    await pool.query(`UPDATE privacy_settings SET managers_see_team_pay=$1, candidate_retention_months=$2, updated_by=$3, updated_at=NOW() WHERE id=1`,
      [next.managersSeeTeamPay, next.candidateRetentionMonths, req.user._id]);
    await logAudit(req, { action: 'UPDATE', resource: 'Privacy settings', resourceId: 'privacy',
      changes: { section: 'privacy', summary: 'privacy settings',
        fields: Object.keys(next).filter(k => String(before[k]) !== String(next[k])).map(k => ({ field: k, from: before[k], to: next[k] })) } });
    res.json({ success: true, message: 'Saved', data: next });
  } catch (err) { serverError(res, err); }
});

/* ── My data ──────────────────────────────────────────────────────────── */

router.get('/my-data', async (req, res) => {
  try {
    const id = req.user._id;
    const grab = async (sql, params = [id]) => { try { return (await pool.query(sql, params)).rows.map(strip); } catch { return []; } };
    const profile = (await grab(`SELECT * FROM employees WHERE id = $1`))[0] || {};
    const data = {
      exportedAt: new Date().toISOString(),
      note: 'Everything the HR system holds about you. Passwords and security secrets are never included.',
      profile,
      leaves: await grab(`SELECT leave_type, start_date::text, end_date::text, status, reason, created_at FROM leaves WHERE employee_id = $1 ORDER BY start_date DESC`),
      attendance: await grab(`SELECT date::text, check_in, check_out, working_hours, status, late_minutes, check_in_location, work_mode FROM attendance WHERE employee_id = $1 ORDER BY date DESC`),
      regularizations: await grab(`SELECT * FROM attendance_regularizations WHERE employee_id = $1 ORDER BY created_at DESC`),
      payslips: await grab(`SELECT pay_year, pay_month, status, gross_earnings, total_deductions, net_pay FROM payroll_payslips WHERE employee_id = $1 ORDER BY pay_year DESC, pay_month DESC`),
      overtime: await grab(`SELECT work_date::text, hours, status, reason FROM overtime_entries WHERE employee_id = $1 ORDER BY work_date DESC`),
      shiftSwaps: await grab(`SELECT swap_date::text, status, reason FROM shift_swaps WHERE requester_id = $1 OR partner_id = $1`),
      privacyConsents: await grab(`SELECT n.version, n.title, c.accepted_at FROM privacy_consents c JOIN privacy_notices n ON n.id = c.notice_id WHERE c.employee_id = $1`),
      dataRequests: await grab(`SELECT kind, status, details, response_note, created_at FROM data_requests WHERE employee_id = $1`),
    };
    await logAudit(req, { action: 'READ', resource: 'My data export', resourceId: String(id), changes: { summary: 'downloaded own personal data' } }).catch(() => {});
    res.setHeader('Content-Disposition', `attachment; filename="my-data-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(data);
  } catch (err) { serverError(res, err); }
});

/* ── Data requests ────────────────────────────────────────────────────── */

const REQ_SQL = `
  SELECT r.id AS "_id", r.kind, r.details, r.status, r.response_note AS "responseNote", r.created_at AS "createdAt",
         r.due_at AS "dueAt", r.handled_at AS "handledAt",
         json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name, 'employeeId', e.employee_id) AS employee,
         (SELECT first_name FROM employees h WHERE h.id = r.handled_by) AS "handledBy"
    FROM data_requests r JOIN employees e ON e.id = r.employee_id`;

router.get('/requests/my', async (req, res) => {
  try { res.json({ success: true, data: (await pool.query(`${REQ_SQL} WHERE r.employee_id = $1 ORDER BY r.created_at DESC`, [req.user._id])).rows }); }
  catch (err) { serverError(res, err); }
});

router.post('/requests', async (req, res) => {
  try {
    const kind = req.body?.kind;
    if (!['access', 'correction', 'erasure', 'restrict'].includes(kind)) return bad(res, 'Choose what you are asking for.');
    const details = String(req.body?.details || '').trim().slice(0, 2000);
    if (kind !== 'access' && details.length < 10) return bad(res, 'Tell us a little more so HR can act on it.');
    const open = await pool.query(`SELECT 1 FROM data_requests WHERE employee_id=$1 AND kind=$2 AND status IN ('open','in_progress')`, [req.user._id, kind]);
    if (open.rowCount) return bad(res, 'You already have an open request of this kind.', 409);
    const r = await pool.query(`INSERT INTO data_requests (employee_id, kind, details) VALUES ($1,$2,$3) RETURNING id`, [req.user._id, kind, details || null]);
    const hr = (await pool.query(`SELECT id FROM employees WHERE role IN ('admin','hr_admin') AND status='active' AND deleted_at IS NULL LIMIT 10`)).rows;
    for (const h of hr) createNotification(h.id, 'alert', 'Data request', 'An employee made a privacy / data request. Please respond within 30 days.', '/privacy').catch(() => {});
    res.status(201).json({ success: true, message: 'Sent to HR. You will get an answer within 30 days.', id: r.rows[0].id });
  } catch (err) { serverError(res, err); }
});

router.get('/requests', authorize(...HR), async (req, res) => {
  try {
    const status = ['open', 'in_progress', 'completed', 'rejected'].includes(req.query.status) ? req.query.status : null;
    const r = await pool.query(`${REQ_SQL}${status ? ' WHERE r.status = $1' : ''} ORDER BY (r.status IN ('open','in_progress')) DESC, r.due_at LIMIT 300`, status ? [status] : []);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.put('/requests/:id', authorize(...HR), async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return bad(res, 'Not found', 404);
    const { status } = req.body || {};
    const note = String(req.body?.note || '').trim().slice(0, 2000);
    if (!['in_progress', 'completed', 'rejected'].includes(status)) return bad(res, 'Choose a status.');
    if (['completed', 'rejected'].includes(status) && note.length < 5) return bad(res, 'Write the answer the employee will see.');
    const cur = (await pool.query(`SELECT * FROM data_requests WHERE id=$1`, [req.params.id])).rows[0];
    if (!cur) return bad(res, 'Not found', 404);
    if (['completed', 'rejected'].includes(cur.status)) return bad(res, `This request is already ${cur.status}.`, 409);
    await pool.query(`UPDATE data_requests SET status=$1, response_note=COALESCE(NULLIF($2,''), response_note), handled_by=$3, handled_at=NOW() WHERE id=$4`,
      [status, note, req.user._id, cur.id]);
    await logAudit(req, { action: 'DECIDE', resource: 'Data request', resourceId: cur.id,
      changes: { summary: `${cur.kind} request ${status}`, fields: [{ field: 'status', from: cur.status, to: status }] } });
    if (status !== 'in_progress') {
      createNotification(cur.employee_id, 'alert', 'Your data request has an answer', note.slice(0, 160), '/privacy').catch(() => {});
    }
    res.json({ success: true, message: 'Saved' });
  } catch (err) { serverError(res, err); }
});

/* ── Retention clean-up (rejected job candidates) ────────────────────── */

async function dueCandidates(db = pool) {
  const s = (await db.query(`SELECT candidate_retention_months AS m FROM privacy_settings WHERE id=1`)).rows[0];
  if (!s?.m) return { months: null, rows: [] };
  const rows = (await db.query(
    `SELECT id, name, email, stage_changed_at::text AS "rejectedOn" FROM candidates
      WHERE stage = 'rejected' AND anonymised_at IS NULL AND converted_employee_id IS NULL
        AND stage_changed_at < NOW() - make_interval(months => $1) ORDER BY stage_changed_at LIMIT 1000`, [s.m])).rows;
  return { months: s.m, rows };
}

router.get('/retention/preview', authorize(...HR), async (req, res) => {
  try {
    const { months, rows } = await dueCandidates();
    res.json({ success: true, data: { months, count: rows.length, sample: rows.slice(0, 20).map(r => ({ name: r.name, rejectedOn: r.rejectedOn })) } });
  } catch (err) { serverError(res, err); }
});

router.post('/retention/run', authorize(...HR), async (req, res) => {
  const client = await pool.connect();
  try {
    if (req.body?.confirm !== true) return bad(res, 'Confirm to continue.');
    await client.query('BEGIN');
    const { months, rows } = await dueCandidates(client);
    if (!months) { await client.query('ROLLBACK'); return bad(res, 'Set how long to keep rejected candidates first.'); }
    const ids = rows.map(r => r.id);
    if (ids.length) {
      await client.query(
        `UPDATE candidates SET name = 'Removed candidate', email = 'removed-' || substr(id::text, 1, 8) || '@removed.invalid',
                phone = NULL, resume_url = NULL, referral_note = NULL, anonymised_at = NOW() WHERE id = ANY($1::uuid[])`, [ids]);
      await client.query(`UPDATE candidate_notes SET body = '[removed]' WHERE candidate_id = ANY($1::uuid[])`, [ids]);
    }
    await client.query('COMMIT');
    await logAudit(req, { action: 'UPDATE', resource: 'Data clean-up', resourceId: 'candidates',
      changes: { summary: `anonymised ${ids.length} rejected candidate(s) older than ${months} months`, fields: [{ field: 'count', from: null, to: ids.length }] } });
    res.json({ success: true, message: ids.length ? `Cleaned up ${ids.length} candidate record${ids.length === 1 ? '' : 's'}.` : 'Nothing to clean up.', count: ids.length });
  } catch (err) { await client.query('ROLLBACK').catch(() => {}); serverError(res, err); } finally { client.release(); }
});

/* ── Incident register ────────────────────────────────────────────────── */

const INC_SQL = `SELECT id AS "_id", title, description, discovered_on::text AS "discoveredOn", data_types AS "dataTypes",
  affected_count AS "affectedCount", status, actions, authority_notified_on::text AS "authorityNotifiedOn",
  people_notified_on::text AS "peopleNotifiedOn", created_at AS "createdAt" FROM privacy_incidents`;

router.get('/incidents', authorize(...HR), async (req, res) => {
  try { res.json({ success: true, data: (await pool.query(`${INC_SQL} ORDER BY (status <> 'closed') DESC, discovered_on DESC LIMIT 200`)).rows }); }
  catch (err) { serverError(res, err); }
});

const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
function incidentFields(b, partial) {
  const out = {};
  const txt = (k, max) => { if (b[k] !== undefined) out[k] = String(b[k] ?? '').trim().slice(0, max) || null; };
  txt('title', 160); txt('description', 4000); txt('dataTypes', 400); txt('actions', 4000);
  if (!partial && !out.title) throw Object.assign(new Error('Give the incident a short title.'), { status: 400 });
  if (b.affectedCount !== undefined) {
    if (b.affectedCount === '' || b.affectedCount === null) out.affectedCount = null;
    else { const n = Number(b.affectedCount); if (!Number.isInteger(n) || n < 0 || n > 10000000) throw Object.assign(new Error('Affected people must be a whole number.'), { status: 400 }); out.affectedCount = n; }
  }
  if (b.status !== undefined) { if (!['open', 'contained', 'closed'].includes(b.status)) throw Object.assign(new Error('Choose a status.'), { status: 400 }); out.status = b.status; }
  for (const k of ['discoveredOn', 'authorityNotifiedOn', 'peopleNotifiedOn']) {
    if (b[k] !== undefined) { if (b[k] && !DATE_RE.test(b[k])) throw Object.assign(new Error('Dates must be YYYY-MM-DD.'), { status: 400 }); out[k] = b[k] || null; }
  }
  return out;
}
const COL = { title: 'title', description: 'description', dataTypes: 'data_types', actions: 'actions', affectedCount: 'affected_count', status: 'status', discoveredOn: 'discovered_on', authorityNotifiedOn: 'authority_notified_on', peopleNotifiedOn: 'people_notified_on' };

router.post('/incidents', authorize(...HR), async (req, res) => {
  try {
    const f = incidentFields(req.body || {}, false);
    const keys = Object.keys(f).filter(k => COL[k] && !(k === 'discoveredOn' && !f[k]));
    const cols = [...keys.map(k => COL[k]), 'created_by'];
    const vals = [...keys.map(k => f[k]), req.user._id];
    const r = await pool.query(`INSERT INTO privacy_incidents (${cols.join(',')}) VALUES (${vals.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, vals);
    await logAudit(req, { action: 'CREATE', resource: 'Privacy incident', resourceId: r.rows[0].id, changes: { summary: `logged incident: ${f.title}` } });
    res.status(201).json({ success: true, message: 'Incident logged', id: r.rows[0].id });
  } catch (err) { if (err.status === 400) return bad(res, err.message); serverError(res, err); }
});

router.put('/incidents/:id', authorize(...HR), async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return bad(res, 'Not found', 404);
    const f = incidentFields(req.body || {}, true);
    const keys = Object.keys(f).filter(k => COL[k]);
    if (!keys.length) return bad(res, 'Nothing to change.');
    const sets = keys.map((k, i) => `${COL[k]} = $${i + 1}`);
    const r = await pool.query(`UPDATE privacy_incidents SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${keys.length + 1} RETURNING id`,
      [...keys.map(k => f[k]), req.params.id]);
    if (!r.rowCount) return bad(res, 'Not found', 404);
    await logAudit(req, { action: 'UPDATE', resource: 'Privacy incident', resourceId: req.params.id, changes: { summary: 'updated incident', fields: keys.map(k => ({ field: k, from: null, to: f[k] })) } });
    res.json({ success: true, message: 'Saved' });
  } catch (err) { if (err.status === 400) return bad(res, err.message); serverError(res, err); }
});

/** Tell everybody (active employees) about an incident, and record the date. */
router.post('/incidents/:id/notify', authorize(...HR), async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return bad(res, 'Not found', 404);
    const msg = String(req.body?.message || '').trim().slice(0, 500);
    if (msg.length < 20) return bad(res, 'Write the message people will read (what happened, what to do).');
    if (req.body?.confirm !== true) return bad(res, 'Confirm to send this to every active employee.');
    const inc = (await pool.query(`SELECT id, title FROM privacy_incidents WHERE id=$1`, [req.params.id])).rows[0];
    if (!inc) return bad(res, 'Not found', 404);
    const people = (await pool.query(`SELECT id FROM employees WHERE status='active' AND deleted_at IS NULL`)).rows;
    for (const p of people) await createNotification(p.id, 'alert', `Important: ${inc.title}`.slice(0, 120), msg, '/privacy').catch(() => {});
    await pool.query(`UPDATE privacy_incidents SET people_notified_on = CURRENT_DATE, updated_at = NOW() WHERE id=$1`, [inc.id]);
    await logAudit(req, { action: 'CREATE', resource: 'Privacy incident notice', resourceId: inc.id, changes: { summary: `notified ${people.length} employees`, fields: [{ field: 'recipients', from: null, to: people.length }] } });
    res.json({ success: true, message: `Sent to ${people.length} people.`, count: people.length });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
