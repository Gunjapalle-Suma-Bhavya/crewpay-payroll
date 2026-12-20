import express from 'express';
import multer from 'multer';
import { query, withTransaction } from '../config/db.js';
import { writeAuditLog } from '../lib/audit.js';
import {
  calculateSalaryFromAttendance,
  getMonthDays,
  parseBankTransferCsv,
  validatePayrollSheetRows,
} from '../lib/payrollEngine.js';
import { requireAuth, requireRole, idempotencyMiddleware } from '../middleware/auth.js';

const router = express.Router();
const csvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

router.use(requireAuth, requireRole('hr'));

// GET /api/hr/sites
router.get('/sites', async (req, res, next) => {
  try {
    const { rows } = await query(`SELECT id, site_code, site_name, state_code, zone FROM sites ORDER BY site_code`);
    return res.json({ sites: rows });
  } catch (err) {
    return next(err);
  }
});

// GET /api/hr/workers (Paginated + searchable)
router.get('/workers', async (req, res, next) => {
  try {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const statusFilter = String(req.query.status || '').trim().toUpperCase();
    const search = String(req.query.q || '').trim();

    const params = [];
    const conditions = [`u.role = 'worker'`];
    if (statusFilter && statusFilter !== 'ALL') {
      params.push(statusFilter);
      conditions.push(`wp.status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(u.name ILIKE $${params.length} OR u.phone ILIKE $${params.length} OR COALESCE(wp.employee_code, '') ILIKE $${params.length})`);
    }
    const whereSql = conditions.join(' AND ');

    const countRes = await query(
      `SELECT COUNT(*)::int AS total
       FROM worker_profiles wp
       JOIN users u ON u.id = wp.user_id
       WHERE ${whereSql}`,
      params
    );

    const dataParams = [...params, limit, offset];
    const { rows: workers } = await query(
      `SELECT u.id AS user_id, u.name, u.phone, u.consent_at,
              wp.site_id, s.site_code, s.site_name,
              wp.dob, wp.gender, wp.city, wp.state, wp.emergency_contact, wp.skill_category,
              wp.aadhaar_last4, wp.pan_masked, wp.bank_account_last4, wp.ifsc_code, wp.uan_last4, wp.monthly_wage_inr,
              wp.employee_code, wp.is_apprentice, wp.naps_nats_contract_no,
              wp.status, wp.send_back_count, wp.physical_check_json,
              wp.supervisor_remarks, wp.hr_remarks, wp.expected_joining_date, wp.joined_at, wp.updated_at
       FROM worker_profiles wp
       JOIN users u ON u.id = wp.user_id
       LEFT JOIN sites s ON s.id = wp.site_id
       WHERE ${whereSql}
       ORDER BY wp.updated_at DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );

    const userIds = workers.map((w) => w.user_id);
    let docsByUser = {};
    if (userIds.length) {
      const { rows: docs } = await query(
        `SELECT id, user_id, doc_type, mime_type, size_bytes, status, remarks
         FROM documents WHERE user_id = ANY($1::uuid[])`,
        [userIds]
      );
      for (const d of docs) {
        if (!docsByUser[d.user_id]) docsByUser[d.user_id] = [];
        docsByUser[d.user_id].push(d);
      }
    }

    return res.json({
      workers: workers.map((w) => ({ ...w, documents: docsByUser[w.user_id] || [] })),
      total: countRes.rows[0]?.total || 0,
      limit,
      offset,
    });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/hr/documents/:docId/verify
router.patch('/documents/:docId/verify', async (req, res, next) => {
  try {
    const { status, remarks } = req.body || {};
    if (!['VERIFIED', 'REJECTED'].includes(status)) {
      return res.status(422).json({
        error: { code: 'INVALID_DOC_STATUS', message: 'status must be VERIFIED or REJECTED.' },
      });
    }
    const updated = await withTransaction(async (client) => {
      const resDoc = await client.query(
        `UPDATE documents SET
           status = $2,
           verified_by = $3,
           verified_at = NOW(),
           remarks = $4,
           updated_at = NOW()
         WHERE id = $1
         RETURNING id, user_id, doc_type, status, remarks`,
        [req.params.docId, status, req.user.id, remarks ? String(remarks).trim() : null]
      );
      if (!resDoc.rows.length) {
        const err = new Error('Document not found.');
        err.status = 404;
        err.code = 'DOCUMENT_NOT_FOUND';
        throw err;
      }
      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'hr',
        entityType: 'DOCUMENT',
        entityId: req.params.docId,
        action: `HR_DOC_${status}`,
        details: { doc_type: resDoc.rows[0].doc_type, user_id: resDoc.rows[0].user_id },
      });
      return resDoc.rows[0];
    });
    return res.json({ document: updated });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/hr/workers/:userId/contract (NAPS/NATS Government Contract Entry)
router.patch('/workers/:userId/contract', async (req, res, next) => {
  try {
    const contractNo = String(req.body?.naps_nats_contract_no || '').trim();
    if (contractNo.length < 4) {
      return res.status(422).json({
        error: { code: 'INVALID_CONTRACT_NO', message: 'Valid NAPS/NATS contract number is required.' },
      });
    }
    const updated = await withTransaction(async (client) => {
      const wpRes = await client.query(
        `UPDATE worker_profiles SET naps_nats_contract_no = $2, updated_at = NOW()
         WHERE user_id = $1
         RETURNING user_id, is_apprentice, naps_nats_contract_no`,
        [req.params.userId, contractNo]
      );
      if (!wpRes.rows.length) {
        const err = new Error('Worker profile not found.');
        err.status = 404;
        err.code = 'WORKER_NOT_FOUND';
        throw err;
      }
      await client.query(
        `UPDATE worker_applications SET naps_nats_contract_no = $2, updated_at = NOW()
         WHERE id = (SELECT id FROM worker_applications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1)`,
        [req.params.userId, contractNo]
      );
      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'hr',
        entityType: 'WORKER_PROFILE',
        entityId: req.params.userId,
        action: 'HR_APPRENTICE_CONTRACT_ENTERED',
        details: { contract_entered: true },
      });
      return wpRes.rows[0];
    });
    return res.json({ worker: updated });
  } catch (err) {
    return next(err);
  }
});

// POST /api/hr/workers/:userId/verify (Final HR Verification & Joining Date)
router.post('/workers/:userId/verify', idempotencyMiddleware, async (req, res, next) => {
  try {
    const { decision, expected_joining_date, remarks } = req.body || {};
    if (!['APPROVE', 'SEND_BACK', 'REJECT'].includes(decision)) {
      return res.status(422).json({
        error: { code: 'INVALID_DECISION', message: 'decision must be APPROVE, SEND_BACK, or REJECT.' },
      });
    }

    const updated = await withTransaction(async (client) => {
      const wpRes = await client.query(`SELECT * FROM worker_profiles WHERE user_id = $1 FOR UPDATE`, [
        req.params.userId,
      ]);
      const wp = wpRes.rows[0];
      if (!wp) {
        const err = new Error('Worker not found.');
        err.status = 404;
        err.code = 'WORKER_NOT_FOUND';
        throw err;
      }
      if (!['SUPERVISOR_APPROVED', 'SUBMITTED'].includes(wp.status)) {
        const err = new Error(`HR cannot verify worker in status ${wp.status}`);
        err.status = 409;
        err.code = 'INVALID_STATE_TRANSITION';
        throw err;
      }

      let nextStatus = 'HR_APPROVED';
      if (decision === 'APPROVE') {
        const docsRes = await client.query(`SELECT doc_type, status FROM documents WHERE user_id = $1`, [
          req.params.userId,
        ]);
        const verifiedTypes = new Set(docsRes.rows.filter((d) => d.status === 'VERIFIED').map((d) => d.doc_type));
        const required = ['PHOTO', 'AADHAAR_MASKED', 'PAN', 'BANK_PASSBOOK'];
        const unverified = required.filter((t) => !verifiedTypes.has(t));
        if (unverified.length) {
          const err = new Error(`Verify all 4 documents first: ${unverified.join(', ')}`);
          err.status = 422;
          err.code = 'DOCS_NOT_VERIFIED';
          throw err;
        }
        if (!expected_joining_date) {
          const err = new Error('expected_joining_date is required to approve.');
          err.status = 422;
          err.code = 'JOINING_DATE_REQUIRED';
          throw err;
        }
      } else if (decision === 'SEND_BACK') {
        if (wp.send_back_count >= 2) {
          const err = new Error('Worker already reached max 2 send-backs.');
          err.status = 422;
          err.code = 'MAX_SEND_BACKS_EXCEEDED';
          throw err;
        }
        nextStatus = 'SENT_BACK';
      } else {
        nextStatus = 'REJECTED';
      }

      const upd = await client.query(
        `UPDATE worker_profiles SET
           status = $2::varchar,
           send_back_count = CASE WHEN $2::varchar = 'SENT_BACK' THEN send_back_count + 1 ELSE send_back_count END,
           expected_joining_date = COALESCE($3::date, expected_joining_date),
           hr_remarks = $4,
           updated_at = NOW()
         WHERE user_id = $1
         RETURNING user_id, status, expected_joining_date, hr_remarks`,
        [req.params.userId, nextStatus, expected_joining_date || null, remarks ? String(remarks).trim() : null]
      );

      await client.query(
        `UPDATE worker_applications SET
           status = $2::varchar,
           send_back_count = CASE WHEN $2::varchar = 'SENT_BACK' THEN send_back_count + 1 ELSE send_back_count END,
           expected_joining_date = COALESCE($3::date, expected_joining_date),
           remarks = $4,
           updated_at = NOW()
         WHERE id = (SELECT id FROM worker_applications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1)`,
        [req.params.userId, nextStatus, expected_joining_date || null, remarks ? String(remarks).trim() : null]
      );

      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'hr',
        entityType: 'WORKER_PROFILE',
        entityId: req.params.userId,
        action: `HR_${decision}`,
        details: { to_status: nextStatus, expected_joining_date: expected_joining_date || null },
      });

      return upd.rows[0];
    });

    return res.json({ worker: updated });
  } catch (err) {
    return next(err);
  }
});

// POST /api/hr/payroll/validate (Upload Salary_Sheet.csv for row-level dry-run statutory validation)
router.post('/payroll/validate', csvUpload.single('file'), async (req, res, next) => {
  try {
    const { month, site_id } = req.body || {};
    let overrides = {};
    if (req.body?.overrides) {
      overrides = typeof req.body.overrides === 'string' ? JSON.parse(req.body.overrides) : req.body.overrides;
    }
    if (!req.file?.buffer || !month || !site_id) {
      return res.status(422).json({
        error: { code: 'MISSING_FIELDS', message: 'Salary_Sheet.csv file, month (YYYY-MM), and site_id are required.' },
      });
    }

    const report = await withTransaction((client) =>
      validatePayrollSheetRows(client, {
        csvBuffer: req.file.buffer,
        month: String(month).trim(),
        siteId: site_id,
        overrides,
      })
    );

    return res.json({ validation: report });
  } catch (err) {
    return next(err);
  }
});

// POST /api/hr/payroll/publish (Idempotent publish on unique run_id)
router.post('/payroll/publish', csvUpload.single('file'), async (req, res, next) => {
  try {
    const { run_id, month, site_id } = req.body || {};
    let overrides = {};
    if (req.body?.overrides) {
      overrides = typeof req.body.overrides === 'string' ? JSON.parse(req.body.overrides) : req.body.overrides;
    }
    const cleanRunId = String(run_id || '').trim();
    if (!cleanRunId || !req.file?.buffer || !month || !site_id) {
      return res.status(422).json({
        error: { code: 'MISSING_FIELDS', message: 'run_id, month, site_id, and Salary_Sheet.csv are required.' },
      });
    }

    const published = await withTransaction(async (client) => {
      const existingRun = await client.query(`SELECT run_id, status FROM payroll_runs WHERE run_id = $1`, [
        cleanRunId,
      ]);
      if (existingRun.rows.length) {
        const err = new Error(`Payroll run_id ${cleanRunId} is already published (idempotent lock).`);
        err.status = 409;
        err.code = 'PAYROLL_RUN_ALREADY_PUBLISHED';
        throw err;
      }

      const report = await validatePayrollSheetRows(client, {
        csvBuffer: req.file.buffer,
        month: String(month).trim(),
        siteId: site_id,
        overrides,
      });

      if (report.errorCount > 0) {
        const err = new Error(`Cannot publish payroll run: ${report.errorCount} row(s) failed validation.`);
        err.status = 422;
        err.code = 'PAYROLL_VALIDATION_FAILED';
        err.details = { errors: report.errors };
        throw err;
      }

      const runRes = await client.query(
        `INSERT INTO payroll_runs (run_id, site_id, month, month_days, status, total_workers, total_gross, total_net, published_by)
         VALUES ($1, $2, $3, $4, 'PUBLISHED', $5, $6, $7, $8)
         RETURNING *`,
        [
          cleanRunId,
          site_id,
          report.month,
          report.monthDays,
          report.totalRows,
          report.totalGross,
          report.totalNet,
          req.user.id,
        ]
      );

      if (report.rows.length > 0) {
        await client.query(
          `INSERT INTO payroll_rows (
             run_id, month, emp_code, worker_user_id, worker_name, paid_days,
             basic, hra, other_earnings, overtime_pay, gross,
             epf, epf_employer, esic, esic_employer, pt, other_deductions, net_pay,
             min_wage_compliant, min_wage_override_note, status
           )
           SELECT
             u.run_id, u.month, u.emp_code, u.worker_user_id, u.worker_name, u.paid_days,
             u.basic, u.hra, u.other_earnings, u.overtime_pay, u.gross,
             u.epf, u.epf_employer, u.esic, u.esic_employer, u.pt, u.other_deductions, u.net_pay,
             u.min_wage_compliant, u.min_wage_override_note, 'Pending'
           FROM UNNEST(
             $1::text[], $2::text[], $3::text[], $4::uuid[], $5::text[], $6::numeric[],
             $7::numeric[], $8::numeric[], $9::numeric[], $10::numeric[], $11::numeric[],
             $12::numeric[], $13::numeric[], $14::numeric[], $15::numeric[], $16::numeric[], $17::numeric[], $18::numeric[],
             $19::boolean[], $20::text[]
           ) AS u(
             run_id, month, emp_code, worker_user_id, worker_name, paid_days,
             basic, hra, other_earnings, overtime_pay, gross,
             epf, epf_employer, esic, esic_employer, pt, other_deductions, net_pay,
             min_wage_compliant, min_wage_override_note
           )`,
          [
            report.rows.map(() => cleanRunId),
            report.rows.map(() => report.month),
            report.rows.map((r) => r.emp_code),
            report.rows.map((r) => r.worker_user_id),
            report.rows.map((r) => r.worker_name),
            report.rows.map((r) => r.paid_days),
            report.rows.map((r) => r.basic),
            report.rows.map((r) => r.hra),
            report.rows.map((r) => r.other_earnings),
            report.rows.map((r) => r.overtime_pay),
            report.rows.map((r) => r.gross),
            report.rows.map((r) => r.epf),
            report.rows.map((r) => r.epf_employer),
            report.rows.map((r) => r.esic),
            report.rows.map((r) => r.esic_employer),
            report.rows.map((r) => r.pt),
            report.rows.map((r) => r.other_deductions),
            report.rows.map((r) => r.net_pay),
            report.rows.map((r) => r.min_wage_compliant),
            report.rows.map((r) => r.min_wage_override_note),
          ]
        );
      }

      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'hr',
        entityType: 'PAYROLL_RUN',
        entityId: cleanRunId,
        action: 'PAYROLL_RUN_PUBLISHED',
        details: {
          month: report.month,
          pf_rule: report.pfRuleCode,
          total_workers: report.totalRows,
          total_net: report.totalNet,
        },
      });

      return runRes.rows[0];
    });

    return res.status(201).json({ run: published });
  } catch (err) {
    return next(err);
  }
});

// GET /api/hr/payroll/runs
router.get('/payroll/runs', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT pr.*, s.site_code, s.site_name
       FROM payroll_runs pr
       LEFT JOIN sites s ON s.id = pr.site_id
       ORDER BY pr.published_at DESC`
    );
    return res.json({ runs: rows });
  } catch (err) {
    return next(err);
  }
});

// GET /api/hr/payroll/runs/:runId/rows
router.get('/payroll/runs/:runId/rows', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT * FROM payroll_rows WHERE run_id = $1 ORDER BY emp_code`,
      [req.params.runId]
    );
    return res.json({ rows });
  } catch (err) {
    return next(err);
  }
});

// POST /api/hr/payroll/:runId/reconcile (Upload Bank Transfer CSV to update payout statuses)
router.post('/payroll/:runId/reconcile', csvUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file?.buffer) {
      return res.status(422).json({ error: { code: 'MISSING_FILE', message: 'Bank transfer CSV is required.' } });
    }
    const records = parseBankTransferCsv(req.file.buffer);
    const allowedStatusMap = new Map([
      ['credited', 'Credited'],
      ['partly credited', 'Partly credited'],
      ['partly_credited', 'Partly credited'],
      ['returned', 'Returned'],
      ['pending', 'Pending'],
    ]);

    const summary = await withTransaction(async (client) => {
      const runRes = await client.query(`SELECT run_id FROM payroll_runs WHERE run_id = $1`, [req.params.runId]);
      if (!runRes.rows.length) {
        const err = new Error('Payroll run not found.');
        err.status = 404;
        err.code = 'RUN_NOT_FOUND';
        throw err;
      }

      const validByEmpCode = new Map();
      const unmatched = [];
      for (const rec of records) {
        const empCode = String(rec.emp_code || '').trim();
        const rawStatus = String(rec.bank_status || '').trim().toLowerCase();
        const mappedStatus = allowedStatusMap.get(rawStatus);
        if (!empCode || !mappedStatus) {
          unmatched.push({ emp_code: empCode, reason: `Invalid bank_status: ${rec.bank_status}` });
          continue;
        }
        const utr = rec.utr_number ? String(rec.utr_number).trim() : null;
        const creditedAmt = rec.credited_amount !== undefined && rec.credited_amount !== ''
          ? Number(rec.credited_amount)
          : null;
        validByEmpCode.set(empCode, {
          empCode,
          mappedStatus,
          utr,
          creditedAmt: Number.isFinite(creditedAmt) ? creditedAmt : null,
          remarks: rec.remarks ? String(rec.remarks).trim() : null,
        });
      }

      let updatedCount = 0;
      const batchRows = Array.from(validByEmpCode.values());
      if (batchRows.length > 0) {
        const upd = await client.query(
          `UPDATE payroll_rows AS pr SET
             status = u.status,
             utr_number = COALESCE(u.utr_number, pr.utr_number),
             credited_amount = COALESCE(u.credited_amount, pr.credited_amount),
             recon_remarks = u.recon_remarks,
             updated_at = NOW()
           FROM UNNEST($2::text[], $3::text[], $4::text[], $5::numeric[], $6::text[])
             AS u(emp_code, status, utr_number, credited_amount, recon_remarks)
           WHERE pr.run_id = $1 AND pr.emp_code = u.emp_code
           RETURNING pr.emp_code`,
          [
            req.params.runId,
            batchRows.map((r) => r.empCode),
            batchRows.map((r) => r.mappedStatus),
            batchRows.map((r) => r.utr),
            batchRows.map((r) => r.creditedAmt),
            batchRows.map((r) => r.remarks),
          ]
        );
        const updatedSet = new Set(upd.rows.map((r) => r.emp_code));
        updatedCount = updatedSet.size;
        for (const r of batchRows) {
          if (!updatedSet.has(r.empCode)) {
            unmatched.push({ emp_code: r.empCode, reason: 'Employee code not found in this payroll run' });
          }
        }
      }

      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'hr',
        entityType: 'PAYROLL_RECONCILIATION',
        entityId: req.params.runId,
        action: 'BANK_RECONCILIATION_APPLIED',
        details: { updated_count: updatedCount, unmatched_count: unmatched.length },
      });

      return { updatedCount, unmatched };
    });

    return res.json(summary);
  } catch (err) {
    return next(err);
  }
});

// GET /api/hr/attendance?site_id=...&month=YYYY-MM
router.get('/attendance', async (req, res, next) => {
  try {
    const siteId = String(req.query.site_id || '').trim();
    const month = String(req.query.month || new Date().toISOString().slice(0, 7)).trim();
    if (!siteId) {
      return res.status(422).json({ error: { code: 'SITE_REQUIRED', message: 'site_id query parameter is required.' } });
    }
    const { monthDays } = getMonthDays(month);
    const { rows } = await query(
      `SELECT wp.user_id AS worker_user_id, u.name, wp.employee_code, wp.skill_category, wp.monthly_wage_inr,
              COALESCE(ar.paid_days, 0) AS paid_days,
              COALESCE(ar.overtime_hours, 0) AS overtime_hours,
              COALESCE(ar.other_earnings, 0) AS other_earnings,
              COALESCE(ar.other_deductions, 0) AS other_deductions,
              COALESCE(ar.notes, '') AS notes,
              ar.updated_at AS attendance_updated_at
       FROM worker_profiles wp
       JOIN users u ON u.id = wp.user_id
       LEFT JOIN attendance_records ar
         ON ar.worker_user_id = wp.user_id AND ar.site_id = wp.site_id AND ar.month = $2
       WHERE wp.site_id = $1 AND wp.status = 'JOINED' AND wp.employee_code IS NOT NULL
       ORDER BY wp.employee_code`,
      [siteId, month]
    );
    return res.json({ month, monthDays, workers: rows });
  } catch (err) {
    return next(err);
  }
});

// POST /api/hr/payroll/calculate-from-attendance (Dry-run auto salary calculation)
router.post('/payroll/calculate-from-attendance', async (req, res, next) => {
  try {
    const { site_id, month, overrides = {}, entries = null } = req.body || {};
    if (!site_id || !month) {
      return res.status(422).json({
        error: { code: 'MISSING_FIELDS', message: 'site_id and month (YYYY-MM) are required.' },
      });
    }
    const report = await withTransaction((client) =>
      calculateSalaryFromAttendance(client, {
        siteId: site_id,
        month: String(month).trim(),
        overrides,
        entries,
      })
    );
    return res.json({ calculation: report });
  } catch (err) {
    return next(err);
  }
});

// POST /api/hr/payroll/publish-from-attendance (Idempotent publish from calculated attendance)
router.post('/payroll/publish-from-attendance', idempotencyMiddleware, async (req, res, next) => {
  try {
    const { run_id, site_id, month, overrides = {}, entries = null } = req.body || {};
    const cleanRunId = String(run_id || '').trim();
    if (!cleanRunId || !site_id || !month) {
      return res.status(422).json({
        error: { code: 'MISSING_FIELDS', message: 'run_id, site_id, and month are required.' },
      });
    }

    const published = await withTransaction(async (client) => {
      const existingRun = await client.query(`SELECT run_id FROM payroll_runs WHERE run_id = $1`, [cleanRunId]);
      if (existingRun.rows.length) {
        const err = new Error(`Payroll run_id ${cleanRunId} is already published (idempotent lock).`);
        err.status = 409;
        err.code = 'PAYROLL_RUN_ALREADY_PUBLISHED';
        throw err;
      }

      const report = await calculateSalaryFromAttendance(client, {
        siteId: site_id,
        month: String(month).trim(),
        overrides,
        entries,
      });

      if (report.totalRows === 0) {
        const err = new Error('No attendance records found to calculate payroll.');
        err.status = 422;
        err.code = 'NO_ATTENDANCE_RECORDS';
        throw err;
      }
      if (report.errorCount > 0) {
        const err = new Error(`Cannot publish calculated payroll: ${report.errorCount} row(s) have errors.`);
        err.status = 422;
        err.code = 'PAYROLL_VALIDATION_FAILED';
        err.details = { errors: report.errors };
        throw err;
      }

      const runRes = await client.query(
        `INSERT INTO payroll_runs (run_id, site_id, month, month_days, status, total_workers, total_gross, total_net, published_by)
         VALUES ($1, $2, $3, $4, 'PUBLISHED', $5, $6, $7, $8)
         RETURNING *`,
        [
          cleanRunId,
          site_id,
          report.month,
          report.monthDays,
          report.totalRows,
          report.totalGross,
          report.totalNet,
          req.user.id,
        ]
      );

      await client.query(
        `INSERT INTO payroll_rows (
           run_id, month, emp_code, worker_user_id, worker_name, paid_days,
           basic, hra, other_earnings, overtime_pay, gross,
           epf, epf_employer, esic, esic_employer, pt, other_deductions, net_pay,
           min_wage_compliant, min_wage_override_note, status
         )
         SELECT
           u.run_id, u.month, u.emp_code, u.worker_user_id, u.worker_name, u.paid_days,
           u.basic, u.hra, u.other_earnings, u.overtime_pay, u.gross,
           u.epf, u.epf_employer, u.esic, u.esic_employer, u.pt, u.other_deductions, u.net_pay,
           u.min_wage_compliant, u.min_wage_override_note, 'Pending'
         FROM UNNEST(
           $1::text[], $2::text[], $3::text[], $4::uuid[], $5::text[], $6::numeric[],
           $7::numeric[], $8::numeric[], $9::numeric[], $10::numeric[], $11::numeric[],
           $12::numeric[], $13::numeric[], $14::numeric[], $15::numeric[], $16::numeric[], $17::numeric[], $18::numeric[],
           $19::boolean[], $20::text[]
         ) AS u(
           run_id, month, emp_code, worker_user_id, worker_name, paid_days,
           basic, hra, other_earnings, overtime_pay, gross,
           epf, epf_employer, esic, esic_employer, pt, other_deductions, net_pay,
           min_wage_compliant, min_wage_override_note
         )`,
        [
          report.rows.map(() => cleanRunId),
          report.rows.map(() => report.month),
          report.rows.map((r) => r.emp_code),
          report.rows.map((r) => r.worker_user_id),
          report.rows.map((r) => r.worker_name),
          report.rows.map((r) => r.paid_days),
          report.rows.map((r) => r.basic),
          report.rows.map((r) => r.hra),
          report.rows.map((r) => r.other_earnings),
          report.rows.map((r) => r.overtime_pay),
          report.rows.map((r) => r.gross),
          report.rows.map((r) => r.epf),
          report.rows.map((r) => r.epf_employer),
          report.rows.map((r) => r.esic),
          report.rows.map((r) => r.esic_employer),
          report.rows.map((r) => r.pt),
          report.rows.map((r) => r.other_deductions),
          report.rows.map((r) => r.net_pay),
          report.rows.map((r) => r.min_wage_compliant),
          report.rows.map((r) => r.min_wage_override_note),
        ]
      );

      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'hr',
        entityType: 'PAYROLL_RUN',
        entityId: cleanRunId,
        action: 'PAYROLL_RUN_PUBLISHED_FROM_ATTENDANCE',
        details: {
          source: 'ATTENDANCE_AUTO_CALC',
          month: report.month,
          pf_rule: report.pfRuleCode,
          total_workers: report.totalRows,
          total_net: report.totalNet,
        },
      });

      return runRes.rows[0];
    });

    return res.status(201).json({ run: published });
  } catch (err) {
    return next(err);
  }
});

// GET /api/hr/audit-logs (Paginated)
router.get('/audit-logs', async (req, res, next) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const countRes = await query(`SELECT COUNT(*)::int AS total FROM audit_logs`);
    const { rows } = await query(
      `SELECT id, actor_user_id, actor_role, entity_type, entity_id, action, details, created_at
       FROM audit_logs ORDER BY id DESC LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    return res.json({ logs: rows, total: countRes.rows[0]?.total || 0, limit, offset });
  } catch (err) {
    return next(err);
  }
});

export default router;
