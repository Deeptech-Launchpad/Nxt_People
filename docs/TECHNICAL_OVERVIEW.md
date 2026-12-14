# NXT People — Technical Overview

Internal HR & Attendance Management System for AltiusNXT. Covers employee
records, attendance/leave, payroll, performance, onboarding/offboarding
(including exit interviews), and org administration, with an optional sync
against Zoho People.

## Tech Stack

| Layer | Technology |
|---|---|
| Backend | Node.js 18, Express 4, PostgreSQL (`pg` driver, raw SQL — no ORM) |
| Auth | JWT (access + refresh tokens), bcrypt password hashing, optional TOTP MFA (`otplib`), Google Sign-In |
| Scheduling | `node-cron` (in-process, inside the backend container) |
| Frontend | React 18 + Vite 5, React Router 6, Tailwind CSS, Axios, Recharts, Leaflet (location maps), `react-hot-toast` |
| Realtime | `ws` (WebSocket) for in-app chat |
| Error tracking | Sentry (`@sentry/node`, `@sentry/react`) |
| Email | Nodemailer (SMTP), gated by `EMAIL_DISABLED` |
| Documents | AES-256-GCM at-rest encryption (`DOCUMENT_ENCRYPTION_KEY`), local disk storage under `backend/uploads` (S3 client present but local is the active path) |
| Container runtime | Docker Compose: `db` (postgres:15-alpine), `backend` (node:18-alpine), `frontend` (nginx serving the Vite build) |
| Testing | Jest + Supertest (backend, `backend/tests` + ad hoc `test_*.js` scripts at the backend root), Cypress (frontend e2e) |

## Repository Layout

```
backend/
  app.js            Express app factory — single source of truth for routes/middleware
  server.js         Entry point: starts HTTP server, admin bootstrap, all node-cron jobs
  db.js             pg Pool (singleton, tuned: max 20 / min 2 connections)
  schema.sql        Base tables only (employees, attendance, leaves, shifts, holidays, timesheets, settings, companies, approval_levels)
  migrate.js        Orchestrates schema.sql + ~140 migrate_*.js scripts in dependency order
  migrate_*.js      One additive migration per feature, each idempotent (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / ON CONFLICT)
  routes/           ~100 route modules, one per domain area (see table below)
  middleware/       auth.js (JWT + role/permission guards), audit.js
  utils/            Business logic shared across routes (attendance rules, leave balance/ledger, payroll calc, workflow engine, RBAC, Zoho sync, mailer, etc.)
  inspect_*.js / repair_*.js / test_*.js  Ad hoc one-off diagnostic & data-repair scripts (not part of the running app; run manually against a target DB)
  docker-entrypoint.sh   Runs `node migrate.js` then execs `node server.js` on container start
frontend/
  src/
    App.jsx         Route table (lazy-loaded pages) + top-level providers
    pages/          One file/folder per screen, grouped by domain (attendance/, payroll/, team/, moreservices/, reports/, settings/, leavetracker/, performance/, timetracker/, dashboard/)
    components/     Shared UI (modals, tables, layout chrome) — not page-specific
    context/        React Context providers: AuthContext, AttendanceContext, WeekendRulesContext, FunctionAccessContext, ChatContext
    utils/api.js    Axios instance — attaches JWT, auto-refreshes on 401
docker-compose.yml          Live deployment (used in production on this project)
docker-compose.prod.yml     Alternate/legacy prod compose file — not the one in active use
docs/                       Project documentation (this file + others)
```

## Backend Architecture

### Entry point and process model

`server.js` requires the Express app from `app.js`, confirms the DB connection,
loads the RBAC permission map into memory (`utils/permissions.js`), bootstraps
any `ADMIN_EMAIL`-listed admin accounts, starts the HTTP server, and registers
every `node-cron` job. `app.js` is the single source of truth for route
mounting and middleware — nothing else assembles the Express app.

Process-level safety nets in `server.js`: `unhandledRejection` and
`uncaughtException` handlers log and exit cleanly rather than crashing silently
or hanging; Docker's `restart: unless-stopped` brings the container back up.

### Auth & RBAC

- **`middleware/auth.js`** (`protect`) verifies the JWT, re-reads the
  employee row from the DB on *every request* (so role/status changes take
  effect immediately, not just on next login), and rejects the request if the
  account is soft-deleted, not `active`, or the token predates a
  "logout everywhere" revocation (`tokens_revoked_at`).
- **`utils/roles.js`** is the single source of truth for the 6-role model:
  `admin`, `director`, `hr_admin` (full access), `manager`, `team_incharge`
  (direct-report scope), `team_member` (own data only). It exposes
  `reportsScope()` / `subtreeClause()` SQL-fragment helpers used throughout
  `routes/` to scope queries to what a caller is allowed to see.
- **`utils/permissions.js`** backs a newer, DB-driven permission model
  (custom roles created in the UI inherit permissions from a cloned system
  role) — `roleCan(role, permission)` is consulted by both `roles.js` and
  route-level guards (`GUARD_PERMISSION` map in `middleware/auth.js`), with the
  hard-coded 6-role model as a fallback if the permissions table hasn't loaded
  yet.

### Route modules (`backend/routes/`, ~100 files)

| File | Purpose |
|---|---|
| `auth.js` | Login, token refresh, password reset, MFA, Google sign-in, registration |
| `employees.js`, `employee-records.js`, `employee-info-permissions.js`, `employee-info-settings.js` | Employee master data, field-level visibility config |
| `employee-io.js`, `registrations.js` | Bulk import/export, self-registration/onboarding intake |
| `attendance.js`, `attendance-entry.js`, `attendance-config.js`, `attendance-import-export.js` | Punch records, manual entry, attendance rules config, bulk import/export |
| `regularizations.js` | "Forgot to check in/out" correction requests and approvals |
| `leaves.js`, `leave-types.js`, `leave-config.js` | Leave application, approval, balances, type/policy configuration |
| `comp-off.js`, `on-duty.js`, `wfh.js` | Comp-off, on-duty, work-from-home requests |
| `shifts.js`, `shift-config.js`, `shift-patterns.js`, `shift-groups.js`, `shift-rotation.js`, `shift-change.js`, `roster.js` | Shift definitions, rotation, roster, change requests |
| `holidays.js`, `weekend-rules.js`, `work-calendars.js` | Non-working day configuration |
| `exit.js`, `exit-interview.js` | Offboarding: `exit.js` is the legacy/simple exit-request flow (`exit_requests` table) and is explicitly **off-limits** per team convention; `exit-interview.js` is the full dual-version (v1/v2) exit interview workflow — see dedicated section below |
| `payroll.js`, `payroll-templates.js`, `payroll-increments.js`, `payroll-compliance-settings.js`, `payroll-declaration-windows.js`, `payroll-reports.js`, `pay-periods.js`, `compensation.js`, `encashments.js` | Payroll run, salary templates, increments, tax declarations, compliance reports |
| `performance.js` | Performance review cycles |
| `projects.js`, `tasks.js`, `time-logs.js`, `timesheets.js` | Project/task tracking and time logs |
| `approvals.js`, `approval-rules.js`, `record-approvals.js`, `delegations.js` | Generic multi-level approval engine and delegation of approver duties |
| `workflows.js`, `automation.js` | Configurable workflow/automation rules |
| `team.js` | Manager/team-lead "my reportees" scoped views |
| `documents.js`, `hr-letters.js` | Encrypted employee document storage, generated HR letters |
| `announcements.js`, `feeds.js`, `notifications.js`, `chat.js` | Internal comms |
| `dashboard.js`, `reports.js`, `report-email-config.js`, `report-favorites.js`, `audit.js`, `employee-activity.js`, `employee-insights.js` | Reporting, dashboards, audit trail |
| `org.js`, `org-details.js`, `org-setup.js`, `org-users.js`, `departments.js`, `companies.js` | Org structure/multi-company setup |
| `access-control.js`, `external-access.js`, `external.js`, `api-connections.js` | RBAC admin, external/API integrations |
| `biometric-id-mapping.js` | Maps biometric device IDs to employees (for punch import) |
| `admin-zoho.js` | Admin-triggered Zoho People sync |
| `mfa.js`, `my-apps.js`, `profile.js`, `settings.js`, `travel.js`, `conference.js`, `feedback.js`, `jobs.js`, `manual-attendance.js`, `saved-views.js` | Misc smaller feature areas |

### Database access

No ORM — every route writes raw parameterized SQL via the shared `pg.Pool`
exported from `backend/db.js` (max 20 / min 2 connections, 30s statement
timeout, 5s connection timeout). Multi-statement writes use explicit
`client.query('BEGIN'/'COMMIT'/'ROLLBACK')` transactions via a client checked
out from the pool.

### Migration strategy

`backend/migrate.js` runs `schema.sql` (the original base tables) followed by
~140 `migrate_*.js` scripts in a fixed, dependency-ordered array (`ORDER`).
Every migration is additive and idempotent — `ADD COLUMN IF NOT EXISTS`,
`CREATE TABLE IF NOT EXISTS`, `ON CONFLICT DO NOTHING` — so re-running
`migrate.js` against an already-migrated database is always safe, and it's
what `docker-entrypoint.sh` does automatically on every container start
(`RUN_MIGRATIONS=true` by default). New features get a new `migrate_<name>.js`
file registered at the end of `ORDER`; existing migrations are never edited
after they've shipped.

### Scheduled jobs (`server.js`, `node-cron`)

| Schedule | Job |
|---|---|
| `0 0 1 * *` (monthly) | Leave accrual |
| `5 0 1 1 *` (yearly) | Leave carry-forward / lapse |
| `* * * * *` | In-app task reminders; attendance alerts |
| `30 0 * * *` | Auto-flip Notice Period employees past end date → `resigned` (this is what revokes their login) |
| `15 0 * * *` | Un-pin expired announcements |
| `0 7 * * *` | Holiday reminder emails |
| `30 0 1 * *` | Monthly approval-reminder report drafts |
| `30 2 * * *` | Zoho People employee sync (no-op if `ZOHO_REFRESH_TOKEN` unset) |
| `0 3 * * *` | Regularization reminders |
| `10 0 * * *` | Stale open-day sweep |
| every `WORKFLOW_SWEEP_MINUTES` (15 min) | Generic workflow-engine date sweep; approval-followup sweep; shift-rotation sweep |
| `30 2 * * *` | Document retention purge (destructive — only acts where a retention policy is explicitly set) |
| `0 8 * * *` | Scheduled report emails (opt-in per report); Exit Interview stage reminders/escalations |
| `0 9 27 * *` | Unconditional monthly summary report (all four report types) |
| `30 0 * * *` | Exit Interview "last working day arrived but not completed" HR alert |

All cron timing uses `CRON_TZ`/`DEFAULT_TZ` from `utils/timezone.js`, not the
host's local time — see the IST/UTC note below.

## Database

Base tables (`schema.sql`): `companies`, `settings`, `shifts`, `employees`,
`attendance`, `leaves`, `approval_levels`, `holidays`, `timesheets`. Everything
else was added later via migrations. Grouped by domain:

- **People**: `employees`, `departments`, `companies`, `org_*` config tables.
- **Attendance**: `attendance` (one row per employee per day; `status`,
  `check_in`/`check_out`, `working_hours`, `source`), `attendance_regularizations`,
  shift tables (`shifts`, `shift_patterns`, `shift_groups`, `shift_roster`).
- **Leave**: `leaves` (`leave_type`, `status`, `start_date`/`end_date`,
  `is_half_day`), `leave_types`, leave balance/ledger tables, `comp_offs`,
  `wfh_requests`.
- **Exit Interview** (v1 + v2, see below): `exit_interview_reports`,
  `exit_interview_stage_approvals`, `exit_survey_answer`,
  `exit_handover_signoff`, `exit_handover_project`, `exit_handover_item`,
  `exit_no_dues_item`, `exit_no_dues_template`, `exit_document_requirement`,
  `exit_access_transfer`, `exit_project_summary`, `exit_benefit_closure`.
- **Payroll**: `payroll_*`, `pay_periods`, `salary_templates`, `encashments`.
- **Projects/Time**: `projects`, `project_members`, `tasks`, `time_logs`,
  `timesheets`.
- **Platform**: `notifications`, `announcements`, `audit_log`, `refresh_tokens`,
  `chat_*`, `employee_documents`.

Migration strategy is additive-only (see above) — there is intentionally no
down-migration tooling; rollback is "deploy a new additive migration," not
schema reversal.

## Core Modules

### Attendance & Leave

- **Punch import/classification**: `backend/utils/attendanceImportClassify.js`
  turns raw punch data (biometric import, manual entry, or bulk import) into
  an `attendance` row's `status`. For a check-in with no check-out (and
  similarly in `routes/regularizations.js` for an approved "forgot to check
  out" correction), this path writes `status='present'`/`'late'` with
  `working_hours=0` **without** consulting `classifyDay()` or the day's
  approved leave — see the Gotchas section, this is a real source of
  stale/misleading status values.
- **`utils/attendanceRule.js`**: `classifyDay()` — the canonical "what should
  this day's status be" function (present/late/half-day/on-duty/leave/absent),
  driven by punches + shift + approved leave/WFH/on-duty for that day. Not
  every write path calls it (see above).
- **`utils/attendanceReprocess.js`**: `backfillMissingLeaveDays()` — inserts a
  new `attendance` row for a leave day when none exists yet. Only ever
  `INSERT`s (guarded by `NOT EXISTS`); never corrects an existing wrong-status
  row.
- **Leave application/approval**: `routes/leaves.js` (`GET /leaves` —
  admin/manager view, scoped via `reportsScope()`; `GET /leaves/my` — self
  view), `routes/leave-types.js`, `routes/leave-config.js`,
  `utils/leaveBalance.js`, `utils/leaveLedger.js`, `utils/leaveApproval.js`.
  `leave_type` values in the DB: `casual`, `compoff` (no underscore),
  `permission`, `unpaid` — frontend label maps must match this exact spelling.
- **Team vs self views**: `frontend/src/pages/attendance/MyAttendance.jsx`
  (self) and `frontend/src/pages/moreservices/attendance/OpsUserSpecific.jsx`
  (team/ops, reached via `team/ReporteeAttendance.jsx`) both render through
  the **same shared component module**,
  `frontend/src/pages/attendance/attendanceViews.jsx`
  (`AttendanceTimelineList`, `AttendanceListTable`, `AttendanceCalendarMonth`,
  `DayDetailPanel`, `StatusPill`) — a day's shape carries the raw `record`
  (attendance row) plus caller-supplied `leave`/`permission`/`halfDayLeave`
  fields and `off` (holiday/weekend). See Gotchas for how leave-vs-absence
  display is gated.

### Exit Interview Workflow (`backend/routes/exit-interview.js`, `frontend/src/pages/moreservices/employeeinfo/ExitInterviewModal.jsx`)

Dual-version, selected per report by `exit_interview_reports.workflow_version`
(`SMALLINT`, default `1`):

- **v1 — 6 stages** (`hr_initiation`, `employee_interview`,
  `reporting_authority`, `handover`, `no_dues`, `final_hr_approval`): the
  original workflow. Frozen — no longer used for new reports, but still fully
  live for any report created before the v2 rollout.
- **v2 — 8 stages** (`hr_initiation_v2`, `employee_exit_interview_v2`,
  `tl_review`, `taking_over_associate`, `reporting_authority_review_v2`,
  `handover_v2`, `hr_approval`, `division_head_final`): the current workflow
  for all new exits, built per UAT feedback — adds a dedicated TL Review
  stage and a standalone Taking-Over Associate stage, moves Handover
  ownership to HR/IT Support, moves HR Verification to a final HR Approval
  stage, and adds a read-only Division Head final-approval stage.

Every v1 report keeps working through the original 6-key logic untouched; v2
introduces entirely new stage-key strings rather than reusing v1 keys
specifically so no existing v1 `if`/`else if` branch in the route file has to
be touched or version-guarded — see the Gotchas section.

### Payroll, Performance, Projects

`routes/payroll*.js` + `utils/payroll-calc.js` handle salary templates, pay
runs, tax declarations/slabs, compliance reports, loans/adjustments, and
increments. `routes/performance.js` handles review cycles. `routes/projects.js`
/ `tasks.js` / `time-logs.js` / `timesheets.js` handle project and time
tracking, surfaced in `frontend/src/pages/Projects.jsx`,
`TeamProjects.jsx`, `Timesheets.jsx`.

### Other modules

Onboarding (`routes/registrations.js`, `OnboardingForm.jsx` — token-based
self-registration), documents (`routes/documents.js`, AES-256-GCM encrypted
at rest), notifications/announcements/chat (`notifications.js`,
`announcements.js`, `chat.js` + `ws-chat.js` WebSocket server), and an
optional Zoho People sync (`utils/zoho.js`, `routes/admin-zoho.js`, nightly
cron) used to import historical attendance/leave/employee data from Zoho.

## Frontend Architecture

- **Routing**: `App.jsx` defines all routes with `react-router-dom`, every
  page lazy-loaded via `React.lazy`. Pages are organized under `src/pages/`
  by domain, mirroring the backend route grouping (`attendance/`, `payroll/`,
  `team/`, `moreservices/`, `reports/`, `settings/`, `leavetracker/`,
  `performance/`, `timetracker/`, `dashboard/`).
- **State/auth**: `context/AuthContext.jsx` holds the logged-in user, backed
  by `GET /auth/me`; `context/AttendanceContext.jsx`,
  `WeekendRulesContext.jsx`, `FunctionAccessContext.jsx`, `ChatContext.jsx`
  provide other cross-cutting state.
- **API client**: `utils/api.js` — a single Axios instance (`baseURL: '/api'`)
  with request/response interceptors: attaches the JWT from
  `localStorage['nxt_token']` on every request, and auto-refreshes on a 401
  (queuing concurrent requests during the refresh) except for the login
  endpoint itself or when already on `/login`.
- **Shared view components**: large pages (notably the attendance
  Timeline/List/Calendar views, and the Exit Interview stage stepper) are
  built as one shared component consumed by multiple route-level pages
  (self-view vs. team/ops-view), rather than duplicated per page — see
  Gotchas for why this matters when fixing a display bug.
- **Build**: `npm run build` in `frontend/` runs
  `check_free_identifiers.cjs` → `build_cover_manifest.cjs` → `vite build`.
  Styling is Tailwind CSS.

## Deployment & Operations

**Compose topology** (`docker-compose.yml`, the file in active use — not
`docker-compose.prod.yml`):

- `db`: `postgres:15-alpine`, no host port binding (reachable only from
  `backend` over the Docker network), schema.sql mounted as the init script,
  healthcheck via `pg_isready`.
- `backend`: built from `backend/Dockerfile` (multi-stage: separate
  `deps`/`runtime` stages so dev dependencies like Jest never ship), runs as
  the unprivileged `node` user, published on host port `5000`. On container
  start, `docker-entrypoint.sh` runs `node migrate.js` (unless
  `RUN_MIGRATIONS=false`) then execs `node server.js`. No explicit `TZ` is
  set — the `node:18-alpine` base image defaults to **UTC**.
- `frontend`: built from `frontend/Dockerfile`, serves the Vite production
  build, bound to `127.0.0.1:3006` only (a host nginx reverse-proxy sits in
  front of it publicly).

**Key environment variables** (root `.env`, consumed via `${VAR}` in
`docker-compose.yml`): `DB_PASSWORD`, `JWT_SECRET`, `DOCUMENT_ENCRYPTION_KEY`
(required for any document upload/open to work), `CORS_ORIGIN`,
`FRONTEND_URL`, `EMAIL_HOST`/`EMAIL_USER`/`EMAIL_PASS` (and `EMAIL_DISABLED`,
read directly by the backend — kept `true` in test/staging to suppress real
sends), `GOOGLE_CLIENT_ID`/`GOOGLE_ALLOWED_DOMAINS`, and the five
`ZOHO_*` sync variables.

**Deploy flow** for a change already merged to `main`:

```bash
git pull --ff-only origin main
docker compose -f docker-compose.yml --env-file .env up -d --build
```

Migrations run automatically as part of the `backend` container's
entrypoint — no separate migration step is needed unless `RUN_MIGRATIONS` has
been explicitly disabled.

## Key Technical Patterns & Gotchas

**Dual-version feature rollout pattern.** When a workflow needs breaking
changes while an old version is still live in production (as with Exit
Interview v1 → v2), the established pattern is: add a `*_version` column
defaulting to the old version, mint entirely new, non-overlapping key strings
for the new version rather than reusing/overloading old ones, and add purely
new branches (`if (version === 2) ...`) alongside — never inside — existing
branches. This keeps every change for the new version provably zero-risk to
the old version, at the cost of some duplication between the two code paths.

**Attendance display must be gated on real punches, not `attendance.status`.**
`status` is not reliable ground truth: bulk-import classification
(`attendanceImportClassify.js`) and "forgot to check out" regularization
approval (`regularizations.js`) can both write `status='present'`/`'late'`
with `working_hours=0` and no actual check-in, without ever consulting
`classifyDay()` or the day's approved leave. Any UI logic that decides
"show the leave label" vs. "show Absent" vs. "show the normal status pill"
should check for a real punch (`record.checkIn` / `record.sessions.length`)
rather than trusting the status string — otherwise an approved leave day can
render as a blank/wrong status for some employees while working correctly
for others, depending on which code path happened to write that day's row.

**UTC vs. IST.** Live Docker containers (`node:18-alpine`, no `TZ` override)
run in UTC. A developer's local Windows machine typically defaults to IST
(UTC+5:30). Node's `pg` driver returns `DATE` columns as JS `Date` objects
constructed in the process's local timezone, so an ad hoc diagnostic script
run without `TZ=UTC` on an IST machine will print dates shifted one day
earlier than what the live server (and the database) actually holds. Always
prefix one-off diagnostic Node scripts with `TZ=UTC` when cross-checking
against data that a live/UTC server wrote, and start local dev servers with
`TZ=UTC` set when trying to reproduce a live-only date/time bug.

**No ORM, no down-migrations.** All schema changes are additive, idempotent
`migrate_*.js` scripts run in a fixed order by `migrate.js`. There is no
tooling for reverting a migration — a mistake is fixed by shipping another
additive migration, not by rolling back.
