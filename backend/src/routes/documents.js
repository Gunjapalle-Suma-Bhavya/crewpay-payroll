import express from 'express';
import { query } from '../config/db.js';
import { decryptBuffer, signViewToken, verifyViewToken } from '../lib/crypto.js';
import { getEncryptedObject } from '../lib/storage.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

// GET /api/documents/:id/signed-url (RBAC-checked, short-lived 5-15 min URL)
router.get('/:id/signed-url', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT d.id, d.user_id, d.doc_type, wp.site_id
       FROM documents d
       LEFT JOIN worker_profiles wp ON wp.user_id = d.user_id
       WHERE d.id = $1`,
      [req.params.id]
    );
    const doc = rows[0];
    if (!doc) {
      return res.status(404).json({ error: { code: 'DOCUMENT_NOT_FOUND', message: 'Document not found.' } });
    }

    if (req.user.role === 'worker' && doc.user_id !== req.user.id) {
      return res.status(403).json({ error: { code: 'RBAC_FORBIDDEN', message: 'Cannot access another worker document.' } });
    }
    if (req.user.role === 'supervisor' && doc.site_id !== req.user.site_id) {
      return res.status(403).json({ error: { code: 'RBAC_FORBIDDEN', message: 'Worker is not assigned to your site.' } });
    }

    const { token, exp } = signViewToken({ docId: doc.id, uid: req.user.id });
    return res.json({
      signedUrl: `/api/documents/stream/${token}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/documents/stream/:token (Decrypts private blob and streams with no-store)
router.get('/stream/:token', async (req, res, next) => {
  try {
    const payload = verifyViewToken(req.params.token);
    if (!payload || !payload.docId) {
      return res.status(401).json({ error: { code: 'SIGNED_URL_EXPIRED', message: 'Signed document URL expired or invalid.' } });
    }

    const { rows } = await query(
      `SELECT storage_key, mime_type, enc_iv, enc_auth_tag FROM documents WHERE id = $1`,
      [payload.docId]
    );
    const doc = rows[0];
    if (!doc) {
      return res.status(404).json({ error: { code: 'DOCUMENT_NOT_FOUND', message: 'Document not found.' } });
    }

    const ciphertext = await getEncryptedObject(doc.storage_key);
    const plaintext = decryptBuffer(ciphertext, doc.enc_iv, doc.enc_auth_tag);

    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(plaintext);
  } catch (err) {
    return next(err);
  }
});

export default router;
