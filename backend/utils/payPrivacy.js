/* Pay privacy (#172): HR can stop managers seeing their team's pay amounts.
 * Default is unchanged (managers may see). Applied to the manager-reachable
 * payslip and team-payroll routes. */
const pool = require('../db');
const { isFullAccess } = require('./roles');

async function managerPayGate(req, res, next) {
  try {
    if (isFullAccess(req.user.role)) return next();
    const r = await pool.query('SELECT managers_see_team_pay FROM privacy_settings WHERE id = 1');
    if (r.rows[0] && r.rows[0].managers_see_team_pay === false) {
      return res.status(403).json({ success: false, message: 'Pay details are limited to HR in your organization.' });
    }
    next();
  } catch (e) { next(); }          // table missing on an older database: behave as before
}
module.exports = { managerPayGate };
