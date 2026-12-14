/* "Salary credited" alert: an in-app notification and an email to the
 * employee when HR marks a payslip paid. Best-effort: a failed email never
 * undoes the payment status. */
const pool = require('../db');
const logger = require('../logger');
const { createNotification } = require('../routes/notifications');
const { sendMail } = require('./mailer');

const MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const inr = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function notifySalaryCredited(payslipId) {
  try {
    const p = (await pool.query(
      `SELECT p.employee_id, p.pay_month, p.pay_year, p.net_pay, e.email, e.first_name, e.bank_account
         FROM payroll_payslips p JOIN employees e ON e.id = p.employee_id WHERE p.id = $1 AND p.status = 'paid'`, [payslipId])).rows[0];
    if (!p) return;
    const period = `${MONTHS[p.pay_month]} ${p.pay_year}`;
    const acct = p.bank_account ? ` to your account ending ${String(p.bank_account).slice(-4)}` : '';
    await createNotification(p.employee_id, 'info', 'Salary credited',
      `Your ${period} salary of Rs. ${inr(p.net_pay)} has been paid${acct}.`, '/payroll/my');
    if (p.email) {
      const company = process.env.COMPANY_NAME || 'AltiusNxt';
      await sendMail({
        to: p.email,
        subject: `Salary credited for ${period}`,
        html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto">
          <h2 style="color:#0f172a">${esc(company)}: salary credited</h2>
          <p>Hi ${esc(p.first_name || '')},</p>
          <p>Your salary for <strong>${period}</strong> has been paid${esc(acct)}.</p>
          <p style="font-size:18px"><strong>Net pay: Rs. ${inr(p.net_pay)}</strong></p>
          <p>Your payslip is in Nxt People under My Pay.</p>
        </div>`,
      });
    }
  } catch (err) {
    logger.error({ err: err.message, payslipId }, 'Salary credited alert failed');
  }
}

module.exports = { notifySalaryCredited };
