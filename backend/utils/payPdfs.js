/* PDFs for My Pay: the yearly salary statement and Form 16 Part B.
 * pdfkit's built-in Helvetica has no rupee sign, so amounts use "Rs.". */

const fmt = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function toBuffer(draw, opts = {}) {
  const PDFDocument = require('pdfkit');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36, ...opts });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    draw(doc);
    doc.end();
  });
}

function header(doc, title, sub) {
  const company = process.env.COMPANY_NAME || 'AltiusNxt';
  doc.font('Helvetica-Bold').fontSize(15).fillColor('#17113d').text(company, { align: 'center' });
  doc.font('Helvetica').fontSize(10).fillColor('#444').text(title, { align: 'center' });
  if (sub) doc.fontSize(8.5).fillColor('#777').text(sub, { align: 'center' });
  doc.moveDown(0.8).fillColor('#000');
}

/** Draws a simple table; returns nothing, moves doc.y below it. */
function table(doc, cols, rows, { boldLast = false, fontSize = 8 } = {}) {
  const x0 = doc.page.margins.left;
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const total = cols.reduce((s, c) => s + (c.w || 1), 0);
  const widths = cols.map(c => (width * (c.w || 1)) / total);
  const rowH = fontSize + 7;
  const drawRow = (cells, bold, shade) => {
    if (doc.y + rowH > doc.page.height - doc.page.margins.bottom) doc.addPage();
    const y = doc.y;
    if (shade) doc.rect(x0, y - 2, width, rowH).fill(shade).fillColor('#000');
    let x = x0;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
    cells.forEach((c, i) => {
      doc.text(String(c ?? ''), x + 3, y, { width: widths[i] - 6, align: cols[i].align || 'left', lineBreak: false });
      x += widths[i];
    });
    doc.y = y + rowH;
  };
  drawRow(cols.map(c => c.label), true, '#ecebf3');
  rows.forEach((r, i) => drawRow(r, boldLast && i === rows.length - 1, i % 2 ? '#f8f8fb' : null));
  doc.x = x0;
  doc.moveDown(0.6);
}

function statementPdf(statement, emp) {
  return toBuffer((doc) => {
    header(doc, `Salary statement, FY ${statement.financialYear}`, `${emp.name} · ${emp.code || ''}${emp.pan ? ` · PAN ${emp.pan}` : ''}`);
    const t = statement.totals;
    const cols = [
      { label: 'Month', w: 1.2 }, { label: 'Basic', align: 'right' }, { label: 'HRA', align: 'right' },
      { label: 'Other', align: 'right' }, { label: 'Gross', align: 'right' }, { label: 'PF', align: 'right' },
      { label: 'ESI', align: 'right' }, { label: 'PT', align: 'right' }, { label: 'TDS', align: 'right' },
      { label: 'Loan', align: 'right' }, { label: 'Net', align: 'right' },
    ];
    const line = (m, label) => [label, fmt(m.basic), fmt(m.hra),
      fmt(m.conveyance + m.other + m.bonus + m.overtime + m.arrears + m.reimbursement), fmt(m.gross),
      fmt(m.pf), fmt(m.esi), fmt(m.pt), fmt(m.tds), fmt(m.loan), fmt(m.net)];
    const rows = statement.months.map(m => line(m, m.label));
    rows.push(line(t, 'Total'));
    table(doc, cols, rows, { boldLast: true, fontSize: 7.5 });
    doc.font('Helvetica').fontSize(8).fillColor('#666')
      .text('Amounts in Rs. "Other" includes conveyance, other allowances, bonus, overtime, arrears and reimbursements. Built from released payslips only.');
  }, { layout: 'landscape' });
}

function form16Pdf(f) {
  return toBuffer((doc) => {
    header(doc, 'Form No. 16, Part B (Annexure)', `Details of salary paid and tax deducted · FY ${f.financialYear} · Assessment year ${Number(f.financialYear.slice(0, 4)) + 1}-${String((Number(f.financialYear.slice(0, 4)) + 2) % 100).padStart(2, '0')}`);
    doc.font('Helvetica').fontSize(9);
    const kv = (k, v) => doc.text(`${k}: ${v || '-'}`);
    kv('Employer', f.employer.name);
    kv('Employer TAN', f.employer.tan); kv('Employer PAN', f.employer.pan);
    if (f.employer.address) kv('Address', f.employer.address);
    doc.moveDown(0.4);
    kv('Employee', `${f.employee.name} (${f.employee.code || '-'})`);
    kv('Employee PAN', f.employee.pan);
    kv('Designation', f.employee.designation);
    kv('Tax regime', f.regime === 'old' ? 'Old regime' : 'New regime (Section 115BAC)');
    doc.moveDown(0.6);

    const cols = [{ label: 'Particulars', w: 4 }, { label: 'Rs.', align: 'right', w: 1.3 }];
    const rows = [
      ['1. Gross salary paid by this employer (excluding reimbursements)', fmt(f.salary.here)],
    ];
    if (f.salary.previousEmployer) rows.push([`   Salary from previous employer${f.salary.previousEmployerName ? ` (${f.salary.previousEmployerName})` : ''}`, fmt(f.salary.previousEmployer)]);
    rows.push(['   Total gross salary', fmt(f.salary.gross)]);
    rows.push(['2. Less: exemptions under Section 10 (HRA, 10(13A))', fmt(f.exemptions.hra)]);
    rows.push(['3. Salary after exemptions', fmt(f.netSalary)]);
    rows.push(['4. Less: standard deduction, 16(ia)', fmt(f.standardDeduction)]);
    rows.push(['   Less: professional tax, 16(iii)', fmt(f.professionalTax)]);
    rows.push(['5. Income chargeable under the head "Salaries"', fmt(f.incomeFromSalary)]);
    for (const c of f.chapter6a) rows.push([`6. Deduction ${c.section} (claimed ${fmt(c.claimed)})`, fmt(c.allowed)]);
    rows.push(['7. Total deductions under Chapter VI-A', fmt(f.chapter6aTotal)]);
    rows.push(['8. Total taxable income', fmt(f.taxableIncome)]);
    rows.push(['9. Tax on total income', fmt(f.tax.onIncome)]);
    rows.push(['10. Rebate under Section 87A', fmt(f.tax.rebate87A)]);
    if (f.tax.marginalRelief) rows.push(['    Marginal relief', fmt(f.tax.marginalRelief)]);
    rows.push(['11. Health and education cess', fmt(f.tax.cess)]);
    rows.push(['12. Tax payable', fmt(f.tax.total)]);
    rows.push(['13. Tax deducted by this employer', fmt(f.tds.here)]);
    if (f.tds.previousEmployer) rows.push(['    Tax deducted by previous employer', fmt(f.tds.previousEmployer)]);
    rows.push([f.balance >= 0 ? '14. Balance tax payable' : '14. Excess tax deducted (refundable on filing)', fmt(Math.abs(f.balance))]);
    table(doc, cols, rows, { fontSize: 8.5 });

    doc.font('Helvetica-Bold').fontSize(9).text('Tax deducted month by month');
    doc.moveDown(0.3);
    table(doc, [{ label: 'Month' }, { label: 'Salary paid', align: 'right' }, { label: 'TDS', align: 'right' }],
      [...f.statement.months.map(m => [m.label, fmt(m.gross - m.reimbursement), fmt(m.tds)]),
        ['Total', fmt(f.salary.here), fmt(f.tds.here)]], { boldLast: true, fontSize: 8 });

    doc.font('Helvetica').fontSize(7.5).fillColor('#666').text(
      'Generated from payroll records. Part A (TDS certificate from TRACES) is issued separately by the employer. '
      + (f.usingVerifiedProofs ? 'Deductions are the amounts HR verified against proofs.' : 'Deductions are as declared; proofs not yet verified.'));
  });
}

module.exports = { statementPdf, form16Pdf };
