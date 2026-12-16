/* Admin-managed feature flags — which sidebar modules and sub-tabs are
 * visible to everyone. Flags are global (one row in `settings`, same
 * single-row jsonb convention as attendance_policy_config, employee_info_config,
 * etc.), not per-user: an admin flips a switch once and it applies app-wide.
 *
 * Absence means "on". A flag nobody has ever touched must not make a module
 * vanish — only an explicit false in the stored jsonb hides anything, so
 * shipping a brand-new key here can never silently remove something that
 * was already visible.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { serverError } = require('../utils/serverError');
const { logAudit } = require('../utils/audit');

router.use(protect);
const WRITE = ['admin', 'director', 'hr_admin'];

// Every flag this system knows about, and what "unset" means for it. Most
// default true (absence = on, nothing vanishes just because this shipped).
// Chat and the eight sub-tabs round 6 hard-removed (Inbox, Privacy, Travel,
// Compensation, Concerns, Desks, Perks, Benefits) are the deliberate
// exception: each was already hidden before this flag system existed, and
// migrate_feature_flags.js / migrate_feature_flags_subtabs.js seed them
// `false` so reintroducing their code paths here does not silently undo
// that hide — an admin has to opt back in. Policy Library stays hard-removed
// with no flag at all; it is intentionally not part of this system.
const DEFAULT_FLAGS = {
  // Sidebar modules
  attendance: true,
  timeTracker: true,
  leave: true,
  payroll: true,
  performance: true,
  services: true,
  operations: true,
  people: true,
  chat: false,
  // People sub-tabs
  wall: true,
  inbox: false,
  privacy: false,
  hiring: true,
  approvals: true,
  onboarding: true,
  reportees: true,
  teamCalendar: true,
  directory: true,
  orgChart: true,
  announcements: true,
  // Services sub-tabs
  files: true,
  travel: false,
  compensation: false,
  assets: true,
  hrLetters: true,
  concerns: false,
  desks: false,
  learning: true,
  perks: false,
  benefits: false,
  // Leave sub-tabs. Year-end is hard-removed from the tab row (like Policy
  // Library) and deliberately has no flag here.
  leaveMyData: true,
  leaveTeam: true,
  leaveHolidays: true,
  leaveCalendar: true,
  // Attendance sub-tabs. Requests/Work hours/Shifts each gate a whole
  // dropdown group in the tab row (see Topbar.jsx NAV.attendance), not a
  // single route.
  attendanceMyAttendance: true,
  attendanceTeam: true,
  attendanceRequests: true,
  attendanceWorkHours: true,
  attendanceShifts: true,
  attendanceMonthClose: true,
};
const KEYS = Object.keys(DEFAULT_FLAGS);

async function currentFlags() {
  const r = await pool.query(`SELECT feature_flags AS f FROM settings LIMIT 1`);
  return { ...DEFAULT_FLAGS, ...(r.rows[0]?.f || {}) };
}

router.get('/', async (req, res) => {
  try { res.json({ success: true, data: await currentFlags() }); }
  catch (err) { serverError(res, err); }
});

router.patch('/', authorize(...WRITE), async (req, res) => {
  try {
    const updates = req.body?.flags && typeof req.body.flags === 'object' ? req.body.flags : req.body;
    const unknown = Object.keys(updates || {}).filter(k => !KEYS.includes(k));
    if (unknown.length) {
      return res.status(400).json({ success: false, message: `Unknown flag(s): ${unknown.join(', ')}` });
    }

    const before = await currentFlags();
    const stored = (await pool.query(`SELECT feature_flags AS f FROM settings LIMIT 1`)).rows[0]?.f || {};
    const next = { ...stored };
    for (const k of KEYS) {
      if (updates[k] !== undefined) next[k] = !!updates[k];
    }

    await pool.query(
      `UPDATE settings SET feature_flags = $1::jsonb, updated_at = NOW()
        WHERE id = (SELECT id FROM settings LIMIT 1)`,
      [JSON.stringify(next)]);

    const after = { ...DEFAULT_FLAGS, ...next };
    const changed = KEYS
      .filter(k => before[k] !== after[k])
      .map(k => ({ field: k, from: before[k], to: after[k] }));
    if (changed.length) {
      await logAudit(req, { action: 'UPDATE', resource: 'Feature flags', resourceId: 'feature-flags',
        changes: { summary: `${changed.length} flag(s) changed`, fields: changed } });
    }
    res.json({ success: true, data: after });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
