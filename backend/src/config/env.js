import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function requireEnvInProd(name, fallback = '') {
  const val = process.env[name];
  if (val && val.trim().length > 0) return val.trim();
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Missing required production environment variable: ${name}`);
  }
  return fallback;
}

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 4000),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  databaseUrl: requireEnvInProd('DATABASE_URL', 'postgres://crewpay:crewpay@localhost:5432/crewpay'),
  jwtSecret: requireEnvInProd('JWT_SECRET', 'dev-only-jwt-secret-change-in-env-before-prod'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  signedUrlSecret: requireEnvInProd('SIGNED_URL_SECRET', 'dev-only-signed-url-secret-change-in-env'),
  signedUrlTtlSeconds: Math.min(900, Math.max(300, Number(process.env.SIGNED_URL_TTL_SECONDS || 600))),
  encryptionKeyHex: requireEnvInProd(
    'ENCRYPTION_KEY',
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  ),
  hmacPepper: requireEnvInProd('HMAC_PEPPER', 'dev-only-hmac-pepper-change-in-env'),
  otpProvider: (process.env.OTP_PROVIDER || 'firebase').toLowerCase(),
  firebase: {
    serviceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
    projectId: process.env.FIREBASE_PROJECT_ID || '',
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL || '',
    privateKey: (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  },
  msg91: {
    authKey: process.env.MSG91_AUTH_KEY || '',
    templateId: process.env.MSG91_TEMPLATE_ID || '',
  },
  startMessaging: {
    apiKey: process.env.STARTMESSAGING_API_KEY || '',
  },
  storage: {
    driver: (process.env.STORAGE_DRIVER || 'local').toLowerCase(),
    localDir: path.resolve(__dirname, '../../', process.env.LOCAL_STORAGE_DIR || './private_storage'),
    s3Endpoint: process.env.S3_ENDPOINT || '',
    s3Region: process.env.S3_REGION || 'auto',
    s3Bucket: process.env.S3_BUCKET || '',
    s3AccessKeyId: process.env.S3_ACCESS_KEY_ID || '',
    s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
  },
};
