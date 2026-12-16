/* Employee transfers: moving someone to another company, business unit,
 * division, department, work location, designation or reporting manager on a
 * date, with the before/after kept as history.
 *
 * employees keeps both the id and (for most of these) a text copy of the
 * name, and screens read either, so a transfer writes both. */

const FIELDS = {
  companyId:          { idCol: 'company_id',           textCol: 'company',      table: 'companies',      label: 'Company' },
  businessUnitId:     { idCol: 'business_unit_id',     textCol: null,           table: 'business_units', label: 'Business unit' },
  divisionId:         { idCol: 'division_id',          textCol: 'division',     table: 'divisions',      label: 'Division' },
  departmentId:       { idCol: 'department_id',        textCol: 'department',   table: 'departments',    label: 'Department' },
  workLocationId:     { idCol: 'work_location_id',     textCol: 'work_location', table: 'work_locations', label: 'Work location' },
  designationId:      { idCol: 'designation_id',       textCol: 'designation',  table: 'designations',   label: 'Designation' },
  reportingManagerId: { idCol: 'reporting_manager_id', textCol: null,           table: 'employees',      label: 'Reporting manager' },
};

async function nameOf(db, table, id) {
  if (!id) return null;
  const q = table === 'employees'
    ? `SELECT TRIM(CONCAT(first_name, ' ', last_name)) AS name FROM employees WHERE id = $1`
    : `SELECT name FROM ${table} WHERE id = $1`;
  return (await db.query(q, [id])).rows[0]?.name ?? null;
}

/** Current values of every transferable field, as { key: { id, name } }. */
async function snapshot(db, employeeId) {
  const cols = Object.values(FIELDS).map(f => f.idCol).join(', ');
  const e = (await db.query(`SELECT ${cols} FROM employees WHERE id = $1`, [employeeId])).rows[0];
  if (!e) return null;
  const out = {};
  for (const [key, f] of Object.entries(FIELDS)) out[key] = { id: e[f.idCol] || null, name: await nameOf(db, f.table, e[f.idCol]) };
  return out;
}

/** Validates the requested changes; returns { key: { id, name } } of what changes. */
async function resolveTargets(db, employeeId, body, current) {
  const to = {};
  for (const [key, f] of Object.entries(FIELDS)) {
    if (body[key] === undefined) continue;
    const id = body[key] || null;
    if (String(id || '') === String(current[key].id || '')) continue;
    if (key === 'reportingManagerId' && id && String(id) === String(employeeId)) {
      throw Object.assign(new Error('Someone cannot report to themselves.'), { status: 400 });
    }
    const name = await nameOf(db, f.table, id);
    if (id && name == null) throw Object.assign(new Error(`${f.label} not found.`), { status: 400 });
    to[key] = { id, name };
  }
  return to;
}

/** Writes the target values onto the employee row and marks the transfer applied. */
async function applyTransfer(db, transfer) {
  const sets = [];
  const params = [];
  for (const [key, v] of Object.entries(transfer.to_values)) {
    const f = FIELDS[key];
    if (!f) continue;
    params.push(v.id); sets.push(`${f.idCol} = $${params.length}`);
    if (f.textCol) { params.push(v.name); sets.push(`${f.textCol} = $${params.length}`); }
  }
  if (sets.length) {
    params.push(transfer.employee_id);
    await db.query(`UPDATE employees SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${params.length}`, params);
  }
  await db.query(`UPDATE employee_transfers SET status = 'applied', applied_at = NOW() WHERE id = $1`, [transfer.id]);
}

/** Daily: apply every scheduled transfer whose date has come. */
async function applyDueTransfers(db) {
  const due = (await db.query(
    `SELECT * FROM employee_transfers WHERE status = 'scheduled' AND effective_date <= CURRENT_DATE ORDER BY effective_date, created_at`)).rows;
  for (const t of due) await applyTransfer(db, t);
  return due.length;
}

module.exports = { FIELDS, snapshot, resolveTargets, applyTransfer, applyDueTransfers };
