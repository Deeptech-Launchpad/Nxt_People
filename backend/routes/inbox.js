/* One inbox for everything (plan #70).
 *
 *   GET /api/inbox   everything currently waiting on the signed-in person,
 *                    grouped by kind, each with a count, the newest few items
 *                    and the screen where it is dealt with.
 *
 * This only gathers and points; every action still happens in its own screen
 * under that screen's own permission rules, so the inbox can never let someone
 * do more than they already could. A kind with nothing waiting is omitted.
 *
 * Who sees what:
 *   everyone        onboarding tasks they own, assets to acknowledge, policies to accept
 *   approvers       requests assigned to them (leave, regularization, on-duty, comp-off, WFH,
 *                   timesheet), travel and expense claims from their reports
 *   HR              profile changes, resignations, perk requests, open HR cases
 */
const express = require('express');
const pool = require('../db');
const { protect } = require('../middleware/auth');
const { isFullAccess, isManager, reportsScope } = require('../utils/roles');
const { serverError } = require('../utils/serverError');

const router = express.Router();
router.use(protect);

const TYPE_META = {
  leave: ['Leave requests', '/more-services/operations/leave-approvals'],
  regularization: ['Regularization requests', '/team/approvals'],
  on_duty: ['On-duty requests', '/team/approvals'],
  comp_off: ['Comp-off requests', '/team/approvals'],
  wfh: ['Work-from-home requests', '/team/approvals'],
  timesheet: ['Timesheets', '/team/approvals'],
};
const name = (f, l) => `${f || ''} ${l || ''}`.trim();

router.get('/', async (req, res) => {
  try {
    const me = req.user._id;
    const full = isFullAccess(req.user.role);
    const approver = full || isManager(req.user.role);
    const groups = [];
    const add = (key, label, link, tone, count, items) => { if (count > 0) groups.push({ key, label, link, tone, count, items: items.slice(0, 5) }); };
    const jobs = [];

    // 1. Requests assigned to me through the shared approval chain.
    if (approver) jobs.push((async () => {
      const r = await pool.query(
        `SELECT request_type AS t, COUNT(*)::int AS n FROM approval_levels WHERE approver_id = $1 AND status = 'pending' GROUP BY 1`, [me]);
      for (const row of r.rows) {
        const m = TYPE_META[row.t]; if (!m) continue;
        add(`approval:${row.t}`, m[0], m[1], 'action', row.n, []);
      }
    })());

    // 2. Travel + expense claims from my reports (everyone's, for HR).
    if (approver) {
      const sc = reportsScope(req.user, 'e', 1, 'direct');
      jobs.push((async () => {
        const r = await pool.query(
          `SELECT t.id, t.destination, t.created_at, e.first_name, e.last_name FROM travel_requests t JOIN employees e ON e.id = t.employee_id
            WHERE t.status = 'pending'${sc.clause} ORDER BY t.created_at DESC`, sc.params);
        add('travel', 'Travel requests', '/more-services/travel', 'action', r.rows.length,
          r.rows.map(x => ({ title: name(x.first_name, x.last_name), sub: `Trip to ${x.destination}`, at: x.created_at })));
      })());
      jobs.push((async () => {
        const r = await pool.query(
          `SELECT c.id, c.claim_type, c.amount::float AS amount, c.created_at, e.first_name, e.last_name FROM compensation_claims c JOIN employees e ON e.id = c.employee_id
            WHERE c.status = 'pending'${sc.clause} ORDER BY c.created_at DESC`, sc.params);
        add('claims', 'Expense claims', '/more-services/compensation', 'action', r.rows.length,
          r.rows.map(x => ({ title: name(x.first_name, x.last_name), sub: `${x.claim_type} · ₹${x.amount}`, at: x.created_at })));
      })());
    }

    // 3. HR-only queues.
    if (full) {
      jobs.push((async () => {
        const r = await pool.query(`SELECT p.id, p.form, p.created_at FROM pending_record_changes p WHERE p.status = 'pending' ORDER BY p.created_at DESC`);
        add('profile', 'Profile changes to check', '/team/approvals', 'action', r.rows.length, r.rows.map(x => ({ title: String(x.form).replace(/_/g, ' '), sub: 'Waiting for HR review', at: x.created_at })));
      })());
      jobs.push((async () => {
        const r = await pool.query(
          `SELECT x.id, x.created_at, x.notice_shortfall_days, e.first_name, e.last_name FROM exit_requests x JOIN employees e ON e.id = x.employee_id
            WHERE x.status = 'pending' ORDER BY x.created_at DESC`);
        add('exit', 'Resignations', '/exit', 'action', r.rows.length,
          r.rows.map(x => ({ title: name(x.first_name, x.last_name), sub: x.notice_shortfall_days > 0 ? `Notice ${x.notice_shortfall_days} day(s) short` : 'Waiting to be accepted', at: x.created_at })));
      })());
      jobs.push((async () => {
        const r = await pool.query(
          `SELECT q.id, q.created_at, p.title AS perk, e.first_name, e.last_name FROM perk_requests q JOIN perks p ON p.id = q.perk_id JOIN employees e ON e.id = q.employee_id
            WHERE q.status = 'requested' ORDER BY q.created_at DESC`);
        add('perks', 'Perk requests', '/more-services/perks', 'action', r.rows.length, r.rows.map(x => ({ title: name(x.first_name, x.last_name), sub: x.perk, at: x.created_at })));
      })());
      jobs.push((async () => {
        const r = await pool.query(`SELECT id, subject, created_at, kind FROM hr_cases WHERE status IN ('open','in_review') ORDER BY created_at DESC`);
        add('cases', 'Open HR cases', '/more-services/concerns', 'action', r.rows.length, r.rows.map(x => ({ title: x.subject, sub: String(x.kind || '').replace(/_/g, ' '), at: x.created_at })));
      })());
    }

    // 4. Things for me personally.
    jobs.push((async () => {
      const r = await pool.query(
        `SELECT t.id, t.title, t.due_date::text AS due FROM onboarding_tasks t WHERE t.owner_id = $1 AND t.status IN ('pending','in_progress','blocked') ORDER BY t.due_date NULLS LAST`, [me]);
      add('tasks', 'Onboarding tasks for you', '/team/onboarding', 'todo', r.rows.length, r.rows.map(x => ({ title: x.title, sub: x.due ? `Due ${x.due}` : '', at: null })));
    })());
    jobs.push((async () => {
      const r = await pool.query(
        `SELECT a.id, c.name AS asset FROM asset_assignments a JOIN company_assets c ON c.id = a.asset_id
          WHERE a.employee_id = $1 AND a.returned_on IS NULL AND a.acknowledged_at IS NULL`, [me]);
      add('assets', 'Assets to acknowledge', '/more-services/assets', 'todo', r.rows.length, r.rows.map(x => ({ title: x.asset, sub: 'Confirm you received it', at: null })));
    })());
    jobs.push((async () => {
      const r = await pool.query(
        `SELECT p.id, p.title FROM policy_docs p WHERE p.status = 'published' AND p.requires_ack
            AND NOT EXISTS (SELECT 1 FROM policy_acks a WHERE a.policy_id = p.id AND a.employee_id = $1 AND a.version = p.version)`, [me]);
      add('policies', 'Policies to read and accept', '/policy-library', 'todo', r.rows.length, r.rows.map(x => ({ title: x.title, sub: 'Read and accept', at: null })));
    })());

    await Promise.all(jobs);
    groups.sort((a, b) => (a.tone === b.tone ? b.count - a.count : a.tone === 'action' ? -1 : 1));
    res.json({ success: true, data: { total: groups.reduce((s, g) => s + g.count, 0), groups } });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
