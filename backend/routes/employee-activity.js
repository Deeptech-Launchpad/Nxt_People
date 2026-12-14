const express = require('express');
const router = express.Router();
const pool = require('../db');
const { protect } = require('../middleware/auth');
const { isFullAccess, isManager, ROLES } = require('../utils/roles');
const { serverError } = require('../utils/serverError');

/* Everything that has happened to one person's record, in one list.
 *
 * The question this answers is the one HR actually asks: "when did they send
 * their PAN card", "who changed their designation", "when did they last take
 * leave". Today each of those lives on a different screen, and half of them
 * are only answerable by someone with database access.
 *
 * WHERE THE EVENTS COME FROM
 *
 * audit_log holds record changes with their old and new values, but it is
 * keyed by the id of the thing that changed — a leave row, a shift request —
 * so a leave approval carries no reference to whose leave it was. Building
 * the timeline from audit_log alone would show employee edits and nothing
 * else. So the domain tables are read directly and folded in beside it.
 *
 * WHAT IS DELIBERATELY LEFT OUT
 *
 * Attendance. Two punches a day for four years is not a timeline, it is a
 * flood that buries the twelve events somebody came here to find. Attendance
 * has its own screens, which are better at it.
 *
 * WHO SEES WHAT
 *
 * Everything here is already visible to the reader somewhere else — the
 * timeline collects it rather than revealing it. Except pay, which is not,
 * and which stays with full access.
 */
router.use(protect);

const mayRead = async (req, employeeId) => {
  if (String(req.user._id) === String(employeeId)) return true;
  if (isFullAccess(req.user.role)) return true;
  if (isManager(req.user.role)) {
    const r = await pool.query(
      `SELECT 1 FROM employees WHERE id = $1 AND (reporting_manager_id = $2 OR approving_authority_id = $2)`,
      [employeeId, req.user._id]);
    return r.rows.length > 0;
  }
  return false;
};

/* The fields worth announcing when they change. An edit that touched a
 * seating location is not a career event; a change of manager, designation or
 * status is. Everything else is folded into a single "profile updated" so the
 * list stays readable. */
const NOTABLE = {
  designation: 'Designation', department: 'Department', role: 'Role',
  status: 'Employee status', workLocation: 'Location',
  reportingManager: 'Reporting manager', reportingManagerId: 'Reporting manager',
  employmentType: 'Employment type', exitDate: 'Date of exit',
  shiftId: 'Shift', isRemote: 'Remote working',
  work_location: 'Location', reporting_manager_id: 'Reporting manager',
  approving_authority_id: 'Approving authority', employment_type: 'Employment type',
  exit_date: 'Date of exit', shift_id: 'Shift', is_remote: 'Remote working',
};

router.get('/:employeeId', async (req, res) => {
  try {
    if (!(await mayRead(req, req.params.employeeId))) {
      return res.status(403).json({ success: false, message: 'Not your record' });
    }
    const id = req.params.employeeId;
    const full = isFullAccess(req.user.role);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 60, 1), 200);

    const emp = (await pool.query(
      `SELECT employee_id AS "employeeCode", first_name AS "firstName", last_name AS "lastName",
              date_of_joining AS "joined", created_at AS "created", exit_date AS "exitDate",
              status
         FROM employees WHERE id = $1`, [id])).rows[0];
    if (!emp) return res.status(404).json({ success: false, message: 'No such employee' });

    const events = [];
    const push = (e) => { if (e.at) events.push(e); };
    const who = (r) => (r?.actorFirst ? `${r.actorFirst} ${r.actorLast || ''}`.trim() : null);

    /* ── the two fixed points ─────────────────────────────────────────── */
    push({
      at: emp.joined || emp.created, kind: 'joined', icon: 'user',
      title: 'Joined the company',
      detail: emp.employeeCode ? `Employee ID ${emp.employeeCode}` : null,
      career: true,
    });
    if (emp.exitDate) {
      push({ at: emp.exitDate, kind: 'exit', icon: 'exit', title: 'Last working day', career: true });
    }

    /* ── documents ────────────────────────────────────────────────────── */
    // team_incharge sees the rest of this timeline for a direct report but
    // not this section: documents.js's isPrivilegedFor() gives team_incharge
    // no document access at all, and this file's own header says why that
    // matters here — "everything in this feed is already visible to the
    // reader somewhere else." A document entry would no longer be true to
    // that once team_incharge lost the only route that actually shows one.
    if (req.user.role !== ROLES.TEAM_INCHARGE) {
      const docs = await pool.query(
        `SELECT d.name, d.type, d.created_at AS at, d.file_missing AS "missing",
                a.first_name AS "actorFirst", a.last_name AS "actorLast"
           FROM employee_documents d
           LEFT JOIN employees a ON a.id = d.uploaded_by
          WHERE d.employee_id = $1 ORDER BY d.created_at DESC LIMIT 100`, [id]);
      docs.rows.forEach(r => push({
        at: r.at, kind: 'document', icon: 'file',
        title: `Document submitted — ${r.name}`,
        detail: r.missing ? 'The file is no longer on the server' : null,
        actor: who(r),
      }));
    }

    /* ── leave ────────────────────────────────────────────────────────── */
    const leaves = await pool.query(
      `SELECT l.leave_type AS "leaveType", l.start_date AS "startDate", l.end_date AS "endDate",
              l.status, l.created_at AS at, l.total_days AS days
         FROM leaves l WHERE l.employee_id = $1 ORDER BY l.created_at DESC LIMIT 60`, [id]);
    leaves.rows.forEach(r => push({
      at: r.at, kind: 'leave', icon: 'calendar',
      title: `${r.leaveType || 'Leave'} applied`,
      detail: `${r.days || ''} day(s) from ${String(r.startDate).slice(0, 10)}`.trim(),
      status: r.status,
    }));

    /* ── corrections and on duty ──────────────────────────────────────── */
    const regs = await pool.query(
      `SELECT to_char(date, 'YYYY-MM-DD') AS day, reason, status, created_at AS at
         FROM attendance_regularizations WHERE employee_id = $1
        ORDER BY created_at DESC LIMIT 40`, [id]);
    regs.rows.forEach(r => push({
      at: r.at, kind: 'regularization', icon: 'clock',
      title: `Attendance correction requested for ${r.day}`,
      detail: r.reason, status: r.status,
    }));

    const od = await pool.query(
      `SELECT start_date::text AS "startDate", end_date::text AS "endDate",
              request_type AS "requestType", status, created_at AS at
         FROM on_duty_requests WHERE employee_id = $1 ORDER BY created_at DESC LIMIT 40`, [id]);
    od.rows.forEach(r => push({
      at: r.at, kind: 'onduty', icon: 'briefcase',
      title: 'On duty requested',
      detail: `${String(r.requestType || '').replace(/_/g, ' ')} · ${r.startDate}${r.endDate !== r.startDate ? ` to ${r.endDate}` : ''}`,
      status: r.status,
    }));

    /* ── record changes, from the audit trail ─────────────────────────── */
    const audit = await pool.query(
      `SELECT l.action, l.resource, l.changes, l.created_at AS at,
              a.first_name AS "actorFirst", a.last_name AS "actorLast"
         FROM audit_log l
         LEFT JOIN employees a ON a.id = l.actor_id
        WHERE l.resource_id = $1::text
        ORDER BY l.created_at DESC LIMIT 80`, [id]);

    audit.rows.forEach(r => {
      const c = r.changes || {};
      /* A change set names the fields it touched. The notable ones get their
       * own line with the before and after; the rest collapse into one entry,
       * because "profile updated" twelve times tells nobody anything. */
      /* Employee edits are stored as { fields: [{ field, from, to }] }.
       * Older audit producers used object keys, so both shapes remain
       * readable. Without this normalization every real employee edit was
       * reduced to the generic summary and career changes disappeared. */
      const fieldRows = Array.isArray(c.fields)
        ? c.fields.filter(f => f && typeof f === 'object')
        : Object.keys(c).filter(k => !['summary', 'fields'].includes(k))
          .map(field => ({ field, ...(c[field] && typeof c[field] === 'object' ? c[field] : {}) }));
      const notable = fieldRows.filter(f => NOTABLE[f.field]);

      if (notable.length) {
        notable.forEach(f => {
          const confirmed = f.field === 'status'
            && /^(active|confirmed)$/i.test(String(f.to || ''))
            && /probation/i.test(String(f.from || ''));
          push({
            at: r.at, kind: 'change', icon: 'edit',
            title: confirmed ? 'Employment confirmed' : `${NOTABLE[f.field]} changed`,
            detail: f.from !== undefined || f.to !== undefined
              ? `${f.from ?? 'Not set'} → ${f.to ?? 'Not set'}`
              : null,
            actor: who(r),
            career: true,
          });
        });
      } else if (c.summary) {
        push({
          at: r.at, kind: r.resource === 'Employee document' ? 'document' : 'change',
          icon: r.resource === 'Employee document' ? 'file' : 'edit',
          title: c.summary, actor: who(r),
        });
      } else if (fieldRows.length) {
        push({
          at: r.at, kind: 'change', icon: 'edit',
          title: `Profile updated`,
          detail: `${fieldRows.length} field${fieldRows.length === 1 ? '' : 's'} changed`,
          actor: who(r),
        });
      }
    });

    /* ── transfers and earlier stints (rehire) ────────────────────────── */
    const LABELS = { companyId: 'Company', businessUnitId: 'Business unit', divisionId: 'Division', departmentId: 'Department',
      workLocationId: 'Work location', designationId: 'Designation', reportingManagerId: 'Reporting manager' };
    const transfers = await pool.query(
      `SELECT effective_date AS at, from_values, to_values, reason, status FROM employee_transfers
        WHERE employee_id = $1 AND status <> 'cancelled' ORDER BY effective_date DESC LIMIT 40`, [id]).catch(() => ({ rows: [] }));
    transfers.rows.forEach(r => push({
      at: r.at, kind: 'change', icon: 'edit',
      title: r.reason === 'Rehire' ? 'New role on rehire' : (r.status === 'scheduled' ? 'Transfer scheduled' : 'Transferred'),
      detail: Object.entries(r.to_values || {}).map(([k, v]) => `${LABELS[k] || k}: ${r.from_values?.[k]?.name || 'Not set'} → ${v?.name || 'Not set'}`).join(' · ')
        + (r.reason && r.reason !== 'Rehire' ? ` (${r.reason})` : ''),
      career: true,
    }));
    const tenures = await pool.query(
      `SELECT employee_code, joined_on, exited_on, exit_status, designation, rehired_on FROM employee_tenures WHERE employee_id = $1`, [id]).catch(() => ({ rows: [] }));
    tenures.rows.forEach(r => {
      push({ at: r.joined_on, kind: 'joined', icon: 'user', title: 'Joined (earlier stint)', detail: [r.employee_code, r.designation].filter(Boolean).join(' · '), career: true });
      push({ at: r.exited_on, kind: 'exit', icon: 'exit', title: `Left (${r.exit_status || 'exited'})`, career: true });
      push({ at: r.rehired_on, kind: 'change', icon: 'user', title: 'Rehired', detail: 'Earlier service kept in history', career: true });
    });

    /* ── pay, for full access only ────────────────────────────────────── */
    const self = String(req.user._id) === String(id);
    if (full || self) {
      const pay = await pool.query(
        `SELECT effective_from AS at, ctc_annual AS ctc, created_at AS "createdAt"
           FROM salary_structures WHERE employee_id = $1 ORDER BY effective_from DESC LIMIT 20`, [id]);
      pay.rows.forEach(r => push({
        at: r.at || r.createdAt, kind: 'pay', icon: 'money',
        title: 'Salary structure recorded',
        detail: r.ctc ? `CTC ${Number(r.ctc).toLocaleString('en-IN')}` : null,
        restricted: true,
        career: true,
      }));
    }

    events.sort((a, b) => new Date(b.at) - new Date(a.at));

    res.json({
      success: true,
      data: events.slice(0, limit),
      total: events.length,
      employee: { employeeCode: emp.employeeCode, firstName: emp.firstName, lastName: emp.lastName },
      /* Said plainly rather than left for somebody to wonder about, because
       * an activity list that silently omits a whole category is worse than
       * one that says what it does not cover. */
      note: 'Check-ins and check-outs are not listed here — see Attendance for those.',
    });
  } catch (err) { serverError(res, err); }
});

module.exports = router;
