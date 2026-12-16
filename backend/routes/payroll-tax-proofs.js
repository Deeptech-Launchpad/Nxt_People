/**
 * routes/payroll-tax-proofs.js — investment proofs (Form 12BB) and the HRA
 * calculator, mounted at /api/payroll/tax-proofs.
 *
 * Employee
 *   GET    /my?fy=               my proofs and the proof review state
 *   POST   /my                   upload one proof (multipart: file, section, amount, description)
 *   DELETE /my/:id               remove a proof still pending review
 *   POST   /my/submit            send all proofs to HR
 *   GET    /hra-calc             HRA exemption for a rent (defaults to my own pay)
 *
 * HR (admin, director, hr_admin)
 *   GET    /admin?fy=&status=    declarations with their proofs
 *   PUT    /admin/proofs/:id     accept (with an amount) or reject one proof
 *   POST   /admin/:declId/verify finish the review: totals become what TDS uses
 *   POST   /admin/:declId/return send back to the employee with a note
 *
 * Both
 *   GET    /:id/file             the uploaded file (owner or HR)
 */
const express = require('express');
const path = require('path');
const multer = require('multer');
const router = express.Router();
const pool = require('../db');
const { protect, authorize } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const store = require('../utils/documentStore');
const { hraExemption, getTaxParams, resolveSalaryStructure } = require('../utils/payroll-calc');
const { createNotification } = require('./notifications');

const HR = ['admin', 'director', 'hr_admin'];
const SECTIONS = {
  hra: { label: 'House rent (HRA)', column: 'hra_annual_rent' },
  '80c': { label: 'Section 80C', column: 'section_80c' },
  '80d': { label: 'Section 80D', column: 'section_80d' },
  '80e': { label: 'Section 80E', column: 'section_80e' },
  home_loan: { label: 'Home loan interest', column: 'home_loan_interest' },
  other: { label: 'Other deductions', column: 'other_deductions' },
  prev_employer: { label: 'Previous employer (Form 16 / 12B)', column: null },
};
const MIME = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, Object.keys(MIME).includes(path.extname(file.originalname).toLowerCase())),
});

const currentFY = () => {
  const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
};
const isHr = (u) => HR.includes(u.role);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const PROOF_COLS = `p.id, p.section, p.description, p.amount, p.status, p.accepted_amount AS "acceptedAmount",
  p.review_note AS "reviewNote", p.original_name AS "fileName", p.file_size AS "fileSize", p.created_at AS "createdAt"`;

router.use(protect);

async function declarationFor(db, employeeId, fy) {
  return (await db.query(
    `SELECT id, regime, status, proof_status, hra_annual_rent, section_80c, section_80d, section_80e,
            home_loan_interest, other_deductions, prev_gross
       FROM payroll_tax_declarations WHERE employee_id = $1 AND financial_year = $2`, [employeeId, fy])).rows[0] || null;
}

/* ── Employee ─────────────────────────────────────────────────────────── */

router.get('/my', async (req, res) => {
  try {
    const fy = req.query.fy || currentFY();
    const decl = await declarationFor(pool, req.user._id, fy);
    const proofs = (await pool.query(
      `SELECT ${PROOF_COLS} FROM payroll_tax_proofs p WHERE employee_id = $1 AND financial_year = $2 ORDER BY created_at`,
      [req.user._id, fy])).rows;
    const extra = decl ? (await pool.query(
      `SELECT proof_note AS "proofNote", proof_submitted_at AS "proofSubmittedAt", verified_amounts AS "verifiedAmounts"
         FROM payroll_tax_declarations WHERE id = $1`, [decl.id])).rows[0] : {};
    res.json({
      success: true, financialYear: fy,
      data: {
        declarationId: decl?.id || null, regime: decl?.regime || null, declarationStatus: decl?.status || null,
        proofStatus: decl?.proof_status || 'not_submitted', ...extra, proofs,
        sections: Object.entries(SECTIONS).map(([key, s]) => ({ key, label: s.label })),
      },
    });
  } catch (err) { serverError(res, err); }
});

router.post('/my', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'Attach a PDF, JPG or PNG up to 5 MB.' });
    const fy = req.body.financialYear || currentFY();
    const section = String(req.body.section || '');
    if (!SECTIONS[section]) return res.status(400).json({ success: false, message: 'Pick what this proof is for.' });
    const amount = Number(req.body.amount);
    if (!(amount >= 0)) return res.status(400).json({ success: false, message: 'Enter the amount this proof shows.' });

    const decl = await declarationFor(pool, req.user._id, fy);
    if (!decl) return res.status(400).json({ success: false, message: 'Submit your tax declaration first.' });
    if (decl.regime !== 'old' && section !== 'prev_employer') {
      return res.status(400).json({ success: false, message: 'The new regime has no exemptions to prove. Only previous-employer proof is needed.' });
    }
    if (['submitted', 'verified'].includes(decl.proof_status)) {
      return res.status(400).json({ success: false, message: decl.proof_status === 'verified' ? 'Your proofs are already verified.' : 'Your proofs are with HR. Wait for their review.' });
    }

    const emp = (await pool.query(
      `SELECT employee_id AS "employeeId", first_name AS "firstName", last_name AS "lastName", document_folder AS "folder"
         FROM employees WHERE id = $1`, [req.user._id])).rows[0];
    const written = store.storeDocument({
      employee: emp, folder: emp.folder, buffer: req.file.buffer,
      originalName: req.file.originalname, label: `tax-proof-${fy}-${section}`,
    });
    try {
      const r = await pool.query(
        `INSERT INTO payroll_tax_proofs (employee_id, financial_year, section, description, amount, folder, stored_name, original_name, is_encrypted, file_size)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING id, section, description, amount, status, original_name AS "fileName", created_at AS "createdAt"`,
        [req.user._id, fy, section, String(req.body.description || '').trim().slice(0, 200) || null, round2(amount),
          written.folder, written.storedName, req.file.originalname, written.encrypted, written.size]);
      res.status(201).json({ success: true, data: r.rows[0], message: 'Proof uploaded' });
    } catch (err) {
      store.deleteDocument({ folder: written.folder, storedName: written.storedName });
      throw err;
    }
  } catch (err) {
    if (err.userFacing) return res.status(500).json({ success: false, message: err.message });
    serverError(res, err);
  }
});

router.delete('/my/:id', async (req, res) => {
  try {
    const r = await pool.query(
      `DELETE FROM payroll_tax_proofs p USING payroll_tax_declarations d
        WHERE p.id = $1 AND p.employee_id = $2 AND p.status = 'pending'
          AND d.employee_id = p.employee_id AND d.financial_year = p.financial_year
          AND d.proof_status IN ('not_submitted','returned')
        RETURNING p.folder, p.stored_name`, [req.params.id, req.user._id]);
    if (!r.rows[0]) return res.status(400).json({ success: false, message: 'Only a proof not yet sent to HR can be removed.' });
    store.deleteDocument({ folder: r.rows[0].folder, storedName: r.rows[0].stored_name });
    res.json({ success: true, message: 'Proof removed' });
  } catch (err) { serverError(res, err); }
});

router.post('/my/submit', async (req, res) => {
  try {
    const fy = req.body.financialYear || currentFY();
    const decl = await declarationFor(pool, req.user._id, fy);
    if (!decl) return res.status(400).json({ success: false, message: 'Submit your tax declaration first.' });
    if (!['not_submitted', 'returned'].includes(decl.proof_status)) {
      return res.status(400).json({ success: false, message: 'Your proofs are already with HR.' });
    }
    const n = (await pool.query(`SELECT COUNT(*)::int AS n FROM payroll_tax_proofs WHERE employee_id = $1 AND financial_year = $2`, [req.user._id, fy])).rows[0].n;
    if (!n) return res.status(400).json({ success: false, message: 'Upload at least one proof first.' });
    await pool.query(
      `UPDATE payroll_tax_declarations SET proof_status = 'submitted', proof_submitted_at = NOW(), proof_note = NULL, updated_at = NOW() WHERE id = $1`, [decl.id]);
    // Rejected proofs from an earlier round are re-reviewed with the new ones.
    await pool.query(`UPDATE payroll_tax_proofs SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL WHERE employee_id = $1 AND financial_year = $2 AND status = 'rejected'`, [req.user._id, fy]);
    const hr = (await pool.query(
      `SELECT id FROM employees WHERE role = ANY($1) AND deleted_at IS NULL AND status NOT IN ('inactive','resigned','terminated')`, [HR])).rows;
    const who = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || 'An employee';
    for (const h of hr) {
      if (String(h.id) !== String(req.user._id)) {
        await createNotification(h.id, 'info', 'Tax proofs to verify', `${who} sent ${n} investment proof(s) for FY ${fy}.`, '/payroll/declarations').catch(() => {});
      }
    }
    res.json({ success: true, message: 'Proofs sent to HR' });
  } catch (err) { serverError(res, err); }
});

/* HRA exemption calculator. With no basic/hra given, uses the caller's own
 * current salary structure; rent is the yearly rent. */
router.get('/hra-calc', async (req, res) => {
  try {
    const fy = req.query.fy || currentFY();
    const rent = Number(req.query.rent) || 0;
    const metro = req.query.metro === 'true' || req.query.metro === '1';
    let basic = req.query.basic != null && req.query.basic !== '' ? Number(req.query.basic) : null;
    let hra = req.query.hra != null && req.query.hra !== '' ? Number(req.query.hra) : null;
    let fromStructure = false;
    if (basic == null || hra == null) {
      const st = await resolveSalaryStructure(pool, req.user._id, new Date());
      if (basic == null) basic = Number(st?.basic || 0) * 12;
      if (hra == null) hra = Number(st?.hra || 0) * 12;
      fromStructure = !!st;
    }
    const { limits } = await getTaxParams(pool, fy, 'old');
    const result = hraExemption({ hraReceived: hra, rentPaid: rent, basic, metro }, limits);
    res.json({
      success: true,
      data: {
        ...result, rentPaid: rent, basic, metro, fromStructure,
        rules: { metroPct: limits.hraMetroPct, otherPct: limits.hraOtherPct, rentOverBasicPct: limits.hraRentOverBasicPct, landlordPanAboveRent: limits.landlordPanAboveRent },
      },
    });
  } catch (err) { serverError(res, err); }
});

/* ── File ─────────────────────────────────────────────────────────────── */

router.get('/:id/file', async (req, res) => {
  try {
    const p = (await pool.query(
      `SELECT employee_id, folder, stored_name, original_name, is_encrypted FROM payroll_tax_proofs WHERE id = $1`, [req.params.id])).rows[0];
    if (!p) return res.status(404).json({ success: false, message: 'Proof not found' });
    const own = String(p.employee_id) === String(req.user._id);
    if (!own && !isHr(req.user)) return res.status(403).json({ success: false, message: 'Forbidden' });
    const buf = store.readDocument({ folder: p.folder, storedName: p.stored_name, encrypted: p.is_encrypted });
    if (!buf) return res.status(404).json({ success: false, message: 'The file is missing from the server.' });
    if (!own) {
      await logAudit(req, { action: 'VIEW', resource: 'Tax proof', resourceId: req.params.id, changes: { summary: `Viewed tax proof "${p.original_name}"` } }).catch(() => {});
    }
    const ext = path.extname(p.original_name || p.stored_name || '').toLowerCase();
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${String(p.original_name || 'proof').replace(/[^\w.\- ]/g, '_')}"`);
    res.send(buf);
  } catch (err) { serverError(res, err); }
});

/* ── HR ───────────────────────────────────────────────────────────────── */

router.get('/admin', authorize(...HR), async (req, res) => {
  try {
    const fy = req.query.fy || currentFY();
    const status = req.query.status || 'submitted';
    const decls = (await pool.query(
      `SELECT d.id, d.employee_id AS "employeeId", d.regime, d.proof_status AS "proofStatus", d.proof_note AS "proofNote",
              d.proof_submitted_at AS "proofSubmittedAt", d.verified_amounts AS "verifiedAmounts",
              d.hra_annual_rent AS "hraAnnualRent", d.section_80c AS "section80c", d.section_80d AS "section80d",
              d.section_80e AS "section80e", d.home_loan_interest AS "homeLoanInterest", d.other_deductions AS "otherDeductions",
              d.prev_gross AS "prevGross", d.prev_tds AS "prevTds", d.prev_employer_name AS "prevEmployerName",
              d.landlord_name AS "landlordName", d.landlord_pan AS "landlordPan", d.metro_city AS "metroCity",
              e.employee_id AS "employeeCode", e.first_name AS "firstName", e.last_name AS "lastName", e.designation
         FROM payroll_tax_declarations d JOIN employees e ON e.id = d.employee_id
        WHERE d.financial_year = $1 AND d.proof_status = $2
        ORDER BY d.proof_submitted_at DESC NULLS LAST`, [fy, status])).rows;
    if (decls.length) {
      const proofs = (await pool.query(
        `SELECT ${PROOF_COLS}, p.employee_id AS "employeeId" FROM payroll_tax_proofs p
          WHERE p.financial_year = $1 AND p.employee_id = ANY($2) ORDER BY p.created_at`,
        [fy, decls.map(d => d.employeeId)])).rows;
      for (const d of decls) d.proofs = proofs.filter(p => String(p.employeeId) === String(d.employeeId));
    }
    res.json({ success: true, data: decls, financialYear: fy, sections: SECTIONS });
  } catch (err) { serverError(res, err); }
});

router.put('/admin/proofs/:id', authorize(...HR), async (req, res) => {
  try {
    const status = req.body.status;
    if (!['accepted', 'rejected', 'pending'].includes(status)) return res.status(400).json({ success: false, message: 'Status must be accepted, rejected or pending.' });
    const cur = (await pool.query(`SELECT amount FROM payroll_tax_proofs WHERE id = $1`, [req.params.id])).rows[0];
    if (!cur) return res.status(404).json({ success: false, message: 'Proof not found' });
    let accepted = null;
    if (status === 'accepted') {
      accepted = req.body.acceptedAmount != null && req.body.acceptedAmount !== '' ? Number(req.body.acceptedAmount) : Number(cur.amount);
      if (!(accepted >= 0)) return res.status(400).json({ success: false, message: 'Accepted amount must be zero or more.' });
    }
    if (status === 'rejected' && !String(req.body.note || '').trim()) {
      return res.status(400).json({ success: false, message: 'Say why the proof is rejected; the employee sees this.' });
    }
    const r = await pool.query(
      `UPDATE payroll_tax_proofs SET status = $1, accepted_amount = $2, review_note = $3, reviewed_by = $4, reviewed_at = NOW()
        WHERE id = $5 RETURNING id, status, accepted_amount AS "acceptedAmount", review_note AS "reviewNote"`,
      [status, accepted == null ? null : round2(accepted), String(req.body.note || '').trim() || null, req.user._id, req.params.id]);
    res.json({ success: true, data: r.rows[0] });
  } catch (err) { serverError(res, err); }
});

router.post('/admin/:declId/verify', authorize(...HR), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const d = (await client.query(
      `SELECT id, employee_id, financial_year, proof_status, regime FROM payroll_tax_declarations WHERE id = $1 FOR UPDATE`, [req.params.declId])).rows[0];
    if (!d) { await client.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'Declaration not found' }); }
    if (d.proof_status !== 'submitted') { await client.query('ROLLBACK'); return res.status(400).json({ success: false, message: 'Only submitted proofs can be verified.' }); }
    const proofs = (await client.query(
      `SELECT section, status, accepted_amount FROM payroll_tax_proofs WHERE employee_id = $1 AND financial_year = $2`,
      [d.employee_id, d.financial_year])).rows;
    if (proofs.some(p => p.status === 'pending')) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Accept or reject every proof first.' });
    }
    // What TDS uses from now on: the accepted total per section; a section
    // with no accepted proof counts as zero.
    const verified = {};
    for (const key of Object.keys(SECTIONS)) if (key !== 'prev_employer') verified[key] = 0;
    for (const p of proofs) if (p.status === 'accepted' && p.section !== 'prev_employer') verified[p.section] = round2(verified[p.section] + Number(p.accepted_amount || 0));
    await client.query(
      `UPDATE payroll_tax_declarations SET proof_status = 'verified', verified_amounts = $2::jsonb, proof_note = $3,
              proof_verified_by = $4, proof_verified_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [d.id, JSON.stringify(verified), String(req.body.note || '').trim() || null, req.user._id]);
    await client.query('COMMIT');
    await logAudit(req, { action: 'payroll.tax_proofs_verified', resource: 'payroll_tax_declarations', resourceId: d.id, changes: verified });
    await createNotification(d.employee_id, 'info', 'Tax proofs verified', `HR verified your investment proofs for FY ${d.financial_year}. TDS from the next payroll uses the verified amounts.`, '/payroll/tax-declaration').catch(() => {});
    res.json({ success: true, data: verified, message: 'Proofs verified' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, err);
  } finally { client.release(); }
});

router.post('/admin/:declId/return', authorize(...HR), async (req, res) => {
  try {
    const note = String(req.body.note || '').trim();
    if (!note) return res.status(400).json({ success: false, message: 'Tell the employee what to fix.' });
    const r = await pool.query(
      `UPDATE payroll_tax_declarations SET proof_status = 'returned', proof_note = $2, updated_at = NOW()
        WHERE id = $1 AND proof_status IN ('submitted','verified') RETURNING employee_id, financial_year`, [req.params.declId, note]);
    if (!r.rows[0]) return res.status(400).json({ success: false, message: 'Only submitted or verified proofs can be returned.' });
    await logAudit(req, { action: 'payroll.tax_proofs_returned', resource: 'payroll_tax_declarations', resourceId: req.params.declId, changes: { note } });
    await createNotification(r.rows[0].employee_id, 'alert', 'Tax proofs returned', `HR returned your investment proofs for FY ${r.rows[0].financial_year}: ${note}`, '/payroll/tax-declaration').catch(() => {});
    res.json({ success: true, message: 'Returned to the employee' });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
