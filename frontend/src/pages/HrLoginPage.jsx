import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { apiFetch } from '../lib/api.js';

export function HrLoginPage() {
  const { t, loginWithSession } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await apiFetch('/auth/hr/login', {
        method: 'POST',
        body: { email, password },
      });
      loginWithSession(data.token, data.user);
      navigate('/hr');
    } catch (err) {
      setError(err.message || 'HR Admin login failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container" style={{ maxWidth: '520px' }}>
      <div style={{ marginBottom: '12px' }}>
        <Link to="/">{t.backHome}</Link>
      </div>

      <div className="panel">
        <div className="panel-header-navy">{t.hrCardTitle}</div>
        <div className="panel-body">
          {error && <div className="alert alert-error">{error}</div>}
          <form onSubmit={handleSubmit}>
            <div className="form-field">
              <label>HR Admin Email</label>
              <input
                type="email"
                placeholder="hr@crewpay.local"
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
              {busy ? 'Authenticating...' : 'Login as HR Admin'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
