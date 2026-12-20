import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query } from '../config/db.js';
import { sha256Hex } from '../lib/crypto.js';

export function signAppJwt(user) {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
      site_id: user.site_id || null,
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

export async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Missing Bearer token' },
      });
    }
    const token = header.slice(7).trim();
    const decoded = jwt.verify(token, env.jwtSecret);
    const { rows } = await query(
      `SELECT id, role, name, phone, email, site_id, consent_at, (pin_hash IS NOT NULL) AS has_pin
       FROM users WHERE id = $1`,
      [decoded.sub]
    );
    if (!rows.length) {
      return res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'User account not found' },
      });
    }
    req.user = rows[0];
    return next();
  } catch {
    return res.status(401).json({
      error: { code: 'INVALID_TOKEN', message: 'Session expired or invalid token' },
    });
  }
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: {
          code: 'RBAC_FORBIDDEN',
          message: `Access restricted to role(s): ${allowedRoles.join(', ')}`,
        },
      });
    }
    if (req.user.role === 'supervisor' && !req.user.site_id) {
      return res.status(403).json({
        error: {
          code: 'SUPERVISOR_SITE_MISSING',
          message: 'Supervisor account has no assigned site_id',
        },
      });
    }
    return next();
  };
}

export async function idempotencyMiddleware(req, res, next) {
  const key = req.headers['idempotency-key'];
  if (!key || typeof key !== 'string' || key.trim().length < 8) {
    return next();
  }

  const cleanKey = key.trim().slice(0, 128);
  const actorKey = req.user?.id || req.ip || 'anon';
  const reqHash = sha256Hex(JSON.stringify(req.body || {}));

  try {
    const existing = await query(
      `SELECT request_hash, response_status, response_body
       FROM idempotency_keys
       WHERE idempotency_key = $1 AND actor_key = $2 AND method = $3 AND path = $4`,
      [cleanKey, actorKey, req.method, req.originalUrl]
    );

    if (existing.rows.length) {
      const row = existing.rows[0];
      if (row.request_hash !== reqHash) {
        return res.status(409).json({
          error: {
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Idempotency-Key already used with a different request payload',
          },
        });
      }
      res.setHeader('X-Idempotent-Replay', 'true');
      return res.status(row.response_status).json(row.response_body);
    }

    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode < 500) {
        query(
          `INSERT INTO idempotency_keys (idempotency_key, actor_key, method, path, request_hash, response_status, response_body)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
           ON CONFLICT DO NOTHING`,
          [cleanKey, actorKey, req.method, req.originalUrl, reqHash, res.statusCode, JSON.stringify(body)]
        ).catch((err) => console.error('[idempotency] persist failed:', err.message));
      }
      return originalJson(body);
    };

    return next();
  } catch (err) {
    return next(err);
  }
}
