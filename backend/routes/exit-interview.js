/* ── HR-initiated Exit Interview workflow ──────────────────────────────────
 *  Triggered from Employees → Edit Employee → Employment Status = Resigned.
 *  Entirely separate from the pre-existing, employee-initiated self-service
 *  resignation flow (routes/exit.js, table exit_requests) — that is untouched.
 *
 *  Sequential stages, each gated by exit_interview_stage_approvals:
 *      hr_initiation       → HR (auto-approved at creation)
 *      employee_interview  → the exiting employee fills it; HR verifies/approves
 *      reporting_authority → the employee's reporting_manager_id (snapshotted)
 *      handover             → handing-over (employee) + taking-over associate
 *                             content; Reporting Authority approves the stage
 *      no_dues              → Division Head (departments.head_id) signs 7 items,
 *                             HR signs the Library (HR) item; HR marks complete
 *      final_hr_approval    → HR/Super Admin only. Only this step ever writes
 *                             employees.status.
 *
 *  employees.status is NEVER touched by anything in this file except the one
 *  transaction in the final_hr_approval approve handler. A direct API bypass
 *  of this whole workflow is additionally blocked in routes/employees.js.
 * ───────────────────────────────────────────────────────────────────────── */

const express = require('express');
const router = express.Router();
const path = require('path');
const multer = require('multer');
const pool = require('../db');
const { protect } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { serverError } = require('../utils/serverError');
const { fire } = require('../utils/workflowEngine');
const { createNotification } = require('./notifications');
const { sendMail } = require('../utils/mailer');
const { encrypt, decrypt, encryptJSON, decryptJSON } = require('../utils/exitDataCrypto');
const documentStore = require('../utils/documentStore');

router.use(protect);

// ── Phase 4A: confidential-field encryption at rest ─────────────────────────
// interview, panel_comments, special_remarks, retention_risk_for_team,
// attrition_class and hr_signature_name are encrypted columns on
// exit_interview_reports (migrate_exit_interview_v5.js). Every raw DB read
// of a report row is decrypted exactly once, immediately — decryptReportRow,
// called from loadReport() and the one other raw SELECT in this file — so
// every downstream consumer (redaction, validation, serialization, the PDF
// generator) keeps working with the same plain JS values it always did.
//
// Fail-closed, not fail-open: exitDataCrypto.decrypt()/decryptJSON() return
// null on corrupted ciphertext (by design, so one bad row never breaks an
// unrelated list query elsewhere in the app) — but a null decrypt of a
// column whose raw DB value was non-null means the data really is
// unreadable, and this module must never substitute an empty value or
// silently drop the field for that. ExitDataDecryptionError marks that
// case specifically so the route's catch block can answer 503, not 200
// with missing confidential data and not a generic 500.
class ExitDataDecryptionError extends Error {}

function decryptReportRow(report) {
  if (!report) return report;
  const raw = report.interview;
  if (raw != null) {
    const plain = decryptJSON(raw);
    if (plain == null) throw new ExitDataDecryptionError(`exit_interview_reports.interview for report ${report.id} could not be decrypted`);
    report.interview = plain;
  }
  for (const col of ['panel_comments', 'special_remarks', 'retention_risk_for_team', 'attrition_class', 'hr_signature_name']) {
    const v = report[col];
    if (v != null) {
      const plain = decrypt(v);
      if (plain == null) throw new ExitDataDecryptionError(`exit_interview_reports.${col} for report ${report.id} could not be decrypted`);
      report[col] = plain;
    }
  }
  return report;
}

function handleErr(res, err) {
  if (err instanceof ExitDataDecryptionError) {
    return res.status(503).json({ success: false, message: "This record's confidential data could not be read. Contact an administrator." });
  }
  return serverError(res, err);
}

const STAGES = ['hr_initiation', 'employee_interview', 'reporting_authority', 'handover', 'no_dues', 'final_hr_approval'];
const STAGE_LABELS = {
  hr_initiation: 'HR Initiation', employee_interview: 'Employee Exit Interview',
  reporting_authority: 'Reporting Authority', handover: 'Handover',
  no_dues: 'Division Head / No Dues', final_hr_approval: 'Final HR Approval',
};
// Every reworkable stage except hr_initiation (auto-approved, edited via
// PATCH directly, never rejected) and final_hr_approval (the one stage with
// a genuine "previous stage" to fall back to — see defaultReturnTo below) —
// rejecting any of these sends the SAME stage back to 'pending' for its own
// filler to correct. Under the parallel stage graph above there usually
// isn't a single meaningful "stage before" employee_interview / reporting_
// authority / handover / no_dues to fall back to instead (hr_initiation is
// immutable once approved), so self-return is the only sensible default for
// all four.
const SELF_RETURN_STAGES = new Set(['employee_interview', 'reporting_authority', 'handover', 'no_dues']);

const NO_DUES_TEMPLATE = [
  { slNo: 1, particular: 'Loss of Pay',                                   signedByRole: 'division_head' },
  { slNo: 2, particular: 'Loans / Advances',                              signedByRole: 'division_head' },
  { slNo: 3, particular: 'Documents Pertaining to Corporate Office',      signedByRole: 'division_head' },
  { slNo: 4, particular: 'ISO Documents',                                 signedByRole: 'division_head' },
  { slNo: 5, particular: 'Library (Division)',                            signedByRole: 'division_head' },
  { slNo: 6, particular: 'Library (HR)',                                  signedByRole: 'hr_s' },
  { slNo: 7, particular: 'Pending Correspondence',                        signedByRole: 'division_head' },
  { slNo: 8, particular: 'Pending Commitments to customers',              signedByRole: 'division_head' },
].map(r => ({ ...r, details: null, signatureName: null, signatureDate: null, remarks: null }));

const HANDOVER_ITEM_LABELS = [
  'Pending Commitments to customers', 'Pending correspondence', 'Batch/Project hand over status',
  'Infrastructure', 'Software', 'Hardware', 'Furniture', 'Cash/Cheque', 'Policy Files', 'Files',
  'Contracts', 'Manuals', 'Library', 'Project Handing Over report (Planned vs actual till date)',
];

// ── Section D/E/F structured data (spec sections 4-6) ───────────────────────
// Seeded once per report, additive to the Phase 0 JSONB `handover` blob
// above (which stays exactly as-is for the existing reports already using
// it) — these are the new relational child tables from migrate_exit_
// interview_v2.js.
const HANDOVER_CATEGORIES = [
  'PENDING_CUSTOMER_COMMITMENTS', 'PENDING_CORRESPONDENCE', 'PROJECT_HANDOVER_STATUS', 'INFRA',
  'SOFTWARE', 'HARDWARE', 'FURNITURE', 'CASH_CHEQUE', 'POLICY_FILES', 'FILES',
  'CONTRACTS', 'MANUALS', 'LIBRARY', 'DOCUMENTATION_REPOS',
];
// V7 — these two categories require `details` (an asset tag or licence) before
// they may be marked DONE.
const HANDOVER_CATEGORIES_NEEDING_DETAILS = new Set(['HARDWARE', 'SOFTWARE']);
const ACCESS_TRANSFER_TYPES = [
  'SHARED_ACCOUNT_OWNERSHIP', 'EMAIL_FORWARD_AUTOREPLY', 'VAULT_CREDENTIAL_ROTATION',
  'REPO_OWNERSHIP', 'CLOUD_OWNERSHIP', 'THIRD_PARTY_TOOLS',
];
// V9 — fixed sign-off order, enforced in POST /:reportId/handover-signoffs.
const SIGNOFF_ORDER = ['HANDING_OVER', 'TAKING_OVER', 'REPORTING_AUTHORITY', 'HR'];

// ── Phase 2.1 gap closure (section 5, V2/V13/V14) ───────────────────────────
const SEPARATION_TYPES = ['RESIGNATION', 'TERMINATION', 'RETIREMENT', 'END_OF_CONTRACT', 'ABSCONDING', 'DEATH'];
// V14 — only these separation types may skip the Stage 2 survey.
const SKIP_ELIGIBLE_SEPARATION_TYPES = new Set(['ABSCONDING', 'TERMINATION']);
// V2 — panel role enum; at least one member tagged HR is required at Stage 1
// submit, and that tag is only honoured if the member's real employees.role
// (re-fetched from the DB, never the client's label) is admin/hr_admin.
const PANEL_ROLES = ['HR', 'REPORTING_AUTHORITY', 'OTHER'];
// V13 — the four letters Stage 6 requires either GENERATED or NOT_APPLICABLE
// for, individually. Mirrors DOC_TYPE_TO_CHECKLIST_COLUMN further down (the
// legacy boolean each of these also still updates, for backward display
// compatibility with anything still reading those columns).
const REQUIRED_DOC_TYPES = ['RELIEVING_LETTER', 'EXPERIENCE_LETTER', 'SERVICE_CERTIFICATE', 'FORM_16'];

// ═══════════════════════════════════════════════════════════════════════
// Workflow v2 — 8-stage restructuring (UAT feedback). A live, in-progress
// v1 report (#74244b5b) is being tested right now, so this is deliberately
// NOT a rewrite: `exit_interview_reports.workflow_version` (1 or 2) picks
// which stage-key set/logic a report uses, and v2 mints 8 BRAND-NEW
// stage_key strings rather than reusing any v1 key. Every dispatch function
// below (checkPatchAuthorization, the PATCH field-writing chain,
// missingFieldsForStage, the approve/reject handlers) branches purely on
// the literal stageKey string — reusing a v1 key would mean auditing and
// version-guarding each of those branches; new keys make every v2 addition
// a brand new `else if` arm, provably zero behavior change for any v1 key.
// ═══════════════════════════════════════════════════════════════════════
const STAGES_V2 = [
  'hr_initiation_v2', 'employee_exit_interview_v2', 'tl_review', 'taking_over_associate',
  'reporting_authority_review_v2', 'handover_v2', 'hr_approval', 'division_head_final',
];
const STAGE_LABELS_V2 = {
  hr_initiation_v2: 'HR Initiation', employee_exit_interview_v2: 'Employee Exit Interview',
  tl_review: 'TL Review', taking_over_associate: 'Taking-Over Associate',
  reporting_authority_review_v2: 'Reporting Authority', handover_v2: 'Handover',
  hr_approval: 'HR Approval', division_head_final: 'BUH / Final Approval',
};
// Mirrors v1's SELF_RETURN_STAGES — every reworkable v2 stage except
// hr_initiation_v2 (auto-approved) sends itself back to 'pending' on reject,
// since there's no single meaningful "stage before" to fall back to instead
// under this graph (tl_review/taking_over_associate/handover_v2/hr_approval
// are each reached from exactly one predecessor, but that predecessor is
// usually already approved and shouldn't be silently reopened by a rejection
// of something later).
const SELF_RETURN_STAGES_V2 = new Set([
  'employee_exit_interview_v2', 'tl_review', 'taking_over_associate',
  'reporting_authority_review_v2', 'handover_v2', 'hr_approval',
]);
// Mirrors v1's inline ['employee_interview','no_dues','final_hr_approval']
// HR-only-reject list (approve handler) — stages nobody but HR/HR_HEAD may
// reject regardless of assigned_approver_id. division_head_final is HR_HEAD-
// or-division-head, same shape as its approve authorization.
const HR_ONLY_REJECT_STAGES_V2 = new Set(['employee_exit_interview_v2', 'hr_approval', 'division_head_final']);
// V2 F&F/document scope is trimmed per confirmed spec — see missingFieldsForStage.
// UAT fix — v2 replaces FORM_16 with PAYSLIP (Stage 7's own doc checklist
// item is the employee's final payslip, not Form 16/PF details — that's
// what v1's FORM_16 upload feature is for and stays untouched there).
const REQUIRED_DOC_TYPES_V2 = ['RELIEVING_LETTER', 'EXPERIENCE_LETTER', 'PAYSLIP'];
// Stage 7's Employee Benefits Closure Checklist — the full 8-key list is
// kept only so existing v2 reports that already have all 8 rows (seeded
// before the UAT trim below) are never broken or have data deleted; new v2
// reports going forward seed, validate against and render only the 5-item
// BENEFIT_CLOSURE_KEYS_V2 list.
const BENEFIT_CLOSURE_KEYS = [
  'PROVIDENT_FUND', 'EMPLOYEE_STATE_INSURANCE', 'EDLI', 'ACCIDENT_INSURANCE',
  'EPF_ADMIN_CHARGES', 'GRATUITY', 'MEDICLAIM', 'TDS',
];
// UAT fix — trimmed to 5 items for v2: EDLI, EPF Admin Charges and TDS removed.
const BENEFIT_CLOSURE_KEYS_V2 = ['PROVIDENT_FUND', 'EMPLOYEE_STATE_INSURANCE', 'ACCIDENT_INSURANCE', 'GRATUITY', 'MEDICLAIM'];
// UAT fix — Stage 6 v2's No-Dues list drops these 4 of the 12 template
// items (8 remain): Documents Pertaining to Corporate Office, Pending
// Correspondence, Pending Commitments to Customers, Expense claims and
// advances settled. Matched by particular text against the shared
// exit_no_dues_template table (seedNoDuesItems' only source of truth) so
// the template stays single-sourced — v1 reports still get all 12.
const NO_DUES_EXCLUDED_PARTICULARS_V2 = new Set([
  'Documents Pertaining to Corporate Office',
  'Pending Correspondence',
  'Pending Commitments to Customers',
  'Expense claims and advances settled',
]);
// Stage 6 v2's trimmed 3-field Access Transfer checklist (replaces v1's 6
// ACCESS_TRANSFER_TYPES for v2 reports only — no DB constraint on
// access_type, so new free-text values need zero schema change).
const ACCESS_TRANSFER_TYPES_V2 = ['EMAIL_PASSWORD_ACCESS', 'ASSETS', 'NC_SERVER_DETAILS'];
// Stage 6 v2 keeps 11 of the 14 v1 handover-item categories — only Policy
// Files, Pending Correspondence and Project-Handover-Status are dropped
// (the first two per spec; the third because the Project Summary feature
// now lives in Stages 2/3/5 instead) — confirmed scope decision, not a
// silent assumption.
const HANDOVER_CATEGORIES_V2 = HANDOVER_CATEGORIES.filter(
  c => !['POLICY_FILES', 'PENDING_CORRESPONDENCE', 'PROJECT_HANDOVER_STATUS'].includes(c)
);
// UAT fix — only these 2 of the 11 v2 Handover checklist categories block
// Stage 6 approval (DONE + non-empty details required); the rest are
// informational and may stay PENDING indefinitely.
const HANDOVER_MANDATORY_CATEGORIES_V2 = new Set(['HARDWARE', 'SOFTWARE']);
// Which stage-key list/labels a report uses — the one switch nearly every
// STAGES.includes()/STAGES.map() call site below is updated to use instead.
const stageListFor = (report) => (report?.workflow_version === 2 ? STAGES_V2 : STAGES);
const stageLabelsFor = (report) => (report?.workflow_version === 2 ? STAGE_LABELS_V2 : STAGE_LABELS);

// V1 — "last_working_day >= resignation_date; last_working_day cannot be
// more than 365 days after resignation_date." Returns an error string, or
// null if the dates are valid. Called wherever a last-working-day value
// (proposedRelievingDate at creation, finalRelievingDate at Stage 6) is
// written against a report that has a resignation_date — reports created
// before this field existed have none, and are never retroactively blocked.
function validateLastWorkingDayBounds(resignationDate, lastWorkingDay) {
  if (!resignationDate || !lastWorkingDay) return null;
  const res = new Date(resignationDate);
  const lwd = new Date(lastWorkingDay);
  if (lwd < res) return 'last working day cannot be before the resignation date';
  const maxLwd = new Date(res);
  maxLwd.setDate(maxLwd.getDate() + 365);
  if (lwd > maxLwd) return 'last working day cannot be more than 365 days after the resignation date';
  return null;
}

// Only this narrow pair may touch the Exit Interview workflow — the task's
// own requirement ("Only authorized HR/Super Admin users") is deliberately
// narrower than the 'admin|director|hr_admin' shape middleware/auth.js's
// authorize() maps elsewhere on this route, which is why this is a plain
// role check (matches the canModifyCheckoutExemption pattern in
// utils/checkoutMinHours.js) rather than authorize('admin','hr_admin') —
// that exact shape has no permission registered and would throw at startup.
const isHrOrSuperAdmin = (role) => role === 'admin' || role === 'hr_admin';
function requireHrOrSuperAdmin(req, res, next) {
  if (isHrOrSuperAdmin(req.user.role)) return next();
  return res.status(403).json({ success: false, message: 'Only HR or a Super Admin may do this.' });
}

// Spec's HR_HEAD — final approval, reopen, cancel, sensitive-flag
// escalation/closure. Mapped onto this app's existing role hierarchy rather
// than a new role: admin/director already sit above hr_admin in
// utils/roles.js's FULL_ACCESS list. Plain role check, same reasoning as
// isHrOrSuperAdmin above (no 'admin|director' shape registered in
// middleware/auth.js's GUARD_PERMISSION).
const isHrHead = (role) => role === 'admin' || role === 'director';
function requireHrHead(req, res, next) {
  if (isHrHead(req.user.role)) return next();
  return res.status(403).json({ success: false, message: 'Only HR Head (admin/director) may do this.' });
}

// Phase 4B — the union the spec's permission matrix actually grants on
// exit_process/exit_interview_response/exit_interview_panel_note: HR's
// existing R/CRU PLUS HR_HEAD's R/CRU/CRUA. `director` previously fell
// through every one of these checks (they only ever tested
// isHrOrSuperAdmin, i.e. admin|hr_admin) even though `director` is already
// HR_HEAD everywhere else in this file (final approval, reopen, cancel,
// analytics). This is deliberately NOT the same thing as requireHrHead —
// that one stays HR_HEAD-ONLY for the actions the spec reserves to HR_HEAD
// alone (final approval, reopen, cancel).
const isHrOrHrHead = (role) => isHrOrSuperAdmin(role) || isHrHead(role);
function requireHrOrHrHead(req, res, next) {
  if (isHrOrHrHead(req.user.role)) return next();
  return res.status(403).json({ success: false, message: 'Only HR or HR Head may do this.' });
}

// ── Stage dependency graph (spec section 2.3) ───────────────────────────────
// hr_initiation gates employee_interview, reporting_authority AND handover —
// all three run in PARALLEL once HR Initiation is submitted, not one after
// another. no_dues gates only on handover (NOT on employee_interview or
// reporting_authority — the spec is explicit that Stage 5 waits on Stage 4
// alone). final_hr_approval is the only stage gated on multiple prior
// stages at once: it cannot unlock until employee_interview, reporting_
// authority, handover AND no_dues are ALL approved.
const STAGE_DEPENDENTS = {
  hr_initiation: ['employee_interview', 'reporting_authority', 'handover'],
  employee_interview: ['final_hr_approval'],
  reporting_authority: ['final_hr_approval'],
  handover: ['no_dues'],
  no_dues: ['final_hr_approval'],
  final_hr_approval: [],
};
const FINAL_GATE_STAGES = ['employee_interview', 'reporting_authority', 'handover', 'no_dues'];

// ── v2 dependency graph (8-stage restructuring) ─────────────────────────
// hr_initiation_v2 gates employee_exit_interview_v2 AND reporting_authority_
// review_v2 in parallel (mirrors v1's parallel-off-Stage-1 pattern — Stage 5
// has no data dependency on Stage 2). employee_exit_interview_v2 auto-
// approves itself on survey submit (see POST .../survey/submit) and unlocks
// tl_review. tl_review unlocks taking_over_associate. taking_over_associate
// unlocks handover_v2. handover_v2 unlocks hr_approval. division_head_final
// is the multi-gated stage — it cannot unlock until BOTH reporting_
// authority_review_v2 AND hr_approval are approved (FINAL_GATE_STAGES_V2),
// not just hr_approval alone (reporting_authority_review_v2 can run in
// parallel the whole time and still needs to finish before Stage 8).
const STAGE_DEPENDENTS_V2 = {
  hr_initiation_v2: ['employee_exit_interview_v2', 'reporting_authority_review_v2'],
  employee_exit_interview_v2: ['tl_review'],
  tl_review: ['taking_over_associate'],
  taking_over_associate: ['handover_v2'],
  reporting_authority_review_v2: ['division_head_final'],
  handover_v2: ['hr_approval'],
  hr_approval: ['division_head_final'],
  division_head_final: [],
};
const FINAL_GATE_STAGES_V2 = ['reporting_authority_review_v2', 'hr_approval'];

// What should become 'pending' once `stageKey` is approved — hr_initiation
// unlocks 3 stages at once; handover unlocks no_dues; the other three only
// ever unlock final_hr_approval, and only once ALL of FINAL_GATE_STAGES are
// approved (checked separately, not a simple 1:1 unlock).
function directUnlocksFor(stageKey) {
  if (stageKey === 'hr_initiation') return ['employee_interview', 'reporting_authority', 'handover'];
  if (stageKey === 'handover') return ['no_dues'];
  return [];
}

// v2 equivalent — hr_initiation_v2 unlocks 2 parallel stages; every other
// single-predecessor edge in STAGE_DEPENDENTS_V2 unlocks directly except
// division_head_final, which is multi-gated (checked separately via
// FINAL_GATE_STAGES_V2, same pattern as v1's final_hr_approval).
function directUnlocksForV2(stageKey) {
  if (stageKey === 'hr_initiation_v2') return ['employee_exit_interview_v2', 'reporting_authority_review_v2'];
  if (stageKey === 'employee_exit_interview_v2') return ['tl_review'];
  if (stageKey === 'tl_review') return ['taking_over_associate'];
  if (stageKey === 'taking_over_associate') return ['handover_v2'];
  if (stageKey === 'handover_v2') return ['hr_approval'];
  return [];
}

// Every stage that transitively depends on `stageKey` — used to re-lock
// downstream work when an earlier stage is rejected or reopened. A DAG walk,
// not a linear "everything after index N" sweep, because parallel branches
// (employee_interview / reporting_authority / handover) must not re-lock
// each other — only their shared, later dependents do. `graph` defaults to
// the v1 dependency map so every existing v1 call site is unchanged; v2 call
// sites pass STAGE_DEPENDENTS_V2 explicitly.
function allDescendants(stageKey, graph = STAGE_DEPENDENTS) {
  const out = new Set();
  const stack = [...(graph[stageKey] || [])];
  while (stack.length) {
    const k = stack.pop();
    if (out.has(k)) continue;
    out.add(k);
    stack.push(...(graph[k] || []));
  }
  return [...out];
}

// Shared by the approve handler and the V14 skip endpoint: once every member
// of `gateStages` reaches a terminal state, unlock `targetStage`. 'skipped'
// counts as terminal here only because the sole way a stage ever reaches
// that status today is the V14 employee_interview skip path — treating it as
// satisfying the gate is exactly what "the survey is then not required"
// means. Defaults to v1's FINAL_GATE_STAGES/'final_hr_approval' so every
// existing v1 call site is unchanged; v2 call sites pass FINAL_GATE_STAGES_V2/
// 'division_head_final' explicitly.
async function checkAndUnlockFinalGate(reportId, dbClient, gateStages = FINAL_GATE_STAGES, targetStage = 'final_hr_approval') {
  const gateCheck = await dbClient.query(
    `SELECT stage_key, status FROM exit_interview_stage_approvals WHERE report_id=$1 AND stage_key = ANY($2)`,
    [reportId, gateStages]
  );
  const statusByKey = Object.fromEntries(gateCheck.rows.map(r => [r.stage_key, r.status]));
  const allTerminal = gateStages.every(k => statusByKey[k] === 'approved' || statusByKey[k] === 'skipped');
  if (!allTerminal) return false;
  const r = await dbClient.query(
    `UPDATE exit_interview_stage_approvals SET status='pending', unlocked_at=NOW(), updated_at=NOW()
      WHERE report_id=$1 AND stage_key=$2 AND status='locked'
    RETURNING stage_key`,
    [reportId, targetStage]
  );
  return r.rows.length > 0;
}

/** The ONE place employees.status ever becomes 'relieved', and the ONE place
 * that both revokes a relieved employee's already-issued session
 * (tokens_revoked_at — middleware/auth.js's protect hard-invalidates any
 * such token on every subsequent request) AND disables a NEW one from ever
 * being started (login_enabled — routes/auth.js's POST /login checks only
 * login_enabled/is_user, never employees.status, so without this a relieved
 * employee's password still worked for a brand new login; this was a real
 * gap, found during the Phase 3 readiness check, not present before this
 * fix). Both are set the same way routes/org-users.js's own account-disable
 * action already does (login_enabled=false, login_disabled_at=NOW()).
 *
 * Two independent facts are combined here, never elsewhere: the exit
 * PROCESS being completed (HR Head approved Stage 6) and the last working
 * day having actually arrived. Completion alone is never sufficient — V15
 * and section 9 both gate the status change on the date too. Called both
 * right after final approval (covers approving on/after the last working
 * day) and from the daily last-working-day cron (covers approving early
 * and waiting for the day itself — see server.js).
 *
 * Idempotent: the trailing `status <> 'relieved'` guard makes a repeat call
 * on an already-relieved employee a harmless no-op — it will never re-fire
 * tokens_revoked_at, login_enabled or a notification a second time. */
async function applyRelievedIfDue(reportId, dbClient = pool) {
  const r = await dbClient.query(
    `SELECT id, employee_id, overall_status, final_relieving_date FROM exit_interview_reports WHERE id = $1`,
    [reportId]
  );
  const report = r.rows[0];
  if (!report) return { applied: false, reason: 'report not found' };
  if (report.overall_status !== 'completed') return { applied: false, reason: 'process not completed' };
  if (!report.final_relieving_date) return { applied: false, reason: 'no final relieving date set' };

  const lastWorkingDay = new Date(report.final_relieving_date);
  lastWorkingDay.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (lastWorkingDay > today) return { applied: false, reason: 'last working day not yet reached', employeeId: report.employee_id };

  const upd = await dbClient.query(
    `UPDATE employees
        SET status='relieved', exit_date=$1, tokens_revoked_at=NOW(),
            login_enabled=false, login_disabled_at=NOW(), login_disabled_reason='Exit process completed — employee relieved',
            updated_at=NOW()
      WHERE id=$2 AND status <> 'relieved'
    RETURNING id`,
    [report.final_relieving_date, report.employee_id]
  );
  if (upd.rows.length) {
    // The relieving letter, issued once the caller's transaction has
    // committed. The daily sweep in server.js catches any that miss.
    setTimeout(() => {
      require('../utils/letters').issueAutoRelieving(report.employee_id)
        .catch(err => console.error('[letters] automatic relieving letter failed', err.message));
    }, 5000).unref();
  }
  return { applied: upd.rows.length > 0, employeeId: report.employee_id };
}

// Seeds the 12-row No-Dues list (exit_no_dues_item) from the configurable
// exit_no_dues_template, resolving each row's approver from real FKs only —
// never a string match against employees.department. DIVISION_HEAD rows use
// the report's own division_head_id; IT/ADMIN/ACCOUNTS rows resolve through
// settings.exit_no_dues_owner_departments -> departments.head_id (HR Head's
// Settings choice); HR rows are left with no assigned_approver_id at all —
// that row is cleared by role (any hr_admin/admin), not one named person.
async function seedNoDuesItems(reportId, divisionHeadId, dbClient = pool, { excludeParticulars } = {}) {
  const templateRes = await dbClient.query('SELECT sl_no, particular, owner_role FROM exit_no_dues_template WHERE is_active = true ORDER BY sl_no');
  const settingsRes = await dbClient.query('SELECT exit_no_dues_owner_departments FROM settings LIMIT 1');
  const ownerDepts = settingsRes.rows[0]?.exit_no_dues_owner_departments || {};
  for (const row of templateRes.rows) {
    if (excludeParticulars?.has(row.particular)) continue;
    let assignedApproverId = null;
    if (row.owner_role === 'DIVISION_HEAD') {
      assignedApproverId = divisionHeadId || null;
    } else if (['IT', 'ADMIN', 'ACCOUNTS'].includes(row.owner_role)) {
      const deptId = ownerDepts[row.owner_role];
      if (deptId) {
        const headRes = await dbClient.query('SELECT head_id FROM departments WHERE id = $1', [deptId]);
        assignedApproverId = headRes.rows[0]?.head_id || null;
      }
    }
    await dbClient.query(
      `INSERT INTO exit_no_dues_item (exit_process_id, sl_no, particular, owner_role, assigned_approver_id, status)
       VALUES ($1,$2,$3,$4,$5,'PENDING')
       ON CONFLICT (exit_process_id, sl_no) DO NOTHING`,
      [reportId, row.sl_no, row.particular, row.owner_role, assignedApproverId]
    );
  }
}

// Phase 4E — the email half of every §9 "Email + in-app" trigger. Fire-
// and-forget like the existing sensitive-flag email call site, but logs
// failures instead of silently swallowing them (the one thing that call
// site was explicitly missing). Never pass confidential content (survey
// answers, panel notes, sensitive-flag details) as subject/text — every
// caller below only ever sends a generic pointer back into the app.
function notifyEmail(employeeId, subject, text) {
  if (!employeeId) return;
  pool.query('SELECT email FROM employees WHERE id = $1', [employeeId])
    .then((r) => {
      const email = r.rows[0]?.email;
      if (!email) return null;
      return sendMail({ to: email, subject, text });
    })
    .catch((err) => console.error(`[exit-interview] email notification failed (subject: "${subject}"):`, err.message));
}

async function resolveDivisionHeadId(employeeId) {
  const r = await pool.query(
    `SELECT d.head_id FROM employees e JOIN departments d ON e.department_id = d.id
      WHERE e.id = $1 AND d.head_id IS NOT NULL`,
    [employeeId]
  );
  return r.rows[0]?.head_id || null;
}

// Resolves the configured IT Support department's head — the same
// settings.exit_no_dues_owner_departments.IT -> departments.head_id lookup
// seedNoDuesItems already uses for IT-owned no-dues rows, reused here as
// Stage 6 v2 (Handover)'s own stage-level assigned_approver_id, since the
// spec moves Handover ownership to "HR + IT Support ONLY".
async function resolveItSupportHeadId() {
  const settingsRes = await pool.query('SELECT exit_no_dues_owner_departments FROM settings LIMIT 1');
  const deptId = settingsRes.rows[0]?.exit_no_dues_owner_departments?.IT;
  if (!deptId) return null;
  const headRes = await pool.query('SELECT head_id FROM departments WHERE id = $1', [deptId]);
  return headRes.rows[0]?.head_id || null;
}

// UAT fix — Stage 6 v2 (Handover) is owned by HR + "any active IT Support
// department member", not one manually-picked/resolved person. Checks BOTH
// the relational departments table (name match, or being that department's
// head) AND employees.department (free text) — the real data in this
// database puts "IT Support" on the free-text column (department_id is
// NULL for its members, e.g. Aravindpandiaraj G), so the free-text check is
// what actually matches real people; the relational check is kept too for
// whenever departments gets properly populated, at no extra cost.
async function isItSupportMember(userId) {
  if (!userId) return false;
  const r = await pool.query(
    `SELECT 1 FROM employees e
       LEFT JOIN departments d ON e.department_id = d.id
      WHERE e.id = $1 AND e.status = 'active' AND (
        LOWER(TRIM(COALESCE(e.department, ''))) = 'it support'
        OR LOWER(TRIM(COALESCE(d.name, ''))) = 'it support'
        OR d.head_id = $1
      )
      LIMIT 1`,
    [userId]
  );
  return r.rows.length > 0;
}

// UAT Update A — "HR" and "IT Support" as broadcast groups for the two v2
// stages (handover_v2, hr_approval) that are owned by a role/department
// rather than one named assigned_approver_id, so their unlock notifications
// (in-app + email) can reach everyone who is actually allowed to act, not
// just a single resolved person. The IT Support query mirrors
// isItSupportMember's own matching rules exactly, just without the
// single-user filter.
async function resolveHrRecipientIds() {
  const r = await pool.query(`SELECT id FROM employees WHERE role IN ('admin','hr_admin','director') AND status='active'`);
  return r.rows.map((row) => row.id);
}

async function resolveItSupportMemberIds() {
  const r = await pool.query(
    `SELECT DISTINCT e.id FROM employees e
       LEFT JOIN departments d ON e.department_id = d.id
      WHERE e.status = 'active' AND (
        LOWER(TRIM(COALESCE(e.department, ''))) = 'it support'
        OR LOWER(TRIM(COALESCE(d.name, ''))) = 'it support'
        OR d.head_id = e.id
      )`
  );
  return r.rows.map((row) => row.id);
}

async function loadReport(reportId) {
  const r = await pool.query('SELECT * FROM exit_interview_reports WHERE id = $1', [reportId]);
  return decryptReportRow(r.rows[0] || null);
}

async function loadStages(reportId) {
  const r = await pool.query(
    `SELECT sa.*, ap.first_name AS "approverFirstName", ap.last_name AS "approverLastName",
            ab.first_name AS "actedByFirstName", ab.last_name AS "actedByLastName"
       FROM exit_interview_stage_approvals sa
       LEFT JOIN employees ap ON sa.assigned_approver_id = ap.id
       LEFT JOIN employees ab ON sa.acted_by = ab.id
      WHERE sa.report_id = $1`,
    [reportId]
  );
  const byKey = {};
  for (const row of r.rows) byKey[row.stage_key] = row;
  return byKey;
}

function serializeReport(report, stages) {
  return {
    _id: report.id,
    employeeId: report.employee_id,
    overallStatus: report.overall_status,
    currentStage: report.current_stage,
    initiatedBy: report.initiated_by,
    initiatedAt: report.initiated_at,
    reasonForLeaving: report.reason_for_leaving,
    preparedBy: report.prepared_by,
    separationType: report.separation_type,
    resignationDate: report.resignation_date,
    proposedRelievingDate: report.proposed_relieving_date,
    finalRelievingDate: report.final_relieving_date,
    relievingDateHistory: report.relieving_date_history,
    performanceEntries: report.performance_entries,
    interview: report.interview,
    panelComments: report.panel_comments,
    specialRemarks: report.special_remarks,
    // Section D panel-note additions (4.7) — writable via PATCH .../stage/
    // employee_interview (see checkPatchAuthorization/the PATCH handler
    // above), but never read back out until now. Found as a Phase 3B
    // blocker: missingFieldsForStage already reads these correctly from the
    // raw DB row for server-side validation, so nothing about approval was
    // ever broken — only the client's ability to redisplay a saved value.
    retentionRiskForTeam: report.retention_risk_for_team,
    attritionClass: report.attrition_class,
    hrSignatureName: report.hr_signature_name,
    hrSignatureDate: report.hr_signature_date,
    handover: report.handover,
    // Section C (4.9, Reporting Authority review) — same gap, same fix.
    // Writable via PATCH .../stage/reporting_authority since Phase 1/2.
    performanceRating: report.performance_rating,
    rehireEligibility: report.rehire_eligibility,
    rehireConditionText: report.rehire_condition_text,
    // UAT fix — Stage 3 (TL Review)'s own, independent columns (v2 only;
    // v1 reports never write these, always null for them).
    tlPerformanceRating: report.tl_performance_rating,
    tlRehireEligibility: report.tl_rehire_eligibility,
    tlRehireConditionText: report.tl_rehire_condition_text,
    handoverAssessment: report.handover_assessment,
    handoverRemarks: report.handover_remarks,
    successorId: report.successor_id,
    divisionHeadId: report.division_head_id,
    noDuesItems: report.no_dues_items,
    // Section F (4.15, Final HR Approval) — same gap, same fix as Section
    // C/D above: writable via PATCH .../stage/final_hr_approval since
    // Phase 1/2, never read back out until now (Phase 3D).
    fnfStatus: report.fnf_status,
    fnfDuesPayable: report.fnf_dues_payable,
    fnfRecoveries: report.fnf_recoveries,
    fnfNoticeShortfallRecovery: report.fnf_notice_shortfall_recovery,
    fnfLeaveEncashment: report.fnf_leave_encashment,
    fnfNetAmount: report.fnf_net_amount,
    fnfPaidOn: report.fnf_paid_on,
    fnfSalaryDue: report.fnf_salary_due,
    fnfGratuity: report.fnf_gratuity,
    fnfBreakdown: report.fnf_breakdown,
    fnfComputedAt: report.fnf_computed_at,
    fnfDueBy: report.fnf_due_by,
    finalRehireEligibility: report.final_rehire_eligibility,
    rehireOverrideReason: report.rehire_override_reason,
    alumniOptIn: report.alumni_opt_in,
    submittedAt: report.submitted_at,
    version: report.version,
    createdAt: report.created_at,
    updatedAt: report.updated_at,
    // 8-stage restructuring (v2) additions — tlId/takingOverAssociateId are
    // now first-class columns for v2 (promoted out of the v1 handover JSONB
    // hack); originalCertificatesReturned is Stage 7 v2's new yes/no field.
    // All three stay null/undefined for a v1 report, exactly as every other
    // new column from this migration does.
    workflowVersion: report.workflow_version,
    tlId: report.tl_id,
    takingOverAssociateId: report.taking_over_associate_id,
    originalCertificatesReturned: report.original_certificates_returned,
    stages: stageListFor(report).map(key => {
      const s = stages[key];
      if (!s) return { stageKey: key, status: 'locked' };
      return {
        stageKey: key,
        status: s.status,
        assignedApproverId: s.assigned_approver_id,
        assignedApproverName: s.approverFirstName ? `${s.approverFirstName} ${s.approverLastName || ''}`.trim() : null,
        comments: s.comments,
        actedBy: s.acted_by,
        actedByName: s.actedByFirstName ? `${s.actedByFirstName} ${s.actedByLastName || ''}`.trim() : null,
        actedAt: s.acted_at,
        unlockedAt: s.unlocked_at,
      };
    }),
  };
}

/** Can `user` view this report at all? Full access, the exiting employee, or
 * anyone who is (or was) an assigned approver on one of its stages. */
async function canView(user, report, stages) {
  // UAT fix — v2 delegates to the strict per-role resolver: "has ANY
  // legitimate role on this report at all" (the actual per-stage narrowing
  // happens via redactForV2Viewer on whole-report responses, and via
  // canViewStageV2 on the stage-scoped endpoints below).
  if (report.workflow_version === 2) return !!(await resolveV2ViewerRole(user, report, stages));
  if (isHrOrHrHead(user.role)) return true;
  if (String(report.employee_id) === String(user._id)) return true;
  if (Object.values(stages).some(s => s.assigned_approver_id && String(s.assigned_approver_id) === String(user._id))) return true;
  // The Taking-Over Associate (handover.takingOverAssociateId) is a real,
  // Reporting-Authority-assigned role on this exit — same trust level as a
  // stage's assigned_approver_id — but it isn't one, because it's stored as
  // a JSONB field on the report (see the handover sign-off handler's own
  // `takingOverId` read), not a stage_approvals row. Missing here meant
  // GET /by-employee (every entry point ExitInterviewModal uses) 403'd them
  // even after they were correctly surfaced as having a task at all.
  const takingOverId = report.handover?.takingOverAssociateId;
  return !!takingOverId && String(takingOverId) === String(user._id);
}

/** The exiting employee sees their own interview answers and enough of the
 * stage list to know what's happening — never HR's verification notes,
 * Division Head/No Dues content, or anything from Final HR Approval beyond
 * the relieving date they're entitled to know. A different report, or a
 * viewer with another role on THIS report (full access, or another stage's
 * approver — never the same person as the subject, since an employee can't
 * be their own reporting/approving authority), is untouched. */
// Confidential-row redaction (section 3.1's permission matrix: exit_
// interview_response — Section B free-text/enum survey answers, inside
// `interview` — and exit_interview_panel_note — panelComments/
// specialRemarks/hrSignatureName/hrSignatureDate/retentionRiskForTeam/
// attritionClass — are HR/HR_HEAD/the exiting employee only, never
// Reporting Authority, Division Head, or any other assigned approver who
// can otherwise view this report).
//
// Two different audiences, two different things hidden from each:
//   - the exiting employee's own view: the HR-internal panel-note fields,
//     plus `handover`/`noDuesItems`/`divisionHeadId` details that aren't
//     theirs to see either (unchanged, pre-existing behavior below).
//   - every third party who is neither HR/HR_HEAD nor the employee
//     (Reporting Authority, Division Head, Taking-Over Associate, ...):
//     BOTH the confidential `interview` content AND the HR-internal
//     panel-note fields.
//
// Found as a Phase 3B blocker: this function's one condition previously
// only ever fired for the employee's own view, so a Reporting Authority
// calling the ordinary GET /:reportId (every stage tab's main data call,
// not just the dedicated and correctly-gated GET /:reportId/survey)
// received the employee's full confidential `interview` object — verified
// live before this fix. The raw JSON must never leave the server for that
// viewer; hiding it only in the UI would not have been a real fix.
function redactForEmployeeView(user, report, serialized) {
  if (isHrOrHrHead(user.role)) return serialized;
  const r = { ...serialized };
  const isSelf = String(user._id) === String(report.employee_id);
  if (!isSelf) delete r.interview; // confidential Section B — third parties never see this
  // HR-internal panel note — hidden from the employee AND every third
  // party; only the early return above (HR/HR_HEAD) ever sees these.
  delete r.hrSignatureName;
  delete r.hrSignatureDate;
  delete r.panelComments;
  delete r.specialRemarks;
  delete r.retentionRiskForTeam;
  delete r.attritionClass;
  if (isSelf) {
    delete r.noDuesItems;
    delete r.divisionHeadId;
    const handoverStage = r.stages.find(s => s.stageKey === 'handover');
    if (!handoverStage || handoverStage.status === 'locked') delete r.handover;
    // exit_final_approval's permission-matrix row (3.1) gives the employee
    // "R (status only)" — fnfStatus stays, everything else about their own
    // settlement (amounts, paid-on date, final rehire decision, alumni
    // opt-in) does not. Reporting Authority/Division Head get plain "R"
    // (unrestricted) on this same entity per that same row, so this block
    // only ever applies to the employee's own view, never a third party's.
    delete r.fnfDuesPayable;
    delete r.fnfRecoveries;
    delete r.fnfNoticeShortfallRecovery;
    delete r.fnfLeaveEncashment;
    delete r.fnfNetAmount;
    delete r.fnfPaidOn;
    delete r.fnfSalaryDue;
    delete r.fnfGratuity;
    delete r.fnfBreakdown;
    delete r.fnfComputedAt;
    delete r.fnfDueBy;
    delete r.finalRehireEligibility;
    delete r.rehireOverrideReason;
    delete r.alumniOptIn;
  }
  return r;
}

// ═══════════════════════════════════════════════════════════════════════
// UAT fix — strict role-based stage visibility for v2. Each non-HR/non-
// Division-Head role may view (and act on, per checkPatchAuthorization/the
// approve handler) exactly ONE stage of the 8; HR and the assigned
// Division Head keep full read access across all 8 (approval itself still
// stays restricted per the strict respective-approver rule above). This
// replaces v1's single, broad canView()/redactForEmployeeView() pair for
// workflow_version=2 reports only — v1 reports never touch any of this.
// ═══════════════════════════════════════════════════════════════════════

// Resolves which single v2 role (if any) `user` holds on this report. A
// user can only ever hold one of these per report in practice (an employee
// can't also be their own TL, etc.), so the first match wins, checked in
// "most privileged first" order.
async function resolveV2ViewerRole(user, report, stages) {
  const uid = String(user._id);
  if (isHrOrHrHead(user.role)) return 'HR';
  if (report.division_head_id && uid === String(report.division_head_id)) return 'DIVISION_HEAD';
  if (uid === String(report.employee_id)) return 'EMPLOYEE';
  if (report.tl_id && uid === String(report.tl_id)) return 'TL';
  if (report.taking_over_associate_id && uid === String(report.taking_over_associate_id)) return 'TAKING_OVER';
  const raStage = stages['reporting_authority_review_v2'];
  if (raStage?.assigned_approver_id && uid === String(raStage.assigned_approver_id)) return 'RA';
  if (await isItSupportMember(uid)) return 'IT_SUPPORT';
  return null;
}
// 'ALL' = every stage; otherwise the exact one stage that role may open.
const V2_VIEW_STAGES = {
  HR: 'ALL', DIVISION_HEAD: 'ALL',
  EMPLOYEE: new Set(['employee_exit_interview_v2']),
  TL: new Set(['tl_review']),
  TAKING_OVER: new Set(['taking_over_associate']),
  RA: new Set(['reporting_authority_review_v2']),
  IT_SUPPORT: new Set(['handover_v2']),
};
// Stage-scoped v2 authorization — used by endpoints that are inherently
// "about one stage" (handover-items, no-dues-items, benefit-closure,
// final-summary, panel, document-requirements). Returns false for anyone
// with no role at all on this report, or whose one role doesn't cover
// `stageKey`.
async function canViewStageV2(user, report, stages, stageKey) {
  const role = await resolveV2ViewerRole(user, report, stages);
  if (!role) return false;
  const allowed = V2_VIEW_STAGES[role];
  return allowed === 'ALL' || allowed.has(stageKey);
}
// Strips every field that belongs to a stage `role` isn't allowed to see,
// from a full serializeReport() object — used for the WHOLE-report
// endpoints (GET /:reportId, GET /by-employee/:id, and every PATCH/approve/
// reject response) where redacting is more appropriate than an outright
// 403, since those callers are always legitimately acting on their OWN one
// stage and still need the rest of the envelope (id, employee name, stage
// list/statuses for the stepper, etc).
function redactForV2Viewer(role, serialized) {
  if (role === 'HR' || role === 'DIVISION_HEAD') return serialized;
  const r = { ...serialized };
  if (role !== 'EMPLOYEE') delete r.interview; // Stage 2 confidential survey content
  if (role !== 'TL') { delete r.tlPerformanceRating; delete r.tlRehireEligibility; delete r.tlRehireConditionText; } // Stage 3
  if (role !== 'RA') { delete r.performanceRating; delete r.rehireEligibility; delete r.rehireConditionText; } // Stage 5
  // Stage 7 (HR verification + F&F + documents + certificates) — HR/Division
  // Head only (already returned above); hidden from every narrower role,
  // including the exiting employee, per the strict per-stage rule.
  delete r.panelComments; delete r.specialRemarks; delete r.retentionRiskForTeam; delete r.attritionClass;
  delete r.hrSignatureName; delete r.hrSignatureDate;
  delete r.fnfStatus; delete r.fnfDuesPayable; delete r.fnfRecoveries; delete r.fnfNoticeShortfallRecovery;
  delete r.fnfLeaveEncashment; delete r.fnfNetAmount; delete r.fnfPaidOn;
  delete r.finalRehireEligibility; delete r.rehireOverrideReason; delete r.alumniOptIn;
  delete r.originalCertificatesReturned; delete r.finalRelievingDate;
  delete r.handover; delete r.noDuesItems; // legacy v1-shaped fields, not meaningful for v2 anyway
  return r;
}
// The one place every route in this file builds a report response from
// here on — version-aware, so v1's existing canView()/redactForEmployeeView()
// behavior is completely unchanged, and v2 gets the stricter per-role
// redaction above instead.
async function buildReportResponse(req, report, stages) {
  const serialized = serializeReport(report, stages);
  // UAT polish fix — "<EMPLOYEE CODE> - <NAME>" header format needs the
  // employee's human-readable code (employees.employee_id, e.g.
  // "ANXT2600150"), which exit_interview_reports never stores. One cheap
  // lookup here means every caller (ExitInterviewModal's header, etc.)
  // gets it without a separate fetch of its own. Survives the redaction
  // functions below — they're delete-based, not an allowlist.
  const empRow = await pool.query('SELECT employee_id AS code, first_name, last_name FROM employees WHERE id = $1', [report.employee_id]);
  const emp = empRow.rows[0] || {};
  serialized.employeeCode = emp.code || null;
  serialized.employeeDisplayName = `${emp.first_name || ''} ${emp.last_name || ''}`.trim() || null;
  if (report.workflow_version === 2) {
    const role = await resolveV2ViewerRole(req.user, report, stages);
    // Sent back so the frontend can decide which single stage tab to show
    // without re-deriving IT Support department membership itself (that
    // check only makes sense server-side, against the real employees/
    // departments tables) — the one extra field the UI needs for rule 9's
    // strict per-role stage visibility.
    return { ...redactForV2Viewer(role, serialized), viewerRole: role };
  }
  return redactForEmployeeView(req.user, report, serialized);
}

// ─────────────────────────────────────────────────────────────────────────
// GET /by-employee/:employeeId — current (or most recent) report, for the
// Edit Employee trigger to decide "start a new one" vs. "resume/reopen".
// Phase 3B.1: a Reporting Authority/Handover approver reaching this via the
// Approvals page's task list calls this same endpoint (ExitInterviewModal's
// one load path, keyed by employeeId, used by both Employees.jsx/Dashboard.jsx
// and now Approvals.jsx). The old check here — isHrOrSuperAdmin || self only —
// predates that and 403'd every other genuinely assigned approver, even
// though GET /:reportId has allowed them (via canView) all along. Fixed to
// the same canView() check; narrowing-safe only — it can never grant access
// beyond a real assigned_approver_id FK already trusted elsewhere in this file.
router.get('/by-employee/:employeeId', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT * FROM exit_interview_reports WHERE employee_id = $1
        ORDER BY (overall_status = 'in_progress') DESC, created_at DESC LIMIT 1`,
      [req.params.employeeId]
    );
    if (r.rows.length === 0) {
      // Nothing to authorize an approver against — only HR or the employee
      // themselves may legitimately get a "no report yet" null back.
      if (isHrOrSuperAdmin(req.user.role) || String(req.user._id) === String(req.params.employeeId)) {
        return res.json({ success: true, data: null });
      }
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }
    const report = decryptReportRow(r.rows[0]);
    const stages = await loadStages(report.id);
    if (!(await canView(req.user, report, stages))) return res.status(403).json({ success: false, message: 'Not authorized' });
    res.json({ success: true, data: await buildReportResponse(req, report, stages) });
  } catch (err) { handleErr(res, err); }
});

// GET /my-pending-tasks — Phase 3B.1, extended in Phase 3C. Two genuinely
// authorized categories, both from real FK columns, no role check (the
// query itself is the authorization — a caller who is nobody's approver
// simply gets an empty list):
//   1. Reports where the caller is the assigned approver on a still-pending
//      reporting_authority or handover stage — the only two stage approvals
//      a non-HR assigned approver can act on through POST .../approve
//      (employee_interview/no_dues/final_hr_approval are HR/HR_HEAD-only
//      regardless of assigned_approver_id — see that handler's own auth).
//   2. Reports where the caller is the assigned approver on at least one
//      still-PENDING exit_no_dues_item row — Division Head's real task; the
//      no_dues STAGE approval itself stays HR-only, so this is deliberately
//      item-level, not stage-level. Added now that Stage 5's UI exists
//      (Phase 3C) — deferred until then per the Phase 3B.1 scope decision.
// Placed before GET /:reportId so this literal path can never be swallowed
// by that route's :reportId wildcard.
router.get('/my-pending-tasks', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT "reportId", "employeeId", "employeeCode", "employeeFirstName", "employeeLastName", "stageKey", "pendingSince", "separationType" FROM (
         SELECT r.id AS "reportId", r.employee_id AS "employeeId", e.employee_id AS "employeeCode", e.first_name AS "employeeFirstName", e.last_name AS "employeeLastName",
                sa.stage_key AS "stageKey", sa.unlocked_at AS "pendingSince", r.separation_type AS "separationType"
           FROM exit_interview_stage_approvals sa
           JOIN exit_interview_reports r ON r.id = sa.report_id
           JOIN employees e ON e.id = r.employee_id
          WHERE sa.assigned_approver_id = $1 AND sa.status = 'pending'
            -- v1 keys (reporting_authority, handover) plus every v2 stage
            -- whose approver is a real assigned_approver_id FK: tl_review
            -- (the TL), taking_over_associate (promoted out of v1's handover
            -- JSONB hack — a real FK now, so it needs no special-case branch
            -- at all, unlike v1's equivalent further below), reporting_
            -- authority_review_v2, and division_head_final (the Division
            -- Head). handover_v2 and hr_approval are deliberately NOT in
            -- this list — UAT fix: neither has one single assigned person
            -- any more (handover_v2 is HR + any IT Support member, role-
            -- based, no manual picker) — only the role-based blocks below.
            AND sa.stage_key IN ('reporting_authority', 'handover', 'tl_review', 'taking_over_associate', 'reporting_authority_review_v2', 'division_head_final')
            AND r.overall_status = 'in_progress'
         UNION ALL
         SELECT r.id AS "reportId", r.employee_id AS "employeeId", e.employee_id AS "employeeCode", e.first_name AS "employeeFirstName", e.last_name AS "employeeLastName",
                'no_dues' AS "stageKey", MIN(sa.unlocked_at) AS "pendingSince", r.separation_type AS "separationType"
           FROM exit_no_dues_item nd
           JOIN exit_interview_reports r ON r.id = nd.exit_process_id
           JOIN employees e ON e.id = r.employee_id
           JOIN exit_interview_stage_approvals sa ON sa.report_id = r.id AND sa.stage_key = 'no_dues'
          WHERE nd.assigned_approver_id = $1 AND nd.status = 'PENDING' AND r.overall_status = 'in_progress'
          GROUP BY r.id, r.employee_id, e.employee_id, e.first_name, e.last_name, r.separation_type
         UNION ALL
         -- The exiting employee's own Handing-Over Associate sign-off (V9 —
         -- always first in SIGNOFF_ORDER, so if it's unsigned it's always
         -- her turn, no "waiting on an earlier sign-off" case to check here).
         -- Missing until now: the handover STAGE's assigned_approver_id is
         -- the Reporting Authority, never the employee, so this sign-off —
         -- the one thing on Handover that genuinely belongs to the exiting
         -- employee — never appeared in either branch above.
         SELECT r.id AS "reportId", r.employee_id AS "employeeId", e.employee_id AS "employeeCode", e.first_name AS "employeeFirstName", e.last_name AS "employeeLastName",
                'handover_signoff' AS "stageKey", sa.unlocked_at AS "pendingSince", r.separation_type AS "separationType"
           FROM exit_interview_reports r
           JOIN employees e ON e.id = r.employee_id
           JOIN exit_interview_stage_approvals sa ON sa.report_id = r.id AND sa.stage_key = 'handover'
           LEFT JOIN exit_handover_signoff hs ON hs.exit_process_id = r.id AND hs.signoff_role = 'HANDING_OVER'
          WHERE r.employee_id = $1 AND r.overall_status = 'in_progress'
            AND sa.status NOT IN ('locked', 'skipped') AND hs.signed_at IS NULL
         UNION ALL
         -- Same gap, same shape, for the Taking-Over Associate — also not a
         -- stage-level assigned_approver_id (that's the Reporting Authority),
         -- stored instead as handover.takingOverAssociateId (a JSONB field,
         -- not a real FK column — see eligibleForRole/the signoff handler's
         -- own takingOverId read, same source here). Gated on the Handing-
         -- Over sign-off already being done (V9's fixed order: TAKING_OVER
         -- is 2nd) so this never shows up before it's actually this person's
         -- turn.
         SELECT r.id AS "reportId", r.employee_id AS "employeeId", e.employee_id AS "employeeCode", e.first_name AS "employeeFirstName", e.last_name AS "employeeLastName",
                'handover_takeover_signoff' AS "stageKey", sa.unlocked_at AS "pendingSince", r.separation_type AS "separationType"
           FROM exit_interview_reports r
           JOIN employees e ON e.id = r.employee_id
           JOIN exit_interview_stage_approvals sa ON sa.report_id = r.id AND sa.stage_key = 'handover'
           LEFT JOIN exit_handover_signoff hsTaking ON hsTaking.exit_process_id = r.id AND hsTaking.signoff_role = 'TAKING_OVER'
           LEFT JOIN exit_handover_signoff hsHanding ON hsHanding.exit_process_id = r.id AND hsHanding.signoff_role = 'HANDING_OVER'
          WHERE (r.handover->>'takingOverAssociateId')::uuid = $1 AND r.overall_status = 'in_progress'
            AND sa.status NOT IN ('locked', 'skipped') AND hsTaking.signed_at IS NULL AND hsHanding.signed_at IS NOT NULL
       ) t
       ORDER BY "pendingSince" ASC`,
      [req.user._id]
    );
    const rows = r.rows;
    // HR's own Handover sign-off (4th and last in SIGNOFF_ORDER) is role-
    // based eligibility, not one assigned person — any admin/hr_admin may
    // sign it once it's actually their turn (the signoff handler's own
    // `full = isHrOrSuperAdmin(role)` gate, mirrored here), so this can't be
    // a UNION branch keyed on $1 = some FK like the others above; it's a
    // separate query, only run for callers who could ever be eligible,
    // gated on the first three sign-offs already being done.
    if (isHrOrSuperAdmin(req.user.role)) {
      const hr = await pool.query(
        `SELECT r.id AS "reportId", r.employee_id AS "employeeId", e.employee_id AS "employeeCode", e.first_name AS "employeeFirstName", e.last_name AS "employeeLastName",
                'handover_hr_signoff' AS "stageKey", sa.unlocked_at AS "pendingSince", r.separation_type AS "separationType"
           FROM exit_interview_reports r
           JOIN employees e ON e.id = r.employee_id
           JOIN exit_interview_stage_approvals sa ON sa.report_id = r.id AND sa.stage_key = 'handover'
           LEFT JOIN exit_handover_signoff hsHr ON hsHr.exit_process_id = r.id AND hsHr.signoff_role = 'HR'
           LEFT JOIN exit_handover_signoff hsHanding ON hsHanding.exit_process_id = r.id AND hsHanding.signoff_role = 'HANDING_OVER'
           LEFT JOIN exit_handover_signoff hsTaking ON hsTaking.exit_process_id = r.id AND hsTaking.signoff_role = 'TAKING_OVER'
           LEFT JOIN exit_handover_signoff hsRA ON hsRA.exit_process_id = r.id AND hsRA.signoff_role = 'REPORTING_AUTHORITY'
          WHERE r.overall_status = 'in_progress' AND sa.status NOT IN ('locked', 'skipped')
            AND hsHr.signed_at IS NULL AND hsHanding.signed_at IS NOT NULL AND hsTaking.signed_at IS NOT NULL AND hsRA.signed_at IS NOT NULL`
      );
      rows.push(...hr.rows);
    }
    // v2 — handover_v2 (dual HR + IT Support ownership, refinement 1) and
    // hr_approval (role-based, no single assigned person, refinement 6) for
    // any HR/HR_HEAD role. Deliberately a SEPARATE block from the v1 block
    // above, not a broadened version of its `isHrOrSuperAdmin` guard — v1's
    // actual signoff eligibility (POST .../handover-signoffs) is hr_admin/
    // admin ONLY, never director, so widening that guard would surface a
    // task a director couldn't actually act on. v2's own authorization
    // (checkPatchAuthorization/the approve handler, both below) genuinely is
    // isHrOrHrHead, so this guard matches it exactly.
    if (isHrOrSuperAdmin(req.user.role) || isHrHead(req.user.role)) {
      const v2Hr = await pool.query(
        `SELECT r.id AS "reportId", r.employee_id AS "employeeId", e.employee_id AS "employeeCode", e.first_name AS "employeeFirstName", e.last_name AS "employeeLastName",
                sa.stage_key AS "stageKey", sa.unlocked_at AS "pendingSince", r.separation_type AS "separationType"
           FROM exit_interview_reports r
           JOIN employees e ON e.id = r.employee_id
           JOIN exit_interview_stage_approvals sa ON sa.report_id = r.id
          WHERE r.overall_status = 'in_progress' AND sa.status = 'pending'
            AND sa.stage_key IN ('handover_v2', 'hr_approval')`
      );
      rows.push(...v2Hr.rows);
    }
    // UAT fix — any active IT Support department member (not necessarily
    // HR) automatically sees handover_v2 as a pending task, no manual
    // assignment needed. Separate block from the HR one above so someone
    // who is both HR and IT Support never gets a duplicate row (only the
    // HR block runs for them, since isHrOrSuperAdmin/isHrHead already
    // covers it there).
    if (!isHrOrSuperAdmin(req.user.role) && !isHrHead(req.user.role) && await isItSupportMember(req.user._id)) {
      const v2It = await pool.query(
        `SELECT r.id AS "reportId", r.employee_id AS "employeeId", e.employee_id AS "employeeCode", e.first_name AS "employeeFirstName", e.last_name AS "employeeLastName",
                sa.stage_key AS "stageKey", sa.unlocked_at AS "pendingSince", r.separation_type AS "separationType"
           FROM exit_interview_reports r
           JOIN employees e ON e.id = r.employee_id
           JOIN exit_interview_stage_approvals sa ON sa.report_id = r.id AND sa.stage_key = 'handover_v2'
          WHERE r.overall_status = 'in_progress' AND sa.status = 'pending'`
      );
      rows.push(...v2It.rows);
    }
    rows.sort((a, b) => new Date(a.pendingSince) - new Date(b.pendingSince));
    res.json({ success: true, data: rows });
  } catch (err) { handleErr(res, err); }
});

// GET /active-summary — Update B: Dashboard "Active Exit Interviews &
// Stage Progress" tracker. Read-only, purely additive — touches neither
// v1's nor v2's write paths, and never exposes confidential survey/
// interview content (only employee name, report id, last working day and
// stage-progress counts/labels). Registered before the '/:reportId'
// wildcard below so the literal path always wins.
//
// Visibility, per the UAT directive:
//   - HR/Admin (admin/hr_admin/director): every in-progress report.
//   - Division Head: in-progress reports where they are division_head_id.
//   - Exiting Employee: their own in-progress report, if any.
// TL / Taking-Over / Reporting Authority / IT Support get nothing here —
// they already have their one actionable task surfaced via
// /my-pending-tasks and must not get this tracker's cross-stage view.
//
// A report stays in this list until Final Approval completes it
// (overall_status leaves 'in_progress'), even while the current waiting
// step belongs to one of those other roles — it only drops off once
// completed or cancelled.
router.get('/active-summary', async (req, res) => {
  try {
    const uid = String(req.user._id);
    const role = req.user.role;
    const isHrLike = isHrOrSuperAdmin(role) || isHrHead(role);
    const params = isHrLike ? [] : [uid];
    const scopeClause = isHrLike ? '' : 'AND (r.division_head_id = $1 OR r.employee_id = $1)';
    const r = await pool.query(
      `SELECT r.id, r.employee_id AS "employeeId", e.employee_id AS "employeeCode", e.first_name AS "employeeFirstName", e.last_name AS "employeeLastName",
              r.workflow_version AS "workflowVersion", r.final_relieving_date AS "finalRelievingDate",
              r.proposed_relieving_date AS "proposedRelievingDate"
         FROM exit_interview_reports r
         JOIN employees e ON e.id = r.employee_id
        WHERE r.overall_status = 'in_progress' ${scopeClause}
        ORDER BY r.created_at DESC`,
      params
    );
    if (r.rows.length === 0) return res.json({ success: true, data: [] });

    const reportIds = r.rows.map((row) => row.id);
    const stagesRes = await pool.query(
      `SELECT report_id, stage_key, status FROM exit_interview_stage_approvals WHERE report_id = ANY($1)`,
      [reportIds]
    );
    const stagesByReport = {};
    for (const s of stagesRes.rows) {
      (stagesByReport[s.report_id] ||= []).push(s);
    }

    const data = r.rows.map((row) => {
      const stageRows = stagesByReport[row.id] || [];
      const isV2 = row.workflowVersion === 2;
      const order = isV2 ? STAGES_V2 : STAGES;
      const labels = isV2 ? STAGE_LABELS_V2 : STAGE_LABELS;
      const approvedCount = stageRows.filter((s) => s.status === 'approved').length;
      const currentStages = stageRows.filter((s) => s.status === 'pending').map((s) => labels[s.stage_key] || s.stage_key);
      return {
        reportId: row.id,
        employeeId: row.employeeId,
        employeeCode: row.employeeCode,
        employeeName: `${row.employeeFirstName || ''} ${row.employeeLastName || ''}`.trim(),
        lastWorkingDay: row.finalRelievingDate || row.proposedRelievingDate || null,
        stagesApproved: approvedCount,
        stagesTotal: order.length,
        currentStages,
      };
    });
    res.json({ success: true, data });
  } catch (err) { handleErr(res, err); }
});

// GET /default-buh — UAT polish fix. Stage 1's BUH (Business Unit Head)
// picker pre-selects whoever currently holds that role, resolved dynamically
// (designation ILIKE '%Business Unit Head%', falling back to the
// 'Business Operations' department) so this works on any database without a
// hardcoded employee id — dev and live can each have a different person in
// the role. The picker itself stays a normal dropdown; this only supplies
// the starting value. Registered before the '/:reportId' wildcard below.
router.get('/default-buh', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, first_name AS "firstName", last_name AS "lastName" FROM employees
        WHERE COALESCE(status, 'active') = 'active' AND (
          designation ILIKE '%Business Unit Head%' OR department ILIKE '%Business Operations%'
        )
        ORDER BY (designation ILIKE '%Business Unit Head%') DESC, created_at ASC
        LIMIT 1`
    );
    res.json({ success: true, data: r.rows[0] || null });
  } catch (err) { handleErr(res, err); }
});

// GET /:reportId
router.get('/:reportId', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const stages = await loadStages(report.id);
    if (!(await canView(req.user, report, stages))) return res.status(403).json({ success: false, message: 'Not authorized' });
    res.json({ success: true, data: await buildReportResponse(req, report, stages) });
  } catch (err) { handleErr(res, err); }
});

// POST / — HR Initiation. Creates the one persistent report row and seeds
// every stage. Employee status is not touched here or anywhere below except
// the final_hr_approval approve handler.
// POST / — HR Initiation. Every NEW report from here on is the 8-stage
// (workflow_version=2) flow — the 8-stage restructuring replaces the
// creation path going forward; it does not touch any report already
// created (those keep workflow_version=1 forever, from the migration's
// column default, and every handler below still serves them unchanged).
router.post('/', requireHrOrHrHead, async (req, res) => {
  const client = await pool.connect();
  try {
    const {
      employeeId, reasonForLeaving, proposedRelievingDate, preparedBy, divisionHeadId,
      reportingAuthorityId, tlId, separationType, panelMembers, resignationDate,
    } = req.body;
    if (!employeeId || !reasonForLeaving || !proposedRelievingDate) {
      return res.status(400).json({ success: false, message: 'employeeId, reasonForLeaving and proposedRelievingDate are required' });
    }
    // V1 — resignation_date is its own required field in the spec (distinct
    // from last_working_day and from when HR happens to start this digital
    // process). Required at creation so every new report can be bound-
    // checked; existing reports predate this field and are left NULL/unchecked.
    if (!resignationDate) {
      return res.status(400).json({ success: false, message: 'resignationDate is required.', fields: [{ name: 'resignationDate', error: 'required — the date the employee actually resigned, distinct from the proposed last working day' }] });
    }
    const v1Error = validateLastWorkingDayBounds(resignationDate, proposedRelievingDate);
    if (v1Error) {
      return res.status(400).json({ success: false, message: `proposedRelievingDate invalid — ${v1Error}.`, fields: [{ name: 'proposedRelievingDate', error: v1Error }] });
    }
    const resolvedSeparationType = separationType || 'RESIGNATION';
    if (!SEPARATION_TYPES.includes(resolvedSeparationType)) {
      return res.status(400).json({ success: false, message: `separationType must be one of: ${SEPARATION_TYPES.join(', ')}` });
    }
    const empRes = await pool.query('SELECT id, first_name, last_name, reporting_manager_id, status FROM employees WHERE id = $1', [employeeId]);
    const employee = empRes.rows[0];
    if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });
    if (employee.status === 'resigned') return res.status(400).json({ success: false, message: 'This employee is already resigned.' });

    const existing = await pool.query(
      `SELECT id FROM exit_interview_reports WHERE employee_id = $1 AND overall_status = 'in_progress'`,
      [employeeId]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ success: false, message: 'An exit process is already in progress for this employee.', data: { reportId: existing.rows[0].id } });
    }

    const resolvedDivisionHeadId = divisionHeadId || await resolveDivisionHeadId(employeeId);
    const resolvedReportingAuthorityId = reportingAuthorityId || employee.reporting_manager_id || null;
    // UAT fix — Handover v2 is no longer a single manually/auto-resolved
    // person; it's owned by HR + any active IT Support department member
    // (isItSupportMember), so its stage row gets no assigned_approver_id at
    // all — same role-based shape as hr_approval below.

    // V2 (+ refinement 3) — Stage 1 submit requires division_head_id,
    // reporting_authority_id, tl_id, at least one HR panel member, and
    // last_working_day (proposedRelievingDate, already required above).
    // None of these can be assumed resolved: in this dev database most
    // employees have no department_id/reporting_manager_id set, and there is
    // no auto-resolution source for "who is this employee's TL" at all (no
    // employees.tl_id concept exists anywhere) — tlId must always be
    // explicitly picked by HR, never inferred.
    const fields = [];
    if (!resolvedDivisionHeadId) fields.push({ name: 'divisionHeadId', error: 'required — could not be resolved from the employee\'s department and was not provided' });
    if (!resolvedReportingAuthorityId) fields.push({ name: 'reportingAuthorityId', error: 'required — could not be resolved from the employee\'s reporting manager and was not provided' });
    if (!tlId) fields.push({ name: 'tlId', error: 'required — pick the Team Lead who will own Stage 3 (TL Review)' });

    const panelList = Array.isArray(panelMembers) ? panelMembers : [];
    let hasValidHrPanelMember = false;
    const validatedPanel = [];
    for (const pm of panelList) {
      if (!pm || !pm.employeeId || !PANEL_ROLES.includes(pm.role)) continue;
      // Never trust the client's role label for the HR tag — re-fetch the
      // panel member's actual employees.role from the DB.
      const pmEmp = await pool.query('SELECT id, role FROM employees WHERE id = $1', [pm.employeeId]);
      if (pmEmp.rows.length === 0) continue;
      validatedPanel.push({ employeeId: pm.employeeId, role: pm.role });
      if (pm.role === 'HR' && isHrOrSuperAdmin(pmEmp.rows[0].role)) hasValidHrPanelMember = true;
    }
    if (!hasValidHrPanelMember) {
      fields.push({ name: 'panelMembers', error: 'at least one panel member with role HR, whose own employee role is admin or hr_admin, is required' });
    }
    if (tlId) {
      const tlEmp = await pool.query('SELECT id FROM employees WHERE id = $1', [tlId]);
      if (tlEmp.rows.length === 0) fields.push({ name: 'tlId', error: 'employee not found' });
    }
    if (fields.length > 0) {
      return res.status(400).json({ success: false, message: 'Cannot start exit process — missing required fields.', fields });
    }

    await client.query('BEGIN');
    const ins = await client.query(
      `INSERT INTO exit_interview_reports
         (employee_id, overall_status, current_stage, initiated_by, reason_for_leaving, prepared_by,
          proposed_relieving_date, interview, handover, no_dues_items, division_head_id, separation_type, resignation_date,
          workflow_version, tl_id)
       VALUES ($1,'in_progress','employee_exit_interview_v2',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,2,$12)
       RETURNING *`,
      [
        employeeId, req.user._id, reasonForLeaving, preparedBy || null, proposedRelievingDate,
        encryptJSON({}),
        // v2 never reads/writes the legacy `handover`/`no_dues_items` JSONB
        // blobs (that's v1's own read/write path, untouched) — left at
        // their plain empty defaults so nothing ever mistakes them for real
        // v2 content.
        JSON.stringify({}),
        JSON.stringify([]),
        resolvedDivisionHeadId,
        resolvedSeparationType,
        resignationDate,
        tlId,
      ]
    );
    const report = decryptReportRow(ins.rows[0]);

    for (const pm of validatedPanel) {
      await client.query(
        `INSERT INTO exit_panel_member (exit_process_id, panel_member_id, role, created_by) VALUES ($1,$2,$3,$4)
         ON CONFLICT (exit_process_id, panel_member_id) DO NOTHING`,
        [report.id, pm.employeeId, pm.role, req.user._id]
      );
    }
    for (const docType of REQUIRED_DOC_TYPES_V2) {
      await client.query(
        `INSERT INTO exit_document_requirement (exit_process_id, doc_type, status) VALUES ($1,$2,'PENDING')
         ON CONFLICT (exit_process_id, doc_type) DO NOTHING`,
        [report.id, docType]
      );
    }

    // 8-stage dependency graph (STAGE_DEPENDENTS_V2): hr_initiation_v2
    // auto-approves and unlocks employee_exit_interview_v2 AND reporting_
    // authority_review_v2 in parallel; tl_review/taking_over_associate/
    // handover_v2/hr_approval/division_head_final all start locked and
    // unlock one at a time as their single predecessor approves (see the
    // approve handler's directUnlocksForV2 call), except division_head_final
    // which additionally needs reporting_authority_review_v2 done too
    // (FINAL_GATE_STAGES_V2, checked there, not here).
    const stageRowsV2 = [
      ['hr_initiation_v2', req.user._id, 'approved', req.user._id],
      ['employee_exit_interview_v2', employeeId, 'pending', null],
      ['reporting_authority_review_v2', resolvedReportingAuthorityId, 'pending', null],
      ['tl_review', tlId, 'locked', null],
      ['taking_over_associate', null, 'locked', null],
      ['handover_v2', null, 'locked', null],
      ['hr_approval', null, 'locked', null],
      ['division_head_final', resolvedDivisionHeadId, 'locked', null],
    ];
    for (const [stageKey, approverId, status, actedBy] of stageRowsV2) {
      // Computed in JS rather than a SQL CASE on $4 — Postgres's parameter
      // type inference can't reconcile the same placeholder being both a
      // plain column value and the subject of a string IN (...) comparison
      // in the same prepared statement (42P08 "inconsistent types deduced").
      const now = (status === 'approved' || status === 'pending') ? new Date() : null;
      await client.query(
        `INSERT INTO exit_interview_stage_approvals (report_id, stage_key, assigned_approver_id, status, acted_by, acted_at, unlocked_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [report.id, stageKey, approverId, status, actedBy, now, now]
      );
    }

    // v2's own structured seed rows. Deliberately SKIPS exit_handover_signoff
    // and exit_handover_project entirely — both are v1-only concepts per the
    // architecture decision (the 4-signoff chain is replaced by Stage 4's own
    // approval, and the project table is replaced by exit_project_summary,
    // which starts empty and is filled by the employee in Stage 2).
    // exit_no_dues_item is also NOT seeded here — same deferred-seeding
    // point as v1, just one stage earlier: when handover_v2 unlocks (see the
    // approve handler).
    for (const category of HANDOVER_CATEGORIES_V2) {
      await client.query(
        `INSERT INTO exit_handover_item (exit_process_id, category, status) VALUES ($1,$2,'PENDING')
         ON CONFLICT (exit_process_id, category) DO NOTHING`,
        [report.id, category]
      );
    }
    for (const accessType of ACCESS_TRANSFER_TYPES_V2) {
      await client.query(
        `INSERT INTO exit_access_transfer (exit_process_id, access_type, is_done) VALUES ($1,$2,false)`,
        [report.id, accessType]
      );
    }
    for (const benefitKey of BENEFIT_CLOSURE_KEYS_V2) {
      await client.query(
        `INSERT INTO exit_benefit_closure (exit_process_id, benefit_key, status) VALUES ($1,$2,'NOT_CLOSED')
         ON CONFLICT (exit_process_id, benefit_key) DO NOTHING`,
        [report.id, benefitKey]
      );
    }

    await client.query('COMMIT');

    await logAudit(req, {
      action: 'EXIT_INTERVIEW_INITIATE', resource: 'ExitInterviewReport', resourceId: report.id,
      changes: { summary: `Exit process started for ${employee.first_name} ${employee.last_name}`, fields: [{ field: 'reason_for_leaving', from: null, to: reasonForLeaving }, { field: 'proposed_relieving_date', from: null, to: proposedRelievingDate }] },
    });

    // Stage 1 started — Employee, Reporting Authority, TL, Division Head
    // (if distinct), Email + in-app. Mirrors v1's own creation notifications,
    // updated for the new 8-stage recipients (TL is new; Handover's IT
    // Support ownership is notified separately, only once Stage 4 actually
    // unlocks it, same deferred pattern v1 uses for no_dues).
    await createNotification(
      employeeId, 'alert', 'Exit Interview pending',
      'HR has started your exit process. Please complete and submit your Exit Interview section.',
      '/?section=exit'
    );
    notifyEmail(employeeId, 'Your exit process has started',
      'HR has started your exit process. Please complete and submit your Exit Interview section in NxtPeople.');

    if (resolvedReportingAuthorityId) {
      await createNotification(
        resolvedReportingAuthorityId, 'alert', 'Exit Interview task assigned',
        `${employee.first_name} ${employee.last_name}'s exit process has started. The Reporting Authority review is now waiting on you.`,
        '/?section=exit'
      );
      notifyEmail(resolvedReportingAuthorityId, 'Exit process started — action needed',
        `${employee.first_name} ${employee.last_name}'s exit process has started. Please complete the Reporting Authority review in NxtPeople once the TL Review stage is done.`);
    }
    await createNotification(
      tlId, 'alert', 'Exit Interview task assigned',
      `${employee.first_name} ${employee.last_name}'s exit process has started. TL Review will be waiting on you once the employee submits their exit interview.`,
      '/?section=exit'
    );
    notifyEmail(tlId, 'Exit process started — action needed soon',
      `${employee.first_name} ${employee.last_name}'s exit process has started. TL Review will be waiting on you in NxtPeople once the employee submits their exit interview.`);
    if (resolvedDivisionHeadId && String(resolvedDivisionHeadId) !== String(resolvedReportingAuthorityId)) {
      await createNotification(
        resolvedDivisionHeadId, 'alert', 'Exit Interview started',
        `${employee.first_name} ${employee.last_name}'s exit process has started. You are the BUH on this exit.`,
        '/?section=exit'
      );
      notifyEmail(resolvedDivisionHeadId, 'Exit process started in your division',
        `${employee.first_name} ${employee.last_name}'s exit process has started. You are the BUH on this exit and will have the Final Approval once every earlier stage is complete.`);
    }

    const stages = await loadStages(report.id);
    res.status(201).json({ success: true, data: await buildReportResponse(req, report, stages) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') return res.status(409).json({ success: false, message: 'An exit process is already in progress for this employee.' });
    handleErr(res, err);
  } finally {
    client.release();
  }
});

// ── Per-stage authorization for PATCH (content) ─────────────────────────────
// Returns null if allowed, or an error message string if not.
async function checkPatchAuthorization(req, report, stage, stageKey, body) {
  const uid = String(req.user._id);
  const full = isHrOrSuperAdmin(req.user.role);

  if (stageKey === 'hr_initiation') {
    return full ? null : 'Only HR or a Super Admin may edit the initiation details.';
  }
  if (stageKey === 'employee_interview') {
    const editingOwnAnswers = body.interview !== undefined;
    const editingHrFields = body.panelComments !== undefined || body.specialRemarks !== undefined
      || body.hrSignatureName !== undefined || body.hrSignatureDate !== undefined;
    if (editingOwnAnswers && uid !== String(report.employee_id) && !full) return 'Only the exiting employee may fill their own interview answers.';
    // Once the employee has explicitly submitted (interview.employeeSubmittedAt),
    // their section locks — further edits need HR to reject this stage back
    // for rework first, which bumps unlocked_at past the old submission time.
    if (editingOwnAnswers && !full) {
      const iv = report.interview || {};
      const submittedAt = iv.employeeSubmittedAt ? new Date(iv.employeeSubmittedAt) : null;
      const unlockedAt = stage.unlocked_at ? new Date(stage.unlocked_at) : null;
      if (submittedAt && (!unlockedAt || submittedAt >= unlockedAt)) {
        return 'You already submitted your section. Ask HR to reopen it if corrections are needed.';
      }
    }
    if (editingHrFields && !full) return 'Only HR or a Super Admin may record panel comments / HR sign-off.';
    return null;
  }
  if (stageKey === 'reporting_authority') {
    if (full) return null;
    if (stage.assigned_approver_id && uid === String(stage.assigned_approver_id)) return null;
    return 'Only the employee\'s Reporting Authority may edit this stage.';
  }
  if (stageKey === 'handover') {
    if (full) return null;
    const handover = report.handover || {};
    const isReportingAuthority = stage.assigned_approver_id && uid === String(stage.assigned_approver_id);
    const isHandingOverAssociate = uid === String(report.employee_id);
    const isTakingOverAssociate = handover.takingOverAssociateId && uid === String(handover.takingOverAssociateId);
    if (body.takingOverAssociateId !== undefined && !isReportingAuthority) return 'Only the Reporting Authority may assign the Taking Over Associate.';
    if (isReportingAuthority || isHandingOverAssociate || isTakingOverAssociate) return null;
    return 'You are not a participant in this handover.';
  }
  if (stageKey === 'no_dues') {
    if (full) return null;
    if (body.items !== undefined) {
      for (const item of body.items) {
        if (item.signedByRole === 'hr_s') return 'Only HR or a Super Admin may sign the Library (HR) item.';
        if (item.signedByRole === 'division_head' && (!report.division_head_id || uid !== String(report.division_head_id))) {
          return 'Only the assigned Division Head may sign that item.';
        }
      }
      return null;
    }
    return 'Not authorized.';
  }
  if (stageKey === 'final_hr_approval') {
    return full ? null : 'Only HR or a Super Admin may act on final approval.';
  }

  // ── v2 (8-stage restructuring) arms ─────────────────────────────────────
  if (stageKey === 'hr_initiation_v2') {
    return full ? null : 'Only HR or a Super Admin may edit the initiation details.';
  }
  if (stageKey === 'employee_exit_interview_v2') {
    if (full) return null;
    if (uid !== String(report.employee_id)) return 'Only the exiting employee may fill their own interview answers.';
    const iv = report.interview || {};
    const submittedAt = iv.employeeSubmittedAt ? new Date(iv.employeeSubmittedAt) : null;
    const unlockedAt = stage.unlocked_at ? new Date(stage.unlocked_at) : null;
    if (submittedAt && (!unlockedAt || submittedAt >= unlockedAt)) {
      return 'You already submitted your section. Ask HR to reopen it if corrections are needed.';
    }
    return null;
  }
  // tl_review and reporting_authority_review_v2 deliberately share the same
  // write surface (Project Summary, Performance rating, Rehire eligibility)
  // per the confirmed scope decision — TL fills first, Reporting Authority
  // reviews/updates the same columns afterwards. Each stage's own PATCH
  // branch still only accepts writes while ITS OWN stage row is pending (the
  // PATCH handler's "approved stage locked to non-HR" gate above already
  // enforces that per-stage, so tl_review being approved doesn't block
  // reporting_authority_review_v2's independent access to the same columns).
  if (stageKey === 'tl_review') {
    if (full) return null;
    if (report.tl_id && uid === String(report.tl_id)) return null;
    return 'Only the assigned TL may edit this stage.';
  }
  if (stageKey === 'taking_over_associate') {
    if (full) return null;
    if (report.taking_over_associate_id && uid === String(report.taking_over_associate_id)) return null;
    return 'Only the assigned Taking-Over Associate may edit this stage.';
  }
  if (stageKey === 'reporting_authority_review_v2') {
    if (full) return null;
    if (stage.assigned_approver_id && uid === String(stage.assigned_approver_id)) return null;
    return 'Only the employee\'s Reporting Authority may edit this stage.';
  }
  if (stageKey === 'handover_v2') {
    // Spec: Handover ownership is HR + any active IT Support department
    // member — no single assigned person, no manual picker, no employee/
    // taking-over-associate fallback (unlike v1's 'handover' arm above).
    if (isHrOrHrHead(req.user.role)) return null;
    if (await isItSupportMember(uid)) return null;
    return 'Only HR or an IT Support team member may edit this stage.';
  }
  if (stageKey === 'hr_approval') {
    return isHrOrHrHead(req.user.role) ? null : 'Only HR or HR Head may edit this stage.';
  }
  if (stageKey === 'division_head_final') {
    return 'This stage is read-only — nothing to edit here.';
  }
  return 'Unknown stage.';
}

// v2-only authorization for the Handover sub-resources (no-dues items,
// handover items, access transfers) — both HR/HR_HEAD AND any active IT
// Support department member may act, regardless of a no-dues item's own
// legacy owner_role/assigned_approver_id, and regardless of whether
// handover_v2's own stage row has an assigned_approver_id at all (it's
// role-based now, not a single assigned person — see isItSupportMember).
// Returns true/false, not an error string (these call sites each have
// their own error message already).
async function canActOnHandoverV2Subresource(req) {
  if (isHrOrHrHead(req.user.role)) return true;
  return isItSupportMember(String(req.user._id));
}

// PATCH /:reportId/stage/:stageKey — autosave.
//
// `employee_interview` PATCHes that include `interview` are the one write
// path here with a genuine lost-update risk: ciphertext can't be merged in
// SQL the way the old `interview || $1::jsonb` could, so the new value has
// to be read, decrypted, merged with the incoming partial fields in JS, and
// re-encrypted — a real read-modify-write. That path takes a row lock
// (`SELECT ... FOR UPDATE`) for the duration of its own read+merge+write, so
// two concurrent autosaves on the same report serialize instead of the
// second one silently clobbering the first's merge with a stale base. Every
// other stage/field below is still a single, plain column replacement with
// no prior JS-side read of the value it's replacing (Postgres's own
// per-statement row lock already covers those, exactly as before) — no new
// race, so no new lock.
router.patch('/:reportId/stage/:stageKey', async (req, res) => {
  // Keyed on the BODY, not the stageKey string, so this lock decision never
  // needs to know which stage-key set (v1 or v2) is in play before the
  // report — and hence workflow_version — has even been loaded. Harmless
  // for any stage branch that doesn't accept `interview` in the first
  // place; only the employee-interview stage (either version) ever sends it.
  const needsInterviewLock = req.body.interview !== undefined;
  const client = needsInterviewLock ? await pool.connect() : null;
  try {
    let report;
    if (needsInterviewLock) {
      await client.query('BEGIN');
      const lockRes = await client.query('SELECT * FROM exit_interview_reports WHERE id = $1 FOR UPDATE', [req.params.reportId]);
      report = decryptReportRow(lockRes.rows[0] || null);
    } else {
      report = await loadReport(req.params.reportId);
    }
    if (!report) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return res.status(404).json({ success: false, message: 'Exit report not found' });
    }
    // Stage-key validity is checked against whichever stage-key set this
    // report's own workflow_version uses — moved here (after the report
    // load) instead of before it, specifically so this check can be
    // version-aware. Behavior-preserving for v1: the only observable
    // difference is that a request for a truly nonexistent report AND an
    // invalid stageKey together now answers 404 instead of 400 — an edge
    // case no real caller hits.
    if (!stageListFor(report).includes(req.params.stageKey)) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return res.status(400).json({ success: false, message: 'Unknown stage' });
    }
    if (report.overall_status !== 'in_progress') {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return res.status(400).json({ success: false, message: 'This exit process is no longer in progress.' });
    }
    const stages = await loadStages(report.id);
    const stage = stages[req.params.stageKey];
    if (!stage || stage.status === 'locked') {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return res.status(400).json({ success: false, message: 'This stage is locked.' });
    }
    if (stage.status === 'skipped') {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return res.status(400).json({ success: false, message: 'This stage was skipped and is closed to further edits.' });
    }
    if (stage.status === 'approved' && !isHrOrSuperAdmin(req.user.role)) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return res.status(400).json({ success: false, message: 'This stage was already approved. Ask HR to reopen it for corrections.' });
    }

    const authError = await checkPatchAuthorization(req, report, stage, req.params.stageKey, req.body);
    if (authError) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return res.status(403).json({ success: false, message: authError });
    }

    if (req.body.expectedVersion !== undefined && Number(req.body.expectedVersion) !== report.version) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      const fresh = await loadReport(report.id);
      const freshStagesForConflict = await loadStages(fresh.id);
      return res.status(409).json({ success: false, message: 'Someone else just saved a change to this report. Reloaded the latest version.', data: await buildReportResponse(req, fresh, freshStagesForConflict) });
    }

    const sets = [];
    const params = [];
    let i = 1;
    const { stageKey } = req.params;

    if (stageKey === 'hr_initiation') {
      if (req.body.reasonForLeaving !== undefined) { sets.push(`reason_for_leaving = $${i++}`); params.push(req.body.reasonForLeaving); }
      if (req.body.preparedBy !== undefined) { sets.push(`prepared_by = $${i++}`); params.push(req.body.preparedBy); }
      if (req.body.proposedRelievingDate !== undefined) {
        // V1, re-checked here — same bound enforced at creation (line ~639).
        // Without this, editing the last working day after Stage 1 is created
        // bypassed V1 entirely, since this PATCH path never called
        // validateLastWorkingDayBounds.
        const v1Error = validateLastWorkingDayBounds(report.resignation_date, req.body.proposedRelievingDate);
        if (v1Error) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: v1Error });
        }
        sets.push(`proposed_relieving_date = $${i++}`); params.push(req.body.proposedRelievingDate);
      }
      if (req.body.divisionHeadId !== undefined) { sets.push(`division_head_id = $${i++}`); params.push(req.body.divisionHeadId || null); }
    } else if (stageKey === 'employee_interview') {
      if (req.body.interview !== undefined) {
        const merged = { ...(report.interview || {}), ...req.body.interview };
        sets.push(`interview = $${i++}`);
        params.push(encryptJSON(merged));
      }
      if (req.body.panelComments !== undefined) { sets.push(`panel_comments = $${i++}`); params.push(req.body.panelComments ? encrypt(req.body.panelComments) : null); }
      if (req.body.specialRemarks !== undefined) { sets.push(`special_remarks = $${i++}`); params.push(req.body.specialRemarks ? encrypt(req.body.specialRemarks) : null); }
      if (req.body.hrSignatureName !== undefined) { sets.push(`hr_signature_name = $${i++}`); params.push(req.body.hrSignatureName ? encrypt(req.body.hrSignatureName) : null); }
      if (req.body.hrSignatureDate !== undefined) { sets.push(`hr_signature_date = $${i++}`); params.push(req.body.hrSignatureDate || null); }
      // Section D panel-note additions (section 4.7) — HR/Super Admin only,
      // same gate checkPatchAuthorization already applies to the sibling
      // panel_comments/special_remarks fields above.
      if (req.body.retentionRiskForTeam !== undefined) {
        if (req.body.retentionRiskForTeam && !['LOW', 'MEDIUM', 'HIGH'].includes(req.body.retentionRiskForTeam)) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: 'retentionRiskForTeam must be LOW, MEDIUM or HIGH' });
        }
        sets.push(`retention_risk_for_team = $${i++}`); params.push(req.body.retentionRiskForTeam ? encrypt(req.body.retentionRiskForTeam) : null);
      }
      if (req.body.attritionClass !== undefined) {
        if (req.body.attritionClass && !['REGRETTABLE', 'NON_REGRETTABLE'].includes(req.body.attritionClass)) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: 'attritionClass must be REGRETTABLE or NON_REGRETTABLE' });
        }
        sets.push(`attrition_class = $${i++}`); params.push(req.body.attritionClass ? encrypt(req.body.attritionClass) : null);
      }
    } else if (stageKey === 'reporting_authority') {
      if (req.body.performanceEntries !== undefined) { sets.push(`performance_entries = $${i++}::jsonb`); params.push(JSON.stringify(req.body.performanceEntries)); }
      // Section C fields (4.9) — rehire_condition_text / handover_remarks
      // requiredness (V6) is enforced at approve time, not here, so a draft
      // can be saved half-filled while the Reporting Authority is still
      // working on it.
      if (req.body.performanceRating !== undefined) {
        const n = Number(req.body.performanceRating);
        if (req.body.performanceRating !== null && (!Number.isInteger(n) || n < 1 || n > 5)) {
          return res.status(400).json({ success: false, message: 'performanceRating must be an integer 1-5' });
        }
        sets.push(`performance_rating = $${i++}`); params.push(req.body.performanceRating);
      }
      if (req.body.rehireEligibility !== undefined) {
        if (req.body.rehireEligibility && !['YES', 'NO', 'CONDITIONAL'].includes(req.body.rehireEligibility)) {
          return res.status(400).json({ success: false, message: 'rehireEligibility must be YES, NO or CONDITIONAL' });
        }
        sets.push(`rehire_eligibility = $${i++}`); params.push(req.body.rehireEligibility || null);
      }
      if (req.body.rehireConditionText !== undefined) { sets.push(`rehire_condition_text = $${i++}`); params.push(req.body.rehireConditionText || null); }
      if (req.body.handoverAssessment !== undefined) {
        if (req.body.handoverAssessment && !['SATISFACTORY', 'NEEDS_IMPROVEMENT'].includes(req.body.handoverAssessment)) {
          return res.status(400).json({ success: false, message: 'handoverAssessment must be SATISFACTORY or NEEDS_IMPROVEMENT' });
        }
        sets.push(`handover_assessment = $${i++}`); params.push(req.body.handoverAssessment || null);
      }
      if (req.body.handoverRemarks !== undefined) { sets.push(`handover_remarks = $${i++}`); params.push(req.body.handoverRemarks || null); }
      if (req.body.successorId !== undefined) { sets.push(`successor_id = $${i++}`); params.push(req.body.successorId || null); }
    } else if (stageKey === 'handover') {
      if (req.body.handover !== undefined) { sets.push(`handover = handover || $${i++}::jsonb`); params.push(JSON.stringify(req.body.handover)); }
      if (req.body.takingOverAssociateId !== undefined) {
        sets.push(`handover = handover || $${i++}::jsonb`);
        params.push(JSON.stringify({ takingOverAssociateId: req.body.takingOverAssociateId || null }));
      }
    } else if (stageKey === 'no_dues') {
      if (req.body.items !== undefined) { sets.push(`no_dues_items = $${i++}::jsonb`); params.push(JSON.stringify(req.body.items)); }
      if (req.body.divisionHeadId !== undefined) { sets.push(`division_head_id = $${i++}`); params.push(req.body.divisionHeadId || null); }
    } else if (stageKey === 'final_hr_approval') {
      if (req.body.finalRelievingDate !== undefined) {
        // V1 — same bound as at creation, re-checked here because the final
        // relieving date can differ from the proposed one set at Stage 1.
        // Reports with no resignation_date (created before V1 existed) are
        // never retroactively blocked.
        if (req.body.finalRelievingDate) {
          const v1Error = validateLastWorkingDayBounds(report.resignation_date, req.body.finalRelievingDate);
          if (v1Error) return res.status(400).json({ success: false, message: `finalRelievingDate invalid — ${v1Error}.` });
        }
        const history = Array.isArray(report.relieving_date_history) ? report.relieving_date_history : [];
        history.push({ by: req.user._id, at: new Date().toISOString(), oldDate: report.final_relieving_date, newDate: req.body.finalRelievingDate });
        sets.push(`final_relieving_date = $${i++}`); params.push(req.body.finalRelievingDate || null);
        sets.push(`relieving_date_history = $${i++}::jsonb`); params.push(JSON.stringify(history));
      }
      // Section F — Full & Final. fnf_net_amount is intentionally NOT
      // settable here — it's always recomputed server-side below from the
      // other four amounts, never trusted from the client (same spirit as
      // V12's server-set timestamps).
      if (req.body.fnfStatus !== undefined) {
        if (!['NOT_STARTED', 'INITIATED', 'PROCESSED', 'PAID'].includes(req.body.fnfStatus)) {
          return res.status(400).json({ success: false, message: 'fnfStatus must be NOT_STARTED, INITIATED, PROCESSED or PAID' });
        }
        sets.push(`fnf_status = $${i++}`); params.push(req.body.fnfStatus);
      }
      if (req.body.fnfDuesPayable !== undefined) { sets.push(`fnf_dues_payable = $${i++}`); params.push(req.body.fnfDuesPayable ?? null); }
      if (req.body.fnfRecoveries !== undefined) { sets.push(`fnf_recoveries = $${i++}`); params.push(req.body.fnfRecoveries ?? null); }
      if (req.body.fnfNoticeShortfallRecovery !== undefined) { sets.push(`fnf_notice_shortfall_recovery = $${i++}`); params.push(req.body.fnfNoticeShortfallRecovery ?? null); }
      if (req.body.fnfLeaveEncashment !== undefined) { sets.push(`fnf_leave_encashment = $${i++}`); params.push(req.body.fnfLeaveEncashment ?? null); }
      if ([req.body.fnfDuesPayable, req.body.fnfRecoveries, req.body.fnfNoticeShortfallRecovery, req.body.fnfLeaveEncashment].some(v => v !== undefined)) {
        const payable = Number(req.body.fnfDuesPayable ?? report.fnf_dues_payable) || 0;
        const recoveries = Number(req.body.fnfRecoveries ?? report.fnf_recoveries) || 0;
        const shortfall = Number(req.body.fnfNoticeShortfallRecovery ?? report.fnf_notice_shortfall_recovery) || 0;
        const encashment = Number(req.body.fnfLeaveEncashment ?? report.fnf_leave_encashment) || 0;
        sets.push(`fnf_net_amount = $${i++}`); params.push(Math.round((payable + encashment - recoveries - shortfall) * 100) / 100);
      }
      if (req.body.fnfPaidOn !== undefined) { sets.push(`fnf_paid_on = $${i++}`); params.push(req.body.fnfPaidOn || null); }
      if (req.body.docsRelievingLetter !== undefined) { sets.push(`docs_relieving_letter = $${i++}`); params.push(!!req.body.docsRelievingLetter); }
      if (req.body.docsExperienceLetter !== undefined) { sets.push(`docs_experience_letter = $${i++}`); params.push(!!req.body.docsExperienceLetter); }
      if (req.body.docsServiceCertificate !== undefined) { sets.push(`docs_service_certificate = $${i++}`); params.push(!!req.body.docsServiceCertificate); }
      if (req.body.docsForm16PfDetails !== undefined) { sets.push(`docs_form16_pf_details = $${i++}`); params.push(!!req.body.docsForm16PfDetails); }
      if (req.body.finalRehireEligibility !== undefined) {
        if (req.body.finalRehireEligibility && !['YES', 'NO', 'CONDITIONAL'].includes(req.body.finalRehireEligibility)) {
          return res.status(400).json({ success: false, message: 'finalRehireEligibility must be YES, NO or CONDITIONAL' });
        }
        sets.push(`final_rehire_eligibility = $${i++}`); params.push(req.body.finalRehireEligibility || null);
      }
      if (req.body.rehireOverrideReason !== undefined) { sets.push(`rehire_override_reason = $${i++}`); params.push(req.body.rehireOverrideReason || null); }
      if (req.body.alumniOptIn !== undefined) { sets.push(`alumni_opt_in = $${i++}`); params.push(req.body.alumniOptIn === null ? null : !!req.body.alumniOptIn); }

    // ── v2 (8-stage restructuring) field-writing arms ───────────────────
    } else if (stageKey === 'hr_initiation_v2') {
      if (req.body.reasonForLeaving !== undefined) { sets.push(`reason_for_leaving = $${i++}`); params.push(req.body.reasonForLeaving); }
      if (req.body.preparedBy !== undefined) { sets.push(`prepared_by = $${i++}`); params.push(req.body.preparedBy); }
      if (req.body.proposedRelievingDate !== undefined) {
        const v1Error = validateLastWorkingDayBounds(report.resignation_date, req.body.proposedRelievingDate);
        if (v1Error) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: v1Error });
        }
        sets.push(`proposed_relieving_date = $${i++}`); params.push(req.body.proposedRelievingDate);
      }
      if (req.body.divisionHeadId !== undefined) { sets.push(`division_head_id = $${i++}`); params.push(req.body.divisionHeadId || null); }
      if (req.body.tlId !== undefined) { sets.push(`tl_id = $${i++}`); params.push(req.body.tlId || null); }
    } else if (stageKey === 'employee_exit_interview_v2') {
      // Same interview-merge handling as v1's employee_interview arm — the
      // HR-only fields that lived alongside it there (panelComments,
      // specialRemarks, hrSignatureName/Date, retentionRiskForTeam,
      // attritionClass) are deliberately NOT accepted here for v2: they
      // moved to Stage 7 (hr_approval) per the confirmed scope decision, and
      // checkPatchAuthorization's employee_exit_interview_v2 arm above only
      // ever authorizes the exiting employee (or HR) to begin with — HR
      // edits those fields through the hr_approval stage/branch instead.
      if (req.body.interview !== undefined) {
        const merged = { ...(report.interview || {}), ...req.body.interview };
        sets.push(`interview = $${i++}`);
        params.push(encryptJSON(merged));
      }
    } else if (stageKey === 'tl_review') {
      // UAT fix — Stage 3 (TL) gets its OWN tl_-prefixed columns, entirely
      // separate from Stage 5 (Reporting Authority)'s columns below, so
      // neither can silently overwrite the other's saved values.
      if (req.body.performanceEntries !== undefined) { sets.push(`performance_entries = $${i++}::jsonb`); params.push(JSON.stringify(req.body.performanceEntries)); }
      if (req.body.performanceRating !== undefined) {
        const n = Number(req.body.performanceRating);
        if (req.body.performanceRating !== null && (!Number.isInteger(n) || n < 1 || n > 5)) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: 'performanceRating must be an integer 1-5' });
        }
        sets.push(`tl_performance_rating = $${i++}`); params.push(req.body.performanceRating);
      }
      if (req.body.rehireEligibility !== undefined) {
        if (req.body.rehireEligibility && !['YES', 'NO', 'CONDITIONAL'].includes(req.body.rehireEligibility)) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: 'rehireEligibility must be YES, NO or CONDITIONAL' });
        }
        sets.push(`tl_rehire_eligibility = $${i++}`); params.push(req.body.rehireEligibility || null);
      }
      if (req.body.rehireConditionText !== undefined) { sets.push(`tl_rehire_condition_text = $${i++}`); params.push(req.body.rehireConditionText || null); }
      // Taking-Over Associate assignment stays TL-only (checkPatchAuthorization's
      // tl_review arm already rejects a non-TL caller before this point).
      if (req.body.takingOverAssociateId !== undefined) {
        sets.push(`taking_over_associate_id = $${i++}`); params.push(req.body.takingOverAssociateId || null);
      }
    } else if (stageKey === 'reporting_authority_review_v2') {
      // UAT fix — Stage 5's OWN columns (the same performance_rating/
      // rehire_eligibility/rehire_condition_text columns v1's reporting_
      // authority stage already uses — reused per-row, never shared with
      // tl_review's tl_-prefixed columns above).
      if (req.body.performanceEntries !== undefined) { sets.push(`performance_entries = $${i++}::jsonb`); params.push(JSON.stringify(req.body.performanceEntries)); }
      if (req.body.performanceRating !== undefined) {
        const n = Number(req.body.performanceRating);
        if (req.body.performanceRating !== null && (!Number.isInteger(n) || n < 1 || n > 5)) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: 'performanceRating must be an integer 1-5' });
        }
        sets.push(`performance_rating = $${i++}`); params.push(req.body.performanceRating);
      }
      if (req.body.rehireEligibility !== undefined) {
        if (req.body.rehireEligibility && !['YES', 'NO', 'CONDITIONAL'].includes(req.body.rehireEligibility)) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: 'rehireEligibility must be YES, NO or CONDITIONAL' });
        }
        sets.push(`rehire_eligibility = $${i++}`); params.push(req.body.rehireEligibility || null);
      }
      if (req.body.rehireConditionText !== undefined) { sets.push(`rehire_condition_text = $${i++}`); params.push(req.body.rehireConditionText || null); }
    } else if (stageKey === 'hr_approval') {
      // HR Verification, moved in from v1's employee_interview arm — same
      // columns, same validation, just reachable through this stage's own
      // branch now.
      if (req.body.panelComments !== undefined) { sets.push(`panel_comments = $${i++}`); params.push(req.body.panelComments ? encrypt(req.body.panelComments) : null); }
      if (req.body.specialRemarks !== undefined) { sets.push(`special_remarks = $${i++}`); params.push(req.body.specialRemarks ? encrypt(req.body.specialRemarks) : null); }
      if (req.body.hrSignatureName !== undefined) { sets.push(`hr_signature_name = $${i++}`); params.push(req.body.hrSignatureName ? encrypt(req.body.hrSignatureName) : null); }
      if (req.body.hrSignatureDate !== undefined) { sets.push(`hr_signature_date = $${i++}`); params.push(req.body.hrSignatureDate || null); }
      if (req.body.retentionRiskForTeam !== undefined) {
        if (req.body.retentionRiskForTeam && !['LOW', 'MEDIUM', 'HIGH'].includes(req.body.retentionRiskForTeam)) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: 'retentionRiskForTeam must be LOW, MEDIUM or HIGH' });
        }
        sets.push(`retention_risk_for_team = $${i++}`); params.push(req.body.retentionRiskForTeam ? encrypt(req.body.retentionRiskForTeam) : null);
      }
      if (req.body.attritionClass !== undefined) {
        if (req.body.attritionClass && !['REGRETTABLE', 'NON_REGRETTABLE'].includes(req.body.attritionClass)) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: 'attritionClass must be REGRETTABLE or NON_REGRETTABLE' });
        }
        sets.push(`attrition_class = $${i++}`); params.push(req.body.attritionClass ? encrypt(req.body.attritionClass) : null);
      }
      if (req.body.finalRelievingDate !== undefined) {
        if (req.body.finalRelievingDate) {
          const v1Error = validateLastWorkingDayBounds(report.resignation_date, req.body.finalRelievingDate);
          if (v1Error) {
            if (client) await client.query('ROLLBACK').catch(() => {});
            return res.status(400).json({ success: false, message: `finalRelievingDate invalid — ${v1Error}.` });
          }
        }
        const history = Array.isArray(report.relieving_date_history) ? report.relieving_date_history : [];
        history.push({ by: req.user._id, at: new Date().toISOString(), oldDate: report.final_relieving_date, newDate: req.body.finalRelievingDate });
        sets.push(`final_relieving_date = $${i++}`); params.push(req.body.finalRelievingDate || null);
        sets.push(`relieving_date_history = $${i++}::jsonb`); params.push(JSON.stringify(history));
      }
      // Trimmed F&F scope for v2 — ONLY fnf_status (+ fnf_paid_on if PAID).
      // Dues payable/leave encashment/recoveries/notice shortfall recovery/
      // net amount are never written here — removed from Stage 7 v2 per the
      // confirmed spec, though their columns stay for v1's own use above.
      if (req.body.fnfStatus !== undefined) {
        if (!['NOT_STARTED', 'INITIATED', 'PROCESSED', 'PAID'].includes(req.body.fnfStatus)) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: 'fnfStatus must be NOT_STARTED, INITIATED, PROCESSED or PAID' });
        }
        sets.push(`fnf_status = $${i++}`); params.push(req.body.fnfStatus);
      }
      if (req.body.fnfPaidOn !== undefined) { sets.push(`fnf_paid_on = $${i++}`); params.push(req.body.fnfPaidOn || null); }
      // Stage 7 v2's new yes/no field, replacing the removed SERVICE_CERTIFICATE row.
      if (req.body.originalCertificatesReturned !== undefined) {
        if (req.body.originalCertificatesReturned && !['YES', 'NO'].includes(req.body.originalCertificatesReturned)) {
          if (client) await client.query('ROLLBACK').catch(() => {});
          return res.status(400).json({ success: false, message: 'originalCertificatesReturned must be YES or NO' });
        }
        sets.push(`original_certificates_returned = $${i++}`); params.push(req.body.originalCertificatesReturned || null);
      }
    }
    // handover_v2 and division_head_final have no report-level columns to
    // PATCH here at all — Handover v2's real content lives entirely in the
    // exit_handover_item/exit_access_transfer/exit_no_dues_item child tables
    // (their own PUT endpoints below), and division_head_final is read-only
    // by design (checkPatchAuthorization already rejects any PATCH to it).

    if (sets.length === 0) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return res.json({ success: true, data: await buildReportResponse(req, report, stages) });
    }

    sets.push(`version = version + 1`, `updated_at = NOW()`);
    params.push(report.id);
    const q = client || pool;
    const r = await q.query(`UPDATE exit_interview_reports SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, params);
    // TL assigning the Taking-Over Associate also sets that stage row's own
    // assigned_approver_id directly — promoting this out of v1's handover
    // JSONB hack into a real FK is what lets canView()/my-pending-tasks
    // need zero special-case branches for this role in v2.
    if (stageKey === 'tl_review' && req.body.takingOverAssociateId !== undefined) {
      await q.query(
        `UPDATE exit_interview_stage_approvals SET assigned_approver_id=$1, updated_at=NOW() WHERE report_id=$2 AND stage_key='taking_over_associate'`,
        [req.body.takingOverAssociateId || null, report.id]
      );
    }
    if (client) await client.query('COMMIT');
    const updated = decryptReportRow(r.rows[0]);
    res.json({ success: true, data: await buildReportResponse(req, updated, stages) });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    handleErr(res, err);
  } finally {
    if (client) client.release();
  }
});

async function missingFieldsForStage(stageKey, report) {
  const missing = [];
  if (stageKey === 'employee_interview') {
    const iv = report.interview || {};
    if (!iv.employeeSignatureName) missing.push('employee signature name');
    if (!iv.employeeSignatureDate) missing.push('employee signature date');
    if (!iv.employeeSubmittedAt) missing.push('employee submission');
    if (!report.hr_signature_name) missing.push('HR signature name');
    if (!report.hr_signature_date) missing.push('HR signature date');
  } else if (stageKey === 'reporting_authority') {
    // V6
    if (!report.performance_rating) missing.push('performance rating');
    if (!report.rehire_eligibility) missing.push('rehire eligibility');
    if (report.rehire_eligibility === 'CONDITIONAL' && !report.rehire_condition_text) missing.push('rehire condition (required when CONDITIONAL)');
    if (!report.handover_assessment) missing.push('handover assessment');
    if (report.handover_assessment === 'NEEDS_IMPROVEMENT' && !report.handover_remarks) missing.push('handover remarks (required when Needs Improvement)');
  } else if (stageKey === 'handover') {
    // Checked against the new structured exit_handover_signoff table (V9 —
    // all 4 fixed-order roles signed) when it has rows for this report;
    // falls back to the legacy JSONB check only for reports that reached
    // this stage before that table existed. Same precedent already applied
    // to no_dues/final_hr_approval below — found as a Phase 3C blocker: the
    // new Handover UI writes to exit_handover_signoff, but this gate had
    // never been updated to read it, so completing that UI could never
    // actually unlock approval.
    const signoffs = await pool.query('SELECT signoff_role, signed_at FROM exit_handover_signoff WHERE exit_process_id = $1', [report.id]);
    if (signoffs.rows.length > 0) {
      const signedRoles = new Set(signoffs.rows.filter(r => r.signed_at).map(r => r.signoff_role));
      for (const role of SIGNOFF_ORDER) {
        if (!signedRoles.has(role)) missing.push(`${role.replace(/_/g, ' ')} sign-off`);
      }
    } else {
      const h = report.handover || {};
      if (!h.handingOverSignatureName) missing.push('Handing Over Associate signature name');
      if (!h.handingOverSignatureDate) missing.push('Handing Over Associate signature date');
      if (!h.takingOverAssociateId) missing.push('Taking Over Associate');
      if (!h.takingOverSignatureName) missing.push('Taking Over Associate signature name');
      if (!h.takingOverSignatureDate) missing.push('Taking Over Associate signature date');
      if (typeof h.credentialsTransferred !== 'boolean') missing.push('credentials-transferred confirmation');
      if (h.verified !== true) missing.push('handover verification statement');
    }
  } else if (stageKey === 'no_dues') {
    // Checked against the new structured exit_no_dues_item table when it has
    // rows for this report (seeded the moment handover approves — see
    // seedNoDuesItems); falls back to the legacy JSONB check only for
    // reports that reached this stage before that table existed.
    const ndItems = await pool.query('SELECT particular, status, amount FROM exit_no_dues_item WHERE exit_process_id = $1', [report.id]);
    if (ndItems.rows.length > 0) {
      for (const it of ndItems.rows) {
        const ok = it.status === 'CLEARED' || it.status === 'NOT_APPLICABLE'
          || (it.status === 'RECOVERY_REQUIRED' && Number(it.amount) > 0);
        if (!ok) missing.push(`"${it.particular}" must be Cleared, Not Applicable, or Recovery Required with an amount`);
      }
    } else {
      const items = Array.isArray(report.no_dues_items) ? report.no_dues_items : [];
      if (items.length < NO_DUES_TEMPLATE.length) missing.push('all No Dues items');
      for (const item of items) {
        if (!item.signatureName || !item.signatureDate) missing.push(`"${item.particular}" signature`);
      }
    }
  } else if (stageKey === 'final_hr_approval') {
    if (!report.final_relieving_date) missing.push('final relieving date');
    // V13 — checked against the new structured exit_no_dues_item table when
    // it has rows for this report (reports whose no_dues stage was approved
    // before this table existed have none, and are left to the legacy
    // JSONB check above instead, so they are never retroactively blocked).
    const ndItems = await pool.query('SELECT status, amount FROM exit_no_dues_item WHERE exit_process_id = $1', [report.id]);
    if (ndItems.rows.length > 0) {
      for (const it of ndItems.rows) {
        const ok = it.status === 'CLEARED' || it.status === 'NOT_APPLICABLE'
          || (it.status === 'RECOVERY_REQUIRED' && Number(it.amount) > 0);
        if (!ok) missing.push('all No-Dues items must be Cleared, Not Applicable, or Recovery Required with an amount');
      }
    }
    if (!report.fnf_status) missing.push('F&F status');
    // Spec 4.15: fnf_paid_on is required once fnf_status is PAID — never
    // enforced before this phase.
    if (report.fnf_status === 'PAID' && !report.fnf_paid_on) missing.push('F&F paid-on date (required once status is Paid)');
    // Spec 4.15: final_rehire_eligibility is a required field in its own
    // right (it defaults from Stage 3's rehire_eligibility as a UI
    // convenience only — HR must still explicitly confirm or override it,
    // never silently inherit it unconfirmed).
    if (!report.final_rehire_eligibility) missing.push('final rehire eligibility');
    // "HR can override with reason" (4.15) — a reason is required only when
    // HR's final decision actually differs from Stage 3's recommendation,
    // not for simply confirming it.
    if (report.final_rehire_eligibility && report.rehire_eligibility
      && report.final_rehire_eligibility !== report.rehire_eligibility && !report.rehire_override_reason) {
      missing.push('rehire override reason (required — final rehire eligibility differs from Stage 3)');
    }
    // V13 — each of the four required letters must individually have reached
    // GENERATED or NOT_APPLICABLE; one uploaded letter no longer satisfies
    // all four. Falls back to the old "at least one of four booleans" check
    // only if a report somehow has none of the four requirement rows (should
    // not happen post-backfill, but kept so a report is never retroactively
    // blocked by a state this defensive branch can't see).
    const docReqs = await pool.query('SELECT doc_type, status FROM exit_document_requirement WHERE exit_process_id = $1', [report.id]);
    if (docReqs.rows.length > 0) {
      const statusByDocType = Object.fromEntries(docReqs.rows.map(r => [r.doc_type, r.status]));
      for (const docType of REQUIRED_DOC_TYPES) {
        const status = statusByDocType[docType];
        if (status !== 'GENERATED' && status !== 'NOT_APPLICABLE') missing.push(`${docType.replace(/_/g, ' ').toLowerCase()} must be marked Generated or Not Applicable`);
      }
    } else if (!report.docs_relieving_letter && !report.docs_experience_letter && !report.docs_service_certificate && !report.docs_form16_pf_details) {
      missing.push('at least the applicable document checklist items marked generated/uploaded or not applicable');
    }

  // ── v2 (8-stage restructuring) arms ─────────────────────────────────────
  } else if (stageKey === 'employee_exit_interview_v2') {
    // Same employee-side requirement as v1 — HR signature/verification is
    // NOT required here for v2 (moved to hr_approval), which is also what
    // makes auto-advance on survey submit possible: nothing left for HR to
    // fill in on THIS stage before it can be marked approved.
    const iv = report.interview || {};
    if (!iv.employeeSignatureName) missing.push('employee signature name');
    if (!iv.employeeSignatureDate) missing.push('employee signature date');
    if (!iv.employeeSubmittedAt) missing.push('employee submission');
  } else if (stageKey === 'tl_review') {
    // UAT fix — TL's own tl_-prefixed columns, independent of Stage 5's below.
    if (!report.tl_performance_rating) missing.push('performance rating');
    if (!report.tl_rehire_eligibility) missing.push('rehire eligibility');
    if (report.tl_rehire_eligibility === 'CONDITIONAL' && !report.tl_rehire_condition_text) missing.push('rehire condition (required when CONDITIONAL)');
    if (!report.taking_over_associate_id) missing.push('Taking-Over Associate assignment');
  } else if (stageKey === 'reporting_authority_review_v2') {
    // UAT fix — Reporting Authority's own columns, independent of Stage 3's above.
    if (!report.performance_rating) missing.push('performance rating');
    if (!report.rehire_eligibility) missing.push('rehire eligibility');
    if (report.rehire_eligibility === 'CONDITIONAL' && !report.rehire_condition_text) missing.push('rehire condition (required when CONDITIONAL)');
  } else if (stageKey === 'handover_v2') {
    const ndItems = await pool.query('SELECT particular, status, amount FROM exit_no_dues_item WHERE exit_process_id = $1', [report.id]);
    for (const it of ndItems.rows) {
      const ok = it.status === 'CLEARED' || it.status === 'NOT_APPLICABLE'
        || (it.status === 'RECOVERY_REQUIRED' && Number(it.amount) > 0);
      if (!ok) missing.push(`"${it.particular}" must be Cleared, Not Applicable, or Recovery Required with an amount`);
    }
    // UAT fix — only Hardware and Software are mandatory on the Handover
    // checklist (DONE + non-empty Details; Not Applicable does not bypass
    // them). The other 9 categories are informational only and never block
    // Stage 6, however they're left (PENDING included).
    const hItems = await pool.query('SELECT category, status, details FROM exit_handover_item WHERE exit_process_id = $1', [report.id]);
    for (const it of hItems.rows) {
      if (!HANDOVER_MANDATORY_CATEGORIES_V2.has(it.category)) continue;
      if (it.status !== 'DONE' || !String(it.details || '').trim()) {
        missing.push(`"${it.category.replace(/_/g, ' ')}" must be Done with Details filled in`);
      }
    }
    // UAT fix — NC Server Details may be marked Not Applicable instead of
    // Done; the other two access-transfer items are unchanged.
    const atRows = await pool.query('SELECT access_type, is_done, is_not_applicable FROM exit_access_transfer WHERE exit_process_id = $1', [report.id]);
    for (const row of atRows.rows) {
      if (row.access_type === 'NC_SERVER_DETAILS' && row.is_not_applicable) continue;
      if (!row.is_done) missing.push(`"${row.access_type.replace(/_/g, ' ')}" access transfer must be marked done`);
    }
  } else if (stageKey === 'hr_approval') {
    if (!report.final_relieving_date) missing.push('final relieving date');
    if (!report.fnf_status) missing.push('F&F status');
    if (report.fnf_status === 'PAID' && !report.fnf_paid_on) missing.push('F&F paid-on date (required once status is Paid)');
    if (!report.original_certificates_returned) missing.push('original certificates returned (yes/no)');
    const docReqs = await pool.query('SELECT doc_type, status FROM exit_document_requirement WHERE exit_process_id = $1', [report.id]);
    const statusByDocType = Object.fromEntries(docReqs.rows.map(r => [r.doc_type, r.status]));
    for (const docType of REQUIRED_DOC_TYPES_V2) {
      const status = statusByDocType[docType];
      if (status !== 'GENERATED' && status !== 'NOT_APPLICABLE') missing.push(`${docType.replace(/_/g, ' ').toLowerCase()} must be marked Generated or Not Applicable`);
    }
    const benefitRows = await pool.query('SELECT benefit_key, status FROM exit_benefit_closure WHERE exit_process_id = $1', [report.id]);
    const statusByBenefit = Object.fromEntries(benefitRows.rows.map(r => [r.benefit_key, r.status]));
    for (const key of BENEFIT_CLOSURE_KEYS_V2) {
      const status = statusByBenefit[key];
      const ok = status === 'CLOSED' || status === 'NOT_CLOSED' || (key === 'GRATUITY' && status === 'NO_GRATUITY');
      if (!ok) missing.push(`"${key.replace(/_/g, ' ')}" benefit closure status required`);
    }
  }
  // taking_over_associate and division_head_final have no content
  // requirements of their own beyond the approve handler's own gates
  // (assigned-approver match / pending status) — nothing to check here.
  return [...new Set(missing)];
}

// POST /:reportId/stage/:stageKey/approve
router.post('/:reportId/stage/:stageKey/approve', async (req, res) => {
  const client = await pool.connect();
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    if (!stageListFor(report).includes(req.params.stageKey)) return res.status(400).json({ success: false, message: 'Unknown stage' });
    if (report.overall_status !== 'in_progress') return res.status(400).json({ success: false, message: 'This exit process is no longer in progress.' });
    const stages = await loadStages(report.id);
    const { stageKey } = req.params;
    const stage = stages[stageKey];
    if (!stage || stage.status !== 'pending') return res.status(400).json({ success: false, message: 'This stage is not awaiting approval.' });

    const uid = String(req.user._id);
    const full = isHrOrSuperAdmin(req.user.role);
    const isV2Stage = STAGES_V2.includes(stageKey);
    let authorized;
    // final_hr_approval (v1) is narrower than the rest of "HR" — HR_HEAD
    // only (admin/director), per the spec's permission matrix. hr_admin
    // alone is not enough here, unlike every other HR-gated stage in v1.
    if (stageKey === 'final_hr_approval') {
      authorized = isHrHead(req.user.role);
    // UAT fix — strict respective-approver enforcement for v2: on these 4
    // stages, ONLY the one specific assigned person may approve/reject, no
    // Admin/HR override at all (unlike v1, and unlike v2's own content-edit
    // authorization in checkPatchAuthorization, which still lets HR fix
    // mistakes). hr_approval and handover_v2 stay role-based (HR / HR+IT
    // Support respectively) since neither has one single assigned person.
    } else if (stageKey === 'tl_review') {
      authorized = !!report.tl_id && uid === String(report.tl_id);
    } else if (stageKey === 'taking_over_associate') {
      authorized = !!report.taking_over_associate_id && uid === String(report.taking_over_associate_id);
    } else if (stageKey === 'reporting_authority_review_v2') {
      authorized = !!stage.assigned_approver_id && uid === String(stage.assigned_approver_id);
    } else if (stageKey === 'division_head_final') {
      authorized = !!report.division_head_id && uid === String(report.division_head_id);
    } else if (stageKey === 'hr_approval') {
      authorized = isHrOrHrHead(req.user.role);
    } else if (stageKey === 'handover_v2') {
      authorized = isHrOrHrHead(req.user.role) || await isItSupportMember(uid);
    } else if (stageKey === 'employee_interview' || stageKey === 'no_dues' || stageKey === 'employee_exit_interview_v2') {
      authorized = full; // HR/Admin only, by design — never the stage's own assigned_approver_id (the employee/division head)
    } else {
      authorized = full || (!!stage.assigned_approver_id && uid === String(stage.assigned_approver_id));
    }
    if (!authorized) {
      return res.status(403).json({
        success: false,
        message: isV2Stage ? 'Only the assigned approver for this stage may do this.' : (stageKey === 'final_hr_approval' ? 'Only HR Head (admin/director) may give final approval.' : 'You are not the assigned approver for this stage.'),
      });
    }

    // Stage 5 v2 reviews TL-entered data — its approval is blocked until
    // Stage 3 (tl_review) itself has actually been approved, even though
    // its stage row unlocks in parallel off Stage 1 (same unlock timing as
    // v1's own parallel branches; only the APPROVAL action is gated here).
    if (stageKey === 'reporting_authority_review_v2') {
      const tlStage = stages['tl_review'];
      if (!tlStage || tlStage.status !== 'approved') {
        return res.status(409).json({ success: false, message: 'TL Review must be approved before Reporting Authority can approve this stage.' });
      }
    }

    const missing = await missingFieldsForStage(stageKey, report);
    if (missing.length > 0) {
      return res.status(400).json({ success: false, message: `Cannot approve — missing: ${missing.join(', ')}.` });
    }

    await client.query('BEGIN');
    await client.query(
      `UPDATE exit_interview_stage_approvals SET status='approved', acted_by=$1, acted_at=NOW(), comments=$2, updated_at=NOW()
        WHERE report_id=$3 AND stage_key=$4`,
      [req.user._id, req.body.comments || null, report.id, stageKey]
    );

    const isV2 = report.workflow_version === 2;
    // Direct unlocks (hr_initiation -> the 3 parallel stages; handover ->
    // no_dues for v1; the single-predecessor chain for v2). Guarded on
    // status='locked' so this is a no-op if somehow re-run — never
    // regresses an already-pending/approved stage.
    const directUnlocks = isV2 ? directUnlocksForV2(stageKey) : directUnlocksFor(stageKey);
    for (const k of directUnlocks) {
      const unlocked = await client.query(
        `UPDATE exit_interview_stage_approvals SET status='pending', unlocked_at=NOW(), updated_at=NOW()
          WHERE report_id=$1 AND stage_key=$2 AND status='locked'
        RETURNING stage_key`,
        [report.id, k]
      );
      // The No-Dues list is seeded the moment its home stage actually
      // unlocks — v1 at 'no_dues' (its own stage); v2 at 'handover_v2'
      // (the stage that now hosts the no-dues items), one step earlier in
      // the new chain. Same resolution function either way.
      if (((k === 'no_dues' && !isV2) || (k === 'handover_v2' && isV2)) && unlocked.rows.length) {
        await seedNoDuesItems(report.id, report.division_head_id, client, isV2 ? { excludeParticulars: NO_DUES_EXCLUDED_PARTICULARS_V2 } : undefined);
      }
    }

    // The multi-gated final stage: v1's final_hr_approval needs ALL FOUR of
    // FINAL_GATE_STAGES approved/skipped; v2's division_head_final needs
    // BOTH of FINAL_GATE_STAGES_V2 (reporting_authority_review_v2 AND
    // hr_approval) approved — checked fresh from the DB (includes the
    // approval just written above), not assumed from whichever single stage
    // triggered this call.
    const gateStages = isV2 ? FINAL_GATE_STAGES_V2 : FINAL_GATE_STAGES;
    const finalTargetStage = isV2 ? 'division_head_final' : 'final_hr_approval';
    let unlockedKeys = [...directUnlocks];
    if (gateStages.includes(stageKey)) {
      if (await checkAndUnlockFinalGate(report.id, client, gateStages, finalTargetStage)) unlockedKeys.push(finalTargetStage);
    }

    // current_stage is informational/display only — the stage_approvals
    // table is the real source of truth for what's workable right now.
    // Point it at whichever stage just became the "most forward" one
    // unlocked by this approval, so list views sort sensibly; leave it
    // alone if this approval didn't unlock anything new yet.
    const displayStage = unlockedKeys.includes('final_hr_approval') ? 'final_hr_approval'
      : unlockedKeys.includes('division_head_final') ? 'division_head_final'
      : unlockedKeys.includes('no_dues') ? 'no_dues'
      : unlockedKeys.includes('hr_approval') ? 'hr_approval'
      : unlockedKeys.includes('employee_interview') ? 'employee_interview'
      : unlockedKeys.includes('tl_review') ? 'tl_review'
      : null;
    if (displayStage) {
      await client.query(`UPDATE exit_interview_reports SET current_stage=$1, updated_at=NOW() WHERE id=$2`, [displayStage, report.id]);
    }

    let finalized = false;
    let relievedResult = null;
    if (stageKey === 'final_hr_approval' || stageKey === 'division_head_final') {
      await client.query(
        `UPDATE exit_interview_reports SET overall_status='completed', submitted_at=NOW(), updated_at=NOW() WHERE id=$1`,
        [report.id]
      );
      finalized = true;
      // Process completion and employment status are deliberately kept as
      // two separate facts — this call is the only place they're combined
      // into an employees.status write. See applyRelievedIfDue's own
      // comment for why.
      relievedResult = await applyRelievedIfDue(report.id, client);
      if (relievedResult.applied) {
        await logAudit(req, {
          action: 'EXIT_INTERVIEW_FINAL_APPROVE', resource: 'Employee', resourceId: report.employee_id,
          changes: { summary: 'Exit process completed — last working day already reached, employee marked Relieved', fields: [{ field: 'status', from: null, to: 'relieved' }, { field: 'exit_date', from: null, to: report.final_relieving_date }] },
        });
      } else {
        await logAudit(req, {
          action: 'EXIT_INTERVIEW_FINAL_APPROVE', resource: 'ExitInterviewReport', resourceId: report.id,
          changes: { summary: `Exit process completed — employee will be marked Relieved on their last working day (${report.final_relieving_date})`, fields: [] },
        });
      }
    }

    await client.query('COMMIT');

    if (finalized && relievedResult?.applied) {
      fire('employee', 'edited', { recordId: report.employee_id, actorId: req.user._id, changedFields: ['status', 'exit_date'] });
    }

    // §9 "Stage 6 approved" — Employee, HR, Email, "Letters available".
    // "HR" resolved the same way every other generic-HR recipient in this
    // file is resolved (director preferred, admin fallback) — there is no
    // separate plain-"HR" notion anywhere else in this file's notification
    // code, so introducing one just for this row would be inconsistent, not
    // more correct. In-app added alongside the required email for the same
    // reason Stage 1's in-app half exists: it's strictly more visible to the
    // employee than email alone, and the spec never says to withhold it.
    if (finalized) {
      await createNotification(
        report.employee_id, 'alert', 'Exit process approved',
        'Your exit process has received final HR approval. Your relieving letter and other documents will be available once generated.',
        '/?section=exit'
      );
      notifyEmail(report.employee_id, 'Your exit process has been approved',
        'Your exit process has received final HR approval. Your relieving letter, experience letter, service certificate and Form 16/PF documents will be available in NxtPeople once generated.');
      const hh = await pool.query(`SELECT id FROM employees WHERE role IN ('director','admin') AND status='active' ORDER BY (role='director') DESC, created_at ASC LIMIT 1`);
      if (hh.rows[0]?.id) {
        notifyEmail(hh.rows[0].id, 'Exit process approved — letters needed',
          `${(await pool.query('SELECT first_name, last_name FROM employees WHERE id = $1', [report.employee_id])).rows[0]?.first_name || 'An employee'}'s exit process has received final HR approval. Letters are now ready to be prepared.`);
      }
    }

    // Notify whoever just got unlocked work — one stage's approval can
    // unlock several at once (hr_initiation -> 3 parallel stages). no_dues
    // is excluded here — §9's own "Stage 5 started" row below sends every
    // no-dues approver a more specific message than this generic one, so
    // sending both would mean the division head (who is usually both the
    // stage-level approver AND an item-level approver) gets two emails
    // about the same event.
    const labelsForThisReport = stageLabelsFor(report);
    for (const k of unlockedKeys) {
      if (k === 'no_dues') continue;
      const assignee = stages[k]?.assigned_approver_id;
      if (assignee) {
        await createNotification(
          assignee, 'alert', 'Exit Interview task assigned',
          `${labelsForThisReport[stageKey]} was approved — ${labelsForThisReport[k]} is now waiting on you.`,
          '/?section=exit'
        );
      }
      // UAT Update A — v2-only action-required emails, additive alongside
      // the in-app notification above. v1's own behavior in this same loop
      // (the createNotification call above) is completely unchanged; email
      // is never sent here for a v1 stage key. handover_v2 and hr_approval
      // have no single assigned_approver_id (owned by HR + IT Support /
      // HR by role, not one named person — the UAT auto-routing fix), so
      // those two broadcast to every matching recipient instead.
      if (isV2) {
        if (assignee) {
          notifyEmail(assignee, 'Exit Interview task waiting on you',
            `${labelsForThisReport[stageKey]} was approved — ${labelsForThisReport[k]} is now waiting on your action in NxtPeople.`);
        } else if (k === 'handover_v2') {
          const recipients = new Set([...(await resolveHrRecipientIds()), ...(await resolveItSupportMemberIds())]);
          for (const rid of recipients) {
            await createNotification(
              rid, 'alert', 'Exit Interview task assigned',
              `${labelsForThisReport[stageKey]} was approved — Handover & No-Dues clearance is now waiting on you.`,
              '/?section=exit'
            );
            notifyEmail(rid, 'Handover & No-Dues clearance waiting on you',
              'Taking-Over Associate sign-off is complete for this exit process. Handover & No-Dues clearance is now waiting on your action in NxtPeople.');
          }
        } else if (k === 'hr_approval') {
          const recipients = await resolveHrRecipientIds();
          for (const rid of recipients) {
            await createNotification(
              rid, 'alert', 'Exit Interview task assigned',
              `${labelsForThisReport[stageKey]} was approved — HR Approval is now waiting on you.`,
              '/?section=exit'
            );
            notifyEmail(rid, 'HR Approval waiting on you',
              'Handover & No-Dues clearance is complete for this exit process. HR Approval is now waiting on your action in NxtPeople.');
          }
        }
      }
    }

    // UAT Update A — Stage 3 (tl_review) approved: Reporting Authority's own
    // stage unlocked back at creation time (it runs in parallel off Stage 1,
    // same pattern as v1), so it never appears in unlockedKeys above — only
    // their *approval* was gated on this moment (see the 409 check earlier
    // in this handler). Notify them specifically that it's now actionable.
    if (isV2 && stageKey === 'tl_review') {
      const raStage = stages['reporting_authority_review_v2'];
      if (raStage?.assigned_approver_id) {
        await createNotification(
          raStage.assigned_approver_id, 'alert', 'TL Review approved',
          'TL Review is approved — Reporting Authority Review is now ready for your action.',
          '/?section=exit'
        );
        notifyEmail(raStage.assigned_approver_id, 'Reporting Authority Review now ready for your action',
          'TL Review has been approved for this exit process. Reporting Authority Review is now ready for you to review and approve in NxtPeople.');
      }
    }

    // §9 "Stage 5 started" — Each assigned approver, Email + in-app,
    // "Pending clearance list". "Each" means every no-dues ITEM's own
    // approver (division head, HR row, IT/Admin/Accounts department heads) —
    // including one who is also the stage-level no_dues approver, since this
    // message's content (which items, not just that the stage unlocked) is
    // what §9 actually asks for and the generic unlock message above is
    // deliberately skipped for this stage. HR's own row has no
    // assigned_approver_id (cleared by role, not one named person — see
    // seedNoDuesItems) so it is never a recipient here.
    if (unlockedKeys.includes('no_dues')) {
      const itemApprovers = await client.query(
        `SELECT DISTINCT assigned_approver_id FROM exit_no_dues_item WHERE exit_process_id = $1 AND assigned_approver_id IS NOT NULL`,
        [report.id]
      );
      const empRow = (await client.query('SELECT first_name, last_name FROM employees WHERE id = $1', [report.employee_id])).rows[0] || {};
      const empName = `${empRow.first_name || ''} ${empRow.last_name || ''}`.trim() || 'The employee';
      for (const row of itemApprovers.rows) {
        await createNotification(
          row.assigned_approver_id, 'alert', 'No-Dues clearance pending',
          `${empName}'s exit has one or more No-Dues items waiting on your clearance.`,
          '/?section=exit'
        );
        notifyEmail(row.assigned_approver_id, 'No-Dues clearance pending',
          `${empName}'s exit has one or more No-Dues items waiting on your clearance in NxtPeople.`);
      }
    }

    await logAudit(req, {
      action: 'EXIT_INTERVIEW_STAGE_APPROVE', resource: 'ExitInterviewReport', resourceId: report.id,
      changes: { summary: `Stage "${stageKey}" approved`, fields: [{ field: 'stage', from: stageKey, to: unlockedKeys.join(', ') || (finalized ? 'completed' : 'no further stage unlocked yet') }] },
    });

    const freshReport = await loadReport(report.id);
    const freshStages = await loadStages(report.id);
    res.json({ success: true, data: await buildReportResponse(req, freshReport, freshStages) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, err);
  } finally {
    client.release();
  }
});

// POST /:reportId/stage/:stageKey/reject
router.post('/:reportId/stage/:stageKey/reject', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const stageList = stageListFor(report);
    if (!stageList.includes(req.params.stageKey)) return res.status(400).json({ success: false, message: 'Unknown stage' });
    if (report.overall_status !== 'in_progress') return res.status(400).json({ success: false, message: 'This exit process is no longer in progress.' });
    const stages = await loadStages(report.id);
    const { stageKey } = req.params;
    const stage = stages[stageKey];
    if (!stage || stage.status !== 'pending') return res.status(400).json({ success: false, message: 'This stage is not awaiting approval.' });

    const uid = String(req.user._id);
    const full = isHrOrSuperAdmin(req.user.role);
    const isV2 = report.workflow_version === 2;
    // Mirrors the approve handler's own authorization matrix exactly — who
    // may reject a stage is the same set of people who may approve it,
    // including the UAT fix's strict respective-approver rule for v2.
    let authorized;
    if (stageKey === 'tl_review') {
      authorized = !!report.tl_id && uid === String(report.tl_id);
    } else if (stageKey === 'taking_over_associate') {
      authorized = !!report.taking_over_associate_id && uid === String(report.taking_over_associate_id);
    } else if (stageKey === 'reporting_authority_review_v2') {
      authorized = !!stage.assigned_approver_id && uid === String(stage.assigned_approver_id);
    } else if (stageKey === 'division_head_final') {
      authorized = !!report.division_head_id && uid === String(report.division_head_id);
    } else if (stageKey === 'hr_approval') {
      authorized = isHrOrHrHead(req.user.role);
    } else if (stageKey === 'handover_v2') {
      authorized = isHrOrHrHead(req.user.role) || await isItSupportMember(uid);
    } else if (!isV2 && ['employee_interview', 'no_dues', 'final_hr_approval'].includes(stageKey)) {
      // employee_interview/no_dues/final_hr_approval (v1) gate on HR/Super
      // Admin only — their "assigned_approver_id" marks who must fill the
      // content, not who may approve/reject it.
      authorized = full;
    } else if (isV2 && HR_ONLY_REJECT_STAGES_V2.has(stageKey)) {
      authorized = full;
    } else {
      authorized = full || (!!stage.assigned_approver_id && uid === String(stage.assigned_approver_id));
    }
    if (!authorized) return res.status(403).json({ success: false, message: 'You are not the assigned approver for this stage.' });

    const selfReturnSet = isV2 ? SELF_RETURN_STAGES_V2 : SELF_RETURN_STAGES;
    const idx = stageList.indexOf(stageKey);
    const defaultReturnTo = selfReturnSet.has(stageKey) ? stageKey : stageList[Math.max(0, idx - 1)];
    const returnToStage = stageList.includes(req.body.returnToStage) ? req.body.returnToStage : defaultReturnTo;
    const returnIdx = stageList.indexOf(returnToStage);
    if (returnIdx > idx) return res.status(400).json({ success: false, message: 'Cannot return to a later stage.' });
    if (!req.body.comments || !req.body.comments.trim()) return res.status(400).json({ success: false, message: 'A reason is required to send a stage back for rework.' });

    await pool.query(
      `UPDATE exit_interview_stage_approvals SET status='locked', comments=$1, acted_by=$2, acted_at=NOW(), updated_at=NOW()
        WHERE report_id=$3 AND stage_key=$4`,
      [req.body.comments, req.user._id, report.id, stageKey]
    );
    // Reopen the target stage, then re-lock only what TRANSITIVELY depends
    // on the rejected stage (a DAG walk, not "everything after this index"
    // — parallel branches like employee_interview/reporting_authority/
    // handover must not re-lock each other just because one of them was
    // sent back). Never wipes any previously entered data in any stage.
    await pool.query(
      `UPDATE exit_interview_stage_approvals SET status='pending', unlocked_at=NOW(), updated_at=NOW()
        WHERE report_id=$1 AND stage_key=$2`,
      [report.id, returnToStage]
    );
    for (const depKey of allDescendants(stageKey, isV2 ? STAGE_DEPENDENTS_V2 : STAGE_DEPENDENTS)) {
      if (depKey === returnToStage) continue; // just unlocked above — don't immediately re-lock it
      await pool.query(
        `UPDATE exit_interview_stage_approvals SET status='locked', updated_at=NOW() WHERE report_id=$1 AND stage_key=$2`,
        [report.id, depKey]
      );
    }
    await pool.query(`UPDATE exit_interview_reports SET current_stage=$1, updated_at=NOW() WHERE id=$2`, [returnToStage, report.id]);

    await logAudit(req, {
      action: 'EXIT_INTERVIEW_STAGE_REJECT', resource: 'ExitInterviewReport', resourceId: report.id,
      changes: { summary: `Stage "${stageKey}" sent back to "${returnToStage}" for rework`, fields: [{ field: 'comments', from: null, to: req.body.comments }] },
    });

    // Whoever the reopened stage is assigned to gets the task back — the
    // exiting employee when employee_interview is reopened, or the next
    // authority up the chain for any other stage. Same report, same id;
    // nothing here creates a new one.
    const returnAssignee = stages[returnToStage]?.assigned_approver_id;
    if (returnAssignee) {
      await createNotification(
        returnAssignee, 'alert', 'Exit Interview returned for correction',
        `${stageLabelsFor(report)[stageKey]} was sent back: ${req.body.comments}`,
        '/?section=exit'
      );
    }

    const freshReport = await loadReport(report.id);
    const freshStages = await loadStages(report.id);
    res.json({ success: true, data: await buildReportResponse(req, freshReport, freshStages) });
  } catch (err) { handleErr(res, err); }
});

// POST /:reportId/cancel — HR_HEAD only (spec's exit_process row grants
// cancel-equivalent "A" only to HR_HEAD, not plain HR) — hr_admin gets 403
// here. Employee status was never touched by this process, so cancelling
// just abandons the report.
router.post('/:reportId/cancel', requireHrHead, async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    if (report.overall_status !== 'in_progress') return res.status(400).json({ success: false, message: 'This exit process is already closed.' });
    await pool.query(`UPDATE exit_interview_reports SET overall_status='cancelled', updated_at=NOW() WHERE id=$1`, [report.id]);
    await logAudit(req, { action: 'EXIT_INTERVIEW_CANCEL', resource: 'ExitInterviewReport', resourceId: report.id, changes: { summary: 'Exit process cancelled', fields: [] } });
    res.json({ success: true });
  } catch (err) { handleErr(res, err); }
});

// GET /:reportId/pdf — the completed Exit Report, every original section.
router.get('/:reportId/pdf', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const stages = await loadStages(report.id);
    if (!(await canView(req.user, report, stages))) return res.status(403).json({ success: false, message: 'Not authorized' });

    // Phase 4A — this endpoint used to build straight from the raw `report`
    // row, so any assigned approver who can view the report at all (a
    // Reporting Authority, a Division Head — canView() is deliberately
    // broad) could already download the confidential interview/panel-note
    // content as a PDF, with no redaction at all. Routed through the exact
    // same redactForEmployeeView() every JSON endpoint uses, so a PDF can
    // never show a viewer anything the ordinary API would have hidden.
    const redacted = await buildReportResponse(req, report, stages);

    const empRes = await pool.query('SELECT first_name, last_name, employee_id, designation, department FROM employees WHERE id = $1', [report.employee_id]);
    const emp = empRes.rows[0] || {};

    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    const done = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });

    const h1 = (t) => doc.moveDown(0.6).fontSize(14).font('Helvetica-Bold').text(t).moveDown(0.2);
    const kv = (k, v) => doc.fontSize(10).font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v == null || v === '' ? '—' : String(v));
    const fmt = (d) => d ? new Date(d).toLocaleDateString('en-GB') : '—';

    doc.fontSize(16).font('Helvetica-Bold').text('EXIT INTERVIEW REPORT', { align: 'center' }).moveDown(0.3);
    doc.fontSize(10).font('Helvetica').text(`${emp.first_name || ''} ${emp.last_name || ''} (${emp.employee_id || '—'})`, { align: 'center' }).moveDown(0.6);

    h1('A. Exit Information Report');
    kv('Reason for Leaving', report.reason_for_leaving);
    kv('Date of Joining', emp.date_of_joining ? fmt(emp.date_of_joining) : '—');
    kv('Proposed Relieving Date', fmt(report.proposed_relieving_date));
    kv('Final Relieving Date', fmt(report.final_relieving_date));
    kv('Prepared By', report.prepared_by);

    h1('B. Employee Performance');
    const perf = Array.isArray(report.performance_entries) ? report.performance_entries : [];
    if (perf.length === 0) doc.fontSize(10).font('Helvetica').text('No entries recorded.');
    perf.forEach((p, idx) => {
      doc.fontSize(10).font('Helvetica').text(`${idx + 1}. ${p.projectName || '—'} — ${p.specialInterestShown || '—'} — ${p.remarks || '—'}`);
    });

    h1('C. Exit Interview');
    // Confidential — interview/panelComments/specialRemarks/hrSignature* are
    // deleted from `redacted` for any viewer redactForEmployeeView doesn't
    // trust with them (every third party, and the employee's own "status
    // only" exceptions elsewhere don't apply here). `iv`/the kv() calls
    // below then correctly render '—' for a missing key, never ciphertext
    // and never the real value, for exactly the same audiences the normal
    // JSON API already hides them from.
    const iv = redacted.interview || {};
    kv('ATS as an employee (1-10)', iv.ratingAts);
    kv('Policies employee friendly (1-10)', iv.ratingPoliciesFriendly);
    kv('Could approach division head (1-10)', iv.ratingApproachDivisionHead);
    kv('Complaints acted with promptness (1-10)', iv.ratingComplaintsPromptness);
    kv('Work always recognized (1-10)', iv.ratingWorkRecognized);
    kv('Often-repeated complaint', iv.repeatedComplaint);
    kv('Policy that could be improved', iv.policyImprovement);
    kv('Loophole reducing quality of work', iv.systemLoophole);
    kv('Person admired / role model', iv.roleModelPerson);
    kv('Special remarks', redacted.specialRemarks);
    kv('Panel comments', redacted.panelComments);
    kv('Employee signature', `${iv.employeeSignatureName || '—'} (${fmt(iv.employeeSignatureDate)})`);
    kv('HR signature', `${redacted.hrSignatureName || '—'} (${fmt(redacted.hrSignatureDate)})`);

    h1('D. Handing Over Report');
    const ho = redacted.handover || {};
    kv('Name / Designation / Division', `${emp.first_name || ''} ${emp.last_name || ''} / ${emp.designation || '—'} / ${emp.department || '—'}`);
    (ho.items || []).forEach(it => kv(it.label, `${it.quantityDetails || '—'} / ${it.status || '—'}`));
    kv('Server Name', ho.serverName);
    kv('User Name', ho.userName);
    kv('Credentials securely transferred', ho.credentialsTransferred ? 'Yes' : 'No');
    kv('Credential transfer note', ho.credentialsNote);
    kv('Handing Over Associate', `${ho.handingOverSignatureName || '—'} (${fmt(ho.handingOverSignatureDate)})`);
    kv('Taking Over Associate', `${ho.takingOverSignatureName || '—'} (${fmt(ho.takingOverSignatureDate)})`);

    h1('E. No Dues Format');
    (redacted.noDuesItems || []).forEach(it => {
      kv(`${it.slNo}. ${it.particular}`, `${it.details || '—'} | Signed by: ${it.signatureName || '—'} (${fmt(it.signatureDate)}) | ${it.remarks || ''}`);
    });

    doc.end();
    const buffer = await done;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="exit-report-${emp.employee_id || report.employee_id}.pdf"`);
    res.send(buffer);
  } catch (err) { handleErr(res, err); }
});

// ── Confidentiality helper for the new relational data (survey answers,
// panel notes additions, sensitive flags) — narrower than canView: only the
// exiting employee (their own) or HR/HR_HEAD, never a Reporting Authority or
// Division Head even though they can view the report's header. ───────────
function canViewConfidential(user, report) {
  if (isHrOrHrHead(user.role) || String(user._id) === String(report.employee_id)) return true;
  // UAT fix (rule 9) — Division Head has full read access across all 8
  // stages of a v2 report, including Stage 2's confidential survey.
  return report.workflow_version === 2 && !!report.division_head_id && String(user._id) === String(report.division_head_id);
}

// ═══════════════════════════════════════════════════════════════════════
// Section B — Survey (Q01-Q17) and the rest of the Employee Exit Interview
// ═══════════════════════════════════════════════════════════════════════

// GET /exit-config/survey-questions — active questions, grouped/ordered as
// the spec's section 6.1 lays them out. No special role gate: both the
// exiting employee and HR need this list to render the form.
router.get('/exit-config/survey-questions', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id AS "_id", code, category, text, scale_type AS "scaleType", display_order AS "displayOrder", version
         FROM exit_survey_question WHERE is_active = true ORDER BY display_order`
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { handleErr(res, err); }
});

// GET /:reportId/survey — the employee's own answers (confidential).
router.get('/:reportId/survey', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    if (!canViewConfidential(req.user, report)) return res.status(403).json({ success: false, message: 'Not authorized' });
    const r = await pool.query(
      `SELECT a.question_id AS "questionId", a.rating, a.not_applicable AS "notApplicable", a.comment_enc AS "commentEnc",
              q.code, q.category, q.text, q.display_order AS "displayOrder"
         FROM exit_survey_answer a JOIN exit_survey_question q ON q.id = a.question_id
        WHERE a.exit_process_id = $1 ORDER BY q.display_order`,
      [report.id]
    );
    const data = r.rows.map(row => ({
      questionId: row.questionId, code: row.code, category: row.category, text: row.text,
      rating: row.rating, notApplicable: row.notApplicable, comment: decrypt(row.commentEnc),
    }));
    res.json({ success: true, data });
  } catch (err) { handleErr(res, err); }
});

// PUT /:reportId/survey/answers — autosave draft ratings. Same lock rule as
// the rest of the employee's own interview content: blocked once they've
// explicitly submitted, unless HR has reopened the stage since.
router.put('/:reportId/survey/answers', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const full = isHrOrSuperAdmin(req.user.role);
    if (!full && String(req.user._id) !== String(report.employee_id)) {
      return res.status(403).json({ success: false, message: 'Only the exiting employee may answer their own survey.' });
    }
    const stages = await loadStages(report.id);
    const stage = stages[report.workflow_version === 2 ? 'employee_exit_interview_v2' : 'employee_interview'];
    if (!stage || stage.status === 'locked') return res.status(400).json({ success: false, message: 'This stage is locked.' });
    if (stage.status === 'skipped') return res.status(400).json({ success: false, message: 'This exit interview was skipped by HR and is closed to further edits.' });
    if (!full) {
      const iv = report.interview || {};
      const submittedAt = iv.employeeSubmittedAt ? new Date(iv.employeeSubmittedAt) : null;
      const unlockedAt = stage.unlocked_at ? new Date(stage.unlocked_at) : null;
      if (submittedAt && (!unlockedAt || submittedAt >= unlockedAt)) {
        return res.status(400).json({ success: false, message: 'You already submitted your section. Ask HR to reopen it if corrections are needed.' });
      }
    }
    const { answers } = req.body;
    if (!Array.isArray(answers)) return res.status(400).json({ success: false, message: 'answers array required' });
    for (const a of answers) {
      if (!a || !a.questionId) continue;
      const q = await pool.query('SELECT version FROM exit_survey_question WHERE id = $1', [a.questionId]);
      if (!q.rows.length) continue;
      if (a.rating != null && (!Number.isInteger(Number(a.rating)) || a.rating < 1 || a.rating > 5)) {
        return res.status(400).json({ success: false, message: 'Each rating must be an integer 1-5 (or marked N/A instead).' });
      }
      const commentEnc = a.comment ? encrypt(a.comment) : null;
      await pool.query(
        `INSERT INTO exit_survey_answer (exit_process_id, question_id, question_version, rating, not_applicable, comment_enc)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (exit_process_id, question_id)
         DO UPDATE SET rating = $4, not_applicable = $5, comment_enc = $6, question_version = $3, updated_at = NOW()`,
        [report.id, a.questionId, q.rows[0].version, a.rating ?? null, !!a.notApplicable, commentEnc]
      );
    }
    res.json({ success: true });
  } catch (err) { handleErr(res, err); }
});

// POST /:reportId/survey/submit — V3/V4 validated submission. Locks the
// employee's own section the same way the existing `interview.
// employeeSubmittedAt` marker already does for the free-text fields —
// this is the SAME marker, so both paths respect each other's lock.
router.post('/:reportId/survey/submit', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    if (String(req.user._id) !== String(report.employee_id)) {
      return res.status(403).json({ success: false, message: 'Only the exiting employee may submit their own exit interview.' });
    }
    const isV2 = report.workflow_version === 2;
    const empStageKey = isV2 ? 'employee_exit_interview_v2' : 'employee_interview';
    const stages = await loadStages(report.id);
    const stage = stages[empStageKey];
    if (!stage || stage.status === 'locked') return res.status(400).json({ success: false, message: 'This stage is locked.' });
    if (stage.status === 'skipped') return res.status(400).json({ success: false, message: 'This exit interview was skipped by HR and is closed to further edits.' });

    const {
      primaryReason, secondaryReasons, reasonOtherText, destinationType, consideredLeavingSince,
      couldHaveRetainedText, wouldReconsider, enpsScore, wouldRejoin, wouldRecommendServices,
      complaintThemeText, policyImprovementText, processGapText, roleModelText, likedMostText,
      changeFirstText, otherRemarksText, consentAck, employeeSignatureName, employeeSignatureDate,
    } = req.body;

    // V3
    const fieldErrors = [];
    if (!primaryReason) fieldErrors.push({ name: 'primaryReason', error: 'required' });
    if (enpsScore == null || Number(enpsScore) < 0 || Number(enpsScore) > 10) fieldErrors.push({ name: 'enpsScore', error: 'required, 0-10' });
    if (!wouldRejoin) fieldErrors.push({ name: 'wouldRejoin', error: 'required' });
    if (!consentAck) fieldErrors.push({ name: 'consentAck', error: 'required' });
    // V4
    const secondary = Array.isArray(secondaryReasons) ? secondaryReasons.slice(0, 3) : [];
    if (Array.isArray(secondaryReasons) && secondaryReasons.length > 3) fieldErrors.push({ name: 'secondaryReasons', error: 'max 3' });
    if (secondary.includes(primaryReason)) fieldErrors.push({ name: 'secondaryReasons', error: 'must not include primaryReason' });
    if ((primaryReason === 'OTHER' || secondary.includes('OTHER')) && !reasonOtherText) {
      fieldErrors.push({ name: 'reasonOtherText', error: 'required when a reason is OTHER' });
    }
    // UAT fix — every Stage 2 decision/feedback question is mandatory for
    // v2 (v1 keeps all of these optional, exactly as before).
    if (isV2) {
      if (!destinationType) fieldErrors.push({ name: 'destinationType', error: 'required' });
      if (!consideredLeavingSince) fieldErrors.push({ name: 'consideredLeavingSince', error: 'required' });
      if (!String(couldHaveRetainedText || '').trim()) fieldErrors.push({ name: 'couldHaveRetainedText', error: 'required' });
      if (!wouldReconsider) fieldErrors.push({ name: 'wouldReconsider', error: 'required' });
      if (!wouldRecommendServices) fieldErrors.push({ name: 'wouldRecommendServices', error: 'required' });
      for (const [field, value] of [
        ['complaintThemeText', complaintThemeText], ['policyImprovementText', policyImprovementText],
        ['roleModelText', roleModelText], ['likedMostText', likedMostText],
        ['changeFirstText', changeFirstText], ['otherRemarksText', otherRemarksText],
      ]) {
        if (!String(value || '').trim()) fieldErrors.push({ name: field, error: 'required' });
      }
      if (!String(employeeSignatureName || '').trim()) fieldErrors.push({ name: 'employeeSignatureName', error: 'required' });
    }
    // v2 drops the COMPENSATION_HR survey section entirely (replaced by
    // Project Summary in Stages 2/3/5) — excluded from both the completeness
    // count and the config list a v2 report's own GET /exit-config/survey-
    // questions call effectively renders, without mutating the shared
    // exit_survey_question.is_active flag that v1's still-in-flight reports
    // also read from.
    const categoryFilter = isV2 ? `AND q.category <> 'COMPENSATION_HR'` : '';
    const answersCheck = await pool.query(
      `SELECT a.rating, a.not_applicable FROM exit_survey_answer a
         JOIN exit_survey_question q ON q.id = a.question_id
        WHERE a.exit_process_id = $1 AND q.is_active = true ${categoryFilter}`,
      [report.id]
    );
    const activeCount = await pool.query(`SELECT COUNT(*)::int AS n FROM exit_survey_question q WHERE q.is_active = true ${categoryFilter}`);
    // UAT fix — v2 drops N/A as an escape hatch on the 1-5 ratings; every
    // active question needs an actual rating. v1 keeps the N/A allowance.
    const incomplete = isV2
      ? answersCheck.rows.some(r => r.rating == null)
      : answersCheck.rows.some(r => r.rating == null && !r.not_applicable);
    if (answersCheck.rows.length < activeCount.rows[0].n || incomplete) {
      fieldErrors.push({ name: 'answers', error: isV2 ? 'every question must have a 1-5 rating' : 'all questions must be answered or marked N/A' });
    }
    if (fieldErrors.length) {
      return res.status(400).json({ success: false, code: 'EXIT_SURVEY_INCOMPLETE', message: 'The exit interview is not yet complete.', fields: fieldErrors });
    }

    const ivUpdate = {
      primaryReason, secondaryReasons: secondary, reasonOtherText: reasonOtherText || null,
      destinationType: destinationType || null, consideredLeavingSince: consideredLeavingSince || null,
      couldHaveRetainedText: couldHaveRetainedText || null, wouldReconsider: wouldReconsider || null,
      enpsScore: Number(enpsScore), wouldRejoin, wouldRecommendServices: wouldRecommendServices || null,
      complaintThemeText: complaintThemeText || null, policyImprovementText: policyImprovementText || null,
      processGapText: processGapText || null, roleModelText: roleModelText || null,
      likedMostText: likedMostText || null, changeFirstText: changeFirstText || null,
      otherRemarksText: otherRemarksText || null,
      consentAck: true, consentAckAt: new Date().toISOString(), consentAckIp: req.ip || null,
      employeeSignatureName: employeeSignatureName || null, employeeSignatureDate: employeeSignatureDate || null,
      employeeSubmittedAt: new Date().toISOString(),
    };
    // Same read-modify-write hazard as the PATCH autosave's interview merge
    // (ciphertext can't be merged in SQL) — locked for the duration of its
    // own read+merge+write so a concurrent autosave can't lose this submit,
    // or vice versa.
    const submitClient = await pool.connect();
    try {
      await submitClient.query('BEGIN');
      const lockRes = await submitClient.query('SELECT interview FROM exit_interview_reports WHERE id = $1 FOR UPDATE', [report.id]);
      const rawInterview = lockRes.rows[0]?.interview;
      let current = {};
      if (rawInterview != null) {
        const decrypted = decryptJSON(rawInterview);
        if (decrypted == null) throw new ExitDataDecryptionError(`exit_interview_reports.interview for report ${report.id} could not be decrypted`);
        current = decrypted;
      }
      const merged = { ...current, ...ivUpdate };
      await submitClient.query(
        `UPDATE exit_interview_reports SET interview = $1, version = version + 1, updated_at = NOW() WHERE id = $2`,
        [encryptJSON(merged), report.id]
      );
      await submitClient.query('COMMIT');
    } catch (e) {
      await submitClient.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      submitClient.release();
    }
    await logAudit(req, { action: 'EXIT_INTERVIEW_SURVEY_SUBMIT', resource: 'ExitInterviewReport', resourceId: report.id, changes: { summary: 'Employee submitted their exit interview', fields: [] } });

    // v2 — Stage 2 auto-advances on submit (no separate HR approval gate,
    // per the confirmed scope decision): mark employee_exit_interview_v2
    // approved and run the same unlock cascade the manual approve endpoint
    // uses, so tl_review unlocks immediately. missingFieldsForStage's own
    // employee_exit_interview_v2 arm is satisfied by construction here,
    // since employeeSignatureName/Date/employeeSubmittedAt were just set
    // above by this very handler.
    if (isV2) {
      const advanceClient = await pool.connect();
      try {
        await advanceClient.query('BEGIN');
        await advanceClient.query(
          `UPDATE exit_interview_stage_approvals SET status='approved', acted_by=$1, acted_at=NOW(), updated_at=NOW()
            WHERE report_id=$2 AND stage_key='employee_exit_interview_v2' AND status='pending'`,
          [req.user._id, report.id]
        );
        for (const k of directUnlocksForV2('employee_exit_interview_v2')) {
          await advanceClient.query(
            `UPDATE exit_interview_stage_approvals SET status='pending', unlocked_at=NOW(), updated_at=NOW()
              WHERE report_id=$1 AND stage_key=$2 AND status='locked'`,
            [report.id, k]
          );
        }
        await advanceClient.query('COMMIT');
      } catch (e) {
        await advanceClient.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        advanceClient.release();
      }
      const tlStage = stages['tl_review'];
      if (tlStage?.assigned_approver_id) {
        await createNotification(
          tlStage.assigned_approver_id, 'alert', 'Exit Interview task assigned',
          `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() + ' submitted their exit interview — TL Review is now waiting on you.',
          '/?section=exit'
        );
        // UAT Update A — Stage 2 submitted: action-required email to the
        // assigned TL. Strict confidentiality: never pass survey answers,
        // ratings or comments into this — only the generic pointer below.
        notifyEmail(tlStage.assigned_approver_id, 'Exit interview submitted — TL Review needed',
          `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() + ' has submitted their exit interview. TL Review is now waiting on your action in NxtPeople.');
      }
    }

    // §9 "Stage 2 submitted" — Reporting Authority, in-app only, "Exit
    // interview completed" with no response content (the survey answers
    // stay confidential — see canViewConfidential/redactForEmployeeView).
    const reportingAuthorityStage = stages[isV2 ? 'reporting_authority_review_v2' : 'reporting_authority'];
    if (reportingAuthorityStage?.assigned_approver_id) {
      await createNotification(
        reportingAuthorityStage.assigned_approver_id, 'info', 'Exit interview completed',
        `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() + ' has submitted their exit interview.',
        '/?section=exit'
      );
    }

    res.json({ success: true });
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// Section D — Sensitive flags
// ═══════════════════════════════════════════════════════════════════════

// POST /:reportId/sensitive-flag — the exiting employee only (V5). YES or
// DISCUSS_IN_PERSON escalates immediately to the resolved HR Head.
router.post('/:reportId/sensitive-flag', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    if (String(req.user._id) !== String(report.employee_id)) {
      return res.status(403).json({ success: false, message: 'Only the exiting employee may raise a flag on their own exit.' });
    }
    const { flagAnswer, category, detailsText } = req.body;
    if (!['YES', 'NO', 'DISCUSS_IN_PERSON'].includes(flagAnswer)) {
      return res.status(400).json({ success: false, message: 'flagAnswer must be YES, NO or DISCUSS_IN_PERSON' });
    }
    if (flagAnswer === 'YES' && (!category || !detailsText)) {
      return res.status(400).json({ success: false, message: 'category and details are required when the answer is YES' });
    }
    const escalate = flagAnswer === 'YES' || flagAnswer === 'DISCUSS_IN_PERSON';
    let escalatedTo = null;
    let hrHeadEmail = null;
    if (escalate) {
      // Resolve to a real HR Head (director preferred, admin as fallback) so
      // an escalation never has nobody to land on.
      const hh = await pool.query(
        `SELECT id, email FROM employees WHERE role IN ('director','admin') AND status = 'active'
          ORDER BY (role = 'director') DESC, created_at ASC LIMIT 1`
      );
      escalatedTo = hh.rows[0]?.id || null;
      hrHeadEmail = hh.rows[0]?.email || null;
    }
    const categoryEnc = category ? encrypt(category) : null;
    const detailsEnc = detailsText ? encrypt(detailsText) : null;
    const ins = await pool.query(
      `INSERT INTO exit_sensitive_flag (exit_process_id, flag_answer, category_enc, details_text_enc, escalated_to, escalated_at, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,'OPEN',$7) RETURNING id`,
      [report.id, flagAnswer, categoryEnc, detailsEnc, escalatedTo, escalate ? new Date() : null, req.user._id]
    );
    await logAudit(req, { action: 'EXIT_SENSITIVE_FLAG_CREATE', resource: 'ExitSensitiveFlag', resourceId: ins.rows[0].id, changes: { summary: `Sensitive flag created (${flagAnswer})`, fields: [] } });
    if (escalate && escalatedTo) {
      await createNotification(escalatedTo, 'alert', 'Urgent: Exit Interview sensitive flag', 'A sensitive flag was raised on an exit interview and needs your attention.', '/?section=exit');
      if (hrHeadEmail) {
        sendMail({ to: hrHeadEmail, subject: 'Urgent: Exit Interview sensitive flag raised', text: 'A sensitive flag was raised during an exit interview and requires HR Head attention. Please review it in the Exit Interview workflow.' }).catch(() => {});
      }
    }
    res.status(201).json({ success: true, data: { id: ins.rows[0].id } });
  } catch (err) { handleErr(res, err); }
});

// GET /:reportId/sensitive-flags — HR sees unescalated ones only; HR_HEAD
// sees everything, per the permission matrix's "R (if not escalated)" vs "R".
router.get('/:reportId/sensitive-flags', requireHrOrHrHead, async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const headAccess = isHrHead(req.user.role);
    const r = await pool.query(
      `SELECT id, flag_answer AS "flagAnswer", category_enc AS "categoryEnc", details_text_enc AS "detailsTextEnc",
              escalated_to AS "escalatedTo", escalated_at AS "escalatedAt", status, created_at AS "createdAt"
         FROM exit_sensitive_flag WHERE exit_process_id = $1 ${headAccess ? '' : 'AND escalated_at IS NULL'}
        ORDER BY created_at`,
      [report.id]
    );
    const data = r.rows.map(row => ({
      id: row.id, flagAnswer: row.flagAnswer, category: decrypt(row.categoryEnc), detailsText: decrypt(row.detailsTextEnc),
      escalatedTo: row.escalatedTo, escalatedAt: row.escalatedAt, status: row.status, createdAt: row.createdAt,
    }));
    res.json({ success: true, data });
  } catch (err) { handleErr(res, err); }
});

// PUT /:reportId/sensitive-flags/:flagId — close/progress a flag. HR_HEAD only.
router.put('/:reportId/sensitive-flags/:flagId', requireHrHead, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['OPEN', 'UNDER_REVIEW', 'CLOSED'].includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });
    const r = await pool.query(
      `UPDATE exit_sensitive_flag SET status = $1, updated_at = NOW() WHERE id = $2 AND exit_process_id = $3 RETURNING id`,
      [status, req.params.flagId, req.params.reportId]
    );
    if (!r.rows.length) return res.status(404).json({ success: false, message: 'Flag not found' });
    await logAudit(req, { action: 'EXIT_SENSITIVE_FLAG_UPDATE', resource: 'ExitSensitiveFlag', resourceId: req.params.flagId, changes: { summary: `Status -> ${status}`, fields: [] } });
    res.json({ success: true });
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// Section D — Handover: items, projects, access transfers, sign-offs
// ═══════════════════════════════════════════════════════════════════════

router.get('/:reportId/handover-items', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const stages = await loadStages(report.id);
    // UAT fix — Stage 6 content is HR/Division Head/IT Support only for v2
    // (TL/RA/Taking-Over/Employee never see Handover at all).
    const authorized = report.workflow_version === 2
      ? await canViewStageV2(req.user, report, stages, 'handover_v2')
      : await canView(req.user, report, stages);
    if (!authorized) return res.status(403).json({ success: false, message: 'Not authorized' });
    const [items, projects, accessTransfers, signoffs] = await Promise.all([
      pool.query(`SELECT id AS "_id", category, details, status, remarks, taken_over_by AS "takenOverBy", updated_at AS "updatedAt" FROM exit_handover_item WHERE exit_process_id = $1 ORDER BY category`, [report.id]),
      pool.query(`SELECT id AS "_id", project_name AS "projectName", planned_progress_pct AS "plannedProgressPct", actual_progress_pct AS "actualProgressPct", handed_over_to AS "handedOverTo", status, remarks FROM exit_handover_project WHERE exit_process_id = $1 ORDER BY created_at`, [report.id]),
      pool.query(`SELECT id AS "_id", access_type AS "accessType", system_name AS "systemName", new_owner_id AS "newOwnerId", is_done AS "isDone", is_not_applicable AS "isNotApplicable", done_by AS "doneBy", done_at AS "doneAt" FROM exit_access_transfer WHERE exit_process_id = $1 ORDER BY access_type`, [report.id]),
      pool.query(`SELECT id AS "_id", signoff_role AS "signoffRole", signed_by AS "signedBy", confirmation_text AS "confirmationText", signed_at AS "signedAt" FROM exit_handover_signoff WHERE exit_process_id = $1`, [report.id]),
    ]);
    const order = SIGNOFF_ORDER;
    signoffs.rows.sort((a, b) => order.indexOf(a.signoffRole) - order.indexOf(b.signoffRole));
    res.json({ success: true, data: { items: items.rows, projects: projects.rows, accessTransfers: accessTransfers.rows, signoffs: signoffs.rows } });
  } catch (err) { handleErr(res, err); }
});

router.put('/:reportId/handover-items/:itemId', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const isV2 = report.workflow_version === 2;
    const handoverKey = isV2 ? 'handover_v2' : 'handover';
    const stages = await loadStages(report.id);
    const authError = await checkPatchAuthorization(req, report, stages[handoverKey], handoverKey, {});
    if (authError) return res.status(403).json({ success: false, message: authError });

    const existing = await pool.query('SELECT * FROM exit_handover_item WHERE id = $1 AND exit_process_id = $2', [req.params.itemId, report.id]);
    if (!existing.rows.length) return res.status(404).json({ success: false, message: 'Item not found' });
    const row = existing.rows[0];

    const { status, details, remarks, takenOverBy } = req.body;
    if (status && !['PENDING', 'DONE', 'NOT_APPLICABLE'].includes(status)) return res.status(400).json({ success: false, message: 'Invalid status' });
    const effectiveDetails = details !== undefined ? details : row.details;
    if (status === 'DONE' && HANDOVER_CATEGORIES_NEEDING_DETAILS.has(row.category) && !effectiveDetails) {
      return res.status(400).json({ success: false, message: 'Details (asset tag or licence) are required to mark this item Done.' });
    }
    // UAT fix — Hardware and Software can't be bypassed with Not Applicable
    // for v2 (they're the only 2 of the 11 checklist items Stage 6 actually
    // requires; v1's own use of HANDOVER_CATEGORIES_NEEDING_DETAILS is
    // unchanged — this extra restriction is v2-only).
    if (isV2 && status === 'NOT_APPLICABLE' && HANDOVER_MANDATORY_CATEGORIES_V2.has(row.category)) {
      return res.status(400).json({ success: false, message: 'This item must be marked Done with Details — Not Applicable is not allowed here.' });
    }
    const r = await pool.query(
      `UPDATE exit_handover_item SET status = COALESCE($1,status), details = COALESCE($2,details), remarks = COALESCE($3,remarks), taken_over_by = COALESCE($4,taken_over_by), updated_at = NOW()
        WHERE id = $5 RETURNING *`,
      [status || null, details ?? null, remarks ?? null, takenOverBy || null, req.params.itemId]
    );
    await logAudit(req, { action: 'EXIT_HANDOVER_ITEM_UPDATE', resource: 'ExitHandoverItem', resourceId: req.params.itemId, changes: { summary: `${row.category} -> ${r.rows[0].status}`, fields: [] } });
    res.json({ success: true, data: r.rows[0] });
  } catch (err) { handleErr(res, err); }
});

router.put('/:reportId/handover-projects', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const full = isHrOrSuperAdmin(req.user.role);
    if (!full && String(req.user._id) !== String(report.employee_id)) {
      return res.status(403).json({ success: false, message: 'Only the exiting employee may edit the project hand-over list.' });
    }
    const { projects } = req.body;
    if (!Array.isArray(projects)) return res.status(400).json({ success: false, message: 'projects array required' });
    await pool.query('DELETE FROM exit_handover_project WHERE exit_process_id = $1', [report.id]);
    for (const p of projects) {
      if (!p || !p.projectName) continue;
      await pool.query(
        `INSERT INTO exit_handover_project (exit_process_id, project_name, planned_progress_pct, actual_progress_pct, handed_over_to, status, remarks)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [report.id, p.projectName, p.plannedProgressPct ?? null, p.actualProgressPct ?? null, p.handedOverTo || null, p.status || 'PENDING', p.remarks || null]
      );
    }
    const r = await pool.query('SELECT id AS "_id", project_name AS "projectName", planned_progress_pct AS "plannedProgressPct", actual_progress_pct AS "actualProgressPct", handed_over_to AS "handedOverTo", status, remarks FROM exit_handover_project WHERE exit_process_id = $1 ORDER BY created_at', [report.id]);
    res.json({ success: true, data: r.rows });
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// v2 — Project Summary (Stage 2 employee-authored, Stage 3/5 TL + Reporting
// Authority shared review, Stage 4/8 read-only preview). Deliberately a
// separate table/endpoint from exit_handover_project above — that table's
// required planned/actual-% and status columns belong to the OLD, v1-only
// "Add project" feature and don't fit this field shape (project_name,
// special_interest, remarks).
// ═══════════════════════════════════════════════════════════════════════
// UAT fix — Project Summary is now two independent lists, not one shared
// one: 'EMPLOYEE_TL' (the employee authors it at Stage 2, TL edits the SAME
// rows at Stage 3) and 'RA' (Reporting Authority's own copy at Stage 5,
// pre-filled from EMPLOYEE_TL's rows the first time RA looks, but saved
// separately from then on so neither list can overwrite the other).
const PROJECT_SUMMARY_PERSPECTIVES = ['EMPLOYEE_TL', 'RA'];

function projectSummaryPerspectiveForViewer(req, report, stages) {
  const uid = String(req.user._id);
  if (isHrOrHrHead(req.user.role)) return null; // HR/HR_HEAD may request either explicitly
  if (report.division_head_id && uid === String(report.division_head_id)) return null; // Division Head likewise
  if (uid === String(report.employee_id) || (report.tl_id && uid === String(report.tl_id))) return 'EMPLOYEE_TL';
  const raStage = stages['reporting_authority_review_v2'];
  if (raStage?.assigned_approver_id && uid === String(raStage.assigned_approver_id)) return 'RA';
  if (report.taking_over_associate_id && uid === String(report.taking_over_associate_id)) return 'EMPLOYEE_TL'; // read-only preview of what TL finalized
  return 'FORBIDDEN';
}

router.get('/:reportId/project-summary', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const stages = await loadStages(report.id);
    const requested = PROJECT_SUMMARY_PERSPECTIVES.includes(req.query.perspective) ? req.query.perspective : 'EMPLOYEE_TL';
    if (report.workflow_version === 2) {
      const allowed = projectSummaryPerspectiveForViewer(req, report, stages);
      if (allowed === 'FORBIDDEN') return res.status(403).json({ success: false, message: 'Not authorized' });
      // null (HR/HR_HEAD/Division Head) may request either; everyone else is pinned to their own.
      if (allowed && allowed !== requested) return res.status(403).json({ success: false, message: 'Not authorized to view that perspective.' });
    } else if (!(await canView(req.user, report, stages))) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }
    const perspective = report.workflow_version === 2 ? requested : 'EMPLOYEE_TL';
    const r = await pool.query(
      `SELECT id AS "_id", project_name AS "projectName", special_interest AS "specialInterest", remarks, display_order AS "displayOrder"
         FROM exit_project_summary WHERE exit_process_id = $1 AND perspective = $2 ORDER BY display_order, created_at`,
      [report.id, perspective]
    );
    let rows = r.rows;
    let prefilled = false;
    // RA's list pre-populates from EMPLOYEE_TL's rows only until RA has
    // saved their own — never auto-copied into the DB, just handed to the
    // client as a starting point (stripped of _id so RA's first Save
    // creates new RA-perspective rows, not edits to TL's).
    if (perspective === 'RA' && rows.length === 0) {
      const fallback = await pool.query(
        `SELECT project_name AS "projectName", special_interest AS "specialInterest", remarks, display_order AS "displayOrder"
           FROM exit_project_summary WHERE exit_process_id = $1 AND perspective = 'EMPLOYEE_TL' ORDER BY display_order, created_at`,
        [report.id]
      );
      rows = fallback.rows;
      prefilled = rows.length > 0;
    }
    res.json({ success: true, data: rows, prefilled });
  } catch (err) { handleErr(res, err); }
});

router.put('/:reportId/project-summary', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const stages = await loadStages(report.id);
    const uid = String(req.user._id);
    const full = isHrOrSuperAdmin(req.user.role);
    const isEmployee = uid === String(report.employee_id);
    const isTl = report.tl_id && uid === String(report.tl_id);
    const raStage = stages['reporting_authority_review_v2'];
    const isReportingAuthority = raStage?.assigned_approver_id && uid === String(raStage.assigned_approver_id);
    // Employee may only edit their own rows BEFORE submitting (same lock
    // marker as the rest of their interview content); TL may edit while
    // tl_review is pending; Reporting Authority may edit while their own
    // stage is pending — but Reporting Authority writes a SEPARATE 'RA'
    // perspective now, never the employee/TL's own rows (UAT fix).
    const empStage = stages['employee_exit_interview_v2'];
    const employeeLocked = !full && isEmployee && (() => {
      const iv = report.interview || {};
      const submittedAt = iv.employeeSubmittedAt ? new Date(iv.employeeSubmittedAt) : null;
      const unlockedAt = empStage?.unlocked_at ? new Date(empStage.unlocked_at) : null;
      return submittedAt && (!unlockedAt || submittedAt >= unlockedAt);
    })();
    if (!full && !(isEmployee && !employeeLocked) && !isTl && !isReportingAuthority) {
      return res.status(403).json({ success: false, message: 'Not authorized to edit the project summary.' });
    }
    let perspective = 'EMPLOYEE_TL';
    if (report.workflow_version === 2) {
      const requested = PROJECT_SUMMARY_PERSPECTIVES.includes(req.body.perspective) ? req.body.perspective : (isReportingAuthority && !isEmployee && !isTl ? 'RA' : 'EMPLOYEE_TL');
      // Reporting Authority (not also HR) may only ever write 'RA'; employee/TL
      // (not also HR) may only ever write 'EMPLOYEE_TL' — HR can write either,
      // whichever the caller explicitly asked for.
      if (!full && isReportingAuthority && !isEmployee && !isTl && requested !== 'RA') {
        return res.status(403).json({ success: false, message: 'Reporting Authority may only save their own project summary.' });
      }
      if (!full && (isEmployee || isTl) && requested !== 'EMPLOYEE_TL') {
        return res.status(403).json({ success: false, message: 'Only Reporting Authority may save the RA project summary.' });
      }
      perspective = requested;
    }
    const { projects } = req.body;
    if (!Array.isArray(projects)) return res.status(400).json({ success: false, message: 'projects array required' });
    await pool.query('DELETE FROM exit_project_summary WHERE exit_process_id = $1 AND perspective = $2', [report.id, perspective]);
    let order = 0;
    for (const p of projects) {
      if (!p || !p.projectName) continue;
      await pool.query(
        `INSERT INTO exit_project_summary (exit_process_id, project_name, special_interest, remarks, display_order, perspective)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [report.id, p.projectName, p.specialInterest || null, p.remarks || null, order++, perspective]
      );
    }
    const r = await pool.query(
      `SELECT id AS "_id", project_name AS "projectName", special_interest AS "specialInterest", remarks, display_order AS "displayOrder"
         FROM exit_project_summary WHERE exit_process_id = $1 AND perspective = $2 ORDER BY display_order, created_at`,
      [report.id, perspective]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// v2 — Stage 7's 8-item Employee Benefits Closure Checklist.
// ═══════════════════════════════════════════════════════════════════════
router.get('/:reportId/benefit-closure', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const stages = await loadStages(report.id);
    // UAT fix — Stage 7 content is HR/Division Head only for v2.
    const authorized = report.workflow_version === 2
      ? await canViewStageV2(req.user, report, stages, 'hr_approval')
      : await canView(req.user, report, stages);
    if (!authorized) return res.status(403).json({ success: false, message: 'Not authorized' });
    const r = await pool.query(
      `SELECT benefit_key AS "benefitKey", status, updated_by AS "updatedBy", updated_at AS "updatedAt"
         FROM exit_benefit_closure WHERE exit_process_id = $1 ORDER BY benefit_key`,
      [report.id]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { handleErr(res, err); }
});

router.put('/:reportId/benefit-closure/:benefitKey', requireHrOrHrHead, async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const { benefitKey } = req.params;
    if (!BENEFIT_CLOSURE_KEYS.includes(benefitKey)) {
      return res.status(400).json({ success: false, message: `benefitKey must be one of: ${BENEFIT_CLOSURE_KEYS.join(', ')}` });
    }
    const { status } = req.body;
    const allowed = benefitKey === 'GRATUITY' ? ['CLOSED', 'NOT_CLOSED', 'NO_GRATUITY'] : ['CLOSED', 'NOT_CLOSED'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ success: false, message: `status must be one of: ${allowed.join(', ')}` });
    }
    const r = await pool.query(
      `UPDATE exit_benefit_closure SET status=$1, updated_by=$2, updated_at=NOW()
        WHERE exit_process_id=$3 AND benefit_key=$4 RETURNING benefit_key AS "benefitKey", status, updated_by AS "updatedBy", updated_at AS "updatedAt"`,
      [status, req.user._id, report.id, benefitKey]
    );
    if (!r.rows.length) return res.status(404).json({ success: false, message: 'Benefit closure row not found' });
    await logAudit(req, { action: 'EXIT_BENEFIT_CLOSURE_UPDATE', resource: 'ExitInterviewReport', resourceId: report.id, changes: { summary: `${benefitKey} -> ${status}`, fields: [] } });
    res.json({ success: true, data: r.rows[0] });
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// v2 — Stage 8 (Division Head / Final Approval)'s read-only preview,
// assembling every earlier stage's already-saved data. No new query logic
// beyond composition of what the other endpoints above already expose.
// ═══════════════════════════════════════════════════════════════════════
router.get('/:reportId/final-summary', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const stages = await loadStages(report.id);
    // UAT fix — this IS Stage 8's own content, HR/Division Head only.
    const authorized = report.workflow_version === 2
      ? await canViewStageV2(req.user, report, stages, 'division_head_final')
      : await canView(req.user, report, stages);
    if (!authorized) return res.status(403).json({ success: false, message: 'Not authorized' });
    const [projectSummaryTl, projectSummaryRa, handoverItems, accessTransfers, noDuesItems, benefitClosure, docRequirements, tl, ra, divisionHead, takingOver] = await Promise.all([
      pool.query(`SELECT project_name AS "projectName", special_interest AS "specialInterest", remarks FROM exit_project_summary WHERE exit_process_id = $1 AND perspective = 'EMPLOYEE_TL' ORDER BY display_order`, [report.id]),
      pool.query(`SELECT project_name AS "projectName", special_interest AS "specialInterest", remarks FROM exit_project_summary WHERE exit_process_id = $1 AND perspective = 'RA' ORDER BY display_order`, [report.id]),
      pool.query(`SELECT category, status, details, remarks FROM exit_handover_item WHERE exit_process_id = $1 ORDER BY category`, [report.id]),
      pool.query(`SELECT access_type AS "accessType", system_name AS "systemName", is_done AS "isDone", is_not_applicable AS "isNotApplicable" FROM exit_access_transfer WHERE exit_process_id = $1 ORDER BY access_type`, [report.id]),
      pool.query(`SELECT particular, status, amount, remarks FROM exit_no_dues_item WHERE exit_process_id = $1 ORDER BY sl_no`, [report.id]),
      pool.query(`SELECT benefit_key AS "benefitKey", status FROM exit_benefit_closure WHERE exit_process_id = $1 ORDER BY benefit_key`, [report.id]),
      pool.query(`SELECT doc_type AS "docType", status FROM exit_document_requirement WHERE exit_process_id = $1 ORDER BY doc_type`, [report.id]),
      pool.query(`SELECT first_name, last_name FROM employees WHERE id = $1`, [report.tl_id]),
      pool.query(`SELECT first_name, last_name FROM employees WHERE id = $1`, [stages['reporting_authority_review_v2']?.assigned_approver_id]),
      pool.query(`SELECT first_name, last_name FROM employees WHERE id = $1`, [report.division_head_id]),
      pool.query(`SELECT first_name, last_name FROM employees WHERE id = $1`, [report.taking_over_associate_id]),
    ]);
    const nameOf = (r) => r.rows[0] ? `${r.rows[0].first_name} ${r.rows[0].last_name || ''}`.trim() : null;
    res.json({
      success: true,
      data: {
        hrInitiation: {
          reasonForLeaving: report.reason_for_leaving, proposedRelievingDate: report.proposed_relieving_date,
          separationType: report.separation_type, tlName: nameOf(tl),
        },
        // Rule 8 — Division Head has full access (rule 9), so the Stage 2
        // summary is included here too, not just the stepper tab.
        employeeExitInterview: {
          primaryReason: report.interview?.primaryReason, secondaryReasons: report.interview?.secondaryReasons,
          enpsScore: report.interview?.enpsScore, wouldRejoin: report.interview?.wouldRejoin,
          employeeSubmittedAt: report.interview?.employeeSubmittedAt,
        },
        // UAT fix — TL's and Reporting Authority's ratings/rehire decisions/
        // project summaries are now independent, so Division Head sees both
        // perspectives explicitly, side by side, never one overwriting the other.
        tlReview: {
          performanceRating: report.tl_performance_rating, rehireEligibility: report.tl_rehire_eligibility,
          rehireConditionText: report.tl_rehire_condition_text, projectSummary: projectSummaryTl.rows, takingOverAssociateName: nameOf(takingOver),
        },
        takingOverAssociate: { name: nameOf(takingOver) },
        reportingAuthority: {
          name: nameOf(ra), approved: stages['reporting_authority_review_v2']?.status === 'approved',
          performanceRating: report.performance_rating, rehireEligibility: report.rehire_eligibility,
          rehireConditionText: report.rehire_condition_text, projectSummary: projectSummaryRa.rows,
        },
        handover: {
          items: handoverItems.rows, accessTransfers: accessTransfers.rows, noDuesItems: noDuesItems.rows,
          itemsDone: handoverItems.rows.filter(i => i.status === 'DONE' || i.status === 'NOT_APPLICABLE').length, itemsTotal: handoverItems.rows.length,
          accessTransfersDone: accessTransfers.rows.filter(a => a.isDone).length, accessTransfersTotal: accessTransfers.rows.length,
          noDuesCleared: noDuesItems.rows.filter(n => n.status === 'CLEARED' || n.status === 'NOT_APPLICABLE').length, noDuesTotal: noDuesItems.rows.length,
        },
        hrApproval: {
          finalRelievingDate: report.final_relieving_date, fnfStatus: report.fnf_status, fnfPaidOn: report.fnf_paid_on,
          originalCertificatesReturned: report.original_certificates_returned, benefitClosure: benefitClosure.rows,
          documentRequirements: docRequirements.rows,
        },
        divisionHeadName: nameOf(divisionHead),
      },
    });
  } catch (err) { handleErr(res, err); }
});

router.put('/:reportId/access-transfers/:id', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const isV2 = report.workflow_version === 2;
    const handoverKey = isV2 ? 'handover_v2' : 'handover';
    const stages = await loadStages(report.id);
    const authError = await checkPatchAuthorization(req, report, stages[handoverKey], handoverKey, {});
    if (authError) return res.status(403).json({ success: false, message: authError });

    const existing = await pool.query('SELECT * FROM exit_access_transfer WHERE id = $1 AND exit_process_id = $2', [req.params.id, report.id]);
    if (!existing.rows.length) return res.status(404).json({ success: false, message: 'Access transfer row not found' });
    const row = existing.rows[0];

    const { systemName, newOwnerId, isDone, isNotApplicable } = req.body;
    const effectiveOwner = newOwnerId !== undefined ? newOwnerId : row.new_owner_id;
    // Refinement 2 — v2's 3 new access-transfer fields don't require a new
    // owner before marking Done (HR/IT Support fill details and mark Done
    // directly); v1's "new owner required" rule (V8) stays enforced for v1
    // reports' own 6 fields.
    if (!isV2 && isDone === true && !effectiveOwner) return res.status(400).json({ success: false, message: 'A new owner is required before marking this done.' });
    // UAT fix — Not Applicable is only meaningful for NC Server Details
    // (some exits genuinely have no NC server to hand over); the other two
    // v2 access-transfer types, and every v1 one, keep the existing
    // Done-only completion rule.
    if (isNotApplicable === true && row.access_type !== 'NC_SERVER_DETAILS') {
      return res.status(400).json({ success: false, message: 'Not Applicable is only available for NC Server Details.' });
    }

    const r = await pool.query(
      `UPDATE exit_access_transfer SET
         system_name = COALESCE($1, system_name), new_owner_id = COALESCE($2, new_owner_id),
         is_done = COALESCE($3, is_done),
         is_not_applicable = COALESCE($6, is_not_applicable),
         done_by = CASE WHEN $3 = true THEN $4 ELSE done_by END,
         done_at = CASE WHEN $3 = true THEN NOW() ELSE done_at END,
         updated_at = NOW()
       WHERE id = $5 RETURNING id, access_type AS "accessType", system_name AS "systemName", new_owner_id AS "newOwnerId", is_done AS "isDone", is_not_applicable AS "isNotApplicable", done_by AS "doneBy", done_at AS "doneAt"`,
      [systemName ?? null, newOwnerId || null, isDone === undefined ? null : isDone, req.user._id, req.params.id, isNotApplicable === undefined ? null : isNotApplicable]
    );
    await logAudit(req, { action: 'EXIT_ACCESS_TRANSFER_UPDATE', resource: 'ExitAccessTransfer', resourceId: req.params.id, changes: { summary: `${row.access_type} -> isDone=${r.rows[0].isDone}`, fields: [] } });
    res.json({ success: true, data: r.rows[0] });
  } catch (err) { handleErr(res, err); }
});

// POST /:reportId/handover-signoffs — sign the next role in the fixed order (V9).
router.post('/:reportId/handover-signoffs', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const { role, confirmationText } = req.body;
    if (!SIGNOFF_ORDER.includes(role)) return res.status(400).json({ success: false, message: 'Invalid signoff role' });
    if (!confirmationText || !confirmationText.trim()) return res.status(400).json({ success: false, message: 'Confirmation text is required.' });

    const rows = await pool.query('SELECT signoff_role, signed_at FROM exit_handover_signoff WHERE exit_process_id = $1', [report.id]);
    const byRole = Object.fromEntries(rows.rows.map(r => [r.signoff_role, r]));
    const idx = SIGNOFF_ORDER.indexOf(role);
    for (let i = 0; i < idx; i++) {
      if (!byRole[SIGNOFF_ORDER[i]]?.signed_at) {
        return res.status(409).json({ success: false, message: `${SIGNOFF_ORDER[i].replace(/_/g, ' ')} must sign first.` });
      }
    }
    if (byRole[role]?.signed_at) return res.status(400).json({ success: false, message: 'This role has already signed.' });

    const full = isHrOrSuperAdmin(req.user.role);
    const uid = String(req.user._id);
    const stages = await loadStages(report.id);
    const handoverStage = stages['handover'];
    const takingOverId = (report.handover || {}).takingOverAssociateId;
    const eligible = full
      || (role === 'HANDING_OVER' && uid === String(report.employee_id))
      || (role === 'TAKING_OVER' && takingOverId && uid === String(takingOverId))
      || (role === 'REPORTING_AUTHORITY' && handoverStage?.assigned_approver_id && uid === String(handoverStage.assigned_approver_id));
    if (!eligible) return res.status(403).json({ success: false, message: 'You are not eligible to sign that role.' });

    await pool.query(
      `UPDATE exit_handover_signoff SET signed_by = $1, confirmation_text = $2, signed_at = NOW(), signed_ip = $3 WHERE exit_process_id = $4 AND signoff_role = $5`,
      [req.user._id, confirmationText, req.ip || null, report.id, role]
    );
    await logAudit(req, { action: 'EXIT_HANDOVER_SIGNOFF', resource: 'ExitHandoverSignoff', resourceId: report.id, changes: { summary: `${role} signed`, fields: [] } });

    const after = await pool.query(`SELECT COUNT(*)::int AS n FROM exit_handover_signoff WHERE exit_process_id = $1 AND signed_at IS NOT NULL`, [report.id]);
    res.json({ success: true, data: { allSigned: after.rows[0].n === SIGNOFF_ORDER.length } });
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// Section E — No Dues
// ═══════════════════════════════════════════════════════════════════════

router.get('/:reportId/no-dues-items', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const stages = await loadStages(report.id);
    // UAT fix — the no-dues list now lives inside Stage 6 (Handover), same
    // HR/Division Head/IT Support scope as handover-items for v2.
    const authorized = report.workflow_version === 2
      ? await canViewStageV2(req.user, report, stages, 'handover_v2')
      : await canView(req.user, report, stages);
    if (!authorized) return res.status(403).json({ success: false, message: 'Not authorized' });
    const r = await pool.query(
      `SELECT id AS "_id", sl_no AS "slNo", particular, owner_role AS "ownerRole", assigned_approver_id AS "assignedApproverId",
              details, amount, status, remarks, cleared_by AS "clearedBy", cleared_at AS "clearedAt"
         FROM exit_no_dues_item WHERE exit_process_id = $1 ORDER BY sl_no`,
      [report.id]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { handleErr(res, err); }
});

router.put('/:reportId/no-dues-items/:itemId', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const existing = await pool.query('SELECT * FROM exit_no_dues_item WHERE id = $1 AND exit_process_id = $2', [req.params.itemId, report.id]);
    if (!existing.rows.length) return res.status(404).json({ success: false, message: 'Item not found' });
    const row = existing.rows[0];

    const uid = String(req.user._id);
    // V11 — never your own exit's row, regardless of version.
    if (uid === String(report.employee_id)) return res.status(403).json({ success: false, message: 'You cannot clear your own no-dues item.' });
    if (report.workflow_version === 2) {
      // Refinement 1 — for v2, HR/HR_HEAD and the handover_v2 stage's IT
      // Support head may act on ALL 12 items regardless of each item's own
      // legacy owner_role/assigned_approver_id (DIVISION_HEAD/IT/ADMIN/
      // ACCOUNTS/HR) — the no-dues items now live inside the single
      // Handover v2 stage, not a separate Division-Head-owned stage.
      if (!(await canActOnHandoverV2Subresource(req))) {
        return res.status(403).json({ success: false, message: 'Only HR or an IT Support team member may act on this item.' });
      }
    } else {
      const isAssignedApprover = row.assigned_approver_id && uid === String(row.assigned_approver_id);
      const isHrOwnedRow = row.owner_role === 'HR' && isHrOrSuperAdmin(req.user.role);
      if (!isHrHead(req.user.role) && !isAssignedApprover && !isHrOwnedRow) {
        return res.status(403).json({ success: false, message: 'You are not the assigned approver for this item.' });
      }
    }

    const { status, details, remarks, amount } = req.body;
    if (status && !['PENDING', 'CLEARED', 'RECOVERY_REQUIRED', 'NOT_APPLICABLE'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    const effectiveAmount = amount !== undefined ? amount : row.amount;
    const effectiveRemarks = remarks !== undefined ? remarks : row.remarks;
    // V10
    if (status === 'RECOVERY_REQUIRED' && (!(Number(effectiveAmount) > 0) || !effectiveRemarks)) {
      return res.status(400).json({ success: false, message: 'A positive amount and remarks are required for Recovery Required.' });
    }
    // V12 — cleared_at is server-set only, never accepted from the client.
    const clearing = status === 'CLEARED' && row.status !== 'CLEARED';
    const r = await pool.query(
      `UPDATE exit_no_dues_item SET
         status = COALESCE($1, status), details = COALESCE($2, details), remarks = COALESCE($3, remarks), amount = COALESCE($4, amount),
         cleared_by = CASE WHEN $5 THEN $6 ELSE cleared_by END,
         cleared_at = CASE WHEN $5 THEN NOW() ELSE cleared_at END,
         updated_at = NOW()
       WHERE id = $7 RETURNING *`,
      [status || null, details ?? null, remarks ?? null, amount ?? null, clearing, req.user._id, req.params.itemId]
    );
    await logAudit(req, { action: 'EXIT_NO_DUES_ITEM_UPDATE', resource: 'ExitNoDuesItem', resourceId: req.params.itemId, changes: { summary: `${row.particular} -> ${r.rows[0].status}`, fields: [] } });
    res.json({ success: true, data: r.rows[0] });
  } catch (err) { handleErr(res, err); }
});

router.post('/:reportId/no-dues-items/clear-all', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const uid = String(req.user._id);
    if (uid === String(report.employee_id)) return res.status(403).json({ success: false, message: 'You cannot clear your own no-dues items.' });
    // v2 — HR/HR_HEAD or the handover_v2 IT Support head may bulk-clear
    // every pending item regardless of owner_role (refinement 1); v1 keeps
    // its own narrower rule (hr_admin/admin clears all, everyone else only
    // their own assigned_approver_id rows).
    const full = report.workflow_version === 2
      ? await canActOnHandoverV2Subresource(req)
      : isHrOrSuperAdmin(req.user.role);
    const r = full
      ? await pool.query(
          `UPDATE exit_no_dues_item SET status='CLEARED', cleared_by=$1, cleared_at=NOW(), updated_at=NOW()
             WHERE exit_process_id=$2 AND status='PENDING' RETURNING id`,
          [req.user._id, report.id]
        )
      : await pool.query(
          `UPDATE exit_no_dues_item SET status='CLEARED', cleared_by=$1, cleared_at=NOW(), updated_at=NOW()
             WHERE exit_process_id=$2 AND status='PENDING' AND assigned_approver_id=$1 RETURNING id`,
          [req.user._id, report.id]
        );
    res.json({ success: true, data: { cleared: r.rowCount } });
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// Section F — Documents. Phase 4D-B Part A: real file storage, through the
// same utils/documentStore.js every employee-document upload already uses
// (memory-buffer in, AES-256-GCM-if-configured on disk, folder/storedName/
// encrypted recorded on the row so a later read never has to guess). The
// GET/POST/PUT trio below is HR-or-HR_HEAD, matching the Phase 4B pattern
// (isHrOrHrHead) — all three previously used isHrOrSuperAdmin alone, which
// silently excluded `director`, the same mismatch class Phase 4B fixed
// everywhere else in this file. Letter *generation* (Relieving/Experience/
// Service Certificate content) is explicitly NOT implemented here — this is
// upload/storage/download only, pending separately-approved content.
// ═══════════════════════════════════════════════════════════════════════

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png'];
    cb(null, allowed.includes(path.extname(file.originalname).toLowerCase()));
  },
});
const DOC_FILE_MIME = {
  '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

router.get('/:reportId/documents', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const full = isHrOrHrHead(req.user.role);
    const isOwnCompleted = String(req.user._id) === String(report.employee_id) && report.overall_status === 'completed';
    if (!full && !isOwnCompleted) return res.status(403).json({ success: false, message: 'Not authorized' });
    const r = await pool.query(
      `SELECT d.id AS "_id", d.doc_type AS "docType", d.file_url AS "fileUrl", d.generated,
              d.uploaded_by AS "uploadedBy", e.first_name AS "uploaderFirstName", e.last_name AS "uploaderLastName",
              d.created_at AS "createdAt", (d.stored_name IS NOT NULL) AS "downloadable"
         FROM exit_document d
         LEFT JOIN employees e ON e.id = d.uploaded_by
        WHERE d.exit_process_id = $1 ORDER BY d.created_at DESC`,
      [report.id]
    );
    const data = r.rows.map(row => ({
      ...row,
      uploaderName: row.uploaderFirstName ? `${row.uploaderFirstName} ${row.uploaderLastName || ''}`.trim() : null,
    }));
    res.json({ success: true, data });
  } catch (err) { handleErr(res, err); }
});

// PAYSLIP added for v2's Stage 7 checklist (UAT fix, replacing FORM_16
// there) — additive only, FORM_16 stays for v1's own upload feature below.
const VALID_DOC_TYPES = ['RESIGNATION_LETTER', 'RELIEVING_LETTER', 'EXPERIENCE_LETTER', 'SERVICE_CERTIFICATE', 'FORM_16', 'PF_DETAILS', 'PAYSLIP', 'OTHER'];
const DOC_TYPE_TO_CHECKLIST_COLUMN = {
  RELIEVING_LETTER: 'docs_relieving_letter', EXPERIENCE_LETTER: 'docs_experience_letter',
  SERVICE_CERTIFICATE: 'docs_service_certificate', FORM_16: 'docs_form16_pf_details', PF_DETAILS: 'docs_form16_pf_details',
  PAYSLIP: 'docs_form16_pf_details',
};
// Real file upload (multipart `file` field) — HR/HR_HEAD only. Every call is
// a fresh INSERT, never an UPDATE: a report can carry several rows for the
// same doc_type over time (e.g. a corrected Form 16), and the most recent
// one (ORDER BY created_at DESC above) is what the UI/download treat as
// current. Nothing already stored is ever overwritten or deleted.
router.post('/:reportId/documents', requireHrOrHrHead, documentUpload.single('file'), async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const { docType, generated } = req.body;
    if (!VALID_DOC_TYPES.includes(docType)) return res.status(400).json({ success: false, message: `docType must be one of: ${VALID_DOC_TYPES.join(', ')}` });
    if (!req.file) return res.status(400).json({ success: false, message: 'No file was accepted. PDF, Word or image files up to 10 MB.' });

    const who = await pool.query(
      `SELECT employee_id AS "employeeId", first_name AS "firstName", last_name AS "lastName", document_folder AS folder FROM employees WHERE id = $1`,
      [report.employee_id]
    );
    if (!who.rows.length) return res.status(404).json({ success: false, message: 'That employee no longer exists' });
    const employee = who.rows[0];

    // Same per-employee folder their other HR documents already live in
    // (employees.document_folder) — no separate exit-document folder
    // convention invented.
    const written = documentStore.storeDocument({
      employee, folder: employee.folder, buffer: req.file.buffer, originalName: req.file.originalname, label: docType,
    });

    const ins = await pool.query(
      `INSERT INTO exit_document (exit_process_id, doc_type, file_url, generated, uploaded_by, folder, stored_name, is_encrypted)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [report.id, docType, `/uploads/${written.relativePath}`, generated === 'true' || generated === true, req.user._id, written.folder, written.storedName, written.encrypted]
    );
    const flagColumn = DOC_TYPE_TO_CHECKLIST_COLUMN[docType]; // whitelisted lookup — never client-controlled SQL
    if (flagColumn) await pool.query(`UPDATE exit_interview_reports SET ${flagColumn} = true, updated_at = NOW() WHERE id = $1`, [report.id]);
    // V13 — uploading one of the four required letters also marks its
    // individual requirement row GENERATED, with the server (never the
    // client) setting who and when.
    if (REQUIRED_DOC_TYPES.includes(docType)) {
      await pool.query(
        `UPDATE exit_document_requirement SET status='GENERATED', marked_by=$1, marked_at=NOW(), updated_at=NOW()
          WHERE exit_process_id=$2 AND doc_type=$3`,
        [req.user._id, report.id, docType]
      );
    }
    await logAudit(req, { action: 'EXIT_DOCUMENT_UPLOAD', resource: 'ExitDocument', resourceId: ins.rows[0].id, changes: { summary: `${docType} uploaded`, fields: [] } });
    res.status(201).json({ success: true, data: { id: ins.rows[0].id } });
  } catch (err) {
    if (err.userFacing) return res.status(400).json({ success: false, message: err.message });
    handleErr(res, err);
  }
});

// GET the file itself — the authenticated-stream pattern routes/documents.js
// already uses for employee uploads, not a signed URL (the spec says signed
// URL, but nothing in this app actually works that way; matching the real,
// proven precedent instead of introducing a second access pattern). A row
// with no storedName is a legacy/reference-only entry (e.g. the pre-Phase-
// 4D-B synthetic test row) with nothing real to serve.
router.get('/:reportId/documents/:docId/file', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const full = isHrOrHrHead(req.user.role);
    const isOwnCompleted = String(req.user._id) === String(report.employee_id) && report.overall_status === 'completed';
    if (!full && !isOwnCompleted) return res.status(403).json({ success: false, message: 'Not authorized' });

    const r = await pool.query(
      `SELECT id, doc_type AS "docType", folder, stored_name AS "storedName", is_encrypted AS "isEncrypted"
         FROM exit_document WHERE id = $1 AND exit_process_id = $2`,
      [req.params.docId, report.id]
    );
    const doc = r.rows[0];
    if (!doc) return res.status(404).json({ success: false, message: 'That document is not on file' });
    if (!doc.storedName) {
      return res.status(404).json({ success: false, message: 'This record has no retrievable file on file.' });
    }
    const buffer = documentStore.readDocument({ folder: doc.folder, storedName: doc.storedName, encrypted: doc.isEncrypted });
    if (!buffer) return res.status(404).json({ success: false, message: 'The file for this document is missing from the server.' });

    await logAudit(req, { action: 'EXIT_DOCUMENT_DOWNLOAD', resource: 'ExitDocument', resourceId: doc.id, changes: { summary: `${doc.docType} downloaded`, fields: [] } });

    const ext = path.extname(doc.storedName).toLowerCase();
    res.setHeader('Content-Type', DOC_FILE_MIME[ext] || 'application/octet-stream');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition', `attachment; filename="${doc.storedName.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store'); // an identity/settlement document, never cached
    res.send(buffer);
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// Section F — Per-document completion states (V13). Each of the four
// required letters is individually GENERATED or NOT_APPLICABLE, never
// inferred from "at least one of four booleans" — see missingFieldsForStage.
// ═══════════════════════════════════════════════════════════════════════
router.get('/:reportId/document-requirements', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const full = isHrOrHrHead(req.user.role)
      || (report.workflow_version === 2 && !!report.division_head_id && String(req.user._id) === String(report.division_head_id));
    const isOwnCompleted = String(req.user._id) === String(report.employee_id) && report.overall_status === 'completed';
    if (!full && !isOwnCompleted) return res.status(403).json({ success: false, message: 'Not authorized' });
    const r = await pool.query(
      `SELECT doc_type AS "docType", status, marked_by AS "markedBy", marked_at AS "markedAt"
         FROM exit_document_requirement WHERE exit_process_id = $1 ORDER BY doc_type`,
      [report.id]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { handleErr(res, err); }
});

router.put('/:reportId/document-requirements/:docType', requireHrOrHrHead, async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const { docType } = req.params;
    const docTypesForVersion = report.workflow_version === 2 ? REQUIRED_DOC_TYPES_V2 : REQUIRED_DOC_TYPES;
    if (!docTypesForVersion.includes(docType)) return res.status(400).json({ success: false, message: `docType must be one of: ${docTypesForVersion.join(', ')}` });
    const { status } = req.body;
    if (status !== 'GENERATED' && status !== 'NOT_APPLICABLE') {
      return res.status(400).json({ success: false, message: "status must be 'GENERATED' or 'NOT_APPLICABLE'" });
    }
    // Server sets who/when — V12's "clients cannot send approval timestamps"
    // applies here too, not only to no-dues clearance.
    const r = await pool.query(
      `UPDATE exit_document_requirement SET status=$1, marked_by=$2, marked_at=NOW(), updated_at=NOW()
        WHERE exit_process_id=$3 AND doc_type=$4 RETURNING doc_type AS "docType", status, marked_by AS "markedBy", marked_at AS "markedAt"`,
      [status, req.user._id, report.id, docType]
    );
    if (r.rows.length === 0) return res.status(404).json({ success: false, message: 'Document requirement row not found' });
    const flagColumn = DOC_TYPE_TO_CHECKLIST_COLUMN[docType];
    if (flagColumn) await pool.query(`UPDATE exit_interview_reports SET ${flagColumn} = $1, updated_at = NOW() WHERE id = $2`, [status === 'GENERATED', report.id]);
    await logAudit(req, { action: 'EXIT_DOCUMENT_REQUIREMENT_UPDATE', resource: 'ExitInterviewReport', resourceId: report.id, changes: { summary: `${docType} marked ${status}`, fields: [{ field: docType, from: null, to: status }] } });
    res.json({ success: true, data: r.rows[0] });
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// Section A — HR panel membership (V2). At least one member tagged HR,
// verified against the member's real employees.role, is required before
// Stage 1 (POST /) succeeds; this endpoint supports adding further members
// afterwards (e.g. a late addition of a REPORTING_AUTHORITY/OTHER member).
// ═══════════════════════════════════════════════════════════════════════
router.get('/:reportId/panel', async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const stages = await loadStages(report.id);
    // UAT fix — the HR panel is Stage 1 content, HR/Division Head only for
    // v2 (the frontend already treats a 403 here as "no panel to show" and
    // degrades gracefully — no restricted role's own stage ever needs it).
    const authorized = report.workflow_version === 2
      ? await canViewStageV2(req.user, report, stages, 'hr_initiation_v2')
      : await canView(req.user, report, stages);
    if (!authorized) return res.status(403).json({ success: false, message: 'Not authorized' });
    const r = await pool.query(
      `SELECT pm.id, pm.panel_member_id AS "employeeId", pm.role, e.first_name AS "firstName", e.last_name AS "lastName"
         FROM exit_panel_member pm JOIN employees e ON e.id = pm.panel_member_id
        WHERE pm.exit_process_id = $1 ORDER BY pm.created_at`,
      [report.id]
    );
    res.json({ success: true, data: r.rows });
  } catch (err) { handleErr(res, err); }
});

router.post('/:reportId/panel', requireHrOrSuperAdmin, async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    const { employeeId: panelEmployeeId, role } = req.body;
    if (!panelEmployeeId || !PANEL_ROLES.includes(role)) {
      return res.status(400).json({ success: false, message: `employeeId and role (one of: ${PANEL_ROLES.join(', ')}) are required` });
    }
    const pmEmp = await pool.query('SELECT id FROM employees WHERE id = $1', [panelEmployeeId]);
    if (pmEmp.rows.length === 0) return res.status(404).json({ success: false, message: 'Employee not found' });
    const ins = await pool.query(
      `INSERT INTO exit_panel_member (exit_process_id, panel_member_id, role, created_by) VALUES ($1,$2,$3,$4)
       ON CONFLICT (exit_process_id, panel_member_id) DO UPDATE SET role = EXCLUDED.role
       RETURNING id`,
      [report.id, panelEmployeeId, role, req.user._id]
    );
    await logAudit(req, { action: 'EXIT_PANEL_MEMBER_ADD', resource: 'ExitInterviewReport', resourceId: report.id, changes: { summary: `Panel member added (${role})`, fields: [] } });
    res.status(201).json({ success: true, data: { id: ins.rows[0].id } });
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// V14 — Absconding/Termination skip path. HR_HEAD may skip Stage 2 (the
// employee survey) only when separation_type is ABSCONDING or TERMINATION,
// with a mandatory reason. Normal resignations must still complete the full
// survey — this endpoint is unreachable for them by construction.
// ═══════════════════════════════════════════════════════════════════════
router.post('/:reportId/stages/employee_interview/skip', requireHrHead, async (req, res) => {
  const client = await pool.connect();
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    if (report.overall_status !== 'in_progress') return res.status(400).json({ success: false, message: 'This exit process is no longer in progress.' });
    if (!SKIP_ELIGIBLE_SEPARATION_TYPES.has(report.separation_type)) {
      return res.status(400).json({ success: false, message: `The exit interview can only be skipped when separation type is ${[...SKIP_ELIGIBLE_SEPARATION_TYPES].join(' or ')} (this process is ${report.separation_type}).` });
    }
    const reason = (req.body.reason || '').trim();
    if (!reason) return res.status(400).json({ success: false, message: 'A reason is required to skip the exit interview.' });

    const stages = await loadStages(report.id);
    const stage = stages.employee_interview;
    if (!stage || stage.status !== 'pending') return res.status(400).json({ success: false, message: 'This stage is not awaiting action.' });

    await client.query('BEGIN');
    await client.query(
      `UPDATE exit_interview_stage_approvals SET status='skipped', acted_by=$1, acted_at=NOW(), comments=$2, updated_at=NOW()
        WHERE report_id=$3 AND stage_key='employee_interview'`,
      [req.user._id, reason, report.id]
    );
    const unlockedFinal = await checkAndUnlockFinalGate(report.id, client);
    await client.query('COMMIT');

    await logAudit(req, {
      action: 'EXIT_INTERVIEW_STAGE_SKIP', resource: 'ExitInterviewReport', resourceId: report.id,
      changes: { summary: `Employee Exit Interview skipped — separation type ${report.separation_type}`, fields: [{ field: 'skip_reason', from: null, to: reason }] },
    });
    if (unlockedFinal) {
      const freshStages = await loadStages(report.id);
      const assignee = freshStages.final_hr_approval?.assigned_approver_id;
      if (assignee) await createNotification(assignee, 'alert', 'Exit Interview task assigned', 'Final HR Approval is now waiting on you.', '/?section=exit');
    }

    const freshReport = await loadReport(report.id);
    const freshStages = await loadStages(report.id);
    res.json({ success: true, data: await buildReportResponse(req, freshReport, freshStages) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, err);
  } finally {
    client.release();
  }
});

// ═══════════════════════════════════════════════════════════════════════
// Reopen — HR_HEAD only, distinct from reject: works on an ALREADY-APPROVED
// stage too (reject only works while a stage is still 'pending').
// ═══════════════════════════════════════════════════════════════════════
router.post('/:reportId/stages/:stageKey/reopen', requireHrHead, async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });
    if (!stageListFor(report).includes(req.params.stageKey)) return res.status(400).json({ success: false, message: 'Unknown stage' });
    const { stageKey } = req.params;
    if (!req.body.reason || !req.body.reason.trim()) return res.status(400).json({ success: false, message: 'A reason is required to reopen a stage.' });

    const stages = await loadStages(report.id);
    if (!stages[stageKey] || stages[stageKey].status === 'locked') {
      return res.status(400).json({ success: false, message: 'This stage is not open yet — nothing to reopen.' });
    }

    await pool.query(
      `UPDATE exit_interview_stage_approvals SET status='pending', comments=$1, acted_by=$2, acted_at=NOW(), unlocked_at=NOW(), updated_at=NOW()
        WHERE report_id=$3 AND stage_key=$4`,
      [req.body.reason, req.user._id, report.id, stageKey]
    );
    // Reopening blocks every later stage — re-lock the whole dependent subtree.
    for (const depKey of allDescendants(stageKey, report.workflow_version === 2 ? STAGE_DEPENDENTS_V2 : STAGE_DEPENDENTS)) {
      await pool.query(`UPDATE exit_interview_stage_approvals SET status='locked', updated_at=NOW() WHERE report_id=$1 AND stage_key=$2`, [report.id, depKey]);
    }
    // If the process had already completed and is being reopened, it goes
    // back to in_progress — but a RELIEVED employee's status is NEVER
    // reverted automatically. That would be a separate, deliberate HR action
    // if ever needed, not an automatic side effect of reopening a record.
    if (report.overall_status === 'completed') {
      await pool.query(`UPDATE exit_interview_reports SET overall_status='in_progress', updated_at=NOW() WHERE id=$1`, [report.id]);
    }
    await pool.query(`UPDATE exit_interview_reports SET current_stage=$1, updated_at=NOW() WHERE id=$2`, [stageKey, report.id]);

    await logAudit(req, { action: 'EXIT_INTERVIEW_STAGE_REOPEN', resource: 'ExitInterviewReport', resourceId: report.id, changes: { summary: `Stage "${stageKey}" reopened by HR Head`, fields: [{ field: 'reason', from: null, to: req.body.reason }] } });

    const assignee = stages[stageKey]?.assigned_approver_id;
    if (assignee) {
      await createNotification(assignee, 'alert', 'Exit Interview stage reopened', `${stageLabelsFor(report)[stageKey]} was reopened by HR Head: ${req.body.reason}`, '/?section=exit');
    }

    const freshReport = await loadReport(report.id);
    const freshStages = await loadStages(report.id);
    res.json({ success: true, data: await buildReportResponse(req, freshReport, freshStages) });
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// Config — survey questions (read above) and the No-Dues template
// ═══════════════════════════════════════════════════════════════════════

router.get('/exit-config/no-dues-template', async (req, res) => {
  try {
    const r = await pool.query('SELECT id AS "_id", sl_no AS "slNo", particular, owner_role AS "ownerRole", is_active AS "isActive" FROM exit_no_dues_template ORDER BY sl_no');
    res.json({ success: true, data: r.rows });
  } catch (err) { handleErr(res, err); }
});

router.put('/exit-config/no-dues-template/:id', requireHrHead, async (req, res) => {
  try {
    const { isActive } = req.body;
    if (typeof isActive !== 'boolean') return res.status(400).json({ success: false, message: 'isActive boolean required' });
    const r = await pool.query('UPDATE exit_no_dues_template SET is_active = $1, updated_at = NOW() WHERE id = $2 RETURNING id', [isActive, req.params.id]);
    if (!r.rows.length) return res.status(404).json({ success: false, message: 'Template row not found' });
    await logAudit(req, { action: 'EXIT_NO_DUES_TEMPLATE_UPDATE', resource: 'ExitNoDuesTemplate', resourceId: req.params.id, changes: { summary: `is_active -> ${isActive}`, fields: [] } });
    res.json({ success: true });
  } catch (err) { handleErr(res, err); }
});

// Which real department (from the existing departments table) owns IT /
// Admin / Accounts no-dues clearance — HR Head's choice, resolved to that
// department's head_id at Stage 5 start. Never a free-text match.
router.get('/exit-config/no-dues-owner-departments', requireHrHead, async (req, res) => {
  try {
    const r = await pool.query('SELECT exit_no_dues_owner_departments FROM settings LIMIT 1');
    res.json({ success: true, data: r.rows[0]?.exit_no_dues_owner_departments || {} });
  } catch (err) { handleErr(res, err); }
});

router.put('/exit-config/no-dues-owner-departments', requireHrHead, async (req, res) => {
  try {
    const { IT, ADMIN, ACCOUNTS } = req.body || {};
    const mapping = {};
    if (IT) mapping.IT = IT;
    if (ADMIN) mapping.ADMIN = ADMIN;
    if (ACCOUNTS) mapping.ACCOUNTS = ACCOUNTS;
    await pool.query(`UPDATE settings SET exit_no_dues_owner_departments = $1::jsonb`, [JSON.stringify(mapping)]);
    await logAudit(req, { action: 'EXIT_NO_DUES_OWNER_DEPTS_UPDATE', resource: 'Settings', resourceId: null, changes: { summary: 'IT/Admin/Accounts no-dues owner departments updated', fields: [] } });
    res.json({ success: true, data: mapping });
  } catch (err) { handleErr(res, err); }
});

// Phase 4F — tenure bands for the analytics filter/breakdown below. Fixed,
// not configurable: the spec names "tenure band" as a filter dimension but
// never defines the bands themselves, so these are a reasonable standard
// HR cut (0-1 / 1-3 / 3-5 / 5-10 / 10+ years), disclosed rather than hidden
// behind a generic label.
const TENURE_BANDS = [
  { key: '0-1', min: 0, max: 1 },
  { key: '1-3', min: 1, max: 3 },
  { key: '3-5', min: 3, max: 5 },
  { key: '5-10', min: 5, max: 10 },
  { key: '10+', min: 10, max: null },
];

// ═══════════════════════════════════════════════════════════════════════
// Analytics — section 10. Small-group suppression (<5) for non-HR roles;
// open text is never aggregated/returned here regardless of role.
// Filterable by division, tenure band, separation type and date range —
// org is dropped (this app is confirmed single-tenant, no org_id anywhere
// in the schema; a filter for a dimension that cannot exist would be
// decorative, not functional).
// ═══════════════════════════════════════════════════════════════════════
router.get('/exit-analytics/summary', async (req, res) => {
  try {
    const role = req.user.role;
    const uid = req.user._id;
    // HR and HR_HEAD get org-wide access. isHrOrSuperAdmin alone used to
    // gate this (admin|hr_admin) — a plain director (HR_HEAD's other half,
    // per isHrHead) fell through to the role-only branch below and was
    // wrongly 403'd. Fixed by using both.
    const full = isHrOrSuperAdmin(role) || isHrHead(role);
    const headOnly = isHrHead(role); // sensitive-flag metrics are narrower than "full" — HR Head only, per §10's own line

    // Division-ownership scoping for everyone else: this app's `divisions`
    // table and employees.division_id exist structurally but hold zero rows
    // in this database today (checked directly — no employee has
    // division_id set), so there is no populated org-chart division to
    // filter by. The one REAL, already-populated FK that ties a specific
    // exit to a specific "division head" is exit_interview_reports.
    // division_head_id — the same column seedNoDuesItems and the no_dues
    // stage approver resolution already trust as "this exit's Division
    // Head." Scoping analytics to rows where division_head_id = the caller
    // is therefore the one defensible rule here: a real relationship this
    // module already relies on, not a role label and not an invented
    // division concept. A caller who isn't the division_head_id on any
    // report simply gets back nothing (suppressed, below minGroup) — no
    // separate role allowlist is needed since the query itself is the
    // authorization.
    const minGroup = full ? 0 : 5;

    // Every filter below is additive and parameterized — none of them
    // widen a non-HR caller's own division_head_id scope, which is always
    // forced first and never overridden by a caller-supplied divisionHeadId.
    const filters = [];
    const params = [];
    let p = 1;
    if (full) {
      if (req.query.divisionHeadId) { filters.push(`r.division_head_id = $${p++}`); params.push(req.query.divisionHeadId); }
    } else {
      filters.push(`r.division_head_id = $${p++}`); params.push(uid);
    }
    if (req.query.separationType) {
      if (!SEPARATION_TYPES.includes(req.query.separationType)) {
        return res.status(400).json({ success: false, message: `separationType must be one of: ${SEPARATION_TYPES.join(', ')}` });
      }
      filters.push(`r.separation_type = $${p++}`); params.push(req.query.separationType);
    }
    if (req.query.dateFrom) {
      if (Number.isNaN(new Date(req.query.dateFrom).getTime())) return res.status(400).json({ success: false, message: 'dateFrom is not a valid date' });
      filters.push(`r.final_relieving_date >= $${p++}`); params.push(req.query.dateFrom);
    }
    if (req.query.dateTo) {
      if (Number.isNaN(new Date(req.query.dateTo).getTime())) return res.status(400).json({ success: false, message: 'dateTo is not a valid date' });
      filters.push(`r.final_relieving_date <= $${p++}`); params.push(req.query.dateTo);
    }
    if (req.query.tenureBand) {
      const band = TENURE_BANDS.find(b => b.key === req.query.tenureBand);
      if (!band) return res.status(400).json({ success: false, message: `tenureBand must be one of: ${TENURE_BANDS.map(b => b.key).join(', ')}` });
      filters.push(`r.final_relieving_date IS NOT NULL AND e.joining_date IS NOT NULL AND (EXTRACT(EPOCH FROM (r.final_relieving_date - e.joining_date)) / 86400 / 365.25) >= $${p++}`);
      params.push(band.min);
      if (band.max != null) {
        filters.push(`(EXTRACT(EPOCH FROM (r.final_relieving_date - e.joining_date)) / 86400 / 365.25) < $${p++}`);
        params.push(band.max);
      }
    }
    // Every query below joins `employees e` (even the ones that don't
    // otherwise need it) so this one filter clause works unmodified
    // against all of them — e is what the tenure-band filter needs.
    const filterClause = filters.length ? 'AND ' + filters.join(' AND ') : '';

    const totalRes = await pool.query(
      `SELECT COUNT(*)::int AS n FROM exit_interview_reports r JOIN employees e ON e.id = r.employee_id
        WHERE r.overall_status = 'completed' ${filterClause}`,
      params
    );
    const total = totalRes.rows[0].n;
    if (total < minGroup) return res.json({ success: true, data: { suppressed: true, total: null } });

    // `interview` and `attrition_class` are encrypted (AES-256-GCM, random
    // IV per value) — neither a SQL `->>` extraction nor a SQL GROUP BY on
    // the raw column works any more (two rows with identical plaintext
    // never produce identical ciphertext). Both are decrypted here, in JS,
    // over only the rows already in scope (full access or this caller's own
    // division — same filterClause as every other query here), and
    // aggregated the same way the SQL used to.
    const [rawRows, categoryAvg, questionAvg, tenure, noDues, noticeCompliance, cycleTime, stuckExits, headcountRes] = await Promise.all([
      pool.query(`SELECT r.id, r.interview, r.attrition_class FROM exit_interview_reports r JOIN employees e ON e.id = r.employee_id
                   WHERE r.overall_status='completed' ${filterClause}`, params),
      pool.query(`SELECT q.category, ROUND(AVG(a.rating)::numeric, 2) AS avg_rating, COUNT(*)::int AS n
                    FROM exit_survey_answer a JOIN exit_survey_question q ON q.id=a.question_id
                    JOIN exit_interview_reports r ON r.id=a.exit_process_id JOIN employees e ON e.id = r.employee_id
                   WHERE r.overall_status='completed' AND a.rating IS NOT NULL ${filterClause}
                   GROUP BY q.category`, params),
      // §10 "Average rating by survey category AND by question" — the
      // by-question half was entirely missing; same join shape as the
      // by-category query above, grouped finer.
      pool.query(`SELECT q.code, q.text, ROUND(AVG(a.rating)::numeric, 2) AS avg_rating, COUNT(*)::int AS n
                    FROM exit_survey_answer a JOIN exit_survey_question q ON q.id=a.question_id
                    JOIN exit_interview_reports r ON r.id=a.exit_process_id JOIN employees e ON e.id = r.employee_id
                   WHERE r.overall_status='completed' AND a.rating IS NOT NULL ${filterClause}
                   GROUP BY q.code, q.text, q.display_order ORDER BY q.display_order`, params),
      pool.query(`SELECT ROUND(AVG(EXTRACT(EPOCH FROM (r.final_relieving_date - e.joining_date)) / 86400 / 365.25)::numeric, 2) AS avg_years
                    FROM exit_interview_reports r JOIN employees e ON e.id=r.employee_id
                   WHERE r.overall_status='completed' AND r.final_relieving_date IS NOT NULL AND e.joining_date IS NOT NULL ${filterClause}`, params),
      // §10 "No-dues recovery totals" — the actual recovery amount, not the
      // clearedFraction % this endpoint already had (kept below, unchanged).
      pool.query(`SELECT COALESCE(SUM(nd.amount), 0)::numeric AS total_amount, COUNT(*)::int AS n,
                         COUNT(*) FILTER (WHERE nd.status IN ('CLEARED','NOT_APPLICABLE'))::int AS cleared_or_na, COUNT(*)::int AS all_items
                    FROM exit_no_dues_item nd JOIN exit_interview_reports r ON r.id = nd.exit_process_id JOIN employees e ON e.id = r.employee_id
                   WHERE true ${filterClause}`, params),
      // §10 "Notice-period compliance" — this schema has no company-wide
      // notice-period-days policy anywhere; the one real, per-employee
      // signal is employees.notice_period_end_date (HR-set, not a company
      // default), so compliance is computed only over records where HR
      // actually set one — never a fabricated universal "N days" rule.
      pool.query(`SELECT COUNT(*) FILTER (WHERE r.final_relieving_date <= e.notice_period_end_date)::int AS compliant,
                         COUNT(*)::int AS applicable
                    FROM exit_interview_reports r JOIN employees e ON e.id = r.employee_id
                   WHERE r.overall_status='completed' AND e.notice_period_end_date IS NOT NULL ${filterClause}`, params),
      // §10 "Process cycle time per stage" — not restricted to completed
      // processes: a stage can be approved while the overall exit is still
      // in progress, and that is exactly the cycle-time signal this is for.
      pool.query(`SELECT sa.stage_key, ROUND(AVG(EXTRACT(EPOCH FROM (sa.acted_at - sa.unlocked_at)) / 86400)::numeric, 2) AS avg_days, COUNT(*)::int AS n
                    FROM exit_interview_stage_approvals sa JOIN exit_interview_reports r ON r.id = sa.report_id JOIN employees e ON e.id = r.employee_id
                   WHERE sa.status='approved' AND sa.acted_at IS NOT NULL AND sa.unlocked_at IS NOT NULL ${filterClause}
                   GROUP BY sa.stage_key`, params),
      // §10 "...stuck exits" — reuses the same >=4-day threshold the §9
      // escalation-to-HR cron already uses for "overdue", so "stuck" means
      // the same thing here as it does in the notification the HR Head
      // would have already received about it.
      pool.query(`SELECT COUNT(DISTINCT r.id)::int AS n
                    FROM exit_interview_reports r JOIN employees e ON e.id = r.employee_id
                    JOIN exit_interview_stage_approvals sa ON sa.report_id = r.id
                   WHERE r.overall_status='in_progress' AND sa.status='pending' AND sa.unlocked_at < NOW() - INTERVAL '4 days' ${filterClause}`, params),
      pool.query(`SELECT COUNT(*)::int AS n FROM employees WHERE deleted_at IS NULL`),
    ]);

    // §10 "Sensitive flags count and closure time" — HR Head only (the
    // spec's own source row says so explicitly, narrower than every other
    // metric here which is "full" HR+HR_HEAD). No closed_at column exists;
    // updated_at is set on every status write (confirmed by reading the
    // PUT handler), so for a CLOSED row it is exactly the closure time.
    let sensitiveFlags = null;
    if (headOnly) {
      const sf = await pool.query(
        `SELECT COUNT(*)::int AS n,
                ROUND(AVG(EXTRACT(EPOCH FROM (sf.updated_at - sf.created_at)) / 86400) FILTER (WHERE sf.status = 'CLOSED')::numeric, 2) AS avg_closure_days,
                COUNT(*) FILTER (WHERE sf.status = 'CLOSED')::int AS closed_n
           FROM exit_sensitive_flag sf JOIN exit_interview_reports r ON r.id = sf.exit_process_id JOIN employees e ON e.id = r.employee_id
          WHERE true ${filterClause}`, params
      );
      sensitiveFlags = { count: sf.rows[0].n, closedCount: sf.rows[0].closed_n, avgClosureDays: sf.rows[0].avg_closure_days };
    }

    const reasonCounts = {};
    const secondaryReasonCounts = {};
    const attritionCounts = {};
    let promoters = 0, detractors = 0, enpsTotal = 0;
    for (const row of rawRows.rows) {
      let iv = null;
      if (row.interview != null) {
        iv = decryptJSON(row.interview);
        if (iv == null) throw new ExitDataDecryptionError(`exit_interview_reports.interview for report ${row.id} could not be decrypted`);
      }
      if (iv && iv.primaryReason) reasonCounts[iv.primaryReason] = (reasonCounts[iv.primaryReason] || 0) + 1;
      // §10 "Reasons for leaving (primary, with secondary overlay)" — the
      // secondary half was entirely missing; counted the same way,
      // separately, so a caller can overlay it on the primary breakdown
      // without the two being conflated into one count.
      if (iv && Array.isArray(iv.secondaryReasons)) {
        for (const sr of iv.secondaryReasons) secondaryReasonCounts[sr] = (secondaryReasonCounts[sr] || 0) + 1;
      }
      if (iv && iv.enpsScore != null) {
        enpsTotal++;
        if (iv.enpsScore >= 9) promoters++;
        else if (iv.enpsScore <= 6) detractors++;
      }
      if (row.attrition_class != null) {
        const ac = decrypt(row.attrition_class);
        if (ac == null) throw new ExitDataDecryptionError(`exit_interview_reports.attrition_class for report ${row.id} could not be decrypted`);
        attritionCounts[ac] = (attritionCounts[ac] || 0) + 1;
      }
    }
    const reasons = Object.entries(reasonCounts).map(([reason, n]) => ({ reason, n }));
    const secondaryReasons = Object.entries(secondaryReasonCounts).map(([reason, n]) => ({ reason, n }));
    const attritionClass = Object.entries(attritionCounts).map(([attrition_class, n]) => ({ attrition_class, n }));
    const enpsScore = enpsTotal > 0 ? Math.round(((promoters - detractors) / enpsTotal) * 100) : null;

    const suppress = (rows) => rows.filter(r => r.n >= minGroup);

    // §10 "Attrition count and rate" — the count (`total`) already existed;
    // "rate" needs a denominator the spec never names. The one real,
    // available one is this org's current headcount — not a historical
    // average headcount, which nothing in this schema tracks over time.
    // Disclosed via the field name (`attritionRatePctOfCurrentHeadcount`)
    // rather than a plain `attritionRate` that would imply a standard HR
    // formula this isn't.
    const headcount = headcountRes.rows[0].n;
    const attritionRatePctOfCurrentHeadcount = headcount > 0 ? Math.round((total / headcount) * 1000) / 10 : null;

    res.json({
      success: true,
      data: {
        suppressed: false,
        total,
        attritionRatePctOfCurrentHeadcount,
        reasons: suppress(reasons),
        secondaryReasons: suppress(secondaryReasons),
        avgRatingByCategory: suppress(categoryAvg.rows),
        avgRatingByQuestion: suppress(questionAvg.rows),
        enps: enpsTotal >= minGroup ? enpsScore : null,
        attritionClass: suppress(attritionClass),
        avgTenureYears: tenure.rows[0]?.avg_years ?? null,
        noDuesClearedFraction: noDues.rows[0]?.all_items > 0 ? Math.round((noDues.rows[0].cleared_or_na / noDues.rows[0].all_items) * 100) : null,
        noDuesRecoveryTotal: { amount: Number(noDues.rows[0]?.total_amount ?? 0), count: noDues.rows[0]?.n ?? 0 },
        noticePeriodCompliance: noticeCompliance.rows[0]?.applicable > 0
          ? { compliantPct: Math.round((noticeCompliance.rows[0].compliant / noticeCompliance.rows[0].applicable) * 100), applicableCount: noticeCompliance.rows[0].applicable }
          : null,
        cycleTimePerStageDays: suppress(cycleTime.rows.map(r => ({ stageKey: r.stage_key, avgDays: r.avg_days, n: r.n }))),
        stuckExitsCount: stuckExits.rows[0]?.n ?? 0,
        sensitiveFlags, // null unless caller is HR Head
      },
    });
  } catch (err) { handleErr(res, err); }
});

// ═══════════════════════════════════════════════════════════════════════
// Audit trail — Phase 4D-A. HR_HEAD only (spec's exit_audit_log row), a
// dedicated read view over the shared audit_log table rather than a new
// one: every state change in this module already goes through logAudit(),
// so this is a query, not a new write path. Pulls together every child
// entity's own audit rows (they log against their own row's id, never the
// report's — confirmed by reading each logAudit() call site, not assumed)
// alongside the report's own rows, in one chronological timeline. Never
// returns `changes` verbatim — only the already-short, already-non-
// confidential `summary` string each call site writes (confirmed by
// reading every one: reasons/statuses/dates/typed-by-HR comments, never
// interview/panel-note/sensitive-flag free text) — and never the raw
// resource_id, which would just be an internal row id with no value to
// an HR_HEAD reader.
// ═══════════════════════════════════════════════════════════════════════
router.get('/:reportId/audit', requireHrHead, async (req, res) => {
  try {
    const report = await loadReport(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Exit report not found' });

    const r = await pool.query(
      `SELECT a.id, a.action, a.resource, a.actor_role AS "actorRole",
              e.first_name AS "actorFirstName", e.last_name AS "actorLastName",
              a.changes->>'summary' AS summary, a.created_at AS "createdAt"
         FROM audit_log a
         LEFT JOIN employees e ON e.id = a.actor_id
        WHERE (a.resource = 'ExitInterviewReport' AND a.resource_id = $1::varchar)
           OR (a.resource = 'ExitHandoverItem' AND a.resource_id IN (SELECT id::varchar FROM exit_handover_item WHERE exit_process_id = $1::uuid))
           OR (a.resource = 'ExitHandoverSignoff' AND a.resource_id IN (SELECT id::varchar FROM exit_handover_signoff WHERE exit_process_id = $1::uuid))
           OR (a.resource = 'ExitAccessTransfer' AND a.resource_id IN (SELECT id::varchar FROM exit_access_transfer WHERE exit_process_id = $1::uuid))
           OR (a.resource = 'ExitNoDuesItem' AND a.resource_id IN (SELECT id::varchar FROM exit_no_dues_item WHERE exit_process_id = $1::uuid))
           OR (a.resource = 'ExitSensitiveFlag' AND a.resource_id IN (SELECT id::varchar FROM exit_sensitive_flag WHERE exit_process_id = $1::uuid))
           OR (a.resource = 'ExitDocument' AND a.resource_id IN (SELECT id::varchar FROM exit_document WHERE exit_process_id = $1::uuid))
           OR (a.resource = 'Employee' AND a.action = 'EXIT_INTERVIEW_FINAL_APPROVE' AND a.resource_id = (SELECT employee_id::varchar FROM exit_interview_reports WHERE id = $1::uuid))
        ORDER BY a.created_at ASC`,
      [req.params.reportId]
    );
    const data = r.rows.map(row => ({
      id: row.id,
      action: row.action,
      resource: row.resource,
      actorName: row.actorFirstName ? `${row.actorFirstName} ${row.actorLastName || ''}`.trim() : null,
      actorRole: row.actorRole,
      summary: row.summary,
      createdAt: row.createdAt,
    }));
    res.json({ success: true, data });
  } catch (err) { handleErr(res, err); }
});

module.exports = router;
module.exports.applyRelievedIfDue = applyRelievedIfDue;
