import { initializeApp, getApps } from 'firebase/app';
import { getAuth, RecaptchaVerifier, signInWithPhoneNumber } from 'firebase/auth';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export function isFirebaseConfigured() {
  return Boolean(firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId);
}

function getFirebaseAuthInstance() {
  if (!isFirebaseConfigured()) {
    throw new Error(
      'Firebase Phone Auth is not configured. Set VITE_FIREBASE_* keys in frontend/.env (see frontend/.env.example).'
    );
  }
  const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  return getAuth(app);
}

export function normalizePhoneE164(input) {
  const digits = String(input || '').replace(/[\s\-()]/g, '');
  if (/^\+91[6-9]\d{9}$/.test(digits)) return digits;
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  return null;
}

export async function sendFirebasePhoneOtp(phoneE164, recaptchaContainerId) {
  const auth = getFirebaseAuthInstance();
  if (window._crewpayRecaptcha) {
    try {
      window._crewpayRecaptcha.clear();
    } catch {
      // ignore stale verifier clear error
    }
    window._crewpayRecaptcha = null;
  }
  const containerEl = document.getElementById(recaptchaContainerId);
  if (containerEl) {
    containerEl.innerHTML = '';
  }
  window._crewpayRecaptcha = new RecaptchaVerifier(auth, recaptchaContainerId, {
    size: 'invisible',
  });
  const confirmationResult = await signInWithPhoneNumber(auth, phoneE164, window._crewpayRecaptcha);
  return confirmationResult;
}
