/* Month-end attendance lock helpers. A month is locked when HR has closed it
 * (attendance_month_locks.is_locked). Write paths call assertUnlocked() with
 * the dates they are about to change; it throws an error carrying
 * {status:423, message} that routes turn into a normal JSON response. */
const pool = require('../db');

const monthOf = (d) => String(d instanceof Date ? d.toLocaleDateString('en-CA') : d).slice(0, 7);
const label = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

/** Months (YYYY-MM) among the given dates that are locked, sorted. */
async function lockedMonths(dates, db = pool) {
  const months = [...new Set((Array.isArray(dates) ? dates : [dates]).filter(Boolean).map(monthOf))];
  if (!months.length) return [];
  const r = await db.query('SELECT month FROM attendance_month_locks WHERE is_locked AND month = ANY($1) ORDER BY month', [months]);
  return r.rows.map(x => x.month);
}

/** Every month touched by a date range, inclusive (YYYY-MM-DD strings). */
function monthsBetween(start, end) {
  const out = []; let [y, m] = [+String(start).slice(0, 4), +String(start).slice(5, 7)];
  const [ey, em] = [+String(end).slice(0, 4), +String(end).slice(5, 7)];
  while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2, '0')}-01`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}

async function assertUnlocked(dates, db = pool) {
  const locked = await lockedMonths(dates, db);
  if (locked.length) {
    const err = new Error(`${label(locked[0])} attendance is closed. Ask HR to reopen the month if this needs to change.`);
    err.status = 423; err.locked = locked;
    throw err;
  }
}

/** Express helper: respond and return true if the dates fall in a closed month. */
async function blockIfLocked(res, dates, db = pool) {
  try { await assertUnlocked(dates, db); return false; }
  catch (e) { if (e.status === 423) { res.status(423).json({ success: false, message: e.message, locked: e.locked }); return true; } throw e; }
}

module.exports = { lockedMonths, assertUnlocked, blockIfLocked, monthsBetween, monthOf, label };
