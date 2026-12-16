/* utils/letters.js — letters from templates, and their electronic signature.
 *
 * A template is plain text with {{placeholders}}. Paragraphs are separated
 * by a blank line, "- " starts a bullet and **text** is bold. Issuing a
 * letter fills the placeholders from the employee's record (plus any
 * {{input.*}} values HR typed), draws a PDF, stores it in the employee's
 * encrypted document folder and records an 'issued' event.
 *
 * A letter that needs a signature waits for the employee: they type their
 * name and agree, and a second PDF is made with the signature block filled
 * in and a certificate page listing the SHA-256 of the original, the time,
 * IP address, device and the full event trail.
 */
const crypto = require('crypto');
const pool = require('../db');
const store = require('./documentStore');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const longDate = (iso) => {
  if (!iso || !DATE_RE.test(String(iso).slice(0, 10))) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};
const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const money = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 }));
const istStamp = (t) => `${new Date(t).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})} IST`;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

/* What a template may use. {{input.anything}} is also allowed: HR is asked
 * for those values when issuing. */
const PLACEHOLDERS = [
  ['employee.name', 'Full name'],
  ['employee.firstName', 'First name'],
  ['employee.lastName', 'Last name'],
  ['employee.code', 'Employee ID'],
  ['employee.designation', 'Designation'],
  ['employee.department', 'Department'],
  ['employee.location', 'Work location'],
  ['employee.email', 'Work email'],
  ['employee.joiningDate', 'Joining date'],
  ['employee.exitDate', 'Last working day'],
  ['employee.managerName', 'Reporting manager'],
  ['salary.ctcAnnual', 'Annual CTC'],
  ['salary.ctcMonthly', 'Monthly CTC'],
  ['company.name', 'Company name'],
  ['company.address', 'Company address'],
  ['letter.date', 'Letter date'],
  ['letter.refNo', 'Letter reference number'],
  ['signatory.name', 'Signatory name'],
  ['signatory.designation', 'Signatory designation'],
];
const KNOWN = new Set(PLACEHOLDERS.map(([k]) => k));
const TOKEN_RE = /\{\{\s*([\w.]+)\s*\}\}/g;

const DOC_TYPE = { appointment: 'offer_letter', offer: 'offer_letter', relieving: 'experience', experience: 'experience', increment: 'contract', confirmation: 'contract' };

function tokensIn(text) {
  return [...new Set([...String(text || '').matchAll(TOKEN_RE)].map(m => m[1]))];
}

/** Placeholders a template uses that the system does not know. */
function unknownTokens(text) {
  return tokensIn(text).filter(t => !KNOWN.has(t) && !/^input\.\w+$/.test(t));
}

/** The {{input.x}} names a template asks HR for. */
function inputKeys(...texts) {
  return [...new Set(texts.flatMap(tokensIn).filter(t => t.startsWith('input.')).map(t => t.slice(6)))];
}

function formatInput(key, value) {
  const v = String(value ?? '').trim();
  if (!v) return '';
  if (DATE_RE.test(v)) return longDate(v);
  if (/ctc|amount|salary|pay/i.test(key) && /^\d+(\.\d+)?$/.test(v)) return money(v);
  return v;
}

async function loadEmployee(employeeId, db = pool) {
  const e = (await db.query(
    `SELECT e.id, e.employee_id AS code, e.first_name, e.last_name, e.designation, e.department, e.work_location,
            e.company, COALESCE(e.official_email, e.email) AS work_email, e.personal_email, e.email,
            e.login_enabled, e.status, e.document_folder,
            COALESCE(e.date_of_joining, e.joining_date::date)::text AS joined, e.exit_date::text AS exit_date,
            NULLIF(TRIM(CONCAT(m.first_name, ' ', m.last_name)), '') AS manager
       FROM employees e LEFT JOIN employees m ON m.id = e.reporting_manager_id
      WHERE e.id = $1 AND e.deleted_at IS NULL`, [employeeId])).rows[0];
  if (!e) throw bad('Employee not found', 404);
  return e;
}

async function buildContext(employeeId, extra = {}, db = pool) {
  const e = await loadEmployee(employeeId, db);
  const ctc = (await db.query(
    `SELECT ctc_annual FROM salary_structures WHERE employee_id = $1 AND effective_from <= CURRENT_DATE
      ORDER BY effective_from DESC, created_at DESC LIMIT 1`, [employeeId])).rows[0]?.ctc_annual;
  const name = `${e.first_name || ''} ${e.last_name || ''}`.trim();
  const ctx = {
    'employee.name': name,
    'employee.firstName': e.first_name || '',
    'employee.lastName': e.last_name || '',
    'employee.code': e.code || '',
    'employee.designation': e.designation || '',
    'employee.department': e.department || '',
    'employee.location': e.work_location || '',
    'employee.email': e.work_email || '',
    'employee.joiningDate': longDate(e.joined),
    'employee.exitDate': longDate(e.exit_date),
    'employee.managerName': e.manager || '',
    'salary.ctcAnnual': ctc ? money(ctc) : '',
    'salary.ctcMonthly': ctc ? money(Number(ctc) / 12) : '',
    'company.name': e.company || process.env.COMPANY_NAME || '',
    'company.address': process.env.COMPANY_ADDRESS || '',
    'letter.date': longDate(todayIso()),
  };
  for (const [k, v] of Object.entries(extra || {})) {
    if (/^\w+$/.test(k)) ctx[`input.${k}`] = formatInput(k, v);
  }
  return { ctx, employee: e, name };
}

/** Fill placeholders; returns the text and the names left empty. */
function render(text, ctx) {
  const missing = new Set();
  const out = String(text || '').replace(TOKEN_RE, (_, key) => {
    const v = ctx[key];
    if (v === undefined || v === null || v === '') { missing.add(key); return `[${key}]`; }
    return String(v);
  });
  return { text: out, missing: [...missing] };
}

const LABELS = Object.fromEntries(PLACEHOLDERS);
const missingLabel = (keys) => keys.map(k => LABELS[k] || (k.startsWith('input.') ? k.slice(6) : k)).join(', ');

/* ── PDF ─────────────────────────────────────────────────────────────── */

function toBuffer(draw) {
  const PDFDocument = require('pdfkit');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 56, bottom: 64, left: 64, right: 64 }, bufferPages: true, info: { Producer: 'NXT People', Creator: 'NXT People' } });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try { draw(doc); } catch (err) { reject(err); return; }
    doc.end();
  });
}

const INK = '#17113d';
const MUTED = '#6b6b7b';

function paragraph(doc, text, opts = {}) {
  const segs = String(text).split('**').map((s, i) => ({ s, bold: i % 2 === 1 })).filter(x => x.s);
  if (!segs.length) return;
  segs.forEach((x, i) => {
    doc.font(x.bold ? 'Helvetica-Bold' : 'Helvetica').text(x.s, { lineGap: 3, continued: i < segs.length - 1, ...opts });
  });
}

function drawBody(doc, body) {
  doc.fontSize(11).fillColor('#222');
  for (const block of String(body).replace(/\r\n/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    if (lines.every(l => /^\s*-\s+/.test(l))) {
      for (const l of lines) {
        const y = doc.y;
        doc.font('Helvetica').text('•', doc.page.margins.left + 6, y, { lineGap: 3 });
        doc.x = doc.page.margins.left + 20;
        doc.y = y;
        paragraph(doc, l.replace(/^\s*-\s+/, ''));
        doc.moveDown(0.15);
      }
    } else {
      paragraph(doc, lines.join('\n'));
    }
    doc.x = doc.page.margins.left;
    doc.moveDown(0.8);
  }
}

function drawLetter(doc, L) {
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;

  // Letterhead
  doc.font('Helvetica-Bold').fontSize(18).fillColor(INK).text(L.company || 'Company', left, doc.page.margins.top);
  if (L.address) doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(L.address, { width });
  const ruleY = doc.y + 6;
  doc.moveTo(left, ruleY).lineTo(left + width, ruleY).lineWidth(1.2).strokeColor('#2a2260').stroke();
  doc.y = ruleY + 14;

  const y = doc.y;
  doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(`Ref: ${L.refNo}`, left, y);
  doc.text(`Date: ${L.date}`, left, y, { width, align: 'right' });
  doc.x = left;
  doc.moveDown(1.6);

  doc.font('Helvetica-Bold').fontSize(14).fillColor(INK).text(L.title, { width, align: 'center' });
  doc.moveDown(1.2);

  drawBody(doc, L.body);

  // Company signatory
  doc.moveDown(0.6);
  if (doc.y > doc.page.height - 200) doc.addPage();
  doc.font('Helvetica').fontSize(11).fillColor('#222').text(`For ${L.company || 'the company'},`);
  doc.moveDown(2.2);
  doc.font('Helvetica-Bold').text(L.signatoryName || 'HR Department');
  if (L.signatoryDesignation) doc.font('Helvetica').fillColor(MUTED).text(L.signatoryDesignation);

  if (L.requiresSignature) {
    doc.moveDown(1.6);
    if (doc.y > doc.page.height - 170) doc.addPage();
    const top = doc.y;
    doc.rect(left, top, width, 92).lineWidth(0.8).strokeColor('#d8d6e6').stroke();
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text('Employee acknowledgement', left + 12, top + 10);
    doc.font('Helvetica').fontSize(9.5).fillColor('#333').text('I have read this letter and accept its contents.', left + 12, doc.y + 3);
    if (L.signed) {
      doc.font('Helvetica-Oblique').fontSize(16).fillColor('#1d3f9a').text(L.signed.name, left + 12, doc.y + 8);
      doc.font('Helvetica').fontSize(8.5).fillColor(MUTED)
        .text(`Signed electronically by ${L.signed.name} on ${istStamp(L.signed.at)} · see the signature certificate`, left + 12, doc.y + 2, { width: width - 24 });
    } else {
      doc.font('Helvetica').fontSize(9.5).fillColor(MUTED)
        .text(`Name: ${L.employeeName}        Signature: ______________________        Date: ____________`, left + 12, doc.y + 18, { width: width - 24 });
      doc.fontSize(8).text('To be signed electronically in NXT People.', left + 12, doc.y + 4);
    }
    doc.x = left;
    doc.y = top + 100;
  }

  if (L.signed) drawCertificate(doc, L);

  // Footer on every page
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).fillColor('#9a9aa8')
      .text(`${L.refNo} · Page ${i + 1} of ${range.count}`, left, doc.page.height - 40, { width, align: 'center' });
    doc.page.margins.bottom = bottom;
  }
}

function drawCertificate(doc, L) {
  doc.addPage();
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text('Electronic signature certificate', left, doc.page.margins.top);
  doc.font('Helvetica').fontSize(9.5).fillColor(MUTED).text('This page records how and when this letter was signed. It is part of the signed document.', { width });
  doc.moveDown(1);
  const row = (k, v, mono) => {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#333').text(k, left, y, { width: 150 });
    doc.font(mono ? 'Courier' : 'Helvetica').fontSize(mono ? 8.5 : 9.5).fillColor('#222').text(v || '—', left + 155, y, { width: width - 155 });
    doc.x = left;
    doc.moveDown(0.5);
  };
  row('Letter', `${L.title} (${L.refNo})`);
  row('Issued to', `${L.employeeName}${L.employeeCode ? ` · ${L.employeeCode}` : ''}`);
  row('Issued on', istStamp(L.issuedAt));
  row('Signed as', L.signed.name);
  row('Signed on', istStamp(L.signed.at));
  row('IP address', L.signed.ip);
  row('Device', L.signed.userAgent);
  row('Consent', 'The signer agreed: "I have read this letter and accept its contents."');
  row('Original SHA-256', L.originalSha256, true);
  doc.moveDown(0.8);
  doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Event trail');
  doc.moveDown(0.4);
  for (const ev of L.events || []) {
    doc.font('Helvetica').fontSize(9).fillColor('#333')
      .text(`${istStamp(ev.at)}   ${ev.label}${ev.actor ? ` — ${ev.actor}` : ''}${ev.ip ? ` · IP ${ev.ip}` : ''}`, left, doc.y, { width });
    doc.moveDown(0.25);
  }
}

const EVENT_LABELS = {
  issued: 'Letter issued', emailed: 'Emailed to the employee', viewed: 'Opened by the employee', reminded: 'Reminder sent',
  signed: 'Signed electronically', declined: 'Declined by the employee', voided: 'Withdrawn by HR', fulfilled: 'Sent against a letter request',
};

async function eventsFor(letterId, db = pool) {
  const r = await db.query(
    `SELECT ev.event, ev.at, ev.ip, ev.detail, NULLIF(TRIM(CONCAT(a.first_name, ' ', a.last_name)), '') AS actor
       FROM letter_events ev LEFT JOIN employees a ON a.id = ev.actor_id
      WHERE ev.letter_id = $1 ORDER BY ev.at, ev.id`, [letterId]);
  return r.rows.map(e => ({ ...e, label: EVENT_LABELS[e.event] || e.event }));
}

async function logEvent(letterId, event, { actorId = null, ip = null, userAgent = null, detail = null } = {}, db = pool) {
  await db.query(`INSERT INTO letter_events (letter_id, event, actor_id, ip, user_agent, detail) VALUES ($1,$2,$3,$4,$5,$6)`,
    [letterId, event, actorId, ip, userAgent ? String(userAgent).slice(0, 500) : null, detail ? JSON.stringify(detail) : null]);
}

/** Letter fields for drawing, from a generated_letters row. */
function pdfFields(row, emp, extra = {}) {
  return {
    company: emp.company || process.env.COMPANY_NAME || '',
    address: process.env.COMPANY_ADDRESS || '',
    refNo: row.ref_no,
    date: longDate(new Date(row.issued_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })),
    title: row.title,
    body: row.body,
    signatoryName: row.signatory_name,
    signatoryDesignation: row.signatory_designation,
    requiresSignature: row.requires_signature,
    employeeName: `${emp.first_name || ''} ${emp.last_name || ''}`.trim(),
    employeeCode: emp.code,
    issuedAt: row.issued_at,
    ...extra,
  };
}

/* ── Storage ─────────────────────────────────────────────────────────── */

async function storePdf(emp, buffer, { name, type, uploadedBy }, db = pool) {
  const employee = { employeeId: emp.code, firstName: emp.first_name, lastName: emp.last_name, folder: emp.document_folder };
  const written = store.storeDocument({ employee, folder: emp.document_folder, buffer, originalName: `${name}.pdf`, label: name });
  try {
    const r = await db.query(
      `INSERT INTO employee_documents (employee_id, name, type, file_url, file_size, uploaded_by, folder, stored_name, is_encrypted, checksum, original_name, verification_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'verified') RETURNING id`,
      [emp.id, name, type, `/uploads/${written.relativePath}`, written.size, uploadedBy || null,
        written.folder, written.storedName, written.encrypted, written.checksum, `${name}.pdf`]);
    await db.query(`UPDATE employees SET document_folder = $1 WHERE id = $2 AND document_folder IS NULL`, [written.folder, emp.id]);
    emp.document_folder = emp.document_folder || written.folder;
    return r.rows[0].id;
  } catch (err) {
    store.deleteDocument({ folder: written.folder, storedName: written.storedName });
    throw err;
  }
}

async function readLetterFile(docId, db = pool) {
  const d = (await db.query(`SELECT folder, stored_name, is_encrypted FROM employee_documents WHERE id = $1`, [docId])).rows[0];
  if (!d) return null;
  return store.readDocument({ folder: d.folder, storedName: d.stored_name, encrypted: d.is_encrypted });
}

/* ── Issue ───────────────────────────────────────────────────────────── */

/**
 * Issue one letter. `template` is a letter_templates row. Throws (with
 * .status) when a placeholder has no value, so a bulk run can list who
 * failed and why.
 */
async function issueLetter({ template, employeeId, extra = {}, issuedBy = null, batchId = null, auto = false, requiresSignature, requestId = null }) {
  const { ctx, employee: emp, name } = await buildContext(employeeId, extra);
  const needsSig = requiresSignature === undefined ? template.requires_signature : !!requiresSignature;
  if (needsSig && !emp.login_enabled) throw bad('Cannot ask for a signature: this person cannot sign in.');
  ctx['signatory.name'] = template.signatory_name || 'HR Department';
  ctx['signatory.designation'] = template.signatory_designation || '';
  ctx['letter.refNo'] = 'X';
  const check = [render(template.title, ctx), render(template.body, ctx)].flatMap(x => x.missing)
    .filter(k => k !== 'signatory.designation');
  if (check.length) throw bad(`Missing: ${missingLabel([...new Set(check)])}`);

  const seq = (await pool.query(`SELECT nextval('letter_ref_seq') AS n`)).rows[0].n;
  const refNo = `LTR/${todayIso().slice(0, 4)}/${String(seq).padStart(5, '0')}`;
  ctx['letter.refNo'] = refNo;
  const title = render(template.title, ctx).text;
  const body = render(template.body, ctx).text.replace(/\[signatory\.designation\]/g, '');
  const issuedAt = new Date();
  const row = {
    ref_no: refNo, title, body, signatory_name: ctx['signatory.name'], signatory_designation: ctx['signatory.designation'],
    requires_signature: needsSig, issued_at: issuedAt,
  };
  const buffer = await toBuffer(doc => drawLetter(doc, pdfFields(row, emp)));
  const hash = sha256(buffer);
  const docId = await storePdf(emp, buffer, { name: `${title} (${refNo.replace(/\//g, '-')})`, type: DOC_TYPE[template.category] || 'other', uploadedBy: issuedBy });

  let letter;
  try {
    letter = (await pool.query(
      `INSERT INTO generated_letters (ref_no, template_id, batch_id, request_id, employee_id, category, title, body, extra,
              signatory_name, signatory_designation, requires_signature, status, auto, original_doc_id, original_sha256, issued_by, issued_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
      [refNo, template.id, batchId, requestId, emp.id, template.category, title, body, JSON.stringify(extra || {}),
        row.signatory_name, row.signatory_designation || null, needsSig, needsSig ? 'pending_signature' : 'issued', auto, docId, hash, issuedBy, issuedAt])).rows[0];
  } catch (err) {
    await pool.query(`DELETE FROM employee_documents WHERE id = $1 RETURNING folder, stored_name`, [docId])
      .then(r => r.rows[0] && store.deleteDocument({ folder: r.rows[0].folder, storedName: r.rows[0].stored_name })).catch(() => {});
    throw err;
  }
  await logEvent(letter.id, 'issued', { actorId: issuedBy, detail: { auto, batchId } });

  const { createNotification } = require('../routes/notifications');
  if (emp.login_enabled) {
    await createNotification(emp.id, needsSig ? 'alert' : 'info', needsSig ? `Please sign: ${title}` : `New letter: ${title}`,
      needsSig ? 'HR has sent you a letter to review and sign.' : 'HR has issued you a letter. It is also in your Documents.',
      '/more-services/hr-letters/my-letters').catch(() => {});
  } else {
    await emailLetter(letter, emp, name, buffer).catch(() => {});
  }
  return letter;
}

/* Someone who can no longer sign in (relieved) gets the PDF by email. */
async function emailLetter(letter, emp, name, buffer) {
  const s = (await pool.query(`SELECT email_if_no_login FROM letter_settings WHERE id = 1`)).rows[0];
  if (s && !s.email_if_no_login) return false;
  const to = emp.personal_email || emp.email;
  if (!to) return false;
  // A switched-off mailer must not be recorded as a letter sent.
  if (String(process.env.EMAIL_DISABLED || '').toLowerCase() === 'true') return false;
  const { sendMail } = require('./mailer');
  const sent = await sendMail({
    to, subject: `${letter.title} — ${emp.company || process.env.COMPANY_NAME || ''}`.trim(),
    text: `Dear ${name},\n\nPlease find attached your ${letter.title.toLowerCase()} (${letter.ref_no}).\n\nRegards,\nHR Department`,
    attachments: [{ filename: `${letter.title} ${letter.ref_no.replace(/\//g, '-')}.pdf`, content: buffer, contentType: 'application/pdf' }],
  });
  if (sent?.skipped) return false;
  await pool.query(`UPDATE generated_letters SET emailed_at = NOW() WHERE id = $1`, [letter.id]);
  await logEvent(letter.id, 'emailed', { detail: { to } });
  return true;
}

/* ── Sign ────────────────────────────────────────────────────────────── */

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

async function signLetter(letterId, userId, { typedName, consent, ip, userAgent }) {
  const L = (await pool.query(`SELECT * FROM generated_letters WHERE id = $1`, [letterId])).rows[0];
  if (!L || String(L.employee_id) !== String(userId)) throw bad('Letter not found', 404);
  if (L.status !== 'pending_signature') throw bad(L.status === 'signed' ? 'You have already signed this letter.' : 'This letter is not waiting for your signature.');
  if (!L.viewed_at) throw bad('Open and read the letter before signing it.');
  if (!consent) throw bad('Tick the box to agree before signing.');
  const emp = await loadEmployee(userId);
  const fullName = `${emp.first_name || ''} ${emp.last_name || ''}`.trim();
  if (norm(typedName) !== norm(fullName)) throw bad(`Type your full name exactly as on your record: ${fullName}`);

  // The file signed must be the file issued.
  const original = await readLetterFile(L.original_doc_id);
  if (!original) throw bad('The letter file is missing. Ask HR to issue it again.', 409);
  if (sha256(original) !== L.original_sha256) throw bad('The letter file has changed since it was issued. Ask HR to issue it again.', 409);

  const at = new Date();
  // Claim the letter first so two clicks cannot sign it twice.
  const claimed = await pool.query(
    `UPDATE generated_letters SET status = 'signed', signed_name = $2, signed_at = $3, signed_ip = $4, signed_user_agent = $5
      WHERE id = $1 AND status = 'pending_signature' RETURNING id`, [L.id, fullName, at, ip, userAgent ? String(userAgent).slice(0, 500) : null]);
  if (!claimed.rows[0]) throw bad('This letter is not waiting for your signature.');
  try {
    await logEvent(L.id, 'signed', { actorId: userId, ip, userAgent, detail: { typedName } });
    const events = await eventsFor(L.id);
    const buffer = await toBuffer(doc => drawLetter(doc, pdfFields(L, emp, {
      signed: { name: fullName, at, ip, userAgent }, originalSha256: L.original_sha256, events,
    })));
    const docId = await storePdf(emp, buffer, { name: `${L.title} (${L.ref_no.replace(/\//g, '-')}) - signed`, type: DOC_TYPE[L.category] || 'other', uploadedBy: userId });
    await pool.query(`UPDATE generated_letters SET signed_doc_id = $2, signed_sha256 = $3 WHERE id = $1`, [L.id, docId, sha256(buffer)]);
  } catch (err) {
    // Put it back so they can try again.
    await pool.query(`UPDATE generated_letters SET status = 'pending_signature', signed_name = NULL, signed_at = NULL, signed_ip = NULL, signed_user_agent = NULL WHERE id = $1`, [L.id]);
    await pool.query(`DELETE FROM letter_events WHERE letter_id = $1 AND event = 'signed'`, [L.id]);
    throw err;
  }
  if (L.issued_by) {
    const { createNotification } = require('../routes/notifications');
    await createNotification(L.issued_by, 'info', `${fullName} signed ${L.title}`, `${L.ref_no} was signed electronically.`, '/more-services/hr-letters/issue').catch(() => {});
  }
  return { signedAt: at, name: fullName };
}

/* ── Automatic relieving letter ──────────────────────────────────────── */

async function issueAutoRelieving(employeeId) {
  const s = (await pool.query(`SELECT * FROM letter_settings WHERE id = 1`)).rows[0];
  if (!s?.auto_relieving || !s.relieving_template_id) return null;
  const tpl = (await pool.query(`SELECT * FROM letter_templates WHERE id = $1 AND is_active`, [s.relieving_template_id])).rows[0];
  if (!tpl) return null;
  const e = (await pool.query(`SELECT status, exit_date FROM employees WHERE id = $1 AND deleted_at IS NULL`, [employeeId])).rows[0];
  if (!e || e.status !== 'relieved' || !e.exit_date) return null;
  const have = (await pool.query(`SELECT 1 FROM generated_letters WHERE employee_id = $1 AND category = 'relieving' AND status <> 'void' LIMIT 1`, [employeeId])).rows[0];
  if (have) return null;
  try {
    return await issueLetter({ template: tpl, employeeId, auto: true, requiresSignature: false });
  } catch (err) {
    if (err.code === '23505') return null; // another run got there first
    throw err;
  }
}

/** Daily: anyone relieved in the last 30 days who has no relieving letter. */
async function sweepRelievingLetters() {
  const rows = (await pool.query(
    `SELECT e.id FROM employees e
      WHERE e.status = 'relieved' AND e.deleted_at IS NULL AND e.exit_date >= CURRENT_DATE - 30
        AND NOT EXISTS (SELECT 1 FROM generated_letters g WHERE g.employee_id = e.id AND g.category = 'relieving' AND g.status <> 'void')`)).rows;
  let issued = 0;
  const failed = [];
  for (const r of rows) {
    try { if (await issueAutoRelieving(r.id)) issued++; } catch (err) { failed.push({ employeeId: r.id, reason: err.message }); }
  }
  return { checked: rows.length, issued, failed };
}

module.exports = {
  PLACEHOLDERS, EVENT_LABELS, tokensIn, unknownTokens, inputKeys, buildContext, render, missingLabel,
  toBuffer, drawLetter, pdfFields, issueLetter, signLetter, logEvent, eventsFor, readLetterFile, loadEmployee,
  issueAutoRelieving, sweepRelievingLetters, emailLetter, sha256, longDate,
};
