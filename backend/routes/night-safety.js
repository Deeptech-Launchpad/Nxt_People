/* Night-shift safety records for women (#40). HR only.
 *   GET  /api/night-safety            settings + records + women currently on a night shift without a record
 *   PUT  /api/night-safety/settings   {mode: off|warn|require, nightFrom, nightTo}
 *   POST /api/night-safety/records    {employeeId, consentOn, transportNote, validUntil?}
 *   PUT  /api/night-safety/records/:id/revoke
 */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const night = require('../utils/nightSafety');

const router = express.Router();
router.use(protect, authorize('admin', 'director', 'hr_admin'));
const bad = (res, m, c = 400) => res.status(c).json({ success: false, message: m });
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const YMD = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

router.get('/', async (req, res) => {
  try {
    const settings = await night.getSettings();
    const records = (await pool.query(
      `SELECT n.id, n.employee_id AS "employeeId", n.consent_on::text AS "consentOn", n.transport_note AS "transportNote",
              n.valid_until::text AS "validUntil", n.recorded_at AS "recordedAt", n.revoked_at AS "revokedAt",
              e.first_name AS "firstName", e.last_name AS "lastName", e.employee_id AS "employeeCode"
         FROM night_safety_records n JOIN employees e ON e.id = n.employee_id
        ORDER BY (n.revoked_at IS NULL) DESC, n.recorded_at DESC LIMIT 300`)).rows;
    // Women whose shift (default or rostered in the next 14 days) is a night shift with no valid record
    const rows = (await pool.query(
      `SELECT DISTINCT e.id, e.first_name, e.last_name, e.employee_id, s.id AS shift_id, s.name AS shift_name
         FROM employees e
         JOIN shifts s ON s.id = e.shift_id
        WHERE e.deleted_at IS NULL AND e.status = 'active' AND lower(coalesce(e.gender,'')) IN ('female','f','woman')`)).rows;
    const missing = [];
    if (settings.mode !== 'off') {
      for (const r of rows) {
        const a = await night.assess(pool, [r.id], r.shift_id, null);
        if (a.night && a.flagged.length) missing.push({ id: r.id, name: `${r.first_name} ${r.last_name || ''}`.trim(), employeeCode: r.employee_id, shiftName: r.shift_name });
      }
    }
    const women = (await pool.query(
      `SELECT id, first_name AS "firstName", last_name AS "lastName" FROM employees
        WHERE deleted_at IS NULL AND status = 'active' AND lower(coalesce(gender,'')) IN ('female','f','woman')
        ORDER BY first_name`)).rows;
    res.json({ success: true, data: { settings, records, missing, women } });
  } catch (err) { serverError(res, err); }
});

router.put('/settings', async (req, res) => {
  try {
    const b = req.body || {};
    const cur = await night.getSettings();
    const mode = b.mode == null ? cur.mode : b.mode;
    if (!['off', 'warn', 'require'].includes(mode)) return bad(res, 'Mode must be off, warn or require.');
    const from = b.nightFrom || cur.nightFrom || '20:00', to = b.nightTo || cur.nightTo || '06:00';
    if (!HHMM.test(from) || !HHMM.test(to)) return bad(res, 'Times must look like 20:00.');
    await pool.query(`UPDATE night_safety_settings SET mode=$1, night_from=$2, night_to=$3, updated_by=$4, updated_at=NOW() WHERE id=1`, [mode, from, to, req.user._id]);
    await logAudit(req, { action: 'UPDATE', resource: 'Night safety settings', resourceId: '1',
      changes: { summary: 'night shift safety', fields: [{ field: 'mode', from: cur.mode, to: mode }, { field: 'nightFrom', from: cur.nightFrom, to: from }, { field: 'nightTo', from: cur.nightTo, to: to }] } });
    res.json({ success: true, message: 'Saved' });
  } catch (err) { serverError(res, err); }
});

router.post('/records', async (req, res) => {
  try {
    const { employeeId, consentOn, transportNote, validUntil } = req.body || {};
    if (!employeeId) return bad(res, 'Choose an employee.');
    if (!YMD.test(String(consentOn || ''))) return bad(res, 'Give the date she consented.');
    if (validUntil && !YMD.test(String(validUntil))) return bad(res, 'Valid-until must be a date.');
    if (String(transportNote || '').trim().length < 3) return bad(res, 'Describe the transport arranged (cab, pick-up point, escort…).');
    const emp = (await pool.query(`SELECT id, first_name FROM employees WHERE id = $1 AND deleted_at IS NULL`, [employeeId])).rows[0];
    if (!emp) return bad(res, 'Employee not found', 404);
    const r = await pool.query(
      `INSERT INTO night_safety_records (employee_id, consent_on, transport_note, valid_until, recorded_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [employeeId, consentOn, String(transportNote).trim().slice(0, 500), validUntil || null, req.user._id]);
    await logAudit(req, { action: 'CREATE', resource: 'Night safety record', resourceId: r.rows[0].id, changes: { summary: `night shift consent for ${emp.first_name}`, fields: [] } });
    res.json({ success: true, message: 'Safety record saved' });
  } catch (err) { serverError(res, err); }
});

router.put('/records/:id/revoke', async (req, res) => {
  try {
    const r = await pool.query(`UPDATE night_safety_records SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [req.params.id]);
    if (!r.rowCount) return bad(res, 'Not found', 404);
    await logAudit(req, { action: 'UPDATE', resource: 'Night safety record', resourceId: req.params.id, changes: { summary: 'revoked', fields: [{ field: 'status', from: 'active', to: 'revoked' }] } });
    res.json({ success: true, message: 'Record withdrawn' });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
