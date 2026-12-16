/* Document expiry reminders. Each document with an expiry date gets one
 * reminder at each step of document_expiry_rules.alert_days (60, 30, 7 days
 * before by default) and one when it has expired. The employee is told, and
 * HR too when notify_hr is on. expiry_alert_step remembers the last step sent
 * so a step is never repeated. */
const pool = require('../db');
const { createNotification } = require('../routes/notifications');

const HR = ['admin', 'director', 'hr_admin'];

async function getExpiryRules(db = pool) {
  const r = (await db.query(`SELECT alert_days, notify_hr FROM document_expiry_rules WHERE id = 1`).catch(() => ({ rows: [] }))).rows[0];
  const days = (r?.alert_days || [60, 30, 7]).map(Number).filter(n => n > 0).sort((a, b) => b - a);
  return { alertDays: days, notifyHr: r ? r.notify_hr : true };
}

/** The step a document is in today: a number of days (the smallest
 * alert_days at or above the days left), 0 once expired, or null if not yet
 * inside any window. */
function stepFor(daysLeft, alertDays) {
  if (daysLeft < 0) return 0;
  const inside = alertDays.filter(d => daysLeft <= d);
  return inside.length ? Math.min(...inside) : null;
}

async function sweepDocumentExpiry() {
  const rules = await getExpiryRules();
  const max = Math.max(0, ...rules.alertDays);
  const docs = (await pool.query(
    `SELECT d.id, d.name, d.employee_id, d.expires_on::text AS expires_on, d.expiry_alert_step,
            (d.expires_on - CURRENT_DATE) AS days_left,
            TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS emp_name
       FROM employee_documents d JOIN employees e ON e.id = d.employee_id
      WHERE d.expires_on IS NOT NULL AND d.expires_on <= CURRENT_DATE + $1::int
        AND e.deleted_at IS NULL AND e.status NOT IN ('inactive','resigned','terminated','relieved')`, [max])).rows;
  if (!docs.length) return { checked: 0, sent: 0 };
  const hr = rules.notifyHr ? (await pool.query(
    `SELECT id FROM employees WHERE role = ANY($1) AND deleted_at IS NULL AND status NOT IN ('inactive','resigned','terminated','relieved')`, [HR])).rows : [];

  let sent = 0;
  for (const d of docs) {
    const step = stepFor(Number(d.days_left), rules.alertDays);
    if (step === null) continue;
    // Steps only go down (60 → 30 → 7 → 0). Already told at this step or a later one.
    if (d.expiry_alert_step !== null && d.expiry_alert_step <= step) continue;
    const expired = step === 0;
    const when = expired ? `expired on ${d.expires_on}` : `expires on ${d.expires_on} (${d.days_left} day${Number(d.days_left) === 1 ? '' : 's'} left)`;
    await createNotification(d.employee_id, 'alert', expired ? 'Document expired' : 'Document expiring',
      `Your ${d.name} ${when}. Upload the renewed copy in your documents.`, '/documents').catch(() => {});
    for (const h of hr) {
      if (String(h.id) === String(d.employee_id)) continue;
      await createNotification(h.id, 'alert', expired ? 'Employee document expired' : 'Employee document expiring',
        `${d.emp_name}'s ${d.name} ${when}.`, `/employees/${d.employee_id}?tab=files`).catch(() => {});
    }
    await pool.query(`UPDATE employee_documents SET expiry_alert_step = $2, expiry_alerted_at = NOW() WHERE id = $1`, [d.id, step]);
    sent += 1;
  }
  return { checked: docs.length, sent };
}

module.exports = { sweepDocumentExpiry, getExpiryRules, stepFor };
