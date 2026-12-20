import express from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import { query, withTransaction } from '../config/db.js';
import { encryptBuffer, encryptText, hmacSha256, sha256Hex } from '../lib/crypto.js';
import { putEncryptedObject, deleteEncryptedObject } from '../lib/storage.js';
import { validateUploadedDocument, MAX_DOC_BYTES } from '../lib/aadhaarGate.js';
import { writeAuditLog } from '../lib/audit.js';
import { generateSlipPdfBuffer } from '../lib/pdfGenerator.js';
import { requireAuth, requireRole, idempotencyMiddleware } from '../middleware/auth.js';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOC_BYTES + 1024 }, // slight margin so validator returns clean 422
});

// GET /api/worker/sites (public/authenticated list of active sites for Part-I dropdown)
router.get('/sites', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, site_code, site_name, state_code, zone FROM sites WHERE is_active = TRUE ORDER BY site_code`
    );
    return res.json({ sites: rows });
  } catch (err) {
    return next(err);
  }
});

// GET /api/worker/profile
router.get('/profile', requireAuth, requireRole('worker'), async (req, res, next) => {
  try {
    const profileRes = await query(
      `SELECT wp.*, s.site_code, s.site_name
       FROM worker_profiles wp
       LEFT JOIN sites s ON s.id = wp.site_id
       WHERE wp.user_id = $1`,
      [req.user.id]
    );
    const docsRes = await query(
      `SELECT id, doc_type, mime_type, size_bytes, status, remarks, created_at, updated_at
       FROM documents WHERE user_id = $1 ORDER BY created_at`,
      [req.user.id]
    );
    const profile = profileRes.rows[0] || null;
    if (profile) {
      delete profile.aadhaar_encrypted;
      delete profile.aadhaar_hmac;
      delete profile.pan_encrypted;
      delete profile.pan_hmac;
      delete profile.bank_account_encrypted;
      delete profile.bank_account_hmac;
      delete profile.uan_encrypted;
      delete profile.uan_hmac;
    }
    return res.json({ user: req.user, profile, documents: docsRes.rows });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/worker/profile (Part-I form saved to Postgres)
router.put('/profile', requireAuth, requireRole('worker'), idempotencyMiddleware, async (req, res, next) => {
  try {
    const {
      name,
      site_id,
      dob,
      gender,
      city,
      state,
      emergency_contact,
      skill_category,
      is_apprentice,
      aadhaar_number,
      pan_number,
      bank_account_number,
      ifsc_code,
      uan_number,
      monthly_wage_inr,
    } = req.body || {};

    if (!name || !site_id || !dob || !gender || !city || !state || !emergency_contact) {
      return res.status(422).json({
        error: {
          code: 'MISSING_PROFILE_FIELDS',
          message: 'Name, site, DOB, gender, city, state, and emergency contact are required.',
        },
      });
    }

    const cleanIfsc = ifsc_code ? String(ifsc_code).trim().toUpperCase() : null;
    if (cleanIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
      return res.status(422).json({ error: { code: 'INVALID_IFSC', message: 'Invalid 11-character IFSC code.' } });
    }

    const cleanPan = pan_number ? String(pan_number).trim().toUpperCase() : null;
    if (cleanPan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleanPan)) {
      return res.status(422).json({ error: { code: 'INVALID_PAN', message: 'Invalid 10-character PAN format.' } });
    }

    const cleanAadhaar = aadhaar_number ? String(aadhaar_number).replace(/[\s-]/g, '') : null;
    if (cleanAadhaar && !/^\d{12}$/.test(cleanAadhaar)) {
      return res.status(422).json({ error: { code: 'INVALID_AADHAAR', message: 'Aadhaar must be 12 digits.' } });
    }

    const cleanBank = bank_account_number ? String(bank_account_number).replace(/\s/g, '') : null;
    if (cleanBank && !/^\d{8,18}$/.test(cleanBank)) {
      return res.status(422).json({ error: { code: 'INVALID_BANK_ACCOUNT', message: 'Bank account must be 8–18 digits.' } });
    }

    const cleanUan = uan_number ? String(uan_number).replace(/[\s-]/g, '') : null;
    if (cleanUan && !/^\d{12}$/.test(cleanUan)) {
      return res.status(422).json({ error: { code: 'INVALID_UAN', message: 'UAN must be exactly 12 digits.' } });
    }

    const cleanMonthlyWage =
      monthly_wage_inr !== undefined && monthly_wage_inr !== '' && monthly_wage_inr !== null
        ? Number(monthly_wage_inr)
        : null;
    if (cleanMonthlyWage !== null && (!Number.isFinite(cleanMonthlyWage) || cleanMonthlyWage < 0)) {
      return res.status(422).json({ error: { code: 'INVALID_WAGE', message: 'Monthly wage must be a non-negative number.' } });
    }

    const updated = await withTransaction(async (client) => {
      const currRes = await client.query(`SELECT status FROM worker_profiles WHERE user_id = $1 FOR UPDATE`, [req.user.id]);
      const currStatus = currRes.rows[0]?.status || 'DRAFT';
      if (!['DRAFT', 'SENT_BACK'].includes(currStatus)) {
        const err = new Error(`Profile cannot be edited while in status ${currStatus}`);
        err.status = 409;
        err.code = 'PROFILE_LOCKED';
        throw err;
      }

      const aadhaarHmac = cleanAadhaar ? hmacSha256(`AADHAAR:${cleanAadhaar}`) : null;
      const panHmac = cleanPan ? hmacSha256(`PAN:${cleanPan}`) : null;
      const bankHmac = cleanBank ? hmacSha256(`BANK:${cleanBank}`) : null;
      const uanHmac = cleanUan ? hmacSha256(`UAN:${cleanUan}`) : null;

      // Duplicate check across other workers
      if (aadhaarHmac || panHmac || uanHmac) {
        const dupRes = await client.query(
          `SELECT user_id FROM worker_profiles
           WHERE user_id <> $1 AND (
             (aadhaar_hmac = $2 AND $2 IS NOT NULL)
             OR (pan_hmac = $3 AND $3 IS NOT NULL)
             OR (uan_hmac = $4 AND $4 IS NOT NULL)
           )`,
          [req.user.id, aadhaarHmac, panHmac, uanHmac]
        );
        if (dupRes.rows.length) {
          const err = new Error('Duplicate Aadhaar, PAN, or UAN already exists in CrewPay.');
          err.status = 409;
          err.code = 'DUPLICATE_WORKER_BLOCKED';
          throw err;
        }
      }

      await client.query(`UPDATE users SET name = $1, site_id = $2, updated_at = NOW() WHERE id = $3`, [
        String(name).trim(),
        site_id,
        req.user.id,
      ]);

      const profRes = await client.query(
        `UPDATE worker_profiles SET
           site_id = $2,
           dob = $3,
           gender = $4,
           city = $5,
           state = $6,
           emergency_contact = $7,
           skill_category = $8,
           is_apprentice = $9,
           aadhaar_last4 = COALESCE($10, aadhaar_last4),
           aadhaar_encrypted = COALESCE($11, aadhaar_encrypted),
           aadhaar_hmac = COALESCE($12, aadhaar_hmac),
           pan_masked = COALESCE($13, pan_masked),
           pan_encrypted = COALESCE($14, pan_encrypted),
           pan_hmac = COALESCE($15, pan_hmac),
           bank_account_last4 = COALESCE($16, bank_account_last4),
           bank_account_encrypted = COALESCE($17, bank_account_encrypted),
           bank_account_hmac = COALESCE($18, bank_account_hmac),
           ifsc_code = COALESCE($19, ifsc_code),
           uan_last4 = COALESCE($20, uan_last4),
           uan_encrypted = COALESCE($21, uan_encrypted),
           uan_hmac = COALESCE($22, uan_hmac),
           monthly_wage_inr = COALESCE($23, monthly_wage_inr),
           updated_at = NOW()
         WHERE user_id = $1
         RETURNING user_id, site_id, dob, gender, city, state, emergency_contact, skill_category,
                   aadhaar_last4, pan_masked, bank_account_last4, ifsc_code, uan_last4, monthly_wage_inr,
                   employee_code, is_apprentice, naps_nats_contract_no, status, send_back_count`,
        [
          req.user.id,
          site_id,
          dob,
          gender,
          String(city).trim(),
          String(state).trim(),
          String(emergency_contact).trim(),
          skill_category || 'UNSKILLED',
          Boolean(is_apprentice),
          cleanAadhaar ? cleanAadhaar.slice(-4) : null,
          cleanAadhaar ? encryptText(cleanAadhaar) : null,
          aadhaarHmac,
          cleanPan ? `XXXXX${cleanPan.slice(5)}` : null,
          cleanPan ? encryptText(cleanPan) : null,
          panHmac,
          cleanBank ? cleanBank.slice(-4) : null,
          cleanBank ? encryptText(cleanBank) : null,
          bankHmac,
          cleanIfsc,
          cleanUan ? cleanUan.slice(-4) : null,
          cleanUan ? encryptText(cleanUan) : null,
          uanHmac,
          cleanMonthlyWage,
        ]
      );

      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'worker',
        entityType: 'WORKER_PROFILE',
        entityId: req.user.id,
        action: 'PROFILE_PART1_SAVED',
        details: { site_id, is_apprentice: Boolean(is_apprentice) },
      });

      return profRes.rows[0];
    });

    return res.json({ profile: updated });
  } catch (err) {
    return next(err);
  }
});

// POST /api/worker/documents (Part-II Upload with strict 20-100KB, JPEG/PNG & Aadhaar Masking Gate)
router.post('/documents', requireAuth, requireRole('worker'), upload.single('file'), async (req, res, next) => {
  try {
    const docType = String(req.body?.doc_type || '').trim().toUpperCase();
    const allowedTypes = [
      'PHOTO',
      'AADHAAR_MASKED',
      'PAN',
      'BANK_PASSBOOK',
      'EDUCATION_CERT',
      'PAST_JOB_PROOF',
    ];
    if (!allowedTypes.includes(docType)) {
      return res.status(422).json({
        error: { code: 'INVALID_DOC_TYPE', message: `doc_type must be one of: ${allowedTypes.join(', ')}` },
      });
    }
    if (!req.file || !req.file.buffer) {
      return res.status(422).json({ error: { code: 'MISSING_FILE', message: 'Image file is required.' } });
    }

    const validation = await validateUploadedDocument(req.file.buffer, docType);
    const { ciphertext, ivHex, authTagHex } = encryptBuffer(req.file.buffer);
    const hash = sha256Hex(req.file.buffer);
    const ext = validation.mimeType === 'image/png' ? 'png' : 'jpg';
    const storageKey = `${req.user.id}/${docType.toLowerCase()}-${crypto.randomUUID()}.${ext}.enc`;

    await putEncryptedObject(storageKey, ciphertext);

    let docRow;
    try {
      docRow = await withTransaction(async (client) => {
        const oldRes = await client.query(
          `SELECT storage_key FROM documents WHERE user_id = $1 AND doc_type = $2`,
          [req.user.id, docType]
        );
        const upserted = await client.query(
          `INSERT INTO documents (user_id, doc_type, storage_key, mime_type, size_bytes, enc_iv, enc_auth_tag, sha256_hash, status, verified_by, verified_at, remarks)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', NULL, NULL, NULL)
           ON CONFLICT (user_id, doc_type)
           DO UPDATE SET
             storage_key = EXCLUDED.storage_key,
             mime_type = EXCLUDED.mime_type,
             size_bytes = EXCLUDED.size_bytes,
             enc_iv = EXCLUDED.enc_iv,
             enc_auth_tag = EXCLUDED.enc_auth_tag,
             sha256_hash = EXCLUDED.sha256_hash,
             status = 'PENDING',
             verified_by = NULL,
             verified_at = NULL,
             remarks = NULL,
             updated_at = NOW()
           RETURNING id, doc_type, mime_type, size_bytes, status, created_at, updated_at`,
          [req.user.id, docType, storageKey, validation.mimeType, validation.sizeBytes, ivHex, authTagHex, hash]
        );

        await writeAuditLog(client, {
          actorUserId: req.user.id,
          actorRole: 'worker',
          entityType: 'DOCUMENT',
          entityId: upserted.rows[0].id,
          action: 'DOCUMENT_UPLOADED',
          details: { doc_type: docType, size_bytes: validation.sizeBytes },
        });

        if (oldRes.rows[0]?.storage_key && oldRes.rows[0].storage_key !== storageKey) {
          await deleteEncryptedObject(oldRes.rows[0].storage_key).catch(() => {});
        }
        return upserted.rows[0];
      });
    } catch (dbErr) {
      await deleteEncryptedObject(storageKey).catch(() => {});
      throw dbErr;
    }

    return res.status(201).json({ document: docRow });
  } catch (err) {
    return next(err);
  }
});

// POST /api/worker/submit
router.post('/submit', requireAuth, requireRole('worker'), idempotencyMiddleware, async (req, res, next) => {
  try {
    const profile = await withTransaction(async (client) => {
      const pRes = await client.query(`SELECT * FROM worker_profiles WHERE user_id = $1 FOR UPDATE`, [req.user.id]);
      const wp = pRes.rows[0];
      if (!wp || !['DRAFT', 'SENT_BACK'].includes(wp.status)) {
        const err = new Error(`Cannot submit from status ${wp?.status || 'UNKNOWN'}`);
        err.status = 409;
        err.code = 'INVALID_STATE_TRANSITION';
        throw err;
      }
      if (!wp.site_id || !wp.dob || !wp.city || !wp.state || !wp.emergency_contact) {
        const err = new Error('Complete Part-I profile details before submitting.');
        err.status = 422;
        err.code = 'PART1_INCOMPLETE';
        throw err;
      }
      const dRes = await client.query(`SELECT doc_type FROM documents WHERE user_id = $1`, [req.user.id]);
      const uploaded = new Set(dRes.rows.map((d) => d.doc_type));
      const requiredDocs = ['PHOTO', 'AADHAAR_MASKED', 'PAN', 'BANK_PASSBOOK'];
      const missingDocs = requiredDocs.filter((t) => !uploaded.has(t));
      if (missingDocs.length) {
        const err = new Error(`Upload all required Part-II documents first: ${missingDocs.join(', ')}`);
        err.status = 422;
        err.code = 'PART2_INCOMPLETE';
        throw err;
      }

      const upd = await client.query(
        `UPDATE worker_profiles SET status = 'SUBMITTED', updated_at = NOW()
         WHERE user_id = $1 RETURNING status, send_back_count, site_id, skill_category, is_apprentice, naps_nats_contract_no`,
        [req.user.id]
      );
      const docIdsRes = await client.query(`SELECT id FROM documents WHERE user_id = $1 ORDER BY created_at`, [req.user.id]);
      const docIds = docIdsRes.rows.map((d) => d.id);

      const activeAppRes = await client.query(
        `SELECT id FROM worker_applications
         WHERE user_id = $1 AND status IN ('DRAFT', 'SENT_BACK')
         ORDER BY created_at DESC LIMIT 1`,
        [req.user.id]
      );
      if (activeAppRes.rows.length) {
        await client.query(
          `UPDATE worker_applications SET
             site_id = $2,
             skill_category = $3,
             is_apprentice = $4,
             status = 'SUBMITTED',
             reused_doc_ids = $5::jsonb,
             updated_at = NOW()
           WHERE id = $1`,
          [activeAppRes.rows[0].id, wp.site_id, wp.skill_category, wp.is_apprentice, JSON.stringify(docIds)]
        );
      } else {
        await client.query(
          `INSERT INTO worker_applications (
             user_id, site_id, skill_category, is_apprentice, naps_nats_contract_no,
             status, send_back_count, reused_doc_ids
           ) VALUES ($1, $2, $3, $4, $5, 'SUBMITTED', $6, $7::jsonb)`,
          [
            req.user.id,
            wp.site_id,
            wp.skill_category,
            wp.is_apprentice,
            wp.naps_nats_contract_no,
            wp.send_back_count,
            JSON.stringify(docIds),
          ]
        );
      }

      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'worker',
        entityType: 'WORKER_PROFILE',
        entityId: req.user.id,
        action: 'WORKER_APPLICATION_SUBMITTED',
        details: { from_status: wp.status, docs_count: docIds.length },
      });
      return upd.rows[0];
    });

    return res.json({ status: profile.status, send_back_count: profile.send_back_count });
  } catch (err) {
    return next(err);
  }
});

// GET /api/worker/applications (application history with reused doc count)
router.get('/applications', requireAuth, requireRole('worker'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT wa.*, s.site_code, s.site_name
       FROM worker_applications wa
       JOIN sites s ON s.id = wa.site_id
       WHERE wa.user_id = $1
       ORDER BY wa.created_at DESC`,
      [req.user.id]
    );
    return res.json({ applications: rows });
  } catch (err) {
    return next(err);
  }
});

// POST /api/worker/applications/reapply (reuse encrypted vault documents for a new site/role application)
router.post('/applications/reapply', requireAuth, requireRole('worker'), idempotencyMiddleware, async (req, res, next) => {
  try {
    const { site_id, skill_category, is_apprentice } = req.body || {};
    if (!site_id) {
      return res.status(422).json({ error: { code: 'SITE_REQUIRED', message: 'Target site_id is required to reapply.' } });
    }

    const result = await withTransaction(async (client) => {
      const wpRes = await client.query(`SELECT * FROM worker_profiles WHERE user_id = $1 FOR UPDATE`, [req.user.id]);
      const wp = wpRes.rows[0];
      if (!wp) {
        const err = new Error('Worker profile not found.');
        err.status = 404;
        err.code = 'PROFILE_NOT_FOUND';
        throw err;
      }
      if (!['JOINED', 'NO_SHOW', 'REJECTED'].includes(wp.status)) {
        const err = new Error(
          `Cannot start a new application while current status is ${wp.status}. Only JOINED, NO_SHOW, or REJECTED workers can reapply.`
        );
        err.status = 409;
        err.code = 'APPLICATION_IN_PROGRESS';
        throw err;
      }

      const siteCheck = await client.query(`SELECT id, site_code FROM sites WHERE id = $1 AND is_active = TRUE`, [site_id]);
      if (!siteCheck.rows.length) {
        const err = new Error('Target site not found or inactive.');
        err.status = 422;
        err.code = 'SITE_NOT_FOUND';
        throw err;
      }

      const docsRes = await client.query(`SELECT id, doc_type FROM documents WHERE user_id = $1 ORDER BY created_at`, [req.user.id]);
      const reusedIds = docsRes.rows.map((d) => d.id);
      const nextSkill = skill_category || wp.skill_category || 'UNSKILLED';
      const nextApprentice = is_apprentice !== undefined ? Boolean(is_apprentice) : wp.is_apprentice;

      // Reset documents to PENDING only if worker was previously REJECTED; otherwise carry forward verified vault docs
      if (wp.status === 'REJECTED') {
        await client.query(`UPDATE documents SET status = 'PENDING', verified_by = NULL, verified_at = NULL, updated_at = NOW() WHERE user_id = $1`, [req.user.id]);
      }

      const appRes = await client.query(
        `INSERT INTO worker_applications (
           user_id, site_id, skill_category, is_apprentice, status, send_back_count, reused_doc_ids, remarks
         ) VALUES ($1, $2, $3, $4, 'DRAFT', 0, $5::jsonb, $6)
         RETURNING *`,
        [
          req.user.id,
          site_id,
          nextSkill,
          nextApprentice,
          JSON.stringify(reusedIds),
          `Reused ${reusedIds.length} encrypted vault document(s) from previous application`,
        ]
      );

      await client.query(
        `UPDATE users SET site_id = $2, updated_at = NOW() WHERE id = $1`,
        [req.user.id, site_id]
      );

      await client.query(
        `UPDATE worker_profiles SET
           site_id = $2,
           skill_category = $3,
           is_apprentice = $4,
           naps_nats_contract_no = NULL,
           status = 'DRAFT',
           send_back_count = 0,
           physical_check_json = '{}'::jsonb,
           supervisor_remarks = NULL,
           hr_remarks = NULL,
           expected_joining_date = NULL,
           joined_at = NULL,
           updated_at = NOW()
         WHERE user_id = $1`,
        [req.user.id, site_id, nextSkill, nextApprentice]
      );

      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'worker',
        entityType: 'WORKER_APPLICATION',
        entityId: appRes.rows[0].id,
        action: 'WORKER_REAPPLIED_WITH_REUSED_DOCS',
        details: { site_code: siteCheck.rows[0].site_code, reused_doc_count: reusedIds.length },
      });

      return appRes.rows[0];
    });

    return res.status(201).json({ application: result, reusedDocCount: (result.reused_doc_ids || []).length });
  } catch (err) {
    return next(err);
  }
});

// GET /api/worker/payslips
router.get('/payslips', requireAuth, requireRole('worker'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT pr_row.*, pr_run.published_at, s.site_name, wp.uan_last4
       FROM payroll_rows pr_row
       JOIN payroll_runs pr_run ON pr_run.run_id = pr_row.run_id
       LEFT JOIN sites s ON s.id = pr_run.site_id
       LEFT JOIN worker_profiles wp ON wp.user_id = $1
       WHERE pr_run.status = 'PUBLISHED'
         AND (pr_row.worker_user_id = $1 OR (wp.employee_code IS NOT NULL AND pr_row.emp_code = wp.employee_code))
       ORDER BY pr_row.month DESC, pr_run.published_at DESC`,
      [req.user.id]
    );
    return res.json({ payslips: rows });
  } catch (err) {
    return next(err);
  }
});

// GET /api/worker/payslips/:rowId/pdf?type=payslip|pf
router.get('/payslips/:rowId/pdf', requireAuth, requireRole('worker'), async (req, res, next) => {
  try {
    const type = req.query.type === 'pf' ? 'pf' : 'payslip';
    const { rows } = await query(
      `SELECT pr_row.*, s.site_name, wp.uan_last4
       FROM payroll_rows pr_row
       JOIN payroll_runs pr_run ON pr_run.run_id = pr_row.run_id
       LEFT JOIN sites s ON s.id = pr_run.site_id
       LEFT JOIN worker_profiles wp ON wp.user_id = $2
       WHERE pr_row.id = $1
         AND pr_run.status = 'PUBLISHED'
         AND (pr_row.worker_user_id = $2 OR (wp.employee_code IS NOT NULL AND pr_row.emp_code = wp.employee_code))`,
      [req.params.rowId, req.user.id]
    );
    const row = rows[0];
    if (!row) {
      return res.status(404).json({ error: { code: 'PAYSLIP_NOT_FOUND', message: 'Payslip not found.' } });
    }

    const pdfBuf = await generateSlipPdfBuffer({ type, row, siteName: row.site_name });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${row.emp_code}-${row.month}-${type}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(pdfBuf);
  } catch (err) {
    return next(err);
  }
});

export default router;
