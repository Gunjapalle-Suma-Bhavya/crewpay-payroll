import express from 'express';
import { query, withTransaction } from '../config/db.js';
import { writeAuditLog } from '../lib/audit.js';
import { encryptText, hmacSha256 } from '../lib/crypto.js';
import { normalizeIndianPhone } from '../lib/authProvider.js';
import { getMonthDays } from '../lib/payrollEngine.js';
import { requireAuth, requireRole, idempotencyMiddleware } from '../middleware/auth.js';

const router = express.Router();

router.use(requireAuth, requireRole('supervisor'));

// GET /api/supervisor/workers (Strictly restricted to supervisor's assigned site_id, paginated)
router.get('/workers', async (req, res, next) => {
  try {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const statusFilter = String(req.query.status || '').trim().toUpperCase();
    const search = String(req.query.q || '').trim();

    const params = [req.user.site_id];
    const conditions = [`wp.site_id = $1`, `u.role = 'worker'`];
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
       JOIN sites s ON s.id = wp.site_id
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

// POST /api/supervisor/workers/:userId/review (Approve, Send Back <=2, Reject)
router.post('/workers/:userId/review', idempotencyMiddleware, async (req, res, next) => {
  try {
    const { decision, remarks, physicalChecklist } = req.body || {};
    if (!['APPROVE', 'SEND_BACK', 'REJECT'].includes(decision)) {
      return res.status(422).json({
        error: { code: 'INVALID_DECISION', message: 'decision must be APPROVE, SEND_BACK, or REJECT.' },
      });
    }

    const updated = await withTransaction(async (client) => {
      const wpRes = await client.query(
        `SELECT * FROM worker_profiles WHERE user_id = $1 AND site_id = $2 FOR UPDATE`,
        [req.params.userId, req.user.site_id]
      );
      const wp = wpRes.rows[0];
      if (!wp) {
        const err = new Error('Worker not found at your assigned site.');
        err.status = 404;
        err.code = 'WORKER_NOT_FOUND';
        throw err;
      }
      if (wp.status !== 'SUBMITTED') {
        const err = new Error(`Supervisor review is only allowed when status is SUBMITTED (current: ${wp.status}).`);
        err.status = 409;
        err.code = 'INVALID_STATE_TRANSITION';
        throw err;
      }

      if (decision === 'APPROVE') {
        const chk = physicalChecklist || {};
        if (!chk.aadhaar || !chk.pan || !chk.bank || !chk.photo) {
          const err = new Error('Complete all 4 physical-original verification checkboxes before approving.');
          err.status = 422;
          err.code = 'PHYSICAL_CHECKLIST_INCOMPLETE';
          throw err;
        }
      }

      let nextStatus = 'SUPERVISOR_APPROVED';
      let nextSendBack = wp.send_back_count;

      if (decision === 'SEND_BACK') {
        if (wp.send_back_count >= 2) {
          const err = new Error('Maximum of 2 send-backs reached for this worker. Approve or Reject.');
          err.status = 422;
          err.code = 'MAX_SEND_BACKS_EXCEEDED';
          throw err;
        }
        if (!remarks || String(remarks).trim().length < 3) {
          const err = new Error('Remarks are required when sending an application back.');
          err.status = 422;
          err.code = 'REMARKS_REQUIRED';
          throw err;
        }
        nextStatus = 'SENT_BACK';
        nextSendBack = wp.send_back_count + 1;
      } else if (decision === 'REJECT') {
        if (!remarks || String(remarks).trim().length < 3) {
          const err = new Error('Rejection reason remarks are required.');
          err.status = 422;
          err.code = 'REMARKS_REQUIRED';
          throw err;
        }
        nextStatus = 'REJECTED';
      }

      const upd = await client.query(
        `UPDATE worker_profiles SET
           status = $2,
           send_back_count = $3,
           physical_check_json = COALESCE($4::jsonb, physical_check_json),
           supervisor_remarks = $5,
           updated_at = NOW()
         WHERE user_id = $1
         RETURNING user_id, status, send_back_count, supervisor_remarks`,
        [
          req.params.userId,
          nextStatus,
          nextSendBack,
          physicalChecklist ? JSON.stringify(physicalChecklist) : null,
          remarks ? String(remarks).trim() : null,
        ]
      );

      await client.query(
        `UPDATE worker_applications SET
           status = $2,
           send_back_count = $3,
           remarks = $4,
           updated_at = NOW()
         WHERE id = (
           SELECT id FROM worker_applications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1
         )`,
        [req.params.userId, nextStatus, nextSendBack, remarks ? String(remarks).trim() : null]
      );

      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'supervisor',
        entityType: 'WORKER_PROFILE',
        entityId: req.params.userId,
        action: `SUPERVISOR_${decision}`,
        details: { from_status: wp.status, to_status: nextStatus, send_back_count: nextSendBack },
      });

      return upd.rows[0];
    });

    return res.json({ worker: updated });
  } catch (err) {
    return next(err);
  }
});

// POST /api/supervisor/workers/:userId/joining (Mark JOINED or NO_SHOW -> generates AMD-SITE-YYYY-XXXX)
router.post('/workers/:userId/joining', idempotencyMiddleware, async (req, res, next) => {
  try {
    const { status } = req.body || {};
    if (!['JOINED', 'NO_SHOW'].includes(status)) {
      return res.status(422).json({
        error: { code: 'INVALID_JOINING_STATUS', message: 'status must be JOINED or NO_SHOW.' },
      });
    }

    const updated = await withTransaction(async (client) => {
      const wpRes = await client.query(
        `SELECT wp.*, s.site_code
         FROM worker_profiles wp
         JOIN sites s ON s.id = wp.site_id
         WHERE wp.user_id = $1 AND wp.site_id = $2
         FOR UPDATE OF wp`,
        [req.params.userId, req.user.site_id]
      );
      const wp = wpRes.rows[0];
      if (!wp) {
        const err = new Error('Worker not found at your assigned site.');
        err.status = 404;
        err.code = 'WORKER_NOT_FOUND';
        throw err;
      }
      if (wp.status !== 'HR_APPROVED') {
        const err = new Error(`Worker must be HR_APPROVED before marking ${status} (current: ${wp.status}).`);
        err.status = 409;
        err.code = 'INVALID_STATE_TRANSITION';
        throw err;
      }

      let empCode = wp.employee_code;
      if (status === 'JOINED') {
        if (wp.is_apprentice && (!wp.naps_nats_contract_no || !wp.naps_nats_contract_no.trim())) {
          const err = new Error(
            'NAPS/NATS Apprentice cannot be marked Joined until HR enters the government contract number.'
          );
          err.status = 422;
          err.code = 'APPRENTICE_CONTRACT_REQUIRED';
          throw err;
        }
        if (!empCode) {
          const year = new Date().getUTCFullYear();
          const seqRes = await client.query(`SELECT next_employee_code($1, $2::smallint) AS code`, [
            wp.site_code,
            year,
          ]);
          empCode = seqRes.rows[0].code;
        }
      }

      const upd = await client.query(
        `UPDATE worker_profiles SET
           status = $2::varchar,
           employee_code = $3,
           joined_at = CASE WHEN $2::varchar = 'JOINED' THEN NOW() ELSE NULL END,
           updated_at = NOW()
         WHERE user_id = $1
         RETURNING user_id, status, employee_code, joined_at`,
        [req.params.userId, status, empCode]
      );

      await client.query(
        `UPDATE worker_applications SET
           status = $2::varchar,
           employee_code = $3,
           joined_at = CASE WHEN $2::varchar = 'JOINED' THEN NOW() ELSE NULL END,
           updated_at = NOW()
         WHERE id = (
           SELECT id FROM worker_applications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1
         )`,
        [req.params.userId, status, empCode]
      );

      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'supervisor',
        entityType: 'WORKER_PROFILE',
        entityId: req.params.userId,
        action: `SUPERVISOR_MARKED_${status}`,
        details: { employee_code: empCode },
      });

      return upd.rows[0];
    });

    return res.json({ worker: updated });
  } catch (err) {
    return next(err);
  }
});

// POST /api/supervisor/workers (Supervisor/Recruiter adds a worker directly to their assigned site)
router.post('/workers', idempotencyMiddleware, async (req, res, next) => {
  try {
    const {
      name,
      phone,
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

    const normalizedPhone = normalizeIndianPhone(phone);
    if (!name || String(name).trim().length < 2) {
      return res.status(422).json({ error: { code: 'INVALID_NAME', message: 'Worker full name is required.' } });
    }
    if (!normalizedPhone) {
      return res.status(422).json({
        error: { code: 'INVALID_PHONE', message: 'Enter a valid 10-digit Indian mobile number.' },
      });
    }

    const cleanAadhaar = aadhaar_number ? String(aadhaar_number).replace(/[\s-]/g, '') : null;
    if (cleanAadhaar && !/^\d{12}$/.test(cleanAadhaar)) {
      return res.status(422).json({ error: { code: 'INVALID_AADHAAR', message: 'Aadhaar must be 12 digits.' } });
    }
    const cleanPan = pan_number ? String(pan_number).trim().toUpperCase() : null;
    if (cleanPan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleanPan)) {
      return res.status(422).json({ error: { code: 'INVALID_PAN', message: 'Invalid 10-character PAN format.' } });
    }
    const cleanBank = bank_account_number ? String(bank_account_number).replace(/\s/g, '') : null;
    if (cleanBank && !/^\d{8,18}$/.test(cleanBank)) {
      return res.status(422).json({ error: { code: 'INVALID_BANK_ACCOUNT', message: 'Bank account must be 8–18 digits.' } });
    }
    const cleanIfsc = ifsc_code ? String(ifsc_code).trim().toUpperCase() : null;
    if (cleanIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
      return res.status(422).json({ error: { code: 'INVALID_IFSC', message: 'Invalid 11-character IFSC code.' } });
    }
    const cleanUan = uan_number ? String(uan_number).replace(/[\s-]/g, '') : null;
    if (cleanUan && !/^\d{12}$/.test(cleanUan)) {
      return res.status(422).json({ error: { code: 'INVALID_UAN', message: 'UAN must be exactly 12 digits.' } });
    }
    const cleanWage =
      monthly_wage_inr !== undefined && monthly_wage_inr !== '' && monthly_wage_inr !== null
        ? Number(monthly_wage_inr)
        : null;
    if (cleanWage !== null && (!Number.isFinite(cleanWage) || cleanWage < 0)) {
      return res.status(422).json({ error: { code: 'INVALID_WAGE', message: 'Monthly wage must be non-negative.' } });
    }

    const created = await withTransaction(async (client) => {
      const existingPhone = await client.query(`SELECT id FROM users WHERE phone = $1`, [normalizedPhone]);
      if (existingPhone.rows.length) {
        const err = new Error('A user with this mobile number is already registered.');
        err.status = 409;
        err.code = 'DUPLICATE_PHONE';
        throw err;
      }

      const aadhaarHmac = cleanAadhaar ? hmacSha256(`AADHAAR:${cleanAadhaar}`) : null;
      const panHmac = cleanPan ? hmacSha256(`PAN:${cleanPan}`) : null;
      const bankHmac = cleanBank ? hmacSha256(`BANK:${cleanBank}`) : null;
      const uanHmac = cleanUan ? hmacSha256(`UAN:${cleanUan}`) : null;

      if (aadhaarHmac || panHmac || uanHmac) {
        const dup = await client.query(
          `SELECT user_id FROM worker_profiles
           WHERE (aadhaar_hmac = $1 AND $1 IS NOT NULL)
              OR (pan_hmac = $2 AND $2 IS NOT NULL)
              OR (uan_hmac = $3 AND $3 IS NOT NULL)`,
          [aadhaarHmac, panHmac, uanHmac]
        );
        if (dup.rows.length) {
          const err = new Error('Duplicate Aadhaar, PAN, or UAN already exists in CrewPay.');
          err.status = 409;
          err.code = 'DUPLICATE_WORKER_BLOCKED';
          throw err;
        }
      }

      const uRes = await client.query(
        `INSERT INTO users (role, name, phone, site_id, consent_at, consent_version)
         VALUES ('worker', $1, $2, $3, NOW(), 'SUPERVISOR_ASSISTED_v1')
         RETURNING id, name, phone, site_id`,
        [String(name).trim(), normalizedPhone, req.user.site_id]
      );
      const userId = uRes.rows[0].id;

      const skill = skill_category || 'UNSKILLED';
      const apprentice = Boolean(is_apprentice);
      await client.query(
        `INSERT INTO worker_profiles (
           user_id, site_id, dob, gender, city, state, emergency_contact, skill_category,
           is_apprentice, aadhaar_last4, aadhaar_encrypted, aadhaar_hmac,
           pan_masked, pan_encrypted, pan_hmac,
           bank_account_last4, bank_account_encrypted, bank_account_hmac, ifsc_code,
           uan_last4, uan_encrypted, uan_hmac, monthly_wage_inr, status
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8,
           $9, $10, $11, $12,
           $13, $14, $15,
           $16, $17, $18, $19,
           $20, $21, $22, $23, 'DRAFT'
         )`,
        [
          userId,
          req.user.site_id,
          dob || null,
          gender || 'M',
          city ? String(city).trim() : null,
          state ? String(state).trim() : null,
          emergency_contact ? String(emergency_contact).trim() : null,
          skill,
          apprentice,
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
          cleanWage,
        ]
      );

      await client.query(
        `INSERT INTO worker_applications (user_id, site_id, skill_category, is_apprentice, status, remarks)
         VALUES ($1, $2, $3, $4, 'DRAFT', 'Created by Site Supervisor (assisted onboarding)')`,
        [userId, req.user.site_id, skill, apprentice]
      );

      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'supervisor',
        entityType: 'WORKER_PROFILE',
        entityId: userId,
        action: 'SUPERVISOR_CREATED_WORKER',
        details: { site_id: req.user.site_id, is_apprentice: apprentice, skill_category: skill },
      });

      return { user_id: userId, name: uRes.rows[0].name, phone: normalizedPhone, status: 'DRAFT' };
    });

    return res.status(201).json({ worker: created });
  } catch (err) {
    return next(err);
  }
});

// GET /api/supervisor/attendance?month=YYYY-MM (JOINED workers at assigned site + saved attendance)
router.get('/attendance', async (req, res, next) => {
  try {
    const month = String(req.query.month || new Date().toISOString().slice(0, 7)).trim();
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
      [req.user.site_id, month]
    );
    return res.json({ month, monthDays, workers: rows });
  } catch (err) {
    return next(err);
  }
});

// POST /api/supervisor/attendance (Upsert monthly attendance for JOINED workers at assigned site)
router.post('/attendance', idempotencyMiddleware, async (req, res, next) => {
  try {
    const { month, records } = req.body || {};
    const { monthDays } = getMonthDays(String(month || '').trim());
    if (!Array.isArray(records) || records.length === 0) {
      return res.status(422).json({ error: { code: 'EMPTY_ATTENDANCE', message: 'Provide at least one attendance record.' } });
    }

    const saved = await withTransaction(async (client) => {
      const validWorkersRes = await client.query(
        `SELECT user_id FROM worker_profiles WHERE site_id = $1 AND status = 'JOINED'`,
        [req.user.site_id]
      );
      const validSet = new Set(validWorkersRes.rows.map((r) => r.user_id));

      let count = 0;
      for (const rec of records) {
        if (!validSet.has(rec.worker_user_id)) continue;
        const paidDays = Number(rec.paid_days || 0);
        const overtimeHours = Number(rec.overtime_hours || 0);
        const otherEarnings = Number(rec.other_earnings || 0);
        const otherDeductions = Number(rec.other_deductions || 0);
        if (paidDays < 0 || paidDays > monthDays || overtimeHours < 0 || otherEarnings < 0 || otherDeductions < 0) {
          const err = new Error(`Invalid attendance values (paid_days must be 0–${monthDays}, others >= 0).`);
          err.status = 422;
          err.code = 'INVALID_ATTENDANCE';
          throw err;
        }
        await client.query(
          `INSERT INTO attendance_records (
             site_id, worker_user_id, month, paid_days, overtime_hours,
             other_earnings, other_deductions, notes, recorded_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (site_id, worker_user_id, month) DO UPDATE SET
             paid_days = EXCLUDED.paid_days,
             overtime_hours = EXCLUDED.overtime_hours,
             other_earnings = EXCLUDED.other_earnings,
             other_deductions = EXCLUDED.other_deductions,
             notes = EXCLUDED.notes,
             recorded_by = EXCLUDED.recorded_by,
             updated_at = NOW()`,
          [
            req.user.site_id,
            rec.worker_user_id,
            String(month).trim(),
            paidDays,
            overtimeHours,
            otherEarnings,
            otherDeductions,
            rec.notes ? String(rec.notes).trim() : null,
            req.user.id,
          ]
        );
        count += 1;
      }

      await writeAuditLog(client, {
        actorUserId: req.user.id,
        actorRole: 'supervisor',
        entityType: 'ATTENDANCE',
        entityId: `${req.user.site_id}:${month}`,
        action: 'ATTENDANCE_SAVED',
        details: { month, saved_count: count },
      });

      return count;
    });

    return res.json({ month, savedCount: saved });
  } catch (err) {
    return next(err);
  }
});

export default router;
