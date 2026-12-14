/**
 * routes/attendance-methods.js — how people can mark attendance beyond the app:
 * selfie at check-in, and the entrance tablet (kiosk) with personal PINs.
 * HR configures; everybody can set their own kiosk PIN and see their own selfies.
 * Mounted at /api/attendance-methods. (The tablet itself talks to routes/kiosk.js.)
 */
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { getMethodSettings } = require('../utils/selfies');

router.use(protect);
const HR = authorize('admin', 'director', 'hr_admin');
const bad = (res, msg, code = 400) => res.status(code).json({ success: false, message: msg });
const isUuid = (v) => /^[0-9a-f-]{36}$/i.test(String(v || ''));
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const str = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const num = (v, lo, hi) => { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : NaN; };
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
const newToken = () => crypto.randomBytes(24).toString('hex');

/* What the app needs to know before a check-in. */
router.get('/config', async (req, res) => {
  try {
    const s = await getMethodSettings();
    const pin = await pool.query(`SELECT 1 FROM employee_kiosk_pins WHERE employee_id = $1`, [req.user._id]);
    res.json({ success: true, data: { selfieMode: s.selfieMode, kioskEnabled: !!s.kioskEnabled, hasPin: pin.rows.length > 0 } });
  } catch (e) { res.json({ success: true, data: { selfieMode: 'off', kioskEnabled: false, hasPin: false } }); }
});

router.get('/settings', HR, async (req, res) => {
  try { res.json({ success: true, data: await getMethodSettings() }); } catch (e) { serverError(res, e); }
});
router.put('/settings', HR, async (req, res) => {
  try {
    const { selfieMode, retentionDays, kioskEnabled } = req.body || {};
    if (!['off', 'optional', 'required'].includes(selfieMode)) return bad(res, 'Choose off, optional or required.');
    const d = Number(retentionDays);
    if (!Number.isInteger(d) || d < 7 || d > 365) return bad(res, 'Keep selfies for between 7 and 365 days.');
    await pool.query(`UPDATE attendance_method_settings SET selfie_mode=$1, selfie_retention_days=$2, kiosk_enabled=$3, updated_by=$4, updated_at=NOW() WHERE id=1`,
      [selfieMode, d, !!kioskEnabled, req.user._id]);
    await logAudit(req, { action: 'UPDATE', resource: 'attendance_method_settings', resourceId: '1', changes: { summary: `Selfie ${selfieMode}, kept ${d} days, kiosk ${kioskEnabled ? 'on' : 'off'}` } });
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});

/* ── Selfies ──────────────────────────────────────────────────────────── */
router.get('/selfies', HR, async (req, res) => {
  try {
    const date = isDate(req.query.date) ? req.query.date : new Date().toLocaleDateString('en-CA');
    const r = await pool.query(
      `SELECT s.id, s.date::text AS date, s.kind, s.source, s.created_at AS "at", e.first_name || ' ' || COALESCE(e.last_name,'') AS name, e.employee_id AS code, e.department
         FROM attendance_selfies s JOIN employees e ON e.id = s.employee_id
        WHERE s.date = $1::date ORDER BY s.created_at DESC LIMIT 400`, [date]);
    res.json({ success: true, data: r.rows });
  } catch (e) { serverError(res, e); }
});
router.get('/selfies/:id/image', async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const r = await pool.query(`SELECT employee_id, mime, image FROM attendance_selfies WHERE id = $1`, [req.params.id]);
    const row = r.rows[0];
    if (!row) return bad(res, 'Not found', 404);
    const hr = ['admin', 'director', 'hr_admin'].includes(req.user.role);
    if (!hr && row.employee_id !== req.user._id) return bad(res, 'Not allowed', 403);
    res.set('Content-Type', row.mime); res.set('Cache-Control', 'private, max-age=300');
    res.send(row.image);
  } catch (e) { serverError(res, e); }
});

/* ── My kiosk PIN ─────────────────────────────────────────────────────── */
router.get('/my-pin', async (req, res) => {
  try {
    const r = await pool.query(`SELECT updated_at FROM employee_kiosk_pins WHERE employee_id = $1`, [req.user._id]);
    res.json({ success: true, data: { hasPin: !!r.rows[0], updatedAt: r.rows[0]?.updated_at || null, employeeCode: req.user.employeeId } });
  } catch (e) { serverError(res, e); }
});
router.put('/my-pin', async (req, res) => {
  try {
    const { pin, currentPassword } = req.body || {};
    if (!/^\d{4,6}$/.test(String(pin || ''))) return bad(res, 'The PIN must be 4 to 6 digits.');
    if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) return bad(res, 'Choose a PIN that is not all one digit or a simple run.');
    const u = await pool.query(`SELECT password FROM employees WHERE id = $1`, [req.user._id]);
    if (!u.rows[0]?.password || !(await bcrypt.compare(String(currentPassword || ''), u.rows[0].password))) return bad(res, 'Your current password is not correct.', 403);
    const h = await bcrypt.hash(String(pin), 10);
    await pool.query(
      `INSERT INTO employee_kiosk_pins (employee_id, pin_hash) VALUES ($1,$2)
       ON CONFLICT (employee_id) DO UPDATE SET pin_hash=$2, failed_attempts=0, locked_until=NULL, updated_at=NOW()`, [req.user._id, h]);
    await logAudit(req, { action: 'UPDATE', resource: 'kiosk_pin', resourceId: req.user._id, changes: { summary: 'Kiosk PIN set' } });
    res.json({ success: true, message: 'Your kiosk PIN is saved.' });
  } catch (e) { serverError(res, e); }
});
/** HR clears a PIN (forgotten or locked); the person sets a new one. */
router.delete('/pins/:employeeId', HR, async (req, res) => {
  try {
    if (!isUuid(req.params.employeeId)) return bad(res, 'Not found', 404);
    await pool.query(`DELETE FROM employee_kiosk_pins WHERE employee_id = $1`, [req.params.employeeId]);
    await logAudit(req, { action: 'DELETE', resource: 'kiosk_pin', resourceId: req.params.employeeId, changes: { summary: 'Kiosk PIN cleared by HR' } });
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});

/* ── Kiosks (HR) ──────────────────────────────────────────────────────── */
const KIOSK_COLS = `id, name, location_name AS "locationName", latitude::float AS latitude, longitude::float AS longitude, is_active AS "isActive", last_seen_at AS "lastSeenAt", created_at AS "createdAt"`;
router.get('/kiosks', HR, async (req, res) => {
  try { res.json({ success: true, data: (await pool.query(`SELECT ${KIOSK_COLS} FROM attendance_kiosks ORDER BY created_at`)).rows }); }
  catch (e) { serverError(res, e); }
});
function kioskBody(b) {
  const lat = num(b.latitude, -90, 90), lng = num(b.longitude, -180, 180);
  if (!str(b.name, 80)) return { error: 'Give the tablet a name.' };
  if (Number.isNaN(lat) || Number.isNaN(lng) || (lat == null) !== (lng == null)) return { error: 'Give both latitude and longitude, or neither.' };
  return { v: [str(b.name, 80), str(b.locationName, 120), lat, lng] };
}
router.post('/kiosks', HR, async (req, res) => {
  try {
    const k = kioskBody(req.body || {});
    if (k.error) return bad(res, k.error);
    const token = newToken();
    const r = await pool.query(
      `INSERT INTO attendance_kiosks (name, location_name, latitude, longitude, token_hash, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [...k.v, hashToken(token), req.user._id]);
    await logAudit(req, { action: 'CREATE', resource: 'attendance_kiosk', resourceId: r.rows[0].id, changes: { summary: `Kiosk "${k.v[0]}" added` } });
    // The token is shown once. Only its hash is kept.
    res.status(201).json({ success: true, id: r.rows[0].id, token });
  } catch (e) { serverError(res, e); }
});
router.put('/kiosks/:id', HR, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const k = kioskBody(req.body || {});
    if (k.error) return bad(res, k.error);
    const r = await pool.query(`UPDATE attendance_kiosks SET name=$1, location_name=$2, latitude=$3, longitude=$4, is_active=$5 WHERE id=$6 RETURNING id`,
      [...k.v, req.body.isActive !== false, req.params.id]);
    if (!r.rows[0]) return bad(res, 'Not found', 404);
    res.json({ success: true });
  } catch (e) { serverError(res, e); }
});
/** A lost or stolen tablet: new token, old one stops working at once. */
router.post('/kiosks/:id/rotate', HR, async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return bad(res, 'Not found', 404);
    const token = newToken();
    const r = await pool.query(`UPDATE attendance_kiosks SET token_hash = $1 WHERE id = $2 RETURNING id`, [hashToken(token), req.params.id]);
    if (!r.rows[0]) return bad(res, 'Not found', 404);
    await logAudit(req, { action: 'UPDATE', resource: 'attendance_kiosk', resourceId: req.params.id, changes: { summary: 'Kiosk token replaced' } });
    res.json({ success: true, token });
  } catch (e) { serverError(res, e); }
});
router.get('/kiosk-log', HR, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT p.id, p.created_at AS "at", p.action, p.outcome, p.detail, p.code_entered AS "code", k.name AS kiosk, e.first_name || ' ' || COALESCE(e.last_name,'') AS name
         FROM kiosk_punches p LEFT JOIN attendance_kiosks k ON k.id = p.kiosk_id LEFT JOIN employees e ON e.id = p.employee_id
        ORDER BY p.created_at DESC LIMIT 100`);
    res.json({ success: true, data: r.rows });
  } catch (e) { serverError(res, e); }
});

module.exports = router;
module.exports.hashToken = hashToken;
