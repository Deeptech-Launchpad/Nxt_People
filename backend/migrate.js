/**
 * Single command to bootstrap or upgrade the database from scratch.
 *
 *   npm run migrate
 *
 * Runs schema.sql + every migrate_*.js in a known order. All steps are
 * idempotent (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / ON CONFLICT) so
 * re-running is safe.
 *
 * Why this exists: the project accumulated 14 separate migration scripts
 * and a fresh developer had to discover the right order. This consolidates
 * the entry point. Long-term, swap this for node-pg-migrate or Knex.
 */

const fs   = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const pool = require('./db');

// Ordered list — earlier scripts create tables that later scripts ALTER.
// Add new migrations here in the order they should run.
//
// Dependency notes (why this specific order):
//   - phase1 must run first because it creates `notifications` and
//     `announcements`, which zoho_features later ALTERs.
//   - features must run before zoho_features because zoho_features's
//     `time_logs` and `jobs` tables reference `projects`.
//   - refresh_audit_projects's `project_members` also references `projects`,
//     so it sits after features.
const ORDER = [
  'schema.sql',                          // base tables (employees, attendance, etc.)
  'migrate_phase1.js',                   // notifications, announcements, employee enrichment
  'migrate_features.js',                 // projects, tasks, messages, leave_encashments
  'migrate_refresh_audit_projects.js',   // refresh_tokens, audit_log, chat_*, project_members
  'migrate_zoho_features.js',            // departments, leave_types, time_logs, jobs (needs projects + notifications)
  'migrate_phases2to5.js',               // attendance_regularizations, wfh_requests, etc.
  'migrate_final.js',                    // comp_offs, performance_reviews, exit_requests, shift_roster
  'migrate_onboarding.js',               // employee_education, onboarding_tokens
  'migrate_reset_password.js',           // reset_password_token / expires columns
  'migrate_docs.js',                     // employee_documents (covered by later migrations too)
  'migrate_employee_documents_schema.js', // metadata only; never moves files
  'migrate_announcements_schema.js',     // legacy ↔ modern column name reconciliation
  'migrate_all.js',                      // catch-all idempotent additions
  'migrate_fixes.js',                    // most recent additions (api_key_hash, announcement_reads, weekend_rules)
  'migrate_comp_off_rules.js',           // comp_offs.comp_off_date + expires_at (3-month validity)
  'migrate_settings_office_area.js',    // settings.office_area_name for location Work Mode keyword
  'migrate_permission_hours.js',         // leaves.start_time/end_time/hours (Permission hourly leave)
  'migrate_conference.js',               // conference_bookings (Operations → Conference hall booking)
  'migrate_location_logs.js',            // attendance_location_logs (check-in/out location history)
  'migrate_rename_roles.js',             // rename roles: super_admin→admin, hr→director, employee→team_member
  'migrate_sessions.js',                 // attendance_sessions (per check-in/out pairs)
  'migrate_payroll_v2.js',               // payroll rebuild: templates, increments/arrears, versioned compliance settings, declaration windows, extended payslips
  /* ── Everything below was on disk but not in this list ───────────────────
   *  A fresh install built from the list above produced 79 tables where a
   *  working installation has 112. Thirty-three were missing outright,
   *  including roles, role_permissions and role_functions — the entire access
   *  control system — along with workflows, designations, work_locations and
   *  pay_periods. Anyone installing this from scratch got a database the
   *  running code could not use.
   *
   *  Ordered by what depends on what: organisation structure first because
   *  designations, locations and companies are referenced later; then access
   *  control, since function permissions seed against roles; then shifts,
   *  which rotation and patterns build on; then leave, comp-off and
   *  approvals; payroll and one-off repairs last.
   * ────────────────────────────────────────────────────────────────────── */

  // Organisation: designations, work_locations, business_units, divisions
  'migrate_org_setup.js',
  'migrate_org_details.js',
  'migrate_org_structure.js',
  'migrate_merge_locations.js',
  'migrate_user_accounts.js',            // employees.company_id + is_user
  'migrate_user_page.js',
  'migrate_privacy_prefs.js',
  'migrate_employee_information.js',   // employee admin schema + employees.updated_by
  'migrate_employee_info_settings.js', // statuses, field/import permissions, custom actions
  'migrate_employee_records_extra.js',  // experience, dependents, health data, record-change approvals

  // Access control: roles, role_permissions, role_functions, administrators
  'migrate_rbac_roles.js',
  'migrate_access_control.js',
  'migrate_function_permissions_enforce.js',  // seeds against roles, so after it

  /* Approvals come before shifts: migrate_shift_change_requests references
   * approval_rules, which migrate_approvals_automation creates. Placed after
   * shifts on the first attempt, the fresh-install build stopped there with
   * `relation "approval_rules" does not exist`. */
  'migrate_approvals_automation.js',     // approval_rules, email_templates, email_alerts
  'migrate_generalize_approvals.js',     // approval_levels
  'migrate_approval_flow.js',            // reads approval_rules, so it follows
  'migrate_approval_followups.js',
  'migrate_workflows.js',
  'migrate_on_duty.js',

  // Shifts: the model patterns and rotation build on
  'migrate_shift_config.js',
  'migrate_default_shift.js',
  'migrate_shift_model.js',              // working_days, weekend_source, shift_patterns
  'migrate_shift_rotation.js',
  'migrate_shift_change_requests.js',

  // Attendance
  'migrate_attendance_config.js',
  'migrate_expected_hours.js',
  'migrate_session_start.js',
  'migrate_cover_image.js',
  'migrate_ux_insights.js',
  'migrate_chat_attachments.js',
  'migrate_attendance_tracked.js',        // employees.attendance_tracked — login without attendance tracking
  'migrate_biometric_id_mapping.js',      // biometric_id_mappings — device user ID per employee

  /* pay_periods is created here and ALTERed by migrate_work_calendar, so it
   * has to exist first. Placed after the calendar on the first attempt, its
   * whole table went missing and every later ALTER reported
   * `relation "pay_periods" does not exist`. */
  'migrate_pay_periods.js',

  // Leave and the calendar it depends on
  'migrate_work_calendar.js',
  'migrate_holiday_scope.js',            // holiday_scopes — needs holidays
  'migrate_holiday_zoho_fields.js',      // holidays.day_type/reminder_days/reminder_sent_at
  'migrate_holiday_preference.js',       // holidays.preference — shift-based overrides location-based
  'migrate_regularization_description.js', // attendance_regularizations.description — separate from reason
  'migrate_leave_policy.js',
  'migrate_leave_methods.js',
  'migrate_leave_config_rest.js',
  'migrate_leave_approvals.js',
  'migrate_leave_balance_source.js',
  'migrate_leave_cancellation.js',
  'migrate_leave_extension.js',
  'migrate_sandwich_leave.js',
  'migrate_leave_joining_rule.js',       // casual accrues monthly; joining-month rule

  // Comp-off
  'migrate_comp_off_config.js',
  'migrate_compoff_holiday_config.js',
  'migrate_comp_off_on_behalf.js',       // comp_offs.applied_by

  // Attendance marking for staff who cannot punch — needs shifts and employees
  'migrate_manual_attendance.js',

  // One-off repairs and safety nets
  'migrate_import_backup.js',
  'migrate_fix_encoding.js',

  'migrate_session_location.js',         // attendance_sessions.check_in/out location + lat/lng
  'migrate_session_accuracy.js',         // attendance_sessions.check_in/out accuracy_meters

  /* On disk since before this ORDER list existed, but never added to it —
   * a fresh install was missing leaves.team_email, employees.is_remote,
   * and attendance.work_mode/location_accuracy_meters even though the
   * route code already reads them, so every request those routes handle
   * 500'd on a fresh database. Placed last because migrate_location_
   * geofence.js references work_locations(id) and employees(id), both of
   * which only exist by this point in the order above. */
  'migrate_leave_team_email.js',         // leaves.team_email
  'migrate_location_geofence.js',        // work_locations lat/lng/radius, employees.is_remote, attendance.work_mode/location_*

  /* Same gap, same cause, found the same way: POST /api/attendance/checkin's
   * INSERT writes attendance.work_mode_source and attendance.check_in_ip
   * (routes/attendance.js), both created only by this file — which was also
   * never added to ORDER. On a fresh database the INSERT threw "column ...
   * does not exist", caught by the route's generic error handler and
   * returned as a 500. Depends on work_locations (ip_ranges) and attendance,
   * both already created above by migrate_location_geofence.js and earlier. */
  'migrate_location_ip_ranges.js',       // work_locations.ip_ranges, attendance.work_mode_source/check_in_ip

  // On disk since Update 3 but never added to this list — employees.
  // address_district / permanent_address_district (Employees -> Edit
  // Employee's District field) would never get created on a fresh install
  // or an automatic deploy that only runs this list.
  'migrate_structured_address_district.js', // employees.address_district / permanent_address_district

  // Employee-wise checkout minimum-hours exemption, and the late-check-in /
  // Compensate Working Hours workflow — see each file's own header.
  'migrate_checkout_exemption.js',       // employees.checkout_min_hours_exempt
  'migrate_late_checkin_compensate.js',  // attendance.late_checkin_action / late_checkin_reason
  'migrate_late_checkin_leave_link.js',  // attendance.late_checkin_leave_id -> leaves(id)

  // The UI collects project/task/day rows; persist them before indexes run.
  'migrate_timesheet_entries.js',
  'migrate_onboarding_workspace.js',     // letters, owned checklist, verification, probation
  'migrate_engagement.js',               // wall, kudos, polls, suggestion box, surveys
  'migrate_hiring.js',                    // job openings, candidate pipeline, referrals
  'migrate_travel_policy.js',             // optional travel policy limits + estimated cost
  'migrate_notice_period.js',             // optional notice-period policy + shortfall on resignations
  'migrate_hiring_convert.js',            // candidate -> employee link
  'migrate_attendance_lock.js',           // month-end attendance lock
  'migrate_leave_eligibility.js',         // per-leave-type waiting period (days of service)
  'migrate_payroll_safety.js',            // payroll sign-off, salary holds, big-change threshold
  'migrate_privacy.js',                   // privacy notice/consent, data requests, incidents, pay privacy
  'migrate_night_safety.js',              // night-shift safety consent / transport records
  'migrate_payroll_extras.js',            // pay groups, failed transfers, LWF, opening balances
  // MERGE FIX: migrate_increment_planning.js reads letter_settings, which
  // migrate_phase2_letters.js creates — must run after it. On a fresh DB the
  // original ORDER (letters after increment_planning) aborted the whole
  // migration run with "relation letter_settings does not exist".
  'migrate_phase2_letters.js',           // Phase 2: letter templates, bulk letters, e-signature trail
  'migrate_increment_planning.js',        // increment plans + automatic revision letters
  'migrate_benefits.js',                  // insurance, check-up, wellbeing, flexible benefits, night cab
  'migrate_attendance_methods.js',       // selfie at check-in, entrance tablet + PINs
  'migrate_headcount.js',                // headcount plan per department and year
  'migrate_compliance_calendar.js',      // statutory due-date calendar + done tracking
  'migrate_shift_swap.js',                // swap a shift with a colleague
  'migrate_overtime.js',                  // overtime entries/settings + shift allowance amount
  'migrate_claim_rules.js',               // optional per-type expense claim limits
  'migrate_workplace.js',                 // desk booking, learning, perks
  'migrate_policy_library.js',            // HR-written policies + read-and-accept records
  'migrate_cases.js',                    // confidential grievances / harassment complaints / data requests
  'migrate_assets.js',                    // company assets + who holds them
  'migrate_support_tickets.js',         // in-app IT/HR helpdesk with owner and SLA due date
  'migrate_exit_interview.js',           // exit_interview_reports, exit_interview_stage_approvals — HR-initiated exit workflow, separate from exit_requests
  'migrate_exit_interview_v2.js',        // same workflow — survey/sensitive-flag/handover/no-dues/document data model per the spec doc, additive only
  'migrate_exit_interview_v3.js',        // Phase 2.1 gap closure — HR panel (V2), separation_type skip path (V14), per-document completion states (V13)
  'migrate_exit_interview_v4.js',        // Final readiness check — V1 (resignation_date, last_working_day bounds)
  'migrate_exit_interview_v5.js',        // Phase 4A — encrypt interview/panel-note/signature fields at rest
  'migrate_exit_interview_v6.js',        // Phase 4D-B — exit_document folder/stored_name/is_encrypted (real file storage)
  'migrate_exit_interview_v7.js',        // 8-stage restructuring — workflow_version, tl_id, taking_over_associate_id, original_certificates_returned, exit_project_summary, exit_benefit_closure (additive, v1 reports untouched)
  'migrate_exit_interview_v8.js',        // UAT fixes — separate TL vs Reporting Authority rating/rehire/project-summary data (tl_performance_rating etc., exit_project_summary.perspective)
  'migrate_exit_interview_v9.js',        // UAT data cleanup, v2-only — drop the 4 excluded No-Dues items from pre-existing v2 reports, rename their FORM_16 doc requirement to PAYSLIP
  'migrate_exit_interview_v10.js',       // UAT polish fix — exit_access_transfer.is_not_applicable (NC Server Details can be marked N/A)

  // UAT fix — Attendance -> Team hid already-approved leaves/LOP that had
  // no punch. Backfills the missing attendance row for those already-
  // approved days (insert-only — never touches a day that already has a
  // row); see backfillMissingLeaveDays() in utils/attendanceReprocess.js.
  'migrate_backfill_approved_leaves_attendance.js',

  'migrate_phase1_compliance.js',        // Phase 1: per-year tax rules (standard deduction, 87A rebate, marginal relief), wage rules, gratuity, F&F, overtime, filings

  'migrate_phase2_records.js',           // Phase 2: tax proofs (12BB), previous employer income, HRA rules, employee records

  // MERGE FIX: existed on disk but was never registered here, so a fresh
  // install never got announcements.image_url — every GET /api/announcements
  // and /api/announcements/active 500'd with "column a.image_url does not exist".
  'migrate_announcement_image.js',       // announcements.image_url column

  'migrate_feature_flags.js',            // settings.feature_flags — admin-managed sidebar/sub-tab toggles
  'migrate_feature_flags_subtabs.js',     // People/Services sub-tab flags — seeds round-6-removed ones off
  'migrate_feature_flags_leave_attendance.js', // Leave/Attendance sub-tab flags — seeds the rest on

  'migrate_record_approval_reason.js',   // record_approval_configs.require_rejection_reason — off by default

  'migrate_indexes.js',                  // perf indexes — run last
];

const here = __dirname;

async function runSqlFile(file) {
  const sql = fs.readFileSync(path.join(here, file), 'utf8');
  await pool.query(sql);
  console.log(`  ✅ ${file}`);
}

function runJsFile(file) {
  // Migration scripts use `process.exit`, so spawn them in their own node
  // process and inherit stdio so the user sees the same output they'd get
  // running each script by hand.
  const res = spawnSync(process.execPath, [path.join(here, file)], {
    stdio: 'inherit',
    cwd: here,
  });
  if (res.status !== 0) {
    throw new Error(`${file} exited with code ${res.status}`);
  }
}

// Tracks which files in ORDER have already completed successfully. Every
// migration is still written to be idempotent on its own (defense in depth),
// but the tracking table means a deploy that fails on file #28 only re-runs
// file #28 on retry instead of re-running #1–27 first. That mattered in
// practice: a UUID-type mistake in migrate_sessions.js aborted mid-deploy,
// and without this table the fix would have re-run every prior migration
// (including slow ALTER TABLEs) before ever reaching the actual fix.
async function ensureTrackingTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
}

async function isApplied(file) {
  const r = await pool.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file]);
  return r.rows.length > 0;
}

async function markApplied(file) {
  await pool.query(
    'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING',
    [file]
  );
}

(async () => {
  console.log('🚀 Nxt-People — running ordered migrations\n');
  const start = Date.now();
  await ensureTrackingTable();

  for (const file of ORDER) {
    const abs = path.join(here, file);
    if (!fs.existsSync(abs)) {
      // Fail loudly. Previously this silently skipped, so an accidentally
      // deleted migration would let the app boot against an incomplete
      // schema and crash later with cryptic FK errors. Better to refuse
      // to migrate at all than to half-migrate.
      console.error(`\n❌ Missing migration file: ${file}`);
      console.error('   This file is listed in ORDER but does not exist on disk.');
      console.error('   Restore it from git history or remove it from migrate.js ORDER intentionally.');
      process.exit(1);
    }
    if (await isApplied(file)) {
      console.log(`  ⏭  ${file} (already applied)`);
      continue;
    }
    try {
      if (file.endsWith('.sql')) {
        await runSqlFile(file);
      } else {
        runJsFile(file);
      }
      await markApplied(file);
    } catch (err) {
      console.error(`\n❌ Aborting on ${file}: ${err.message}`);
      process.exit(1);
    }
  }
  await pool.end();
  console.log(`\n✨ All migrations applied in ${((Date.now() - start) / 1000).toFixed(1)}s`);
  process.exit(0);
})();
