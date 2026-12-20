import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  encryptText,
  decryptText,
  encryptBuffer,
  decryptBuffer,
  hmacSha256,
  signViewToken,
  verifyViewToken,
  isVerhoeffValid,
} from '../src/lib/crypto.js';
import { detectImageMimeFromMagicBytes, validateUploadedDocument } from '../src/lib/aadhaarGate.js';
import {
  calculateSalaryFromAttendance,
  getMonthDays,
  lookupPtTax,
  validatePayrollSheetRows,
} from '../src/lib/payrollEngine.js';
import { generateSlipPdfBuffer } from '../src/lib/pdfGenerator.js';
import { pool } from '../src/config/db.js';

test('AES-256-GCM text & buffer encryption roundtrip', () => {
  const cipher = encryptText('ABCDE1234F');
  assert.notEqual(cipher, 'ABCDE1234F');
  assert.equal(decryptText(cipher), 'ABCDE1234F');

  const raw = Buffer.from('kyc-binary-payload');
  const { ciphertext, ivHex, authTagHex } = encryptBuffer(raw);
  assert.deepEqual(decryptBuffer(ciphertext, ivHex, authTagHex), raw);
});

test('HMAC-SHA256 and signed view tokens', () => {
  const h1 = hmacSha256('AADHAAR:123456789012');
  const h2 = hmacSha256('AADHAAR:123456789012');
  assert.equal(h1.length, 64);
  assert.equal(h1, h2);

  const { token } = signViewToken({ docId: 'doc-1', uid: 'u-1' }, 300);
  const verified = verifyViewToken(token);
  assert.equal(verified.docId, 'doc-1');
  assert.equal(verifyViewToken(`${token}tamper`), null);
});

test('Verhoeff 12-digit validator', () => {
  assert.equal(isVerhoeffValid('12345'), false);
  assert.equal(isVerhoeffValid('123456789012'), false);
  assert.equal(isVerhoeffValid('499118665246'), true);
});

test('Document magic bytes & 20-100 KB bounds', async () => {
  const nonImageBytes = Buffer.from('%PDF-1.4 invalid');
  assert.equal(detectImageMimeFromMagicBytes(nonImageBytes), null);
  await assert.rejects(() => validateUploadedDocument(nonImageBytes, 'PAN'), { code: 'INVALID_IMAGE_FORMAT' });

  const tooSmallJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(5000)]);
  assert.equal(detectImageMimeFromMagicBytes(tooSmallJpeg), 'image/jpeg');
  await assert.rejects(() => validateUploadedDocument(tooSmallJpeg, 'PAN'), { code: 'DOCUMENT_SIZE_OUT_OF_RANGE' });

  const validJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(30 * 1024)]);
  const ok = await validateUploadedDocument(validJpeg, 'PAN');
  assert.equal(ok.mimeType, 'image/jpeg');
  assert.equal(ok.sizeBytes, 30 * 1024 + 3);
});

test('Payroll statutory rules against real PostgreSQL (rolled-back transaction)', async () => {
  assert.deepEqual(getMonthDays('2026-12'), {
    year: 2026,
    month: 12,
    monthDays: 31,
    periodEnd: '2026-12-31',
  });

  const pt = lookupPtTax(
    [
      { min_gross_inr: 0, max_gross_inr: 24999.99, tax_amount_inr: 0 },
      { min_gross_inr: 25000, max_gross_inr: null, tax_amount_inr: 200 },
    ],
    20000
  );
  assert.equal(pt, 0);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const siteRes = await client.query(`SELECT id FROM sites WHERE site_code = 'BLR01' LIMIT 1`);
    assert.equal(siteRes.rows.length, 1);
    const siteId = siteRes.rows[0].id;

    const testUserId = crypto.randomUUID();
    const empCode = 'AMD-BLR01-2026-9999';
    await client.query(
      `INSERT INTO users (id, role, name, phone) VALUES ($1, 'worker', 'Test Worker', $2)`,
      [testUserId, `+9199${String(Date.now()).slice(-8)}`]
    );
    await client.query(
      `INSERT INTO worker_profiles (user_id, site_id, employee_code, skill_category, status)
       VALUES ($1, $2, $3, 'UNSKILLED', 'JOINED')`,
      [testUserId, siteId, empCode]
    );

    const csv = Buffer.from(
      'emp_code,paid_days,basic,hra,other_earnings,overtime_pay,gross,other_deductions\n' +
        `${empCode},26,16000,4000,0,0,20000,0\n`
    );
    const report = await validatePayrollSheetRows(client, {
      csvBuffer: csv,
      month: '2026-12',
      siteId,
    });

    assert.equal(report.pfRuleCode, 'PF_REV_25K_2026');
    assert.equal(report.errorCount, 0);
    assert.equal(report.rows[0].epf, 1920);
    assert.equal(report.rows[0].esic, 150);
    assert.equal(report.rows[0].net_pay, 17930);

    // Verify attendance -> automatic salary calculation (26 paid days + 4 OT hrs)
    await client.query(
      `UPDATE worker_profiles SET monthly_wage_inr = 20000, uan_last4 = '4321' WHERE user_id = $1`,
      [testUserId]
    );
    await client.query(
      `INSERT INTO attendance_records (site_id, worker_user_id, month, paid_days, overtime_hours, other_earnings, other_deductions)
       VALUES ($1, $2, '2026-12', 26, 4, 0, 0)`,
      [siteId, testUserId]
    );
    const calc = await calculateSalaryFromAttendance(client, { siteId, month: '2026-12' });
    const calcRow = calc.rows.find((r) => r.emp_code === empCode);
    assert.ok(calcRow, 'Calculated row should include test worker');
    assert.equal(calcRow.basic, 16000);
    assert.equal(calcRow.hra, 4000);
    assert.ok(calcRow.overtime_pay > 0, 'Overtime pay should be calculated for 4 OT hours');
    assert.equal(calcRow.epf, 1920);
    assert.equal(calcRow.valid, true);
    assert.equal(calc.source, 'ATTENDANCE_AUTO_CALC');

    // Verify optional doc types allowed by CHECK constraint
    const docInsert = await client.query(
      `INSERT INTO documents (user_id, doc_type, storage_key, mime_type, size_bytes, enc_iv, enc_auth_tag, sha256_hash)
       VALUES ($1, 'EDUCATION_CERT', $2, 'image/jpeg', 30000, 'aa', 'bb', 'cc')
       RETURNING doc_type`,
      [testUserId, `test/${testUserId}/edu.jpg.enc`]
    );
    assert.equal(docInsert.rows[0].doc_type, 'EDUCATION_CERT');
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});

test('PDFKit generates valid Payslip and PF Slip PDF buffers', async () => {
  const row = {
    emp_code: 'AMD-BLR01-2026-0001',
    worker_name: 'Ramesh Kumar',
    month: '2026-12',
    run_id: 'PAY-BLR01-2026-12',
    paid_days: 26,
    basic: 16000,
    hra: 4000,
    other_earnings: 0,
    overtime_pay: 0,
    gross: 20000,
    epf: 1920,
    epf_employer: 1920,
    esic: 150,
    pt: 0,
    other_deductions: 0,
    net_pay: 17930,
    status: 'Credited',
    utr_number: 'UTR123456789',
    uan_last4: '4321',
  };
  const payslip = await generateSlipPdfBuffer({ type: 'payslip', row, siteName: 'BLR01' });
  const pfSlip = await generateSlipPdfBuffer({ type: 'pf', row, siteName: 'BLR01' });
  assert.equal(payslip.subarray(0, 5).toString(), '%PDF-');
  assert.equal(pfSlip.subarray(0, 5).toString(), '%PDF-');
});
