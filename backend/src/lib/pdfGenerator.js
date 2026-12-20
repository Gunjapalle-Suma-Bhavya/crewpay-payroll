import PDFDocument from 'pdfkit';

function formatInr(amount) {
  return `Rs. ${Number(amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function generateSlipPdfBuffer({ type = 'payslip', row, siteName }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const isPf = type === 'pf';

    // UPSC/SSC-style utilitarian navy header band
    doc.rect(40, 40, 515, 56).fill('#1e3a5f');
    doc
      .fillColor('#ffffff')
      .font('Helvetica-Bold')
      .fontSize(16)
      .text('CREWPAY (AamDhanE)', 54, 52)
      .font('Helvetica')
      .fontSize(10)
      .text(isPf ? 'STATUTORY PROVIDENT FUND (EPF) SLIP' : 'MONTHLY WAGE PAYSLIP', 54, 74);

    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10);
    let y = 114;

    const metaRows = [
      ['Employee Code', row.emp_code, 'Pay Month', row.month],
      ['Worker Name', row.worker_name, 'Payroll Run ID', row.run_id],
      ['Work Site', siteName || 'Assigned Site', 'Paid Days', String(row.paid_days)],
      ['Payout Status', row.status, 'UTR Reference', row.utr_number || 'Pending'],
    ];

    for (const [k1, v1, k2, v2] of metaRows) {
      doc.rect(40, y, 515, 22).stroke('#cbd5e1');
      doc.font('Helvetica-Bold').text(k1, 48, y + 6, { width: 100 });
      doc.font('Helvetica').text(String(v1), 150, y + 6, { width: 140 });
      doc.font('Helvetica-Bold').text(k2, 300, y + 6, { width: 95 });
      doc.font('Helvetica').text(String(v2), 400, y + 6, { width: 145 });
      y += 22;
    }

    y += 18;

    if (isPf) {
      doc.rect(40, y, 515, 24).fill('#e2e8f0').stroke('#cbd5e1');
      doc
        .fillColor('#1e3a5f')
        .font('Helvetica-Bold')
        .fontSize(10)
        .text('EPF CONTRIBUTION SUMMARY', 48, y + 7);
      y += 24;

      const pfLines = [
        ['UAN (Masked)', row.uan_last4 ? `XXXXXXXX${row.uan_last4}` : 'Not Linked'],
        ['Earned Basic Wage', formatInr(row.basic)],
        ['Employee EPF Share (12%)', formatInr(row.epf)],
        ['Employer EPF + EPS Share (12%)', formatInr(row.epf_employer)],
        ['Total Monthly PF Deposit', formatInr(Number(row.epf) + Number(row.epf_employer))],
      ];
      for (const [label, val] of pfLines) {
        doc.rect(40, y, 515, 22).stroke('#cbd5e1');
        doc.fillColor('#0f172a').font('Helvetica').text(label, 48, y + 6);
        doc.font('Helvetica-Bold').text(val, 400, y + 6, { width: 145, align: 'right' });
        y += 22;
      }
    } else {
      // Earnings & Deductions side-by-side table
      doc.rect(40, y, 257.5, 24).fill('#e2e8f0').stroke('#cbd5e1');
      doc.rect(297.5, y, 257.5, 24).fill('#e2e8f0').stroke('#cbd5e1');
      doc.fillColor('#1e3a5f').font('Helvetica-Bold').fontSize(10);
      doc.text('EARNINGS', 48, y + 7);
      doc.text('DEDUCTIONS', 306, y + 7);
      y += 24;

      const earnings = [
        ['Basic Wage', formatInr(row.basic)],
        ['HRA', formatInr(row.hra)],
        ['Other Earnings', formatInr(row.other_earnings)],
        ['Overtime Pay', formatInr(row.overtime_pay)],
        ['GROSS EARNINGS', formatInr(row.gross)],
      ];
      const deductions = [
        ['Employee EPF', formatInr(row.epf)],
        ['Employee ESIC', formatInr(row.esic)],
        ['Professional Tax (PT)', formatInr(row.pt)],
        ['Other Deductions', formatInr(row.other_deductions)],
        [
          'TOTAL DEDUCTIONS',
          formatInr(
            Number(row.epf) + Number(row.esic) + Number(row.pt) + Number(row.other_deductions)
          ),
        ],
      ];

      for (let i = 0; i < earnings.length; i += 1) {
        const isTotal = i === earnings.length - 1;
        doc.rect(40, y, 257.5, 22).stroke('#cbd5e1');
        doc.rect(297.5, y, 257.5, 22).stroke('#cbd5e1');
        doc.fillColor('#0f172a').font(isTotal ? 'Helvetica-Bold' : 'Helvetica');
        doc.text(earnings[i][0], 48, y + 6);
        doc.text(earnings[i][1], 180, y + 6, { width: 108, align: 'right' });
        doc.text(deductions[i][0], 306, y + 6);
        doc.text(deductions[i][1], 440, y + 6, { width: 105, align: 'right' });
        y += 22;
      }

      y += 14;
      doc.rect(40, y, 515, 30).fill('#f1f5f9').stroke('#1e3a5f');
      doc
        .fillColor('#1e3a5f')
        .font('Helvetica-Bold')
        .fontSize(12)
        .text('NET PAYABLE SALARY', 48, y + 9)
        .text(formatInr(row.net_pay), 360, y + 9, { width: 185, align: 'right' });
      y += 40;
    }

    doc
      .fillColor('#475569')
      .font('Helvetica')
      .fontSize(8)
      .text(
        'System-generated statutory document from CrewPay (AamDhanE). Verified against immutable payroll ledger.',
        40,
        y + 20
      );

    doc.end();
  });
}
