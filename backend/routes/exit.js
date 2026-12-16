const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { createNotification } = require('./notifications');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
router.use(protect);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HR = ['admin', 'director', 'hr_admin'];
const SHORTFALL_DECISIONS = ['waived', 'buyout', 'recover'];
const dayNum = (d) => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000);
const addDays = (d, n) => new Date((dayNum(d) + n) * 86400000).toISOString().slice(0, 10);
const noticeDays = async () => (await pool.query('SELECT notice_days FROM exit_policy WHERE id=1')).rows[0]?.notice_days ?? null;

// Notice period policy: anyone may read it (so the resignation form can show it); HR sets it.
router.get('/policy', async (_req, res) => {
  try { res.json({ success: true, data: { noticeDays: await noticeDays() } }); } catch (err) { serverError(res, err); }
});
router.put('/policy', authorize(...HR), async (req, res) => {
  try {
    const raw = req.body?.noticeDays;
    const n = raw === '' || raw == null ? null : Number(raw);
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > 365)) return res.status(400).json({ success: false, message: 'Notice period must be 0 to 365 days' });
    await pool.query('UPDATE exit_policy SET notice_days=$1, updated_by=$2, updated_at=NOW() WHERE id=1', [n, req.user._id]);
    await logAudit(req, { action: 'exit.policy', resource: 'exit_policy', resourceId: '1', changes: { noticeDays: n } });
    res.json({ success: true, data: { noticeDays: n }, message: n == null ? 'Notice period policy removed' : `Notice period set to ${n} days` });
  } catch (err) { serverError(res, err); }
});

// GET my exit request
router.get('/my', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id as "_id", resignation_date::text as "resignationDate", last_working_date::text as "lastWorkingDate",
       reason, status, exit_interview_notes as "exitInterviewNotes",
       it_clearance as "itClearance", hr_clearance as "hrClearance", finance_clearance as "financeClearance",
       manager_clearance as "managerClearance", created_at as "createdAt",
       notice_days_required as "noticeDaysRequired", notice_shortfall_days as "noticeShortfallDays",
       shortfall_decision as "shortfallDecision", rejection_reason as "rejectionReason"
       FROM exit_requests WHERE employee_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [req.user._id]
    );
    res.json({ success: true, data: r.rows[0] || null });
  } catch (err) { serverError(res, err); }
});

// GET all (admin only)
router.get('/all', authorize('admin', 'director', 'hr_admin'), async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT ex.id as "_id", ex.resignation_date::text as "resignationDate", ex.last_working_date::text as "lastWorkingDate",
       ex.reason, ex.status, ex.it_clearance as "itClearance", ex.hr_clearance as "hrClearance",
       ex.finance_clearance as "financeClearance", ex.manager_clearance as "managerClearance",
       ex.exit_interview_notes as "exitInterviewNotes", ex.created_at as "createdAt",
       ex.notice_days_required as "noticeDaysRequired", ex.notice_shortfall_days as "noticeShortfallDays",
       ex.shortfall_decision as "shortfallDecision",
       json_build_object('_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name, 'department', e.department, 'designation', e.designation, 'employeeId', e.employee_id) as employee
       FROM exit_requests ex JOIN employees e ON ex.employee_id = e.id
       ORDER BY ex.created_at DESC`
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

// POST submit resignation
router.post('/', async (req, res) => {
  try {
    const { resignationDate, reason } = req.body || {};
    let lastWorkingDate = req.body?.lastWorkingDate || null;
    if (!resignationDate || !reason || !String(reason).trim()) return res.status(400).json({ success: false, message: 'Resignation date and reason are required' });
    if (!DATE_RE.test(resignationDate) || (lastWorkingDate && !DATE_RE.test(lastWorkingDate))) return res.status(400).json({ success: false, message: 'Dates must be valid' });
    if (lastWorkingDate && lastWorkingDate < resignationDate) return res.status(400).json({ success: false, message: 'Last working day cannot be before the resignation date' });
    const exists = await pool.query("SELECT id FROM exit_requests WHERE employee_id=$1 AND status NOT IN ('rejected','withdrawn')", [req.user._id]);
    if (exists.rows.length > 0) return res.status(409).json({ success: false, message: 'An active exit request already exists' });

    // Notice period: default the last day to resignation + notice; flag any shortfall for HR.
    const required = await noticeDays();
    let shortfall = 0;
    if (required != null) {
      if (!lastWorkingDate) lastWorkingDate = addDays(resignationDate, required);
      shortfall = Math.max(0, required - (dayNum(lastWorkingDate) - dayNum(resignationDate)));
    }
    const r = await pool.query(
      `INSERT INTO exit_requests (employee_id, resignation_date, last_working_date, reason, notice_days_required, notice_shortfall_days)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id as "_id", resignation_date::text as "resignationDate", last_working_date::text as "lastWorkingDate",
         status, created_at as "createdAt", notice_days_required as "noticeDaysRequired", notice_shortfall_days as "noticeShortfallDays"`,
      [req.user._id, resignationDate, lastWorkingDate, String(reason).trim(), required, shortfall]
    );
    await logAudit(req, {
      action: 'RESIGN_SUBMIT',
      resource: 'ExitRequest',
      resourceId: r.rows[0]._id,
      details: { resignationDate, lastWorkingDate, noticeDaysRequired: required, shortfall }
    });
    // Let HR know there is something to act on.
    try {
      const hr = await pool.query(`SELECT id FROM employees WHERE role = ANY($1) AND deleted_at IS NULL AND status NOT IN ('inactive','resigned','terminated')`, [HR]);
      const who = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || 'An employee';
      for (const h of hr.rows) {
        if (String(h.id) === String(req.user._id)) continue;
        await createNotification(h.id, 'alert', 'New resignation', `${who} submitted a resignation${shortfall ? ` (${shortfall} day${shortfall === 1 ? '' : 's'} short of the notice period)` : ''}.`, '/exit');
      }
    } catch (_) { /* notification is best-effort */ }
    res.status(201).json({ success: true, data: r.rows[0], message: 'Resignation submitted' });
  } catch (err) { serverError(res, err); }
});

// PUT withdraw — the employee takes back a resignation that nobody has acted on yet
router.put('/my/withdraw', async (req, res) => {
  try {
    const r = await pool.query(
      `UPDATE exit_requests SET status='withdrawn', withdrawn_at=NOW()
        WHERE id = (SELECT id FROM exit_requests WHERE employee_id=$1 AND status='pending' ORDER BY created_at DESC LIMIT 1)
        RETURNING id`, [req.user._id]);
    if (!r.rows[0]) return res.status(400).json({ success: false, message: 'Only a resignation that is still pending can be withdrawn. Please talk to HR.' });
    await logAudit(req, { action: 'RESIGN_WITHDRAW', resource: 'ExitRequest', resourceId: r.rows[0].id });
    res.json({ success: true, message: 'Resignation withdrawn' });
  } catch (err) { serverError(res, err); }
});

// PUT approve/reject (admin)
router.put('/:id/action', authorize('admin', 'director', 'hr_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    const { action, lastWorkingDate, rejectionReason, shortfallDecision } = req.body;
    await client.query('BEGIN');
    const existing = await client.query('SELECT * FROM exit_requests WHERE id=$1 FOR UPDATE', [req.params.id]);
    const ex = existing.rows[0];
    if (!ex) { await client.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'Not found' }); }
    if (ex.status !== 'pending') { await client.query('ROLLBACK'); return res.status(400).json({ success: false, message: `Exit request is already ${ex.status}` }); }

    if (!['approved', 'rejected'].includes(action)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: "action must be 'approved' or 'rejected'" });
    }
    if (lastWorkingDate && !DATE_RE.test(lastWorkingDate)) { await client.query('ROLLBACK'); return res.status(400).json({ success: false, message: 'Last working day must be a valid date' }); }
    const finalLwd = lastWorkingDate || ex.last_working_date;
    const finalLwdText = finalLwd ? (finalLwd instanceof Date ? finalLwd.toLocaleDateString('en-CA') : String(finalLwd).slice(0, 10)) : null;
    const resText = ex.resignation_date instanceof Date ? ex.resignation_date.toLocaleDateString('en-CA') : String(ex.resignation_date).slice(0, 10);
    if (finalLwdText && finalLwdText < resText) { await client.query('ROLLBACK'); return res.status(400).json({ success: false, message: 'Last working day cannot be before the resignation date' }); }
    // Recompute the shortfall against the (possibly changed) last day, and make HR record what to do about it.
    let shortfall = ex.notice_shortfall_days || 0;
    if (action === 'approved' && ex.notice_days_required != null && finalLwdText) {
      shortfall = Math.max(0, ex.notice_days_required - (dayNum(finalLwdText) - dayNum(resText)));
    }
    if (action === 'approved' && shortfall > 0 && !SHORTFALL_DECISIONS.includes(shortfallDecision)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: `Notice is ${shortfall} day${shortfall === 1 ? '' : 's'} short. Choose what to do: waive it, take a buyout, or recover it.` });
    }
    const status = action;
    await client.query(
      `UPDATE exit_requests SET status=$1, approved_by=$2, approved_at=NOW(), last_working_date=COALESCE($3, last_working_date),
         rejection_reason=$4, notice_shortfall_days=$6, shortfall_decision=$7 WHERE id=$5`,
      [status, req.user._id, lastWorkingDate || null, rejectionReason || null, req.params.id, action === 'approved' ? shortfall : ex.notice_shortfall_days, action === 'approved' && shortfall > 0 ? shortfallDecision : null]
    );
    if (action === 'approved') {
      await client.query("UPDATE employees SET status='resigned', notice_period_end_date=COALESCE($2::date, notice_period_end_date) WHERE id=$1", [ex.employee_id, finalLwdText]);
    }
    await client.query('COMMIT');
    await createNotification(ex.employee_id, 'alert',
      action === 'approved' ? 'Resignation Accepted' : 'Resignation Rejected',
      action === 'approved' ? `Your resignation has been accepted. Last working day confirmed.` : `Your resignation was rejected. ${rejectionReason || ''}`,
      '/profile'
    );
    await logAudit(req, {
      action: action === 'approved' ? 'EXIT_APPROVE' : 'EXIT_REJECT',
      resource: 'ExitRequest',
      resourceId: req.params.id,
      details: { action, lastWorkingDate, rejectionReason, shortfallDecision }
    });
    res.json({ success: true, message: `Exit request ${action}` });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, err);
  } finally {
    client.release();
  }
});

// PUT update clearance status (admin)
router.put('/:id/clearance', authorize('admin', 'director', 'hr_admin'), async (req, res) => {
  try {
    const preCheck = await pool.query('SELECT status FROM exit_requests WHERE id=$1', [req.params.id]);
    if (!preCheck.rows[0]) return res.status(404).json({ success: false, message: 'Exit request not found' });
    if (preCheck.rows[0].status !== 'approved') {
      return res.status(400).json({ success: false, message: 'Clearances can only be updated for approved exit requests' });
    }

    const { itClearance, hrClearance, financeClearance, managerClearance, exitInterviewNotes } = req.body;
    await pool.query(
      `UPDATE exit_requests SET it_clearance=$1, hr_clearance=$2,
       finance_clearance=$3, manager_clearance=$4,
       exit_interview_notes=COALESCE($5,exit_interview_notes) WHERE id=$6`,
      [itClearance ?? null, hrClearance ?? null, financeClearance ?? null, managerClearance ?? null, exitInterviewNotes || null, req.params.id]
    );
    // Check if all clearances done → mark completed
    const r = await pool.query('SELECT * FROM exit_requests WHERE id=$1', [req.params.id]);
    const ex = r.rows[0];
    if (ex.it_clearance && ex.hr_clearance && ex.finance_clearance && ex.manager_clearance) {
      await pool.query("UPDATE exit_requests SET status='completed' WHERE id=$1", [req.params.id]);
      await pool.query("UPDATE employees SET status='inactive' WHERE id=$1", [ex.employee_id]);
    }
    await logAudit(req, {
      action: 'CLEARANCE_UPDATE',
      resource: 'ExitRequest',
      resourceId: req.params.id,
      details: { itClearance, hrClearance, financeClearance, managerClearance }
    });
    res.json({ success: true, message: 'Clearance updated' });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
