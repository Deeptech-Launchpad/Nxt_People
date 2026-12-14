/* "Needs your attention" items for the Home strip that come from the newer
 * modules: overtime, shift swaps, data requests, incidents, due dates and
 * night-shift safety. Each item is {id, tone, title, text, cta, link}. Only
 * what the caller can act on is returned; an empty list means nothing to do. */
const express = require('express');
const pool = require('../db');
const { protect } = require('../middleware/auth');
const { reportsScope, isFullAccess } = require('../utils/roles');
const { serverError } = require('../utils/serverError');
const compliance = require('./compliance-calendar');
const night = require('../utils/nightSafety');

const router = express.Router();
router.use(protect);

const APPROVERS = ['admin', 'director', 'hr_admin', 'manager', 'team_incharge'];
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

router.get('/', async (req, res) => {
  try {
    const out = [];
    const u = req.user;
    const guard = async (fn) => { try { await fn(); } catch { /* a module that is not set up yet must not break the strip */ } };

    if (APPROVERS.includes(u.role)) {
      await guard(async () => {
        const sc = reportsScope(u, 'e', 1, 'direct');
        const n = Number((await pool.query(
          `SELECT COUNT(*) FROM overtime_entries o JOIN employees e ON e.id = o.employee_id
            WHERE o.status = 'pending'${sc.clause} AND o.employee_id <> $${sc.params.length + 1}`, [...sc.params, u._id])).rows[0].count);
        if (n) out.push({ id: `ot-${n}`, tone: 'navy', title: `${plural(n, 'overtime claim')} to approve`, text: 'Claims from your team are waiting.', cta: 'Review', link: '/attendance/overtime' });
      });
      await guard(async () => {
        const sc = reportsScope(u, 'a', 1, 'direct');
        const n = Number((await pool.query(
          `SELECT COUNT(*) FROM shift_swaps w JOIN employees a ON a.id = w.requester_id
            WHERE w.status = 'pending_manager'${sc.clause} AND w.requester_id <> $${sc.params.length + 1} AND w.partner_id <> $${sc.params.length + 1}`, [...sc.params, u._id])).rows[0].count);
        if (n) out.push({ id: `sw-${n}`, tone: 'navy', title: `${plural(n, 'shift swap')} to approve`, text: 'Both colleagues have agreed.', cta: 'Review', link: '/attendance/shift-swap' });
      });
    }

    if (isFullAccess(u.role)) {
      await guard(async () => {
        const c = await compliance.build(30);
        if (c.counts.overdue) out.push({ id: `due-over-${c.counts.overdue}`, tone: 'red', title: `${plural(c.counts.overdue, 'statutory due date')} overdue`, text: 'Tick them as done if already filed.', cta: 'Open', link: '/payroll/compliance-calendar' });
        else if (c.counts.soon) out.push({ id: `due-soon-${c.counts.soon}`, tone: 'amber', title: `${plural(c.counts.soon, 'filing')} due this week`, text: 'PF, ESI, TDS and other returns.', cta: 'Open', link: '/payroll/compliance-calendar' });
      });
      await guard(async () => {
        const r = (await pool.query(`SELECT COUNT(*) FILTER (WHERE due_at < NOW()) AS late, COUNT(*) AS open FROM data_requests WHERE status IN ('open','in_progress')`)).rows[0];
        if (Number(r.open)) out.push({ id: `dr-${r.open}-${r.late}`, tone: Number(r.late) ? 'red' : 'amber', title: `${plural(Number(r.open), 'data request')} open${Number(r.late) ? ` · ${r.late} late` : ''}`, text: 'Employees asked for their data or a correction.', cta: 'Open', link: '/privacy' });
      });
      await guard(async () => {
        const n = Number((await pool.query(`SELECT COUNT(*) FROM privacy_incidents WHERE status IN ('open','contained')`)).rows[0].count);
        if (n) out.push({ id: `inc-${n}`, tone: 'red', title: `${plural(n, 'data incident')} not closed`, text: 'Review and close or notify.', cta: 'Open', link: '/privacy' });
      });
      await guard(async () => {
        const cfg = await night.getSettings();
        if (cfg.mode === 'off') return;
        const rows = (await pool.query(
          `SELECT e.id, e.shift_id FROM employees e WHERE e.deleted_at IS NULL AND e.status = 'active' AND e.shift_id IS NOT NULL
              AND lower(coalesce(e.gender,'')) IN ('female','f','woman')`)).rows;
        let n = 0;
        for (const r of rows) { const a = await night.assess(pool, [r.id], r.shift_id, null); if (a.night && a.flagged.length) n += 1; }
        if (n) out.push({ id: `ns-${n}`, tone: 'amber', title: `${n} ${n === 1 ? 'woman is' : 'women are'} on a night shift without a safety record`, text: 'Consent and transport are missing.', cta: 'Add', link: '/attendance/night-safety' });
      });
    }
    res.json({ success: true, data: out });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
