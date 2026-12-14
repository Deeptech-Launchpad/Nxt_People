# NXT People — Technical Design Document

## 1. Document Control & Metadata

| Field | Value |
|---|---|
| Project / Application Name | NXT People |
| Document Version | v1.0 |
| Author(s) | `[TBD - Needs Input]` |
| Last Updated | 2026-12-10 (re-audited — see Section 12 for what changed) |
| Status | Draft |
| Target Audience | Engineering, QA, DevOps, Security, Product |

This document describes the system as implemented in the `Nxt_People-release-port`
worktree (branch `release/exit-interview-and-leave-fix`, tracking `origin/main`)
as of the date above. It was produced by reading the actual backend/frontend
source, `schema.sql`, the `migrate_*.js` migration scripts, and CI config —
not from a spec. Where the code does not determine an answer (e.g. hosting
provider, SLA targets, who authored a given decision), the field is marked
`[TBD - Needs Input]` and listed again in Section 12.

## 2. Executive Summary & System Overview

NXT People is AltiusNXT's internal HR and workforce-management system. It is
a single multi-tenant-by-company (not multi-tenant-by-database) web
application covering the employee lifecycle end to end: onboarding/self
-registration, daily attendance and leave, shift and roster management,
payroll (salary templates, pay runs, tax declarations, compliance reports),
performance review cycles, project/timesheet tracking, internal
communication (announcements, chat, notifications), and offboarding
(resignation through a staged **Exit Interview** workflow). It also supports
an optional one-way nightly sync from **Zoho People** to backfill historical
attendance/leave/employee data.

**Primary personas** (driven directly by the 6-role model in
`backend/utils/roles.js`):

- **Team Member** — the default role; sees and acts on their own data only (attendance, leave requests, payslips, their own Exit Interview as the exiting employee).
- **Team Incharge / Manager** — team-member privileges plus approval and visibility over their direct reports (and, in "All" scope views, their full reporting subtree).
- **HR Admin** — full, org-wide access; the primary administrator of leave policy, payroll, onboarding, and the Exit Interview workflow.
- **Director / Admin** — full, org-wide access, functionally equivalent to HR Admin for data visibility (`FULL_ACCESS` in `roles.js`).
- Custom roles can also be created in the UI by cloning one of the above and adjusting individual permissions (see Section 7) — the system is not strictly limited to six static roles at the permission-check level, even though `ROLES` in `roles.js` names six.

**In scope for this document:** the application as it exists in the
repository today (backend Express API, React/Vite frontend, PostgreSQL
schema, Docker Compose deployment, Zoho sync, CI pipeline).

**Out of scope:** any planned-but-unbuilt feature, the legacy/simple
`exit.js` exit-request flow (explicitly frozen and off-limits per team
convention — see Section 3), and infrastructure outside the repository —
hosting provider and network/firewall layout remain `[TBD - Needs Input]`
(genuinely outside this repo). **Backup storage target is no longer TBD:
`[RESOLVED]`** it's Amazon S3 (or an S3-compatible endpoint if
`BACKUP_S3_ENDPOINT` is set) via the nightly job in `backend/utils/backup.js`
— see Section 5.3/9. The specific bucket name on the live server wasn't
checked in this pass, but the mechanism itself is now confirmed from code,
not a mystery.

## 3. System Architecture

### 3.1 Architectural pattern

**Modular monolith.** A single Express application (`backend/app.js`) and a
single PostgreSQL database serve the entire system; there is no service
decomposition, message broker, or separate datastore per domain. Modularity
is at the file level: ~100 route files under `backend/routes/`, one (or a
small family) per domain area, all mounted by the same `app.js`, all sharing
one connection pool (`backend/db.js`). The frontend is a single React SPA
(`frontend/`) served as a static build behind nginx.

### 3.2 High-level architecture diagram

```mermaid
flowchart TB
    subgraph Client
        Browser[Browser — React 18 + Vite SPA]
    end

    subgraph EdgeTier["Edge — host nginx + Let's Encrypt/certbot TLS (confirmed operationally; cloud provider/VM specs [TBD - Needs Input])"]
        NGINXHost["Host nginx reverse proxy\n(binds public port, routes to frontend/backend containers)"]
    end

    subgraph DockerHost["Docker Compose host"]
        FE["frontend container\nnginx serving Vite build\n127.0.0.1:3006"]
        BE["backend container\nNode 18 / Express 4\nhost port 5000"]
        DB[("db container\npostgres:15-alpine\nno host port binding")]
    end

    subgraph External["External services"]
        SMTP["SMTP provider\n(Nodemailer, gated by EMAIL_DISABLED)"]
        Zoho["Zoho People API\n(nightly sync, optional — no-op if ZOHO_REFRESH_TOKEN unset)"]
        Sentry["Sentry\n(error tracking, backend + frontend)"]
        Google["Google OAuth\n(Sign-In)"]
    end

    Browser -->|HTTPS| NGINXHost
    NGINXHost --> FE
    Browser -->|"/api/* (JWT bearer)"| NGINXHost
    NGINXHost --> BE
    Browser <-.->|WebSocket, chat| BE
    BE <-->|"pg.Pool (max 20 / min 2)"| DB
    BE --> SMTP
    BE <--> Zoho
    BE --> Sentry
    FE --> Sentry
    BE --> Google
```

### 3.3 Component breakdown

| Component | Responsibility |
|---|---|
| `backend/app.js` | Express app factory; the single place all middleware and ~100 route modules are mounted. |
| `backend/server.js` | Process entry point: verifies DB connectivity, loads the RBAC permission map into memory, bootstraps `ADMIN_EMAIL`-listed accounts, starts the HTTP server, registers every `node-cron` job, installs `unhandledRejection`/`uncaughtException` handlers. |
| `backend/db.js` | Singleton `pg.Pool` (max 20 / min 2 connections, 30s statement timeout, 5s connection timeout) — the only way any route talks to Postgres. |
| `backend/migrate.js` + `migrate_*.js` | Schema lifecycle: runs `schema.sql` then ~140 additive, idempotent migration scripts in a fixed order, on every container start. |
| `backend/middleware/auth.js` | JWT verification (`protect`), per-request fresh role/status lookup, logout-everywhere revocation check, and the `authorize()`/`requires()` permission guards. |
| `backend/utils/roles.js` + `backend/utils/permissions.js` | RBAC: the 6-role model and the DB-backed permission map that custom roles resolve against. |
| `backend/utils/attendanceRule.js`, `attendanceImportClassify.js`, `attendanceReprocess.js` | Attendance classification engine and punch-import/backfill logic. |
| `backend/routes/exit-interview.js` | The dual-version (v1/v2) Exit Interview approval workflow — the system's most complex multi-stage workflow; see Section 6.3. |
| `frontend/src/App.jsx` | Client-side route table (lazy-loaded pages) and top-level context providers. |
| `frontend/src/utils/api.js` | Single Axios instance: attaches the JWT, auto-refreshes on 401. |
| `backend/utils/zoho.js` + `routes/admin-zoho.js` | One-way nightly import from Zoho People (employees/attendance/leave), no-op without credentials. |
| `backend/middleware/audit.js` | Wraps `res.json()` to fire-and-forget log every successful mutation to `audit_log`. |

## 4. Technology Stack

| Layer | Technology / Framework | Version | Purpose / Notes |
|---|---|---|---|
| Backend runtime | Node.js | 18 (`node:18-alpine` base image) | — |
| Backend framework | Express | 4 | Single app instance, raw route handlers, no framework-level ORM layer |
| Database | PostgreSQL | 15 (`postgres:15-alpine`) | Accessed via the `pg` driver with hand-written parameterized SQL — no ORM/query builder |
| Auth | `jsonwebtoken`, `bcryptjs`, `otplib`, Google OAuth | **`[RESOLVED]`** `jsonwebtoken@^9.0.2`, `bcryptjs@^2.4.3` (the package is `bcryptjs`, not `bcrypt` — correcting this doc's earlier wording), `otplib@^12.0.1`, `express-rate-limit@^8.4.1` (see Section 9 — this doc previously said rate limiting wasn't found; it is, extensively) | Access + refresh JWTs, bcrypt-compatible password hashing, optional TOTP MFA, Google Sign-In |
| Scheduling | `node-cron` | **`[RESOLVED]`** `^4.2.1` | In-process cron, runs inside the backend container only (no separate worker) |
| Realtime | `ws` | **`[RESOLVED]`** `^8.20.1` | WebSocket server for in-app chat (`ws-chat.js`) |
| Error tracking | Sentry (`@sentry/node`, `@sentry/react`) | **`[RESOLVED]`** `^8.45.0` (both packages, same version) | Backend and frontend, optional (active only if DSN env var set) |
| Email | Nodemailer (SMTP) | **`[RESOLVED]`** `^8.0.5` | Gated by `EMAIL_DISABLED` env var |
| Document storage | Local disk (`backend/uploads`) with AES-256-GCM at-rest encryption when `DOCUMENT_ENCRYPTION_KEY` is set | n/a | **`[CORRECTED]`** The S3 client in dependencies (`@aws-sdk/client-s3`) is **not** an alternate document-storage path at all — it is used exclusively by the nightly backup job (`backend/utils/backup.js`); live document reads/writes always go to local disk. See Section 8's S3 row and Section 9's backup finding. |
| Frontend framework | React | 18 | — |
| Frontend build | Vite | 5 | `npm run build` → `check_free_identifiers.cjs` → `build_cover_manifest.cjs` → `vite build` |
| Frontend routing | React Router | 6 | Lazy-loaded route table in `App.jsx` |
| Styling | Tailwind CSS | **`[RESOLVED]`** `^3.3.6` | — |
| Frontend HTTP | Axios | **`[RESOLVED]`** `^1.6.2` | Single instance in `utils/api.js` |
| Charts / maps | Recharts, Leaflet | **`[RESOLVED]`** Recharts `^2.10.1`, Leaflet `^1.9.4` | Leaflet used for punch-location maps |
| Caching / Queue | None found in the codebase | n/a | No Redis, no message broker, no in-memory cache layer identified — see Section 9 |
| Infrastructure / Hosting | Docker Compose on a single host; host nginx reverse proxy in front of the `frontend` container | `[TBD - Needs Input: cloud provider / VM specs / region]` — genuinely external to this repo; **partially resolved operationally** (not from the repo, but confirmed directly during this engagement): the host nginx terminates TLS via Let's Encrypt/certbot and reverse-proxies to `127.0.0.1:3006`. Cloud provider, VM sizing, and region remain unknown. | — |
| Backend testing | Jest + Supertest | **`[RESOLVED]`** Jest `^29.7.0`, Supertest `^6.3.4` | `backend/tests/` (4 suites found: auth, attendance, leaves, external-attendance) + ad hoc `test_*.js`/`inspect_*.js`/`repair_*.js` scripts at the backend root (manual diagnostic/repair tools, not part of CI) |
| Frontend testing | Cypress | **`[RESOLVED]`** `^15.14.2`. `frontend/cypress.config.js` and a real, non-stub spec (`frontend/cypress/e2e/nxt-people-e2e.cy.js`) both exist and are runnable locally — confirmed present, not just referenced. **Confirmed NOT wired into CI**: `.github/workflows/ci.yml`'s frontend job runs only `npm run build`, no `cypress run` step and no separate Cypress workflow file exists in the repo. | |
| CI | GitHub Actions (`.github/workflows/ci.yml`) | n/a | See Section 10 |

## 5. Data Model & Database Design

No ORM is used anywhere in the backend; all access is raw parameterized SQL
against a single PostgreSQL database. The base schema (`backend/schema.sql`)
defines 9 tables; everything else — roughly 140 migrations' worth — was
added later via additive, idempotent `migrate_*.js` scripts orchestrated by
`backend/migrate.js`.

### 5.1 Entity-Relationship Diagram (core tables)

The diagram below covers the tables confirmed by direct inspection of
`schema.sql` and the migrations named in Section 5.2. It is representative
of the core HR/attendance/exit-interview domain, not an exhaustive map of
all ~150 tables in the database — payroll, projects, and platform tables
are summarized narratively in Section 5.3 rather than diagrammed in full,
since their exact column sets were not individually re-verified for this
document.

```mermaid
erDiagram
    COMPANIES ||--o{ EMPLOYEES : employs
    SHIFTS ||--o{ EMPLOYEES : "assigned to"
    EMPLOYEES ||--o{ EMPLOYEES : "reports to (manager_id / reporting_manager_id / approving_authority_id)"
    EMPLOYEES ||--o{ ATTENDANCE : "has"
    EMPLOYEES ||--o{ LEAVES : "requests"
    EMPLOYEES ||--o{ TIMESHEETS : "logs"
    EMPLOYEES ||--o{ APPROVAL_LEVELS : "approves (approver_id)"
    EMPLOYEES ||--o{ EXIT_INTERVIEW_REPORTS : "is subject of"
    EXIT_INTERVIEW_REPORTS ||--o{ EXIT_INTERVIEW_STAGE_APPROVALS : "has stages"
    EXIT_INTERVIEW_REPORTS ||--o{ EXIT_SURVEY_ANSWER : "has"
    EXIT_INTERVIEW_REPORTS ||--o{ EXIT_HANDOVER_ITEM : "has"
    EXIT_INTERVIEW_REPORTS ||--o{ EXIT_NO_DUES_ITEM : "has"
    EXIT_INTERVIEW_REPORTS ||--o{ EXIT_ACCESS_TRANSFER : "has"
    EXIT_INTERVIEW_REPORTS ||--o{ EXIT_PROJECT_SUMMARY : "has (v2 only)"
    EXIT_INTERVIEW_REPORTS ||--o{ EXIT_BENEFIT_CLOSURE : "has (v2 only)"
    EXIT_INTERVIEW_REPORTS ||--o{ EXIT_DOCUMENT_REQUIREMENT : "has"
    EXIT_INTERVIEW_REPORTS ||--o{ EXIT_HANDOVER_SIGNOFF : "has (v1 only)"
    EXIT_INTERVIEW_REPORTS ||--o{ EXIT_HANDOVER_PROJECT : "has (v1 only)"

    EMPLOYEES {
        uuid id PK
        varchar employee_id UK
        varchar first_name
        varchar last_name
        varchar email UK
        varchar password "bcrypt hash"
        varchar role
        varchar department
        varchar designation
        uuid shift_id FK
        uuid manager_id FK
        uuid reporting_manager_id FK
        uuid approving_authority_id FK
        varchar status "active | resigned | ..."
        timestamptz deleted_at "soft-delete tombstone"
        timestamptz tokens_revoked_at "logout-everywhere marker"
        varchar aadhaar_number "PII — see Sec 7.3"
        varchar pan_number "PII"
        varchar passport_number "PII"
        varchar bank_account "PII"
        varchar bank_ifsc "PII"
        varchar bank_name "PII"
    }

    ATTENDANCE {
        uuid id PK
        uuid employee_id FK
        date date
        timestamp check_in
        timestamp check_out
        numeric working_hours
        varchar status "present | late | absent | half_day | on_duty | leave"
        integer late_minutes
    }

    LEAVES {
        uuid id PK
        uuid employee_id FK
        varchar leave_type "casual | compoff | permission | unpaid"
        date start_date
        date end_date
        numeric total_days
        varchar status "pending | approved | rejected"
        boolean is_half_day
        varchar half_day_type
    }

    APPROVAL_LEVELS {
        uuid id PK
        varchar request_type "leave | regularization | ..."
        uuid request_id "polymorphic, no FK"
        int level "1..3"
        uuid approver_id FK
        varchar status
    }

    EXIT_INTERVIEW_REPORTS {
        uuid id PK
        uuid employee_id FK
        smallint workflow_version "1 (legacy) | 2 (current)"
        uuid tl_id FK "v2 only"
        uuid taking_over_associate_id FK "v2 only"
        uuid division_head_id FK
        varchar overall_status
        date final_relieving_date
    }

    EXIT_INTERVIEW_STAGE_APPROVALS {
        uuid id PK
        uuid report_id FK
        varchar stage_key "6 v1 keys or 8 v2 keys, non-overlapping"
        varchar status "locked | pending | approved | rejected"
        uuid assigned_approver_id FK
    }
```

### 5.2 Core tables by domain (from `schema.sql` + migrations)

| Domain | Tables | Source |
|---|---|---|
| Org / People | `companies`, `settings`, `employees`, `departments`, `org_*` config tables | `schema.sql` + later migrations |
| Attendance | `attendance`, `attendance_regularizations`, `shifts`, `shift_patterns`, `shift_groups`, `shift_roster` | `schema.sql` + migrations |
| Leave | `leaves`, `leave_types`, leave balance/ledger tables, `comp_offs`, `wfh_requests` | `schema.sql` + migrations |
| Approvals (generic) | `approval_levels` (polymorphic 3-level chain shared by leave/regularization/etc.) | `schema.sql` |
| Exit Interview | `exit_interview_reports`, `exit_interview_stage_approvals`, `exit_survey_answer`, `exit_handover_signoff` (v1), `exit_handover_project` (v1), `exit_handover_item`, `exit_no_dues_item`, `exit_no_dues_template`, `exit_document_requirement`, `exit_access_transfer`, `exit_project_summary` (v2), `exit_benefit_closure` (v2) | Confirmed live in `backend/routes/exit-interview.js` |
| Payroll | `salary_templates`, `salary_template_components`, `salary_structures` (`ctc_annual NUMERIC(14,2)`, versioned by `effective_from`), `pay_periods`, `encashments`, plus other `payroll_*` tables | `migrate_payroll_v2.js`, `migrate_payroll_zoho_parity.js` |
| Projects / Time | `projects`, `project_members`, `tasks`, `time_logs`, `timesheets` | `schema.sql` (`timesheets`) + migrations |
| Platform | `notifications`, `announcements`, `audit_log`, `refresh_tokens`, `chat_*`, `employee_documents` | Migrations; `audit_log` schema confirmed via `middleware/audit.js` insert statement: `actor_id, actor_email, actor_role, action, resource, resource_id, changes, ip_address, user_agent` |

Indexing observed directly in `schema.sql`: `idx_apl_request` and
`idx_apl_approver` on `approval_levels`; `UNIQUE(employee_id, date)` on
`attendance`; `UNIQUE(request_type, request_id, level)` on `approval_levels`.
A full index inventory across all ~140 migrations was not performed for
this document — `[TBD - Needs Input]` if a complete index audit is required.

### 5.3 Data retention & archival policy

- **Employees**: soft-delete only. `employees.deleted_at` is the
  authoritative tombstone (`middleware/auth.js` checks it ahead of `status`);
  a "deleted" employee's row, and everything that cascades from it
  (attendance, leaves, documents, etc.), is kept intact for audit rather than
  removed.
- **Attendance/leaves**: `ON DELETE CASCADE` from `employees` — if an
  employee row were ever hard-deleted (not the normal path, which is
  soft-delete), their attendance and leave rows would be deleted with it.
  In normal operation this never fires because employees are soft-deleted.
- **Documents**: **`[CORRECTED]`** this document previously described a
  "Document retention purge" cron. Re-checked directly against
  `backend/server.js`: the only matching job is actually the **"Recycle bin
  retention"** cron (`30 2 * * *`), and it purges soft-deleted **employee
  records** (`employees` rows where `deleted_at` is set), not documents or
  folders. It reads `organization_policy_config.recycleBin.retentionMonths`
  from Organization → Policy and hard-deletes employees soft-deleted longer
  ago than that many months — but **only once that preference has been
  explicitly set**; left unset, the job runs every night and purges nothing
  (per the code's own comment: "an unset preference purges nothing at all
  rather than falling back to a default nobody chose"). No separate,
  document-specific retention/purge job was found anywhere in the backend.
- **No down-migrations**: the migration strategy is additive-only; there is
  no tooling to revert a schema change. A mistake is corrected by shipping
  a further additive migration.
- **Database backup cadence/target**: **`[CORRECTED]`** this document
  previously said no backup automation exists in the repository — that's
  wrong. `backend/utils/backup.js` + a `cron.schedule('0 3 * * *', ...)`
  registration in `server.js` run a real nightly job (03:00 in `CRON_TZ`,
  observed as `Asia/Kolkata` on this server) that `pg_dump`-and-gzips the
  whole database **and** tars the entire `backend/uploads/` tree (documents
  are archived still AES-256-GCM-encrypted, never decrypted in transit),
  uploads both to S3 under `backups/<date>/`, and prunes anything older than
  `BACKUP_RETENTION_DAYS` (default 30). The job deliberately **throws (and
  logs an ERROR) instead of silently skipping** if any of
  `BACKUP_S3_BUCKET`/`BACKUP_S3_REGION`/`BACKUP_S3_ACCESS_KEY_ID`/`BACKUP_S3_SECRET_ACCESS_KEY`
  is unset — per the code's own comment, this was built in direct response
  to an ISO 27001 review finding that `docs/backup.md` (a proposed runbook
  in this same repo) existed but nothing ever actually ran it. **Still
  open**: whether those 4 `BACKUP_S3_*` variables are actually populated in
  the live server's `backend/.env` was not checked in this pass (they were
  blank in `backend/.env.example`, the template, which proves nothing about
  the real file) — that's a one-line check on the server, not a code
  question.

## 6. API Specifications & Workflows

### 6.1 API style & standards

- **Style**: REST-ish JSON over HTTP, mounted under `/api/*` (the frontend's
  Axios `baseURL`). No GraphQL, no gRPC.
- **Versioning**: no URL-level API versioning (no `/v1/`, `/v2/` prefix).
  Where a feature needed a breaking change while an old version stayed live
  (Exit Interview), the dual-version pattern lives in request/response
  *payload shape* (`workflow_version` field) and in stage-key strings, not in
  the URL — see Section 6.3.
- **Pagination**: `[TBD - Needs Input: not uniformly verified across all
  ~100 route files — some list endpoints were observed to return unpaginated
  result sets]`.
- **Standard response envelope**: observed convention is
  `{ success: boolean, message?: string, data?: ... }` (seen in both
  `middleware/auth.js` error responses and `middleware/audit.js`'s read of
  `data?.data`), though not every route was individually confirmed to follow
  it — `[TBD - Needs Input: confirm no route deviates from this envelope]`.
- **Auth transport**: `Authorization: Bearer <JWT>` header; JWT carries
  `{ id }` (employee UUID) plus standard claims (`iat`, expiry). Access
  token lifetime is short (middleware comment references a 15-minute
  access token); refresh is handled by the frontend's Axios interceptor on
  a 401.

### 6.2 Key endpoints (representative, not exhaustive)

| Method | Endpoint | Description | Auth / Role Required | Request Summary | Response Summary |
|---|---|---|---|---|---|
| POST | `/api/auth/login` | Email/password login, issues access + refresh JWT | None (public) | `{ email, password }` | `{ success, token, refreshToken, user }` or MFA challenge |
| POST | `/api/auth/refresh` | Exchange a valid refresh token for a new access token | Refresh token (body/cookie) | `{ refreshToken }` | `{ success, token }` |
| GET | `/api/auth/me` | Current user profile (backs `AuthContext`) | `protect` | — | `{ success, data: employee }` |
| GET | `/api/attendance` | List attendance records, scoped by role | `protect` (+ `reportsScope()` filtering for non-full-access roles) | Query: date range, employee filter | `{ success, data: [...] }` |
| GET | `/api/leaves` | Admin/manager leave list, scoped via `reportsScope()` | `protect`, approver-scoped | Query: `employeeId`, date range | `{ success, data: [...] }` |
| GET | `/api/leaves/my` | Self leave list | `protect` (self only) | — | `{ success, data: [...] }` |
| POST | `/api/leaves` | Submit a leave request | `protect` | `{ leaveType, startDate, endDate, reason, isHalfDay?, halfDayType? }` | Created leave row |
| POST | `/api/regularizations` | Submit a "forgot to punch" correction | `protect` | `{ date, checkIn?, checkOut?, reason }` | Created regularization row |
| GET | `/api/team/reportees` | Manager/team-incharge "my team" scoped list | `authorize('admin','director','hr_admin','manager')`-class guard | Query: `scope=direct\|all` | `{ success, data: [...] }` |
| GET | `/api/exit-interview/by-employee/:employeeId` | Fetch (or detect none exists for) an employee's Exit Interview report | `protect` | — | `{ success, data: report \| null }` |
| POST | `/api/exit-interview/` | Create a new Exit Interview report (always v2 for new reports) | HR/HR-Head only (`requireHrOrHrHead`) | `{ employeeId, divisionHeadId, tlId, reportingAuthorityId, ... }` | Created report + seeded stage rows |
| PATCH | `/api/exit-interview/:reportId/stage/:stageKey` | Write a stage's fields (validated per-stage, per-version) | Per-stage authorization (HR, or the stage's assigned approver, e.g. TL/Reporting Authority/IT Support) | Stage-specific fields | Updated report |
| POST | `/api/exit-interview/:reportId/stage/:stageKey/approve` | Approve a stage, unlock dependents, run final-gate check | Per-stage authorization | — | Updated report + unlocked stage(s) |
| POST | `/api/exit-interview/:reportId/stage/:stageKey/reject` | Reject a stage, return it (or a predecessor) to pending | HR-only for some stages (`HR_ONLY_REJECT_STAGES_V2`), otherwise per-stage authorization | `{ reason }` | Updated report |
| GET | `/api/exit-interview/my-pending-tasks` | "My approvals" task list across both v1 and v2 reports | `protect` | — | `{ success, data: [...] }` |
| GET | `/api/exit-interview/:reportId/final-summary` | Read-only composed summary for the v2 Division Head stage | `protect` | — | `{ success, data: {...} }` |
| GET | `/api/documents` / POST `/api/documents` | List / upload employee documents (AES-256-GCM encrypted at rest when configured) | `protect`, role-dependent per document type | Multipart upload | `{ success, data: document }` |
| GET | `/api/audit` (via `routes/audit.js`) | Query the audit trail | HR/Admin-class guard | Query: actor/resource/date filters | `{ success, data: [...] }` |

A full endpoint-by-endpoint table across all ~100 route files was not
produced for this document — the set above is representative of the
authentication, attendance/leave, team-scoping, and exit-interview surface
areas, which are also the areas with the deepest RBAC and workflow logic.
`[TBD - Needs Input]` if a complete OpenAPI/Swagger-style spec is required;
none currently exists in the repository.

### 6.3 Core sequence flows

**Login (JWT + refresh + optional MFA/Google Sign-In):**

```mermaid
sequenceDiagram
    actor U as User
    participant FE as Frontend (Axios)
    participant BE as Backend (/api/auth)
    participant DB as PostgreSQL

    U->>FE: Enter email + password
    FE->>BE: POST /auth/login {email, password}
    BE->>DB: SELECT employee by email
    DB-->>BE: employee row (incl. bcrypt hash, mfa flags)
    BE->>BE: bcrypt.compare(password, hash)
    alt MFA required for this role/user
        BE-->>FE: 200 {mfaRequired: true, tempToken}
        U->>FE: Enter TOTP code
        FE->>BE: POST /auth/mfa/verify {tempToken, code}
        BE->>BE: otplib verify
    end
    BE->>BE: sign access JWT (short-lived) + refresh JWT
    BE-->>FE: 200 {token, refreshToken, user}
    FE->>FE: localStorage.setItem('nxt_token', token)

    note over FE,BE: Later, any API call
    FE->>BE: GET /api/... (Authorization: Bearer token)
    BE->>BE: jwt.verify
    BE->>DB: re-fetch employee by id (role/status fresh every request)
    alt deleted_at set, or status != active, or iat < tokens_revoked_at
        BE-->>FE: 401
        FE->>BE: POST /auth/refresh {refreshToken}
        BE-->>FE: 200 {token} (new access token)
        FE->>BE: retry original request
    else valid
        BE-->>FE: 200 {data}
    end
```

Google Sign-In follows the same shape but exchanges a Google ID token for
the application's own JWT pair instead of a password. **`[RESOLVED]`**
Confirmed from `routes/auth.js` and its own code comment: this is the
**client-side Google Identity Services ID-token flow, not a server-side
OAuth redirect/authorization-code flow**. The browser obtains a Google ID
token directly from Google Identity Services and POSTs it to
`POST /api/auth/google` (rate-limited 20/15min per IP). The backend verifies
the token's signature, audience, and issuer against Google's own keys via
`utils/google-auth.js`'s `verifyGoogleIdToken()`, requires a verified email
on a domain in `GOOGLE_ALLOWED_DOMAINS`, then mints the app's normal JWT
pair. Returns `503` if `GOOGLE_CLIENT_ID` isn't configured, `401` if the
token fails verification, `403` if the email isn't verified or not on an
allowed domain.

**Employee onboarding (self-registration):**

```mermaid
sequenceDiagram
    actor HR as HR Admin
    actor E as New Employee
    participant FE as Frontend
    participant BE as Backend (/api/registrations)
    participant DB as PostgreSQL

    HR->>BE: POST /registrations/invite {email, role, department, ...}
    BE->>DB: INSERT employees (status='pending', registration_status, has_accepted=false)
    BE->>BE: generate onboarding token
    BE-->>HR: invite link (email sent unless EMAIL_DISABLED)
    E->>FE: Open onboarding link
    FE->>BE: GET /registrations/:token
    BE->>DB: validate token, fetch pending employee
    BE-->>FE: pre-filled onboarding form
    E->>FE: Submit details (bank, PAN/Aadhaar, documents, password)
    FE->>BE: POST /registrations/:token/complete {...PII fields, password}
    BE->>BE: bcrypt.hash(password)
    BE->>DB: UPDATE employees SET has_accepted=true, accepted_at=NOW(), status='active', ...
    BE-->>FE: 200 {success}
    note over HR,BE: approved_by / approved_at set if an HR approval step is configured
```

**Approval workflow — Exit Interview v2, 8-stage (the richest workflow in
the system):**

```mermaid
sequenceDiagram
    participant HR as HR Admin
    participant TL as Team Lead
    participant EMP as Exiting Employee
    participant TOA as Taking-Over Associate
    participant RA as Reporting Authority
    participant ITS as IT Support
    participant DH as Division Head
    participant BE as /api/exit-interview

    HR->>BE: POST / {employeeId, tlId, divisionHeadId, reportingAuthorityId, workflowVersion=2}
    BE->>BE: seed 8 STAGES_V2 rows; hr_initiation_v2 = approved immediately
    note over BE: employee_exit_interview_v2 and reporting_authority_review_v2 unlock in parallel

    EMP->>BE: PUT /:id/survey/answers (repeated, autosave)
    EMP->>BE: POST /:id/survey/submit
    BE->>BE: auto-approve employee_exit_interview_v2 (no HR gate)
    BE->>BE: unlock tl_review

    TL->>BE: PATCH /:id/stage/tl_review {performanceRating, rehireEligibility, projectSummary, takingOverAssociateId}
    TL->>BE: POST /:id/stage/tl_review/approve
    BE->>BE: unlock taking_over_associate
    note over BE: reporting_authority_review_v2's own approval is blocked (409) until tl_review is approved

    TOA->>BE: POST /:id/stage/taking_over_associate/approve
    BE->>BE: unlock handover_v2; seed no-dues items

    RA->>BE: PATCH /:id/stage/reporting_authority_review_v2 {review/update TL's fields}
    RA->>BE: POST /:id/stage/reporting_authority_review_v2/approve

    HR->>BE: PUT /:id/no-dues-items/:itemId (x12)
    ITS->>BE: PUT /:id/handover-items/:itemId (x11), PUT /:id/access-transfers/:id (x3)
    HR->>BE: POST /:id/stage/handover_v2/approve
    BE->>BE: unlock hr_approval

    HR->>BE: PATCH /:id/stage/hr_approval {fnfStatus, benefitClosure, docsReady, originalCertsReturned, finalRelievingDate}
    HR->>BE: POST /:id/stage/hr_approval/approve
    BE->>BE: FINAL_GATE_STAGES_V2 check: reporting_authority_review_v2 AND hr_approval both approved?
    BE->>BE: unlock division_head_final

    DH->>BE: GET /:id/final-summary
    DH->>BE: POST /:id/stage/division_head_final/approve
    BE->>BE: overall_status = 'completed'; applyRelievedIfDue()
```

v1 reports (6 stages: `hr_initiation`, `employee_interview`,
`reporting_authority`, `handover`, `no_dues`, `final_hr_approval`) use the
same route file's original branches, entirely untouched by any v2 logic —
see Section 13's dual-version pattern note.

## 7. Security, Authentication & Compliance

### 7.1 Authentication

- JWT (access + refresh), signed with `JWT_SECRET`. Access tokens are
  short-lived (~15 minutes per code comments); refresh handled transparently
  by the frontend Axios interceptor.
- Passwords hashed with bcrypt (`employees.password`).
- Optional TOTP MFA via `otplib`; `settings.mfa_required_roles` (JSONB array
  of role strings) lets HR make MFA mandatory for specific roles — empty by
  default (optional for everyone).
- Optional Google Sign-In (`GOOGLE_CLIENT_ID`, `GOOGLE_ALLOWED_DOMAINS` env
  vars restrict which Google Workspace domains may sign in this way).
- **Logout-everywhere**: `employees.tokens_revoked_at` is bumped by a
  dedicated endpoint; `middleware/auth.js` rejects any token whose `iat`
  predates it, with no need to enumerate/track individual device sessions.
- **Live deauthorization**: `protect` re-reads `role`/`status`/`deleted_at`
  from the database on every single request (not cached in the JWT), so a
  role change, soft-delete, or the nightly "flip Notice-Period employees to
  resigned" cron takes effect immediately rather than waiting for token
  expiry.
- SSO/SAML: not present — `[TBD - Needs Input]` if required.

### 7.2 Authorization (RBAC)

Two layers:

1. **Route-guard layer** (`middleware/auth.js`): `authorize(...roles)` maps
   a fixed set of role combinations to a named permission via
   `GUARD_PERMISSION` (e.g. `admin|director|hr_admin` → `org.manage`;
   `admin|director|hr_admin|manager` → `team.manage`;
   `admin|director|hr_admin|manager|team_incharge` → `team.approve`), then
   checks `roleCan(req.user.role, permission)`. `requires(permission)` is
   the same check for routes that name a permission directly.
2. **Data-scoping layer** (`utils/roles.js`): `reportsScope()` adds a SQL
   `AND` clause so a manager's queries only ever return their direct
   reports (or, with `?scope=all`, their full reporting subtree via a
   recursive CTE depth-capped at 20) — full-access roles get no restriction,
   every other role gets `AND 1=0` (defensive — these routes are already
   guarded by the route-guard layer, so this branch should not normally be
   reached).

`utils/permissions.js` backs a **DB-driven custom-role model**: a role
created in the UI can be cloned from one of the 6 system roles and have
individual permissions toggled; `roleCan()` is consulted everywhere both
layers above check a permission, falling back to the hard-coded 6-role
model only if the permissions table hasn't loaded into memory yet.

**RBAC matrix** (representative; "Own" = the acting user's own record only;
"Direct"/"Subtree" per `reportsScope()`'s `direct`/`all` query modes):

| Role | Employee records | Attendance | Leave | Payroll (salary/payslip) | Exit Interview |
|---|---|---|---|---|---|
| Team Member | View/edit own profile fields (per field-visibility config) | View own; punch own | Apply for own; view own | View own payslip only | Is the subject only (fills Stage 2 survey as the exiting employee) |
| Team Incharge / Manager | View direct reports (subtree with `?scope=all`) | View/approve direct reports' regularizations | Approve direct reports' leave requests (Level 1/2 of the 3-level chain) | **`[RESOLVED]`** Managers see direct reports' **actual payslip amounts**, not just leave/attendance — confirmed via `routes/payroll.js`: `GET /admin/payslips` and `GET /admin/payslips/:id` both allow role `manager` (`authorize('admin','director','hr_admin','manager')`), scoped to employees where the manager is `reporting_manager_id` or `approving_authority_id`. | Acts as TL / Reporting Authority / Taking-Over Associate stage approver if assigned on a specific report |
| HR Admin | View/edit all employees org-wide | View/edit all; configure rules | View/approve all; configure policy | Full — run payroll, manage templates, view all payslips | Full — create reports, HR-gated stages (`hr_approval`, no-dues, handover), can act on nearly every stage |
| Director / Admin | View/edit all employees org-wide (`FULL_ACCESS`) | View/edit all | View/approve all | Full | **`[RESOLVED]`** Confirmed exact role sets directly from `routes/exit-interview.js`: **`requireHrHead` = `admin` OR `director` only** (`hr_admin` is deliberately excluded) — gates report cancel, stage reopen, `employee_interview` skip, sensitive-flag writes, no-dues template/owner-department config. **`requireHrOrHrHead` = `admin`, `director`, OR `hr_admin`** (the broader union) — gates report creation, sensitive-flags read, benefit-closure writes, document upload/requirement edits. So "Director/Admin equivalent to HR Admin" is accurate for most of the module, but the `requireHrHead`-only actions above are the one place HR Admin is *not* equivalent to Director/Admin. (Not individually re-verified for all ~50 endpoints, but these two guard functions are the only ones used, so this covers every gated endpoint in the file.) |
| Division Head | — | — | — | — | Final read-only review + approval at `division_head_final` (v2) |
| IT Support (assigned approver, not a distinct system role — identified by `assigned_approver_id` on the `handover_v2` stage) | — | — | — | — | Owns `handover_v2` jointly with HR: can clear no-dues items, handover items, access transfers regardless of each item's legacy `owner_role` |

### 7.3 PII & data protection

**Fields confirmed to hold PII**, directly from migration SQL:

| Field | Table | Sensitivity | Protection observed |
|---|---|---|---|
| `aadhaar_number` | `employees` | Government ID (India) | **`[RESOLVED, nuanced]`** Stored as plain `VARCHAR(20)`, never column-encrypted — that part of the original gap stands. But masking *does* exist in one specific place: `routes/employees.js` defines `REDACTED_AUDIT_COLUMNS` (includes `pan_number`, `aadhaar_number`, `uan_number`, `passport_number`, `driving_license`, `voter_id`, `bank_account`, `bank_ifsc`, plus credential fields) and uses it when writing to `audit_log` — every diff entry for these columns is stored as literal `'(hidden)'`, never the real before/after value. Separately, **list/approver-level API responses never include the raw numbers at all** — `GET` endpoints used for manager/approver views select only boolean `hasAadhaar`/`hasPan` flags (confirmed at `employees.js` lines ~253-254 and ~500-501). However, the **single-employee `'full'`-access detail endpoint does return the raw, unmasked value** (`e.aadhaar_number AS "aadhaarNumber"`, confirmed at `employees.js` line ~459) to the record's subject or any full-access role (admin/director/hr_admin) — so the real, remaining gap is narrower than originally stated: unmasked exposure is confirmed only in that one full-detail API response and in the raw DB column itself, not in list views and not in the audit trail. |
| `pan_number` | `employees` | Government tax ID (India) | Same as `aadhaar_number` above — plain `VARCHAR(20)`, redacted in `audit_log`, omitted from list/approver views, returned unmasked (`panNumber`) only in the `'full'`-access single-employee detail response |
| `passport_number` | `employees` | Government ID | Plain `VARCHAR(30)`, no masking confirmed |
| `bank_account` | `employees` | Financial | Plain `VARCHAR(50)`, no masking confirmed |
| `bank_ifsc` | `employees` | Financial (bank routing code) | Plain `VARCHAR(20)` |
| `bank_name` | `employees` | Financial | Plain `VARCHAR(100)` |
| `password` | `employees` | Credential | bcrypt-hashed, not plaintext — this one **is** correctly protected |
| Uploaded documents (ID proofs, offer letters, certificates) | `employee_documents` (via `routes/documents.js`) | Identity documents | **AES-256-GCM encrypted at rest** when `DOCUMENT_ENCRYPTION_KEY` is configured (`is_encrypted` flag per row); stored on local disk, not in the database |
| `salary_structures.ctc_annual` and related compensation fields | `salary_structures`, `salary_templates` | Compensation | No encryption/masking confirmed; access is gated by RBAC (payroll routes), not field-level encryption |

**Encryption in transit**: handled at the edge. **`[PARTIALLY RESOLVED,
operationally — not from the repo]`** Confirmed directly during this
engagement (not discoverable from the repository, since the host nginx
config lives outside it): the host-level nginx reverse proxy in front of
the `frontend` container terminates TLS using Let's Encrypt via `certbot`.
Certificate renewal automation, cloud/hosting provider, and broader
network/firewall layout remain `[TBD - Needs Input]`.

**Encryption at rest**: confirmed only for uploaded documents
(`DOCUMENT_ENCRYPTION_KEY` / AES-256-GCM). Database-column-level encryption
for the PII fields listed above was **not found** — this is a genuine gap
to flag to Security/Product, not a documentation omission; see Section 12.

### 7.4 Audit trail

`middleware/audit.js` wraps `res.json()` on routes it's applied to and
fire-and-forget inserts into `audit_log` (`actor_id, actor_email,
actor_role, action, resource, resource_id, changes, ip_address,
user_agent`) for every 2xx mutation on a route where the middleware is
attached. It is explicitly **not** awaited — an audit-write failure is
logged (and sent to Sentry if configured) rather than failing the user's
request, which is a deliberate availability-over-strict-audit-consistency
choice. `routes/audit.js` exposes a query endpoint over this table, guarded
to HR/Admin-class roles. Coverage is per-route (wherever `audit(...)` is
attached as middleware) — **not automatically applied to every mutating
route**. **`[RESOLVED, file-level proxy]`** `audit(` is attached in exactly
**18 of 89** backend route files — `manual-attendance.js`, `wfh.js`,
`travel.js`, `tasks.js`, `shift-change.js`, `projects.js`, `payroll.js`,
`payroll-templates.js`, `payroll-increments.js`,
`payroll-declaration-windows.js`, `payroll-compliance-settings.js`,
`leave-types.js`, `holidays.js`, `encashments.js`, `companies.js`,
`comp-off.js`, `biometric-id-mapping.js`, `attendance-import-export.js` —
roughly 20% of route files. That's a file-count, not a per-endpoint count
(a file can audit some mutating routes and not others), so treat it as a
proxy for "clearly not comprehensive" rather than an exact percentage.
Notably, core modules like `employees.js`, `leaves.js`, `attendance.js`,
and `exit-interview.js` are **not** in this list — they rely on their own
narrower, hand-rolled logic instead (e.g. `employees.js`'s
`REDACTED_AUDIT_COLUMNS`-based diff logging, see Section 7.3). A separate,
dedicated audit trail exists specifically for the Exit Interview module
(`GET /:reportId/audit`, `requireHrHead`-guarded).

## 8. Third-Party Integrations & Notifications

| Integration | Mechanism | Failure handling |
|---|---|---|
| Zoho People | One-way nightly pull (`utils/zoho.js`, `routes/admin-zoho.js`, cron `30 2 * * *`) of historical employee/attendance/leave data | No-op entirely if `ZOHO_REFRESH_TOKEN` is unset — confirmed as a guarded early-return, not a hard dependency |
| Email (SMTP via Nodemailer) | Transactional/notification sends (onboarding invites, leave/approval notifications, Exit Interview stage reminders, holiday reminders, scheduled report emails) | Globally suppressible via `EMAIL_DISABLED=true` (used throughout this engagement's testing to avoid real sends); **`[RESOLVED]`** no retry/backoff — confirmed absent, directly re-checked against `backend/utils/mailer.js` (no retry/retries/backoff logic anywhere in that file) |
| Sentry | Error tracking, backend (`@sentry/node`) and frontend (`@sentry/react`) | Optional — only active if a DSN is configured; `audit.js` also reports its own write failures to Sentry if wired up |
| Google OAuth | Sign-In only (not a broader Workspace integration) | Restricted to domains in `GOOGLE_ALLOWED_DOMAINS` |
| SMS / Slack / Teams | **Not present in the codebase.** No SMS gateway, Slack webhook, or Teams integration was found during this survey. Internal "chat" is a first-party WebSocket feature (`ws-chat.js`), not a third-party integration. | n/a |
| S3 / object storage | `@aws-sdk/client-s3` is present in dependencies | **`[RESOLVED]`** Confirmed **not** a document-storage backend at all — `backend/utils/backup.js` is its only consumer, used exclusively for the nightly DB+uploads backup job (see Section 5.3/9). Activated by setting all four `BACKUP_S3_BUCKET`/`BACKUP_S3_REGION`/`BACKUP_S3_ACCESS_KEY_ID`/`BACKUP_S3_SECRET_ACCESS_KEY` env vars; `BACKUP_S3_ENDPOINT` optionally repoints it at a non-AWS S3-compatible provider (Backblaze B2, DigitalOcean Spaces, self-hosted RustFS, etc.) instead of real AWS. Live document reads/writes still always go to local disk. |

No webhook-receiver endpoints (inbound third-party webhooks) were found —
all integrations above are either outbound (email, Sentry) or a
scheduled/batch pull (Zoho).

## 9. Non-Functional Requirements (NFRs)

- **Concurrency / connection pooling**: `pg.Pool` is tuned to max 20 / min 2
  connections, 30s statement timeout, 5s connection timeout
  (`backend/db.js`) — this is the only explicit capacity control found.
  Expected concurrent-user targets, request-latency SLOs, and load-test
  results: `[TBD - Needs Input]` — none found in the repository.
- **Caching**: **none found.** No Redis, no in-memory cache layer, no HTTP
  cache-control strategy was identified in the backend. Every read goes to
  PostgreSQL directly through the pool. This is a real architectural fact,
  not an oversight in this document — flagged as a scalability
  consideration in Section 12 if load grows materially.
- **Availability / disaster recovery**: **`[CORRECTED]`** this document
  previously said no automated backup job was found — wrong; see the
  Section 5.3 correction above (`backend/utils/backup.js`, nightly at 03:00
  `CRON_TZ`, DB + `uploads/` → S3). No replica or automated failover
  configuration was found, so that part stands. RPO/RTO: no
  stakeholder-approved SLO was found, but `docs/backup.md` (a runbook in
  this repo, not a confirmed policy) **suggests** RPO 24h (matches nightly
  cadence) and RTO 30min (download → gunzip → `psql` for a <5GB dump) —
  these are proposed targets, not confirmed/approved ones; true RPO/RTO
  sign-off remains `[TBD - Needs Input]`.
- **Rate limiting**: **`[CORRECTED]`** this document previously said rate
  limiting wasn't found in `app.js` or middleware — that's flatly wrong.
  `express-rate-limit@^8.4.1` is used extensively at the application layer:
  `app.js` applies a global `authLimiter` (600 requests/15min per IP,
  production-only, bypassable via `RATE_LIMIT_DISABLED=true`) to all of
  `/api/auth/*`, plus a global `mutatingLimiter` (120 writes/min per IP,
  same production-only/`RATE_LIMIT_DISABLED` gate) across the whole app.
  `routes/auth.js` layers tighter, per-route limiters on top: `loginLimiter`
  (10 failed attempts/15min per IP+email, successes don't count),
  `forgotPasswordLimiter` (5/15min per IP+email), `registerLimiter`
  (20/hour per IP), `checkEmailLimiter` (20/15min per IP+email), and
  `googleLimiter` (20/15min per IP, for Google Sign-In). `routes/external.js`
  and `routes/external-access.js` also use `express-rate-limit`
  independently. (Note: this doc's own README-sourced summary elsewhere
  said "100/15min" for the global auth limiter — that figure is stale; the
  code comment explains it was raised to 600 after the 100 ceiling caused
  real lockouts during a morning login rush from a shared office IP.)
  Whether additional rate limiting *also* exists at the host-nginx edge
  layer is still `[TBD - Needs Input]` — that config lives outside this
  repository and wasn't checked in this pass.
- **Observability**: Sentry (optional, error-level) for both tiers; a
  structured `logger` module is used in at least `middleware/audit.js`
  (`logger.error(...)`) — **`[PARTIALLY RESOLVED]`** the logger is `pino@^9.5.0`
  (confirmed from `package.json`); where its output is shipped/aggregated
  outside the container (stdout only vs. a log-shipper/aggregation
  destination) is infrastructure-level and remains `[TBD - Needs Input]`.
  No metrics/APM tool (Prometheus, Datadog, etc.) was found.
- **Timeouts/retries**: DB statement/connection timeouts noted above; no
  explicit HTTP client retry/backoff logic was found for outbound calls
  (Zoho, SMTP) beyond what their respective libraries do by default.

## 10. Environments, Deployment & CI/CD

### 10.1 Environments

| Environment | Evidence in repo |
|---|---|
| Local/dev | Developer runs backend + frontend dev servers directly (as used throughout this engagement's testing), pointed at a local Postgres (`nxt_people_dev` observed as the dev database name in this engagement) |
| CI | GitHub Actions, ephemeral `postgres:15-alpine` service container, database `nxt_people_test` (see 10.3) |
| Staging/UAT | `[TBD - Needs Input]` — no distinct staging compose file or environment config was found; `docker-compose.prod.yml` exists but is explicitly **not** the file in active use for the live deployment observed in this engagement |
| Production | `docker-compose.yml` (confirmed the file actually used for the live deployment in this engagement, despite its generic name) |

### 10.2 Deployment topology

- `db`: `postgres:15-alpine`, no host port binding (backend-network-only),
  `schema.sql` mounted as the Postgres init script, `pg_isready` healthcheck.
- `backend`: multi-stage `backend/Dockerfile` (separate `deps`/`runtime`
  stages, so dev dependencies like Jest never ship to the runtime image),
  runs as the unprivileged `node` user, published on host port `5000`.
  `docker-entrypoint.sh` runs `node migrate.js` (unless
  `RUN_MIGRATIONS=false`) then execs `node server.js`. No `TZ` override —
  defaults to **UTC** (see Section 13's timezone gotcha).
- `frontend`: `frontend/Dockerfile`, serves the Vite production build,
  bound to `127.0.0.1:3006` only — a host-level nginx reverse proxy
  (outside this repository/Compose file) is what's actually public-facing.

**Key environment variables** (root `.env`): `DB_PASSWORD`, `JWT_SECRET`,
`DOCUMENT_ENCRYPTION_KEY` (required for document upload/open to function),
`CORS_ORIGIN`, `FRONTEND_URL`, `EMAIL_HOST`/`EMAIL_USER`/`EMAIL_PASS`,
`EMAIL_DISABLED`, `GOOGLE_CLIENT_ID`/`GOOGLE_ALLOWED_DOMAINS`, five
`ZOHO_*` variables, `RUN_MIGRATIONS`.

### 10.3 CI/CD pipeline (`.github/workflows/ci.yml`)

Triggers on push/PR to `main`, `master`, `develop`. Three parallel jobs:

1. **Backend**: spins up a real `postgres:15-alpine` service container
   (`nxt_people_test` DB), runs `node migrate.js` against it, seeds sample
   data (`npm run seed`, non-fatal if absent), ensures three named test
   users exist with a known bcrypt password (**must** succeed — no silent
   fallback, per an explicit code comment), then runs Jest
   (`--runInBand --forceExit`).
2. **Frontend**: `npm run build` (production Vite bundle), uploads `dist/`
   as a CI artifact (7-day retention). **No Cypress step runs in CI** despite
   Cypress being referenced as part of the stack — `[TBD - Needs Input:
   confirm whether Cypress runs elsewhere (a separate workflow not found) or
   is effectively unused in CI today]`.
3. **Lint**: ESLint across both `frontend/src` and `backend`, `continue-on-error: true`
   ("warnings don't fail the build yet — flip to false after a clean-up
   pass" per the workflow's own comment) — so lint is informational only
   today, not a merge gate.

**No CD step** (automatic deploy on merge) was found — deployment is a
manual operator action:

```bash
git pull --ff-only origin main
docker compose -f docker-compose.yml --env-file .env up -d --build
```

Migrations run automatically as part of the `backend` container's
entrypoint on every start; no separate migration step is needed unless
`RUN_MIGRATIONS` is explicitly disabled. There is no feature-flag system
identified in the codebase — version-gating (e.g. Exit Interview v1/v2) is
done via a `workflow_version` database column, not a runtime flag service.

## 11. Testing Strategy

- **Backend unit/integration**: Jest + Supertest. Confirmed suites in
  `backend/tests/`: `auth.test.js`, `attendance.test.js`, `leaves.test.js`,
  `external-attendance.test.js`, plus `setup.js`. This is a narrow set
  relative to the ~100 route files in the backend — payroll, exit-interview,
  shifts/roster, and most other domains have **no automated test coverage
  confirmed** in this survey. `[TBD - Needs Input: confirm whether broader
  coverage exists elsewhere, or treat this as a real coverage gap]`.
- **Backend ad hoc scripts**: numerous `test_*.js`, `inspect_*.js`,
  `repair_*.js` files at the backend root are manual diagnostic/data-repair
  tools run by hand against a target database — they are **not** part of
  the automated test suite or CI.
- **Frontend**: **`[RESOLVED]`** Cypress `^15.14.2` is more than a bare
  dependency — `frontend/cypress.config.js` and a real, non-stub spec
  (`frontend/cypress/e2e/nxt-people-e2e.cy.js`) both exist and are runnable
  locally. It **does not run in the CI workflow** (see 10.3): `ci.yml`'s
  frontend job runs only `npm run build`, no `cypress run` step, and no
  separate Cypress workflow file exists anywhere in the repo — so it's
  confirmed to be a real, exercisable local suite today, not dead
  dependency weight, but its coverage never gates a PR or a merge.
- **Security/penetration testing**: `[TBD - Needs Input]` — no automated
  SAST/DAST/dependency-scanning step was found in `ci.yml` (no
  `npm audit`, Snyk, CodeQL, etc.).
- **Load testing**: `[TBD - Needs Input]` — none found.
- **Manual verification pattern** (observed in practice during this
  engagement, not a formal written test plan): browser-based verification
  via Playwright against a real dev backend/frontend and the `nxt_people_dev`
  database, minting JWTs directly to bypass the login UI for a target test
  user, with `TZ=UTC` set explicitly to match the live container's timezone
  behavior.

## 12. Risks, Assumptions & Open Questions (`[TBD]` Tracker)

**This section was re-audited** against the live codebase after the first
draft. Several items originally marked `[TBD - Needs Input]` turned out to
be directly answerable from the code, and two of the original "risks" were
factually wrong as stated (rate limiting, backup automation) — both are
corrected in place in Sections 5–9 and summarized below.

**Risks (genuine gaps confirmed during this survey, revised):**

- PII fields on `employees` (`aadhaar_number`, `pan_number`,
  `passport_number`, `bank_account`, `bank_ifsc`, `bank_name`) are stored as
  plain, unencrypted `VARCHAR` columns — **this part of the original risk
  still stands**. But it's narrower than first stated: `audit_log` entries
  for these columns are redacted to `'(hidden)'` (confirmed,
  `REDACTED_AUDIT_COLUMNS` in `employees.js`), and list/approver-level API
  responses never include the raw values at all, only boolean
  `hasAadhaar`/`hasPan` flags. The real, confirmed exposure is narrower:
  the raw values are returned unmasked only by the single-employee
  `'full'`-access detail endpoint, and they sit unencrypted in the
  database. See Section 7.3.
- **`[CORRECTED — this was wrong]`** "No caching layer and no automated
  backup/DR configuration exist" — the caching half is still true (no
  Redis, no in-memory cache, confirmed). The backup half was **wrong**: a
  complete, cron-scheduled nightly DB+uploads→S3 backup module
  (`backend/utils/backup.js`) exists and is wired into `server.js`'s cron
  registrations. The only real open item is whether its 4 required
  `BACKUP_S3_*` env vars are actually populated on the live server — not
  checked in this pass.
- Automated test coverage is narrow (4 Jest suites) relative to the number
  of backend modules, and the frontend's Cypress suite — confirmed real and
  runnable locally, not just a dependency — does not run in CI. The most
  complex workflow in the system (Exit Interview v2, ~50 endpoints) has no
  automated test coverage confirmed. *(Unchanged — still a real gap.)*
- `audit()` middleware coverage across mutating routes is confirmed
  **partial**: attached in only 18 of 89 route files (~20% by file count);
  core modules (`employees.js`, `leaves.js`, `attendance.js`,
  `exit-interview.js`) use their own separate, narrower audit logic
  instead. See Section 7.4.
- **`[CORRECTED — this was wrong]`** "No rate limiting was found at the
  application layer" — false. `express-rate-limit` is used extensively:
  a global 600/15min-per-IP auth limiter, a global 120/min-per-IP mutation
  limiter, and five tighter per-route limiters on login/forgot-password/
  register/check-email/Google-sign-in. See Section 9. What's genuinely
  still unknown is whether the host-nginx edge layer *also* rate-limits,
  since that config is outside this repository.

**Resolved in this pass** (previously `[TBD - Needs Input]`, now answered
directly from the code — see the relevant section for detail):

- Exact pinned versions of `jsonwebtoken`, `bcryptjs` (not `bcrypt`),
  `otplib`, `node-cron`, `ws`, `@sentry/node`/`@sentry/react`, `nodemailer`,
  `pino`, `jest`, `supertest`, `axios`, `tailwindcss`, `recharts`,
  `leaflet`, `cypress`, `express-rate-limit` — Section 4.
- Whether Cypress is wired into CI — confirmed present, runnable, real, but
  **not** run in CI — Sections 4, 10.3, 11.
- Exact role sets behind `requireHrHead` (`admin`/`director` only) vs
  `requireHrOrHrHead` (`admin`/`director`/`hr_admin`) — Section 7.2.
- Whether managers see direct-report payslip amounts — yes, confirmed via
  `routes/payroll.js` — Section 7.2.
- The PII masking question — answered with nuance, not a flat yes/no —
  Section 7.3.
- Whether S3 is used, and for what — confirmed: nightly backup only, never
  document storage — Section 8.
- Email retry/backoff — confirmed absent — Section 8.
- Logging library — confirmed `pino` — Section 9.
- Google Sign-In's exact flow — confirmed client-side ID-token verification,
  not a server redirect flow — Section 6.3.
- The "Document retention purge" cron — corrected: it's actually a
  **soft-deleted-employee** ("Recycle bin") purge, not a document purge —
  Section 5.3.
- TLS termination point — confirmed operationally (host nginx +
  Let's Encrypt/certbot), though this isn't derivable from the repo itself
  and the hosting provider/VM details still aren't known.

**Still genuinely open — needs a human, not more code-reading:**

- Document author(s) for this TDD.
- Hosting provider, VM/instance sizing, network/firewall layout — all
  outside this repository; TLS termination mechanism is now confirmed
  (above) but not the infrastructure under it.
- Whether a staging/UAT environment exists operationally, given no distinct
  compose/config file was found for one.
- Whether `docker-compose.prod.yml` is fully dead, or used for some other
  purpose not evident from the repo alone.
- Formal, stakeholder-approved performance/availability SLOs (latency
  targets, concurrent-user targets, RPO/RTO) — `docs/backup.md` *suggests*
  RPO 24h/RTO 30min, but that's a proposal in this repo, not a signed-off
  target.
- Full pagination behavior across all ~100 list endpoints — not
  re-audited in this pass either; still only spot-checked.
- Full index inventory across all ~140 migrations (only the indexes visible
  directly in `schema.sql` were confirmed for this document).
- Confirmation that no route deviates from the `{success, message, data}`
  response envelope — still not individually checked across all ~100 route
  files.
- SSO/SAML — a product/security decision, not a code question: not present
  today, needs a stakeholder call on whether it's required.
- Whether the host-nginx edge layer adds its own rate limiting on top of
  the application-layer limiting confirmed in Section 9.
- Security/penetration testing and load testing — still none found.

## 13. Key Technical Patterns & Gotchas

(Carried forward from the existing `docs/TECHNICAL_OVERVIEW.md` in this
repository, included here because they materially affect how Sections 5–7
should be read.)

**Dual-version feature rollout pattern.** When a workflow needs breaking
changes while an old version is still live in production (Exit Interview
v1 → v2 is the concrete, shipped example), the established pattern is: add
a `*_version` column defaulting to the old version, mint entirely new,
non-overlapping key strings for the new version rather than
reusing/overloading old ones, and add purely new branches
(`if (version === 2) ...`) alongside — never inside — existing branches.
This keeps every change for the new version provably zero-risk to the old
version, at the cost of some duplication between the two code paths.

**Attendance display must be gated on real punches, not `attendance.status`.**
`status` is not reliable ground truth: bulk-import classification
(`attendanceImportClassify.js`) and "forgot to check out" regularization
approval (`regularizations.js`) can both write `status='present'`/`'late'`
with `working_hours=0` and no actual check-in, without ever consulting
`classifyDay()` or the day's approved leave. Any UI logic deciding "show the
leave label" vs. "show Absent" vs. "show the normal status pill" should
check for a real punch (`record.checkIn` / `record.sessions.length`) rather
than trusting the status string.

**UTC vs. IST.** Live Docker containers (`node:18-alpine`, no `TZ`
override) run in UTC. A developer's local Windows machine typically
defaults to IST (UTC+5:30). Node's `pg` driver returns `DATE` columns as JS
`Date` objects constructed in the process's local timezone, so an ad hoc
diagnostic script run without `TZ=UTC` on an IST machine will print dates
shifted one day earlier than what the live server (and the database)
actually holds. Always prefix one-off diagnostic Node scripts with `TZ=UTC`
when cross-checking against data a live/UTC server wrote.

**No ORM, no down-migrations.** All schema changes are additive, idempotent
`migrate_*.js` scripts run in a fixed order by `migrate.js`. There is no
tooling for reverting a migration — a mistake is fixed by shipping another
additive migration, not by rolling back.
