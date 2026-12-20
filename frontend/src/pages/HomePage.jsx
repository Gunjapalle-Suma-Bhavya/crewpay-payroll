import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

function FieldIllustration() {
  return (
    <svg viewBox="0 0 420 260" width="100%" style={{ display: 'block', background: '#0f294a' }}>
      <rect width="420" height="260" fill="#132d52" />
      <circle cx="340" cy="52" r="78" fill="#1e4072" opacity="0.55" />
      <rect x="44" y="34" width="210" height="145" rx="4" fill="#ffffff" />
      <rect x="44" y="34" width="210" height="26" rx="4" fill="#0c2340" />
      <text x="58" y="51" fill="#ffffff" fontSize="11" fontWeight="700" fontFamily="sans-serif">
        E-AADHAAR MASKING GATE
      </text>
      <rect x="58" y="74" width="52" height="60" fill="#cbd5e1" />
      <circle cx="84" cy="96" r="11" fill="#64748b" />
      <rect x="68" y="112" width="32" height="16" rx="6" fill="#64748b" />
      <rect x="122" y="78" width="90" height="10" fill="#e2e8f0" />
      <rect x="122" y="96" width="70" height="10" fill="#e2e8f0" />
      {/* Masked first 8 digits + Masked QR */}
      <rect x="122" y="118" width="66" height="16" fill="#000000" />
      <text x="194" y="130" fill="#0c2340" fontSize="12" fontWeight="800" fontFamily="monospace">
        4821
      </text>
      <rect x="278" y="64" width="96" height="96" fill="#ffffff" stroke="#c8102e" strokeWidth="3" />
      <rect x="290" y="76" width="72" height="72" fill="#000000" />
      <text x="296" y="116" fill="#ffffff" fontSize="10" fontWeight="700" fontFamily="sans-serif">
        QR MASKED
      </text>
      <rect x="278" y="172" width="96" height="22" fill="#c8102e" />
      <text x="289" y="187" fill="#ffffff" fontSize="10" fontWeight="700" fontFamily="sans-serif">
        20–100 KB OK
      </text>
    </svg>
  );
}

function PayrollIllustration() {
  return (
    <svg viewBox="0 0 420 260" width="100%" style={{ display: 'block', background: '#0c2340' }}>
      <rect width="420" height="260" fill="#0c2340" />
      <rect x="34" y="28" width="352" height="184" fill="#ffffff" />
      <rect x="34" y="28" width="352" height="30" fill="#c8102e" />
      <text x="50" y="47" fill="#ffffff" fontSize="11" fontWeight="800" fontFamily="sans-serif">
        CREWPAY STATUTORY LEDGER • RUN #PAY-BLR01
      </text>
      <text x="50" y="80" fill="#0c2340" fontSize="11" fontWeight="700" fontFamily="monospace">
        AMD-BLR01-2026-0042  |  PAID DAYS: 26/31
      </text>
      <line x1="50" y1="90" x2="370" y2="90" stroke="#cbd5e1" />
      <text x="50" y="110" fill="#334155" fontSize="11" fontFamily="sans-serif">Gross Earnings</text>
      <text x="368" y="110" fill="#0c2340" fontSize="11" fontWeight="700" textAnchor="end" fontFamily="monospace">₹20,000.00</text>
      <text x="50" y="130" fill="#334155" fontSize="11" fontFamily="sans-serif">EPF (12% • ₹25k Ceiling)</text>
      <text x="368" y="130" fill="#c8102e" fontSize="11" fontWeight="700" textAnchor="end" fontFamily="monospace">- ₹1,920.00</text>
      <text x="50" y="150" fill="#334155" fontSize="11" fontFamily="sans-serif">ESIC (0.75% Ceil)</text>
      <text x="368" y="150" fill="#c8102e" fontSize="11" fontWeight="700" textAnchor="end" fontFamily="monospace">- ₹150.00</text>
      <rect x="50" y="166" width="320" height="32" fill="#f1f5f9" stroke="#0c2340" />
      <text x="62" y="186" fill="#0c2340" fontSize="12" fontWeight="800" fontFamily="sans-serif">NET PAYABLE</text>
      <text x="358" y="186" fill="#166534" fontSize="13" fontWeight="900" textAnchor="end" fontFamily="monospace">₹17,930.00</text>
    </svg>
  );
}

export function HomePage() {
  const { user, t } = useAuth();
  const [activeIdx, setActiveIdx] = useState(0);
  const activeStep = t.heroSelectors[activeIdx] || t.heroSelectors[0];

  return (
    <div>
      {/* 1. HERO BAND (OleMiss-inspired navy + crimson interactive selector) */}
      <section className="hero-band" id="overview">
        <div className="hero-bg-grid" />
        <div className="hero-inner">
          <div>
            <div className="hero-eyebrow">
              {t.heroEyebrowPrefix}
              <span className="script-accent">{t.heroEyebrowScript}</span>
            </div>
            <h1 className="hero-title">
              {t.heroHeadlineTop}
              <br />
              {t.heroHeadlineBottom}
            </h1>
            <p className="hero-subtitle">{t.heroSubtitle}</p>

            {user ? (
              <div className="alert alert-success" style={{ maxWidth: '520px' }}>
                Active Session: <strong>{user.name || user.phone || user.email}</strong> ({user.role.toUpperCase()}).{' '}
                <Link to={`/${user.role}`} style={{ fontWeight: 800 }}>
                  Go to Your Dashboard →
                </Link>
              </div>
            ) : (
              <div
                style={{
                  background: 'rgba(255,255,255,0.08)',
                  borderLeft: '4px solid #c8102e',
                  padding: '14px 18px',
                  maxWidth: '540px',
                }}
              >
                <div style={{ fontSize: '13px', color: '#f8fafc', marginBottom: '10px' }}>
                  {activeStep.detail}
                </div>
                <Link to={activeStep.ctaTo} className="btn btn-primary">
                  {activeStep.ctaLabel} →
                </Link>
              </div>
            )}
          </div>

          <div className="hero-selector-list" role="tablist" aria-label="System Highlights">
            {t.heroSelectors.map((item, idx) => (
              <button
                key={item.title}
                type="button"
                role="tab"
                aria-selected={activeIdx === idx}
                className={`hero-selector-item ${activeIdx === idx ? 'active' : ''}`}
                onClick={() => setActiveIdx(idx)}
              >
                {activeIdx === idx && <span>→</span>}
                <span>{item.title}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 2. OVERLAPPING STAGGERED FEATURE CARDS */}
      <section className="overlap-band">
        <div className="overlap-grid">
          <div className="feature-photo-card">
            <FieldIllustration />
            <div className="feature-card-copy">
              <div className="feature-kicker">{t.overlapLeftKicker}</div>
              <p>{t.overlapLeftDesc}</p>
              <Link to="/login/worker" className="red-arrow-link">
                → {t.overlapLeftCta}
              </Link>
            </div>
          </div>

          <div className="feature-photo-card offset-down">
            <PayrollIllustration />
            <div className="feature-card-copy">
              <div className="feature-kicker">{t.overlapRightKicker}</div>
              <p>{t.overlapRightDesc}</p>
              <Link to="/login/hr" className="red-arrow-link">
                → {t.overlapRightCta}
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 3. MISSION HEXAGON / DIAMOND BAND */}
      <section className="mission-band">
        <div className="mission-frame">
          <div className="mission-kicker">{t.missionKicker}</div>
          <p className="mission-statement">{t.missionStatement}</p>
          <Link to="/login/worker" className="btn-gold-outline">
            {t.missionCta}
          </Link>
        </div>
      </section>

      {/* 4. EDITORIAL SPLIT SECTION ("ONBOARDING and PAYROLL") */}
      <section className="editorial-section" id="onboarding">
        <h2 className="section-heading-center">
          ONBOARDING <span className="script-accent">and</span> PAYROLL
        </h2>

        <div className="editorial-split">
          <div>
            <FieldIllustration />
          </div>
          <div>
            <h3>{t.editorialLeftTitle}</h3>
            <p>{t.editorialLeftBody}</p>
            <Link to="/login/worker" className="btn btn-primary">
              {t.workerCardBtn}
            </Link>
            <div className="link-grid">
              <Link to="/login/worker" className="red-arrow-link">→ {t.otpLoginTab}</Link>
              <Link to="/login/worker" className="red-arrow-link">→ {t.pinLoginTab}</Link>
              <Link to="/login/supervisor" className="red-arrow-link">→ {t.supervisorCardBtn}</Link>
              <a href="#compliance" className="red-arrow-link">→ DPDP Aadhaar Gate</a>
            </div>
          </div>
        </div>

        <div className="editorial-split" style={{ marginBottom: 0 }}>
          <div>
            <h3>{t.editorialRightTitle}</h3>
            <p>{t.editorialRightBody}</p>
            <Link to="/login/hr" className="btn btn-navy">
              {t.hrCardBtn}
            </Link>
            <div className="link-grid">
              <Link to="/login/hr" className="red-arrow-link">→ NAPS / NATS Gate</Link>
              <Link to="/login/hr" className="red-arrow-link">→ CSV Sheet Validator</Link>
              <Link to="/login/hr" className="red-arrow-link">→ Bank UTR Recon</Link>
              <Link to="/login/hr" className="red-arrow-link">→ Audit Logs</Link>
            </div>
          </div>
          <div>
            <PayrollIllustration />
          </div>
        </div>
      </section>

      {/* 5. THREE ROLE LOGIN DIRECTORY BAND */}
      <section className="role-band" id="roles">
        <div className="role-band-grid">
          <div className="gold-card">
            <div>
              <h3>{t.workerCardTitle}</h3>
              <p>{t.workerCardDesc}</p>
            </div>
            <Link to="/login/worker" className="gold-link">
              → {t.workerCardBtn}
            </Link>
          </div>

          <div className="gold-card">
            <div>
              <h3>{t.supervisorCardTitle}</h3>
              <p>{t.supervisorCardDesc}</p>
            </div>
            <Link to="/login/supervisor" className="gold-link">
              → {t.supervisorCardBtn}
            </Link>
          </div>

          <div className="gold-card">
            <div>
              <h3>{t.hrCardTitle}</h3>
              <p>{t.hrCardDesc}</p>
            </div>
            <Link to="/login/hr" className="gold-link">
              → {t.hrCardBtn}
            </Link>
          </div>
        </div>
      </section>

      {/* 6. CERULEAN STATS BAND ("Did You Know?") */}
      <section className="stats-band">
        <div className="stats-inner">
          <div>
            <strong style={{ fontFamily: 'var(--font-display)', fontSize: '18px' }}>
              {t.statsKicker}
            </strong>
          </div>
          <div className="stats-cards">
            {t.stats.map((st) => (
              <div className="stat-tile" key={st.value}>
                <div className="stat-number">{st.value}</div>
                <div className="stat-label">{st.label}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 7. "Our COMPLIANCE" SECTION */}
      <section className="impact-band" id="compliance">
        <div className="impact-inner">
          <h2 className="section-heading-center" style={{ textAlign: 'left', marginBottom: '10px' }}>
            <span className="script-accent" style={{ marginLeft: 0 }}>Our</span> COMPLIANCE
          </h2>
          <p className="muted" style={{ fontSize: '14px', maxWidth: '720px', marginBottom: '26px' }}>
            {t.impactLead}
          </p>

          <div className="impact-cards">
            {t.complianceRows.map(([title, desc]) => (
              <div className="impact-mini-card" key={title}>
                <h4>{title}</h4>
                <p>{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="portal-footer">
        <div className="portal-footer-inner">
          <div>
            <strong>{t.brandTitle}</strong> — {t.brandSub}
          </div>
          <div>
            PostgreSQL 16 • Node.js + Express • React + Vite • Firebase Phone Auth • PDFKit
          </div>
        </div>
      </footer>
    </div>
  );
}
