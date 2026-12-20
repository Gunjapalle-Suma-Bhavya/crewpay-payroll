import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { env } from './config/env.js';
import { query } from './config/db.js';
import authRoutes from './routes/auth.js';
import workerRoutes from './routes/worker.js';
import documentRoutes from './routes/documents.js';
import supervisorRoutes from './routes/supervisor.js';
import hrRoutes from './routes/hr.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(compression());
  app.use(cors({ origin: env.corsOrigin, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many authentication attempts. Try again in 15 minutes.',
      },
    },
  });

  const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'UPLOAD_RATE_LIMITED',
        message: 'Too many document uploads. Please wait before retrying.',
      },
    },
  });

  app.get('/api/health', async (req, res) => {
    try {
      await query('SELECT 1');
      return res.json({ status: 'ok', database: 'connected', otpProvider: env.otpProvider });
    } catch (err) {
      return res.status(503).json({ status: 'error', database: 'disconnected', message: err.message });
    }
  });

  app.use('/api/auth/worker', authLimiter);
  app.use('/api/auth/supervisor', authLimiter);
  app.use('/api/auth/hr', authLimiter);
  app.use('/api/worker/documents', uploadLimiter);

  app.use('/api/auth', authRoutes);
  app.use('/api/worker', workerRoutes);
  app.use('/api/documents', documentRoutes);
  app.use('/api/supervisor', supervisorRoutes);
  app.use('/api/hr', hrRoutes);

  app.use((req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } });
  });

  app.use((err, req, res, _next) => {
    if (err instanceof multer.MulterError) {
      return res.status(422).json({
        error: {
          code: 'UPLOAD_ERROR',
          message: err.code === 'LIMIT_FILE_SIZE' ? 'Uploaded file exceeds maximum allowed size (100 KB for documents).' : err.message,
        },
      });
    }

    const status = err.status || 500;
    const code = err.code || 'INTERNAL_SERVER_ERROR';
    if (status >= 500) {
      console.error(`[api-error] ${req.method} ${req.originalUrl}:`, err.message);
    }
    return res.status(status).json({
      error: {
        code,
        message: err.message || 'Internal server error',
        ...(err.details ? { details: err.details } : {}),
      },
    });
  });

  return app;
}
