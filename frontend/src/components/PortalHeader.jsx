import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export function PortalHeader() {
  const { user, site, t, toggleLang, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  function handleLogout() {
    logout();
    navigate('/');
  }

  return (
    <header className="portal-header">
      <div className="portal-header-inner">
        <Link to="/" className="portal-brand-link">
          <div className="brand-crest">CP</div>
          <div>
            <div className="portal-brand-title">{t.brandTitle}</div>
            <div className="portal-brand-sub">{t.brandSub}</div>
          </div>
        </Link>

        <nav className="portal-nav-links" aria-label="Primary Navigation">
          <a href="/#overview">{t.navOverview}</a>
          <a href="/#onboarding">{t.navOnboarding}</a>
          <a href="/#roles">{t.navPortals}</a>
          <a href="/#compliance">{t.navCompliance}</a>
          <Link to="/login/worker" className={location.pathname === '/login/worker' ? 'active-nav' : ''}>
            {t.navWorker}
          </Link>
          <Link to="/login/supervisor" className={location.pathname === '/login/supervisor' ? 'active-nav' : ''}>
            {t.navSupervisor}
          </Link>
          <Link to="/login/hr" className={location.pathname === '/login/hr' ? 'active-nav' : ''}>
            {t.navHr}
          </Link>
        </nav>

        <div className="portal-header-actions">
          <button type="button" className="header-util-btn" onClick={toggleLang}>
            {t.langToggle}
          </button>
          {user ? (
            <>
              <Link to={`/${user.role}`} className="header-util-btn" style={{ textDecoration: 'none' }}>
                {user.role.toUpperCase()}
                {site ? ` • ${site.site_code}` : ''}
              </Link>
              <button type="button" className="header-cta-crimson" onClick={handleLogout}>
                {t.logout}
              </button>
            </>
          ) : (
            <Link to="/login/worker" className="header-cta-crimson">
              {t.workerCtaShort}
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
