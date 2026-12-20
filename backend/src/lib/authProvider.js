import admin from 'firebase-admin';
import { env } from '../config/env.js';

let firebaseApp = null;

function getFirebaseAuth() {
  if (!firebaseApp) {
    let credential;
    if (env.firebase.serviceAccountJson) {
      const parsed = JSON.parse(env.firebase.serviceAccountJson);
      credential = admin.credential.cert(parsed);
    } else if (env.firebase.projectId && env.firebase.clientEmail && env.firebase.privateKey) {
      credential = admin.credential.cert({
        projectId: env.firebase.projectId,
        clientEmail: env.firebase.clientEmail,
        privateKey: env.firebase.privateKey,
      });
    } else {
      throw new Error(
        'Firebase Admin SDK is not configured. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY in backend/.env.'
      );
    }
    firebaseApp = admin.apps.length
      ? admin.app()
      : admin.initializeApp({ credential });
  }
  return admin.auth(firebaseApp);
}

export function normalizeIndianPhone(phone) {
  const cleaned = String(phone || '').replace(/[\s\-()]/g, '');
  if (/^\+91[6-9]\d{9}$/.test(cleaned)) return cleaned;
  if (/^[6-9]\d{9}$/.test(cleaned)) return `+91${cleaned}`;
  if (/^91[6-9]\d{9}$/.test(cleaned)) return `+${cleaned}`;
  return null;
}

/**
 * Clean backend OTP/Phone Auth provider interface (`firebase` | `msg91` | `startmessaging`).
 * Swappable via OTP_PROVIDER in .env without changing frontend flows.
 */
class FirebaseAuthProvider {
  async verifyPhoneProof({ idToken, expectedPhone }) {
    if (!idToken) {
      const err = new Error('Firebase ID token is required');
      err.status = 400;
      err.code = 'MISSING_FIREBASE_TOKEN';
      throw err;
    }
    const auth = getFirebaseAuth();
    const decoded = await auth.verifyIdToken(idToken, true);
    const verifiedPhone = normalizeIndianPhone(decoded.phone_number);
    if (!verifiedPhone) {
      const err = new Error('Firebase token does not contain a valid Indian phone number');
      err.status = 401;
      err.code = 'INVALID_PHONE_CLAIM';
      throw err;
    }
    if (expectedPhone && normalizeIndianPhone(expectedPhone) !== verifiedPhone) {
      const err = new Error('Verified phone number does not match requested phone');
      err.status = 401;
      err.code = 'PHONE_MISMATCH';
      throw err;
    }
    return {
      phone: verifiedPhone,
      providerUid: decoded.uid,
      provider: 'firebase',
    };
  }

  async sendOtp() {
    // Firebase Phone Auth sends OTP directly via Firebase Web SDK + reCAPTCHA on the client.
    return {
      provider: 'firebase',
      clientHandled: true,
    };
  }
}

class Msg91AuthProvider {
  async sendOtp({ phone }) {
    if (!env.msg91.authKey || !env.msg91.templateId) {
      const err = new Error('MSG91_AUTH_KEY and MSG91_TEMPLATE_ID must be configured');
      err.status = 503;
      err.code = 'OTP_PROVIDER_NOT_CONFIGURED';
      throw err;
    }
    const mobile = phone.replace(/^\+/, '');
    const resp = await fetch(
      `https://control.msg91.com/api/v5/otp?template_id=${encodeURIComponent(env.msg91.templateId)}&mobile=${encodeURIComponent(mobile)}`,
      {
        method: 'POST',
        headers: {
          authkey: env.msg91.authKey,
          'Content-Type': 'application/json',
        },
      }
    );
    const data = await resp.json();
    if (!resp.ok || data.type === 'error') {
      const err = new Error(data.message || 'MSG91 OTP send failed');
      err.status = 502;
      err.code = 'SMS_DISPATCH_FAILED';
      throw err;
    }
    return { provider: 'msg91', clientHandled: false, requestId: data.request_id || null };
  }

  async verifyPhoneProof({ phone, otp }) {
    if (!env.msg91.authKey) {
      const err = new Error('MSG91_AUTH_KEY must be configured');
      err.status = 503;
      err.code = 'OTP_PROVIDER_NOT_CONFIGURED';
      throw err;
    }
    const normalized = normalizeIndianPhone(phone);
    const mobile = normalized.replace(/^\+/, '');
    const resp = await fetch(
      `https://control.msg91.com/api/v5/otp/verify?otp=${encodeURIComponent(otp)}&mobile=${encodeURIComponent(mobile)}`,
      { headers: { authkey: env.msg91.authKey } }
    );
    const data = await resp.json();
    if (!resp.ok || data.type === 'error') {
      const err = new Error(data.message || 'Invalid OTP');
      err.status = 401;
      err.code = 'OTP_INVALID';
      throw err;
    }
    return { phone: normalized, providerUid: mobile, provider: 'msg91' };
  }
}

class StartMessagingAuthProvider {
  async sendOtp({ phone, otp }) {
    if (!env.startMessaging.apiKey) {
      const err = new Error('STARTMESSAGING_API_KEY must be configured');
      err.status = 503;
      err.code = 'OTP_PROVIDER_NOT_CONFIGURED';
      throw err;
    }
    const resp = await fetch('https://api.startmessaging.com/otp/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.startMessaging.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ phone, otp }),
    });
    if (!resp.ok) {
      const err = new Error('StartMessaging OTP dispatch failed');
      err.status = 502;
      err.code = 'SMS_DISPATCH_FAILED';
      throw err;
    }
    return { provider: 'startmessaging', clientHandled: false };
  }

  async verifyPhoneProof() {
    const err = new Error('StartMessaging verification requires OTP session lookup');
    err.status = 501;
    err.code = 'NOT_IMPLEMENTED';
    throw err;
  }
}

export function getAuthProvider() {
  switch (env.otpProvider) {
    case 'msg91':
      return new Msg91AuthProvider();
    case 'startmessaging':
      return new StartMessagingAuthProvider();
    case 'firebase':
    default:
      return new FirebaseAuthProvider();
  }
}
