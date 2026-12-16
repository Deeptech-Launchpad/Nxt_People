/* Overtime (#38) and shift allowance (#39).
 *
 *   GET  /api/overtime/settings                    anyone (so screens know whether the feature is on)
 *   PUT  /api/overtime/settings                    HR
 *   GET  /api/overtime/my?month=YYYY-MM            my claims + days I worked extra and have not claimed
 *   POST /api/overtime                             {date, hours, reason}  claim for myself
 *   DELETE /api/overtime/:id                       withdraw my own pending claim
 *   GET  /api/overtime/team?status=&month=         claims of my reports (HR: everybody)
 *   PUT  /api/overtime/:id/decide                  {action: approve|reject, note?, hours?}
 *   GET  /api/overtime/payroll?month=YYYY-MM       HR: approved overtime + shift allowance ready for payroll
 *   POST /api/overtime/payroll/send                HR: {month, kind: overtime|allowance, employeeIds?}
 *
 * Overtime reaches payroll only when HR sends it, as an ordinary payroll
 * adjustment (type overtime → part of gross; shift allowance → bonus). The
 * payroll calculation itself is untouched. Draft payslips need regenerating
 * after a send; a locked or paid payslip is never altered. */
const express = require('express');
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { reportsScope } = require('../utils/roles');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { blockIfLocked } = require('../utils/attendanceLock');
const { createNotification } = require('./notifications');
const { DEFAULT_TZ } = require('../utils/timezone');
const { section } = require('../utils/attendanceConfig');

const router = express.Router();
router.use(protect);

const HR = ['admin', 'director', 'hr_admin'];
const APPROVERS = [...HR, 'manager', 'team_incharge'];
const MONTH_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (res, m, c = 400) => res.status(c).json({ success: false, message: m });
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: DEFAULT_TZ });
const thisMonth = () => today().slice(0, 7);
const nextMonthStart = (m) => { const y = +m.slice(0, 4), mo = +m.slice(5, 7); return mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`; };
const monthLabel = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

const SET_SQL = `SELECT enabled, multiplier::float AS multiplier, min_minutes AS "minMinutes",
  max_hours_per_day::float AS "maxHoursPerDay", rate_basis AS "rateBasis",
  divisor_days AS "divisorDays", hours_per_day::float AS "hoursPerDay" FROM overtime_settings WHERE id = 1`;
const getSettings = async (db = pool) => {
  const row = (await db.query(SET_SQL)).rows[0];
  // The unpaid break set in the attendance policy comes off worked hours here
  // too, so overtime agrees with how the day itself was judged.
  try { row.autoBreak = (await section('policy')).autoBreak || null; } catch { row.autoBreak = null; }
  return row;
};

/* Hours of a shift from its "HH:MM" start/end; an overnight shift wraps. */
function shiftHours(start, end) {
  const t = (s) => { const [h, m] = String(s || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };
  const a = t(start), b = t(end);
  if (a == null || b == null) return null;
  let d = b - a; if (d <= 0) d += 24 * 60;
  return d / 60;
}

/* Extra hours worked per day = worked − expected (that day's shift length,
 * or the standard day when there is no shift). */
const EXTRA_SQL = `
  SELECT a.employee_id, a.date::text AS date, a.working_hours::float AS worked,
         COALESCE(s.start_time, ds.start_time) AS st, COALESCE(s.end_time, ds.end_time) AS en
    FROM attendance a
    LEFT JOIN shifts s ON s.id = a.shift_id
    LEFT JOIN shifts ds ON ds.is_default = TRUE AND a.shift_id IS NULL
   WHERE a.check_out IS NOT NULL AND a.working_hours IS NOT NULL`;

function extraOf(row, cfg) {
  const expected = shiftHours(row.st, row.en) || cfg.hoursPerDay;
  let worked = Number(row.worked);
  const ab = cfg.autoBreak;
  if (ab && ab.enabled === true && worked > Number(ab.afterHours || 6)) worked -= Number(ab.minutes || 30) / 60;
  let extra = worked - expected;
  if (cfg.maxHoursPerDay) extra = Math.min(extra, cfg.maxHoursPerDay);
  return { expected, extra: Math.floor(extra * 4) / 4 };     // whole quarter-hours, rounded down
}

/* Hourly rate from the salary structure in force on `ymd`; null if none. */
async function hourlyRate(db, employeeId, ymd, cfg) {
  const s = (await db.query(
    `SELECT basic, hra, conveyance, other_components FROM salary_structures
      WHERE employee_id = $1 AND effective_from <= $2::date ORDER BY effective_from DESC LIMIT 1`,
    [employeeId, ymd])).rows[0];
  if (!s) return null;
  let monthly = Number(s.basic || 0);
  if (cfg.rateBasis === 'gross') {
    monthly += Number(s.hra || 0) + Number(s.conveyance || 0)
      + (Array.isArray(s.other_components) ? s.other_components : []).reduce((t, c) => t + (Number(c.value) || 0), 0);
  }
  if (!(monthly > 0)) return null;
  return monthly / cfg.divisorDays / cfg.hoursPerDay;
}

const ENTRY_SQL = `
  SELECT o.id AS "_id", o.work_date::text AS date, o.hours::float AS hours, o.reason, o.status,
         o.decided_at AS "decidedAt", o.decision_note AS "decisionNote", o.created_at AS "createdAt",
         json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
                           'employeeId', e.employee_id) AS employee,
         (SELECT first_name || ' ' || COALESCE(last_name, '') FROM employees d WHERE d.id = o.decided_by) AS "decidedBy"
    FROM overtime_entries o JOIN employees e ON e.id = o.employee_id`;

/* ── Settings ─────────────────────────────────────────────────────────── */

router.get('/settings', async (req, res) => {
  try { res.json({ success: true, data: await getSettings() }); } catch (err) { serverError(res, err); }
});

router.put('/settings', authorize(...HR), async (req, res) => {
  try {
    const b = req.body || {};
    const before = await getSettings();
    const num = (v, lo, hi, name, allowNull = false) => {
      if ((v === '' || v == null) && allowNull) return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < lo || n > hi) throw Object.assign(new Error(`${name} must be between ${lo} and ${hi}`), { status: 400 });
      return n;
    };
    const next = {
      enabled: !!b.enabled,
      multiplier: num(b.multiplier, 1, 5, 'Rate multiplier'),
      minMinutes: num(b.minMinutes, 0, 480, 'Minimum minutes'),
      maxHoursPerDay: num(b.maxHoursPerDay, 0.25, 16, 'Daily limit', true),
      rateBasis: b.rateBasis === 'gross' ? 'gross' : 'basic',
      divisorDays: num(b.divisorDays, 20, 31, 'Days in a pay month'),
      hoursPerDay: num(b.hoursPerDay, 1, 16, 'Hours in a day'),
    };
    await pool.query(
      `UPDATE overtime_settings SET enabled=$1, multiplier=$2, min_minutes=$3, max_hours_per_day=$4,
         rate_basis=$5, divisor_days=$6, hours_per_day=$7, updated_by=$8, updated_at=NOW() WHERE id=1`,
      [next.enabled, next.multiplier, Math.round(next.minMinutes), next.maxHoursPerDay, next.rateBasis,
        Math.round(next.divisorDays), next.hoursPerDay, req.user._id]);
    await logAudit(req, {
      action: 'UPDATE', resource: 'Overtime settings', resourceId: 'overtime',
      changes: { section: 'overtime', summary: 'overtime settings',
        fields: Object.keys(next).filter(k => String(before[k]) !== String(next[k])).map(k => ({ field: k, from: before[k], to: next[k] })) },
    });
    res.json({ success: true, message: 'Overtime settings saved', data: await getSettings() });
  } catch (err) { if (err.status === 400) return bad(res, err.message); serverError(res, err); }
});

/* ── Employee side ────────────────────────────────────────────────────── */

router.get('/my', async (req, res) => {
  try {
    const month = MONTH_RE.test(req.query.month || '') ? req.query.month : thisMonth();
    const cfg = await getSettings();
    const from = `${month}-01`, to = nextMonthStart(month);
    const [mine, att] = await Promise.all([
      pool.query(`${ENTRY_SQL} WHERE o.employee_id = $1 AND o.work_date >= $2 AND o.work_date < $3 ORDER BY o.work_date DESC`,
        [req.user._id, from, to]),
      pool.query(`${EXTRA_SQL} AND a.employee_id = $1 AND a.date >= $2 AND a.date < $3 ORDER BY a.date`,
        [req.user._id, from, to]),
    ]);
    const claimed = new Set(mine.rows.map(x => x.date));
    const suggestions = cfg.enabled ? att.rows.map(r => ({ date: r.date, worked: r.worked, ...extraOf(r, cfg) }))
      .filter(x => !claimed.has(x.date) && x.extra * 60 >= cfg.minMinutes && x.extra > 0)
      .map(x => ({ date: x.date, worked: x.worked, expected: x.expected, extra: x.extra })) : [];
    res.json({ success: true, data: { settings: cfg, month, entries: mine.rows, suggestions } });
  } catch (err) { serverError(res, err); }
});

router.post('/', async (req, res) => {
  try {
    const cfg = await getSettings();
    if (!cfg.enabled) return bad(res, 'Overtime is not switched on for your organization.', 403);
    const { date, reason } = req.body || {};
    const hours = Number(req.body?.hours);
    if (!DATE_RE.test(date || '')) return bad(res, 'Pick the date you worked extra.');
    if (date > today()) return bad(res, 'You can only claim overtime for a day that has already happened.');
    if (!Number.isFinite(hours) || hours <= 0 || hours > 16) return bad(res, 'Enter the extra hours (for example 1.5).');
    if (hours * 60 < cfg.minMinutes) return bad(res, `Overtime shorter than ${cfg.minMinutes} minutes is not counted.`);
    if (cfg.maxHoursPerDay && hours > cfg.maxHoursPerDay) return bad(res, `You can claim at most ${cfg.maxHoursPerDay} hours of overtime a day.`);
    if (await blockIfLocked(res, date)) return;

    const att = (await pool.query(`${EXTRA_SQL} AND a.employee_id = $1 AND a.date = $2::date`, [req.user._id, date])).rows[0];
    if (!att) return bad(res, 'There is no completed attendance for that day. Check out first, or raise a regularization.');
    const { extra } = extraOf(att, { ...cfg, maxHoursPerDay: null });
    if (hours > extra + 0.01) {
      return bad(res, extra > 0
        ? `Your attendance shows ${extra} extra hours on that day. You can't claim more than that.`
        : 'Your attendance shows no extra hours on that day.');
    }
    const dupe = await pool.query('SELECT 1 FROM overtime_entries WHERE employee_id=$1 AND work_date=$2::date', [req.user._id, date]);
    if (dupe.rowCount) return bad(res, 'You already claimed overtime for that day.', 409);

    const r = await pool.query(
      `INSERT INTO overtime_entries (employee_id, work_date, hours, reason, created_by)
       VALUES ($1, $2::date, $3, $4, $1) RETURNING id`,
      [req.user._id, date, hours, String(reason || '').trim().slice(0, 500) || null]);

    const boss = (await pool.query('SELECT COALESCE(approving_authority_id, reporting_manager_id) AS m FROM employees WHERE id=$1', [req.user._id])).rows[0]?.m;
    if (boss) {
      const who = (await pool.query(`SELECT first_name FROM employees WHERE id=$1`, [req.user._id])).rows[0]?.first_name || 'Someone';
      createNotification(boss, 'alert', 'Overtime to approve',
        `${who} claimed ${hours}h overtime for ${date}.`, '/attendance/overtime').catch(() => {});
    }
    res.status(201).json({ success: true, message: 'Sent for approval', id: r.rows[0].id });
  } catch (err) { serverError(res, err); }
});

router.delete('/:id', async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return bad(res, 'Not found', 404);
    const r = await pool.query(`DELETE FROM overtime_entries WHERE id=$1 AND employee_id=$2 AND status='pending' RETURNING id`,
      [req.params.id, req.user._id]);
    if (!r.rowCount) return bad(res, 'Only your own pending claims can be withdrawn.', 404);
    res.json({ success: true, message: 'Claim withdrawn' });
  } catch (err) { serverError(res, err); }
});

/* ── Approver side ────────────────────────────────────────────────────── */

router.get('/team', authorize(...APPROVERS), async (req, res) => {
  try {
    const status = ['pending', 'approved', 'rejected', 'paid'].includes(req.query.status) ? req.query.status : null;
    const month = MONTH_RE.test(req.query.month || '') ? req.query.month : null;
    const params = [];
    let where = ' WHERE 1=1';
    if (status === 'approved') where += ` AND o.status IN ('approved','paid')`;
    else if (status) { params.push(status); where += ` AND o.status = $${params.length}`; }
    if (month) { params.push(`${month}-01`, nextMonthStart(month)); where += ` AND o.work_date >= $${params.length - 1} AND o.work_date < $${params.length}`; }
    const sc = reportsScope(req.user, 'e', params.length + 1, 'direct');
    params.push(...sc.params, req.user._id);
    const r = await pool.query(`${ENTRY_SQL}${where}${sc.clause} AND o.employee_id <> $${params.length} ORDER BY o.status = 'pending' DESC, o.work_date DESC LIMIT 300`, params);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.put('/:id/decide', authorize(...APPROVERS), async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return bad(res, 'Not found', 404);
    const { action, note } = req.body || {};
    if (!['approve', 'reject'].includes(action)) return bad(res, 'Choose approve or reject.');
    const sc = reportsScope(req.user, 'e', 2, 'direct');
    const row = (await pool.query(
      `SELECT o.*, o.work_date::text AS d FROM overtime_entries o JOIN employees e ON e.id = o.employee_id
        WHERE o.id = $1${sc.clause}`, [req.params.id, ...sc.params])).rows[0];
    if (!row) return bad(res, 'That claim is not in your team.', 404);
    if (String(row.employee_id) === String(req.user._id)) return bad(res, 'You can’t decide your own overtime. Your manager or HR does that.', 403);
    if (row.status !== 'pending') return bad(res, `This claim is already ${row.status}.`, 409);
    if (action === 'reject' && String(note || '').trim().length < 3) return bad(res, 'Add a short reason so the employee knows why.');
    if (await blockIfLocked(res, row.d)) return;

    let hours = Number(row.hours);
    if (action === 'approve' && req.body.hours != null && req.body.hours !== '') {
      const h = Number(req.body.hours);
      if (!Number.isFinite(h) || h <= 0 || h > hours) return bad(res, `Approved hours can be at most ${hours}.`);
      hours = h;
    }
    await pool.query(
      `UPDATE overtime_entries SET status=$1, hours=$2, decided_by=$3, decided_at=NOW(), decision_note=$4 WHERE id=$5`,
      [action === 'approve' ? 'approved' : 'rejected', hours, req.user._id, String(note || '').trim().slice(0, 500) || null, row.id]);
    await logAudit(req, { action: 'DECIDE', resource: 'Overtime', resourceId: row.id,
      changes: { summary: `${action} overtime`, fields: [{ field: 'status', from: 'pending', to: action === 'approve' ? 'approved' : 'rejected' }, { field: 'hours', from: Number(row.hours), to: hours }] } });
    createNotification(row.employee_id, 'alert',
      action === 'approve' ? 'Overtime approved' : 'Overtime not approved',
      action === 'approve' ? `${hours}h on ${row.d} was approved.` : `Your ${row.d} overtime was not approved: ${String(note).trim()}`,
      '/attendance/overtime').catch(() => {});
    res.json({ success: true, message: action === 'approve' ? 'Approved' : 'Rejected' });
  } catch (err) { serverError(res, err); }
});

/* ── HR: what is ready for payroll ───────────────────────────────────── */

const payslipState = async (db, employeeId, year, month) =>
  (await db.query('SELECT status FROM payroll_payslips WHERE employee_id=$1 AND pay_year=$2 AND pay_month=$3', [employeeId, year, month])).rows[0]?.status || null;

async function buildPayroll(month) {
  const cfg = await getSettings();
  const from = `${month}-01`, to = nextMonthStart(month);
  const y = +month.slice(0, 4), m = +month.slice(5, 7);
  const lastDay = new Date(y, m, 0).getDate();
  const monthEnd = `${month}-${String(lastDay).padStart(2, '0')}`;

  // Overtime: approved, not yet sent.
  const ot = (await pool.query(
    `SELECT o.employee_id, SUM(o.hours)::float AS hours, COUNT(*)::int AS days,
            e.first_name, e.last_name, e.employee_id AS code
       FROM overtime_entries o JOIN employees e ON e.id = o.employee_id
      WHERE o.status = 'approved' AND o.work_date >= $1 AND o.work_date < $2
      GROUP BY o.employee_id, e.first_name, e.last_name, e.employee_id ORDER BY e.first_name`, [from, to])).rows;
  const overtime = [];
  for (const r of ot) {
    const rate = await hourlyRate(pool, r.employee_id, monthEnd, cfg);
    const slip = await payslipState(pool, r.employee_id, y, m);
    overtime.push({
      employeeId: r.employee_id, name: `${r.first_name} ${r.last_name || ''}`.trim(), code: r.code,
      hours: r.hours, days: r.days, rate: rate == null ? null : r2(rate),
      amount: rate == null ? null : r2(r.hours * rate * cfg.multiplier),
      blocked: rate == null ? 'No salary structure, so no hourly rate' : slip && slip !== 'draft' ? `Payslip is already ${slip}` : null,
    });
  }

  // Shift allowance: days worked on a shift that pays one, not yet paid.
  const sa = (await pool.query(
    `SELECT a.employee_id, COUNT(DISTINCT a.date)::int AS days, SUM(s.allowance_amount)::float AS amount,
            e.first_name, e.last_name, e.employee_id AS code
       FROM attendance a JOIN shifts s ON s.id = a.shift_id AND s.allowance_enabled AND s.allowance_amount > 0
       JOIN employees e ON e.id = a.employee_id
      WHERE a.date >= $1 AND a.date < $2 AND a.check_in IS NOT NULL
        AND (a.working_hours IS NULL OR a.working_hours > 0)
        AND NOT EXISTS (SELECT 1 FROM shift_allowance_payouts p WHERE p.employee_id = a.employee_id AND p.pay_year = $3 AND p.pay_month = $4)
      GROUP BY a.employee_id, e.first_name, e.last_name, e.employee_id ORDER BY e.first_name`, [from, to, y, m])).rows;
  const allowance = [];
  for (const r of sa) {
    const slip = await payslipState(pool, r.employee_id, y, m);
    allowance.push({ employeeId: r.employee_id, name: `${r.first_name} ${r.last_name || ''}`.trim(), code: r.code,
      days: r.days, amount: r2(r.amount), blocked: slip && slip !== 'draft' ? `Payslip is already ${slip}` : null });
  }

  const paid = (await pool.query(
    `SELECT (SELECT COUNT(*) FROM overtime_entries WHERE status='paid' AND work_date >= $1 AND work_date < $2)::int AS ot,
            (SELECT COUNT(*) FROM shift_allowance_payouts WHERE pay_year=$3 AND pay_month=$4)::int AS sa`, [from, to, y, m])).rows[0];
  const pending = Number((await pool.query(`SELECT COUNT(*) n FROM overtime_entries WHERE status='pending' AND work_date >= $1 AND work_date < $2`, [from, to])).rows[0].n);
  return { settings: cfg, month, label: monthLabel(month), overtime, allowance, alreadySent: paid, pendingApproval: pending };
}

router.get('/payroll', authorize(...HR), async (req, res) => {
  try {
    const month = MONTH_RE.test(req.query.month || '') ? req.query.month : thisMonth();
    res.json({ success: true, data: await buildPayroll(month) });
  } catch (err) { serverError(res, err); }
});

router.post('/payroll/send', authorize(...HR), async (req, res) => {
  const client = await pool.connect();
  try {
    const { month, kind } = req.body || {};
    if (!MONTH_RE.test(month || '')) return bad(res, 'Pick a month.');
    if (!['overtime', 'allowance'].includes(kind)) return bad(res, 'Choose overtime or allowance.');
    const only = Array.isArray(req.body.employeeIds) && req.body.employeeIds.length
      ? new Set(req.body.employeeIds.filter(x => UUID_RE.test(String(x)))) : null;
    const y = +month.slice(0, 4), m = +month.slice(5, 7);
    const data = await buildPayroll(month);
    const rows = (kind === 'overtime' ? data.overtime : data.allowance)
      .filter(r => (!only || only.has(r.employeeId)) && !r.blocked && r.amount > 0);
    if (!rows.length) return bad(res, 'Nothing is ready to send for this month.');

    await client.query('BEGIN');
    for (const r of rows) {
      const reason = kind === 'overtime'
        ? `Overtime ${monthLabel(month)}: ${r.hours}h x ${data.settings.multiplier} (approved)`
        : `Shift allowance ${monthLabel(month)}: ${r.days} day${r.days === 1 ? '' : 's'}`;
      const adj = await client.query(
        `INSERT INTO payroll_adjustments (employee_id, pay_month, pay_year, type, amount, reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [r.employeeId, m, y, kind === 'overtime' ? 'overtime' : 'bonus', r.amount, reason, req.user._id]);
      if (kind === 'overtime') {
        await client.query(
          `UPDATE overtime_entries SET status='paid', adjustment_id=$1
            WHERE employee_id=$2 AND status='approved' AND work_date >= $3 AND work_date < $4`,
          [adj.rows[0].id, r.employeeId, `${month}-01`, nextMonthStart(month)]);
      } else {
        await client.query(
          `INSERT INTO shift_allowance_payouts (employee_id, pay_year, pay_month, days, amount, adjustment_id, paid_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`, [r.employeeId, y, m, r.days, r.amount, adj.rows[0].id, req.user._id]);
      }
    }
    await client.query('COMMIT');
    await logAudit(req, { action: 'CREATE', resource: kind === 'overtime' ? 'Overtime to payroll' : 'Shift allowance to payroll',
      resourceId: month, changes: { summary: `${rows.length} ${kind} adjustment(s) added for ${month}`,
        fields: [{ field: 'total', from: null, to: r2(rows.reduce((s, x) => s + x.amount, 0)) }] } });
    res.json({ success: true, message: `Added for ${rows.length} ${rows.length === 1 ? 'person' : 'people'}. Regenerate the draft payslips to include it.`, count: rows.length });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, err);
  } finally { client.release(); }
});

module.exports = router;
