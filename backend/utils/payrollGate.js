/* Payroll safety gates, shared by the lock and mark-paid routes.
 * Returns an error message when the payslip must not move forward, else null. */
const pool = require('../db');

async function activeHold(db, employeeId, year, month) {
  return (await db.query(
    `SELECT reason FROM payroll_holds WHERE employee_id=$1 AND pay_year=$2 AND pay_month=$3 AND released_at IS NULL`,
    [employeeId, year, month])).rows[0] || null;
}

async function gateMessage(payslipId, { forLock = false, db = pool } = {}) {
  const slip = (await db.query('SELECT employee_id, pay_year, pay_month FROM payroll_payslips WHERE id=$1', [payslipId])).rows[0];
  if (!slip) return null;                       // the route reports "not found" itself
  const hold = await activeHold(db, slip.employee_id, slip.pay_year, slip.pay_month);
  if (hold) return `This salary is on hold (${hold.reason}). Release the hold in Run Safety before continuing.`;
  if (forLock) {
    const cfg = (await db.query('SELECT require_two_person FROM payroll_safety_settings WHERE id=1')).rows[0];
    if (cfg?.require_two_person) {
      const s = (await db.query('SELECT status FROM payroll_run_signoffs WHERE pay_year=$1 AND pay_month=$2', [slip.pay_year, slip.pay_month])).rows[0];
      if (s?.status !== 'approved') return 'This month’s payroll needs a second person’s approval before payslips can be locked. Use Run Safety → Sign-off.';
    }
  }
  return null;
}

module.exports = { gateMessage, activeHold };
