/**
 * routes/kiosk.js — what the entrance tablet calls. No user is signed in on the
 * tablet: it proves itself with a long random device token (header
 * x-kiosk-token; only the hash is stored), and each person proves themself with
 * their employee ID and personal PIN.
 *
 * The punch itself is NOT re-implemented here. After the PIN is checked, this
 * calls the very same /api/attendance/checkin and /checkout the app uses, as
 * that person (a two-minute token), so shifts, lateness, permissions, geofence
 * and every attendance rule apply exactly as they do everywhere else.
 * Mounted at /api/kiosk.
 */
const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const pool = require('../db');
const { getMethodSettings, parseSelfie } = require('../utils/selfies');
const { hashToken } = require('./attendance-methods');
const logger = require('../logger');

const MAX_FAILS = 5;
const LOCK_MINUTES = 10;
const DUMMY = bcrypt.hashSync('kiosk-timing-dummy', 10);

const limiter = rateLimit({
  windowMs: 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false,
  skip: () => process.env.NODE_ENV !== 'production' || process.env.RATE_LIMIT_DISABLED === 'true',
  message: { success: false, message: 'Too many tries. Please wait a minute.' },
});
router.use(limiter);

async function kioskFrom(req, res) {
  const token = String(req.headers['x-kiosk-token'] || '');
  if (token.length < 20) { res.status(401).json({ success: false, message: 'This tablet is not set up.' }); return null; }
  const r = await pool.query(`SELECT id, name, location_name, latitude::float AS lat, longitude::float AS lng, is_active FROM attendance_kiosks WHERE token_hash = $1`, [hashToken(token)]);
  const k = r.rows[0];
  if (!k || !k.is_active) { res.status(401).json({ success: false, message: 'This tablet is not set up or has been switched off.' }); return null; }
  const s = await getMethodSettings();
  if (!s.kioskEnabled) { res.status(403).json({ success: false, message: 'Tablet check-in is switched off by HR.' }); return null; }
  await pool.query(`UPDATE attendance_kiosks SET last_seen_at = NOW() WHERE id = $1`, [k.id]);
  return { k, s };
}

router.get('/ping', async (req, res) => {
  try {
    const ctx = await kioskFrom(req, res);
    if (!ctx) return;
    res.json({ success: true, data: { name: ctx.k.name, location: ctx.k.location_name, selfieMode: ctx.s.selfieMode } });
  } catch (e) { logger.error({ err: e.message }, '[kiosk] ping'); res.status(500).json({ success: false, message: 'Server error' }); }
});

const record = (kioskId, employeeId, code, action, outcome, detail) =>
  pool.query(`INSERT INTO kiosk_punches (kiosk_id, employee_id, code_entered, action, outcome, detail) VALUES ($1,$2,$3,$4,$5,$6)`,
    [kioskId, employeeId || null, String(code || '').slice(0, 40), action, outcome, String(detail || '').slice(0, 200)]).catch(() => {});

router.post('/punch', async (req, res) => {
  try {
    const ctx = await kioskFrom(req, res);
    if (!ctx) return;
    const { k, s } = ctx;
    const code = String(req.body.code || '').trim();
    const pin = String(req.body.pin || '');
    const action = req.body.action === 'out' ? 'out' : 'in';
    if (!code || !/^\d{4,6}$/.test(pin)) return res.status(400).json({ success: false, message: 'Enter your employee ID and PIN.' });

    const emp = (await pool.query(
      `SELECT e.id, e.first_name AS "firstName", e.status, e.deleted_at, p.pin_hash, p.failed_attempts, p.locked_until
         FROM employees e LEFT JOIN employee_kiosk_pins p ON p.employee_id = e.id
        WHERE UPPER(e.employee_id) = UPPER($1) LIMIT 1`, [code])).rows[0];

    // One answer for unknown ID, no PIN and wrong PIN, so the tablet cannot be used to find out who exists.
    const wrong = async () => {
      if (emp?.pin_hash) {
        // A lock that has run out starts a fresh count; otherwise one typo after
        // a lock would be failure number 6 and lock the person out again.
        const lockRanOut = emp.locked_until && new Date(emp.locked_until) <= new Date();
        const n = (lockRanOut ? 0 : (emp.failed_attempts || 0)) + 1;
        await pool.query(`UPDATE employee_kiosk_pins SET failed_attempts = $2::int, locked_until = CASE WHEN $2::int >= $3::int THEN NOW() + ($4::text || ' minutes')::interval ELSE locked_until END WHERE employee_id = $1`,
          [emp.id, n, MAX_FAILS, String(LOCK_MINUTES)]);
      }
      await record(k.id, emp?.id, code, action, 'denied', 'wrong id or pin');
      return res.status(401).json({ success: false, message: 'That ID and PIN do not match.' });
    };
    if (!emp || emp.deleted_at || (emp.status && emp.status !== 'active')) { await bcrypt.compare(pin, DUMMY); return await wrong(); }
    if (emp.locked_until && new Date(emp.locked_until) > new Date()) {
      await record(k.id, emp.id, code, action, 'locked', 'too many wrong PINs');
      return res.status(429).json({ success: false, message: `Too many wrong tries. Try again in ${LOCK_MINUTES} minutes, or use the app.` });
    }
    if (!emp.pin_hash) { await bcrypt.compare(pin, DUMMY); return await wrong(); }
    if (!(await bcrypt.compare(pin, emp.pin_hash))) return await wrong();
    await pool.query(`UPDATE employee_kiosk_pins SET failed_attempts = 0, locked_until = NULL WHERE employee_id = $1`, [emp.id]);

    if (s.selfieMode === 'required' && action === 'in' && !parseSelfie(req.body.selfie)) {
      await record(k.id, emp.id, code, action, 'refused', 'selfie required');
      return res.status(400).json({ success: false, code: 'SELFIE_REQUIRED', message: 'A selfie is needed to check in. Allow the camera and try again.' });
    }

    // Act as this person, for two minutes, through the normal attendance routes.
    const jwtToken = jwt.sign({ id: emp.id }, process.env.JWT_SECRET, { expiresIn: '2m' });
    const base = `http://127.0.0.1:${req.socket.localPort}/api/attendance`;
    const body = { location: k.location_name || `Office (${k.name})`, latitude: k.lat, longitude: k.lng };
    if (action === 'in') { body.selfie = req.body.selfie; body.selfieSource = 'kiosk'; }
    const r = await fetch(`${base}/${action === 'in' ? 'checkin' : 'checkout'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwtToken}`, 'X-Forwarded-For': req.ip || '' },
      body: JSON.stringify(body),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = out.code === 'LATE_CHECKIN_DECISION_REQUIRED'
        ? 'You are late, and a late check-in needs a reason. Please check in using the Nxt People app or website.'
        : (out.message || 'Could not record that.');
      await record(k.id, emp.id, code, action, 'refused', msg);
      return res.status(r.status === 401 ? 400 : r.status).json({ success: false, code: out.code, message: msg });
    }
    await record(k.id, emp.id, code, action, 'ok', out.message);
    res.json({ success: true, data: { name: emp.firstName, action, message: out.message || (action === 'in' ? 'Checked in' : 'Checked out'), late: out.lateMinutes || 0 } });
  } catch (e) {
    logger.error({ err: e.message }, '[kiosk] punch');
    res.status(500).json({ success: false, message: 'Something went wrong. Please try again, or use the app.' });
  }
});

module.exports = router;
