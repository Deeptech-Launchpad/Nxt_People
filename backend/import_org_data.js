/* ═══════════════════════════════════════════════════════════════════════════
 * import_org_data.js — load the organisation's own exports into Nxt People.
 *
 *   node import_org_data.js --dir <folder>            dry run: validate + report
 *   node import_org_data.js --dir <folder> --commit   write (one transaction)
 *
 *   IMPORT_TEMP_PASSWORD=...  optional: a temporary password for imported
 *                             accounts that have none yet. Never overwrites an
 *                             existing password. Leave unset in production.
 *
 * Reads from <folder>:
 *   employees-*.xlsx        Employee Information export (same headings the
 *                           app's own Export produces — routes/employee-io.js)
 *   Team_Approvals_*.xls    monthly Team Approvals exports
 *   holidays-*.csv          holiday list (Name, Date dd/mm/yyyy, Classification, …)
 *
 * Rules
 *   • Idempotent. Employees match on Employee ID; departments/designations/
 *     locations on name; holidays on date + name; requests on their Request ID
 *     (the export's UUID becomes the row id). Re-running updates, never
 *     duplicates — a newer export simply moves statuses forward.
 *   • Existing records are preserved: only columns present in the file are
 *     written, and an existing role or password is never changed.
 *   • Nothing is invented. A value the file does not have stays NULL, and
 *     every row that cannot be placed is reported with the reason.
 *   • Leave balances are not written: with no stored row the app derives
 *     casual leave from the policy and the leave actually taken
 *     (utils/leaveBalance.js → computedFor).
 * ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');
const bcrypt = require('bcryptjs');
const pool = require('./db');

const args = process.argv.slice(2);
const DIR = args[args.indexOf('--dir') + 1];
const COMMIT = args.includes('--commit');
if (!DIR || args.indexOf('--dir') < 0 || !fs.existsSync(DIR)) {
  console.error('usage: node import_org_data.js --dir <folder> [--commit]'); process.exit(1);
}
const TEMP_PASSWORD = process.env.IMPORT_TEMP_PASSWORD || null;
if (TEMP_PASSWORD && process.env.NODE_ENV === 'production') {
  console.error('Refusing: IMPORT_TEMP_PASSWORD is for local testing only.'); process.exit(1);
}

/* ── parsing helpers ─────────────────────────────────────────────────────── */
const clean = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s === '' || s === '—' || s === '-' || s.toLowerCase() === 'nan' ? null : s;
};
const pad = (n) => String(n).padStart(2, '0');
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

/** Date cell / "28 Aug 2026" / "30 Sept 2026" / "15/01/2026" / ISO → 'YYYY-MM-DD' or null */
function toDate(v) {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    // xlsx gives local-midnight Dates; read the calendar day back in local time
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }
  const s = clean(v); if (!s) return null;
  let m = s.match(/^(\d{1,2}) ([A-Za-z]{3,4}) (\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(m[1])}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);            // dd/mm/yyyy
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}
const toTimestamp = (v) => {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString();
  return toDate(v);
};

/** "1h 30m (9:30 AM–11:00 AM)" → { hours: 1.5, start: '09:30', end: '11:00' } */
function parseHours(v) {
  const s = clean(v); if (!s) return { hours: null, start: null, end: null };
  const h = s.match(/(\d+(?:\.\d+)?)\s*h/); const mi = s.match(/(\d+)\s*m(?!\w)/);
  const hours = h || mi ? Math.round(((h ? +h[1] : 0) + (mi ? +mi[1] / 60 : 0)) * 100) / 100 : null;
  const t = [...s.matchAll(/(\d{1,2}):(\d{2})\s*([AP]M)/gi)].map(([, hh, mm, ap]) => {
    let H = +hh % 12; if (ap.toUpperCase() === 'PM') H += 12; return `${pad(H)}:${mm}`;
  });
  return { hours, start: t[0] || null, end: t[1] || null };
}
/** "2 days" / "0.5 days" / "1 day" → 2 / 0.5 / 1 */
const parseDays = (v) => { const m = (clean(v) || '').match(/^(\d+(?:\.\d+)?)\s*day/); return m ? +m[1] : null; };

/** CSV with quoted, multi-line fields */
function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...body] = rows.filter(r => r.some(x => x.trim()));
  return body.map(r => Object.fromEntries(head.map((h, i) => [h.trim(), r[i]])));
}

const readSheet = (file, opts = {}) => {
  const wb = xlsx.readFile(file, { cellDates: true });
  return xlsx.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: null, ...opts });
};
const files = fs.readdirSync(DIR);
const pick = (re) => files.filter(f => re.test(f)).sort().map(f => path.join(DIR, f));

/* ── report ──────────────────────────────────────────────────────────────── */
const report = { created: {}, updated: {}, skipped: [], notes: [] };
const bump = (k, kind) => { report[kind][k] = (report[kind][k] || 0) + 1; };
const skip = (where, reason) => report.skipped.push({ where, reason });

/* ── role from the hierarchy (the export has no role column) ─────────────
 * Applied only when an employee is created; an existing role is never changed
 * — after import, roles are managed in the app (Manage Accounts → Users). */
function roleFor(e, reportCount) {
  const d = (e.designation || '').toLowerCase(), dep = (e.department || '').toLowerCase();
  if (/chief executive/.test(d)) return 'director';
  if (/business unit head/.test(d)) return 'admin';
  if (/^hr\b|human resource/.test(dep)) return 'hr_admin';
  if (/^head\b/.test(d) && reportCount > 0) return 'manager';
  if (reportCount > 0) return 'team_incharge';
  return 'team_member';
}

(async () => {
  const client = await pool.connect();
  const tempHash = TEMP_PASSWORD ? await bcrypt.hash(TEMP_PASSWORD, 10) : null;
  try {
    await client.query('BEGIN');

    /* ── 1. employees file ─────────────────────────────────────────────── */
    const empFile = pick(/^employees-.*\.xlsx$/i).pop();
    if (!empFile) throw new Error('No employees-*.xlsx in ' + DIR);
    const empRows = readSheet(empFile);
    const emps = [];
    const seenIds = new Set(), seenMail = new Set();
    empRows.forEach((r, i) => {
      const line = `${path.basename(empFile)}:${i + 2}`;
      const e = {
        employeeId: clean(r['Employee ID']), firstName: clean(r['First Name']), lastName: clean(r['Last Name']) || '',
        nickName: clean(r['Nick name']), email: clean(r['Email address'])?.toLowerCase(),
        department: clean(r['Department']), designation: clean(r['Designation']),
        employmentType: clean(r['Employment Type']), status: (clean(r['Employee Status']) || 'active').toLowerCase(),
        sourceOfHire: clean(r['Source of Hire']), joiningDate: toDate(r['Date of Joining']),
        totalExperience: clean(r['Total Experience']), reportingManager: clean(r['Reporting Manager']),
        dateOfBirth: toDate(r['Date of Birth']), gender: clean(r['Gender']), maritalStatus: clean(r['Marital Status']),
        workPhone: clean(r['Work Phone Number'])?.replace(/\.0$/, ''), extension: clean(r['Extension'])?.replace(/\.0$/, ''),
        workLocation: clean(r['Location']), phone: clean(r['Personal Mobile Number'])?.replace(/\.0$/, ''),
        personalEmail: clean(r['Personal Email Address'])?.toLowerCase(), exitDate: toDate(r['Date of Exit']),
        addedAt: toTimestamp(r['Added Time']), modifiedAt: toTimestamp(r['Modified Time']),
      };
      // The Zoho integration's own user ("Zoho ANXT HR", ID 1) is not a person.
      if (!e.designation && !e.department && /^\d+$/.test(e.employeeId || '')) return skip(line, `System account "${e.firstName} ${e.lastName}" (ID ${e.employeeId}) — not an employee`);
      if (!e.employeeId || !e.firstName || !e.email) return skip(line, 'Missing Employee ID, First Name or Email');
      if (seenIds.has(e.employeeId)) return skip(line, `Duplicate Employee ID ${e.employeeId}`);
      if (seenMail.has(e.email)) return skip(line, `Duplicate email ${e.email}`);
      if (!e.joiningDate) report.notes.push(`${e.employeeId} ${e.firstName} ${e.lastName}: no Date of Joining in the file`);
      if (!e.dateOfBirth) report.notes.push(`${e.employeeId} ${e.firstName} ${e.lastName}: no Date of Birth in the file`);
      if (!e.gender) report.notes.push(`${e.employeeId} ${e.firstName} ${e.lastName}: no Gender in the file`);
      seenIds.add(e.employeeId); seenMail.add(e.email); emps.push(e);
    });
    const fullName = (e) => `${e.firstName} ${e.lastName}`.replace(/\s+/g, ' ').trim();
    const byName = new Map(emps.map(e => [fullName(e).toLowerCase(), e]));
    const reports = new Map();
    for (const e of emps) {
      if (!e.reportingManager) continue;
      const m = byName.get(e.reportingManager.toLowerCase());
      if (!m) { report.notes.push(`${e.employeeId}: reporting manager "${e.reportingManager}" is not in the file — left empty`); continue; }
      reports.set(m.employeeId, (reports.get(m.employeeId) || 0) + 1);
    }

    /* ── 2. approvals files (read early: they name departments too) ────── */
    const apprRows = [];
    for (const f of pick(/^Team_Approvals_.*\.xls$/i)) {
      const rows = readSheet(f, { header: 1, raw: false, dateNF: 'dd mmm yyyy' });
      const hi = rows.findIndex(r => (r || []).includes('Request ID'));
      if (hi < 0) { skip(path.basename(f), 'No "Request ID" heading row found'); continue; }
      const head = rows[hi];
      rows.slice(hi + 1).forEach((r, i) => {
        if (!r || !r.some(x => clean(x))) return;
        const o = Object.fromEntries(head.map((h, k) => [h, r[k]]));
        o.__line = `${path.basename(f)}:${hi + i + 2}`; apprRows.push(o);
      });
    }

    /* ── 3. lookup tables: departments, designations, work locations ───── */
    const upsertName = async (table, name) => {
      if (!name) return null;
      const r = await client.query(`SELECT id FROM ${table} WHERE LOWER(name) = LOWER($1)`, [name]);
      if (r.rows[0]) return r.rows[0].id;
      const ins = await client.query(`INSERT INTO ${table} (name) VALUES ($1) RETURNING id`, [name]);
      bump(table, 'created'); return ins.rows[0].id;
    };
    const deptId = {}, desigId = {}, locId = {};
    const deptNames = new Set([...emps.map(e => e.department), ...apprRows.map(a => clean(a['Department']))].filter(Boolean));
    for (const n of deptNames) deptId[n] = await upsertName('departments', n);
    for (const n of new Set(emps.map(e => e.designation).filter(Boolean))) desigId[n] = await upsertName('designations', n);
    for (const n of new Set(emps.map(e => e.workLocation).filter(Boolean))) locId[n] = await upsertName('work_locations', n);
    const companyId = (await client.query(`SELECT id FROM companies ORDER BY created_at LIMIT 1`)).rows[0]?.id || null;

    /* ── 4. upsert employees ───────────────────────────────────────────── */
    const idOf = {};                         // employee_id → uuid
    for (const e of emps) {
      const cols = {
        first_name: e.firstName, last_name: e.lastName, email: e.email, nick_name: e.nickName,
        department: e.department, department_id: deptId[e.department] || null,
        designation: e.designation, designation_id: desigId[e.designation] || null,
        employment_type: e.employmentType, status: e.status, source_of_hire: e.sourceOfHire,
        date_of_joining: e.joiningDate, joining_date: e.joiningDate, total_experience: e.totalExperience,
        date_of_birth: e.dateOfBirth, gender: e.gender, marital_status: e.maritalStatus,
        work_phone: e.workPhone, extension: e.extension, work_location: e.workLocation,
        work_location_id: locId[e.workLocation] || null, is_remote: e.workLocation ? /^wfh$/i.test(e.workLocation) : null,
        phone: e.phone, personal_email: e.personalEmail, exit_date: e.exitDate,
      };
      const ex = await client.query(`SELECT id, password FROM employees WHERE employee_id = $1`, [e.employeeId]);
      if (ex.rows[0]) {
        const set = Object.entries(cols).filter(([, v]) => v !== null && v !== undefined);
        await client.query(`UPDATE employees SET ${set.map(([k], i) => `${k} = $${i + 1}`).join(', ')}, updated_at = NOW() WHERE id = $${set.length + 1}`,
          [...set.map(([, v]) => v), ex.rows[0].id]);
        if (tempHash && !ex.rows[0].password) await client.query(`UPDATE employees SET password = $1 WHERE id = $2`, [tempHash, ex.rows[0].id]);
        idOf[e.employeeId] = ex.rows[0].id; bump('employees', 'updated');
      } else {
        const all = { ...cols, employee_id: e.employeeId, role: roleFor(e, reports.get(e.employeeId) || 0),
          company_id: companyId, is_user: true, login_enabled: e.status === 'active',
          registration_status: 'active', has_accepted: true, password: tempHash,
          created_at: e.addedAt, updated_at: e.modifiedAt };
        const ks = Object.keys(all).filter(k => all[k] !== null && all[k] !== undefined);
        const r = await client.query(`INSERT INTO employees (${ks.join(', ')}) VALUES (${ks.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, ks.map(k => all[k]));
        idOf[e.employeeId] = r.rows[0].id; bump('employees', 'created');
      }
    }
    // reporting lines (second pass, everyone now has an id)
    for (const e of emps) {
      const m = e.reportingManager && byName.get(e.reportingManager.toLowerCase());
      if (!m) continue;
      await client.query(`UPDATE employees SET reporting_manager_id = $1, manager_id = $1 WHERE id = $2`, [idOf[m.employeeId], idOf[e.employeeId]]);
    }

    /* ── 5. people who appear only in the approvals ────────────────────────
     * The employee export lists who is active on its date. Someone with
     * requests in Aug–Oct but missing from it is kept as an INACTIVE record so
     * their history still has an owner — with no login and no made-up details. */
    const known = async (empId) => {
      if (idOf[empId]) return idOf[empId];
      const r = await client.query(`SELECT id FROM employees WHERE employee_id = $1`, [empId]);
      return (idOf[empId] = r.rows[0]?.id || null);
    };
    for (const a of apprRows) {
      const empId = clean(a['Employee ID']);
      if (!empId || /^\d+$/.test(empId) || await known(empId)) continue;
      const name = clean(a['Employee Name']) || empId;
      const r = await client.query(
        `INSERT INTO employees (employee_id, first_name, last_name, email, department, department_id, role, status,
                                status_reason, is_user, login_enabled, registration_status, company_id)
         VALUES ($1,$2,'',$3,$4,$5,'team_member','inactive',$6,FALSE,FALSE,'active',$7) RETURNING id`,
        [empId, name, `${empId.toLowerCase()}@no-email.invalid`, clean(a['Department']), deptId[clean(a['Department'])] || null,
         `Appears in Team Approvals but not in ${path.basename(empFile)} — details not provided`, companyId]);
      idOf[empId] = r.rows[0].id; bump('employees (inactive, from approvals only)', 'created');
      report.notes.push(`${empId} ${name}: not in the employee file, created as inactive with no login (email placeholder ${empId.toLowerCase()}@no-email.invalid)`);
    }

    /* ── 6. requests ───────────────────────────────────────────────────── */
    const nameToId = new Map();
    for (const r of (await client.query(`SELECT id, TRIM(CONCAT(first_name,' ',last_name)) n FROM employees`)).rows) nameToId.set(r.n.toLowerCase(), r.id);
    const STATUS = { approved: 'approved', rejected: 'rejected', pending: 'pending', cancelled: 'cancelled' };
    const LEAVE_CODE = { 'casual leave': 'casual', 'leave without pay': 'unpaid', 'compensatory off': 'comp_off', 'sick leave': 'sick', 'earned leave': 'earned' };
    const seenReq = new Set();

    for (const a of apprRows) {
      const where = a.__line, reqId = clean(a['Request ID']), empId = clean(a['Employee ID']);
      const type = (clean(a['Request Type']) || '').toLowerCase();
      if (!reqId || !/^[0-9a-f-]{36}$/i.test(reqId)) { skip(where, 'Missing or invalid Request ID'); continue; }
      if (seenReq.has(reqId)) { skip(where, `Request ${reqId} listed twice — later copy ignored`); continue; }
      seenReq.add(reqId);
      if (/^\d+$/.test(empId || '')) {
        // Zoho lists some requests a second time under its own system user.
        // Say whether the real employee's copy is in the files, so a row that
        // exists only here is never dropped silently.
        const twin = apprRows.find(b => !/^\d+$/.test(clean(b['Employee ID']) || '') &&
          ['From Date', 'Request Type', 'Number of Days / Permission Hours', 'Request Reason'].every(k => clean(b[k]) === clean(a[k])));
        skip(where, twin
          ? `Duplicate copy under the Zoho system account — same request as ${clean(twin['Employee ID'])} ${clean(twin['Employee Name'])} (imported from ${twin.__line})`
          : `Filed under the Zoho system account (ID ${empId}) with no matching employee row — owner unknown, NOT imported`);
        continue;
      }
      const emp = await known(empId);
      if (!emp) { skip(where, `Unknown employee ${empId}`); continue; }
      const status = STATUS[(clean(a['Approval Status']) || '').toLowerCase()];
      if (!status) { skip(where, `Unknown status "${a['Approval Status']}"`); continue; }
      const from = toDate(a['From Date']), to = toDate(a['To Date']) || from;
      if (!from) { skip(where, 'Missing From Date'); continue; }
      const approverName = clean(a['Approver']);
      const approver = approverName ? nameToId.get(approverName.toLowerCase()) || null : null;
      if (approverName && !approver) report.notes.push(`${where}: approver "${approverName}" not found — left empty`);
      const submitted = toDate(a['Submitted Date']), acted = toDate(a['Approved / Rejected Date']);
      const decidedAt = status === 'pending' ? null : (acted || null);
      const reason = clean(a['Request Reason']) || '(no reason given)';
      const amount = a['Number of Days / Permission Hours'];
      const cat = clean(a['Leave / Permission Category']);
      const existed = (await client.query(
        `SELECT 1 FROM leaves WHERE id = $1 UNION ALL SELECT 1 FROM attendance_regularizations WHERE id = $1
         UNION ALL SELECT 1 FROM on_duty_requests WHERE id = $1 UNION ALL SELECT 1 FROM wfh_requests WHERE id = $1
         UNION ALL SELECT 1 FROM comp_offs WHERE id = $1`, [reqId])).rowCount > 0;
      let table, rtype;

      if (type === 'leave' || type === 'permission') {
        table = 'leaves'; rtype = 'leave';
        const isPerm = type === 'permission';
        const code = isPerm ? 'permission' : LEAVE_CODE[(cat || '').toLowerCase()];
        if (!code) { skip(where, `Unknown leave category "${cat}"`); continue; }
        const days = isPerm ? 0 : parseDays(amount);
        const { hours, start, end } = isPerm ? parseHours(amount) : {};
        if (!isPerm && days === null) { skip(where, `Could not read days "${amount}"`); continue; }
        await client.query(
          `INSERT INTO leaves (id, employee_id, leave_type, start_date, end_date, total_days, reason, status,
                              is_half_day, start_time, end_time, hours, approved_by, approved_at, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,COALESCE($15::timestamp, NOW()),NOW())
           ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, approved_by = EXCLUDED.approved_by,
             approved_at = EXCLUDED.approved_at, reason = EXCLUDED.reason, total_days = EXCLUDED.total_days,
             hours = EXCLUDED.hours, start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, updated_at = NOW()`,
          [reqId, emp, code, from, isPerm ? from : to, days, reason, status, days === 0.5, start || null, end || null,
           isPerm ? hours : null, approver, decidedAt, submitted]);
      } else if (type === 'attendance regularization') {
        table = 'attendance_regularizations'; rtype = 'regularization';
        const dur = clean(amount);
        await client.query(
          `INSERT INTO attendance_regularizations (id, employee_id, date, reason, description, status, approved_by, approved_at, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::timestamp, NOW()),NOW())
           ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, approved_by = EXCLUDED.approved_by,
             approved_at = EXCLUDED.approved_at, reason = EXCLUDED.reason, description = EXCLUDED.description, updated_at = NOW()`,
          [reqId, emp, from, reason, dur ? `Duration: ${dur}` : null, status, approver, decidedAt, submitted]);
      } else if (type === 'on duty') {
        table = 'on_duty_requests'; rtype = 'on_duty';
        const { hours, start, end } = parseHours(amount);
        const days = parseDays(amount);
        await client.query(
          `INSERT INTO on_duty_requests (id, employee_id, start_date, end_date, unit, start_time, end_time, hours, request_type, reason, status, approved_by, approved_at, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,COALESCE($14::timestamptz, NOW()),NOW())
           ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, approved_by = EXCLUDED.approved_by,
             approved_at = EXCLUDED.approved_at, reason = EXCLUDED.reason, hours = EXCLUDED.hours, updated_at = NOW()`,
          [reqId, emp, from, to, days !== null ? 'days' : 'hours', start, end, days !== null ? null : hours, cat, reason, status, approver, decidedAt, submitted]);
      } else if (type === 'work from home') {
        table = 'wfh_requests'; rtype = 'wfh';
        if (to !== from) report.notes.push(`${where}: WFH spans ${from}..${to}; stored for ${from} (the app keeps one day per request)`);
        await client.query(
          `INSERT INTO wfh_requests (id, employee_id, date, reason, status, approved_by, approved_at, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::timestamp, NOW()))
           ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, approved_by = EXCLUDED.approved_by,
             approved_at = EXCLUDED.approved_at, reason = EXCLUDED.reason`,
          [reqId, emp, from, reason, status, approver, decidedAt, submitted]);
      } else if (type === 'comp-off') {
        table = 'comp_offs'; rtype = 'comp_off';
        await client.query(
          `INSERT INTO comp_offs (id, employee_id, worked_date, reason, days_earned, status, approved_by, approved_at, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::timestamp, NOW()))
           ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, approved_by = EXCLUDED.approved_by,
             approved_at = EXCLUDED.approved_at, reason = EXCLUDED.reason`,
          [reqId, emp, from, reason, parseDays(amount) ?? 1, status, approver, decidedAt, submitted]);
      } else { skip(where, `Unknown request type "${a['Request Type']}"`); continue; }

      // One decided approval level when the export names who decided it.
      await client.query(`DELETE FROM approval_levels WHERE request_type = $1 AND request_id = $2`, [rtype, reqId]);
      if (approver) {
        await client.query(
          `INSERT INTO approval_levels (request_type, request_id, level, approver_id, status, acted_by, acted_at)
           VALUES ($1,$2,1,$3,$4,$5,$6)`, [rtype, reqId, approver, status, status === 'pending' ? null : approver, decidedAt]);
      }
      bump(table, existed ? 'updated' : 'created');
    }

    /* ── 7. holidays ───────────────────────────────────────────────────── */
    for (const f of pick(/^holidays-.*\.csv$/i)) {
      for (const [i, h] of parseCsv(fs.readFileSync(f, 'utf8')).entries()) {
        const where = `${path.basename(f)}:${i + 2}`;
        const name = clean(h.Name), date = toDate(h.Date);
        if (!name || !date) { skip(where, 'Missing Name or Date'); continue; }
        const cls = (clean(h.Classification) || 'company').toLowerCase();
        const type = /optional|restricted/.test(cls) ? 'optional' : /national/.test(cls) ? 'national' : 'company';
        const desc = clean(h.Description);
        if ((clean(h.Location) || 'Everyone') !== 'Everyone' || (clean(h.Shifts) || 'Everyone') !== 'Everyone') {
          report.notes.push(`${where}: "${name}" is limited to Location=${h.Location} / Shifts=${h.Shifts}; imported for everyone`);
        }
        const ex = await client.query(`SELECT id FROM holidays WHERE date = $1 AND LOWER(name) = LOWER($2)`, [date, name]);
        if (ex.rows[0]) {
          await client.query(`UPDATE holidays SET type = $1, description = $2, year = $3, updated_at = NOW() WHERE id = $4`, [type, desc, +date.slice(0, 4), ex.rows[0].id]);
          bump('holidays', 'updated');
        } else {
          await client.query(`INSERT INTO holidays (name, date, type, description, year) VALUES ($1,$2,$3,$4,$5)`, [name, date, type, desc, +date.slice(0, 4)]);
          bump('holidays', 'created');
        }
      }
    }

    /* ── 8. integrity check before committing ──────────────────────────── */
    const chk = await client.query(`
      SELECT (SELECT count(*) FROM employees e WHERE e.reporting_manager_id IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM employees m WHERE m.id = e.reporting_manager_id))::int AS bad_mgr,
             (SELECT count(*) FROM approval_levels al WHERE al.approver_id IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM employees m WHERE m.id = al.approver_id))::int AS bad_appr`);
    if (chk.rows[0].bad_mgr || chk.rows[0].bad_appr) throw new Error('Integrity check failed: ' + JSON.stringify(chk.rows[0]));

    if (COMMIT) await client.query('COMMIT'); else await client.query('ROLLBACK');

    console.log(COMMIT ? '\n✔ COMMITTED' : '\n◌ DRY RUN — nothing saved (add --commit to write)');
    console.log('Created:', report.created); console.log('Updated:', report.updated);
    console.log(`Skipped (${report.skipped.length}):`); report.skipped.forEach(s => console.log(`  - ${s.where}: ${s.reason}`));
    console.log(`Notes (${report.notes.length}):`); report.notes.forEach(n => console.log(`  - ${n}`));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Import failed, nothing saved:', err.message); process.exitCode = 1;
  } finally { client.release(); await pool.end(); }
})();
