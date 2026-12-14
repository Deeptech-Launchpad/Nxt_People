/* Night-shift safety for women (#40).
 *
 * When HR switches it on (mode 'warn' or 'require'), putting a woman on a night
 * shift needs a safety record: her written consent and the transport that has
 * been arranged. 'require' refuses the assignment without one; 'warn' allows it
 * and says so. A shift counts as a night shift if it overlaps the night window
 * (default 20:00–06:00; configurable, since the legal window differs by state). */
const pool = require('../db');

const mins = (s) => { const [h, m] = String(s || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };

/** Does [start,end) (wrapping past midnight if end <= start) overlap the night window? */
function overlapsNight(start, end, from, to) {
  const a = mins(start), b = mins(end), f = mins(from), t = mins(to);
  if ([a, b, f, t].some(x => x == null)) return false;
  const seg = (s, e) => (e > s ? [[s, e]] : [[s, 1440], [0, e]]);
  const A = seg(a, b), N = seg(f, t);
  return A.some(([s1, e1]) => N.some(([s2, e2]) => Math.max(s1, s2) < Math.min(e1, e2)));
}

async function getSettings(db = pool) {
  try { return (await db.query(`SELECT mode, night_from AS "nightFrom", night_to AS "nightTo" FROM night_safety_settings WHERE id = 1`)).rows[0] || { mode: 'off' }; }
  catch { return { mode: 'off' }; }
}

/**
 * Who among `employeeIds` would be put on a night shift without a valid safety
 * record. Returns { mode, night, flagged: [{id, name}] }.
 */
async function assess(db, employeeIds, shiftId, onDate) {
  const cfg = await getSettings(db);
  if (cfg.mode === 'off' || !employeeIds?.length || !shiftId) return { mode: 'off', night: false, flagged: [] };
  const shift = (await db.query(`SELECT name, start_time, end_time FROM shifts WHERE id = $1`, [shiftId])).rows[0];
  if (!shift || !overlapsNight(shift.start_time, shift.end_time, cfg.nightFrom, cfg.nightTo)) return { mode: cfg.mode, night: false, flagged: [] };
  const date = onDate ? String(onDate).slice(0, 10) : new Date().toLocaleDateString('en-CA');
  const r = await db.query(
    `SELECT e.id, e.first_name, e.last_name FROM employees e
      WHERE e.id = ANY($1::uuid[]) AND lower(coalesce(e.gender, '')) IN ('female', 'f', 'woman')
        AND NOT EXISTS (SELECT 1 FROM night_safety_records n WHERE n.employee_id = e.id AND n.revoked_at IS NULL
                          AND (n.valid_until IS NULL OR n.valid_until >= $2::date))`,
    [employeeIds, date]);
  return { mode: cfg.mode, night: true, shiftName: shift.name, flagged: r.rows.map(x => ({ id: x.id, name: `${x.first_name} ${x.last_name || ''}`.trim() })) };
}

/** Message for a refusal / warning. */
function describe(a) {
  const names = a.flagged.slice(0, 4).map(f => f.name).join(', ') + (a.flagged.length > 4 ? ` and ${a.flagged.length - 4} more` : '');
  return `${a.shiftName} is a night shift. ${names} ${a.flagged.length === 1 ? 'has' : 'have'} no night-shift safety record (consent and transport). Add it in Attendance → Roster → Night safety first.`;
}

module.exports = { assess, describe, overlapsNight, getSettings };
