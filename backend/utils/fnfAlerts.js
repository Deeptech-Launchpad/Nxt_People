/* Daily F&F deadline alert. The Code on Wages wants the final settlement paid
 * within two working days (fnf_rules.deadline_working_days) of the last day.
 * Every morning, HR gets one notification per unpaid settlement that is due
 * today or tomorrow, or already late. Each report is alerted at most once a
 * day. Reports with no stored due date (settlement never computed) get one
 * worked out from the last working day. */
const pool = require('../db');
const { createNotification } = require('../routes/notifications');
const { getFnfRules, addWorkingDays } = require('./finalSettlement');

const HR = ['admin', 'director', 'hr_admin'];

async function sweepFnfDeadlines(today = new Date().toLocaleDateString('en-CA')) {
  const rules = await getFnfRules(pool);
  const rows = (await pool.query(
    `SELECT r.id, r.fnf_due_by::text AS due_by,
            COALESCE(r.final_relieving_date, r.proposed_relieving_date)::text AS lwd,
            TRIM(CONCAT(e.first_name, ' ', e.last_name)) AS name
       FROM exit_interview_reports r JOIN employees e ON e.id = r.employee_id
      WHERE r.overall_status <> 'cancelled' AND r.fnf_status <> 'PAID'
        AND COALESCE(r.final_relieving_date, r.proposed_relieving_date) IS NOT NULL
        AND COALESCE(r.final_relieving_date, r.proposed_relieving_date) <= $1::date + 7
        AND (r.fnf_alert_sent_at IS NULL OR r.fnf_alert_sent_at::date < $1::date)`, [today])).rows;
  if (!rows.length) return { checked: 0, sent: 0 };

  const tomorrow = new Date(today + 'T00:00:00'); tomorrow.setDate(tomorrow.getDate() + 1);
  const tom = tomorrow.toLocaleDateString('en-CA');
  const hr = (await pool.query(
    `SELECT id FROM employees WHERE role = ANY($1) AND deleted_at IS NULL AND status NOT IN ('inactive','resigned','terminated')`, [HR])).rows;

  let sent = 0;
  for (const r of rows) {
    const dueBy = r.due_by || await addWorkingDays(r.lwd, rules.deadlineWorkingDays);
    if (dueBy > tom) continue;
    const late = dueBy < today;
    const title = late ? 'F&F settlement overdue' : 'F&F settlement due';
    const msg = late
      ? `${r.name}'s full & final settlement was due on ${dueBy} and is not paid yet.`
      : `${r.name}'s full & final settlement is due ${dueBy === today ? 'today' : 'tomorrow'} (${dueBy}).`;
    for (const h of hr) await createNotification(h.id, 'alert', title, msg, `/exit-interview/${r.id}`);
    await pool.query(`UPDATE exit_interview_reports SET fnf_alert_sent_at = NOW(), fnf_due_by = COALESCE(fnf_due_by, $2) WHERE id = $1`, [r.id, dueBy]);
    sent += 1;
  }
  return { checked: rows.length, sent };
}

module.exports = { sweepFnfDeadlines };
