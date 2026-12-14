/**
 * Hiring — openings, a candidate pipeline, and employee referrals.
 *
 *   GET   /api/hiring/openings                 open positions for everyone (HR: ?all=1; with candidate counts)
 *   POST  /api/hiring/openings                 HR
 *   PATCH /api/hiring/openings/:id             HR
 *   POST  /api/hiring/openings/:id/refer       any employee: {name,email,phone?,resumeUrl?,note?}
 *   GET   /api/hiring/referrals/mine           my referrals and where each stands (no interview notes)
 *   GET   /api/hiring/openings/:id/candidates  HR or that opening's hiring manager
 *   POST  /api/hiring/openings/:id/candidates  HR / hiring manager adds a candidate directly
 *   GET   /api/hiring/candidates/:id           candidate + notes (HR / hiring manager)
 *   PATCH /api/hiring/candidates/:id/stage     {stage, reason?}  (rejecting needs a reason)
 *   POST  /api/hiring/candidates/:id/notes     {body}
 *   PATCH /api/hiring/candidates/:id/bonus     HR: {status:'paid'}
 *
 * Candidate details and interview notes are visible only to HR and the hiring
 * manager of that opening. A referrer sees the stage of their own referrals and
 * nothing else about the evaluation.
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { nextIdForCompany } = require('../utils/employeeId');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');

const router = express.Router();
router.use(protect);
const HR = ['admin', 'director', 'hr_admin'];
const STAGES = ['applied', 'screening', 'interview', 'offer', 'hired', 'rejected'];
const TYPES = ['full_time', 'part_time', 'contract', 'intern'];
const bad = (res, m, c = 400) => res.status(c).json({ success: false, message: m });
const clean = (v, max) => { const t = String(v ?? '').trim(); return t ? t.slice(0, max) : null; };
const isHr = (req) => HR.includes(req.user.role);
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || '');
const urlOk = (u) => !u || /^https?:\/\//i.test(u);

async function canManage(req, openingId) {
  if (isHr(req)) return true;
  const r = await pool.query('SELECT 1 FROM job_openings WHERE id=$1 AND hiring_manager_id=$2', [openingId, req.user._id]);
  return r.rowCount > 0;
}

const OPENING = `
  SELECT o.id AS "_id", o.title, o.department, o.location, o.employment_type AS "employmentType", o.experience, o.description,
         o.positions, o.status, o.referral_bonus::float AS "referralBonus", o.created_at AS "createdAt",
         o.hiring_manager_id AS "hiringManagerId",
         CASE WHEN m.id IS NULL THEN NULL ELSE json_build_object('firstName', m.first_name, 'lastName', m.last_name) END AS "hiringManager",
         (SELECT COUNT(*)::int FROM candidates c WHERE c.opening_id = o.id AND c.stage = 'hired') AS hired,
         (SELECT COUNT(*)::int FROM candidates c WHERE c.opening_id = o.id AND c.referred_by = $1) AS "myReferrals"
    FROM job_openings o LEFT JOIN employees m ON m.id = o.hiring_manager_id`;

router.get('/openings', async (req, res) => {
  try {
    const all = isHr(req) && req.query.all === '1';
    const r = await pool.query(`${OPENING} WHERE ${all ? 'TRUE' : "o.status = 'open'"} ORDER BY (o.status='open') DESC, o.created_at DESC`, [req.user._id]);
    let counts = {};
    // Pipeline counts only for people who may see candidates (HR, or hiring managers of their own openings).
    const ids = r.rows.filter(o => isHr(req) || String(o.hiringManagerId) === String(req.user._id)).map(o => o._id);
    if (ids.length) {
      const c = await pool.query(`SELECT opening_id, stage, COUNT(*)::int n FROM candidates WHERE opening_id = ANY($1::uuid[]) GROUP BY 1,2`, [ids]);
      c.rows.forEach(x => { (counts[x.opening_id] ||= {})[x.stage] = x.n; });
    }
    res.json({ success: true, data: r.rows.map(o => ({ ...o, canManage: ids.includes(o._id), counts: counts[o._id] || null })) });
  } catch (err) { serverError(res, err); }
});

function readOpening(b, cur = {}) {
  const title = b.title !== undefined ? clean(b.title, 160) : cur.title;
  const positions = b.positions !== undefined ? parseInt(b.positions) : cur.positions || 1;
  const bonus = b.referralBonus !== undefined ? (b.referralBonus === '' || b.referralBonus == null ? null : Number(b.referralBonus)) : cur.referral_bonus;
  const type = b.employmentType !== undefined ? b.employmentType : cur.employment_type || 'full_time';
  const status = b.status !== undefined ? b.status : cur.status || 'open';
  let err = null;
  if (!title) err = 'Give the position a title';
  else if (!Number.isInteger(positions) || positions < 1 || positions > 500) err = 'Positions must be at least 1';
  else if (bonus != null && (!Number.isFinite(bonus) || bonus < 0)) err = 'Referral bonus looks wrong';
  else if (!TYPES.includes(type)) err = 'Choose a job type';
  else if (!['draft', 'open', 'on_hold', 'closed'].includes(status)) err = 'Choose a status';
  return { err, v: { title, positions, bonus, type, status,
    department: b.department !== undefined ? clean(b.department, 80) : cur.department, location: b.location !== undefined ? clean(b.location, 80) : cur.location,
    experience: b.experience !== undefined ? clean(b.experience, 60) : cur.experience, description: b.description !== undefined ? clean(b.description, 6000) : cur.description,
    manager: b.hiringManagerId !== undefined ? (b.hiringManagerId || null) : cur.hiring_manager_id } };
}

router.post('/openings', authorize(...HR), async (req, res) => {
  try {
    const { err, v } = readOpening(req.body || {});
    if (err) return bad(res, err);
    const r = await pool.query(
      `INSERT INTO job_openings (title, department, location, employment_type, experience, description, positions, status, referral_bonus, hiring_manager_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [v.title, v.department, v.location, v.type, v.experience, v.description, v.positions, v.status, v.bonus, v.manager, req.user._id]);
    await logAudit(req, { action: 'opening.create', resource: 'job_opening', resourceId: r.rows[0].id, changes: { title: v.title } });
    res.status(201).json({ success: true, data: { _id: r.rows[0].id }, message: 'Position added' });
  } catch (err) { serverError(res, err); }
});

router.patch('/openings/:id', authorize(...HR), async (req, res) => {
  try {
    const cur = (await pool.query('SELECT * FROM job_openings WHERE id=$1', [req.params.id])).rows[0];
    if (!cur) return bad(res, 'Position not found', 404);
    const { err, v } = readOpening(req.body || {}, cur);
    if (err) return bad(res, err);
    await pool.query(
      `UPDATE job_openings SET title=$2, department=$3, location=$4, employment_type=$5, experience=$6, description=$7, positions=$8, status=$9,
              referral_bonus=$10, hiring_manager_id=$11, closed_at = CASE WHEN $9='closed' THEN COALESCE(closed_at, NOW()) ELSE NULL END WHERE id=$1`,
      [cur.id, v.title, v.department, v.location, v.type, v.experience, v.description, v.positions, v.status, v.bonus, v.manager]);
    await logAudit(req, { action: 'opening.update', resource: 'job_opening', resourceId: cur.id, changes: { title: v.title, status: v.status } });
    res.json({ success: true, message: 'Saved' });
  } catch (err) { serverError(res, err); }
});

router.post('/openings/:id/refer', async (req, res) => {
  try {
    const o = (await pool.query(`SELECT id, title, referral_bonus FROM job_openings WHERE id=$1 AND status='open'`, [req.params.id])).rows[0];
    if (!o) return bad(res, 'This position is not open', 404);
    const name = clean(req.body?.name, 120), email = clean(req.body?.email, 160)?.toLowerCase(), url = clean(req.body?.resumeUrl, 500);
    if (!name) return bad(res, 'Add their name');
    if (!emailOk(email)) return bad(res, 'Add a valid email so HR can reach them');
    if (!urlOk(url)) return bad(res, 'The resume link must start with http:// or https://');
    try {
      await pool.query(
        `INSERT INTO candidates (opening_id, name, email, phone, resume_url, source, referred_by, referral_note, bonus_amount, created_by)
         VALUES ($1,$2,$3,$4,$5,'referral',$6,$7,$8,$6)`,
        [o.id, name, email, clean(req.body?.phone, 30), url, req.user._id, clean(req.body?.note, 1000), o.referral_bonus]);
    } catch (e) { if (e.code === '23505') return bad(res, 'Someone has already been added for this position with that email', 409); throw e; }
    await logAudit(req, { action: 'referral.create', resource: 'job_opening', resourceId: o.id, changes: { opening: o.title } });
    res.status(201).json({ success: true, message: `Thank you — ${name.split(' ')[0]} has been referred. We’ll keep you posted.` });
  } catch (err) { serverError(res, err); }
});

router.get('/referrals/mine', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT c.id AS "_id", c.name, c.stage, c.created_at AS "createdAt", c.stage_changed_at AS "stageChangedAt",
              c.bonus_amount::float AS "bonusAmount", c.bonus_status AS "bonusStatus", o.title AS "openingTitle"
         FROM candidates c JOIN job_openings o ON o.id = c.opening_id
        WHERE c.referred_by = $1 ORDER BY c.created_at DESC`, [req.user._id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

const CAND = `SELECT c.id AS "_id", c.opening_id AS "openingId", c.name, c.email, c.phone, c.resume_url AS "resumeUrl", c.source, c.stage,
        c.reject_reason AS "rejectReason", c.referral_note AS "referralNote", c.bonus_amount::float AS "bonusAmount", c.bonus_status AS "bonusStatus", c.converted_employee_id AS "convertedEmployeeId",
        c.created_at AS "createdAt", c.stage_changed_at AS "stageChangedAt",
        CASE WHEN r.id IS NULL THEN NULL ELSE json_build_object('_id', r.id, 'firstName', r.first_name, 'lastName', r.last_name) END AS "referrer"
   FROM candidates c LEFT JOIN employees r ON r.id = c.referred_by`;

router.get('/openings/:id/candidates', async (req, res) => {
  try {
    if (!(await canManage(req, req.params.id))) return bad(res, 'Only HR and the hiring manager can see candidates', 403);
    const r = await pool.query(`${CAND} WHERE c.opening_id = $1 ORDER BY c.stage_changed_at DESC`, [req.params.id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.post('/openings/:id/candidates', async (req, res) => {
  try {
    if (!(await canManage(req, req.params.id))) return bad(res, 'Only HR and the hiring manager can add candidates', 403);
    const name = clean(req.body?.name, 120), email = clean(req.body?.email, 160)?.toLowerCase(), url = clean(req.body?.resumeUrl, 500);
    if (!name) return bad(res, 'Add their name');
    if (!emailOk(email)) return bad(res, 'Add a valid email');
    if (!urlOk(url)) return bad(res, 'The resume link must start with http:// or https://');
    const source = ['direct', 'portal', 'agency'].includes(req.body?.source) ? req.body.source : 'direct';
    try {
      const r = await pool.query(`INSERT INTO candidates (opening_id, name, email, phone, resume_url, source, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [req.params.id, name, email, clean(req.body?.phone, 30), url, source, req.user._id]);
      res.status(201).json({ success: true, data: { _id: r.rows[0].id }, message: 'Candidate added' });
    } catch (e) { if (e.code === '23505') return bad(res, 'That email is already on this position', 409); if (e.code === '23503') return bad(res, 'Position not found', 404); throw e; }
  } catch (err) { serverError(res, err); }
});

async function candidateAccess(req, res) {
  const c = (await pool.query('SELECT * FROM candidates WHERE id=$1', [req.params.id])).rows[0];
  if (!c) { bad(res, 'Candidate not found', 404); return null; }
  if (!(await canManage(req, c.opening_id))) { bad(res, 'Only HR and the hiring manager can do this', 403); return null; }
  return c;
}

router.get('/candidates/:id', async (req, res) => {
  try {
    const c = await candidateAccess(req, res); if (!c) return;
    const [d, n] = await Promise.all([
      pool.query(`${CAND} WHERE c.id = $1`, [c.id]),
      pool.query(`SELECT n.id AS "_id", n.body, n.created_at AS "createdAt", e.first_name AS "firstName", e.last_name AS "lastName"
                    FROM candidate_notes n LEFT JOIN employees e ON e.id = n.author_id WHERE n.candidate_id = $1 ORDER BY n.created_at`, [c.id])]);
    res.json({ success: true, data: { ...d.rows[0], notes: n.rows } });
  } catch (err) { serverError(res, err); }
});

router.patch('/candidates/:id/stage', async (req, res) => {
  try {
    const c = await candidateAccess(req, res); if (!c) return;
    const stage = String(req.body?.stage || '');
    if (!STAGES.includes(stage)) return bad(res, 'Choose a stage');
    const reason = clean(req.body?.reason, 500);
    if (stage === 'rejected' && !reason) return bad(res, 'Note why — it helps the next hiring round');
    if (stage === c.stage) return res.json({ success: true, message: 'No change' });
    const bonus = stage === 'hired' && c.referred_by && c.bonus_amount != null ? 'eligible' : (stage !== 'hired' && c.bonus_status === 'eligible' ? 'none' : c.bonus_status);
    await pool.query(
      `UPDATE candidates SET stage=$2, reject_reason = CASE WHEN $2='rejected' THEN $3 ELSE NULL END, bonus_status=$4, stage_changed_at=NOW() WHERE id=$1`,
      [c.id, stage, reason, bonus]);
    if (c.referred_by) {
      try {
        const o = (await pool.query('SELECT title FROM job_openings WHERE id=$1', [c.opening_id])).rows[0];
        const label = { applied: 'received', screening: 'in screening', interview: 'at the interview stage', offer: 'at the offer stage', hired: 'hired — congratulations!', rejected: 'not moving forward this time' }[stage];
        await pool.query(`INSERT INTO notifications (employee_id, type, title, message, link) VALUES ($1,'referral','Your referral has moved',$2,'/team/hiring')`,
          [c.referred_by, `${c.name} (${o?.title}) is ${label}.`]);
      } catch (e) { /* best-effort */ }
    }
    await logAudit(req, { action: 'candidate.stage', resource: 'candidate', resourceId: c.id, changes: { from: c.stage, to: stage } });
    res.json({ success: true, message: `Moved to ${stage}` });
  } catch (err) { serverError(res, err); }
});

router.post('/candidates/:id/notes', async (req, res) => {
  try {
    const c = await candidateAccess(req, res); if (!c) return;
    const body = clean(req.body?.body, 3000);
    if (!body) return bad(res, 'Write a note');
    await pool.query('INSERT INTO candidate_notes (candidate_id, author_id, body) VALUES ($1,$2,$3)', [c.id, req.user._id, body]);
    res.status(201).json({ success: true, message: 'Note added' });
  } catch (err) { serverError(res, err); }
});

router.patch('/candidates/:id/bonus', authorize(...HR), async (req, res) => {
  try {
    const r = await pool.query(`UPDATE candidates SET bonus_status='paid' WHERE id=$1 AND bonus_status='eligible' RETURNING id`, [req.params.id]);
    if (!r.rows[0]) return bad(res, 'No bonus is waiting on this candidate', 404);
    await logAudit(req, { action: 'referral.bonus_paid', resource: 'candidate', resourceId: req.params.id, changes: {} });
    res.json({ success: true, message: 'Marked as paid' });
  } catch (err) { serverError(res, err); }
});

// Offer → joining: HR turns a candidate who has an offer (or is hired) into an employee record.
// The onboarding checklist is then created from the same screen via /api/onboarding/plans.
const EMP_TYPE = { full_time: 'Permanent', part_time: 'Part Time', contract: 'On Contract', intern: 'Trainee' };
router.post('/candidates/:id/convert', authorize(...HR), async (req, res) => {
  try {
    const c = (await pool.query(
      `SELECT c.*, o.title AS opening_title, o.department AS opening_department, o.employment_type AS opening_type
         FROM candidates c JOIN job_openings o ON o.id = c.opening_id WHERE c.id = $1`, [req.params.id])).rows[0];
    if (!c) return bad(res, 'Candidate not found', 404);
    if (c.converted_employee_id) return bad(res, 'This candidate is already an employee', 409);
    if (!['offer', 'hired'].includes(c.stage)) return bad(res, 'Move the candidate to the Offer stage first');
    const joiningDate = String(req.body?.joiningDate || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(joiningDate)) return bad(res, 'Choose the joining date');
    const email = String(c.email || '').trim().toLowerCase();
    if (!emailOk(email)) return bad(res, 'The candidate needs a valid email before they can join');
    const dup = await pool.query('SELECT 1 FROM employees WHERE lower(email)=$1', [email]);
    if (dup.rowCount) return bad(res, 'An employee with this email already exists', 409);

    const parts = String(c.name || '').trim().split(/\s+/);
    const firstName = clean(req.body?.firstName, 80) || parts[0] || 'New';
    const lastName = clean(req.body?.lastName, 80) || parts.slice(1).join(' ') || '-';
    const designation = clean(req.body?.designation, 120) || c.opening_title;
    const department = clean(req.body?.department, 120) || c.opening_department;
    const company = clean(req.body?.company, 80) || req.user.company || 'AltiusNxt';
    const type = EMP_TYPE[c.opening_type] || 'Permanent';
    const employeeId = await nextIdForCompany(pool, company);

    const client = await pool.connect();
    let emp;
    try {
      await client.query('BEGIN');
      emp = (await client.query(
        `INSERT INTO employees (first_name, last_name, email, phone, role, department, designation, company, joining_date, employee_id,
                                registration_status, has_accepted, employment_type, employee_type, reporting_manager_id, shift_id)
         VALUES ($1,$2,$3,$4,'team_member',$5,$6,$7,$8,$9,'active',true,$10,$10,$11,
                 (SELECT id FROM shifts WHERE is_default = TRUE ORDER BY created_at LIMIT 1))
         RETURNING id AS "_id", employee_id AS "employeeId"`,
        [firstName, lastName, email, c.phone, department, designation, company, joiningDate, employeeId, type, req.body?.reportingManagerId || null])).rows[0];
      const bonus = c.referred_by && c.bonus_amount != null && c.bonus_status === 'none' ? 'eligible' : c.bonus_status;
      await client.query(
        `UPDATE candidates SET converted_employee_id=$2, stage='hired', reject_reason=NULL, bonus_status=$3,
                stage_changed_at = CASE WHEN stage='hired' THEN stage_changed_at ELSE NOW() END WHERE id=$1`, [c.id, emp._id, bonus]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }

    if (c.referred_by && c.stage !== 'hired') {
      pool.query(`INSERT INTO notifications (employee_id, type, title, message, link) VALUES ($1,'referral','Your referral has moved',$2,'/team/hiring')`,
        [c.referred_by, `${c.name} (${c.opening_title}) is hired — congratulations!`]).catch(() => {});
    }
    await logAudit(req, { action: 'candidate.convert', resource: 'candidate', resourceId: c.id, changes: { employeeId: emp._id, joiningDate } });
    res.status(201).json({ success: true, data: { ...emp, joiningDate }, message: `${firstName} is now an employee (${emp.employeeId})` });
  } catch (err) {
    if (err.code === '23505') return bad(res, 'That employee ID or email was just taken. Please try again.', 409);
    serverError(res, err);
  }
});

module.exports = router;
