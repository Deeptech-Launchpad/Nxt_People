/**
 * routes/benefits.js — benefits and wellbeing.
 *   Insurance (policies, who is enrolled, dependants)   Yearly health check-up
 *   Counselling line details                            Weekly wellbeing check-in
 *   Flexible benefits (spend a yearly pool)             Night-shift cab booking
 * HR configures and decides; everybody else sees and requests only their own.
 * Mounted at /api/benefits.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { createNotification } = require('./notifications');

router.use(protect);
const HR = authorize('admin', 'director', 'hr_admin');
const bad = (res, msg, code = 400) => res.status(code).json({ success: false, message: msg });
const isUuid = (v) => /^[0-9a-f-]{36}$/i.test(String(v || ''));
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const str = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const money = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; };
const notify = (id, title, msg, link) => createNotification(id, 'info', title, msg, link).catch(() => {});
const today = () => new Date().toLocaleDateString('en-CA');
const YEAR = `EXTRACT(YEAR FROM CURRENT_DATE)::int`;
const THIS_WEEK = `date_trunc('week', CURRENT_DATE)::date`;

const SETTINGS_SQL = `SELECT counselling_enabled AS "counsellingEnabled", counselling_name AS "counsellingName", counselling_phone AS "counsellingPhone",
  counselling_hours AS "counsellingHours", counselling_note AS "counsellingNote", checkup_enabled AS "checkupEnabled", checkup_note AS "checkupNote",
  checkin_enabled AS "checkinEnabled", flex_enabled AS "flexEnabled", flex_pool_annual AS "flexPool", cab_enabled AS "cabEnabled", cab_cutoff_hours AS "cabCutoffHours"
  FROM benefit_settings WHERE id = 1`;
const getSettings = async () => (await pool.query(SETTINGS_SQL)).rows[0];

/* ── Settings ─────────────────────────────────────────────────────────── */
router.get('/settings', HR, async (req, res) => {
  try { res.json({ success: true, data: await getSettings() }); } catch (e) { serverError(res, e); }
});
router.put('/settings', HR, async (req, res) => {
  try {
    const b = req.body || {};
    const flexPool = money(b.flexPool ?? 0);
    const cut = Number(b.cabCutoffHours ?? 4);
    if (flexPool == null || !Number.isInteger(cut) || cut < 0 || cut > 72) return bad(res, 'Check the flexible-benefit pool and the cab cut-off hours.');
    await pool.query(
      `UPDATE benefit_settings SET counselling_enabled=$1, counselling_name=$2, counselling_phone=$3, counselling_hours=$4, counselling_note=$5,
         checkup_enabled=$6, checkup_note=$7, checkin_enabled=$8, flex_enabled=$9, flex_pool_annual=$10, cab_enabled=$11, cab_cutoff_hours=$12,
         updated_by=$13, updated_at=NOW() WHERE id=1`,
      [!!b.counsellingEnabled, str(b.counsellingName, 120), str(b.counsellingPhone, 40), str(b.counsellingHours, 120), str(b.counsellingNote, 400),
        b.checkupEnabled !== false, str(b.checkupNote, 400), !!b.checkinEnabled, !!b.flexEnabled, flexPool, !!b.cabEnabled, cut, req.user._id]);
    await logAudit(req, { action: 'UPDATE', resource: 'benefit_settings', resourceId: '1', changes: { summary: 'Benefit settings updated' } });
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});

/* ── Everything for the signed-in person ──────────────────────────────── */
router.get('/my', async (req, res) => {
  try {
    const me = req.user._id;
    const settings = await getSettings();
    const insurance = (await pool.query(
      `SELECT p.id AS "policyId", p.name, p.provider, p.policy_no AS "policyNo", p.cover_amount AS "coverAmount", p.valid_from::text AS "validFrom", p.valid_to::text AS "validTo",
              p.covers_dependants AS "coversDependants", p.max_dependants AS "maxDependants", p.notes,
              en.id AS "enrolmentId", en.member_id AS "memberId", en.status,
              COALESCE((SELECT json_agg(json_build_object('id', d.id, 'name', d.name, 'relation', d.relation, 'dob', d.dob::text, 'verified', d.verified) ORDER BY d.created_at)
                          FROM insurance_dependants d WHERE d.enrolment_id = en.id), '[]'::json) AS dependants
         FROM insurance_enrolments en JOIN insurance_policies p ON p.id = en.policy_id
        WHERE en.employee_id = $1 AND en.status <> 'ended' AND p.is_active ORDER BY p.created_at`, [me])).rows;
    const checkup = (await pool.query(
      `SELECT id, year, preferred_date::text AS "preferredDate", preferred_slot AS "preferredSlot", status, scheduled_for AS "scheduledFor", note
         FROM checkup_requests WHERE employee_id = $1 AND year = ${YEAR} AND status <> 'cancelled'`, [me])).rows[0] || null;
    const checkin = (await pool.query(
      `SELECT mood, note, share_note AS "shareNote" FROM wellbeing_checkins WHERE employee_id = $1 AND week_start = ${THIS_WEEK}`, [me])).rows[0] || null;
    const catalogue = settings.flexEnabled ? (await pool.query(
      `SELECT b.id, b.name, b.description, b.annual_limit AS "limit", COALESCE(s.amount, 0) AS amount
         FROM flex_benefits b LEFT JOIN flex_selections s ON s.benefit_id = b.id AND s.employee_id = $1 AND s.year = ${YEAR}
        WHERE b.is_active ORDER BY b.name`, [me])).rows : [];
    const cab = settings.cabEnabled ? (await pool.query(
      `SELECT id, travel_date::text AS "travelDate", direction, shift_label AS "shiftLabel", pickup_time AS "pickupTime", pickup_address AS "pickupAddress", drop_address AS "dropAddress",
              status, vehicle, driver_name AS "driverName", driver_phone AS "driverPhone", decision_note AS "decisionNote"
         FROM cab_requests WHERE employee_id = $1 AND travel_date >= CURRENT_DATE - 7 ORDER BY travel_date DESC, created_at DESC`, [me])).rows : [];
    res.json({ success: true, data: { settings, insurance, checkup, checkin, flex: { pool: Number(settings.flexPool), catalogue }, cab } });
  } catch (e) { serverError(res, e); }
});

/* ── Dependants ───────────────────────────────────────────────────────── */
const RELATIONS = ['spouse', 'child', 'father', 'mother', 'father-in-law', 'mother-in-law'];
router.post('/my/dependants', async (req, res) => {
  try {
    const { enrolmentId, name, relation, dob } = req.body || {};
    if (!isUuid(enrolmentId) || !str(name, 120) || !RELATIONS.includes(relation)) return bad(res, 'Give a name and a relation.');
    if (dob && !isDate(dob)) return bad(res, 'Date of birth is not valid.');
    const en = (await pool.query(
      `SELECT p.covers_dependants, p.max_dependants, (SELECT COUNT(*) FROM insurance_dependants WHERE enrolment_id = en.id)::int AS n
         FROM insurance_enrolments en JOIN insurance_policies p ON p.id = en.policy_id
        WHERE en.id = $1 AND en.employee_id = $2 AND en.status = 'active'`, [enrolmentId, req.user._id])).rows[0];
    if (!en) return bad(res, 'Enrolment not found.', 404);
    if (!en.covers_dependants) return bad(res, 'This policy does not cover dependants.');
    if (en.n >= en.max_dependants) return bad(res, `This policy allows ${en.max_dependants} dependants.`);
    await pool.query(`INSERT INTO insurance_dependants (enrolment_id, name, relation, dob) VALUES ($1,$2,$3,$4)`, [enrolmentId, str(name, 120), relation, dob || null]);
    res.status(201).json({ success: true, message: 'Added. HR will verify the details.' });
  } catch (e) { serverError(res, e); }
});
router.delete('/my/dependants/:id', async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const r = await pool.query(
      `DELETE FROM insurance_dependants d USING insurance_enrolments en
        WHERE d.id = $1 AND d.enrolment_id = en.id AND en.employee_id = $2 AND d.verified = FALSE RETURNING d.id`, [req.params.id, req.user._id]);
    if (!r.rows[0]) return bad(res, 'Only a dependant HR has not verified yet can be removed. Ask HR to remove the others.');
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});

/* ── Insurance (HR) ───────────────────────────────────────────────────── */
router.get('/policies', HR, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT p.id, p.name, p.provider, p.policy_no AS "policyNo", p.cover_amount AS "coverAmount", p.valid_from::text AS "validFrom", p.valid_to::text AS "validTo",
              p.covers_dependants AS "coversDependants", p.max_dependants AS "maxDependants", p.notes, p.is_active AS "isActive",
              (SELECT COUNT(*) FROM insurance_enrolments e WHERE e.policy_id = p.id AND e.status = 'active')::int AS enrolled,
              (SELECT COUNT(*) FROM insurance_dependants d JOIN insurance_enrolments e ON e.id = d.enrolment_id WHERE e.policy_id = p.id AND d.verified = FALSE)::int AS unverified
         FROM insurance_policies p ORDER BY p.created_at DESC`);
    res.json({ success: true, data: r.rows });
  } catch (e) { serverError(res, e); }
});
function policyBody(b) {
  const noCover = b.coverAmount === '' || b.coverAmount == null;
  const cover = noCover ? null : money(b.coverAmount);
  const md = Number(b.maxDependants ?? 4);
  if (!str(b.name, 120)) return { error: 'Give the policy a name.' };
  if (!noCover && cover == null) return { error: 'Cover amount is not valid.' };
  if (b.validFrom && !isDate(b.validFrom)) return { error: 'Start date is not valid.' };
  if (b.validTo && !isDate(b.validTo)) return { error: 'End date is not valid.' };
  if (b.validFrom && b.validTo && b.validTo < b.validFrom) return { error: 'The end date is before the start date.' };
  if (!Number.isInteger(md) || md < 0 || md > 12) return { error: 'Maximum dependants must be between 0 and 12.' };
  return { v: [str(b.name, 120), str(b.provider, 120), str(b.policyNo, 60), cover, b.validFrom || null, b.validTo || null, b.coversDependants !== false, md, str(b.notes, 600), b.isActive !== false] };
}
router.post('/policies', HR, async (req, res) => {
  try {
    const p = policyBody(req.body || {});
    if (p.error) return bad(res, p.error);
    const r = await pool.query(
      `INSERT INTO insurance_policies (name, provider, policy_no, cover_amount, valid_from, valid_to, covers_dependants, max_dependants, notes, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, p.v);
    await logAudit(req, { action: 'CREATE', resource: 'insurance_policy', resourceId: r.rows[0].id, changes: { summary: `Insurance policy "${p.v[0]}" added` } });
    res.status(201).json({ success: true, id: r.rows[0].id });
  } catch (e) { serverError(res, e); }
});
router.put('/policies/:id', HR, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const p = policyBody(req.body || {});
    if (p.error) return bad(res, p.error);
    const r = await pool.query(
      `UPDATE insurance_policies SET name=$1, provider=$2, policy_no=$3, cover_amount=$4, valid_from=$5, valid_to=$6, covers_dependants=$7, max_dependants=$8, notes=$9, is_active=$10
        WHERE id=$11 RETURNING id`, [...p.v, req.params.id]);
    if (!r.rows[0]) return bad(res, 'Policy not found', 404);
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});
router.get('/policies/:id/enrolments', HR, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const r = await pool.query(
      `SELECT en.id, en.member_id AS "memberId", en.status, e.id AS "employeeId", e.first_name || ' ' || COALESCE(e.last_name,'') AS name, e.employee_id AS code,
              COALESCE((SELECT json_agg(json_build_object('id', d.id, 'name', d.name, 'relation', d.relation, 'dob', d.dob::text, 'verified', d.verified) ORDER BY d.created_at)
                          FROM insurance_dependants d WHERE d.enrolment_id = en.id), '[]'::json) AS dependants
         FROM insurance_enrolments en JOIN employees e ON e.id = en.employee_id
        WHERE en.policy_id = $1 AND e.deleted_at IS NULL ORDER BY e.first_name`, [req.params.id]);
    res.json({ success: true, data: r.rows });
  } catch (e) { serverError(res, e); }
});
/** Enrol everyone active (all:true) or a list. Existing enrolments are left alone. */
router.post('/policies/:id/enrol', HR, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const { all, employeeIds } = req.body || {};
    let ids;
    if (all) ids = (await pool.query(`SELECT id FROM employees WHERE status = 'active' AND deleted_at IS NULL`)).rows.map(r => r.id);
    else if (Array.isArray(employeeIds) && employeeIds.length && employeeIds.every(isUuid)) ids = employeeIds;
    else return bad(res, 'Choose who to enrol.');
    const r = await pool.query(
      `INSERT INTO insurance_enrolments (policy_id, employee_id) SELECT $1, UNNEST($2::uuid[]) ON CONFLICT (policy_id, employee_id) DO NOTHING RETURNING employee_id`, [req.params.id, ids]);
    await logAudit(req, { action: 'ENROL', resource: 'insurance_policy', resourceId: req.params.id, changes: { summary: `${r.rowCount} enrolled` } });
    r.rows.forEach(x => notify(x.employee_id, 'You are covered by an insurance policy', 'Open Benefits to see your policy and add your dependants.', '/benefits'));
    res.json({ success: true, enrolled: r.rowCount, message: `${r.rowCount} enrolled` });
  } catch (e) { serverError(res, e); }
});
router.put('/enrolments/:id', HR, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const status = ['active', 'pending', 'ended'].includes(req.body.status) ? req.body.status : 'active';
    const r = await pool.query(`UPDATE insurance_enrolments SET member_id = $1, status = $2 WHERE id = $3 RETURNING id`, [str(req.body.memberId, 60), status, req.params.id]);
    if (!r.rows[0]) return bad(res, 'Not found', 404);
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});
router.put('/dependants/:id/verify', HR, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    if (req.body.remove) await pool.query(`DELETE FROM insurance_dependants WHERE id = $1`, [req.params.id]);
    else await pool.query(`UPDATE insurance_dependants SET verified = TRUE WHERE id = $1`, [req.params.id]);
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});

/* ── Yearly health check-up ───────────────────────────────────────────── */
router.post('/my/checkup', async (req, res) => {
  try {
    if (!(await getSettings()).checkupEnabled) return bad(res, 'Health check-ups are not offered right now.');
    const { preferredDate, preferredSlot } = req.body || {};
    if (preferredDate && (!isDate(preferredDate) || preferredDate < today())) return bad(res, 'Choose a date from today onwards.');
    if (preferredSlot && !['morning', 'afternoon'].includes(preferredSlot)) return bad(res, 'Choose morning or afternoon.');
    await pool.query(`INSERT INTO checkup_requests (employee_id, year, preferred_date, preferred_slot) VALUES ($1, ${YEAR}, $2, $3)`, [req.user._id, preferredDate || null, preferredSlot || null]);
    res.status(201).json({ success: true, message: 'Requested. HR will confirm the slot.' });
  } catch (e) {
    if (e.code === '23505') return bad(res, 'You already have a check-up request for this year.');
    serverError(res, e);
  }
});
router.put('/my/checkup/:id/cancel', async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const r = await pool.query(`UPDATE checkup_requests SET status = 'cancelled' WHERE id = $1 AND employee_id = $2 AND status IN ('requested','scheduled') RETURNING id`, [req.params.id, req.user._id]);
    if (!r.rows[0]) return bad(res, 'Nothing to cancel.');
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});
router.get('/checkups', HR, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT c.id, c.year, c.preferred_date::text AS "preferredDate", c.preferred_slot AS "preferredSlot", c.status, c.scheduled_for AS "scheduledFor", c.note,
              e.first_name || ' ' || COALESCE(e.last_name,'') AS name, e.employee_id AS code, e.department
         FROM checkup_requests c JOIN employees e ON e.id = c.employee_id
        WHERE c.status <> 'cancelled'
        ORDER BY CASE c.status WHEN 'requested' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END, c.created_at DESC LIMIT 300`);
    res.json({ success: true, data: r.rows });
  } catch (e) { serverError(res, e); }
});
router.put('/checkups/:id', HR, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const status = req.body.status;
    if (!['scheduled', 'done', 'requested'].includes(status)) return bad(res, 'Choose scheduled, done or requested.');
    if (status === 'scheduled' && !req.body.scheduledFor) return bad(res, 'Give the date and time of the check-up.');
    const r = await pool.query(
      `UPDATE checkup_requests SET status=$1, scheduled_for=COALESCE($2::timestamptz, scheduled_for), note=$3, decided_by=$4
        WHERE id=$5 AND status <> 'cancelled' RETURNING employee_id`,
      [status, req.body.scheduledFor || null, str(req.body.note, 300), req.user._id, req.params.id]);
    if (!r.rows[0]) return bad(res, 'Not found', 404);
    if (status === 'scheduled') notify(r.rows[0].employee_id, 'Your health check-up is scheduled', str(req.body.note, 300) || 'Open Benefits for the date and time.', '/benefits');
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});

/* ── Wellbeing check-in ───────────────────────────────────────────────── */
router.post('/my/checkin', async (req, res) => {
  try {
    if (!(await getSettings()).checkinEnabled) return bad(res, 'Check-ins are switched off.');
    const mood = Number(req.body.mood);
    if (!Number.isInteger(mood) || mood < 1 || mood > 5) return bad(res, 'Choose how you feel, 1 to 5.');
    const note = str(req.body.note, 500);
    const share = !!req.body.shareNote && !!note;
    await pool.query(
      `INSERT INTO wellbeing_checkins (employee_id, week_start, mood, note, share_note) VALUES ($1, ${THIS_WEEK}, $2, $3, $4)
       ON CONFLICT (employee_id, week_start) DO UPDATE SET mood = $2, note = $3, share_note = $4`, [req.user._id, mood, note, share]);
    res.json({ success: true, message: 'Thanks for checking in.' });
  } catch (e) { serverError(res, e); }
});
/** Totals only — a person's answer is never shown unless they chose to share the note. */
router.get('/checkins/summary', HR, async (req, res) => {
  try {
    const weeks = (await pool.query(
      `SELECT week_start::text AS week, COUNT(*)::int AS responses, ROUND(AVG(mood)::numeric, 2)::float AS avg, COUNT(*) FILTER (WHERE mood <= 2)::int AS low
         FROM wellbeing_checkins WHERE week_start >= ${THIS_WEEK} - 49 GROUP BY week_start ORDER BY week_start`)).rows;
    const active = Number((await pool.query(`SELECT COUNT(*) FROM employees WHERE status = 'active' AND deleted_at IS NULL`)).rows[0].count);
    // Departments only when enough people answered that nobody is identifiable.
    const depts = (await pool.query(
      `SELECT e.department, COUNT(*)::int AS responses, ROUND(AVG(w.mood)::numeric, 2)::float AS avg
         FROM wellbeing_checkins w JOIN employees e ON e.id = w.employee_id
        WHERE w.week_start >= ${THIS_WEEK} - 27 AND e.department IS NOT NULL
        GROUP BY e.department HAVING COUNT(*) >= 5 ORDER BY avg`)).rows;
    const shared = (await pool.query(
      `SELECT w.id, w.mood, w.note, w.week_start::text AS week, e.first_name || ' ' || COALESCE(e.last_name,'') AS name, e.department
         FROM wellbeing_checkins w JOIN employees e ON e.id = w.employee_id
        WHERE w.share_note AND w.note IS NOT NULL AND w.week_start >= ${THIS_WEEK} - 28 ORDER BY w.mood, w.created_at DESC LIMIT 30`)).rows;
    res.json({ success: true, data: { active, weeks, departments: depts, sharedNotes: shared } });
  } catch (e) { serverError(res, e); }
});

/* ── Flexible benefits ────────────────────────────────────────────────── */
router.get('/flex', HR, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT b.id, b.name, b.description, b.annual_limit AS "limit", b.is_active AS "isActive",
              COALESCE((SELECT SUM(amount) FROM flex_selections s WHERE s.benefit_id = b.id AND s.year = ${YEAR}), 0)::float AS chosen,
              (SELECT COUNT(*) FROM flex_selections s WHERE s.benefit_id = b.id AND s.year = ${YEAR} AND s.amount > 0)::int AS people
         FROM flex_benefits b ORDER BY b.name`);
    res.json({ success: true, data: r.rows });
  } catch (e) { serverError(res, e); }
});
router.post('/flex', HR, async (req, res) => {
  try {
    const lim = money(req.body.limit);
    if (!str(req.body.name, 120) || lim == null) return bad(res, 'Give a name and a yearly limit.');
    await pool.query(`INSERT INTO flex_benefits (name, description, annual_limit) VALUES ($1,$2,$3)`, [str(req.body.name, 120), str(req.body.description, 300), lim]);
    res.status(201).json({ success: true });
  } catch (e) { serverError(res, e); }
});
router.put('/flex/:id', HR, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const lim = money(req.body.limit);
    if (!str(req.body.name, 120) || lim == null) return bad(res, 'Give a name and a yearly limit.');
    await pool.query(`UPDATE flex_benefits SET name=$1, description=$2, annual_limit=$3, is_active=$4 WHERE id=$5`,
      [str(req.body.name, 120), str(req.body.description, 300), lim, req.body.isActive !== false, req.params.id]);
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});
router.get('/flex/report', HR, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT e.employee_id AS code, e.first_name || ' ' || COALESCE(e.last_name,'') AS name, b.name AS benefit, s.amount::float AS amount
         FROM flex_selections s JOIN employees e ON e.id = s.employee_id JOIN flex_benefits b ON b.id = s.benefit_id
        WHERE s.year = ${YEAR} AND s.amount > 0 ORDER BY e.first_name, b.name`);
    res.json({ success: true, data: r.rows });
  } catch (e) { serverError(res, e); }
});
router.put('/my/flex', async (req, res) => {
  const client = await pool.connect();
  try {
    const st = await getSettings();
    if (!st.flexEnabled) return bad(res, 'Flexible benefits are not switched on.');
    const sel = Array.isArray(req.body.selections) ? req.body.selections : [];
    const cat = new Map((await client.query(`SELECT id, annual_limit FROM flex_benefits WHERE is_active`)).rows.map(b => [b.id, Number(b.annual_limit)]));
    let total = 0;
    const clean = [];
    for (const s of sel) {
      const a = money(s.amount);
      if (!cat.has(s.benefitId) || a == null) return bad(res, 'One of the choices is not valid.');
      if (a > cat.get(s.benefitId)) return bad(res, "An amount is over that benefit's yearly limit.");
      total += a; clean.push([s.benefitId, a]);
    }
    if (total > Number(st.flexPool)) return bad(res, `You can allocate up to ${Number(st.flexPool).toLocaleString('en-IN')} in total.`);
    await client.query('BEGIN');
    await client.query(`DELETE FROM flex_selections WHERE employee_id = $1 AND year = ${YEAR}`, [req.user._id]);
    for (const [bid, a] of clean) {
      if (a > 0) await client.query(`INSERT INTO flex_selections (employee_id, benefit_id, year, amount) VALUES ($1,$2,${YEAR},$3)`, [req.user._id, bid, a]);
    }
    await client.query('COMMIT');
    res.json({ success: true, message: 'Your plan is saved.' });
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); serverError(res, e); } finally { client.release(); }
});

/* ── Night-shift cab ──────────────────────────────────────────────────── */
router.post('/my/cab', async (req, res) => {
  try {
    const st = await getSettings();
    if (!st.cabEnabled) return bad(res, 'Cab booking is not switched on.');
    const b = req.body || {};
    if (!isDate(b.travelDate)) return bad(res, 'Choose the date.');
    if (!['pickup', 'drop'].includes(b.direction)) return bad(res, 'Choose pickup or drop.');
    if (b.pickupTime && !TIME_RE.test(b.pickupTime)) return bad(res, 'Pickup time is not valid.');
    if (!str(b.pickupAddress, 300) || !str(b.dropAddress, 300)) return bad(res, 'Give the pickup and drop addresses.');
    if (b.travelDate < today()) return bad(res, 'That date has passed.');
    // Needs notice, so the vehicle can actually be arranged.
    if (b.pickupTime) {
      const hours = (new Date(`${b.travelDate}T${b.pickupTime}:00`) - Date.now()) / 36e5;
      if (hours < st.cabCutoffHours) return bad(res, `Cabs need to be booked at least ${st.cabCutoffHours} hours ahead.`);
    }
    const dup = (await pool.query(
      `SELECT 1 FROM cab_requests WHERE employee_id = $1 AND travel_date = $2 AND direction = $3 AND status IN ('requested','approved')`, [req.user._id, b.travelDate, b.direction])).rows[0];
    if (dup) return bad(res, 'You already have a cab request for that date and direction.');
    await pool.query(
      `INSERT INTO cab_requests (employee_id, travel_date, direction, shift_label, pickup_time, pickup_address, drop_address, reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [req.user._id, b.travelDate, b.direction, str(b.shiftLabel, 60), b.pickupTime || null, str(b.pickupAddress, 300), str(b.dropAddress, 300), str(b.reason, 200)]);
    res.status(201).json({ success: true, message: 'Cab requested. You will be told once it is arranged.' });
  } catch (e) { serverError(res, e); }
});
router.put('/my/cab/:id/cancel', async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const r = await pool.query(
      `UPDATE cab_requests SET status = 'cancelled' WHERE id = $1 AND employee_id = $2 AND status IN ('requested','approved') AND travel_date >= CURRENT_DATE RETURNING id`, [req.params.id, req.user._id]);
    if (!r.rows[0]) return bad(res, 'Nothing to cancel.');
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});
router.get('/cab', HR, async (req, res) => {
  try {
    const from = isDate(req.query.from) ? req.query.from : today();
    const r = await pool.query(
      `SELECT c.id, c.travel_date::text AS "travelDate", c.direction, c.shift_label AS "shiftLabel", c.pickup_time AS "pickupTime", c.pickup_address AS "pickupAddress",
              c.drop_address AS "dropAddress", c.reason, c.status, c.vehicle, c.driver_name AS "driverName", c.driver_phone AS "driverPhone", c.decision_note AS "decisionNote",
              e.first_name || ' ' || COALESCE(e.last_name,'') AS name, e.employee_id AS code
         FROM cab_requests c JOIN employees e ON e.id = c.employee_id
        WHERE c.travel_date >= $1::date AND c.status <> 'cancelled' ORDER BY c.travel_date, c.pickup_time NULLS LAST, c.created_at LIMIT 500`, [from]);
    res.json({ success: true, data: r.rows });
  } catch (e) { serverError(res, e); }
});
router.put('/cab/:id', HR, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const b = req.body || {};
    if (!['approved', 'rejected'].includes(b.status)) return bad(res, 'Approve or reject.');
    if (b.status === 'approved' && !str(b.vehicle, 60)) return bad(res, 'Give the vehicle or cab details.');
    if (b.status === 'rejected' && !str(b.note, 200)) return bad(res, 'Say why it cannot be arranged.');
    const r = await pool.query(
      `UPDATE cab_requests SET status=$1, vehicle=$2, driver_name=$3, driver_phone=$4, decision_note=$5, pickup_time=COALESCE($6, pickup_time), decided_by=$7
        WHERE id=$8 AND status IN ('requested','approved') RETURNING employee_id, travel_date::text AS d`,
      [b.status, str(b.vehicle, 60), str(b.driverName, 80), str(b.driverPhone, 30), str(b.note, 200), TIME_RE.test(b.pickupTime || '') ? b.pickupTime : null, req.user._id, req.params.id]);
    if (!r.rows[0]) return bad(res, 'Not found, or already closed.', 404);
    const x = r.rows[0];
    notify(x.employee_id,
      b.status === 'approved' ? `Your cab for ${x.d} is arranged` : `Your cab request for ${x.d} could not be arranged`,
      b.status === 'approved' ? [str(b.vehicle, 60), b.driverName, b.driverPhone].filter(Boolean).join(' · ') : str(b.note, 200), '/benefits');
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});

module.exports = router;
