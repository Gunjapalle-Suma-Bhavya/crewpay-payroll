import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { apiFetch } from '../lib/api.js';
import { isFirebaseConfigured, normalizePhoneE164, sendFirebasePhoneOtp } from '../lib/firebase.js';

export function WorkerLoginPage() {
  const { t, loginWithSession } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState('otp'); // 'otp' | 'pin'
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [otp, setOtp] = useState('');
  const [pin, setPin] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [confirmationResult, setConfirmationResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  async function handleSendOtp(e) {
    e.preventDefault();
    setError('');
    setInfo('');
    const e164 = normalizePhoneE164(phone);
    if (!e164) {
      setError('Enter a valid 10-digit Indian mobile number (e.g. 9876543210).');
      return;
    }
    if (!consentAccepted) {
      setError('Please check the DPDP Act 2023 consent box before requesting OTP.');
      return;
    }
    setBusy(true);
    try {
      const conf = await sendFirebasePhoneOtp(e164, 'worker-recaptcha-container');
      setConfirmationResult(conf);
      setInfo(`SMS OTP sent to ${e164}. Enter the 6-digit code below.`);
    } catch (err) {
      setError(err.message || 'Failed to send SMS OTP via Firebase.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtp(e) {
    e.preventDefault();
    setError('');
    if (!confirmationResult) return;
    setBusy(true);
    try {
      const cred = await confirmationResult.confirm(otp.trim());
      const firebaseIdToken = await cred.user.getIdToken();
      const data = await apiFetch('/auth/worker/otp-login', {
        method: 'POST',
        body: {
          firebaseIdToken,
          phone: normalizePhoneE164(phone),
          consentAccepted,
          name,
        },
      });
      loginWithSession(data.token, data.user);
      navigate('/worker');
    } catch (err) {
      setError(err.message || 'OTP verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePinLogin(e) {
    e.preventDefault();
    setError('');
    const e164 = normalizePhoneE164(phone);
    if (!e164 || !/^\d{4}$/.test(pin)) {
      setError('Enter valid 10-digit mobile number and 4-digit PIN.');
      return;
    }
    setBusy(true);
    try {
      const data = await apiFetch('/auth/worker/pin-login', {
        method: 'POST',
        body: { phone: e164, pin },
      });
      loginWithSession(data.token, data.user);
      navigate('/worker');
    } catch (err) {
      setError(err.message || 'PIN login failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container" style={{ maxWidth: '620px' }}>
      <div style={{ marginBottom: '12px' }}>
        <Link to="/">{t.backHome}</Link>
      </div>

      <div className="panel">
        <div className="panel-header-navy">{t.workerCardTitle}</div>
        <div className="panel-body">
          <div className="tab-bar">
            <button
              type="button"
              className={`tab-btn ${mode === 'otp' ? 'active' : ''}`}
              onClick={() => { setMode('otp'); setError(''); }}
            >
              {t.otpLoginTab}
            </button>
            <button
              type="button"
              className={`tab-btn ${mode === 'pin' ? 'active' : ''}`}
              onClick={() => { setMode('pin'); setError(''); }}
            >
              {t.pinLoginTab}
            </button>
          </div>

          {!isFirebaseConfigured() && mode === 'otp' && (
            <div className="alert alert-warn">
              Firebase Web SDK keys are missing in <code>frontend/.env</code>. Configure{' '}
              <code>VITE_FIREBASE_*</code> to send real SMS OTPs or use Firebase Test Phone Numbers.
            </div>
          )}

          {error && <div className="alert alert-error">{error}</div>}
          {info && <div className="alert alert-success">{info}</div>}

          {mode === 'otp' ? (
            !confirmationResult ? (
              <form onSubmit={handleSendOtp}>
                <div className="form-field">
                  <label>Mobile Number / मोबाइल नंबर (10 digits)</label>
                  <input
                    type="tel"
                    placeholder="9876543210"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </div>
                <div className="form-field">
                  <label>Full Name / पूरा नाम (for new registration)</label>
                  <input
                    type="text"
                    placeholder="e.g. Suresh Yadav"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={consentAccepted}
                    onChange={(e) => setConsentAccepted(e.target.checked)}
                  />
                  <span>{t.dpdpConsentText}</span>
                </label>
                <div id="worker-recaptcha-container" />
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Sending...' : t.sendOtp}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp}>
                <div className="form-field">
                  <label>6-Digit SMS OTP</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="123456"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    required
                  />
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Verifying...' : t.verifyOtp}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => { setConfirmationResult(null); setOtp(''); }}
                  >
                    Change Number
                  </button>
                </div>
              </form>
            )
          ) : (
            <form onSubmit={handlePinLogin}>
              <div className="form-field">
                <label>Mobile Number / मोबाइल नंबर</label>
                <input
                  type="tel"
                  placeholder="9876543210"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                />
              </div>
              <div className="form-field">
                <label>4-Digit Login PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="••••"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Signing in...' : 'Login with PIN'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
