/**
 * Compensation claims — employee submits expense claims (medical, travel,
 * food, equipment, etc.), manager/admin approves or rejects.
 *
 *   GET    /api/compensation            — admin/manager: all claims
 *   GET    /api/compensation/my         — employee: own claims
 *   POST   /api/compensation            — employee: submit (multipart, optional receipt)
 *   PUT    /api/compensation/:id/action — manager/admin: approve | reject
 *   DELETE /api/compensation/:id        — employee: cancel own pending claim
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { reportsScope, canActOnEmployee } = require('../utils/roles');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { serverError } = require('../utils/serverError');
const { audit } = require('../middleware/audit');
const { logAudit } = require('../utils/audit');
router.use(protect);

const uploadsDir = path.join(__dirname, '..', 'uploads');
const CLAIM_TYPES = new Set(['Medical', 'Travel', 'Food', 'Equipment', 'Internet', 'Other']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename:    (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `receipt-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ['.pdf', '.jpg', '.jpeg', '.png'].includes(path.extname(file.originalname).toLowerCase());
    cb(null, ok);
  },
});

const SELECT_OWN = `
  SELECT c.id AS "_id",
         c.claim_type AS "claimType", c.amount, c.claim_date AS "claimDate",
         c.description, c.receipt_url AS "receiptUrl", c.status,
         c.rejection_reason AS "rejectionReason",
         c.approved_at AS "approvedAt", c.created_at AS "createdAt"
    FROM compensation_claims c
   WHERE c.employee_id = $1
   ORDER BY c.created_at DESC
`;

const SELECT_ALL = `
  SELECT c.id AS "_id",
         c.claim_type AS "claimType", c.amount, c.claim_date AS "claimDate",
         c.description, c.receipt_url AS "receiptUrl", c.status,
         c.rejection_reason AS "rejectionReason",
         c.approved_at AS "approvedAt", c.created_at AS "createdAt",
         json_build_object(
           '_id', e.id, 'firstName', e.first_name, 'lastName', e.last_name,
           'employeeId', e.employee_id, 'department', e.department
         ) AS employee
    FROM compensation_claims c
    JOIN employees e ON c.employee_id = e.id
   WHERE 1=1`;
// (caller appends an optional direct-reports scope, then ORDER BY)

router.get('/my', async (req, res) => {
  try {
    const r = await pool.query(SELECT_OWN, [req.user._id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});

router.get('/', authorize('admin', 'director', 'hr_admin', 'manager'), async (req, res) => {
  try {
    // Full-access sees all claims; managers only their direct reports'.
    const scope = reportsScope(req.user, 'e', 1);
    const r = await pool.query(`${SELECT_ALL}${scope.clause} ORDER BY c.created_at DESC`, scope.params);
    res.json({ success: true, data: r.rows });
  } catch (err) { serverError(res, err); }
});


/* ── Claim rules (optional limits, set by HR) ─────────────────────────────────
 * No rule for a claim type means no limit, so nothing changes until HR sets one.
 *   GET /api/compensation/rules?month=YYYY-MM   rules + what I have already claimed that month
 *   PUT /api/compensation/rules/:type           HR: {monthlyLimit, receiptAbove, maxAgeDays} (null/'' clears one)
 */
const HR_ROLES = ['admin', 'director', 'hr_admin'];
const monthOf = (q) => (/^\d{4}-\d{2}$/.test(String(q || '')) ? q : new Date().toISOString().slice(0, 7));

async function usedInMonth(employeeId, month) {
  const r = await pool.query(
    `SELECT claim_type AS type, COALESCE(SUM(amount),0)::float AS used FROM compensation_claims
      WHERE employee_id = $1 AND to_char(claim_date, 'YYYY-MM') = $2 AND status IN ('pending','approved')
      GROUP BY 1`, [employeeId, month]);
  return Object.fromEntries(r.rows.map(x => [x.type, x.used]));
}

router.get('/rules', async (req, res) => {
  try {
    const month = monthOf(req.query.month);
    const [rules, used] = await Promise.all([
      pool.query(`SELECT claim_type AS "claimType", monthly_limit::float AS "monthlyLimit", receipt_above::float AS "receiptAbove", max_age_days AS "maxAgeDays" FROM claim_rules`),
      usedInMonth(req.user._id, month)]);
    res.json({ success: true, month, data: rules.rows, used });
  } catch (err) { serverError(res, err); }
});

router.put('/rules/:type', authorize(...HR_ROLES), async (req, res) => {
  try {
    const type = req.params.type;
    if (!CLAIM_TYPES.has(type)) return res.status(400).json({ success: false, message: 'Unknown claim type' });
    const num = (v) => (v === '' || v == null ? null : Number(v));
    const monthlyLimit = num(req.body?.monthlyLimit), receiptAbove = num(req.body?.receiptAbove), maxAgeDays = num(req.body?.maxAgeDays);
    if (monthlyLimit != null && !(monthlyLimit > 0)) return res.status(400).json({ success: false, message: 'The monthly limit must be more than 0' });
    if (receiptAbove != null && !(receiptAbove >= 0)) return res.status(400).json({ success: false, message: 'The receipt amount looks wrong' });
    if (maxAgeDays != null && !(Number.isInteger(maxAgeDays) && maxAgeDays > 0)) return res.status(400).json({ success: false, message: 'Days must be a whole number above 0' });
    if (monthlyLimit == null && receiptAbove == null && maxAgeDays == null) {
      await pool.query('DELETE FROM claim_rules WHERE claim_type = $1', [type]);
    } else {
      await pool.query(
        `INSERT INTO claim_rules (claim_type, monthly_limit, receipt_above, max_age_days, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,NOW())
         ON CONFLICT (claim_type) DO UPDATE SET monthly_limit=$2, receipt_above=$3, max_age_days=$4, updated_by=$5, updated_at=NOW()`,
        [type, monthlyLimit, receiptAbove, maxAgeDays, req.user._id]);
    }
    await logAudit(req, { action: 'claim_rule.set', resource: 'claim_rule', resourceId: type, changes: { monthlyLimit, receiptAbove, maxAgeDays } });
    res.json({ success: true, message: 'Rule saved' });
  } catch (err) { serverError(res, err); }
});

router.post('/', upload.single('receipt'), audit('CREATE', 'expense_claim'), async (req, res) => {
  try {
    // Every early refusal removes the uploaded receipt: multer has already written it to disk.
    const reject = (message) => { if (req.file) fs.unlink(req.file.path, () => {}); return res.status(400).json({ success: false, message }); };
    const { claimType, amount, claimDate, description } = req.body;
    if (!claimType || !amount || !claimDate) {
      return reject('claimType, amount, claimDate are required');
    }
    if (!CLAIM_TYPES.has(claimType)) {
      return reject('Choose a valid claim type.');
    }
    if (!ISO_DATE.test(String(claimDate)) || Number.isNaN(new Date(`${claimDate}T00:00:00Z`).getTime())) {
      return reject('Choose a valid claim date.');
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      return reject('amount must be a positive number');
    }
    // Optional HR rules for this claim type (see /rules).
    const rule = (await pool.query('SELECT monthly_limit::float AS lim, receipt_above::float AS rec, max_age_days AS age FROM claim_rules WHERE claim_type = $1', [claimType])).rows[0];
    if (rule) {
      const today = new Date().toISOString().slice(0, 10);
      if (String(claimDate) > today) return reject('The claim date cannot be in the future.');
      if (rule.age && (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${claimDate}T00:00:00Z`)) / 864e5 > rule.age) {
        return reject(`${claimType} claims must be submitted within ${rule.age} days of the expense.`);
      }
      if (rule.rec != null && amt > rule.rec && !req.file) return reject(`Attach the receipt — ${claimType} claims above ₹${rule.rec.toLocaleString('en-IN')} need one.`);
      if (rule.lim != null) {
        const used = (await usedInMonth(req.user._id, String(claimDate).slice(0, 7)))[claimType] || 0;
        if (used + amt > rule.lim) {
          const left = Math.max(0, rule.lim - used);
          return reject(`That is over the ${claimType} limit of ₹${rule.lim.toLocaleString('en-IN')} a month — you have ₹${left.toLocaleString('en-IN')} left for ${String(claimDate).slice(0, 7)}.`);
        }
      }
    }
    const receiptUrl = req.file ? `/uploads/${req.file.filename}` : null;
    const r = await pool.query(
      `INSERT INTO compensation_claims
         (employee_id, claim_type, amount, claim_date, description, receipt_url)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id AS "_id"`,
      [req.user._id, claimType, amt, claimDate, description || null, receiptUrl]
    );
    res.status(201).json({ success: true, data: { _id: r.rows[0]._id } });
  } catch (err) { serverError(res, err); }
});

// Authenticated receipt download. A normal link cannot attach the bearer
// token required by /uploads, and this endpoint additionally checks that the
// caller owns the claim or is an authorized approver for its employee.
router.get('/:id/receipt', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT c.employee_id, c.receipt_url, e.reporting_manager_id, e.approving_authority_id
         FROM compensation_claims c JOIN employees e ON c.employee_id = e.id
        WHERE c.id = $1`,
      [req.params.id]
    );
    if (!r.rows.length || !r.rows[0].receipt_url) {
      return res.status(404).json({ success: false, message: 'Receipt not found' });
    }
    const claim = r.rows[0];
    const owns = String(claim.employee_id) === String(req.user._id);
    if (!owns && !canActOnEmployee(req.user, claim)) {
      return res.status(403).json({ success: false, message: 'You cannot view this receipt.' });
    }
    return res.sendFile(path.join(uploadsDir, path.basename(claim.receipt_url)));
  } catch (err) { serverError(res, err); }
});

router.put('/:id/action', authorize('admin', 'director', 'hr_admin', 'manager'), audit('DECIDE', 'expense_claim'), async (req, res) => {
  try {
    const { action, rejectionReason } = req.body;
    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ success: false, message: 'action must be approve or reject' });
    }
    if (action === 'reject' && !String(rejectionReason || '').trim()) {
      return res.status(400).json({ success: false, message: 'Add a reason when rejecting a claim.' });
    }

    // Block self-approval — a manager cannot approve their own claim.
    // Full-access (Super Admin / HR) is exempt as the final authority.
    const own = await pool.query(
      `SELECT c.employee_id, e.reporting_manager_id, e.approving_authority_id
         FROM compensation_claims c JOIN employees e ON c.employee_id = e.id WHERE c.id = $1`,
      [req.params.id]
    );
    if (own.rows.length === 0) return res.status(404).json({ success: false, message: 'Claim not found' });
    if (String(own.rows[0].employee_id) === String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'You cannot approve or reject your own claim.' });
    }
    // Managers may only act on their direct reports; full-access on anyone.
    if (!canActOnEmployee(req.user, own.rows[0])) {
      return res.status(403).json({ success: false, message: 'You can only act on your direct reports’ claims.' });
    }

    const status = action === 'approve' ? 'approved' : 'rejected';
    const r = await pool.query(
      `UPDATE compensation_claims
          SET status = $1, approved_by = $2, approved_at = NOW(),
              rejection_reason = $3
        WHERE id = $4 AND status = 'pending'
        RETURNING id`,
      [status, req.user._id, action === 'reject' ? String(rejectionReason).trim().slice(0, 2000) : null, req.params.id]
    );
    if (r.rows.length === 0) return res.status(404).json({ success: false, message: 'Claim not found or already actioned' });
    res.json({ success: true, message: `Claim ${status}` });
  } catch (err) { serverError(res, err); }
});

router.delete('/:id', audit('DELETE', 'expense_claim'), async (req, res) => {
  try {
    const r = await pool.query(
      `DELETE FROM compensation_claims
        WHERE id = $1 AND employee_id = $2 AND status = 'pending'
        RETURNING id`,
      [req.params.id, req.user._id]
    );
    if (r.rows.length === 0) return res.status(404).json({ success: false, message: 'Claim not found or already processed' });
    res.json({ success: true, message: 'Cancelled' });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
