import express from 'express';
import bcrypt from 'bcryptjs';
import { query, withTransaction } from '../config/db.js';
import { getAuthProvider, normalizeIndianPhone } from '../lib/authProvider.js';
import { writeAuditLog } from '../lib/audit.js';
import { requireAuth, requireRole, signAppJwt } from '../middleware/auth.js';

const router = express.Router();

// POST /api/auth/worker/otp-login
router.post('/worker/otp-login', async (req, res, next) => {
  try {
    const { firebaseIdToken, phone, otp, consentAccepted, name } = req.body || {};
    const provider = getAuthProvider();
    const proof = await provider.verifyPhoneProof({
      idToken: firebaseIdToken,
      expectedPhone: phone,
      otp,
    });

    const result = await withTransaction(async (client) => {
      const existing = await client.query(
        `SELECT id, role, name, phone, email, site_id, consent_at, (pin_hash IS NOT NULL) AS has_pin
         FROM users WHERE phone = $1`,
        [proof.phone]
      );

      let user = existing.rows[0];
      if (user && user.role !== 'worker') {
        const err = new Error('This mobile number belongs to a non-worker portal role. Use Supervisor/HR login.');
        err.status = 403;
        err.code = 'ROLE_MISMATCH';
        throw err;
      }

      if (!user) {
        if (consentAccepted !== true) {
          const err = new Error('DPDP Act consent checkbox is mandatory for first-time worker registration.');
          err.status = 422;
          err.code = 'DPDP_CONSENT_REQUIRED';
          throw err;
        }
        const inserted = await client.query(
          `INSERT INTO users (role, name, phone, consent_at, consent_version)
           VALUES ('worker', $1, $2, NOW(), 'v1.0-2026')
           RETURNING id, role, name, phone, email, site_id, consent_at, FALSE AS has_pin`,
          [String(name || '').trim() || 'Worker', proof.phone]
        );
        user = inserted.rows[0];
        await client.query(`INSERT INTO worker_profiles (user_id) VALUES ($1)`, [user.id]);
        await writeAuditLog(client, {
          actorUserId: user.id,
          actorRole: 'worker',
          entityType: 'USER',
          entityId: user.id,
          action: 'WORKER_REGISTERED_DPDP_CONSENT',
          details: { provider: proof.provider, consent_version: 'v1.0-2026' },
        });
      } else if (!user.consent_at) {
        if (consentAccepted !== true) {
          const err = new Error('DPDP Act consent checkbox is mandatory before proceeding.');
          err.status = 422;
          err.code = 'DPDP_CONSENT_REQUIRED';
          throw err;
        }
        const updated = await client.query(
          `UPDATE users SET consent_at = NOW(), consent_version = 'v1.0-2026', updated_at = NOW()
           WHERE id = $1
           RETURNING id, role, name, phone, email, site_id, consent_at, (pin_hash IS NOT NULL) AS has_pin`,
          [user.id]
        );
        user = updated.rows[0];
        await writeAuditLog(client, {
          actorUserId: user.id,
          actorRole: 'worker',
          entityType: 'USER',
          entityId: user.id,
          action: 'WORKER_DPDP_CONSENT_RECORDED',
          details: { provider: proof.provider },
        });
      }

      return user;
    });

    const token = signAppJwt(result);
    return res.json({ token, user: result });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/worker/pin-login
router.post('/worker/pin-login', async (req, res, next) => {
  try {
    const { phone, pin } = req.body || {};
    const normalizedPhone = normalizeIndianPhone(phone);
    if (!normalizedPhone || !/^\d{4}$/.test(String(pin || ''))) {
      return res.status(422).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Valid 10-digit mobile number and 4-digit PIN are required.' },
      });
    }

    const { rows } = await query(
      `SELECT id, role, name, phone, email, site_id, consent_at, pin_hash, pin_failed_attempts, pin_locked_until
       FROM users WHERE phone = $1`,
      [normalizedPhone]
    );
    const user = rows[0];
    if (!user || user.role !== 'worker' || !user.pin_hash) {
      return res.status(401).json({
        error: { code: 'PIN_NOT_AVAILABLE', message: '4-digit PIN not configured for this mobile number. Login with OTP first.' },
      });
    }

    if (user.pin_locked_until && new Date(user.pin_locked_until) > new Date()) {
      return res.status(423).json({
        error: { code: 'PIN_LOCKED', message: 'PIN temporarily locked due to 5 failed attempts. Use OTP login.' },
      });
    }

    const ok = await bcrypt.compare(String(pin), user.pin_hash);
    if (!ok) {
      const nextAttempts = user.pin_failed_attempts + 1;
      const lockClause = nextAttempts >= 5 ? `, pin_locked_until = NOW() + INTERVAL '15 minutes'` : '';
      await query(
        `UPDATE users SET pin_failed_attempts = $1 ${lockClause} WHERE id = $2`,
        [nextAttempts, user.id]
      );
      return res.status(401).json({
        error: { code: 'PIN_INVALID', message: 'Incorrect 4-digit PIN.' },
      });
    }

    await query(`UPDATE users SET pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = $1`, [user.id]);
    const safeUser = {
      id: user.id,
      role: user.role,
      name: user.name,
      phone: user.phone,
      email: user.email,
      site_id: user.site_id,
      consent_at: user.consent_at,
      has_pin: true,
    };
    return res.json({ token: signAppJwt(safeUser), user: safeUser });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/pin/setup
router.post('/pin/setup', requireAuth, requireRole('worker'), async (req, res, next) => {
  try {
    const { pin } = req.body || {};
    if (!/^\d{4}$/.test(String(pin || ''))) {
      return res.status(422).json({
        error: { code: 'INVALID_PIN', message: 'PIN must be exactly 4 numeric digits.' },
      });
    }
    const pinHash = await bcrypt.hash(String(pin), 10);
    await query(
      `UPDATE users SET pin_hash = $1, pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = NOW() WHERE id = $2`,
      [pinHash, req.user.id]
    );
    return res.json({ message: '4-digit login PIN saved.', has_pin: true });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/supervisor/login (Email+Password OR Firebase Phone OTP, restricted to role='supervisor' + site_id)
router.post('/supervisor/login', async (req, res, next) => {
  try {
    const { email, password, firebaseIdToken, phone } = req.body || {};
    let user = null;

    if (firebaseIdToken) {
      const provider = getAuthProvider();
      const proof = await provider.verifyPhoneProof({ idToken: firebaseIdToken, expectedPhone: phone });
      const { rows } = await query(
        `SELECT id, role, name, phone, email, site_id, consent_at FROM users WHERE phone = $1`,
        [proof.phone]
      );
      user = rows[0];
    } else if (email && password) {
      const { rows } = await query(
        `SELECT id, role, name, phone, email, site_id, password_hash, consent_at
         FROM users WHERE lower(email) = lower($1)`,
        [String(email).trim()]
      );
      const found = rows[0];
      if (!found || !found.password_hash) {
        return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' } });
      }
      const ok = await bcrypt.compare(String(password), found.password_hash);
      if (!ok) {
        return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' } });
      }
      user = found;
    } else {
      return res.status(422).json({
        error: { code: 'CREDENTIALS_REQUIRED', message: 'Provide Email + Password or Firebase Mobile OTP.' },
      });
    }

    if (!user || user.role !== 'supervisor' || !user.site_id) {
      return res.status(403).json({
        error: {
          code: 'RBAC_FORBIDDEN',
          message: 'Access denied. Account must be an active Supervisor assigned to a site.',
        },
      });
    }

    const safeUser = {
      id: user.id,
      role: user.role,
      name: user.name,
      phone: user.phone,
      email: user.email,
      site_id: user.site_id,
    };
    return res.json({ token: signAppJwt(safeUser), user: safeUser });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/hr/login (Email+Password restricted to role='hr')
router.post('/hr/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(422).json({
        error: { code: 'CREDENTIALS_REQUIRED', message: 'Email and password are required.' },
      });
    }
    const { rows } = await query(
      `SELECT id, role, name, phone, email, site_id, password_hash FROM users WHERE lower(email) = lower($1)`,
      [String(email).trim()]
    );
    const found = rows[0];
    if (!found || !found.password_hash) {
      return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' } });
    }
    const ok = await bcrypt.compare(String(password), found.password_hash);
    if (!ok) {
      return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' } });
    }
    if (found.role !== 'hr') {
      return res.status(403).json({
        error: { code: 'RBAC_FORBIDDEN', message: 'Access denied. HR Admin role required.' },
      });
    }
    const safeUser = {
      id: found.id,
      role: found.role,
      name: found.name,
      phone: found.phone,
      email: found.email,
      site_id: found.site_id,
    };
    return res.json({ token: signAppJwt(safeUser), user: safeUser });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    let site = null;
    if (req.user.site_id) {
      const sRes = await query(`SELECT id, site_code, site_name, state_code FROM sites WHERE id = $1`, [req.user.site_id]);
      site = sRes.rows[0] || null;
    }
    return res.json({ user: req.user, site });
  } catch (err) {
    return next(err);
  }
});

export default router;
