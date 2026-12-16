/**
 * seed_demo_ui_local.js — LOCAL-ONLY demo data so every screen (admin,
 * manager, employee) shows realistic content while working on the UI.
 *
 *   docker compose exec backend node seed_demo_ui_local.js
 *   node backfill_approval_chains.js --apply     (gives pending leaves a chain)
 *
 * Creates: departments, ~18 employees in a reporting hierarchy, leave
 * balances, 2026 holidays, announcements, ~6 weeks of attendance (with
 * today's live check-ins) and approved + pending leaves.
 *
 * Refuses to run unless NODE_ENV=development. Re-running is safe: employees,
 * departments and holidays are upserted, and attendance/leaves for the demo
 * accounts are regenerated from scratch each time.
 * Every account's password is "password123".
 */
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('./db');

if (process.env.NODE_ENV !== 'development') {
  console.error(`Refusing to run — NODE_ENV is "${process.env.NODE_ENV}". This script is for local development only.`);
  process.exit(1);
}

const PASSWORD = 'password123';
const COMPANY = 'Nxt People Corp';
// New demo accounts use the reserved example.com domain so no mail can ever
// reach a real person; the three pre-existing test logins keep their address.
const EXISTING = new Set(['balaji', 'sanjana', 'saranya']);
const emailOf = (key) => `${key}@${EXISTING.has(key) ? 'altiusnxt.com' : 'example.com'}`;
const TODAY = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
const YEAR = TODAY.getFullYear();

// Deterministic PRNG so every run produces the same picture.
let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const between = (a, b) => a + Math.floor(rand() * (b - a + 1));

const DEPARTMENTS = ['Management', 'Human Resources', 'Engineering', 'Design', 'Sales', 'Finance'];

// key, first, last, role, dept, designation, manager key, gender, city
const PEOPLE = [
  ['balaji',   'Balaji',    'Krishnan',   'admin',         'Management',      'Chief Executive Officer', null,      'Male',   'Coimbatore'],
  ['arjun',    'Arjun',     'Mehta',      'director',      'Management',      'Director of Operations',  'balaji',  'Male',   'Chennai'],
  ['priya',    'Priya',     'Sharma',     'hr_admin',      'Human Resources', 'HR Manager',              'balaji',  'Female', 'Coimbatore'],
  ['kavya',    'Kavya',     'Subramanian','team_member',   'Human Resources', 'HR Executive',            'priya',   'Female', 'Coimbatore'],
  ['sanjana',  'Sanjana',   'Iyer',       'manager',       'Engineering',     'Engineering Manager',     'arjun',   'Female', 'Bengaluru'],
  ['karthik',  'Karthik',   'Raja',       'team_incharge', 'Engineering',     'Tech Lead',               'sanjana', 'Male',   'Coimbatore'],
  ['saranya',  'Saranya',   'Murugan',    'team_member',   'Engineering',     'Software Engineer',       'karthik', 'Female', 'Coimbatore'],
  ['vignesh',  'Vignesh',   'Sundaram',   'team_member',   'Engineering',     'Software Engineer',       'karthik', 'Male',   'Madurai'],
  ['divya',    'Divya',     'Prakash',    'team_member',   'Engineering',     'Software Engineer',       'karthik', 'Female', 'Coimbatore'],
  ['rahul',    'Rahul',     'Nair',       'team_member',   'Engineering',     'DevOps Engineer',         'sanjana', 'Male',   'Kochi'],
  ['meena',    'Meena',     'Kumari',     'team_member',   'Engineering',     'Frontend Developer',      'sanjana', 'Female', 'Chennai'],
  ['nithya',   'Nithya',    'Ramesh',     'team_member',   'Design',          'UI/UX Designer',          'sanjana', 'Female', 'Coimbatore'],
  ['deepak',   'Deepak',    'Verma',      'manager',       'Sales',           'Sales Manager',           'arjun',   'Male',   'Bengaluru'],
  ['anitha',   'Anitha',    'Joseph',     'team_member',   'Sales',           'Account Executive',       'deepak',  'Female', 'Coimbatore'],
  ['suresh',   'Suresh',    'Kumar',      'team_member',   'Sales',           'Account Executive',       'deepak', 'Male',   'Tiruppur'],
  ['lakshmi',  'Lakshmi',   'Narayanan',  'manager',       'Finance',         'Finance Manager',         'arjun',   'Female', 'Coimbatore'],
  ['gokul',    'Gokul',     'Raj',        'team_member',   'Finance',         'Accountant',              'lakshmi', 'Male',   'Erode'],
  ['farhan',   'Farhan',    'Ali',        'team_member',   'Engineering',     'Software Engineer',       'karthik', 'Male',   'Coimbatore'],
];

const HOLIDAYS = [
  [`${YEAR}-01-01`, 'New Year'], [`${YEAR}-01-15`, 'Pongal'], [`${YEAR}-01-26`, 'Republic Day'],
  [`${YEAR}-04-14`, 'Tamil New Year'], [`${YEAR}-05-01`, 'May Day'], [`${YEAR}-08-15`, 'Independence Day'],
  [`${YEAR}-09-14`, 'Vinayagar Chathurthi'], [`${YEAR}-10-02`, 'Gandhi Jayanthi'], [`${YEAR}-10-20`, 'Ayutha Pooja'],
  [`${YEAR}-11-09`, 'Deepavali'], [`${YEAR}-12-25`, 'Christmas'],
];

const ANNOUNCEMENTS = [
  ['Welcome to Nxt People', 'Our new HR platform is live. Check in daily, apply for leave and view your payslips — all in one place.', 'general', true],
  ['Deepavali Celebrations', 'Join us on Friday at 4 PM in the cafeteria for sweets, games and a team photo. Ethnic wear encouraged!', 'event', false],
  ['Updated Leave Policy', 'Casual leave can now be applied in half-day units. Please read the updated policy under Organization → Policies.', 'policy', false],
  ['Quarterly Town Hall', 'The Q4 town hall is scheduled for the last Friday of this month. Leadership will share results and the roadmap for next year.', 'general', false],
];

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
// Attendance stores wall-clock UTC (the server runs in UTC); convert IST → UTC.
const istToUtc = (day, h, m) => { const x = new Date(`${day}T00:00:00Z`); x.setUTCMinutes(h * 60 + m - 330); return x.toISOString().replace('T', ' ').slice(0, 19); };

const holidaySet = new Set(HOLIDAYS.map(h => h[0]));
const isWorkingDay = (d) => {
  if (holidaySet.has(ymd(d))) return false;
  if (d.getDay() === 0) return false;                     // Sundays
  if (d.getDay() === 6) {                                 // 1st & 3rd Saturdays off
    const nth = Math.ceil(d.getDate() / 7);
    if (nth === 1 || nth === 3) return false;
  }
  return true;
};

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const hash = await bcrypt.hash(PASSWORD, 12);
    const shift = (await client.query(`SELECT id FROM shifts WHERE is_default ORDER BY start_time LIMIT 1`)).rows[0]?.id || null;
    const companyId = (await client.query(`SELECT id FROM companies LIMIT 1`)).rows[0]?.id || null;

    // ── Departments ──
    const deptId = {};
    for (const name of DEPARTMENTS) {
      const found = await client.query(`SELECT id FROM departments WHERE name = $1`, [name]);
      deptId[name] = found.rows[0]?.id || (await client.query(
        `INSERT INTO departments (name, is_active) VALUES ($1, true) RETURNING id`, [name])).rows[0].id;
    }

    // ── Employees ──
    const id = {};
    for (let i = 0; i < PEOPLE.length; i++) {
      const [key, first, last, role, dept, designation, , gender, city] = PEOPLE[i];
      const email = emailOf(key);
      const joined = ymd(addDays(TODAY, -between(120, 1800)));
      const dob = `${between(1984, 2001)}-${String(between(1, 12)).padStart(2, '0')}-${String(between(1, 28)).padStart(2, '0')}`;
      const phone = `9${between(100000000, 999999999)}`;
      const existing = await client.query(`SELECT id FROM employees WHERE LOWER(email) = $1`, [email]);
      const vals = [first, last, role, dept, deptId[dept], designation, COMPANY, companyId, shift, joined, dob, gender, phone, city, 'Tamil Nadu', 'India', hash];
      if (existing.rows.length) {
        id[key] = existing.rows[0].id;
        await client.query(
          `UPDATE employees SET first_name=$1, last_name=$2, role=$3, department=$4, department_id=$5, designation=$6,
             company=$7, company_id=$8, shift_id=$9, date_of_joining=$10::date, joining_date=$10::date::timestamp, date_of_birth=$11::date, birth_date=$11::date,
             gender=$12, phone=$13, city=$14, state=$15, country=$16, password=$17,
             status='active', registration_status='active', has_accepted=true, is_user=true, login_enabled=true,
             attendance_tracked=true, deleted_at=NULL
           WHERE id=$18`, [...vals, id[key]]);
      } else {
        const empCode = `NXT${2001 + i}`;
        id[key] = (await client.query(
          `INSERT INTO employees (first_name, last_name, role, department, department_id, designation, company, company_id,
             shift_id, date_of_joining, joining_date, date_of_birth, birth_date, gender, phone, city, state, country, password,
             email, employee_id, status, registration_status, has_accepted, is_user, login_enabled, attendance_tracked)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::date,$10::date::timestamp,$11::date,$11::date,$12,$13,$14,$15,$16,$17,$18,$19,'active','active',true,true,true,true)
           RETURNING id`, [...vals, email, empCode])).rows[0].id;
      }
    }
    // Reporting lines (second pass — managers must exist first).
    for (const [key, , , , dept, , mgr] of PEOPLE) {
      const m = mgr ? id[mgr] : null;
      await client.query(
        `UPDATE employees SET reporting_manager_id=$1, approving_authority_id=$1, manager_id=$1 WHERE id=$2`, [m, id[key]]);
      if (['manager', 'hr_admin', 'admin'].includes(PEOPLE.find(p => p[0] === key)[3]))
        await client.query(`UPDATE departments SET head_id=$1 WHERE id=$2 AND head_id IS NULL`, [id[key], deptId[dept]]);
    }
    const ids = Object.values(id);

    // ── Leave balances ──
    const types = (await client.query(`SELECT id, code FROM leave_types WHERE code IN ('casual','sick','earned')`)).rows;
    const quota = { casual: 12, sick: 10, earned: 15 };
    await client.query(`DELETE FROM leave_balances WHERE employee_id = ANY($1) AND year = $2`, [ids, YEAR]);
    for (const e of ids) for (const t of types)
      await client.query(`INSERT INTO leave_balances (employee_id, leave_type_id, year, available, booked) VALUES ($1,$2,$3,$4,0)`,
        [e, t.id, YEAR, quota[t.code] - between(0, 4)]);

    // ── Holidays ──
    for (const [date, name] of HOLIDAYS) {
      const has = await client.query(`SELECT 1 FROM holidays WHERE date=$1`, [date]);
      if (!has.rows.length)
        await client.query(`INSERT INTO holidays (name, date, year, type) VALUES ($1,$2,$3,'public')`, [name, date, YEAR]);
    }

    // ── Announcements ──
    for (const [title, body, type, pinned] of ANNOUNCEMENTS) {
      const has = await client.query(`SELECT 1 FROM announcements WHERE title=$1`, [title]);
      if (!has.rows.length)
        await client.query(
          `INSERT INTO announcements (title, body, content, type, is_pinned, is_active, priority, posted_by, created_by, created_at)
           VALUES ($1,$2,$2,$3,$4,true,$3,$5,$5, NOW() - ($6 || ' days')::interval)`,
          [title, body, type, pinned, id.priya, between(0, 12)]);
    }

    // ── Leaves (past approved + upcoming pending) ──
    await client.query(`DELETE FROM attendance_sessions WHERE employee_id = ANY($1)`, [ids]);
    await client.query(`DELETE FROM attendance WHERE employee_id = ANY($1)`, [ids]);
    await client.query(`DELETE FROM leaves WHERE employee_id = ANY($1)`, [ids]);

    const leaveDays = new Map(); // employeeId → Set(dates on approved leave)
    const workDaysBack = [];
    for (let d = addDays(TODAY, -1); workDaysBack.length < 36; d = addDays(d, -1)) if (isWorkingDay(d)) workDaysBack.push(ymd(d));
    const workDaysAhead = [];
    for (let d = addDays(TODAY, 2); workDaysAhead.length < 15; d = addDays(d, 1)) if (isWorkingDay(d)) workDaysAhead.push(ymd(d));

    const REASONS = { casual: ['Family function', 'Personal work', 'Visiting hometown'], sick: ['Fever and cold', 'Doctor appointment', 'Not feeling well'], earned: ['Family vacation', 'Wedding in the family'] };
    for (const [key, , , role, , , mgr] of PEOPLE) {
      if (role === 'admin') continue;
      const eid = id[key];
      const approver = mgr ? id[mgr] : id.balaji;
      const set = new Set();
      for (let k = 0; k < between(1, 2); k++) {
        const type = pick(['casual', 'sick', 'casual']);
        const day = pick(workDaysBack);
        if (set.has(day)) continue;
        set.add(day);
        await client.query(
          `INSERT INTO leaves (employee_id, leave_type, start_date, end_date, total_days, reason, status, approved_by, approved_at, created_at)
           VALUES ($1,$2,$3,$3,1,$4,'approved',$5, $3::date - 1, $3::date - 3)`,
          [eid, type, day, pick(REASONS[type]), approver]);
      }
      leaveDays.set(eid, set);
      if (role === 'team_member' || rand() < 0.4) {        // an upcoming request awaiting approval
        const type = pick(['casual', 'earned', 'sick']);
        const start = pick(workDaysAhead.slice(0, 12));
        const len = type === 'earned' ? 2 : 1;
        const end = workDaysAhead[Math.min(workDaysAhead.indexOf(start) + len - 1, workDaysAhead.length - 1)];
        await client.query(
          `INSERT INTO leaves (employee_id, leave_type, start_date, end_date, total_days, reason, status, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,'pending', NOW() - interval '1 day')`,
          [eid, type, start, end, len, pick(REASONS[type])]);
      }
    }

    // ── Attendance history + today's live check-ins ──
    const insertDay = async (eid, day, inH, inM, out) => {
      const late = inH * 60 + inM > 9 * 60 + 30;
      const checkIn = istToUtc(day, inH, inM);
      const checkOut = out ? istToUtc(day, out[0], out[1]) : null;
      const hours = out ? +(((out[0] * 60 + out[1]) - (inH * 60 + inM)) / 60).toFixed(2) : null;
      const mode = rand() < 0.15 ? 'wfh' : 'office';
      const att = await client.query(
        `INSERT INTO attendance (employee_id, date, check_in, check_out, session_started_at, working_hours, status, late_minutes, shift_id, work_mode, source, check_in_location)
         VALUES ($1,$2,$3,$4,$3,$5,$6,$7,$8,$9,'web',$10) RETURNING id`,
        [eid, day, checkIn, checkOut, hours, late ? 'late' : 'present', late ? inH * 60 + inM - 9 * 60 : 0, shift, mode,
         mode === 'wfh' ? 'Work From Home' : 'Saibaba Colony, Coimbatore']);
      await client.query(
        `INSERT INTO attendance_sessions (attendance_id, employee_id, date, check_in, check_out, session_hours, check_in_location)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [att.rows[0].id, eid, day, checkIn, checkOut, hours, mode === 'wfh' ? 'Work From Home' : 'Saibaba Colony, Coimbatore']);
    };

    for (const eid of ids) {
      const onLeave = leaveDays.get(eid) || new Set();
      for (const day of workDaysBack) {
        if (onLeave.has(day) || rand() < 0.03) continue;    // on leave, or a rare unmarked absence
        const lateDay = rand() < 0.12;
        const inH = lateDay ? between(9, 10) : 9;
        const inM = lateDay ? (inH === 9 ? between(35, 59) : between(0, 20)) : between(0, 28);
        await insertDay(eid, day, inH, inM, [between(18, 19), between(0, 45)]);
      }
      // Today: most people are in, a few haven't checked in yet.
      const todayStr = ymd(TODAY);
      if (isWorkingDay(TODAY) && rand() < 0.75 && eid !== id.balaji) {
        const nowMin = TODAY.getHours() * 60 + TODAY.getMinutes();
        const inMin = Math.min(between(9 * 60, 9 * 60 + 45), Math.max(nowMin - 5, 0));
        if (nowMin >= 9 * 60) await insertDay(eid, todayStr, Math.floor(inMin / 60), inMin % 60, null);
      }
    }

    await client.query('COMMIT');
    console.log(`✅ Demo data ready: ${ids.length} employees, ${DEPARTMENTS.length} departments, ${HOLIDAYS.length} holidays.`);
    console.log(`   Log in as any of: ${PEOPLE.map(p => emailOf(p[0])).join(', ')}`);
    console.log(`   Password for all: ${PASSWORD}`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Seed failed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
