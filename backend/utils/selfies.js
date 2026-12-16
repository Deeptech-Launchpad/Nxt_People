/* Selfie-at-check-in helpers, shared by the check-in route and the kiosk.
 * A selfie is a small JPEG sent as a data URL. It is kept for a limited time
 * only (attendance_method_settings.selfie_retention_days) because a photo of a
 * face is personal data, and is readable by HR and the person it shows. */
const pool = require('../db');
const logger = require('../logger');

const MAX_BYTES = 300 * 1024;

async function getMethodSettings() {
  const r = await pool.query(`SELECT selfie_mode AS "selfieMode", selfie_retention_days AS "retentionDays", kiosk_enabled AS "kioskEnabled" FROM attendance_method_settings WHERE id = 1`);
  return r.rows[0] || { selfieMode: 'off', retentionDays: 90, kioskEnabled: false };
}

/** data:image/jpeg;base64,... → { buf, mime } or null when it is not a usable photo. */
function parseSelfie(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 500 || buf.length > MAX_BYTES) return null;
  return { buf, mime: m[1] };
}

/** Keep the photo against today's row. Never throws — a punch is already made. */
async function saveSelfie({ employeeId, attendanceId, date, dataUrl, source = 'app', kind = 'in' }) {
  try {
    const p = parseSelfie(dataUrl);
    if (!p) return false;
    await pool.query(
      `INSERT INTO attendance_selfies (employee_id, attendance_id, date, kind, source, mime, image) VALUES ($1,$2,$3::date,$4,$5,$6,$7)`,
      [employeeId, attendanceId || null, date, kind, source, p.mime, p.buf]);
    return true;
  } catch (e) {
    logger.warn({ err: e.message }, '[selfie] not saved');
    return false;
  }
}

async function purgeOldSelfies() {
  const s = await getMethodSettings();
  const days = Math.max(7, Number(s.retentionDays) || 90);
  const r = await pool.query(`DELETE FROM attendance_selfies WHERE created_at < NOW() - ($1 || ' days')::interval`, [String(days)]);
  return r.rowCount;
}

module.exports = { getMethodSettings, parseSelfie, saveSelfie, purgeOldSelfies, MAX_BYTES };
