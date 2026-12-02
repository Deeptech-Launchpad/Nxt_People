/* ── Re-apply the attendance policy to days already recorded ───────────────
 *  A day's status is written once, at check-out, under whatever policy was in
 *  force that afternoon. Changing the policy afterwards therefore leaves every
 *  older day saying what the old rule said — which is why the reference puts an
 *  "Update older attendance entries" button on the policy screen rather than
 *  silently rewriting history on save.
 *
 *  Two things keep this honest:
 *
 *    It never runs on its own. Somebody has to ask for it, and the dry run is
 *    the default — apply is a second, deliberate call.
 *
 *    It respects the effective date. Days before it are left exactly as they
 *    are, so a month that has already been reported on cannot move underneath
 *    whoever reported it.
 *
 *  Only `status` moves. Punches, working_hours and late_minutes are the record
 *  of what happened; the policy decides what to CALL that, not what it was.
 * ────────────────────────────────────────────────────────────────────────── */

const { classifyDay } = require('./attendanceRule');

// Every fact a day needs to be classified: the punches, and whatever else the
// company had already approved for it.
const DAY_QUERY = `
  SELECT a.id, a.date::text AS d, a.status, a.working_hours, a.late_minutes,
         e.employee_id AS code,
         TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS name,
         (a.check_in IS NOT NULL OR a.check_out IS NOT NULL) AS has_punch,
         (a.check_out IS NOT NULL) AS finished,
         EXTRACT(EPOCH FROM (sh.end_time::time - sh.start_time::time))/3600.0 AS shift_hours,
         COALESCE(sh.grace_minutes, 15) AS grace,
         COALESCE((
           SELECT MAX(CASE WHEN l.is_half_day THEN 0.5 ELSE 1 END)
             FROM leaves l
            WHERE l.employee_id = a.employee_id AND l.status = 'approved'
              AND l.leave_type <> 'permission'
              AND a.date BETWEEN l.start_date AND l.end_date), 0) AS leave_portion,
         COALESCE((
           SELECT SUM(COALESCE(l.hours, 0))
             FROM leaves l
            WHERE l.employee_id = a.employee_id AND l.status = 'approved'
              AND l.leave_type = 'permission'
              AND a.date BETWEEN l.start_date AND l.end_date), 0) AS permission_hours,
         EXISTS (
           SELECT 1 FROM on_duty_requests o
            WHERE o.employee_id = a.employee_id AND o.status = 'approved'
              AND a.date BETWEEN o.start_date AND o.end_date) AS on_duty
    FROM attendance a
    JOIN employees e ON e.id = a.employee_id
    LEFT JOIN shifts sh ON sh.id = e.shift_id
   WHERE a.date >= $1::date
     AND a.date < (NOW() AT TIME ZONE $2)::date
     AND e.deleted_at IS NULL
     AND COALESCE(e.employment_type, '') <> 'Employee Profile'
   ORDER BY a.date DESC, e.employee_id`;

/**
 * @param {object}  client   pg client or pool
 * @param {object}  cfg      the attendance policy, as the engine reads it
 * @param {string}  from     earliest date to touch (YYYY-MM-DD)
 * @param {string}  tz       org timezone, so "before today" means today here
 * @param {boolean} apply    false (default) reports; true writes
 */
async function reprocess(client, { cfg, from, tz = 'Asia/Kolkata', apply = false }) {
  const { rows } = await client.query(DAY_QUERY, [from, tz]);

  // An unfinished day is not a short day. Somebody checked in this morning and
  // has not left yet; classifying that as absent would be nonsense.
  const finished = rows.filter(r => r.finished);

  const changes = [];
  const transitions = new Map();

  for (const r of finished) {
    const verdict = classifyDay({
      workedHours: Number(r.working_hours) || 0,
      hasPunch: r.has_punch,
      leavePortion: Number(r.leave_portion) || 0,
      permissionHours: Number(r.permission_hours) || 0,
      onDuty: r.on_duty,
      lateMinutes: Number(r.late_minutes) || 0,
      graceMinutes: Number(r.grace) || 0,
      cfg,
      shiftHours: r.shift_hours === null ? null : Number(r.shift_hours),
    });

    // 'late' and 'present' are both a full present day. Treating a change
    // between them as a change would report the whole database as moving.
    const sameDay = (a, b) =>
      a === b || (['present', 'late'].includes(a) && ['present', 'late'].includes(b));
    if (sameDay(r.status, verdict.status)) continue;

    const key = `${r.status} → ${verdict.status}`;
    transitions.set(key, (transitions.get(key) || 0) + 1);
    changes.push({
      id: r.id, code: r.code, name: r.name, date: r.d,
      hours: Number(r.working_hours) || 0,
      owed: verdict.owed,
      from: r.status, to: verdict.status,
      present: verdict.present, absent: verdict.absent, leave: verdict.leave,
    });
  }

  let written = 0;
  if (apply && changes.length) {
    // One statement rather than a query per row: this can be thousands of days,
    // and a loop would hold a connection open for the whole sweep.
    const ids = changes.map(c => c.id);
    const statuses = changes.map(c => c.to);
    const r = await client.query(
      `UPDATE attendance a
          SET status = v.status, updated_at = NOW()
         FROM (SELECT UNNEST($1::uuid[]) AS id, UNNEST($2::text[]) AS status) v
        WHERE a.id = v.id`,
      [ids, statuses]
    );
    written = r.rowCount;
  }

  return {
    scanned: rows.length,
    finished: finished.length,
    changed: changes.length,
    written,
    transitions: [...transitions.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count),
    sample: changes.slice(0, 25),
  };
}

/* ── One person, the days one approval actually touches ────────────────────
 *  A day is classified once, at check-out, from what the company had approved
 *  AT THAT MOMENT. The usual sequence is the other way round: somebody punches
 *  out at six and their approver acts the next morning. So an hour of
 *  permission granted after the fact never reached the day it was granted for,
 *  and that day stayed "Half Day" for good — measured against a full shift it
 *  was never expected to work.
 *
 *  This re-asks the same question, for one employee, over the range of the
 *  leave that just changed. It is deliberately NOT the bulk sweep above: it
 *  visits only that range, so no month can move under somebody who has already
 *  reported on it, and `ruleEffectiveFrom` is still honoured for the same
 *  reason.
 *
 *  Only `status` moves, and only on days that are finished — an unfinished day
 *  has no verdict to correct yet.
 */
const RANGE_DAY_QUERY = `
  SELECT a.id, a.date::text AS d, a.status, a.working_hours, a.late_minutes,
         (a.check_in IS NOT NULL OR a.check_out IS NOT NULL) AS has_punch,
         (a.check_out IS NOT NULL) AS finished,
         EXTRACT(EPOCH FROM (sh.end_time::time - sh.start_time::time))/3600.0 AS shift_hours,
         COALESCE(sh.grace_minutes, 15) AS grace,
         COALESCE((
           SELECT MAX(CASE WHEN l.is_half_day THEN 0.5 ELSE 1 END)
             FROM leaves l
            WHERE l.employee_id = a.employee_id AND l.status = 'approved'
              AND l.leave_type <> 'permission'
              AND a.date BETWEEN l.start_date AND l.end_date), 0) AS leave_portion,
         COALESCE((
           SELECT SUM(COALESCE(l.hours, 0))
             FROM leaves l
            WHERE l.employee_id = a.employee_id AND l.status = 'approved'
              AND l.leave_type = 'permission'
              AND a.date BETWEEN l.start_date AND l.end_date), 0) AS permission_hours,
         EXISTS (
           SELECT 1 FROM on_duty_requests o
            WHERE o.employee_id = a.employee_id AND o.status = 'approved'
              AND a.date BETWEEN o.start_date AND o.end_date) AS on_duty
    FROM attendance a
    JOIN employees e ON e.id = a.employee_id
    LEFT JOIN shifts sh ON sh.id = e.shift_id
   WHERE a.employee_id = $3
     AND a.date >= $1::date AND a.date <= $2::date
     AND a.date <= (NOW() AT TIME ZONE $4)::date
     AND e.deleted_at IS NULL`;

// A day fully (or half) covered by approved leave but never punched has no
// `attendance` row to begin with — RANGE_DAY_QUERY above only ever looks at
// rows that already exist. Nothing else in the codebase creates one for a
// day nobody checked into, so a plain CL/SL/LOP taken without a punch never
// got a status anywhere: not a self-view/Team-view difference, the same gap
// either screen reads from. This finds exactly those dates, within the
// range being reclassified, for days covered by an approved leave.
const MISSING_LEAVE_DAY_QUERY = `
  SELECT gs::date::text AS d,
         EXTRACT(EPOCH FROM (sh.end_time::time - sh.start_time::time))/3600.0 AS shift_hours,
         MAX(CASE WHEN l.is_half_day THEN 0.5 ELSE 1 END) AS leave_portion,
         COALESCE(SUM(p.hours), 0) AS permission_hours
    FROM employees e
    LEFT JOIN shifts sh ON sh.id = e.shift_id
    CROSS JOIN LATERAL generate_series($1::date, $2::date, interval '1 day') AS gs
    JOIN leaves l ON l.employee_id = e.id AND l.status = 'approved' AND l.leave_type <> 'permission'
     AND gs::date BETWEEN l.start_date AND l.end_date
    LEFT JOIN leaves p ON p.employee_id = e.id AND p.status = 'approved' AND p.leave_type = 'permission'
     AND gs::date BETWEEN p.start_date AND p.end_date
   WHERE e.id = $3 AND e.deleted_at IS NULL
     AND gs::date <= (NOW() AT TIME ZONE $4)::date
     AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.employee_id = e.id AND a.date = gs::date)
   GROUP BY gs, sh.end_time, sh.start_time`;

// Classifies and (if apply) inserts rows for dates with NO existing
// attendance row that are covered by an approved, non-permission leave —
// the half of the fix that is safe to run in bulk, over however wide a
// range a caller hands it: it is physically incapable of touching a day
// that already has a row (NOT EXISTS in MISSING_LEAVE_DAY_QUERY, plus
// ON CONFLICT DO NOTHING as a second guard), so it can never rewrite a
// punch, and never re-judges a day whose status was already set for some
// other reason. Shared by reclassifyRange (one employee, the range one
// leave approval just touched) and the backfill migration (one employee,
// their entire approved-leave history) — same classifier, same guarantee,
// different range.
async function backfillMissingLeaveDays(client, { employeeId, from, to, cfg = {}, tz = 'Asia/Kolkata', apply = true }) {
  if (!employeeId || !from || !to || from > to) return { changed: 0, changes: [] };

  const { rows: missing } = await client.query(MISSING_LEAVE_DAY_QUERY, [from, to, employeeId, tz]);
  const inserts = [];
  for (const r of missing) {
    const verdict = classifyDay({
      workedHours: 0, hasPunch: false,
      leavePortion: Number(r.leave_portion) || 0,
      permissionHours: Number(r.permission_hours) || 0,
      onDuty: false, lateMinutes: 0, graceMinutes: 0,
      cfg, shiftHours: r.shift_hours === null ? null : Number(r.shift_hours),
    });
    inserts.push({ date: r.d, status: verdict.status });
  }

  if (apply && inserts.length) {
    await client.query(
      `INSERT INTO attendance (employee_id, date, status, working_hours, source)
       SELECT $1, UNNEST($2::date[]), UNNEST($3::text[]), 0, 'system'
       ON CONFLICT (employee_id, date) DO NOTHING`,
      [employeeId, inserts.map(c => c.date), inserts.map(c => c.status)]
    );
  }
  return { changed: inserts.length, changes: inserts };
}

/* `apply` is true by default because the live caller — a leave being approved
 * — has already decided. The repair script passes false to collect the diff
 * first, so that the same classifier answers both questions and a dry run can
 * never disagree with the write that follows it. */
async function reclassifyRange(client, { employeeId, from, to, cfg = {}, tz = 'Asia/Kolkata', apply = true }) {
  if (!employeeId || !from || !to) return { changed: 0, changes: [] };

  // Never reach back past the date the current policy took effect.
  const floor = cfg.ruleEffectiveFrom && cfg.ruleEffectiveFrom > from ? cfg.ruleEffectiveFrom : from;
  if (floor > to) return { changed: 0, changes: [] };

  const { rows } = await client.query(RANGE_DAY_QUERY, [floor, to, employeeId, tz]);
  const changes = [];

  for (const r of rows) {
    if (!r.finished) continue;
    const verdict = classifyDay({
      workedHours: Number(r.working_hours) || 0,
      hasPunch: r.has_punch,
      leavePortion: Number(r.leave_portion) || 0,
      permissionHours: Number(r.permission_hours) || 0,
      onDuty: r.on_duty,
      lateMinutes: Number(r.late_minutes) || 0,
      graceMinutes: Number(r.grace) || 0,
      cfg,
      shiftHours: r.shift_hours === null ? null : Number(r.shift_hours),
    });
    // 'late' and 'present' are both a full present day; moving between them is
    // not a change worth writing.
    const same = r.status === verdict.status ||
      (['present', 'late'].includes(r.status) && ['present', 'late'].includes(verdict.status));
    if (!same) changes.push({ id: r.id, date: r.d, from: r.status, to: verdict.status });
  }

  if (apply && changes.length) {
    await client.query(
      `UPDATE attendance a
          SET status = v.status, updated_at = NOW()
         FROM (SELECT UNNEST($1::uuid[]) AS id, UNNEST($2::text[]) AS status) v
        WHERE a.id = v.id`,
      [changes.map(c => c.id), changes.map(c => c.to)]
    );
  }

  // Same classifier, applied to the dates that have no row at all yet — a
  // day with no punch and a half-day (not full-day) leave correctly comes
  // back 'absent' here too, exactly as classifyDay already treats that case
  // for an existing row; only genuinely leave-covered days get created.
  const inserted = await backfillMissingLeaveDays(client, { employeeId, from: floor, to, cfg, tz, apply });

  return { changed: changes.length + inserted.changed, changes: [...changes, ...inserted.changes] };
}

module.exports = { reprocess, reclassifyRange, backfillMissingLeaveDays };
