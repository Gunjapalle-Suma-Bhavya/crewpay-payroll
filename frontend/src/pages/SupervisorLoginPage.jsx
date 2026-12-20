import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { apiFetch } from '../lib/api.js';
import { isFirebaseConfigured, normalizePhoneE164, sendFirebasePhoneOtp } from '../lib/firebase.js';

export function SupervisorLoginPage() {
  const { t, loginWithSession } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState('email'); // 'email' | 'otp'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [confirmationResult, setConfirmationResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  async function handleEmailLogin(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await apiFetch('/auth/supervisor/login', {
        method: 'POST',
        body: { email, password },
      });
      loginWithSession(data.token, data.user);
      navigate('/supervisor');
    } catch (err) {
      setError(err.message || 'Supervisor login failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSendOtp(e) {
    e.preventDefault();
    setError('');
    setInfo('');
    const e164 = normalizePhoneE164(phone);
    if (!e164) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    setBusy(true);
    try {
      const conf = await sendFirebasePhoneOtp(e164, 'supervisor-recaptcha-container');
      setConfirmationResult(conf);
      setInfo(`SMS OTP sent to ${e164}.`);
    } catch (err) {
      setError(err.message || 'Failed to send SMS OTP.');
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
      const data = await apiFetch('/auth/supervisor/login', {
        method: 'POST',
        body: { firebaseIdToken, phone: normalizePhoneE164(phone) },
      });
      loginWithSession(data.token, data.user);
      navigate('/supervisor');
    } catch (err) {
      setError(err.message || 'Supervisor OTP login failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container" style={{ maxWidth: '580px' }}>
      <div style={{ marginBottom: '12px' }}>
        <Link to="/">{t.backHome}</Link>
      </div>

      <div className="panel">
        <div className="panel-header-navy">{t.supervisorCardTitle}</div>
        <div className="panel-body">
          <div className="tab-bar">
            <button
              type="button"
              className={`tab-btn ${mode === 'email' ? 'active' : ''}`}
              onClick={() => { setMode('email'); setError(''); }}
            >
              Email &amp; Password
            </button>
            <button
              type="button"
              className={`tab-btn ${mode === 'otp' ? 'active' : ''}`}
              onClick={() => { setMode('otp'); setError(''); }}
            >
              Mobile SMS OTP
            </button>
          </div>

          {!isFirebaseConfigured() && mode === 'otp' && (
            <div className="alert alert-warn">
              Configure <code>VITE_FIREBASE_*</code> in <code>frontend/.env</code> for Supervisor Mobile OTP.
            </div>
          )}

          {error && <div className="alert alert-error">{error}</div>}
          {info && <div className="alert alert-success">{info}</div>}

          {mode === 'email' ? (
            <form onSubmit={handleEmailLogin}>
              <div className="form-field">
                <label>Supervisor Official Email</label>
                <input
                  type="email"
                  placeholder="sup.blr01@crewpay.local"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="form-field">
                <label>Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Authenticating...' : 'Login as Site Supervisor'}
              </button>
            </form>
          ) : !confirmationResult ? (
            <form onSubmit={handleSendOtp}>
              <div className="form-field">
                <label>Registered Supervisor Mobile (10 digits)</label>
                <input
                  type="tel"
                  placeholder="9000000001"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                />
              </div>
              <div id="supervisor-recaptcha-container" />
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
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Verifying...' : 'Verify & Open Supervisor Portal'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
