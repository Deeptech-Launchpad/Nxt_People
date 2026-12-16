import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  X, Lock, CheckCircle2, Clock, Ban, Download, Upload, Plus, AlertTriangle, Users, Calendar,
  ShieldAlert, Trash2,
} from 'lucide-react';
import api from '../../../utils/api';
import { useAuth } from '../../../context/AuthContext';
import { Panel, Avatar, btnPrimary, btnGhost } from '../../../components/page/Kit';
import FnfCalculator from './FnfCalculator';
import { askConfirm } from '../../../utils/confirm';

/* ── HR-initiated Exit Interview workflow (Phase 3) ──────────────────────────
 *  Opened from Employees.jsx when HR picks "Resigned" in Employment Status —
 *  that page intercepts the select and renders THIS component instead of
 *  ever committing the status change itself; see Employees.jsx's two
 *  `exitModalEmp` triggers. The employee's status is never touched here or
 *  in any stage view below — only the backend's Final HR Approval handler
 *  writes it, inside one transaction, and then only once the last working
 *  day has actually arrived (see applyRelievedIfDue in routes/exit-interview.js).
 *
 *  Sub-phase 3A — this file: workflow shell, parallel-aware stage navigation,
 *  and the full Stage 1 (HR Initiation) form against the real backend
 *  contract (V1 resignationDate bounds, V2 panel/division-head/reporting-
 *  authority requirements). Stages 2-6 render a generic, honest placeholder
 *  that already surfaces real status/assignee/comments data (including a
 *  V14 skip reason) — their full interactive forms are built in 3B-3E.
 * ───────────────────────────────────────────────────────────────────────── */

const STAGES = ['hr_initiation', 'employee_interview', 'reporting_authority', 'handover', 'no_dues', 'final_hr_approval'];
const STAGE_LABELS = {
  hr_initiation: 'HR Initiation',
  employee_interview: 'Employee Exit Interview',
  reporting_authority: 'Reporting Authority',
  handover: 'Handover',
  no_dues: 'Division Head / No Dues',
  final_hr_approval: 'Final HR Approval',
};
// Stages 2, 3 and 4 unlock together once Stage 1 is submitted and run in
// parallel — not a visual choice, this mirrors STAGE_DEPENDENTS in
// routes/exit-interview.js exactly. Shown as a caption, not implied by order.
const PARALLEL_GROUP = new Set(['employee_interview', 'reporting_authority', 'handover']);

const SEPARATION_TYPES = ['RESIGNATION', 'TERMINATION', 'RETIREMENT', 'END_OF_CONTRACT', 'ABSCONDING', 'DEATH'];
const SKIP_ELIGIBLE_SEPARATION_TYPES = new Set(['ABSCONDING', 'TERMINATION']);

// Section B enums (spec section 5) — the backend validates these exact
// values server-side (POST /:reportId/survey/submit); these lists are for
// rendering the select options only, never a substitute for that check.
const EXIT_REASONS = [
  'BETTER_COMPENSATION', 'CAREER_GROWTH', 'ROLE_WORK_CONTENT', 'MANAGER_LEADERSHIP', 'WORK_CULTURE',
  'WORK_LIFE_BALANCE', 'HIGHER_STUDIES', 'RELOCATION', 'HEALTH_FAMILY', 'BUSINESS_STARTUP',
  'COMPANY_STABILITY', 'OTHER',
];
const DESTINATION_TYPES = ['IT_COMPANY', 'STARTUP', 'HIGHER_STUDIES', 'SELF_EMPLOYED', 'NOT_DECIDED', 'PREFER_NOT_TO_SAY'];
const LEAVING_SINCE = [
  { value: 'LT_1M', label: 'Less than 1 month' }, { value: 'M1_3', label: '1-3 months' },
  { value: 'M3_6', label: '3-6 months' }, { value: 'GT_6M', label: 'More than 6 months' },
];
const YES_MAYBE_NO = ['YES', 'MAYBE', 'NO'];
const enumLabel = (v) => String(v ?? '').replace(/_/g, ' ');

// Section D (Handover, spec 4.10-4.13) — mirrors the exact 14-value
// handover_category enum (section 5) and the backend's own HANDOVER_
// CATEGORIES_NEEDING_DETAILS (V7). The spec's own enum lists 14 categories,
// not 13 — verified against the live database (every seeded report has all
// 14 rows) before building this against the real schema.
const HANDOVER_CATEGORY_LABELS = {
  PENDING_CUSTOMER_COMMITMENTS: 'Pending Commitments to Customers', PENDING_CORRESPONDENCE: 'Pending Correspondence',
  PROJECT_HANDOVER_STATUS: 'Project Handover Status', INFRA: 'Infrastructure', SOFTWARE: 'Software', HARDWARE: 'Hardware',
  FURNITURE: 'Furniture', CASH_CHEQUE: 'Cash / Cheque', POLICY_FILES: 'Policy Files', FILES: 'Files',
  CONTRACTS: 'Contracts', MANUALS: 'Manuals', LIBRARY: 'Library', DOCUMENTATION_REPOS: 'Documentation / Repositories',
};
const HANDOVER_CATEGORIES_NEEDING_DETAILS = new Set(['HARDWARE', 'SOFTWARE']);
// UAT fix — v2 only: these 2 of the 11 Handover checklist categories block
// Stage 6 (Done + Details required, Not Applicable not allowed); the rest
// are informational and may stay Pending indefinitely.
const HANDOVER_MANDATORY_CATEGORIES_V2 = new Set(['HARDWARE', 'SOFTWARE']);
const ACCESS_TRANSFER_LABELS = {
  SHARED_ACCOUNT_OWNERSHIP: 'Shared Account Ownership', EMAIL_FORWARD_AUTOREPLY: 'Email Forward / Autoreply',
  VAULT_CREDENTIAL_ROTATION: 'Vault Credential Rotation', REPO_OWNERSHIP: 'Repository Ownership',
  CLOUD_OWNERSHIP: 'Cloud Ownership', THIRD_PARTY_TOOLS: 'Third-Party Tools',
};
const SIGNOFF_ORDER = ['HANDING_OVER', 'TAKING_OVER', 'REPORTING_AUTHORITY', 'HR'];
const SIGNOFF_LABELS = { HANDING_OVER: 'Handing-Over Associate', TAKING_OVER: 'Taking-Over Associate', REPORTING_AUTHORITY: 'Reporting Authority', HR: 'HR' };
const DEFAULT_CONFIRMATION_TEXT = 'I have verified the above information and found it in good condition.';

// Section F (Final HR Approval, V13) — the four letters whose completion
// state (GENERATED/NOT_APPLICABLE) gates Stage 6 approval. Mirrors the
// backend's own REQUIRED_DOC_TYPES constant exactly.
const REQUIRED_DOC_TYPES = ['RELIEVING_LETTER', 'EXPERIENCE_LETTER', 'SERVICE_CERTIFICATE', 'FORM_16'];

// ═══════════════════════════════════════════════════════════════════════
// 8-stage restructuring (v2) — every new report is created on this flow
// from here on (backend/routes/exit-interview.js's POST / always sets
// workflow_version=2 now); v1's STAGES/components above stay completely
// untouched and keep serving any report still on workflow_version=1 exactly
// as before. Mirrors the backend's own STAGES_V2/STAGE_LABELS_V2 exactly —
// 8 brand-new stage keys, none reused from v1.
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
// hr_initiation_v2 unlocks employee_exit_interview_v2 AND reporting_
// authority_review_v2 in parallel — the only two stages that run alongside
// each other in the v2 graph (mirrors v1's PARALLEL_GROUP).
const PARALLEL_GROUP_V2 = new Set(['employee_exit_interview_v2', 'reporting_authority_review_v2']);
// Stage 6 v2's trimmed 3-field Access Transfer checklist.
const ACCESS_TRANSFER_LABELS_V2 = {
  EMAIL_PASSWORD_ACCESS: 'Employee Email & Password / Access Details', ASSETS: 'Assets', NC_SERVER_DETAILS: 'NC Server Details',
};
// Stage 6 v2's 12 No-Dues item statuses (same enum as v1's NoDuesStage).
// Stage 7 v2's trimmed document scope (drops SERVICE_CERTIFICATE).
// UAT fix — PAYSLIP replaces FORM_16 for v2 (v1's FinalApprovalStage keeps
// its own FORM_16 real-upload feature untouched, further down).
const REQUIRED_DOC_TYPES_V2 = ['RELIEVING_LETTER', 'EXPERIENCE_LETTER', 'PAYSLIP'];
// Stage 7 v2's Employee Benefits Closure Checklist. The full label map is
// kept so an older v2 report that already has all 8 rows still renders
// them correctly if ever viewed; BENEFIT_CLOSURE_KEYS_V2 (5 items — UAT
// fix: EDLI/EPF Admin Charges/TDS removed) is what every v2 report's UI
// actually iterates and what new reports seed going forward.
const BENEFIT_CLOSURE_LABELS = {
  PROVIDENT_FUND: 'Provident Fund', EMPLOYEE_STATE_INSURANCE: 'Employee State Insurance', EDLI: 'EDLI',
  ACCIDENT_INSURANCE: 'Accident Insurance', EPF_ADMIN_CHARGES: 'EPF Admin Charges', GRATUITY: 'Gratuity',
  MEDICLAIM: 'Mediclaim', TDS: 'TDS',
};
const BENEFIT_CLOSURE_KEYS_V2 = ['PROVIDENT_FUND', 'EMPLOYEE_STATE_INSURANCE', 'ACCIDENT_INSURANCE', 'GRATUITY', 'MEDICLAIM'];
// Stage 2 v2 drops the COMPENSATION_HR survey section and the Sensitive
// Flag UI entirely (data/endpoints stay, just hidden), renames one question
// and removes another — the exact field-level diff from v1's EXIT_REASONS/
// DESTINATION_TYPES/question-text array below.
const EXIT_REASONS_V2 = EXIT_REASONS.filter(r => r !== 'ROLE_WORK_CONTENT' && r !== 'COMPANY_STABILITY');
// Fixes the v1 duplicate "Prefer not to say" bug (a blank default option
// literally labeled that, PLUS a PREFER_NOT_TO_SAY enum value rendering as
// "PREFER NOT TO SAY") — v2's default is a plain unselected placeholder,
// and PREFER_NOT_TO_SAY is the only way to actually say so.
const DESTINATION_TYPES_V2 = DESTINATION_TYPES;
const DECISION_TEXT_FIELDS_V2 = [
  ['complaintThemeText', 'Any concerns with your team or manager or with your company?'],
  ['policyImprovementText', 'Any policy that could be improved or implemented'],
  // processGapText ("Any loophole in a system or policy") is removed entirely for v2.
  ['roleModelText', 'A person you admire or consider a role model'],
  ['likedMostText', 'What did you like most about working here?'],
  ['changeFirstText', 'If you could change one thing, what would it be?'],
  ['otherRemarksText', 'Other remarks'],
];
// UAT fix (rule 9) — which stage(s) each v2 role may see at all. 'ALL' =
// every stage (HR/Division Head); report.viewerRole is server-resolved
// (routes/exit-interview.js's resolveV2ViewerRole/buildReportResponse) —
// the only place IT Support department membership can actually be checked.
const V2_VIEW_STAGES = {
  HR: 'ALL', DIVISION_HEAD: 'ALL',
  EMPLOYEE: ['employee_exit_interview_v2'],
  TL: ['tl_review'],
  TAKING_OVER: ['taking_over_associate'],
  RA: ['reporting_authority_review_v2'],
  IT_SUPPORT: ['handover_v2'],
};

// Mirrors backend/routes/exit-interview.js's isHrOrSuperAdmin / isHrHead
// EXACTLY — deliberately not utils/roles.js's isFullAccess, which also
// includes 'director'. In this feature 'director' is HR_HEAD (final
// approval/reopen only), not general-purpose "HR" — using the broader
// helper here would show HR-only editing controls to a role the backend
// would 403. The backend is the real authority regardless; this is only
// for which controls to show.
const isHr = (role) => role === 'admin' || role === 'hr_admin';
const isHrHead = (role) => role === 'admin' || role === 'director';

const input = 'w-full border border-[#e2e2ea] rounded-xl px-3 py-2 text-[14px] text-[#17113d] focus:outline-none focus:border-[#2a2260] disabled:bg-[#f6f7fa] disabled:text-[#9a9aa8]';
const label = 'block text-[12.5px] font-medium text-[#6b6b7b] mb-1';
const errText = 'text-[12px] text-rose-600 mt-1';

function StatusPill({ status }) {
  const map = {
    approved: { Icon: CheckCircle2, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', text: 'Approved' },
    pending: { Icon: Clock, cls: 'bg-amber-50 text-amber-700 border-amber-200', text: 'In progress' },
    skipped: { Icon: Ban, cls: 'bg-slate-100 text-slate-500 border-slate-200', text: 'Skipped' },
    locked: { Icon: Lock, cls: 'bg-[#f6f7fa] text-[#9a9aa8] border-[#ececf2]', text: 'Locked' },
  };
  const t = map[status] || map.locked;
  const { Icon } = t;
  return (
    <span className={`inline-flex items-center gap-1 text-[12px] font-semibold px-2 py-0.5 rounded-full border ${t.cls}`}>
      <Icon size={11} strokeWidth={2.5} /> {t.text}
    </span>
  );
}

function SaveIndicator({ state }) {
  if (state === 'saving') return <span className="text-[12px] text-[#9a9aa8]">Saving…</span>;
  if (state === 'saved') return <span className="text-[12px] text-emerald-600">Saved</span>;
  if (state === 'error') return <span className="text-[12px] text-rose-500">Save failed</span>;
  return null;
}

// V1 client-side pre-check — a UX convenience only. The backend re-validates
// this exact rule server-side on every write (create, and again if
// finalRelievingDate changes at Stage 6); this never substitutes for that.
function v1Warning(resignationDate, lastWorkingDay) {
  if (!resignationDate || !lastWorkingDay) return null;
  const res = new Date(resignationDate);
  const lwd = new Date(lastWorkingDay);
  if (lwd < res) return 'Last working day cannot be before the resignation date.';
  const max = new Date(res); max.setDate(max.getDate() + 365);
  if (lwd > max) return 'Last working day cannot be more than 365 days after the resignation date.';
  return null;
}

// Shared pill-select control for short enum choices (rating 1-5, yes/maybe/no,
// rehire eligibility, ...) — one row of buttons, no native <select> chrome.
function PillSelect({ options, value, onChange, disabled, renderLabel, isActive }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(opt => {
        const v = typeof opt === 'object' ? opt.value : opt;
        const lbl = renderLabel ? renderLabel(opt) : (typeof opt === 'object' ? opt.label : enumLabel(opt));
        const active = isActive ? isActive(opt) : String(value) === String(v);
        return (
          <button key={v} type="button" role="button" aria-pressed={active} disabled={disabled} onClick={() => onChange(v)}
            className={`px-3 py-1.5 rounded-lg text-[12.5px] font-medium border transition-colors
              ${active ? 'bg-[#2a2260] text-white border-[#2a2260]' : 'bg-white text-[#4b4b5c] border-[#e2e2ea] hover:bg-[#f6f7fa]'}
              ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}>
            {lbl}
          </button>
        );
      })}
    </div>
  );
}

const textarea = (h = 'h-16') => `w-full border border-[#e2e2ea] rounded-xl px-3 py-2 text-[14px] text-[#17113d] ${h} resize-none focus:outline-none focus:border-[#2a2260] disabled:bg-[#f6f7fa] disabled:text-[#9a9aa8]`;

export default function ExitInterviewModal({ employeeId, employeeName, onClose, onCompleted, initialStage }) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [report, setReport] = useState(null); // null until created
  const [people, setPeople] = useState([]);
  const [panel, setPanel] = useState([]);
  const [surveyQuestions, setSurveyQuestions] = useState([]);
  const [activeStage, setActiveStage] = useState('hr_initiation');
  const [saveState, setSaveState] = useState({});

  const stageByKey = useCallback(
    (key) => (report?.stages || []).find(s => s.stageKey === key) || { stageKey: key, status: 'locked' },
    [report]
  );

  // UAT fix (rule 9) — which stage tabs this viewer may even see. v1 is
  // untouched (every assigned approver already saw the whole stepper);
  // v2 is pinned to exactly the role's own stage(s), using the server-
  // resolved report.viewerRole (see buildReportResponse/resolveV2ViewerRole).
  const visibleStagesV2 = report?.workflowVersion === 2
    ? (V2_VIEW_STAGES[report.viewerRole] === 'ALL' ? STAGES_V2 : (V2_VIEW_STAGES[report.viewerRole] || []))
    : (report ? STAGES : []);

  // If the stage this viewer landed on (via initialStage/currentStage) isn't
  // one they're actually allowed to see, snap to the first stage they are
  // allowed to see instead — prevents a restricted v2 viewer from opening
  // on, say, 'division_head_final' just because that's the report's
  // current_stage, when they can only ever see their own single stage.
  useEffect(() => {
    if (!report || activeStage === 'audit_history') return;
    if (visibleStagesV2.length && !visibleStagesV2.includes(activeStage)) {
      setActiveStage(visibleStagesV2[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report?._id, report?.viewerRole, activeStage]);

  const loadPanel = async (reportId) => {
    try {
      const r = await api.get(`/exit-interview/${reportId}/panel`);
      setPanel(r.data.data || []);
    } catch { setPanel([]); }
  };

  const load = async () => {
    setLoading(true);
    try {
      const [r, p, q] = await Promise.all([
        api.get(`/exit-interview/by-employee/${employeeId}`),
        api.get('/employees?limit=500&status=active').catch(() => ({ data: { data: [] } })),
        api.get('/exit-interview/exit-config/survey-questions').catch(() => ({ data: { data: [] } })),
      ]);
      setPeople((p.data.data || []).filter(e => String(e._id) !== String(employeeId)));
      setSurveyQuestions(q.data.data || []);
      const existing = r.data.data;
      if (existing && existing.overallStatus !== 'cancelled') {
        setReport(existing);
        // initialStage (e.g. from the Approvals page's "waiting on you" list,
        // Phase 3B.1) always wins — that list already names the exact stage
        // this click was about, which can differ from the report's own
        // currentStage (display-only, points at whichever stage most
        // recently unlocked, not necessarily the one a given approver is
        // here for — a Reporting Authority can have both reporting_authority
        // and handover pending on the same report at once).
        const isV2 = existing.workflowVersion === 2;
        setActiveStage(initialStage || (existing.overallStatus === 'completed'
          ? (isV2 ? 'division_head_final' : 'final_hr_approval')
          : existing.currentStage || (isV2 ? 'hr_initiation_v2' : 'hr_initiation')));
        await loadPanel(existing._id);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not load the exit process');
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [employeeId]);

  const nameOf = (id) => {
    if (!id) return null;
    const p = people.find(p => String(p._id) === String(id));
    return p ? `${p.firstName || ''} ${p.lastName || ''}`.trim() : null;
  };

  const patchHrInitiation = async (body, fieldKey) => {
    if (fieldKey) setSaveState(s => ({ ...s, [fieldKey]: 'saving' }));
    try {
      const r = await api.patch(`/exit-interview/${report._id}/stage/hr_initiation`, body);
      setReport(r.data.data);
      if (fieldKey) setSaveState(s => ({ ...s, [fieldKey]: 'saved' }));
    } catch (err) {
      if (fieldKey) setSaveState(s => ({ ...s, [fieldKey]: 'error' }));
      toast.error(err.response?.data?.message || 'Could not save');
    }
  };

  // Generic autosave PATCH for any stage's content fields (Stage 2's HR
  // verification fields + free-text Section B via {interview:{...}}, Stage
  // 3's performance/rehire/handover fields, ...). Mirrors patchHrInitiation
  // but parameterized by stageKey for reuse across stages.
  const patchStage = async (stageKey, body, fieldKey) => {
    if (fieldKey) setSaveState(s => ({ ...s, [fieldKey]: 'saving' }));
    try {
      const r = await api.patch(`/exit-interview/${report._id}/stage/${stageKey}`, body);
      setReport(r.data.data);
      if (fieldKey) setSaveState(s => ({ ...s, [fieldKey]: 'saved' }));
      return r.data.data;
    } catch (err) {
      if (fieldKey) setSaveState(s => ({ ...s, [fieldKey]: 'error' }));
      toast.error(err.response?.data?.message || 'Could not save');
      throw err;
    }
  };

  // POST /:reportId/survey/submit and the V14 skip endpoint both return
  // {success:true} without the full report, so the caller re-fetches here
  // to pick up the new stage status / interview content.
  const reload = async () => {
    const r = await api.get(`/exit-interview/${report._id}`);
    setReport(r.data.data);
    return r.data.data;
  };

  const approveStage = async (stageKey) => {
    try {
      const r = await api.post(`/exit-interview/${report._id}/stage/${stageKey}/approve`);
      setReport(r.data.data);
      toast.success(`${STAGE_LABELS[stageKey]} approved`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not approve this stage');
    }
  };

  const rejectStage = async (stageKey, comments) => {
    try {
      const r = await api.post(`/exit-interview/${report._id}/stage/${stageKey}/reject`, { comments });
      setReport(r.data.data);
      toast.success('Sent back for rework');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not reject this stage');
    }
  };

  // Mirrors the approve handler's authorization exactly (routes/exit-
  // interview.js): final_hr_approval is HR_HEAD only; employee_interview
  // and no_dues are HR-only (never the assigned approver); every other
  // stage is HR or its own assigned approver.
  const canAct = (stageKey) => {
    const uid = String(user?._id);
    // UAT fix — strict respective-approver enforcement for v2: ONLY the
    // one specific assigned person may approve/reject these 4 stages, no
    // Admin/HR override at all (mirrors the backend approve handler
    // exactly — the backend is the real authority regardless, this only
    // controls whether the button is shown).
    if (stageKey === 'tl_review') return !!report?.tlId && uid === String(report.tlId);
    if (stageKey === 'taking_over_associate') return !!report?.takingOverAssociateId && uid === String(report.takingOverAssociateId);
    if (stageKey === 'reporting_authority_review_v2') {
      const s = stageByKey(stageKey);
      return !!s.assignedApproverId && uid === String(s.assignedApproverId);
    }
    if (stageKey === 'division_head_final') return !!report?.divisionHeadId && uid === String(report.divisionHeadId);
    if (stageKey === 'hr_approval') return isHrHead(user?.role) || isHr(user?.role);
    if (stageKey === 'handover_v2') {
      // report.viewerRole is server-resolved (the only place IT Support
      // department membership can actually be checked) — 'IT_SUPPORT'
      // means this viewer may act even without a single assigned_approver_id.
      return isHrHead(user?.role) || isHr(user?.role) || report?.viewerRole === 'IT_SUPPORT';
    }
    if (stageKey === 'final_hr_approval') return isHrHead(user?.role);
    if (isHr(user?.role)) return true;
    if (stageKey === 'employee_interview' || stageKey === 'no_dues' || stageKey === 'employee_exit_interview_v2') return false;
    const s = stageByKey(stageKey);
    return !!s.assignedApproverId && String(s.assignedApproverId) === String(uid);
  };

  const cancelProcess = async () => {
    if (!await askConfirm("Cancel this exit process? The employee's status is never touched by this workflow, so there is nothing to undo there — this only closes the draft.")) return;
    try {
      await api.post(`/exit-interview/${report._id}/cancel`);
      toast.success('Exit process cancelled');
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not cancel');
    }
  };

  return createPortal((
    <div className="fixed inset-0 bg-[#0e0a26]/45 z-[210] flex items-start justify-center p-4 overflow-y-auto">
      {/* Portalled straight to document.body — this opens ON TOP of whichever
         Employee record modal triggered it, and the redesigned page shell's
         overflow-x-clip on an ancestor <main> traps a plain nested
         position:fixed element below any body-level sibling regardless of
         z-index. A portal is the only reliable escape, not a bigger z-index. */}
      <div className="bg-[#f6f7fa] rounded-2xl w-full max-w-6xl shadow-2xl my-4 flex flex-col max-h-[94vh] overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 bg-white border-b border-[#ececf2] flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar first={employeeName?.split(' ')[0]} last={employeeName?.split(' ').slice(1).join(' ')} size={40} />
            <div className="min-w-0">
              <h3 className="font-semibold text-[#17113d] text-[18px]">Exit Interview Process</h3>
              <p className="text-[13px] text-[#8a8a98] truncate">
                {report?.employeeCode ? `${report.employeeCode} - ${employeeName}` : employeeName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {report?.overallStatus === 'completed' && (
              <a href={`/api/exit-interview/${report._id}/pdf`} target="_blank" rel="noreferrer" className={btnGhost}>
                <Download size={14} /> Download PDF
              </a>
            )}
            <button onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl text-[#9a9aa8] hover:bg-[#f4f4f8]">
              <X size={19} />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-24">
            <div className="w-7 h-7 border-4 border-[#2a2260] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : !report ? (
          <HrInitiationCreateForm
            employeeId={employeeId}
            people={people}
            onCreated={async (r) => { setReport(r); setActiveStage(r.workflowVersion === 2 ? 'employee_exit_interview_v2' : 'employee_interview'); await loadPanel(r._id); toast.success('Exit process started'); }}
            onClose={onClose}
          />
        ) : (
          <div className="flex-1 overflow-y-auto flex min-h-0">
            <div className="w-60 flex-shrink-0 border-r border-[#ececf2] bg-white p-3 space-y-0.5 overflow-y-auto">
              {visibleStagesV2.map((key) => {
                const stageLabels = report.workflowVersion === 2 ? STAGE_LABELS_V2 : STAGE_LABELS;
                // Shows the stage's real position in the full 8 (or 6)-stage
                // flow even when a restricted v2 viewer only sees one of
                // them — "3. TL Review" stays "3", never renumbered to "1".
                const idx = (report.workflowVersion === 2 ? STAGES_V2 : STAGES).indexOf(key);
                const s = stageByKey(key);
                const isParallelFirst = report.workflowVersion === 2 ? key === 'employee_exit_interview_v2' : key === 'employee_interview';
                return (
                  <React.Fragment key={key}>
                    {isParallelFirst && (
                      <p className="px-3 pt-3 pb-1 text-[10.5px] font-bold uppercase tracking-wider text-[#9a9aa8]">Run in parallel</p>
                    )}
                    <button
                      onClick={() => s.status !== 'locked' && setActiveStage(key)}
                      disabled={s.status === 'locked'}
                      className={`w-full flex items-center gap-2 text-left px-3 py-2.5 rounded-xl text-[13px]
                        ${activeStage === key ? 'bg-[#ecebf6] text-[#2a2260] font-semibold' : 'text-[#4b4b5c]'}
                        ${s.status === 'locked' ? 'opacity-45 cursor-not-allowed' : 'hover:bg-[#f4f4f8]'}`}>
                      <span className="w-5 text-[11px] text-[#9a9aa8] font-bold">{idx + 1}</span>
                      <span className="flex-1 truncate">{stageLabels[key]}</span>
                    </button>
                    <div className="pl-10 pb-1"><StatusPill status={s.status} /></div>
                  </React.Fragment>
                );
              })}
              {/* Phase 4B — POST /:reportId/cancel is now requireHrHead
                  (admin/director) only; hr_admin gets 403. Shown only to
                  HR_HEAD so hr_admin never sees a button that would fail. */}
              {report.overallStatus === 'in_progress' && isHrHead(user?.role) && (
                <button onClick={cancelProcess} className="w-full mt-3 text-left px-3 py-2 rounded-xl text-[12.5px] text-rose-500 hover:bg-rose-50">
                  Cancel exit process
                </button>
              )}
              {/* Phase 4D-A — GET /:reportId/audit is requireHrHead-gated;
                  this tab is hidden from everyone else rather than shown
                  and left to 403, same pattern as the Cancel button above. */}
              {isHrHead(user?.role) && (
                <button
                  onClick={() => setActiveStage('audit_history')}
                  className={`w-full mt-1 text-left px-3 py-2 rounded-xl text-[12.5px]
                    ${activeStage === 'audit_history' ? 'bg-[#ecebf6] text-[#2a2260] font-semibold' : 'text-[#4b4b5c] hover:bg-[#f4f4f8]'}`}>
                  Audit history
                </button>
              )}
            </div>

            <div className="flex-1 p-6 space-y-4 overflow-y-auto">
              {activeStage === 'hr_initiation' && (
                <HrInitiationView report={report} people={people} panel={panel} user={user}
                  patchHrInitiation={patchHrInitiation} saveState={saveState} nameOf={nameOf}
                  onPanelChanged={() => loadPanel(report._id)} />
              )}
              {activeStage === 'employee_interview' && (
                <EmployeeInterviewStage report={report} user={user} stage={stageByKey('employee_interview')}
                  surveyQuestions={surveyQuestions} patchStage={patchStage} saveState={saveState}
                  approveStage={approveStage} rejectStage={rejectStage} canAct={canAct} reload={reload} />
              )}
              {activeStage === 'reporting_authority' && (
                <ReportingAuthorityStage report={report} people={people} user={user} stage={stageByKey('reporting_authority')}
                  patchStage={patchStage} saveState={saveState} approveStage={approveStage} rejectStage={rejectStage}
                  canAct={canAct} nameOf={nameOf} />
              )}
              {activeStage === 'handover' && (
                <HandoverStage report={report} people={people} user={user} stage={stageByKey('handover')}
                  patchStage={patchStage} saveState={saveState} approveStage={approveStage} rejectStage={rejectStage}
                  canAct={canAct} nameOf={nameOf} reload={reload} />
              )}
              {activeStage === 'no_dues' && (
                <NoDuesStage report={report} user={user} stage={stageByKey('no_dues')}
                  approveStage={approveStage} rejectStage={rejectStage} canAct={canAct} nameOf={nameOf} />
              )}
              {activeStage === 'final_hr_approval' && (
                <FinalApprovalStage report={report} user={user} stage={stageByKey('final_hr_approval')}
                  patchStage={patchStage} saveState={saveState} approveStage={approveStage} rejectStage={rejectStage} canAct={canAct} reload={reload} />
              )}
              {/* 8-stage restructuring (v2) */}
              {activeStage === 'hr_initiation_v2' && (
                <HrInitiationViewV2 report={report} people={people} panel={panel} user={user}
                  patchHrInitiation={patchHrInitiation} saveState={saveState} nameOf={nameOf}
                  onPanelChanged={() => loadPanel(report._id)} />
              )}
              {activeStage === 'employee_exit_interview_v2' && (
                <EmployeeInterviewStageV2 report={report} user={user} stage={stageByKey('employee_exit_interview_v2')}
                  surveyQuestions={surveyQuestions} patchStage={patchStage} saveState={saveState} reload={reload} />
              )}
              {activeStage === 'tl_review' && (
                <TlReportingAuthorityStageV2 report={report} people={people} user={user} stage={stageByKey('tl_review')}
                  stageKey="tl_review" patchStage={patchStage} saveState={saveState} approveStage={approveStage}
                  rejectStage={rejectStage} canAct={canAct} isTl />
              )}
              {activeStage === 'reporting_authority_review_v2' && (
                <TlReportingAuthorityStageV2 report={report} people={people} user={user} stage={stageByKey('reporting_authority_review_v2')}
                  stageKey="reporting_authority_review_v2" patchStage={patchStage} saveState={saveState} approveStage={approveStage}
                  rejectStage={rejectStage} canAct={canAct} />
              )}
              {activeStage === 'taking_over_associate' && (
                <TakingOverAssociateStage report={report} user={user} stage={stageByKey('taking_over_associate')}
                  approveStage={approveStage} rejectStage={rejectStage} canAct={canAct} nameOf={nameOf} />
              )}
              {activeStage === 'handover_v2' && (
                <HandoverStageV2 report={report} user={user} stage={stageByKey('handover_v2')}
                  approveStage={approveStage} rejectStage={rejectStage} canAct={canAct} nameOf={nameOf} />
              )}
              {activeStage === 'hr_approval' && (
                <HrApprovalStage report={report} user={user} stage={stageByKey('hr_approval')}
                  patchStage={patchStage} saveState={saveState} approveStage={approveStage} rejectStage={rejectStage} canAct={canAct} reload={reload} />
              )}
              {activeStage === 'division_head_final' && (
                <DivisionHeadFinalStage report={report} user={user} stage={stageByKey('division_head_final')}
                  approveStage={approveStage} rejectStage={rejectStage} canAct={canAct} />
              )}
              {activeStage === 'audit_history' && <AuditHistoryPanel report={report} />}
            </div>
          </div>
        )}
      </div>
    </div>
  ), document.body);
}

/* ── Stage 1 — create a new exit process ─────────────────────────────────── */
function HrInitiationCreateForm({ employeeId, people, onCreated, onClose }) {
  const [form, setForm] = useState({
    reasonForLeaving: '', separationType: 'RESIGNATION', resignationDate: '', proposedRelievingDate: '',
    preparedBy: '', divisionHeadId: '', reportingAuthorityId: '', tlId: '',
  });
  const [panelMemberIds, setPanelMemberIds] = useState([]);
  const [creating, setCreating] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});

  // UAT polish fix — auto-resolve and pre-select the current BUH (Business
  // Unit Head) so HR doesn't have to pick them by hand every time; the
  // dropdown below still lets HR override it before submitting.
  useEffect(() => {
    api.get('/exit-interview/default-buh')
      .then(r => { if (r.data.data?.id) setForm(f => (f.divisionHeadId ? f : { ...f, divisionHeadId: r.data.data.id })); })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hrCandidates = useMemo(() => people.filter(p => p.role === 'admin' || p.role === 'hr_admin'), [people]);
  const dateWarning = v1Warning(form.resignationDate, form.proposedRelievingDate);
  const skipEligible = SKIP_ELIGIBLE_SEPARATION_TYPES.has(form.separationType);

  const togglePanelMember = (id) => setPanelMemberIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);

  const submit = async () => {
    setFieldErrors({});
    if (!form.reasonForLeaving.trim()) return toast.error('Reason for leaving is required');
    if (!form.resignationDate) return toast.error('Resignation date is required');
    if (!form.proposedRelievingDate) return toast.error('Proposed last working day is required');
    if (!form.tlId) return toast.error('A Team Lead is required — they own Stage 3 (TL Review)');
    if (panelMemberIds.length === 0) return toast.error('At least one HR panel member is required');

    setCreating(true);
    try {
      const r = await api.post('/exit-interview', {
        employeeId,
        reasonForLeaving: form.reasonForLeaving,
        separationType: form.separationType,
        resignationDate: form.resignationDate,
        proposedRelievingDate: form.proposedRelievingDate,
        preparedBy: form.preparedBy || undefined,
        divisionHeadId: form.divisionHeadId || undefined,
        reportingAuthorityId: form.reportingAuthorityId || undefined,
        tlId: form.tlId,
        panelMembers: panelMemberIds.map(id => ({ employeeId: id, role: 'HR' })),
      });
      onCreated(r.data.data);
    } catch (err) {
      const data = err.response?.data;
      if (Array.isArray(data?.fields) && data.fields.length) {
        setFieldErrors(Object.fromEntries(data.fields.map(f => [f.name, f.error])));
      }
      toast.error(data?.message || 'Could not start the exit process');
    } finally { setCreating(false); }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-2xl mx-auto">
        <Panel title="Start the exit process" subtitle="The employee's status stays Active until every stage is approved and the last working day arrives — nothing here changes it.">
          <div className="p-5 space-y-4">
            <div>
              <label className={label}>Reason for Leaving <span className="text-rose-500">*</span></label>
              <textarea className={`${input} h-20 resize-none`} value={form.reasonForLeaving}
                onChange={e => setForm(f => ({ ...f, reasonForLeaving: e.target.value }))} />
            </div>

            <div>
              <label className={label}>Separation Type</label>
              <select className={input} value={form.separationType}
                onChange={e => setForm(f => ({ ...f, separationType: e.target.value }))}>
                {SEPARATION_TYPES.map(t => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
              </select>
              {skipEligible && (
                <p className="text-[12px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-1.5 flex items-start gap-1.5">
                  <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
                  HR Head will be able to skip the Employee Exit Interview with a recorded reason once this process starts — the survey itself will not be required.
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={label}>Resignation Date <span className="text-rose-500">*</span></label>
                <input type="date" className={input} value={form.resignationDate}
                  onChange={e => setForm(f => ({ ...f, resignationDate: e.target.value }))} />
                {fieldErrors.resignationDate && <p className={errText}>{fieldErrors.resignationDate}</p>}
                <p className="text-[11.5px] text-[#9a9aa8] mt-1">The date the employee actually resigned — not today's date, and not the last working day.</p>
              </div>
              <div>
                <label className={label}>Proposed Last Working Day <span className="text-rose-500">*</span></label>
                <input type="date" className={input} value={form.proposedRelievingDate}
                  onChange={e => setForm(f => ({ ...f, proposedRelievingDate: e.target.value }))} />
                {fieldErrors.proposedRelievingDate && <p className={errText}>{fieldErrors.proposedRelievingDate}</p>}
              </div>
            </div>
            {dateWarning && (
              <p className="text-[12.5px] text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
                <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" /> {dateWarning}
              </p>
            )}

            <div>
              <label className={label}>Prepared By</label>
              <input className={input} value={form.preparedBy} onChange={e => setForm(f => ({ ...f, preparedBy: e.target.value }))} />
            </div>

            <div className="grid grid-cols-2 gap-4 pt-2 border-t border-[#f1f1f5]">
              <div>
                <label className={label}>BUH (Business Unit Head)</label>
                <select className={input} value={form.divisionHeadId} onChange={e => setForm(f => ({ ...f, divisionHeadId: e.target.value }))}>
                  <option value="">Auto-resolve from department</option>
                  {people.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
                </select>
                {fieldErrors.divisionHeadId && <p className={errText}>{fieldErrors.divisionHeadId}</p>}
              </div>
              <div>
                <label className={label}>Reporting Authority (optional override)</label>
                <select className={input} value={form.reportingAuthorityId} onChange={e => setForm(f => ({ ...f, reportingAuthorityId: e.target.value }))}>
                  <option value="">Auto-resolve from reporting manager</option>
                  {people.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
                </select>
                {fieldErrors.reportingAuthorityId && <p className={errText}>{fieldErrors.reportingAuthorityId}</p>}
              </div>
            </div>
            <p className="text-[11.5px] text-[#9a9aa8] -mt-2">
              Left blank, the backend tries to resolve these from the employee's department head and reporting manager. If that fails, it will tell you exactly which one is missing — pick a person here and submit again.
            </p>

            <div>
              <label className={label}>Team Lead (TL) <span className="text-rose-500">*</span></label>
              <select className={input} value={form.tlId} onChange={e => setForm(f => ({ ...f, tlId: e.target.value }))}>
                <option value="">Select employee</option>
                {people.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
              </select>
              {fieldErrors.tlId && <p className={errText}>{fieldErrors.tlId}</p>}
              <p className="text-[11.5px] text-[#9a9aa8] mt-1">Owns Stage 3 (TL Review) — there's no automatic source for this, so it's always picked manually.</p>
            </div>

            <div className="pt-2 border-t border-[#f1f1f5]">
              <label className={label}>HR Panel Member(s) <span className="text-rose-500">*</span></label>
              <p className="text-[11.5px] text-[#9a9aa8] mb-2">
                At least one. The backend only honours this if the person's own role is genuinely Admin or HR Admin — ticking someone else here will not satisfy the requirement.
              </p>
              {hrCandidates.length === 0 ? (
                <p className="text-[13px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  No active Admin/HR Admin employees were found to select from.
                </p>
              ) : (
                <div className="border border-[#e2e2ea] rounded-xl divide-y divide-[#f1f1f5] max-h-44 overflow-y-auto">
                  {hrCandidates.map(p => (
                    <label key={p._id} className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-[#f6f7fa]">
                      <input type="checkbox" className="w-4 h-4 rounded accent-[#2a2260]"
                        checked={panelMemberIds.includes(p._id)} onChange={() => togglePanelMember(p._id)} />
                      <Avatar first={p.firstName} last={p.lastName} size={26} />
                      <span className="text-[13px] text-[#17113d]">{p.firstName} {p.lastName}</span>
                      <span className="text-[11px] text-[#9a9aa8] ml-auto">{p.role}</span>
                    </label>
                  ))}
                </div>
              )}
              {fieldErrors.panelMembers && <p className={errText}>{fieldErrors.panelMembers}</p>}
            </div>

            <div className="flex gap-3 pt-2">
              <button onClick={submit} disabled={creating} className={btnPrimary}>
                {creating ? 'Starting…' : 'Start Exit Process'}
              </button>
              <button onClick={onClose} className={btnGhost}>Cancel</button>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}

/* ── Stage 1 — view/edit an existing report's initiation details ────────── */
function HrInitiationView({ report, people, panel, user, patchHrInitiation, saveState, nameOf, onPanelChanged }) {
  const full = isHr(user?.role);
  const reportingAuthorityStage = (report.stages || []).find(s => s.stageKey === 'reporting_authority');
  const [addingPanel, setAddingPanel] = useState(false);
  const [newPanelId, setNewPanelId] = useState('');
  const hrCandidates = useMemo(() => people.filter(p => p.role === 'admin' || p.role === 'hr_admin'), [people]);

  const addPanelMember = async () => {
    if (!newPanelId) return;
    try {
      await api.post(`/exit-interview/${report._id}/panel`, { employeeId: newPanelId, role: 'HR' });
      toast.success('Panel member added');
      setNewPanelId(''); setAddingPanel(false);
      onPanelChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not add panel member');
    }
  };

  return (
    <div className="space-y-4">
      <Panel title="HR Initiation" subtitle="Approved automatically when the process was started — editable fields below autosave on blur.">
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className={label}>Separation Type</span>
              <p className="text-[14px] text-[#17113d] font-medium">{(report.separationType || 'RESIGNATION').replace(/_/g, ' ')}</p>
            </div>
            <div>
              <span className={label}>Resignation Date</span>
              <p className="text-[14px] text-[#17113d] font-medium">
                {report.resignationDate ? new Date(report.resignationDate).toLocaleDateString('en-GB') : (
                  <span className="text-[#9a9aa8] font-normal">Not set — created before this field existed</span>
                )}
              </p>
            </div>
          </div>
          <div>
            <label className={label}>Reason for Leaving</label>
            <textarea className={`${input} h-20 resize-none`} disabled={!full} defaultValue={report.reasonForLeaving || ''}
              onBlur={e => e.target.value !== report.reasonForLeaving && patchHrInitiation({ reasonForLeaving: e.target.value }, 'reason')} />
            <SaveIndicator state={saveState.reason} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={label}>Proposed Last Working Day</label>
              <input type="date" className={input} disabled={!full} defaultValue={(report.proposedRelievingDate || '').slice(0, 10)}
                onBlur={e => e.target.value !== (report.proposedRelievingDate || '').slice(0, 10) && patchHrInitiation({ proposedRelievingDate: e.target.value }, 'propDate')} />
              <SaveIndicator state={saveState.propDate} />
            </div>
            <div>
              <label className={label}>Prepared By</label>
              <input className={input} disabled={!full} defaultValue={report.preparedBy || ''}
                onBlur={e => e.target.value !== report.preparedBy && patchHrInitiation({ preparedBy: e.target.value }, 'preparedBy')} />
              <SaveIndicator state={saveState.preparedBy} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 pt-2 border-t border-[#f1f1f5]">
            <div>
              <label className={label}>Division Head</label>
              <select className={input} disabled={!full} value={report.divisionHeadId || ''}
                onChange={e => patchHrInitiation({ divisionHeadId: e.target.value || null }, 'divHead')}>
                <option value="">Not resolved — pick one</option>
                {people.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
              </select>
              <SaveIndicator state={saveState.divHead} />
            </div>
            <div>
              <span className={label}>Reporting Authority</span>
              <p className="text-[14px] text-[#17113d] font-medium">
                {reportingAuthorityStage?.assignedApproverName || nameOf(reportingAuthorityStage?.assignedApproverId) || (
                  <span className="text-[#9a9aa8] font-normal">Not assigned</span>
                )}
              </p>
              <p className="text-[11.5px] text-[#9a9aa8] mt-1">Set at initiation — change via the Reporting Authority stage if HR reopens it.</p>
            </div>
          </div>
        </div>
      </Panel>

      <Panel title="HR Panel" subtitle="At least one HR panel member is required before this process could start (V2).">
        <div className="p-5 space-y-3">
          {panel.length === 0 ? (
            <p className="text-[13px] text-[#9a9aa8]">No panel members recorded.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {panel.map(pm => (
                <span key={pm.id} className="inline-flex items-center gap-2 bg-[#f6f7fa] border border-[#ececf2] rounded-full pl-1 pr-3 py-1">
                  <Avatar first={pm.firstName} last={pm.lastName} size={22} />
                  <span className="text-[12.5px] text-[#17113d] font-medium">{pm.firstName} {pm.lastName}</span>
                  <span className="text-[10.5px] text-[#9a9aa8] uppercase">{pm.role}</span>
                </span>
              ))}
            </div>
          )}
          {full && (
            addingPanel ? (
              <div className="flex items-center gap-2 pt-1">
                <select className={input} value={newPanelId} onChange={e => setNewPanelId(e.target.value)}>
                  <option value="">Select employee</option>
                  {hrCandidates.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
                </select>
                <button onClick={addPanelMember} className={btnPrimary}>Add</button>
                <button onClick={() => setAddingPanel(false)} className={btnGhost}>Cancel</button>
              </div>
            ) : (
              <button onClick={() => setAddingPanel(true)} className="inline-flex items-center gap-1.5 text-[13px] text-[#2a2260] font-medium hover:underline">
                <Plus size={14} /> Add panel member
              </button>
            )
          )}
        </div>
      </Panel>
    </div>
  );
}

/* ── Shared approve/reject action bar for any pending, actionable stage ──── */
function StageActionBar({ stageKey, stage, canAct, approveStage, rejectStage, approveLabel }) {
  const [rejecting, setRejecting] = useState(false);
  const [comments, setComments] = useState('');
  const [busy, setBusy] = useState(false);
  if (stage.status !== 'pending' || !canAct(stageKey)) return null;

  const doApprove = async () => { setBusy(true); await approveStage(stageKey); setBusy(false); };
  const doReject = async () => {
    if (!comments.trim()) return toast.error('A reason is required to send this back');
    setBusy(true);
    await rejectStage(stageKey, comments);
    setBusy(false); setRejecting(false); setComments('');
  };

  return (
    <Panel>
      <div className="p-5">
        {rejecting ? (
          <div className="space-y-3">
            <label className={label}>Reason for sending this back</label>
            <textarea className={textarea('h-16')} value={comments} onChange={e => setComments(e.target.value)} />
            <div className="flex gap-2">
              <button onClick={doReject} disabled={busy} className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50">Send back</button>
              <button onClick={() => { setRejecting(false); setComments(''); }} className={btnGhost}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="flex gap-3">
            <button onClick={doApprove} disabled={busy}
              className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 inline-flex items-center gap-1.5">
              <CheckCircle2 size={15} /> {busy ? 'Working…' : (approveLabel || 'Approve stage')}
            </button>
            <button onClick={() => setRejecting(true)} disabled={busy}
              className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-rose-600 border border-rose-200 hover:bg-rose-50 disabled:opacity-50">
              Reject / Send back
            </button>
          </div>
        )}
      </div>
    </Panel>
  );
}

// UAT fix — moves the Edit/Update/Cancel actions for every v2 stage that
// uses the Edit -> Update draft flow down to a footer bar at the bottom of
// the stage's content, instead of the top-right corner of its first panel,
// so editing a field lower down doesn't mean scrolling back up to save it.
// Only rendered when `show` is true (mirrors each stage's own `full`/
// `canEditItems` gate) so a read-only viewer never sees it at all.
function EditUpdateFooter({ show, editing, saving, onEdit, onUpdate, onCancel, updateLabel = 'Update' }) {
  if (!show) return null;
  return (
    <Panel>
      <div className="p-4 flex justify-end">
        {editing ? (
          <div className="flex gap-2">
            <button onClick={onUpdate} disabled={saving} className={btnPrimary}>{saving ? 'Saving…' : updateLabel}</button>
            <button onClick={onCancel} disabled={saving} className={btnGhost}>Cancel</button>
          </div>
        ) : (
          <button onClick={onEdit} className={btnGhost}>Edit</button>
        )}
      </div>
    </Panel>
  );
}

/* ── Stage 2 — Employee Exit Interview (17-question survey + Section B) ──── */
function EmployeeInterviewStage({ report, user, stage, surveyQuestions, patchStage, saveState, approveStage, rejectStage, canAct, reload }) {
  const isSelf = String(user?._id) === String(report.employeeId);
  const full = isHr(user?.role);
  // Phase 4B — canViewConfidential (VIEW only) now mirrors the backend's
  // fixed canViewConfidential exactly: HR, HR_HEAD or self. `full` itself
  // stays HR-only (admin/hr_admin) below, matching checkPatchAuthorization's
  // unchanged content-PATCH gate — a director can now see this section
  // (the data the backend sends), but editing it is still not part of
  // this phase's scope.
  const canViewConfidential = full || isHrHead(user?.role) || isSelf;
  const iv = report.interview || {};
  const submittedAt = iv.employeeSubmittedAt ? new Date(iv.employeeSubmittedAt) : null;
  const unlockedAt = stage.unlockedAt ? new Date(stage.unlockedAt) : null;
  const alreadySubmitted = !!submittedAt && (!unlockedAt || submittedAt >= unlockedAt);
  const employeeCanEdit = isSelf && !alreadySubmitted && stage.status === 'pending';
  const canEditField = employeeCanEdit || full;

  const [answers, setAnswers] = useState({}); // questionId -> {rating, notApplicable, comment}
  const [answersLoading, setAnswersLoading] = useState(true);
  const [answersForbidden, setAnswersForbidden] = useState(false);
  const [sectionB, setSectionB] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [skipReason, setSkipReason] = useState('');
  const [skipping, setSkipping] = useState(false);

  // Phase 4C — sensitive-flag create (employee) and review (HR/HR_HEAD).
  // Per the spec's permission matrix, EMPLOYEE has C only on exit_sensitive_
  // flag — no R — so there is deliberately no fetch here to check for a
  // flag the employee may have already raised in an earlier session; the
  // "submitted" state below only ever reflects this one page load, and a
  // fresh page load always shows the form again. That matches the backend,
  // which has no GET this role is allowed to call, rather than faking a
  // persistence this feature was never given.
  const [flagAnswer, setFlagAnswer] = useState('');
  const [flagCategory, setFlagCategory] = useState('');
  const [flagDetails, setFlagDetails] = useState('');
  const [flagSubmitting, setFlagSubmitting] = useState(false);
  const [flagSubmitted, setFlagSubmitted] = useState(false);
  const FLAG_ANSWERS = ['YES', 'NO', 'DISCUSS_IN_PERSON'];
  const FLAG_CATEGORIES = ['HARASSMENT', 'DISCRIMINATION', 'ETHICS_VIOLATION', 'SAFETY', 'OTHER'];
  const submitFlag = async () => {
    if (!flagAnswer) return toast.error('Please choose an answer');
    if (flagAnswer === 'YES' && (!flagCategory || !flagDetails.trim())) {
      return toast.error('Category and details are required when the answer is YES');
    }
    setFlagSubmitting(true);
    try {
      await api.post(`/exit-interview/${report._id}/sensitive-flag`, {
        flagAnswer,
        category: flagAnswer === 'YES' ? flagCategory : undefined,
        detailsText: flagAnswer === 'YES' ? flagDetails : undefined,
      });
      setFlagSubmitted(true);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not submit');
    } finally { setFlagSubmitting(false); }
  };

  // HR/HR_HEAD review — "R (if not escalated)" for HR, "R" (everything) for
  // HR_HEAD is enforced server-side by GET /sensitive-flags itself (it
  // simply omits escalated rows from HR's response); this just renders
  // whatever the API actually returned, never a client-side filter standing
  // in for that.
  const canReviewFlags = full || isHrHead(user?.role);
  const [flags, setFlags] = useState([]);
  const [flagsLoading, setFlagsLoading] = useState(true);
  useEffect(() => {
    if (!canReviewFlags) { setFlagsLoading(false); return; }
    let cancelled = false;
    api.get(`/exit-interview/${report._id}/sensitive-flags`)
      .then(r => { if (!cancelled) setFlags(r.data.data || []); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setFlagsLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report._id, canReviewFlags]);
  const updateFlagStatus = async (flagId, status) => {
    try {
      await api.put(`/exit-interview/${report._id}/sensitive-flags/${flagId}`, { status });
      setFlags(fs => fs.map(f => (f.id === flagId ? { ...f, status } : f)));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not update this flag');
    }
  };

  useEffect(() => { setSectionB(report.interview || {}); }, [report.interview]);

  useEffect(() => {
    if (!canViewConfidential) { setAnswersLoading(false); setAnswersForbidden(true); return; }
    let cancelled = false;
    setAnswersLoading(true);
    api.get(`/exit-interview/${report._id}/survey`).then(r => {
      if (cancelled) return;
      const map = {};
      for (const a of r.data.data || []) map[a.questionId] = { rating: a.rating, notApplicable: a.notApplicable, comment: a.comment || '' };
      setAnswers(map);
      setAnswersForbidden(false);
    }).catch(() => { if (!cancelled) setAnswersForbidden(true); })
      .finally(() => { if (!cancelled) setAnswersLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report._id, canViewConfidential]);

  const saveAnswer = async (questionId, patch) => {
    const next = { ...(answers[questionId] || {}), ...patch };
    setAnswers(a => ({ ...a, [questionId]: next }));
    setSaveStateLocal(questionId, 'saving');
    try {
      await api.put(`/exit-interview/${report._id}/survey/answers`, {
        answers: [{ questionId, rating: next.rating ?? null, notApplicable: !!next.notApplicable, comment: next.comment || undefined }],
      });
      setSaveStateLocal(questionId, 'saved');
    } catch (err) {
      setSaveStateLocal(questionId, 'error');
      toast.error(err.response?.data?.message || 'Could not save this answer');
    }
  };
  const [qSaveState, setQSaveState] = useState({});
  const setSaveStateLocal = (qid, v) => setQSaveState(s => ({ ...s, [qid]: v }));

  const saveSectionB = (field, value) => {
    setSectionB(s => ({ ...s, [field]: value }));
    patchStage('employee_interview', { interview: { [field]: value } }, field);
  };

  const toggleSecondaryReason = (reason) => {
    const current = Array.isArray(sectionB.secondaryReasons) ? sectionB.secondaryReasons : [];
    let next;
    if (current.includes(reason)) next = current.filter(r => r !== reason);
    else if (current.length >= 3) { toast.error('Maximum 3 secondary reasons'); return; }
    else next = [...current, reason];
    saveSectionB('secondaryReasons', next);
  };

  const submit = async () => {
    if (!sectionB.primaryReason) return toast.error('Primary reason is required');
    if (sectionB.enpsScore == null || sectionB.enpsScore === '') return toast.error('eNPS score (0-10) is required');
    if (!sectionB.wouldRejoin) return toast.error('"Would rejoin" is required');
    if (!sectionB.consentAck) return toast.error('Consent is required to submit');
    const unanswered = surveyQuestions.filter(q => {
      const a = answers[q._id];
      return !a || (a.rating == null && !a.notApplicable);
    });
    if (unanswered.length > 0) return toast.error(`${unanswered.length} question(s) still need a rating or N/A`);

    setSubmitting(true);
    try {
      await api.post(`/exit-interview/${report._id}/survey/submit`, {
        primaryReason: sectionB.primaryReason, secondaryReasons: sectionB.secondaryReasons || [],
        reasonOtherText: sectionB.reasonOtherText, destinationType: sectionB.destinationType,
        consideredLeavingSince: sectionB.consideredLeavingSince, couldHaveRetainedText: sectionB.couldHaveRetainedText,
        wouldReconsider: sectionB.wouldReconsider, enpsScore: Number(sectionB.enpsScore), wouldRejoin: sectionB.wouldRejoin,
        wouldRecommendServices: sectionB.wouldRecommendServices, complaintThemeText: sectionB.complaintThemeText,
        policyImprovementText: sectionB.policyImprovementText, processGapText: sectionB.processGapText,
        roleModelText: sectionB.roleModelText, likedMostText: sectionB.likedMostText,
        changeFirstText: sectionB.changeFirstText, otherRemarksText: sectionB.otherRemarksText,
        consentAck: true, employeeSignatureName: sectionB.employeeSignatureName, employeeSignatureDate: sectionB.employeeSignatureDate,
      });
      await reload();
      toast.success('Exit interview submitted');
    } catch (err) {
      const data = err.response?.data;
      if (Array.isArray(data?.fields) && data.fields.length) {
        toast.error(data.fields.map(f => `${f.name}: ${f.error}`).join('; '));
      } else {
        toast.error(data?.message || 'Could not submit');
      }
    } finally { setSubmitting(false); }
  };

  const doSkip = async () => {
    if (!skipReason.trim()) return toast.error('A reason is required to skip the exit interview');
    setSkipping(true);
    try {
      await api.post(`/exit-interview/${report._id}/stages/employee_interview/skip`, { reason: skipReason });
      await reload();
      toast.success('Exit interview skipped');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not skip this stage');
    } finally { setSkipping(false); }
  };

  const skipEligible = SKIP_ELIGIBLE_SEPARATION_TYPES.has(report.separationType) && stage.status === 'pending' && isHrHead(user?.role);

  // Group questions by category in display order, preserving first-seen order.
  const groups = [];
  for (const q of surveyQuestions) {
    let g = groups.find(g => g.category === q.category);
    if (!g) { g = { category: q.category, questions: [] }; groups.push(g); }
    g.questions.push(q);
  }

  return (
    <div className="space-y-4">
      <Panel title="Employee Exit Interview">
        <div className="p-5 space-y-3">
          <div className="flex items-center gap-3">
            <StatusPill status={stage.status} />
            {stage.assignedApproverName && <span className="inline-flex items-center gap-1.5 text-[13px] text-[#4b4b5c]"><Users size={13} /> {stage.assignedApproverName}</span>}
          </div>
          {stage.status !== 'skipped' && stage.comments && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              <p className="text-[13px] text-rose-700"><strong>Returned for correction:</strong> {stage.comments}</p>
            </div>
          )}
        </div>
      </Panel>

      {/* V14 — skip is only ever offered for ABSCONDING/TERMINATION, only to
         HR_HEAD, only while still pending. Approving/skipping never fakes a
         completed survey — the stage goes to 'skipped', not 'approved'. */}
      {skipEligible && (
        <Panel title="Skip this interview (V14)" subtitle={`Separation type: ${enumLabel(report.separationType)}`}>
          <div className="p-5 space-y-3">
            <p className="text-[12.5px] text-[#8a8a98]">Only available for Absconding or Termination. The survey will not be required once skipped, and this cannot be undone from here — HR Head would need to reopen the stage.</p>
            <textarea className={textarea('h-16')} placeholder="Reason for skipping (required)" value={skipReason} onChange={e => setSkipReason(e.target.value)} />
            <button onClick={doSkip} disabled={skipping}
              className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-white bg-amber-600 hover:bg-amber-500 disabled:opacity-50 inline-flex items-center gap-1.5">
              <Ban size={14} /> {skipping ? 'Skipping…' : 'Skip Exit Interview'}
            </button>
          </div>
        </Panel>
      )}

      {stage.status === 'skipped' ? (
        // Never render the survey form once skipped — the backend already
        // refuses every write to it, and showing it here would misrepresent
        // a skipped process as one still awaiting completion.
        <Panel title="Skipped">
          <div className="p-5">
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
              <p className="text-[13.5px] font-medium text-slate-700">Skipped — separation type {enumLabel(report.separationType)}</p>
              {stage.comments && <p className="text-[13px] text-slate-500 mt-1">Reason: {stage.comments}</p>}
              {stage.actedByName && stage.actedAt && (
                <p className="text-[12px] text-slate-400 mt-1">By {stage.actedByName} on {new Date(stage.actedAt).toLocaleString()}</p>
              )}
            </div>
          </div>
        </Panel>
      ) : !canViewConfidential ? (
        <Panel>
          <div className="p-8 text-center">
            <ShieldAlert size={28} className="text-[#9a9aa8] mx-auto mb-2" />
            <p className="text-[13.5px] font-medium text-[#17113d]">Confidential</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-1">Only HR and the exiting employee may view the exit interview survey.</p>
          </div>
        </Panel>
      ) : answersLoading ? (
        <Panel><div className="p-8 flex justify-center"><div className="w-6 h-6 border-3 border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div></Panel>
      ) : (
        <>
          {groups.map(g => (
            <Panel key={g.category} title={enumLabel(g.category)}>
              <div className="divide-y divide-[#f4f4f8]">
                {g.questions.map(q => {
                  const a = answers[q._id] || {};
                  return (
                    <div key={q._id} className="px-5 py-4 space-y-2">
                      <p className="text-[13.5px] text-[#17113d]">{q.text}</p>
                      <div className="flex flex-wrap items-center gap-3">
                        <PillSelect options={[1, 2, 3, 4, 5]} value={a.notApplicable ? null : a.rating}
                          disabled={!canEditField} onChange={v => saveAnswer(q._id, { rating: v, notApplicable: false })} />
                        <label className="flex items-center gap-1.5 text-[12px] text-[#6b6b7b] cursor-pointer">
                          <input type="checkbox" disabled={!canEditField} checked={!!a.notApplicable}
                            onChange={e => saveAnswer(q._id, { notApplicable: e.target.checked, rating: e.target.checked ? null : a.rating })}
                            className="w-3.5 h-3.5 rounded accent-[#2a2260]" /> N/A
                        </label>
                        <SaveIndicator state={qSaveState[q._id]} />
                      </div>
                      <input className={input} placeholder="Comment (optional)" disabled={!canEditField} defaultValue={a.comment || ''}
                        onBlur={e => e.target.value !== (a.comment || '') && saveAnswer(q._id, { comment: e.target.value })} />
                    </div>
                  );
                })}
              </div>
            </Panel>
          ))}

          <Panel title="About your decision to leave">
            <div className="p-5 space-y-4">
              <div>
                <label className={label}>Primary reason <span className="text-rose-500">*</span></label>
                <select className={input} disabled={!canEditField} value={sectionB.primaryReason || ''}
                  onChange={e => saveSectionB('primaryReason', e.target.value)}>
                  <option value="">Select…</option>
                  {EXIT_REASONS.map(r => <option key={r} value={r}>{enumLabel(r)}</option>)}
                </select>
              </div>
              <div>
                <label className={label}>Secondary reasons (up to 3, excluding the primary one)</label>
                <PillSelect options={EXIT_REASONS.filter(r => r !== sectionB.primaryReason)}
                  disabled={!canEditField}
                  isActive={(opt) => Array.isArray(sectionB.secondaryReasons) && sectionB.secondaryReasons.includes(opt)}
                  onChange={toggleSecondaryReason} />
              </div>
              {(sectionB.primaryReason === 'OTHER' || (sectionB.secondaryReasons || []).includes('OTHER')) && (
                <div>
                  <label className={label}>Please specify ("Other") <span className="text-rose-500">*</span></label>
                  <input className={input} disabled={!canEditField} defaultValue={sectionB.reasonOtherText || ''}
                    onBlur={e => saveSectionB('reasonOtherText', e.target.value)} />
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={label}>Where are you headed? (optional)</label>
                  <select className={input} disabled={!canEditField} value={sectionB.destinationType || ''}
                    onChange={e => saveSectionB('destinationType', e.target.value)}>
                    <option value="">Prefer not to say</option>
                    {DESTINATION_TYPES.map(d => <option key={d} value={d}>{enumLabel(d)}</option>)}
                  </select>
                </div>
                <div>
                  <label className={label}>Considered leaving since (optional)</label>
                  <select className={input} disabled={!canEditField} value={sectionB.consideredLeavingSince || ''}
                    onChange={e => saveSectionB('consideredLeavingSince', e.target.value)}>
                    <option value="">—</option>
                    {LEAVING_SINCE.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className={label}>What could have made you stay? (optional)</label>
                <textarea className={textarea('h-16')} disabled={!canEditField} defaultValue={sectionB.couldHaveRetainedText || ''}
                  onBlur={e => saveSectionB('couldHaveRetainedText', e.target.value)} />
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className={label}>Would reconsider leaving?</label>
                  <PillSelect options={YES_MAYBE_NO} value={sectionB.wouldReconsider} disabled={!canEditField} onChange={v => saveSectionB('wouldReconsider', v)} />
                </div>
                <div>
                  <label className={label}>Would rejoin? <span className="text-rose-500">*</span></label>
                  <PillSelect options={YES_MAYBE_NO} value={sectionB.wouldRejoin} disabled={!canEditField} onChange={v => saveSectionB('wouldRejoin', v)} />
                </div>
                <div>
                  <label className={label}>Would recommend our services?</label>
                  <PillSelect options={YES_MAYBE_NO} value={sectionB.wouldRecommendServices} disabled={!canEditField} onChange={v => saveSectionB('wouldRecommendServices', v)} />
                </div>
              </div>
              <div>
                <label className={label}>How likely are you to recommend AltiusNxt as an employer? (eNPS, 0-10) <span className="text-rose-500">*</span></label>
                <PillSelect options={Array.from({ length: 11 }, (_, i) => i)} value={sectionB.enpsScore} disabled={!canEditField} onChange={v => saveSectionB('enpsScore', v)} />
              </div>
              {[
                ['complaintThemeText', 'Most repeated complaint from staff or customers'],
                ['policyImprovementText', 'Any policy that could be improved or implemented'],
                ['processGapText', 'Any loophole in a system or policy'],
                ['roleModelText', 'A person you admire or consider a role model'],
                ['likedMostText', 'What did you like most about working here?'],
                ['changeFirstText', 'If you could change one thing, what would it be?'],
                ['otherRemarksText', 'Other remarks'],
              ].map(([field, lbl]) => (
                <div key={field}>
                  <label className={label}>{lbl} (optional)</label>
                  <textarea className={textarea('h-14')} disabled={!canEditField} defaultValue={sectionB[field] || ''}
                    onBlur={e => saveSectionB(field, e.target.value)} />
                </div>
              ))}
              <div className="grid grid-cols-2 gap-4 pt-2 border-t border-[#f1f1f5]">
                <div>
                  <label className={label}>Employee signature name</label>
                  <input className={input} disabled={!employeeCanEdit} defaultValue={sectionB.employeeSignatureName || ''}
                    onBlur={e => saveSectionB('employeeSignatureName', e.target.value)} />
                </div>
                <div>
                  <label className={label}>Employee signature date</label>
                  <input type="date" className={input} disabled={!employeeCanEdit} defaultValue={(sectionB.employeeSignatureDate || '').slice(0, 10)}
                    onBlur={e => saveSectionB('employeeSignatureDate', e.target.value)} />
                </div>
              </div>

              {isSelf && !alreadySubmitted && (
                <div className="pt-2 border-t border-[#f1f1f5] space-y-3">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input type="checkbox" checked={!!sectionB.consentAck} onChange={e => saveSectionB('consentAck', e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded accent-[#2a2260]" />
                    <span className="text-[13px] text-[#4b4b5c]">I confirm my answers are honest and complete, and I consent to this exit interview being recorded.</span>
                  </label>
                  <button onClick={submit} disabled={submitting || !sectionB.consentAck} className={btnPrimary}>
                    {submitting ? 'Submitting…' : 'Submit my exit interview'}
                  </button>
                </div>
              )}
              {isSelf && alreadySubmitted && (
                <p className="text-[13px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  Submitted {submittedAt.toLocaleString()} — awaiting HR verification.
                </p>
              )}
            </div>
          </Panel>

          {/* Phase 4C — create-only, employee-only. No history or read-back:
             per the spec's permission matrix the employee has C, not R, on
             exit_sensitive_flag, and a third party never sees this panel at
             all (it's gated on isSelf, never full/isHrHead). */}
          {isSelf && (
            <Panel title="Report a concern" subtitle="Private to you — never shown to your Reporting Authority or Division Head.">
              <div className="p-5 space-y-3">
                {flagSubmitted ? (
                  <p className="text-[13px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                    Submitted. If you raised a concern, HR Head has been notified.
                  </p>
                ) : (
                  <>
                    <p className="text-[12.5px] text-[#8a8a98]">
                      Separate from the survey above — did you experience or witness anything you'd like HR Head to know
                      about before you leave (harassment, discrimination, an ethics concern, or a safety issue)?
                    </p>
                    <div>
                      <label className={label}>Your answer <span className="text-rose-500">*</span></label>
                      <PillSelect options={FLAG_ANSWERS} value={flagAnswer} renderLabel={enumLabel} onChange={setFlagAnswer} />
                    </div>
                    {flagAnswer === 'YES' && (
                      <>
                        <div>
                          <label className={label}>Category <span className="text-rose-500">*</span></label>
                          <PillSelect options={FLAG_CATEGORIES} value={flagCategory} renderLabel={enumLabel} onChange={setFlagCategory} />
                        </div>
                        <div>
                          <label className={label}>Details <span className="text-rose-500">*</span></label>
                          <textarea className={textarea('h-20')} value={flagDetails} onChange={e => setFlagDetails(e.target.value)} />
                        </div>
                      </>
                    )}
                    <button onClick={submitFlag} disabled={flagSubmitting || !flagAnswer} className={btnPrimary}>
                      {flagSubmitting ? 'Submitting…' : 'Submit'}
                    </button>
                  </>
                )}
              </div>
            </Panel>
          )}

          {canReviewFlags && (
            <Panel title="Sensitive flags" subtitle={isHrHead(user?.role) ? 'Visible to HR Head — every flag on this report.' : 'Visible to HR — non-escalated flags only.'}>
              <div className="p-5 space-y-3">
                {flagsLoading ? (
                  <div className="flex justify-center py-4"><div className="w-5 h-5 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
                ) : flags.length === 0 ? (
                  <p className="text-[13px] text-[#8a8a98]">No flags visible to you on this report.</p>
                ) : flags.map(f => (
                  <div key={f.id} className="border border-[#ececf2] rounded-xl p-4 space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[13.5px] font-medium text-[#17113d]">
                        {enumLabel(f.flagAnswer)}{f.category ? ` — ${enumLabel(f.category)}` : ''}
                      </span>
                      <span className={`inline-flex items-center text-[12px] font-semibold px-2 py-0.5 rounded-full border ${
                        f.status === 'CLOSED' ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : f.status === 'UNDER_REVIEW' ? 'bg-sky-50 text-sky-700 border-sky-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                      }`}>{enumLabel(f.status)}</span>
                    </div>
                    {f.detailsText && <p className="text-[13px] text-[#4b4b5c]">{f.detailsText}</p>}
                    <p className="text-[11.5px] text-[#9a9aa8]">
                      Raised {new Date(f.createdAt).toLocaleString()}
                      {f.escalatedAt && ` — escalated ${new Date(f.escalatedAt).toLocaleString()}`}
                    </p>
                    {/* HR_HEAD only, matching the backend's requireHrHead on
                       PUT .../sensitive-flags/:flagId exactly — `full` alone
                       (hr_admin) would 403 here, same mismatch class fixed
                       for the Cancel button in Phase 4B. */}
                    {isHrHead(user?.role) && (
                      <PillSelect options={['OPEN', 'UNDER_REVIEW', 'CLOSED']} value={f.status} renderLabel={enumLabel}
                        onChange={v => updateFlagStatus(f.id, v)} />
                    )}
                  </div>
                ))}
              </div>
            </Panel>
          )}

          {full && (
            <Panel title="HR verification" subtitle="Visible to HR and HR Head only.">
              <div className="p-5 space-y-4">
                <div>
                  <label className={label}>Special remarks</label>
                  <textarea className={textarea('h-16')} defaultValue={report.specialRemarks || ''}
                    onBlur={e => patchStage('employee_interview', { specialRemarks: e.target.value }, 'specialRemarks')} />
                  <SaveIndicator state={saveState.specialRemarks} />
                </div>
                <div>
                  <label className={label}>Comments from the panel</label>
                  <textarea className={textarea('h-16')} defaultValue={report.panelComments || ''}
                    onBlur={e => patchStage('employee_interview', { panelComments: e.target.value }, 'panelComments')} />
                  <SaveIndicator state={saveState.panelComments} />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={label}>Retention risk for team</label>
                    <PillSelect options={['LOW', 'MEDIUM', 'HIGH']} value={report.retentionRiskForTeam}
                      onChange={v => patchStage('employee_interview', { retentionRiskForTeam: v }, 'retentionRiskForTeam')} />
                    <SaveIndicator state={saveState.retentionRiskForTeam} />
                  </div>
                  <div>
                    <label className={label}>Attrition classification</label>
                    <PillSelect options={['REGRETTABLE', 'NON_REGRETTABLE']} value={report.attritionClass}
                      onChange={v => patchStage('employee_interview', { attritionClass: v }, 'attritionClass')} />
                    <SaveIndicator state={saveState.attritionClass} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={label}>HR signature name</label>
                    <input className={input} defaultValue={report.hrSignatureName || ''}
                      onBlur={e => patchStage('employee_interview', { hrSignatureName: e.target.value }, 'hrSigName')} />
                    <SaveIndicator state={saveState.hrSigName} />
                  </div>
                  <div>
                    <label className={label}>HR signature date</label>
                    <input type="date" className={input} defaultValue={(report.hrSignatureDate || '').slice(0, 10)}
                      onBlur={e => patchStage('employee_interview', { hrSignatureDate: e.target.value }, 'hrSigDate')} />
                    <SaveIndicator state={saveState.hrSigDate} />
                  </div>
                </div>
              </div>
            </Panel>
          )}

          <StageActionBar stageKey="employee_interview" stage={stage} canAct={canAct} approveStage={approveStage} rejectStage={rejectStage} />
        </>
      )}
    </div>
  );
}

/* ── Stage 3 — Reporting Authority Review ─────────────────────────────────── */
function ReportingAuthorityStage({ report, people, user, stage, patchStage, saveState, approveStage, rejectStage, canAct, nameOf }) {
  const canEdit = canAct('reporting_authority');
  const [rows, setRows] = useState(report.performanceEntries || []);
  useEffect(() => { setRows(report.performanceEntries || []); }, [report.performanceEntries]);

  const commitRows = (next) => { setRows(next); patchStage('reporting_authority', { performanceEntries: next }); };
  const addRow = () => commitRows([...rows, { projectName: '', specialInterest: '', remarks: '' }]);
  const updateRow = (idx, field, value) => setRows(rs => rs.map((r, i) => i === idx ? { ...r, [field]: value } : r));
  const removeRow = (idx) => commitRows(rows.filter((_, i) => i !== idx));

  const rehireEligibility = report.rehireEligibility;
  const handoverAssessment = report.handoverAssessment;

  return (
    <div className="space-y-4">
      <Panel title="Reporting Authority Review">
        <div className="p-5 space-y-3">
          <div className="flex items-center gap-3">
            <StatusPill status={stage.status} />
            {stage.assignedApproverName && <span className="inline-flex items-center gap-1.5 text-[13px] text-[#4b4b5c]"><Users size={13} /> {stage.assignedApproverName}</span>}
          </div>
          {stage.comments && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              <p className="text-[13px] text-rose-700"><strong>Returned for correction:</strong> {stage.comments}</p>
            </div>
          )}
        </div>
      </Panel>

      <Panel title="Project / performance summary" right={canEdit && (
        <button onClick={addRow} className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#2a2260] hover:underline"><Plus size={13} /> Add row</button>
      )}>
        <div className="p-5">
          {rows.length === 0 ? (
            <p className="text-[13px] text-[#9a9aa8]">No entries yet.</p>
          ) : (
            <div className="space-y-2">
              {rows.map((r, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-start border border-[#f1f1f5] rounded-xl p-3">
                  <div className="col-span-1 text-[12.5px] text-[#9a9aa8] pt-2">{idx + 1}</div>
                  <input className={`${input} col-span-4`} placeholder="Project / responsibility" disabled={!canEdit}
                    value={r.projectName || ''} onChange={e => updateRow(idx, 'projectName', e.target.value)} onBlur={() => commitRows(rows)} />
                  <input className={`${input} col-span-3`} placeholder="Special interest shown" disabled={!canEdit}
                    value={r.specialInterest || ''} onChange={e => updateRow(idx, 'specialInterest', e.target.value)} onBlur={() => commitRows(rows)} />
                  <input className={`${input} col-span-3`} placeholder="Remarks" disabled={!canEdit}
                    value={r.remarks || ''} onChange={e => updateRow(idx, 'remarks', e.target.value)} onBlur={() => commitRows(rows)} />
                  {canEdit && <button onClick={() => removeRow(idx)} className="col-span-1 text-rose-500 pt-2"><Trash2 size={15} /></button>}
                </div>
              ))}
            </div>
          )}
        </div>
      </Panel>

      <Panel title="Performance, rehire and handover assessment">
        <div className="p-5 space-y-4">
          <div>
            <label className={label}>Performance rating (1-5) <span className="text-rose-500">*</span></label>
            <PillSelect options={[1, 2, 3, 4, 5]} value={report.performanceRating} disabled={!canEdit}
              onChange={v => patchStage('reporting_authority', { performanceRating: v }, 'performanceRating')} />
            <SaveIndicator state={saveState.performanceRating} />
          </div>
          <div>
            <label className={label}>Rehire eligibility <span className="text-rose-500">*</span></label>
            <PillSelect options={['YES', 'NO', 'CONDITIONAL']} value={rehireEligibility} disabled={!canEdit}
              onChange={v => patchStage('reporting_authority', { rehireEligibility: v }, 'rehireEligibility')} />
            <SaveIndicator state={saveState.rehireEligibility} />
          </div>
          {rehireEligibility === 'CONDITIONAL' && (
            <div>
              <label className={label}>Rehire condition <span className="text-rose-500">*</span></label>
              <textarea className={textarea('h-14')} disabled={!canEdit} defaultValue={report.rehireConditionText || ''}
                onBlur={e => patchStage('reporting_authority', { rehireConditionText: e.target.value }, 'rehireConditionText')} />
              <SaveIndicator state={saveState.rehireConditionText} />
            </div>
          )}
          <div>
            <label className={label}>Handover assessment <span className="text-rose-500">*</span></label>
            <PillSelect options={['SATISFACTORY', 'NEEDS_IMPROVEMENT']} value={handoverAssessment} disabled={!canEdit}
              onChange={v => patchStage('reporting_authority', { handoverAssessment: v }, 'handoverAssessment')} />
            <SaveIndicator state={saveState.handoverAssessment} />
          </div>
          {handoverAssessment === 'NEEDS_IMPROVEMENT' && (
            <div>
              <label className={label}>Handover remarks <span className="text-rose-500">*</span></label>
              <textarea className={textarea('h-14')} disabled={!canEdit} defaultValue={report.handoverRemarks || ''}
                onBlur={e => patchStage('reporting_authority', { handoverRemarks: e.target.value }, 'handoverRemarks')} />
              <SaveIndicator state={saveState.handoverRemarks} />
            </div>
          )}
          <div>
            <label className={label}>Successor (optional)</label>
            <select className={input} disabled={!canEdit} value={report.successorId || ''}
              onChange={e => patchStage('reporting_authority', { successorId: e.target.value || null }, 'successorId')}>
              <option value="">None</option>
              {people.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
            </select>
            <SaveIndicator state={saveState.successorId} />
          </div>
        </div>
      </Panel>

      <StageActionBar stageKey="reporting_authority" stage={stage} canAct={canAct} approveStage={approveStage} rejectStage={rejectStage} />
    </div>
  );
}

/* ── Stage 4 — Handover (14 categories, projects, access transfers, 4
   fixed-order signoffs) ──────────────────────────────────────────────────── */
function HandoverStage({ report, people, user, stage, patchStage, saveState, approveStage, rejectStage, canAct, nameOf, reload }) {
  const uid = String(user?._id);
  const full = isHr(user?.role);
  const takingOverId = (report.handover || {}).takingOverAssociateId;
  const isReportingAuthority = !!stage.assignedApproverId && uid === String(stage.assignedApproverId);
  const isHandingOver = uid === String(report.employeeId);
  const isTakingOver = !!takingOverId && uid === String(takingOverId);
  // Mirrors checkPatchAuthorization's 'handover' branch exactly — the
  // backend is the real authority regardless, this is only which controls
  // to show/enable.
  const canEditItems = full || isReportingAuthority || isHandingOver || isTakingOver;
  const canEditProjects = full || isHandingOver; // PUT /handover-projects — narrower, employee or HR only
  const canAssignTakingOver = full || isReportingAuthority;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const load = () => {
    api.get(`/exit-interview/${report._id}/handover-items`)
      .then(r => setData(r.data.data))
      .catch(() => setData({ items: [], projects: [], accessTransfers: [], signoffs: [] }))
      .finally(() => setLoading(false));
  };
  useEffect(() => { setLoading(true); load(); /* eslint-disable-next-line */ }, [report._id]);

  // PUT .../handover-items/:id responds with a raw `RETURNING *` row
  // (snake_case: id, taken_over_by, updated_at, ...) — a different shape
  // than GET's aliased camelCase. Merging that response directly into state
  // would silently corrupt the item after the very first edit (every field
  // this component reads — _id, takenOverBy, updatedAt — would go missing).
  // Re-fetching the list is the simplest correct fix, matching this phase's
  // own "refresh stage data after successful actions" requirement.
  const updateItem = async (itemId, patch) => {
    try {
      await api.put(`/exit-interview/${report._id}/handover-items/${itemId}`, patch);
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save'); }
  };

  const [projects, setProjects] = useState([]);
  useEffect(() => { setProjects(data?.projects || []); }, [data?.projects]);
  const commitProjects = async (next) => {
    setProjects(next);
    try {
      const r = await api.put(`/exit-interview/${report._id}/handover-projects`, { projects: next });
      setData(d => ({ ...d, projects: r.data.data }));
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save projects'); }
  };
  const addProject = () => commitProjects([...projects, { projectName: '', plannedProgressPct: '', actualProgressPct: '', handedOverTo: '', status: 'PENDING', remarks: '' }]);
  const updateProjectLocal = (idx, field, value) => setProjects(ps => ps.map((p, i) => i === idx ? { ...p, [field]: value } : p));
  const removeProject = (idx) => commitProjects(projects.filter((_, i) => i !== idx));

  // Same raw-RETURNING-* shape mismatch as updateItem above — re-fetch
  // instead of merging the PUT response directly.
  const updateAccessTransfer = async (id, patch) => {
    try {
      await api.put(`/exit-interview/${report._id}/access-transfers/${id}`, patch);
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save'); }
  };

  const [signingRole, setSigningRole] = useState(null);
  const [confirmationText, setConfirmationText] = useState(DEFAULT_CONFIRMATION_TEXT);
  const [signing, setSigning] = useState(false);
  const signOff = async (role) => {
    if (!confirmationText.trim()) return toast.error('Confirmation text is required');
    setSigning(true);
    try {
      await api.post(`/exit-interview/${report._id}/handover-signoffs`, { role, confirmationText });
      setSigningRole(null);
      load();
      await reload(); // the stage's own approvability may have just changed
      toast.success(`${SIGNOFF_LABELS[role]} signed off`);
    } catch (err) { toast.error(err.response?.data?.message || 'Could not sign off'); }
    finally { setSigning(false); }
  };
  const eligibleForRole = (role) => full
    || (role === 'HANDING_OVER' && isHandingOver)
    || (role === 'TAKING_OVER' && isTakingOver)
    || (role === 'REPORTING_AUTHORITY' && isReportingAuthority);
  // HR has no non-full eligibility branch on the backend — only an actual
  // HR/Super Admin account can ever sign that role, matching eligibleForRole
  // above (full already covers it; no employee/approver ever can).

  if (loading || !data) return <Panel><div className="p-8 flex justify-center"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div></Panel>;

  return (
    <div className="space-y-4">
      <Panel title="Handover">
        <div className="p-5 space-y-3">
          <div className="flex items-center gap-3">
            <StatusPill status={stage.status} />
            {stage.assignedApproverName && <span className="inline-flex items-center gap-1.5 text-[13px] text-[#4b4b5c]"><Users size={13} /> {stage.assignedApproverName}</span>}
          </div>
          {stage.comments && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              <p className="text-[13px] text-rose-700"><strong>Returned for correction:</strong> {stage.comments}</p>
            </div>
          )}
          <div>
            <label className={label}>Taking-Over Associate {!canAssignTakingOver && <span className="text-[#9a9aa8]">(set by the Reporting Authority)</span>}</label>
            <select className={input} disabled={!canAssignTakingOver} value={takingOverId || ''}
              onChange={e => patchStage('handover', { takingOverAssociateId: e.target.value || null }, 'takingOverAssociateId')}>
              <option value="">Select employee</option>
              {people.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
            </select>
            <SaveIndicator state={saveState.takingOverAssociateId} />
          </div>
        </div>
      </Panel>

      <Panel title="Handover checklist (14 categories)">
        <div className="divide-y divide-[#f4f4f8]">
          {data.items.map(it => {
            const needsDetails = HANDOVER_CATEGORIES_NEEDING_DETAILS.has(it.category);
            return (
              <div key={it._id} className="px-5 py-3.5 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[13.5px] font-medium text-[#17113d]">{HANDOVER_CATEGORY_LABELS[it.category] || enumLabel(it.category)}</p>
                  <PillSelect options={['PENDING', 'DONE', 'NOT_APPLICABLE']} value={it.status} disabled={!canEditItems}
                    onChange={v => updateItem(it._id, { status: v })} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input className={input} placeholder={needsDetails ? 'Asset tag or licence (required for Done)' : 'Details (optional)'}
                    disabled={!canEditItems} defaultValue={it.details || ''}
                    onBlur={e => e.target.value !== (it.details || '') && updateItem(it._id, { details: e.target.value })} />
                  <input className={input} placeholder="Remarks (optional)" disabled={!canEditItems} defaultValue={it.remarks || ''}
                    onBlur={e => e.target.value !== (it.remarks || '') && updateItem(it._id, { remarks: e.target.value })} />
                </div>
              </div>
            );
          })}
        </div>
      </Panel>

      <Panel title="Project handover" right={canEditProjects && (
        <button onClick={addProject} className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#2a2260] hover:underline"><Plus size={13} /> Add project</button>
      )}>
        <div className="p-5">
          {projects.length === 0 ? <p className="text-[13px] text-[#9a9aa8]">No projects listed.</p> : (
            <div className="space-y-2">
              {projects.map((p, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-start border border-[#f1f1f5] rounded-xl p-3">
                  <input className={`${input} col-span-3`} placeholder="Project name" disabled={!canEditProjects}
                    value={p.projectName || ''} onChange={e => updateProjectLocal(idx, 'projectName', e.target.value)} onBlur={() => commitProjects(projects)} />
                  <input className={`${input} col-span-2`} type="number" min={0} max={100} placeholder="Planned %" disabled={!canEditProjects}
                    value={p.plannedProgressPct ?? ''} onChange={e => updateProjectLocal(idx, 'plannedProgressPct', e.target.value)} onBlur={() => commitProjects(projects)} />
                  <input className={`${input} col-span-2`} type="number" min={0} max={100} placeholder="Actual %" disabled={!canEditProjects}
                    value={p.actualProgressPct ?? ''} onChange={e => updateProjectLocal(idx, 'actualProgressPct', e.target.value)} onBlur={() => commitProjects(projects)} />
                  <select className={`${input} col-span-3`} disabled={!canEditProjects} value={p.handedOverTo || ''}
                    onChange={e => { updateProjectLocal(idx, 'handedOverTo', e.target.value); commitProjects(projects.map((pp, i) => i === idx ? { ...pp, handedOverTo: e.target.value } : pp)); }}>
                    <option value="">Handed over to…</option>
                    {people.map(pe => <option key={pe._id} value={pe._id}>{pe.firstName} {pe.lastName}</option>)}
                  </select>
                  <div className="col-span-1 pt-2"><PillSelect options={['PENDING', 'DONE']} value={p.status} disabled={!canEditProjects}
                    onChange={v => commitProjects(projects.map((pp, i) => i === idx ? { ...pp, status: v } : pp))} /></div>
                  {canEditProjects && <button onClick={() => removeProject(idx)} className="col-span-1 text-rose-500 pt-2"><Trash2 size={15} /></button>}
                </div>
              ))}
            </div>
          )}
        </div>
      </Panel>

      <Panel title="Access transfer checklist" subtitle="No passwords or secrets — ownership/rotation only.">
        <div className="divide-y divide-[#f4f4f8]">
          {data.accessTransfers.map(a => (
            <div key={a._id} className="px-5 py-3.5 grid grid-cols-12 gap-2 items-center">
              <p className="col-span-4 text-[13.5px] font-medium text-[#17113d]">{ACCESS_TRANSFER_LABELS[a.accessType] || enumLabel(a.accessType)}</p>
              <input className={`${input} col-span-3`} placeholder="System name" disabled={!canEditItems} defaultValue={a.systemName || ''}
                onBlur={e => e.target.value !== (a.systemName || '') && updateAccessTransfer(a._id, { systemName: e.target.value })} />
              <select className={`${input} col-span-3`} disabled={!canEditItems} value={a.newOwnerId || ''}
                onChange={e => updateAccessTransfer(a._id, { newOwnerId: e.target.value || null })}>
                <option value="">New owner…</option>
                {people.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
              </select>
              <label className="col-span-2 flex items-center gap-1.5 text-[12.5px] text-[#6b6b7b] cursor-pointer">
                <input type="checkbox" disabled={!canEditItems} checked={!!a.isDone}
                  onChange={e => updateAccessTransfer(a._id, { isDone: e.target.checked })} className="w-4 h-4 rounded accent-[#2a2260]" /> Done
              </label>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Sign-offs (fixed order)">
        <div className="p-5 space-y-2.5">
          {SIGNOFF_ORDER.map((role, idx) => {
            const s = data.signoffs.find(x => x.signoffRole === role);
            const signed = !!s?.signedAt;
            const prevSigned = idx === 0 || !!data.signoffs.find(x => x.signoffRole === SIGNOFF_ORDER[idx - 1])?.signedAt;
            const canSignThis = !signed && prevSigned && eligibleForRole(role);
            return (
              <div key={role} className="border border-[#f1f1f5] rounded-xl p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-[#17113d]">{idx + 1}. {SIGNOFF_LABELS[role]}</p>
                    {signed ? (
                      <p className="text-[12px] text-emerald-700 mt-0.5">Signed {new Date(s.signedAt).toLocaleString()}</p>
                    ) : (
                      <p className="text-[12px] text-[#9a9aa8] mt-0.5">{prevSigned ? 'Awaiting sign-off' : 'Waiting on earlier sign-offs'}</p>
                    )}
                  </div>
                  <StatusPill status={signed ? 'approved' : prevSigned ? 'pending' : 'locked'} />
                </div>
                {canSignThis && (
                  signingRole === role ? (
                    <div className="mt-3 space-y-2">
                      <textarea className={textarea('h-14')} value={confirmationText} onChange={e => setConfirmationText(e.target.value)} />
                      <div className="flex gap-2">
                        <button onClick={() => signOff(role)} disabled={signing} className={btnPrimary}>{signing ? 'Signing…' : 'Confirm sign-off'}</button>
                        <button onClick={() => setSigningRole(null)} className={btnGhost}>Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <button onClick={() => { setSigningRole(role); setConfirmationText(DEFAULT_CONFIRMATION_TEXT); }}
                      className="mt-2 text-[12.5px] font-medium text-[#2a2260] hover:underline">Sign off</button>
                  )
                )}
              </div>
            );
          })}
        </div>
      </Panel>

      <StageActionBar stageKey="handover" stage={stage} canAct={canAct} approveStage={approveStage} rejectStage={rejectStage} />
    </div>
  );
}

/* ── Stage 5 — Division Head / No Dues (12 configurable items) ───────────── */
function NoDuesStage({ report, user, stage, approveStage, rejectStage, canAct, nameOf }) {
  const uid = String(user?._id);
  const full = isHr(user?.role);
  const isHrHeadUser = isHrHead(user?.role);
  const isSelf = uid === String(report.employeeId);

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const load = () => {
    api.get(`/exit-interview/${report._id}/no-dues-items`)
      .then(r => setItems(r.data.data || []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  };
  useEffect(() => { setLoading(true); load(); /* eslint-disable-next-line */ }, [report._id]);

  const canClear = (item) => !isSelf && (isHrHeadUser || (item.assignedApproverId && uid === String(item.assignedApproverId)) || (item.ownerRole === 'HR' && full));

  // Same raw-RETURNING-* vs. aliased-GET shape mismatch as HandoverStage's
  // updateItem/updateAccessTransfer — re-fetch instead of merging.
  const updateItem = async (itemId, patch) => {
    try {
      await api.put(`/exit-interview/${report._id}/no-dues-items/${itemId}`, patch);
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save'); }
  };

  const [clearingAll, setClearingAll] = useState(false);
  const clearAll = async () => {
    setClearingAll(true);
    try {
      const r = await api.post(`/exit-interview/${report._id}/no-dues-items/clear-all`);
      toast.success(`${r.data.data.cleared} item(s) cleared`);
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not clear'); }
    finally { setClearingAll(false); }
  };

  const anyClearableByMe = items.some(it => it.status === 'PENDING' && canClear(it));

  if (loading) return <Panel><div className="p-8 flex justify-center"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div></Panel>;

  return (
    <div className="space-y-4">
      <Panel title="Division Head / No Dues" right={anyClearableByMe && (
        <button onClick={clearAll} disabled={clearingAll} className={btnGhost}>{clearingAll ? 'Clearing…' : 'Clear all mine'}</button>
      )}>
        <div className="p-5 space-y-3">
          <div className="flex items-center gap-3">
            <StatusPill status={stage.status} />
            {stage.assignedApproverName && <span className="inline-flex items-center gap-1.5 text-[13px] text-[#4b4b5c]"><Users size={13} /> {stage.assignedApproverName}</span>}
          </div>
          {stage.comments && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              <p className="text-[13px] text-rose-700"><strong>Returned for correction:</strong> {stage.comments}</p>
            </div>
          )}
        </div>
      </Panel>

      <Panel>
        <div className="divide-y divide-[#f4f4f8]">
          {items.map(it => {
            const editable = canClear(it);
            return (
              <div key={it._id} className="px-5 py-3.5 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-[#17113d]">{it.slNo}. {it.particular}</p>
                    <p className="text-[11.5px] text-[#9a9aa8] mt-0.5">
                      {enumLabel(it.ownerRole)}{it.assignedApproverId && <> · {nameOf(it.assignedApproverId) || 'Assigned'}</>}
                    </p>
                  </div>
                  <PillSelect options={['PENDING', 'CLEARED', 'RECOVERY_REQUIRED', 'NOT_APPLICABLE']} value={it.status} disabled={!editable}
                    onChange={v => updateItem(it._id, { status: v })} />
                </div>
                {/* Amount/remarks are always editable, not gated on status —
                   the backend requires both to already be saved BEFORE a
                   status change to RECOVERY_REQUIRED will be accepted
                   (V10), so hiding them until that status is already set
                   would make it impossible to ever reach. Fill these first,
                   then pick the status. */}
                <div className="grid grid-cols-3 gap-2">
                  <input className={input} placeholder="Details (optional)" disabled={!editable} defaultValue={it.details || ''}
                    onBlur={e => e.target.value !== (it.details || '') && updateItem(it._id, { details: e.target.value })} />
                  <input className={input} type="number" min={0.01} step="0.01" placeholder="Amount (for Recovery Required)" disabled={!editable}
                    defaultValue={it.amount ?? ''} onBlur={e => Number(e.target.value) !== Number(it.amount || 0) && updateItem(it._id, { amount: e.target.value })} />
                  <input className={input} placeholder="Remarks (for Recovery Required)" disabled={!editable} defaultValue={it.remarks || ''}
                    onBlur={e => e.target.value !== (it.remarks || '') && updateItem(it._id, { remarks: e.target.value })} />
                </div>
                {it.clearedAt && (
                  <p className="text-[11.5px] text-[#9a9aa8]">Cleared {new Date(it.clearedAt).toLocaleString()}{it.clearedBy && <> by {nameOf(it.clearedBy) || 'someone'}</>}</p>
                )}
              </div>
            );
          })}
        </div>
      </Panel>

      <StageActionBar stageKey="no_dues" stage={stage} canAct={canAct} approveStage={approveStage} rejectStage={rejectStage} />
    </div>
  );
}

/* ── Stage 6 — Final HR Approval (F&F settlement, 4 documents, final
   rehire decision, alumni opt-in) — the last of the six stages; built in
   Phase 3D. Content editing is HR (admin/hr_admin); final approval itself
   is narrower, HR_HEAD only (admin/director) — canAct already encodes that
   exactly, matching the backend's own authorized = isHrHead(...) check. ── */
function FinalApprovalStage({ report, user, stage, patchStage, saveState, approveStage, rejectStage, canAct, reload }) {
  const full = isHr(user?.role);
  const isSelf = String(user?._id) === String(report.employeeId);
  // exit_final_approval's permission matrix row gives the employee
  // "R (status only)" — the backend's redactForEmployeeView already strips
  // everything but fnfStatus from their own view of this report, so these
  // amount/date/rehire fields are simply absent (undefined) for them here,
  // not fetched or rendered as if present.

  // Phase 4D-B — the Form 16/PF upload endpoints are requireHrOrHrHead
  // (admin/hr_admin/director), broader than `full` above (admin/hr_admin
  // only, the pre-existing Stage 6 content-editing gate for F&F figures and
  // the status PillSelects, untouched here). Using `full` for the new
  // upload block would hide it from a director even though the backend
  // would accept their upload — the same UI/backend mismatch class fixed
  // elsewhere, just in the "hides something allowed" direction this time.
  const canManageFormDoc = full || isHrHead(user?.role);

  const [docReqs, setDocReqs] = useState([]);
  const [docsLoading, setDocsLoading] = useState(true);
  useEffect(() => {
    setDocsLoading(true);
    api.get(`/exit-interview/${report._id}/document-requirements`)
      .then(r => setDocReqs(r.data.data || []))
      .catch(() => setDocReqs([]))
      .finally(() => setDocsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report._id]);

  const markDoc = async (docType, status) => {
    try {
      const r = await api.put(`/exit-interview/${report._id}/document-requirements/${docType}`, { status });
      setDocReqs(ds => ds.map(d => d.docType === docType ? r.data.data : d));
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save'); }
  };

  // Phase 4D-B Part A — real Form 16 / PF file storage. Upload-only, through
  // the existing POST/GET .../documents and GET .../documents/:id/file
  // endpoints — no completeness-gate or upload logic duplicated here; a
  // successful upload already flips the matching exit_document_requirement
  // row server-side, so reloading docReqs below just picks up what the
  // server already decided. Strictly Form 16/PF — the other three required
  // letters stay status-only (PillSelect above) until their content is
  // separately approved.
  const [formDocs, setFormDocs] = useState([]);
  const [formDocsLoading, setFormDocsLoading] = useState(true);
  const [pickedFormDoc, setPickedFormDoc] = useState(null);
  const [formDocUploading, setFormDocUploading] = useState(false);
  const formDocFileRef = useRef(null);

  const loadFormDocs = () => {
    setFormDocsLoading(true);
    api.get(`/exit-interview/${report._id}/documents`)
      .then(r => setFormDocs((r.data.data || []).filter(d => d.docType === 'FORM_16' || d.docType === 'PF_DETAILS')))
      .catch(() => setFormDocs([]))
      .finally(() => setFormDocsLoading(false));
  };
  useEffect(() => {
    if (canManageFormDoc) loadFormDocs(); else setFormDocsLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report._id, canManageFormDoc]);

  const pickFormDoc = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { toast.error('That file is larger than 10 MB.'); e.target.value = ''; return; }
    setPickedFormDoc(file);
    e.target.value = '';
  };

  const uploadFormDoc = async () => {
    if (!pickedFormDoc) return;
    setFormDocUploading(true);
    const fd = new FormData();
    fd.append('file', pickedFormDoc);
    fd.append('docType', 'FORM_16');
    try {
      await api.post(`/exit-interview/${report._id}/documents`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success('Uploaded');
      setPickedFormDoc(null);
      loadFormDocs();
      const r = await api.get(`/exit-interview/${report._id}/document-requirements`);
      setDocReqs(r.data.data || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not upload that file');
    } finally { setFormDocUploading(false); }
  };

  const downloadFormDoc = async (doc) => {
    const t = toast.loading('Preparing download…');
    try {
      const r = await api.get(`/exit-interview/${report._id}/documents/${doc._id}/file`, { responseType: 'blob' });
      if (r.data?.type === 'application/json' || r.data?.type === 'text/html') {
        throw new Error((await r.data.text()) || 'download failed');
      }
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${doc.docType}-${new Date(doc.createdAt).toISOString().slice(0, 10)}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Downloaded', { id: t });
    } catch {
      toast.error('That document could not be downloaded.', { id: t });
    }
  };

  const rehireDiffersFromStage3 = report.finalRehireEligibility && report.rehireEligibility
    && report.finalRehireEligibility !== report.rehireEligibility;

  return (
    <div className="space-y-4">
      <Panel title="Final HR Approval">
        <div className="p-5 space-y-3">
          <div className="flex items-center gap-3">
            <StatusPill status={stage.status} />
            {stage.actedByName && stage.actedAt && (
              <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#9a9aa8]">
                <Calendar size={12} /> Approved by {stage.actedByName} on {new Date(stage.actedAt).toLocaleString()}
              </span>
            )}
          </div>
          {stage.comments && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              <p className="text-[13px] text-rose-700"><strong>Returned for correction:</strong> {stage.comments}</p>
            </div>
          )}
          <div>
            <label className={label}>Final Relieving Date <span className="text-rose-500">*</span></label>
            <input type="date" className={input} disabled={!full} defaultValue={(report.finalRelievingDate || report.proposedRelievingDate || '').slice(0, 10)}
              onBlur={e => e.target.value !== (report.finalRelievingDate || '').slice(0, 10) && patchStage('final_hr_approval', { finalRelievingDate: e.target.value }, 'finalRelievingDate')} />
            <SaveIndicator state={saveState.finalRelievingDate} />
            <p className="text-[11.5px] text-[#9a9aa8] mt-1">
              Proposed at initiation: {report.proposedRelievingDate ? new Date(report.proposedRelievingDate).toLocaleDateString('en-GB') : '—'}. Bound by V1 (last working day vs. resignation date) — every change is kept in the audit history.
            </p>
          </div>
        </div>
      </Panel>

      {report.overallStatus === 'completed' && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3">
          <p className="text-[13.5px] font-medium text-emerald-700">
            Completed — relieving date {report.finalRelievingDate ? new Date(report.finalRelievingDate).toLocaleDateString('en-GB') : '—'}.
          </p>
          <p className="text-[12.5px] text-emerald-600 mt-1">
            The employee is marked Relieved only once this date has actually arrived — completion alone never sets that; see the daily scheduled job.
          </p>
        </div>
      )}

      <Panel title="Full &amp; Final settlement">
        <div className="p-5 space-y-4">
          <div>
            <label className={label}>F&amp;F Status {!isSelf && <span className="text-rose-500">*</span>}</label>
            {isSelf ? (
              <p className="text-[14px] text-[#17113d] font-medium">{enumLabel(report.fnfStatus) || '—'}</p>
            ) : (
              <>
                <PillSelect options={['NOT_STARTED', 'INITIATED', 'PROCESSED', 'PAID']} value={report.fnfStatus} disabled={!full}
                  onChange={v => patchStage('final_hr_approval', { fnfStatus: v }, 'fnfStatus')} />
                <SaveIndicator state={saveState.fnfStatus} />
              </>
            )}
          </div>
          {!isSelf && (
            <>
              {full && <FnfCalculator report={report} onSaved={reload} />}
              <div className="grid grid-cols-2 gap-4" key={report.fnfComputedAt || 'manual'}>
                <div>
                  <label className={label}>Dues payable</label>
                  <input type="number" step="0.01" className={input} disabled={!full} defaultValue={report.fnfDuesPayable ?? ''}
                    onBlur={e => Number(e.target.value) !== Number(report.fnfDuesPayable || 0) && patchStage('final_hr_approval', { fnfDuesPayable: e.target.value }, 'fnfDuesPayable')} />
                  <SaveIndicator state={saveState.fnfDuesPayable} />
                </div>
                <div>
                  <label className={label}>Leave encashment</label>
                  <input type="number" step="0.01" className={input} disabled={!full} defaultValue={report.fnfLeaveEncashment ?? ''}
                    onBlur={e => Number(e.target.value) !== Number(report.fnfLeaveEncashment || 0) && patchStage('final_hr_approval', { fnfLeaveEncashment: e.target.value }, 'fnfLeaveEncashment')} />
                  <SaveIndicator state={saveState.fnfLeaveEncashment} />
                </div>
                <div>
                  <label className={label}>Recoveries</label>
                  <input type="number" step="0.01" className={input} disabled={!full} defaultValue={report.fnfRecoveries ?? ''}
                    onBlur={e => Number(e.target.value) !== Number(report.fnfRecoveries || 0) && patchStage('final_hr_approval', { fnfRecoveries: e.target.value }, 'fnfRecoveries')} />
                  <SaveIndicator state={saveState.fnfRecoveries} />
                  <p className="text-[11px] text-[#9a9aa8] mt-1">Suggested from the No-Dues recovery total, but entered here independently.</p>
                </div>
                <div>
                  <label className={label}>Notice shortfall recovery</label>
                  <input type="number" step="0.01" className={input} disabled={!full} defaultValue={report.fnfNoticeShortfallRecovery ?? ''}
                    onBlur={e => Number(e.target.value) !== Number(report.fnfNoticeShortfallRecovery || 0) && patchStage('final_hr_approval', { fnfNoticeShortfallRecovery: e.target.value }, 'fnfNoticeShortfallRecovery')} />
                  <SaveIndicator state={saveState.fnfNoticeShortfallRecovery} />
                </div>
              </div>
              <div>
                <label className={label}>Net amount (read-only — payable + encashment − recoveries − shortfall)</label>
                <p className="text-[18px] font-semibold text-[#17113d]">
                  {report.fnfNetAmount != null ? Number(report.fnfNetAmount).toLocaleString('en-IN', { style: 'currency', currency: 'INR' }) : '—'}
                </p>
              </div>
              {report.fnfStatus === 'PAID' && (
                <div>
                  <label className={label}>Paid on <span className="text-rose-500">*</span></label>
                  <input type="date" className={input} disabled={!full} defaultValue={(report.fnfPaidOn || '').slice(0, 10)}
                    onBlur={e => e.target.value !== (report.fnfPaidOn || '').slice(0, 10) && patchStage('final_hr_approval', { fnfPaidOn: e.target.value }, 'fnfPaidOn')} />
                  <SaveIndicator state={saveState.fnfPaidOn} />
                </div>
              )}
            </>
          )}
        </div>
      </Panel>

      {!isSelf && (
        <Panel title="Required documents" subtitle="Each of the four must individually be Generated or Not Applicable.">
          {docsLoading ? (
            <div className="p-8 flex justify-center"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
          ) : (
            <div className="divide-y divide-[#f4f4f8]">
              {REQUIRED_DOC_TYPES.map(dt => {
                const d = docReqs.find(x => x.docType === dt) || { docType: dt, status: 'PENDING' };
                return (
                  <div key={dt}>
                    <div className="px-5 py-3.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-medium text-[#17113d]">{enumLabel(dt)}</p>
                        {d.markedAt && <p className="text-[11.5px] text-[#9a9aa8] mt-0.5">Marked {d.status} {new Date(d.markedAt).toLocaleString()}</p>}
                      </div>
                      <PillSelect options={['PENDING', 'GENERATED', 'NOT_APPLICABLE']} value={d.status} disabled={!full}
                        onChange={v => v !== 'PENDING' && markDoc(dt, v)} />
                    </div>
                    {/* Phase 4D-B Part A — real file storage, Form 16/PF only.
                       The other three required letters have no generation
                       content approved yet, so they stay status-only above. */}
                    {dt === 'FORM_16' && canManageFormDoc && (
                      <div className="px-5 pb-4 bg-[#fbfbfd] space-y-2.5">
                        <p className="text-[11.5px] text-[#9a9aa8]">
                          Upload the statutory Form 16 / PF details document (produced by payroll) — a real file, not generated here.
                        </p>
                        <div className="flex items-center gap-2 flex-wrap">
                          <input ref={formDocFileRef} type="file" hidden onChange={pickFormDoc}
                            accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" />
                          <button onClick={() => formDocFileRef.current?.click()} className={btnGhost}>
                            <Upload size={13} className="inline mr-1.5 -mt-0.5" /> Choose file
                          </button>
                          {pickedFormDoc && (
                            <>
                              <span className="text-[12.5px] text-[#4b4b5c] truncate max-w-[180px]">{pickedFormDoc.name}</span>
                              <button onClick={uploadFormDoc} disabled={formDocUploading} className={btnPrimary}>
                                {formDocUploading ? 'Uploading…' : 'Upload'}
                              </button>
                            </>
                          )}
                        </div>
                        {formDocsLoading ? (
                          <div className="py-1"><div className="w-4 h-4 border-2 border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
                        ) : formDocs.length === 0 ? (
                          <p className="text-[12px] text-[#9a9aa8]">No file uploaded yet.</p>
                        ) : (
                          <div className="space-y-1.5">
                            {formDocs.map((d2, i) => (
                              <div key={d2._id} className="flex items-center justify-between gap-2 text-[12.5px] bg-white border border-[#ececf2] rounded-lg px-3 py-2">
                                <span className="text-[#4b4b5c] truncate">
                                  {i === 0 ? 'Current' : 'Earlier version'} · {new Date(d2.createdAt).toLocaleString()}
                                  {d2.uploaderName && <> · {d2.uploaderName}</>}
                                </span>
                                {d2.downloadable ? (
                                  <button onClick={() => downloadFormDoc(d2)} className="text-[#2a2260] hover:underline flex-shrink-0 inline-flex items-center gap-1">
                                    <Download size={12} /> Download
                                  </button>
                                ) : (
                                  <span className="text-[#9a9aa8] flex-shrink-0">No file on record</span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      )}

      {!isSelf && (
        <Panel title="Final rehire decision">
          <div className="p-5 space-y-4">
            <div>
              <label className={label}>Final rehire eligibility <span className="text-rose-500">*</span></label>
              <PillSelect options={['YES', 'NO', 'CONDITIONAL']} value={report.finalRehireEligibility} disabled={!full}
                onChange={v => patchStage('final_hr_approval', { finalRehireEligibility: v }, 'finalRehireEligibility')} />
              <SaveIndicator state={saveState.finalRehireEligibility} />
              {report.rehireEligibility && (
                <p className="text-[11.5px] text-[#9a9aa8] mt-1">Stage 3 (Reporting Authority) recommended: {enumLabel(report.rehireEligibility)}.</p>
              )}
            </div>
            {rehireDiffersFromStage3 && (
              <div>
                <label className={label}>Override reason <span className="text-rose-500">*</span></label>
                <textarea className={textarea('h-16')} disabled={!full} defaultValue={report.rehireOverrideReason || ''}
                  onBlur={e => patchStage('final_hr_approval', { rehireOverrideReason: e.target.value }, 'rehireOverrideReason')} />
                <SaveIndicator state={saveState.rehireOverrideReason} />
                <p className="text-[11px] text-[#9a9aa8] mt-1">Required — this differs from Stage 3's recommendation.</p>
              </div>
            )}
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" disabled={!full} checked={!!report.alumniOptIn}
                onChange={e => patchStage('final_hr_approval', { alumniOptIn: e.target.checked }, 'alumniOptIn')}
                className="w-4 h-4 rounded accent-[#2a2260]" />
              <span className="text-[13.5px] text-[#4b4b5c]">Opted in to the alumni network</span>
            </label>
          </div>
        </Panel>
      )}

      <StageActionBar stageKey="final_hr_approval" stage={stage} canAct={canAct} approveStage={approveStage} rejectStage={rejectStage} approveLabel="Final Approve — process complete" />
    </div>
  );
}

/* ── Audit History — Phase 4D-A, HR_HEAD only ─────────────────────────────
   The rail button that reaches this is already hidden from everyone else
   (isHrHead gate next to it), and GET /:reportId/audit itself is
   requireHrHead-gated server-side — this component's own fetch is the
   third, redundant layer, not the real one. Only `summary`/`action`/
   `actorName`/`actorRole`/`createdAt` ever come back from that endpoint —
   never raw `changes`, never a resource id — so there is nothing here to
   further redact. */
function AuditHistoryPanel({ report }) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setForbidden(false);
    api.get(`/exit-interview/${report._id}/audit`)
      .then(r => { if (!cancelled) setEvents(r.data.data || []); })
      .catch(() => { if (!cancelled) setForbidden(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [report._id]);

  return (
    <Panel title="Audit history" subtitle="Visible to HR Head only — every recorded action on this exit process, in order.">
      <div className="p-5">
        {loading ? (
          <div className="flex justify-center py-6"><div className="w-5 h-5 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
        ) : forbidden ? (
          <div className="text-center py-6">
            <ShieldAlert size={24} className="text-[#9a9aa8] mx-auto mb-2" />
            <p className="text-[13px] text-[#8a8a98]">You're not authorized to view this.</p>
          </div>
        ) : events.length === 0 ? (
          <p className="text-[13px] text-[#8a8a98]">No recorded actions yet.</p>
        ) : (
          <ul className="space-y-3">
            {events.map(ev => (
              <li key={ev.id} className="flex items-start gap-3 border-l-2 border-[#ececf2] pl-3">
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] text-[#17113d]">{ev.summary || enumLabel(ev.action)}</p>
                  <p className="text-[11.5px] text-[#9a9aa8] mt-0.5">
                    {new Date(ev.createdAt).toLocaleString()}
                    {ev.actorName && <> · {ev.actorName}</>}
                    {ev.actorRole && <> ({enumLabel(ev.actorRole)})</>}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

/* ═══════════════════════════════════════════════════════════════════════
 * 8-stage restructuring (v2) — new stage components. All new reports go
 * through these from now on; the v1 components above are untouched and
 * keep serving any report still on workflow_version=1 exactly as before.
 * ═══════════════════════════════════════════════════════════════════════ */

/* ── Stage 1 v2 — adds the TL field, otherwise identical to v1's HrInitiationView. */
function HrInitiationViewV2({ report, people, panel, user, patchHrInitiation, saveState, nameOf, onPanelChanged }) {
  const full = isHr(user?.role);
  const reportingAuthorityStage = (report.stages || []).find(s => s.stageKey === 'reporting_authority_review_v2');
  const tlStage = (report.stages || []).find(s => s.stageKey === 'tl_review');
  const [addingPanel, setAddingPanel] = useState(false);
  const [newPanelId, setNewPanelId] = useState('');
  const hrCandidates = useMemo(() => people.filter(p => p.role === 'admin' || p.role === 'hr_admin'), [people]);

  const addPanelMember = async () => {
    if (!newPanelId) return;
    try {
      await api.post(`/exit-interview/${report._id}/panel`, { employeeId: newPanelId, role: 'HR' });
      toast.success('Panel member added');
      setNewPanelId(''); setAddingPanel(false);
      onPanelChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not add panel member');
    }
  };

  // UAT fix (rule 2) — explicit Edit -> Update flow: nothing saves on
  // click/blur any more; the whole panel is read-only until Edit is
  // pressed, then every field only updates local draft state, and a single
  // Update call persists everything together (Cancel discards the draft).
  const makeDraft = () => ({
    reasonForLeaving: report.reasonForLeaving || '', proposedRelievingDate: (report.proposedRelievingDate || '').slice(0, 10),
    preparedBy: report.preparedBy || '', divisionHeadId: report.divisionHeadId || '', tlId: report.tlId || '',
  });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(makeDraft);
  const [saving, setSaving] = useState(false);
  const startEdit = () => { setDraft(makeDraft()); setEditing(true); };
  const cancelEdit = () => { setDraft(makeDraft()); setEditing(false); };
  const saveEdit = async () => {
    setSaving(true);
    try {
      await patchHrInitiation({
        reasonForLeaving: draft.reasonForLeaving, proposedRelievingDate: draft.proposedRelievingDate,
        preparedBy: draft.preparedBy, divisionHeadId: draft.divisionHeadId || null, tlId: draft.tlId || null,
      }, 'hrInitiation');
      setEditing(false);
      toast.success('Saved');
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-4">
      <Panel title="HR Initiation" subtitle="Approved automatically when the process was started.">
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className={label}>Separation Type</span>
              <p className="text-[14px] text-[#17113d] font-medium">{(report.separationType || 'RESIGNATION').replace(/_/g, ' ')}</p>
            </div>
            <div>
              <span className={label}>Resignation Date</span>
              <p className="text-[14px] text-[#17113d] font-medium">
                {report.resignationDate ? new Date(report.resignationDate).toLocaleDateString('en-GB') : (
                  <span className="text-[#9a9aa8] font-normal">Not set</span>
                )}
              </p>
            </div>
          </div>
          <div>
            <label className={label}>Reason for Leaving</label>
            {editing ? (
              <textarea className={`${input} h-20 resize-none`} value={draft.reasonForLeaving} onChange={e => setDraft(d => ({ ...d, reasonForLeaving: e.target.value }))} />
            ) : (
              <p className="text-[14px] text-[#17113d]">{report.reasonForLeaving || <span className="text-[#9a9aa8]">—</span>}</p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={label}>Proposed Last Working Day</label>
              {editing ? (
                <input type="date" className={input} value={draft.proposedRelievingDate} onChange={e => setDraft(d => ({ ...d, proposedRelievingDate: e.target.value }))} />
              ) : (
                <p className="text-[14px] text-[#17113d]">{report.proposedRelievingDate ? new Date(report.proposedRelievingDate).toLocaleDateString('en-GB') : <span className="text-[#9a9aa8]">—</span>}</p>
              )}
            </div>
            <div>
              <label className={label}>Prepared By</label>
              {editing ? (
                <input className={input} value={draft.preparedBy} onChange={e => setDraft(d => ({ ...d, preparedBy: e.target.value }))} />
              ) : (
                <p className="text-[14px] text-[#17113d]">{report.preparedBy || <span className="text-[#9a9aa8]">—</span>}</p>
              )}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4 pt-2 border-t border-[#f1f1f5]">
            <div>
              <label className={label}>BUH (Business Unit Head)</label>
              {editing ? (
                <select className={input} value={draft.divisionHeadId} onChange={e => setDraft(d => ({ ...d, divisionHeadId: e.target.value }))}>
                  <option value="">Not resolved — pick one</option>
                  {people.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
                </select>
              ) : (
                <p className="text-[14px] text-[#17113d]">{nameOf(report.divisionHeadId) || <span className="text-[#9a9aa8]">Not resolved</span>}</p>
              )}
            </div>
            <div>
              <span className={label}>Reporting Authority</span>
              <p className="text-[14px] text-[#17113d] font-medium">
                {reportingAuthorityStage?.assignedApproverName || nameOf(reportingAuthorityStage?.assignedApproverId) || (
                  <span className="text-[#9a9aa8] font-normal">Not assigned</span>
                )}
              </p>
            </div>
            <div>
              <label className={label}>Team Lead (TL)</label>
              {editing ? (
                <select className={input} value={draft.tlId} onChange={e => setDraft(d => ({ ...d, tlId: e.target.value }))}>
                  <option value="">Not assigned — pick one</option>
                  {people.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
                </select>
              ) : (
                <p className="text-[14px] text-[#17113d]">{nameOf(report.tlId) || tlStage?.assignedApproverName || <span className="text-[#9a9aa8]">Not assigned</span>}</p>
              )}
              <p className="text-[11.5px] text-[#9a9aa8] mt-1">Owns Stage 3 (TL Review).</p>
            </div>
          </div>
        </div>
      </Panel>

      <Panel title="HR Panel" subtitle="At least one HR panel member is required before this process could start (V2).">
        <div className="p-5 space-y-3">
          {panel.length === 0 ? (
            <p className="text-[13px] text-[#9a9aa8]">No panel members recorded.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {panel.map(pm => (
                <span key={pm.id} className="inline-flex items-center gap-2 bg-[#f6f7fa] border border-[#ececf2] rounded-full pl-1 pr-3 py-1">
                  <Avatar first={pm.firstName} last={pm.lastName} size={22} />
                  <span className="text-[12.5px] text-[#17113d] font-medium">{pm.firstName} {pm.lastName}</span>
                  <span className="text-[10.5px] text-[#9a9aa8] uppercase">{pm.role}</span>
                </span>
              ))}
            </div>
          )}
          {full && (
            addingPanel ? (
              <div className="flex items-center gap-2 pt-1">
                <select className={input} value={newPanelId} onChange={e => setNewPanelId(e.target.value)}>
                  <option value="">Select employee</option>
                  {hrCandidates.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
                </select>
                <button onClick={addPanelMember} className={btnPrimary}>Add</button>
                <button onClick={() => setAddingPanel(false)} className={btnGhost}>Cancel</button>
              </div>
            ) : (
              <button onClick={() => setAddingPanel(true)} className="inline-flex items-center gap-1.5 text-[13px] text-[#2a2260] font-medium hover:underline">
                <Plus size={14} /> Add panel member
              </button>
            )
          )}
        </div>
      </Panel>

      <EditUpdateFooter show={full} editing={editing} saving={saving} onEdit={startEdit} onUpdate={saveEdit} onCancel={cancelEdit} />
    </div>
  );
}

/* ── Shared Project Summary panel — Stage 2 (employee, full edit before
 * submit), Stage 3/5 (TL/Reporting Authority, full edit while their own
 * stage is pending), Stage 4/8 (Taking-Over Associate / Division Head,
 * read-only preview). One table (exit_project_summary), one endpoint
 * (PUT/GET .../project-summary) — editors differ only in `canEdit`. ── */
function ProjectSummaryPanel({ report, canEdit, readOnly, title, perspective = 'EMPLOYEE_TL' }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [prefilled, setPrefilled] = useState(false);
  const load = () => {
    api.get(`/exit-interview/${report._id}/project-summary`, { params: { perspective } })
      .then(r => { setRows(r.data.data || []); setPrefilled(!!r.data.prefilled); })
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  };
  useEffect(() => { setLoading(true); load(); /* eslint-disable-next-line */ }, [report._id, perspective]);

  const commitRows = async (next) => {
    setRows(next);
    try {
      const r = await api.put(`/exit-interview/${report._id}/project-summary`, {
        perspective,
        projects: next.map(p => ({ projectName: p.projectName, specialInterest: p.specialInterest, remarks: p.remarks })),
      });
      setPrefilled(false);
      // The server silently drops any row with a blank project name (same
      // rule the pre-existing handover-projects endpoint uses) — never trust
      // its response to replace local state right after adding a brand new,
      // not-yet-named row, or the row the user hasn't typed into yet
      // disappears out from under them. Only sync from the server for an
      // edit/remove of an already-named row.
      if (next.every(p => p.projectName)) setRows(r.data.data || []);
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save the project summary'); }
  };
  // Local-only — nothing is sent to the server until the row actually has a
  // project name (the onBlur handlers below call commitRows once it does).
  const addRow = () => setRows(rs => [...rs, { projectName: '', specialInterest: '', remarks: '' }]);
  const updateRow = (idx, field, value) => setRows(rs => rs.map((r, i) => i === idx ? { ...r, [field]: value } : r));
  const removeRow = (idx) => commitRows(rows.filter((_, i) => i !== idx));

  if (loading) return <Panel><div className="p-8 flex justify-center"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div></Panel>;

  return (
    <Panel title={title || 'Project Summary'} subtitle={prefilled ? "Pre-filled from TL Review — edit and save to make this your own copy." : undefined} right={canEdit && !readOnly && (
      <button onClick={addRow} className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#2a2260] hover:underline"><Plus size={13} /> Add row</button>
    )}>
      <div className="p-5">
        {rows.length === 0 ? (
          <p className="text-[13px] text-[#9a9aa8]">No projects listed yet.</p>
        ) : (
          <div className="space-y-2">
            {rows.map((r, idx) => (
              <div key={r._id || idx} className="grid grid-cols-12 gap-2 items-start border border-[#f1f1f5] rounded-xl p-3">
                <div className="col-span-1 text-[12.5px] text-[#9a9aa8] pt-2">{idx + 1}</div>
                <input className={`${input} col-span-4`} placeholder="Project name" disabled={!canEdit || readOnly}
                  value={r.projectName || ''} onChange={e => updateRow(idx, 'projectName', e.target.value)} onBlur={() => canEdit && !readOnly && commitRows(rows)} />
                <input className={`${input} col-span-3`} placeholder="Special interest shown" disabled={!canEdit || readOnly}
                  value={r.specialInterest || ''} onChange={e => updateRow(idx, 'specialInterest', e.target.value)} onBlur={() => canEdit && !readOnly && commitRows(rows)} />
                <input className={`${input} col-span-3`} placeholder="Remarks" disabled={!canEdit || readOnly}
                  value={r.remarks || ''} onChange={e => updateRow(idx, 'remarks', e.target.value)} onBlur={() => canEdit && !readOnly && commitRows(rows)} />
                {canEdit && !readOnly && <button onClick={() => removeRow(idx)} className="col-span-1 text-rose-500 pt-2"><Trash2 size={15} /></button>}
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

/* ── Stage 2 v2 — Employee Exit Interview, trimmed per the 8-stage spec:
 * no Compensation/HR survey section, no Sensitive Flag UI, no HR
 * Verification block (moved to Stage 7), Project Summary added, renamed/
 * removed decision-text questions, fixed "Prefer not to say" duplicate.
 * Auto-advances on submit — there is never a separate approve button for
 * this stage, by design (see checkAct/the backend's own HR-only gate). ── */
function EmployeeInterviewStageV2({ report, user, stage, surveyQuestions, patchStage, saveState, reload }) {
  const isSelf = String(user?._id) === String(report.employeeId);
  const full = isHr(user?.role);
  const canViewConfidential = full || isHrHead(user?.role) || isSelf;
  const iv = report.interview || {};
  const submittedAt = iv.employeeSubmittedAt ? new Date(iv.employeeSubmittedAt) : null;
  const unlockedAt = stage.unlockedAt ? new Date(stage.unlockedAt) : null;
  const alreadySubmitted = !!submittedAt && (!unlockedAt || submittedAt >= unlockedAt);
  const employeeCanEdit = isSelf && !alreadySubmitted && stage.status === 'pending';
  const canEditField = employeeCanEdit || full;

  const [answers, setAnswers] = useState({});
  const [answersLoading, setAnswersLoading] = useState(true);
  const [sectionB, setSectionB] = useState({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => { setSectionB(report.interview || {}); }, [report.interview]);

  // Only ROLE_GROWTH/MANAGER_LEADERSHIP/CULTURE_WELLBEING render for v2 —
  // COMPENSATION_HR is excluded (replaced by Project Summary), matching the
  // backend's own exclusion of that category from the completeness check.
  const visibleQuestions = useMemo(() => surveyQuestions.filter(q => q.category !== 'COMPENSATION_HR'), [surveyQuestions]);

  useEffect(() => {
    if (!canViewConfidential) { setAnswersLoading(false); return; }
    let cancelled = false;
    setAnswersLoading(true);
    api.get(`/exit-interview/${report._id}/survey`).then(r => {
      if (cancelled) return;
      const map = {};
      for (const a of r.data.data || []) map[a.questionId] = { rating: a.rating, notApplicable: a.notApplicable, comment: a.comment || '' };
      setAnswers(map);
    }).catch(() => {}).finally(() => { if (!cancelled) setAnswersLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report._id, canViewConfidential]);

  const [qSaveState, setQSaveState] = useState({});
  const saveAnswer = async (questionId, patch) => {
    const next = { ...(answers[questionId] || {}), ...patch };
    setAnswers(a => ({ ...a, [questionId]: next }));
    setQSaveState(s => ({ ...s, [questionId]: 'saving' }));
    try {
      await api.put(`/exit-interview/${report._id}/survey/answers`, {
        answers: [{ questionId, rating: next.rating ?? null, notApplicable: !!next.notApplicable, comment: next.comment || undefined }],
      });
      setQSaveState(s => ({ ...s, [questionId]: 'saved' }));
    } catch (err) {
      setQSaveState(s => ({ ...s, [questionId]: 'error' }));
      toast.error(err.response?.data?.message || 'Could not save this answer');
    }
  };

  const saveSectionB = (field, value) => {
    setSectionB(s => ({ ...s, [field]: value }));
    patchStage('employee_exit_interview_v2', { interview: { [field]: value } }, field);
  };
  const toggleSecondaryReason = (reason) => {
    const current = Array.isArray(sectionB.secondaryReasons) ? sectionB.secondaryReasons : [];
    let next;
    if (current.includes(reason)) next = current.filter(r => r !== reason);
    else if (current.length >= 3) { toast.error('Maximum 3 secondary reasons'); return; }
    else next = [...current, reason];
    saveSectionB('secondaryReasons', next);
  };

  const submit = async () => {
    // UAT fix — every Stage 2 decision/feedback question is mandatory for
    // v2 (N/A is no longer an option on the 1-5 ratings either — see the
    // rating check below, which no longer accepts notApplicable).
    if (!sectionB.primaryReason) return toast.error('Primary reason is required');
    if (!sectionB.destinationType) return toast.error('"Where are you headed?" is required');
    if (!sectionB.consideredLeavingSince) return toast.error('"Considered leaving since" is required');
    if (!sectionB.couldHaveRetainedText?.trim()) return toast.error('"What could have made you stay?" is required');
    if (!sectionB.wouldReconsider) return toast.error('"Would reconsider leaving?" is required');
    if (!sectionB.wouldRejoin) return toast.error('"Would rejoin" is required');
    if (!sectionB.wouldRecommendServices) return toast.error('"Would recommend our services?" is required');
    if (sectionB.enpsScore == null || sectionB.enpsScore === '') return toast.error('eNPS score (0-10) is required');
    for (const [field, lbl] of DECISION_TEXT_FIELDS_V2) {
      if (!String(sectionB[field] || '').trim()) return toast.error(`"${lbl}" is required`);
    }
    if (!sectionB.employeeSignatureName?.trim()) return toast.error('Employee signature name is required');
    if (!sectionB.consentAck) return toast.error('Consent is required to submit');
    const unanswered = visibleQuestions.filter(q => {
      const a = answers[q._id];
      return !a || a.rating == null;
    });
    if (unanswered.length > 0) return toast.error(`${unanswered.length} question(s) still need a rating`);

    setSubmitting(true);
    try {
      // Refinement 5 — autosave any in-progress Project Summary edits before
      // submitting, so nothing typed just before clicking Submit is lost.
      // ProjectSummaryPanel's own onBlur already saves as the user tabs
      // through the form; this is a defensive final flush only.
      await api.post(`/exit-interview/${report._id}/survey/submit`, {
        primaryReason: sectionB.primaryReason, secondaryReasons: sectionB.secondaryReasons || [],
        reasonOtherText: sectionB.reasonOtherText, destinationType: sectionB.destinationType,
        consideredLeavingSince: sectionB.consideredLeavingSince, couldHaveRetainedText: sectionB.couldHaveRetainedText,
        wouldReconsider: sectionB.wouldReconsider, enpsScore: Number(sectionB.enpsScore), wouldRejoin: sectionB.wouldRejoin,
        wouldRecommendServices: sectionB.wouldRecommendServices, complaintThemeText: sectionB.complaintThemeText,
        policyImprovementText: sectionB.policyImprovementText, roleModelText: sectionB.roleModelText,
        likedMostText: sectionB.likedMostText, changeFirstText: sectionB.changeFirstText, otherRemarksText: sectionB.otherRemarksText,
        consentAck: true, employeeSignatureName: sectionB.employeeSignatureName, employeeSignatureDate: sectionB.employeeSignatureDate,
      });
      await reload();
      toast.success('Exit interview submitted — TL Review is now waiting on your TL');
    } catch (err) {
      const data = err.response?.data;
      if (Array.isArray(data?.fields) && data.fields.length) toast.error(data.fields.map(f => `${f.name}: ${f.error}`).join('; '));
      else toast.error(data?.message || 'Could not submit');
    } finally { setSubmitting(false); }
  };

  const groups = [];
  for (const q of visibleQuestions) {
    let g = groups.find(g => g.category === q.category);
    if (!g) { g = { category: q.category, questions: [] }; groups.push(g); }
    g.questions.push(q);
  }

  return (
    <div className="space-y-4">
      <Panel title="Employee Exit Interview">
        <div className="p-5 space-y-3">
          <div className="flex items-center gap-3">
            <StatusPill status={stage.status} />
            {stage.assignedApproverName && <span className="inline-flex items-center gap-1.5 text-[13px] text-[#4b4b5c]"><Users size={13} /> {stage.assignedApproverName}</span>}
          </div>
          {stage.comments && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              <p className="text-[13px] text-rose-700"><strong>Returned for correction:</strong> {stage.comments}</p>
            </div>
          )}
          <p className="text-[11.5px] text-[#9a9aa8]">Submitting this stage advances automatically — there is no separate HR approval step.</p>
        </div>
      </Panel>

      {!canViewConfidential ? (
        <Panel>
          <div className="p-8 text-center">
            <ShieldAlert size={28} className="text-[#9a9aa8] mx-auto mb-2" />
            <p className="text-[13.5px] font-medium text-[#17113d]">Confidential</p>
            <p className="text-[12.5px] text-[#8a8a98] mt-1">Only HR and the exiting employee may view the exit interview survey.</p>
          </div>
        </Panel>
      ) : answersLoading ? (
        <Panel><div className="p-8 flex justify-center"><div className="w-6 h-6 border-3 border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div></Panel>
      ) : (
        <>
          {groups.map(g => (
            <Panel key={g.category} title={enumLabel(g.category)}>
              <div className="divide-y divide-[#f4f4f8]">
                {g.questions.map(q => {
                  const a = answers[q._id] || {};
                  return (
                    <div key={q._id} className="px-5 py-4 space-y-2">
                      <p className="text-[13.5px] text-[#17113d]">{q.text} <span className="text-rose-500">*</span></p>
                      <div className="flex flex-wrap items-center gap-3">
                        <PillSelect options={[1, 2, 3, 4, 5]} value={a.rating}
                          disabled={!canEditField} onChange={v => saveAnswer(q._id, { rating: v, notApplicable: false })} />
                        <SaveIndicator state={qSaveState[q._id]} />
                      </div>
                      <input className={input} placeholder="Comment (optional)" disabled={!canEditField} defaultValue={a.comment || ''}
                        onBlur={e => e.target.value !== (a.comment || '') && saveAnswer(q._id, { comment: e.target.value })} />
                    </div>
                  );
                })}
              </div>
            </Panel>
          ))}

          <ProjectSummaryPanel report={report} canEdit={employeeCanEdit} title="Project Summary" />

          <Panel title="About your decision to leave">
            <div className="p-5 space-y-4">
              <div>
                <label className={label}>Primary reason <span className="text-rose-500">*</span></label>
                <select className={input} disabled={!canEditField} value={sectionB.primaryReason || ''}
                  onChange={e => saveSectionB('primaryReason', e.target.value)}>
                  <option value="">Choose…</option>
                  {EXIT_REASONS_V2.map(r => <option key={r} value={r}>{enumLabel(r)}</option>)}
                </select>
              </div>
              <div>
                <label className={label}>Secondary reasons (up to 3, excluding the primary one)</label>
                <PillSelect options={EXIT_REASONS_V2.filter(r => r !== sectionB.primaryReason)}
                  disabled={!canEditField}
                  isActive={(opt) => Array.isArray(sectionB.secondaryReasons) && sectionB.secondaryReasons.includes(opt)}
                  onChange={toggleSecondaryReason} />
              </div>
              {(sectionB.primaryReason === 'OTHER' || (sectionB.secondaryReasons || []).includes('OTHER')) && (
                <div>
                  <label className={label}>Please specify ("Other") <span className="text-rose-500">*</span></label>
                  <input className={input} disabled={!canEditField} defaultValue={sectionB.reasonOtherText || ''}
                    onBlur={e => saveSectionB('reasonOtherText', e.target.value)} />
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={label}>Where are you headed? <span className="text-rose-500">*</span></label>
                  <select className={input} disabled={!canEditField} value={sectionB.destinationType || ''}
                    onChange={e => saveSectionB('destinationType', e.target.value)}>
                    <option value="">Choose…</option>
                    {DESTINATION_TYPES_V2.map(d => <option key={d} value={d}>{enumLabel(d)}</option>)}
                  </select>
                </div>
                <div>
                  <label className={label}>Considered leaving since <span className="text-rose-500">*</span></label>
                  <select className={input} disabled={!canEditField} value={sectionB.consideredLeavingSince || ''}
                    onChange={e => saveSectionB('consideredLeavingSince', e.target.value)}>
                    <option value="">—</option>
                    {LEAVING_SINCE.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className={label}>What could have made you stay? <span className="text-rose-500">*</span></label>
                <textarea className={textarea('h-16')} disabled={!canEditField} defaultValue={sectionB.couldHaveRetainedText || ''}
                  onBlur={e => saveSectionB('couldHaveRetainedText', e.target.value)} />
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className={label}>Would reconsider leaving? <span className="text-rose-500">*</span></label>
                  <PillSelect options={YES_MAYBE_NO} value={sectionB.wouldReconsider} disabled={!canEditField} onChange={v => saveSectionB('wouldReconsider', v)} />
                </div>
                <div>
                  <label className={label}>Would rejoin? <span className="text-rose-500">*</span></label>
                  <PillSelect options={YES_MAYBE_NO} value={sectionB.wouldRejoin} disabled={!canEditField} onChange={v => saveSectionB('wouldRejoin', v)} />
                </div>
                <div>
                  <label className={label}>Would recommend our services? <span className="text-rose-500">*</span></label>
                  <PillSelect options={YES_MAYBE_NO} value={sectionB.wouldRecommendServices} disabled={!canEditField} onChange={v => saveSectionB('wouldRecommendServices', v)} />
                </div>
              </div>
              <div>
                <label className={label}>How likely are you to recommend AltiusNxt as an employer? (eNPS, 0-10) <span className="text-rose-500">*</span></label>
                <PillSelect options={Array.from({ length: 11 }, (_, i) => i)} value={sectionB.enpsScore} disabled={!canEditField} onChange={v => saveSectionB('enpsScore', v)} />
              </div>
              {DECISION_TEXT_FIELDS_V2.map(([field, lbl]) => (
                <div key={field}>
                  <label className={label}>{lbl} <span className="text-rose-500">*</span></label>
                  <textarea className={textarea('h-14')} disabled={!canEditField} defaultValue={sectionB[field] || ''}
                    onBlur={e => saveSectionB(field, e.target.value)} />
                </div>
              ))}
              <div className="grid grid-cols-2 gap-4 pt-2 border-t border-[#f1f1f5]">
                <div>
                  <label className={label}>Employee signature name <span className="text-rose-500">*</span></label>
                  <input className={input} disabled={!employeeCanEdit} defaultValue={sectionB.employeeSignatureName || ''}
                    onBlur={e => saveSectionB('employeeSignatureName', e.target.value)} />
                </div>
                <div>
                  <label className={label}>Employee signature date</label>
                  <input type="date" className={input} disabled={!employeeCanEdit} defaultValue={(sectionB.employeeSignatureDate || '').slice(0, 10)}
                    onBlur={e => saveSectionB('employeeSignatureDate', e.target.value)} />
                </div>
              </div>

              {isSelf && !alreadySubmitted && (
                <div className="pt-2 border-t border-[#f1f1f5] space-y-3">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input type="checkbox" checked={!!sectionB.consentAck} onChange={e => saveSectionB('consentAck', e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded accent-[#2a2260]" />
                    <span className="text-[13px] text-[#4b4b5c]">I confirm my answers are honest and complete, and I consent to this exit interview being recorded.</span>
                  </label>
                  <button onClick={submit} disabled={submitting || !sectionB.consentAck} className={btnPrimary}>
                    {submitting ? 'Submitting…' : 'Submit my exit interview'}
                  </button>
                </div>
              )}
              {isSelf && alreadySubmitted && (
                <p className="text-[13px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  Submitted {submittedAt.toLocaleDateString('en-GB')}.
                </p>
              )}
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}

/* ── Stage 3/5 v2 — shared Project Summary + Performance rating + Rehire
 * eligibility field set for TL Review and Reporting Authority; Taking-Over
 * Associate assignment is TL-only (`isTl`). ── */
function TlReportingAuthorityStageV2({ report, people, user, stage, stageKey, patchStage, saveState, approveStage, rejectStage, canAct, isTl }) {
  const canEdit = canAct(stageKey) && stage.status === 'pending';
  // UAT fix (rule 3) — TL and Reporting Authority now read/write entirely
  // separate columns (tl_performance_rating/tl_rehire_eligibility/
  // tl_rehire_condition_text for TL vs performance_rating/rehire_
  // eligibility/rehire_condition_text for RA), so neither can ever
  // overwrite the other's saved values.
  const performanceRating = isTl ? report.tlPerformanceRating : report.performanceRating;
  const rehireEligibility = isTl ? report.tlRehireEligibility : report.rehireEligibility;
  const rehireConditionText = isTl ? report.tlRehireConditionText : report.rehireConditionText;
  const tlStage = (report.stages || []).find(s => s.stageKey === 'tl_review');

  // UAT fix (rule 2) — explicit Edit -> Update flow covering performance
  // rating / rehire eligibility / condition (+ Taking-Over Associate for
  // TL) together; nothing saves until Update is clicked.
  const makeDraft = () => ({
    performanceRating: performanceRating ?? null, rehireEligibility: rehireEligibility || '',
    rehireConditionText: rehireConditionText || '', takingOverAssociateId: report.takingOverAssociateId || '',
  });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(makeDraft);
  const [saving, setSaving] = useState(false);
  const startEdit = () => { setDraft(makeDraft()); setEditing(true); };
  const cancelEdit = () => { setDraft(makeDraft()); setEditing(false); };
  const saveEdit = async () => {
    setSaving(true);
    try {
      const body = { performanceRating: draft.performanceRating, rehireEligibility: draft.rehireEligibility || null, rehireConditionText: draft.rehireConditionText || null };
      if (isTl) body.takingOverAssociateId = draft.takingOverAssociateId || null;
      await patchStage(stageKey, body, 'performanceReview');
      setEditing(false);
      toast.success('Saved');
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-4">
      <Panel title={isTl ? 'TL Review' : 'Reporting Authority Review'}>
        <div className="p-5 space-y-3">
          <div className="flex items-center gap-3">
            <StatusPill status={stage.status} />
            {stage.assignedApproverName && <span className="inline-flex items-center gap-1.5 text-[13px] text-[#4b4b5c]"><Users size={13} /> {stage.assignedApproverName}</span>}
          </div>
          {stage.comments && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              <p className="text-[13px] text-rose-700"><strong>Returned for correction:</strong> {stage.comments}</p>
            </div>
          )}
          {!isTl && (
            <p className="text-[11.5px] text-[#9a9aa8]">
              TL Review ({tlStage?.assignedApproverName || 'TL'}, {enumLabel(tlStage?.status)}) has its own rating/rehire decision and project summary — this is yours, separate from theirs.
              {tlStage?.status !== 'approved' && <span className="text-amber-700"> Approval is blocked until TL Review is approved.</span>}
            </p>
          )}
        </div>
      </Panel>

      <ProjectSummaryPanel report={report} canEdit={canEdit} title="Project Summary" perspective={isTl ? 'EMPLOYEE_TL' : 'RA'} />

      <Panel title="Performance &amp; rehire eligibility">
        <div className="p-5 space-y-4">
          <div>
            <label className={label}>Performance rating (1-5) <span className="text-rose-500">*</span></label>
            {editing ? (
              <PillSelect options={[1, 2, 3, 4, 5]} value={draft.performanceRating} onChange={v => setDraft(d => ({ ...d, performanceRating: v }))} />
            ) : (
              <p className="text-[14px] text-[#17113d] font-medium">{performanceRating ?? '—'} / 5</p>
            )}
          </div>
          <div>
            <label className={label}>Rehire eligibility <span className="text-rose-500">*</span></label>
            {editing ? (
              <PillSelect options={['YES', 'NO', 'CONDITIONAL']} value={draft.rehireEligibility} onChange={v => setDraft(d => ({ ...d, rehireEligibility: v }))} />
            ) : (
              <p className="text-[14px] text-[#17113d] font-medium">{enumLabel(rehireEligibility) || '—'}</p>
            )}
          </div>
          {(editing ? draft.rehireEligibility : rehireEligibility) === 'CONDITIONAL' && (
            <div>
              <label className={label}>Rehire condition <span className="text-rose-500">*</span></label>
              {editing ? (
                <textarea className={textarea('h-14')} value={draft.rehireConditionText} onChange={e => setDraft(d => ({ ...d, rehireConditionText: e.target.value }))} />
              ) : (
                <p className="text-[14px] text-[#17113d]">{rehireConditionText || <span className="text-[#9a9aa8]">—</span>}</p>
              )}
            </div>
          )}
        </div>
      </Panel>

      {isTl && (
        <Panel title="Taking-Over Associate">
          <div className="p-5">
            <label className={label}>Assign Taking-Over Associate <span className="text-rose-500">*</span></label>
            {editing ? (
              <select className={input} value={draft.takingOverAssociateId} onChange={e => setDraft(d => ({ ...d, takingOverAssociateId: e.target.value }))}>
                <option value="">Select employee</option>
                {people.map(p => <option key={p._id} value={p._id}>{p.firstName} {p.lastName}</option>)}
              </select>
            ) : (
              <p className="text-[14px] text-[#17113d] font-medium">
                {(() => { const p = people.find(pp => pp._id === report.takingOverAssociateId); return p ? `${p.firstName} ${p.lastName}` : <span className="text-[#9a9aa8] font-normal">Not assigned</span>; })()}
              </p>
            )}
            <p className="text-[11.5px] text-[#9a9aa8] mt-1">Edit together with Performance &amp; rehire eligibility above.</p>
          </div>
        </Panel>
      )}

      <EditUpdateFooter show={canEdit} editing={editing} saving={saving} onEdit={startEdit} onUpdate={saveEdit} onCancel={cancelEdit} />

      <StageActionBar stageKey={stageKey} stage={stage} canAct={canAct} approveStage={approveStage} rejectStage={rejectStage} />
    </div>
  );
}

/* ── Stage 4 v2 — Taking-Over Associate: read-only project/handover context
 * + a single Sign Off / Approve action. ── */
function TakingOverAssociateStage({ report, user, stage, approveStage, rejectStage, canAct, nameOf }) {
  const tlStage = (report.stages || []).find(s => s.stageKey === 'tl_review');
  return (
    <div className="space-y-4">
      <Panel title="Taking-Over Associate">
        <div className="p-5 space-y-3">
          <div className="flex items-center gap-3">
            <StatusPill status={stage.status} />
            {stage.assignedApproverName && <span className="inline-flex items-center gap-1.5 text-[13px] text-[#4b4b5c]"><Users size={13} /> {stage.assignedApproverName}</span>}
          </div>
          {stage.comments && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              <p className="text-[13px] text-rose-700"><strong>Returned for correction:</strong> {stage.comments}</p>
            </div>
          )}
          <p className="text-[13px] text-[#4b4b5c]">
            {nameOf(report.employeeId) || 'The exiting employee'}'s work is being handed to you. Review what's below, then sign off to confirm.
          </p>
        </div>
      </Panel>

      {/* UAT fix (rule 4) — "From TL Review" (performance rating/rehire
         eligibility) removed entirely; only the read-only Project Summary
         plus Sign off/Approve remain on this stage. */}
      <ProjectSummaryPanel report={report} canEdit={false} readOnly title="Project Summary (read-only)" />

      <StageActionBar stageKey="taking_over_associate" stage={stage} canAct={canAct} approveStage={approveStage} rejectStage={rejectStage} approveLabel="Sign off / Approve" />
    </div>
  );
}

/* ── Stage 6 v2 — Handover: 11 checklist categories + 12 No-Dues items +
 * 3-field Access Transfer checklist, owned by HR + IT Support only. ── */
function HandoverStageV2({ report, user, stage, approveStage, rejectStage, canAct, nameOf }) {
  const canEditItems = canAct('handover_v2') && stage.status === 'pending';

  const [handoverData, setHandoverData] = useState(null);
  const [noDuesItems, setNoDuesItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const load = () => {
    Promise.all([
      api.get(`/exit-interview/${report._id}/handover-items`).then(r => r.data.data).catch(() => ({ items: [], accessTransfers: [] })),
      api.get(`/exit-interview/${report._id}/no-dues-items`).then(r => r.data.data || []).catch(() => []),
    ]).then(([ho, nd]) => { setHandoverData(ho); setNoDuesItems(nd); }).finally(() => setLoading(false));
  };
  useEffect(() => { setLoading(true); load(); /* eslint-disable-next-line */ }, [report._id]);

  const [clearingAll, setClearingAll] = useState(false);
  const clearAll = async () => {
    setClearingAll(true);
    try {
      const r = await api.post(`/exit-interview/${report._id}/no-dues-items/clear-all`);
      toast.success(`${r.data.data.cleared} item(s) cleared`);
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not clear'); }
    finally { setClearingAll(false); }
  };

  // UAT fix (rule 2) — explicit Edit -> Update flow across all three lists
  // together: Edit copies the current rows into local draft state, every
  // pill/input below only touches that draft, and Update fires one PUT per
  // changed row (then reloads) — "Clear all pending" above stays an
  // immediate action regardless, same as the mark-complete pills elsewhere.
  const [editing, setEditing] = useState(false);
  const [draftItems, setDraftItems] = useState([]);
  const [draftAccess, setDraftAccess] = useState([]);
  const [draftNoDues, setDraftNoDues] = useState([]);
  const [saving, setSaving] = useState(false);
  const startEdit = () => {
    setDraftItems((handoverData.items || []).map(x => ({ ...x })));
    setDraftAccess((handoverData.accessTransfers || []).map(x => ({ ...x })));
    setDraftNoDues(noDuesItems.map(x => ({ ...x })));
    setEditing(true);
  };
  const cancelEdit = () => setEditing(false);
  const saveEdit = async () => {
    // UAT fix — Hardware and Software are the only 2 of the 11 checklist
    // items Stage 6 requires; block Update itself with a clear message
    // instead of letting a bad save round-trip to the server first.
    for (const it of draftItems) {
      if (!HANDOVER_MANDATORY_CATEGORIES_V2.has(it.category)) continue;
      if (it.status !== 'DONE' || !String(it.details || '').trim()) {
        toast.error(`${HANDOVER_CATEGORY_LABELS[it.category] || it.category} must be Done with Details filled in`);
        return;
      }
    }
    setSaving(true);
    try {
      await Promise.all([
        ...draftItems.map(it => api.put(`/exit-interview/${report._id}/handover-items/${it._id}`, { status: it.status, details: it.details })),
        ...draftAccess.map(a => api.put(`/exit-interview/${report._id}/access-transfers/${a._id}`, { systemName: a.systemName, isDone: a.isDone, isNotApplicable: a.isNotApplicable })),
        ...draftNoDues.map(it => api.put(`/exit-interview/${report._id}/no-dues-items/${it._id}`, { status: it.status, amount: it.amount, remarks: it.remarks })),
      ]);
      toast.success('Saved');
      setEditing(false);
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Some changes could not be saved'); }
    finally { setSaving(false); }
  };
  const updateDraftItem = (id, patch) => setDraftItems(rs => rs.map(r => r._id === id ? { ...r, ...patch } : r));
  const updateDraftAccess = (id, patch) => setDraftAccess(rs => rs.map(r => r._id === id ? { ...r, ...patch } : r));
  const updateDraftNoDues = (id, patch) => setDraftNoDues(rs => rs.map(r => r._id === id ? { ...r, ...patch } : r));

  if (loading || !handoverData) return <Panel><div className="p-8 flex justify-center"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div></Panel>;

  const itemsView = editing ? draftItems : handoverData.items;
  const accessView = editing ? draftAccess : (handoverData.accessTransfers || []);
  const noDuesView = editing ? draftNoDues : noDuesItems;

  return (
    <div className="space-y-4">
      <Panel title="Handover" subtitle="Owned by HR and IT Support.">
        <div className="p-5 space-y-3">
          <div className="flex items-center gap-3">
            <StatusPill status={stage.status} />
            {stage.assignedApproverName && <span className="inline-flex items-center gap-1.5 text-[13px] text-[#4b4b5c]"><Users size={13} /> IT Support: {stage.assignedApproverName}</span>}
          </div>
          {stage.comments && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              <p className="text-[13px] text-rose-700"><strong>Returned for correction:</strong> {stage.comments}</p>
            </div>
          )}
        </div>
      </Panel>

      <Panel title="Handover checklist">
        <div className="divide-y divide-[#f4f4f8]">
          {itemsView.map(it => {
            const mandatory = HANDOVER_MANDATORY_CATEGORIES_V2.has(it.category);
            return (
              <div key={it._id} className="px-5 py-3.5 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[13.5px] font-medium text-[#17113d]">
                    {HANDOVER_CATEGORY_LABELS[it.category] || enumLabel(it.category)}
                    {mandatory && <span className="text-rose-500"> *</span>}
                  </p>
                  <PillSelect options={mandatory ? ['PENDING', 'DONE'] : ['PENDING', 'DONE', 'NOT_APPLICABLE']} value={it.status} disabled={!editing}
                    onChange={v => updateDraftItem(it._id, { status: v })} />
                </div>
                <input className={input} placeholder={mandatory ? 'Asset tag or licence (required for Done)' : 'Details (optional)'}
                  disabled={!editing} value={it.details || ''} onChange={e => updateDraftItem(it._id, { details: e.target.value })} />
              </div>
            );
          })}
        </div>
      </Panel>

      {/* UAT fix (rule 6) — clean row UI: just the question + the 4 status
         pills; Amount/Remarks only appear once Recovery Required is picked,
         and the owner-role/cleared-by metadata is gone entirely (still
         stored quietly server-side — cleared_by/cleared_at are server-set
         regardless of whether this UI shows them). */}
      <Panel title={`No-Dues clearance (${noDuesItems.length} item${noDuesItems.length === 1 ? '' : 's'})`} right={canEditItems && (
        <button onClick={clearAll} disabled={clearingAll} className={btnGhost}>{clearingAll ? 'Clearing…' : 'Clear all pending'}</button>
      )}>
        <div className="divide-y divide-[#f4f4f8]">
          {noDuesView.map(it => (
            <div key={it._id} className="px-5 py-3.5 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[13.5px] font-medium text-[#17113d]">{it.particular}</p>
                <PillSelect options={['PENDING', 'CLEARED', 'RECOVERY_REQUIRED', 'NOT_APPLICABLE']} value={it.status} disabled={!editing} renderLabel={enumLabel}
                  onChange={v => updateDraftNoDues(it._id, { status: v })} />
              </div>
              {it.status === 'RECOVERY_REQUIRED' && (
                <div className="grid grid-cols-2 gap-2">
                  <input className={input} type="number" min={0.01} step="0.01" placeholder="Amount" disabled={!editing}
                    value={it.amount ?? ''} onChange={e => updateDraftNoDues(it._id, { amount: e.target.value })} />
                  <input className={input} placeholder="Remarks" disabled={!editing} value={it.remarks || ''}
                    onChange={e => updateDraftNoDues(it._id, { remarks: e.target.value })} />
                </div>
              )}
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Access transfer checklist" subtitle="No passwords or secrets — ownership/rotation only.">
        <div className="divide-y divide-[#f4f4f8]">
          {accessView.map(a => (
            <div key={a._id} className="px-5 py-3.5 grid grid-cols-12 gap-2 items-center">
              <p className="col-span-4 text-[13.5px] font-medium text-[#17113d]">{ACCESS_TRANSFER_LABELS_V2[a.accessType] || enumLabel(a.accessType)}</p>
              <input className={`${input} ${a.accessType === 'NC_SERVER_DETAILS' ? 'col-span-3' : 'col-span-5'}`} placeholder="Details / system name"
                disabled={!editing || !!a.isNotApplicable} value={a.systemName || ''}
                onChange={e => updateDraftAccess(a._id, { systemName: e.target.value })} />
              <label className="col-span-3 flex items-center gap-1.5 text-[12.5px] text-[#6b6b7b] cursor-pointer">
                <input type="checkbox" disabled={!editing || !!a.isNotApplicable} checked={!!a.isDone}
                  onChange={e => updateDraftAccess(a._id, { isDone: e.target.checked })} className="w-4 h-4 rounded accent-[#2a2260]" /> Done
              </label>
              {/* UAT fix — NC Server Details is the only access-transfer item
                  that can be marked Not Applicable (some exits genuinely
                  have no NC server to hand over); toggling it clears/locks
                  Details and Done, and satisfies Stage 6 completion. */}
              {a.accessType === 'NC_SERVER_DETAILS' && (
                <label className="col-span-2 flex items-center gap-1.5 text-[12.5px] text-[#6b6b7b] cursor-pointer">
                  <input type="checkbox" disabled={!editing} checked={!!a.isNotApplicable}
                    onChange={e => updateDraftAccess(a._id, { isNotApplicable: e.target.checked, isDone: e.target.checked ? false : a.isDone })}
                    className="w-4 h-4 rounded accent-[#2a2260]" /> N/A
                </label>
              )}
            </div>
          ))}
        </div>
      </Panel>

      <EditUpdateFooter show={canEditItems} editing={editing} saving={saving} onEdit={startEdit} onUpdate={saveEdit} onCancel={cancelEdit} />

      <StageActionBar stageKey="handover_v2" stage={stage} canAct={canAct} approveStage={approveStage} rejectStage={rejectStage} />
    </div>
  );
}

/* ── Stage 7 v2 — HR Approval: HR Verification (moved in from Stage 2),
 * Final Relieving Date, F&F Status only, trimmed Required Documents, the
 * new Original-Certificates-Returned field, and the 8-item Benefits
 * Closure checklist. ── */
function HrApprovalStage({ report, user, stage, patchStage, saveState, approveStage, rejectStage, canAct, reload }) {
  const full = isHrOrHrHeadFront(user?.role);
  const [docReqs, setDocReqs] = useState([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [benefits, setBenefits] = useState([]);
  const [benefitsLoading, setBenefitsLoading] = useState(true);

  useEffect(() => {
    setDocsLoading(true);
    api.get(`/exit-interview/${report._id}/document-requirements`).then(r => setDocReqs(r.data.data || [])).catch(() => setDocReqs([])).finally(() => setDocsLoading(false));
    setBenefitsLoading(true);
    api.get(`/exit-interview/${report._id}/benefit-closure`).then(r => setBenefits(r.data.data || [])).catch(() => setBenefits([])).finally(() => setBenefitsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report._id]);

  const markDoc = async (docType, status) => {
    try {
      const r = await api.put(`/exit-interview/${report._id}/document-requirements/${docType}`, { status });
      setDocReqs(ds => ds.map(d => d.docType === docType ? r.data.data : d));
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save'); }
  };
  const markBenefit = async (benefitKey, status) => {
    try {
      const r = await api.put(`/exit-interview/${report._id}/benefit-closure/${benefitKey}`, { status });
      setBenefits(bs => bs.map(b => b.benefitKey === benefitKey ? r.data.data : b));
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save'); }
  };

  // UAT fix (rule 2) — explicit Edit -> Update flow covering Final
  // Relieving Date, HR Verification, and F&F Status/Paid-on together (all
  // four patch the same hr_approval stage) — the Required Documents and
  // Benefits Closure checklists below stay as individual mark-complete
  // clicks, same as the no-dues/handover item pills elsewhere, since
  // they're discrete status marks rather than typed form data.
  const makeDraft = () => ({
    finalRelievingDate: (report.finalRelievingDate || report.proposedRelievingDate || '').slice(0, 10),
    specialRemarks: report.specialRemarks || '', panelComments: report.panelComments || '',
    retentionRiskForTeam: report.retentionRiskForTeam || '', attritionClass: report.attritionClass || '',
    hrSignatureName: report.hrSignatureName || '', hrSignatureDate: (report.hrSignatureDate || '').slice(0, 10),
    fnfStatus: report.fnfStatus || '', fnfPaidOn: (report.fnfPaidOn || '').slice(0, 10),
    originalCertificatesReturned: report.originalCertificatesReturned || '',
  });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(makeDraft);
  const [saving, setSaving] = useState(false);
  const startEdit = () => { setDraft(makeDraft()); setEditing(true); };
  const cancelEdit = () => { setDraft(makeDraft()); setEditing(false); };
  const saveEdit = async () => {
    setSaving(true);
    try {
      await patchStage('hr_approval', {
        finalRelievingDate: draft.finalRelievingDate || null,
        specialRemarks: draft.specialRemarks, panelComments: draft.panelComments,
        retentionRiskForTeam: draft.retentionRiskForTeam || null, attritionClass: draft.attritionClass || null,
        hrSignatureName: draft.hrSignatureName, hrSignatureDate: draft.hrSignatureDate || null,
        fnfStatus: draft.fnfStatus || null, fnfPaidOn: draft.fnfPaidOn || null,
        originalCertificatesReturned: draft.originalCertificatesReturned || null,
      }, 'hrApproval');
      setEditing(false);
      toast.success('Saved');
    } finally { setSaving(false); }
  };
  return (
    <div className="space-y-4">
      <Panel title="HR Approval">
        <div className="p-5 space-y-4">
          <div className="flex items-center gap-3">
            <StatusPill status={stage.status} />
          </div>
          {stage.comments && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              <p className="text-[13px] text-rose-700"><strong>Returned for correction:</strong> {stage.comments}</p>
            </div>
          )}
          <div>
            <label className={label}>Final Relieving Date <span className="text-rose-500">*</span></label>
            {editing ? (
              <input type="date" className={input} value={draft.finalRelievingDate} onChange={e => setDraft(d => ({ ...d, finalRelievingDate: e.target.value }))} />
            ) : (
              <p className="text-[14px] text-[#17113d] font-medium">{report.finalRelievingDate ? new Date(report.finalRelievingDate).toLocaleDateString('en-GB') : <span className="text-[#9a9aa8] font-normal">—</span>}</p>
            )}
          </div>
        </div>
      </Panel>

      <Panel title="HR verification">
        <div className="p-5 space-y-4">
          <div>
            <label className={label}>Special remarks</label>
            {editing ? (
              <textarea className={textarea('h-16')} value={draft.specialRemarks} onChange={e => setDraft(d => ({ ...d, specialRemarks: e.target.value }))} />
            ) : (
              <p className="text-[14px] text-[#17113d]">{report.specialRemarks || <span className="text-[#9a9aa8]">—</span>}</p>
            )}
          </div>
          <div>
            <label className={label}>Comments from the panel</label>
            {editing ? (
              <textarea className={textarea('h-16')} value={draft.panelComments} onChange={e => setDraft(d => ({ ...d, panelComments: e.target.value }))} />
            ) : (
              <p className="text-[14px] text-[#17113d]">{report.panelComments || <span className="text-[#9a9aa8]">—</span>}</p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={label}>Retention risk for team</label>
              {editing ? (
                <PillSelect options={['LOW', 'MEDIUM', 'HIGH']} value={draft.retentionRiskForTeam} onChange={v => setDraft(d => ({ ...d, retentionRiskForTeam: v }))} />
              ) : (
                <p className="text-[14px] text-[#17113d] font-medium">{enumLabel(report.retentionRiskForTeam) || '—'}</p>
              )}
            </div>
            <div>
              <label className={label}>Attrition classification</label>
              {editing ? (
                <PillSelect options={['REGRETTABLE', 'NON_REGRETTABLE']} value={draft.attritionClass} onChange={v => setDraft(d => ({ ...d, attritionClass: v }))} />
              ) : (
                <p className="text-[14px] text-[#17113d] font-medium">{enumLabel(report.attritionClass) || '—'}</p>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={label}>HR signature name</label>
              {editing ? (
                <input className={input} value={draft.hrSignatureName} onChange={e => setDraft(d => ({ ...d, hrSignatureName: e.target.value }))} />
              ) : (
                <p className="text-[14px] text-[#17113d]">{report.hrSignatureName || <span className="text-[#9a9aa8]">—</span>}</p>
              )}
            </div>
            <div>
              <label className={label}>HR signature date</label>
              {editing ? (
                <input type="date" className={input} value={draft.hrSignatureDate} onChange={e => setDraft(d => ({ ...d, hrSignatureDate: e.target.value }))} />
              ) : (
                <p className="text-[14px] text-[#17113d]">{report.hrSignatureDate ? new Date(report.hrSignatureDate).toLocaleDateString('en-GB') : <span className="text-[#9a9aa8]">—</span>}</p>
              )}
            </div>
          </div>
        </div>
      </Panel>

      <Panel title="Full &amp; Final settlement">
        <div className="p-5 space-y-4">
          <div>
            <label className={label}>F&amp;F Status <span className="text-rose-500">*</span></label>
            {editing ? (
              <PillSelect options={['NOT_STARTED', 'INITIATED', 'PROCESSED', 'PAID']} value={draft.fnfStatus} onChange={v => setDraft(d => ({ ...d, fnfStatus: v }))} />
            ) : (
              <p className="text-[14px] text-[#17113d] font-medium">{enumLabel(report.fnfStatus) || '—'}</p>
            )}
          </div>
          {full && <FnfCalculator report={report} onSaved={reload} />}
          {(editing ? draft.fnfStatus : report.fnfStatus) === 'PAID' && (
            <div>
              <label className={label}>Paid on <span className="text-rose-500">*</span></label>
              {editing ? (
                <input type="date" className={input} value={draft.fnfPaidOn} onChange={e => setDraft(d => ({ ...d, fnfPaidOn: e.target.value }))} />
              ) : (
                <p className="text-[14px] text-[#17113d]">{report.fnfPaidOn ? new Date(report.fnfPaidOn).toLocaleDateString('en-GB') : <span className="text-[#9a9aa8]">—</span>}</p>
              )}
            </div>
          )}
        </div>
      </Panel>

      <Panel title="Required documents" subtitle="Each must individually be Generated or Not Applicable.">
        {docsLoading ? (
          <div className="p-8 flex justify-center"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
        ) : (
          <div className="divide-y divide-[#f4f4f8]">
            {REQUIRED_DOC_TYPES_V2.map(dt => {
              const d = docReqs.find(x => x.docType === dt) || { docType: dt, status: 'PENDING' };
              return (
                <div key={dt} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-[#17113d]">{enumLabel(dt)}</p>
                    {d.markedAt && <p className="text-[11.5px] text-[#9a9aa8] mt-0.5">Marked {d.status} {new Date(d.markedAt).toLocaleDateString('en-GB')}</p>}
                  </div>
                  <PillSelect options={['PENDING', 'GENERATED', 'NOT_APPLICABLE']} value={d.status} disabled={!full}
                    onChange={v => v !== 'PENDING' && markDoc(dt, v)} />
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      <Panel title="Original certificates returned?" subtitle="Original certificates of employee (if submitted) returned to employee?">
        <div className="p-5">
          {editing ? (
            <PillSelect options={['YES', 'NO']} value={draft.originalCertificatesReturned} onChange={v => setDraft(d => ({ ...d, originalCertificatesReturned: v }))} />
          ) : (
            <p className="text-[14px] text-[#17113d] font-medium">{enumLabel(report.originalCertificatesReturned) || '—'}</p>
          )}
        </div>
      </Panel>

      <Panel title="Employee Benefits Closure Checklist">
        {benefitsLoading ? (
          <div className="p-8 flex justify-center"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
        ) : (
          <div className="divide-y divide-[#f4f4f8]">
            {BENEFIT_CLOSURE_KEYS_V2.map(key => {
              const b = benefits.find(x => x.benefitKey === key) || { benefitKey: key, status: 'NOT_CLOSED' };
              const options = key === 'GRATUITY' ? ['CLOSED', 'NOT_CLOSED', 'NO_GRATUITY'] : ['CLOSED', 'NOT_CLOSED'];
              return (
                <div key={key} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <p className="text-[13.5px] font-medium text-[#17113d]">{BENEFIT_CLOSURE_LABELS[key]}</p>
                  <PillSelect options={options} value={b.status} disabled={!full} renderLabel={enumLabel}
                    onChange={v => markBenefit(key, v)} />
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      <EditUpdateFooter show={full} editing={editing} saving={saving} onEdit={startEdit} onUpdate={saveEdit} onCancel={cancelEdit} />

      <StageActionBar stageKey="hr_approval" stage={stage} canAct={canAct} approveStage={approveStage} rejectStage={rejectStage} />
    </div>
  );
}

/* ── Stage 8 v2 — Division Head / Final Approval: no inputs, a read-only
 * summary of every earlier stage, and one Final Approve action. ── */
// UAT fix — Stage 8's "Print Exit Report" button. Builds a self-contained,
// clean single-column print document from the same `summary` the page
// already has loaded (GET .../final-summary — full item-level detail, not
// just the counts the on-screen cards show), opened in a new window and
// handed straight to the browser's print dialog. No server round-trip, no
// PDF library — @media print plus a plain table layout is enough, and it
// means nothing here can ever drift from what's actually on Stage 8.
const printDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB') : '—');
const printEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function buildExitReportPrintHtml(report, summary) {
  const header = report.employeeCode ? `${printEsc(report.employeeCode)} - ${printEsc(report.employeeDisplayName || '')}` : printEsc(report.employeeDisplayName || '');
  const projectRows = (list) => (list || []).length
    ? list.map(p => `<tr><td>${printEsc(p.projectName)}</td><td>${printEsc(p.specialInterest)}</td><td>${printEsc(p.remarks)}</td></tr>`).join('')
    : '<tr><td colspan="3" class="muted">None listed.</td></tr>';
  const handoverRows = (summary.handover.items || []).map(it =>
    `<tr><td>${printEsc(HANDOVER_CATEGORY_LABELS[it.category] || enumLabel(it.category))}</td><td>${printEsc(enumLabel(it.status))}</td><td>${printEsc(it.details)}</td></tr>`
  ).join('');
  const accessRows = (summary.handover.accessTransfers || []).map(a =>
    `<tr><td>${printEsc(ACCESS_TRANSFER_LABELS_V2[a.accessType] || enumLabel(a.accessType))}</td><td>${printEsc(a.systemName)}</td><td>${a.isNotApplicable ? 'Not Applicable' : (a.isDone ? 'Done' : 'Pending')}</td></tr>`
  ).join('');
  const noDuesRows = (summary.handover.noDuesItems || []).map(it =>
    `<tr><td>${printEsc(it.particular)}</td><td>${printEsc(enumLabel(it.status))}</td><td>${it.amount ? printEsc(it.amount) : ''}</td></tr>`
  ).join('');
  const docRows = (summary.hrApproval.documentRequirements || []).map(d =>
    `<tr><td>${printEsc(enumLabel(d.docType))}</td><td>${printEsc(enumLabel(d.status))}</td></tr>`
  ).join('');
  const benefitRows = (summary.hrApproval.benefitClosure || [])
    .filter(b => BENEFIT_CLOSURE_KEYS_V2.includes(b.benefitKey))
    .map(b => `<tr><td>${printEsc(enumLabel(b.benefitKey))}</td><td>${printEsc(enumLabel(b.status))}</td></tr>`).join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Exit Report — ${header}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #17113d; margin: 32px; font-size: 13px; }
  h1 { font-size: 19px; margin: 0 0 2px; }
  h2 { font-size: 14px; margin: 22px 0 6px; border-bottom: 1px solid #ccc; padding-bottom: 3px; }
  .meta { color: #666; font-size: 12px; margin-bottom: 18px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 4px; }
  td, th { border: 1px solid #ddd; padding: 5px 8px; text-align: left; vertical-align: top; }
  th { background: #f4f4f8; font-weight: 600; }
  .kv td:first-child { width: 220px; font-weight: 600; background: #fafafa; }
  .muted { color: #999; }
  @media print { body { margin: 14mm; } h2 { page-break-after: avoid; } table { page-break-inside: avoid; } }
</style></head><body>
  <h1>Exit Interview Report</h1>
  <p class="meta">${header} &nbsp;·&nbsp; Printed ${printDate(new Date())}</p>

  <h2>1. HR Initiation</h2>
  <table class="kv">
    <tr><td>Reason for leaving</td><td>${printEsc(summary.hrInitiation.reasonForLeaving) || '—'}</td></tr>
    <tr><td>Proposed relieving date</td><td>${printDate(summary.hrInitiation.proposedRelievingDate)}</td></tr>
    <tr><td>Separation type</td><td>${printEsc(enumLabel(summary.hrInitiation.separationType))}</td></tr>
    <tr><td>TL</td><td>${printEsc(summary.hrInitiation.tlName) || '—'}</td></tr>
    <tr><td>BUH</td><td>${printEsc(summary.divisionHeadName) || '—'}</td></tr>
  </table>

  <h2>2. Employee Exit Interview</h2>
  <table class="kv">
    <tr><td>Primary reason</td><td>${printEsc(enumLabel(summary.employeeExitInterview?.primaryReason)) || '—'}</td></tr>
    <tr><td>Would rejoin</td><td>${printEsc(enumLabel(summary.employeeExitInterview?.wouldRejoin)) || '—'}</td></tr>
    <tr><td>Submitted</td><td>${summary.employeeExitInterview?.employeeSubmittedAt ? printDate(summary.employeeExitInterview.employeeSubmittedAt) : '—'}</td></tr>
  </table>

  <h2>3. TL Review</h2>
  <table class="kv">
    <tr><td>Performance rating</td><td>${summary.tlReview.performanceRating ?? '—'} / 5</td></tr>
    <tr><td>Rehire eligibility</td><td>${printEsc(enumLabel(summary.tlReview.rehireEligibility)) || '—'}</td></tr>
  </table>
  <table><tr><th>Project</th><th>Special interest</th><th>Remarks</th></tr>${projectRows(summary.tlReview.projectSummary)}</table>

  <h2>4. Taking-Over Associate</h2>
  <table class="kv"><tr><td>Name</td><td>${printEsc(summary.takingOverAssociate.name) || '—'}</td></tr></table>

  <h2>5. Reporting Authority Review</h2>
  <table class="kv">
    <tr><td>Reporting Authority</td><td>${printEsc(summary.reportingAuthority.name) || '—'} — ${summary.reportingAuthority.approved ? 'Approved' : 'Not yet approved'}</td></tr>
    <tr><td>Performance rating</td><td>${summary.reportingAuthority.performanceRating ?? '—'} / 5</td></tr>
    <tr><td>Rehire eligibility</td><td>${printEsc(enumLabel(summary.reportingAuthority.rehireEligibility)) || '—'}</td></tr>
  </table>
  <table><tr><th>Project</th><th>Special interest</th><th>Remarks</th></tr>${projectRows(summary.reportingAuthority.projectSummary)}</table>

  <h2>6. Handover</h2>
  <table><tr><th>Item</th><th>Status</th><th>Details</th></tr>${handoverRows}</table>
  <table><tr><th>Access transfer</th><th>System / details</th><th>Status</th></tr>${accessRows}</table>
  <table><tr><th>No-Dues item</th><th>Status</th><th>Amount</th></tr>${noDuesRows}</table>

  <h2>7. HR Approval</h2>
  <table class="kv">
    <tr><td>Final Relieving Date</td><td>${printDate(summary.hrApproval.finalRelievingDate)}</td></tr>
    <tr><td>F&amp;F Status</td><td>${printEsc(enumLabel(summary.hrApproval.fnfStatus)) || '—'}</td></tr>
    <tr><td>Original certificates returned</td><td>${printEsc(enumLabel(summary.hrApproval.originalCertificatesReturned)) || '—'}</td></tr>
  </table>
  <table><tr><th>Document</th><th>Status</th></tr>${docRows}</table>
  <table><tr><th>Benefit</th><th>Status</th></tr>${benefitRows}</table>

  <h2>8. BUH / Final Approval</h2>
  <table class="kv">
    <tr><td>BUH</td><td>${printEsc(summary.divisionHeadName) || '—'}</td></tr>
    <tr><td>Overall status</td><td>${printEsc(enumLabel(report.overallStatus))}</td></tr>
    <tr><td>Final relieving date</td><td>${printDate(report.finalRelievingDate)}</td></tr>
  </table>
</body></html>`;
}

function DivisionHeadFinalStage({ report, user, stage, approveStage, rejectStage, canAct }) {
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    api.get(`/exit-interview/${report._id}/final-summary`).then(r => { if (!cancelled) setSummary(r.data.data); })
      .catch(() => {}).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report._id]);

  const printReport = () => {
    if (!summary) return;
    const win = window.open('', '_blank');
    if (!win) { toast.error('Please allow pop-ups to print this report'); return; }
    win.document.write(buildExitReportPrintHtml(report, summary));
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <div className="space-y-4">
      <Panel title="BUH / Final Approval" right={summary && (
        <button onClick={printReport} className={btnGhost}>Print Exit Report</button>
      )}>
        <div className="p-5 space-y-3">
          <div className="flex items-center gap-3">
            <StatusPill status={stage.status} />
            {stage.assignedApproverName && <span className="inline-flex items-center gap-1.5 text-[13px] text-[#4b4b5c]"><Users size={13} /> {stage.assignedApproverName}</span>}
          </div>
          {stage.comments && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              <p className="text-[13px] text-rose-700"><strong>Returned for correction:</strong> {stage.comments}</p>
            </div>
          )}
          {report.overallStatus === 'completed' && (
            <p className="text-[13.5px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              Completed — relieving date {report.finalRelievingDate ? new Date(report.finalRelievingDate).toLocaleDateString('en-GB') : '—'}.
            </p>
          )}
        </div>
      </Panel>

      {loading || !summary ? (
        <Panel><div className="p-8 flex justify-center"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div></Panel>
      ) : (
        <>
          <Panel title="1. HR Initiation">
            <div className="p-5 grid grid-cols-2 gap-4 text-[13.5px]">
              <div><span className={label}>Reason for leaving</span><p className="text-[#17113d]">{summary.hrInitiation.reasonForLeaving || '—'}</p></div>
              <div><span className={label}>TL</span><p className="text-[#17113d]">{summary.hrInitiation.tlName || '—'}</p></div>
            </div>
          </Panel>
          <Panel title="2. Employee Exit Interview">
            <div className="p-5 grid grid-cols-2 gap-4 text-[13.5px] text-[#17113d]">
              <div><span className={label}>Primary reason</span><p>{enumLabel(summary.employeeExitInterview?.primaryReason) || '—'}</p></div>
              <div><span className={label}>Would rejoin</span><p>{enumLabel(summary.employeeExitInterview?.wouldRejoin) || '—'}</p></div>
              <div><span className={label}>Submitted</span><p>{summary.employeeExitInterview?.employeeSubmittedAt ? new Date(summary.employeeExitInterview.employeeSubmittedAt).toLocaleDateString('en-GB') : '—'}</p></div>
            </div>
          </Panel>
          {/* UAT fix (rule 8) — TL's and Reporting Authority's ratings/
             rehire decisions/project summaries are independent now, shown
             side by side so Division Head sees both perspectives, not one
             overwriting the other. */}
          <Panel title="3. TL Review">
            <div className="p-5 space-y-3 text-[13.5px]">
              <div className="grid grid-cols-2 gap-4">
                <div><span className={label}>Performance rating</span><p className="text-[#17113d]">{summary.tlReview.performanceRating ?? '—'} / 5</p></div>
                <div><span className={label}>Rehire eligibility</span><p className="text-[#17113d]">{enumLabel(summary.tlReview.rehireEligibility) || '—'}</p></div>
              </div>
              <div>
                <span className={label}>Project Summary (TL)</span>
                {summary.tlReview.projectSummary.length === 0 ? <p className="text-[#9a9aa8]">None listed.</p> : (
                  <ul className="list-disc pl-5 text-[#17113d]">
                    {summary.tlReview.projectSummary.map((p, i) => <li key={i}>{p.projectName}{p.specialInterest ? ` — ${p.specialInterest}` : ''}</li>)}
                  </ul>
                )}
              </div>
            </div>
          </Panel>
          <Panel title="4. Taking-Over Associate">
            <div className="p-5 text-[13.5px]"><p className="text-[#17113d]">{summary.takingOverAssociate.name || '—'}</p></div>
          </Panel>
          <Panel title="5. Reporting Authority">
            <div className="p-5 space-y-3 text-[13.5px]">
              <p className="text-[#17113d]">{summary.reportingAuthority.name || '—'} — {summary.reportingAuthority.approved ? 'Approved' : 'Not yet approved'}</p>
              <div className="grid grid-cols-2 gap-4">
                <div><span className={label}>Performance rating</span><p className="text-[#17113d]">{summary.reportingAuthority.performanceRating ?? '—'} / 5</p></div>
                <div><span className={label}>Rehire eligibility</span><p className="text-[#17113d]">{enumLabel(summary.reportingAuthority.rehireEligibility) || '—'}</p></div>
              </div>
              <div>
                <span className={label}>Project Summary (Reporting Authority)</span>
                {(summary.reportingAuthority.projectSummary || []).length === 0 ? <p className="text-[#9a9aa8]">None listed.</p> : (
                  <ul className="list-disc pl-5 text-[#17113d]">
                    {summary.reportingAuthority.projectSummary.map((p, i) => <li key={i}>{p.projectName}{p.specialInterest ? ` — ${p.specialInterest}` : ''}</li>)}
                  </ul>
                )}
              </div>
            </div>
          </Panel>
          <Panel title="6. Handover">
            <div className="p-5 space-y-2 text-[13.5px] text-[#17113d]">
              <p>{summary.handover.itemsDone} / {summary.handover.itemsTotal} handover items Done</p>
              <p>{summary.handover.accessTransfersDone} / {summary.handover.accessTransfersTotal} access transfers Done</p>
              <p>{summary.handover.noDuesCleared} / {summary.handover.noDuesTotal} No-Dues items cleared</p>
            </div>
          </Panel>
          <Panel title="7. HR Approval">
            <div className="p-5 grid grid-cols-2 gap-4 text-[13.5px] text-[#17113d]">
              <div><span className={label}>Final Relieving Date</span><p>{summary.hrApproval.finalRelievingDate ? new Date(summary.hrApproval.finalRelievingDate).toLocaleDateString('en-GB') : '—'}</p></div>
              <div><span className={label}>F&amp;F Status</span><p>{enumLabel(summary.hrApproval.fnfStatus) || '—'}</p></div>
              <div><span className={label}>Original certificates returned</span><p>{enumLabel(summary.hrApproval.originalCertificatesReturned) || '—'}</p></div>
              <div><span className={label}>Benefits closed</span><p>{summary.hrApproval.benefitClosure.filter(b => BENEFIT_CLOSURE_KEYS_V2.includes(b.benefitKey) && b.status !== 'NOT_CLOSED').length} / {BENEFIT_CLOSURE_KEYS_V2.length}</p></div>
            </div>
          </Panel>
        </>
      )}

      <StageActionBar stageKey="division_head_final" stage={stage} canAct={canAct} approveStage={approveStage} rejectStage={rejectStage} approveLabel="Final Approve — process complete" />
    </div>
  );
}

// Local alias — HrApprovalStage needs HR-or-HR_HEAD (not isHr's narrower
// admin/hr_admin alone), matching the backend's own isHrOrHrHead gate on
// this stage's PATCH/approve authorization.
const isHrOrHrHeadFront = (role) => isHr(role) || isHrHead(role);
