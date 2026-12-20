-- ============================================================================
-- CrewPay (AamDhanE) — Initial PostgreSQL Migration (001_init.sql)
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. SITES & ATOMIC EMPLOYEE CODE SEQUENCES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sites (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_code   VARCHAR(10) NOT NULL UNIQUE,
    site_name   VARCHAR(120) NOT NULL,
    state_code  CHAR(2) NOT NULL,
    zone        VARCHAR(20) NOT NULL DEFAULT 'ZONE_A',
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_site_code_fmt CHECK (site_code ~ '^[A-Z0-9]{2,10}$')
);

CREATE TABLE IF NOT EXISTS employee_code_sequences (
    site_code   VARCHAR(10) NOT NULL REFERENCES sites(site_code),
    seq_year    SMALLINT NOT NULL,
    last_seq    INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (site_code, seq_year)
);

CREATE OR REPLACE FUNCTION next_employee_code(p_site_code TEXT, p_year SMALLINT)
RETURNS TEXT AS $$
DECLARE
    v_seq INTEGER;
BEGIN
    INSERT INTO employee_code_sequences (site_code, seq_year, last_seq)
    VALUES (p_site_code, p_year, 1)
    ON CONFLICT (site_code, seq_year)
    DO UPDATE SET last_seq = employee_code_sequences.last_seq + 1
    RETURNING last_seq INTO v_seq;

    RETURN 'AMD-' || p_site_code || '-' || p_year::TEXT || '-' || LPAD(v_seq::TEXT, 4, '0');
END;
$$ LANGUAGE plpgsql;

-- ----------------------------------------------------------------------------
-- 2. USERS (Workers, Supervisors, HR)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    role                VARCHAR(20) NOT NULL CHECK (role IN ('worker', 'supervisor', 'hr')),
    name                VARCHAR(150) NOT NULL DEFAULT '',
    phone               VARCHAR(20) UNIQUE,
    email               VARCHAR(160) UNIQUE,
    site_id             UUID REFERENCES sites(id),
    password_hash       TEXT,
    pin_hash            TEXT,
    pin_failed_attempts SMALLINT NOT NULL DEFAULT 0,
    pin_locked_until    TIMESTAMPTZ,
    consent_at          TIMESTAMPTZ,
    consent_version     VARCHAR(32),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_supervisor_has_site CHECK (role <> 'supervisor' OR site_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_users_role_site ON users (role, site_id);

-- ----------------------------------------------------------------------------
-- 3. WORKER PROFILES (Part-I Data, Onboarding Workflow & NAPS/NATS Gate)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS worker_profiles (
    user_id                 UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    site_id                 UUID REFERENCES sites(id),
    dob                     DATE,
    gender                  VARCHAR(16),
    city                    VARCHAR(100),
    state                   VARCHAR(64),
    emergency_contact       VARCHAR(20),
    skill_category          VARCHAR(24) NOT NULL DEFAULT 'UNSKILLED'
                                CHECK (skill_category IN ('UNSKILLED', 'SEMI_SKILLED', 'SKILLED', 'HIGHLY_SKILLED')),

    -- Encrypted & masked sensitive IDs (no plaintext Aadhaar/PAN/Bank stored)
    aadhaar_last4           CHAR(4),
    aadhaar_encrypted       TEXT,
    aadhaar_hmac            CHAR(64) UNIQUE,
    pan_masked              VARCHAR(12),
    pan_encrypted           TEXT,
    pan_hmac                CHAR(64) UNIQUE,
    bank_account_last4      CHAR(4),
    bank_account_encrypted  TEXT,
    bank_account_hmac       CHAR(64),
    ifsc_code               VARCHAR(11),

    employee_code           VARCHAR(32) UNIQUE,
    is_apprentice           BOOLEAN NOT NULL DEFAULT FALSE,
    naps_nats_contract_no   VARCHAR(64),
    status                  VARCHAR(32) NOT NULL DEFAULT 'DRAFT'
                                CHECK (status IN (
                                    'DRAFT',
                                    'SUBMITTED',
                                    'SENT_BACK',
                                    'SUPERVISOR_APPROVED',
                                    'HR_APPROVED',
                                    'JOINED',
                                    'NO_SHOW',
                                    'REJECTED'
                                )),
    send_back_count         SMALLINT NOT NULL DEFAULT 0,
    physical_check_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
    supervisor_remarks      TEXT,
    hr_remarks              TEXT,
    expected_joining_date   DATE,
    joined_at               TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_send_back_max_2 CHECK (send_back_count >= 0 AND send_back_count <= 2),
    CONSTRAINT chk_ifsc_fmt CHECK (ifsc_code IS NULL OR ifsc_code ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
    CONSTRAINT chk_naps_nats_gate CHECK (
        NOT (
            status = 'JOINED'
            AND is_apprentice = TRUE
            AND (naps_nats_contract_no IS NULL OR length(trim(naps_nats_contract_no)) = 0)
        )
    ),
    CONSTRAINT chk_joined_emp_code CHECK (status <> 'JOINED' OR employee_code IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_worker_profiles_site_status ON worker_profiles (site_id, status);

-- ----------------------------------------------------------------------------
-- 4. DOCUMENTS (Part-II Encrypted File Vault)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    doc_type        VARCHAR(32) NOT NULL
                        CHECK (doc_type IN ('PHOTO', 'AADHAAR_MASKED', 'PAN', 'BANK_PASSBOOK')),
    storage_key     TEXT NOT NULL UNIQUE,
    mime_type       VARCHAR(32) NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png')),
    size_bytes      INTEGER NOT NULL CHECK (size_bytes >= 20480 AND size_bytes <= 102400),
    enc_iv          TEXT NOT NULL,
    enc_auth_tag    TEXT NOT NULL,
    sha256_hash     CHAR(64) NOT NULL,
    status          VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'VERIFIED', 'REJECTED')),
    verified_by     UUID REFERENCES users(id),
    verified_at     TIMESTAMPTZ,
    remarks         TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_user_doc_type UNIQUE (user_id, doc_type)
);

-- ----------------------------------------------------------------------------
-- 5. EFFECTIVE-DATED STATUTORY TABLES (EPF, ESIC, PT, MINIMUM WAGE)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS statutory_pf_rules (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_code               VARCHAR(32) NOT NULL UNIQUE,
    effective_from          DATE NOT NULL,
    effective_to            DATE,
    wage_ceiling_inr        NUMERIC(10,2) NOT NULL,
    employee_rate           NUMERIC(6,4) NOT NULL DEFAULT 0.1200,
    employer_epf_rate       NUMERIC(6,4) NOT NULL DEFAULT 0.0367,
    employer_eps_rate       NUMERIC(6,4) NOT NULL DEFAULT 0.0833,
    eps_wage_ceiling_inr    NUMERIC(10,2) NOT NULL DEFAULT 15000.00
);

CREATE TABLE IF NOT EXISTS statutory_esic_rules (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_code               VARCHAR(32) NOT NULL UNIQUE,
    effective_from          DATE NOT NULL,
    effective_to            DATE,
    gross_ceiling_inr       NUMERIC(10,2) NOT NULL DEFAULT 21000.00,
    employee_rate           NUMERIC(6,4) NOT NULL DEFAULT 0.0075,
    employer_rate           NUMERIC(6,4) NOT NULL DEFAULT 0.0325
);

CREATE TABLE IF NOT EXISTS statutory_pt_slabs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    state_code      CHAR(2) NOT NULL,
    effective_from  DATE NOT NULL,
    effective_to    DATE,
    min_gross_inr   NUMERIC(10,2) NOT NULL,
    max_gross_inr   NUMERIC(10,2),
    tax_amount_inr  NUMERIC(10,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS minimum_wage_rates (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    state_code      CHAR(2) NOT NULL,
    zone            VARCHAR(20) NOT NULL DEFAULT 'ZONE_A',
    skill_category  VARCHAR(24) NOT NULL,
    effective_from  DATE NOT NULL,
    effective_to    DATE,
    daily_rate_inr  NUMERIC(10,2) NOT NULL,
    monthly_rate_inr NUMERIC(10,2) NOT NULL
);

-- ----------------------------------------------------------------------------
-- 6. PAYROLL RUNS & PAYROLL ROWS (Idempotent Run Publish + Bank Reconciliation)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payroll_runs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id          VARCHAR(64) NOT NULL UNIQUE,
    site_id         UUID REFERENCES sites(id),
    month           VARCHAR(7) NOT NULL, -- YYYY-MM
    month_days      SMALLINT NOT NULL CHECK (month_days BETWEEN 28 AND 31),
    status          VARCHAR(20) NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('DRAFT', 'PUBLISHED')),
    total_workers   INTEGER NOT NULL DEFAULT 0,
    total_gross     NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_net       NUMERIC(14,2) NOT NULL DEFAULT 0,
    published_by    UUID NOT NULL REFERENCES users(id),
    published_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_month_fmt CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);

CREATE TABLE IF NOT EXISTS payroll_rows (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id                  VARCHAR(64) NOT NULL REFERENCES payroll_runs(run_id) ON DELETE RESTRICT,
    month                   VARCHAR(7) NOT NULL,
    emp_code                VARCHAR(32) NOT NULL,
    worker_user_id          UUID REFERENCES users(id),
    worker_name             VARCHAR(150) NOT NULL,
    paid_days               NUMERIC(5,2) NOT NULL,
    basic                   NUMERIC(12,2) NOT NULL DEFAULT 0,
    hra                     NUMERIC(12,2) NOT NULL DEFAULT 0,
    other_earnings          NUMERIC(12,2) NOT NULL DEFAULT 0,
    overtime_pay            NUMERIC(12,2) NOT NULL DEFAULT 0,
    gross                   NUMERIC(12,2) NOT NULL,
    epf                     NUMERIC(10,2) NOT NULL DEFAULT 0,
    epf_employer            NUMERIC(10,2) NOT NULL DEFAULT 0,
    esic                    NUMERIC(10,2) NOT NULL DEFAULT 0,
    esic_employer           NUMERIC(10,2) NOT NULL DEFAULT 0,
    pt                      NUMERIC(10,2) NOT NULL DEFAULT 0,
    other_deductions        NUMERIC(10,2) NOT NULL DEFAULT 0,
    net_pay                 NUMERIC(12,2) NOT NULL,
    min_wage_compliant      BOOLEAN NOT NULL DEFAULT TRUE,
    min_wage_override_note  TEXT,
    status                  VARCHAR(24) NOT NULL DEFAULT 'Pending'
                                CHECK (status IN ('Pending', 'Credited', 'Partly credited', 'Returned')),
    utr_number              VARCHAR(64),
    credited_amount         NUMERIC(12,2),
    recon_remarks           TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_payroll_run_emp UNIQUE (run_id, emp_code)
);

CREATE INDEX IF NOT EXISTS idx_payroll_rows_emp ON payroll_rows (emp_code, month DESC);

-- Prevent modifying financial columns of payroll_rows once run is PUBLISHED
CREATE OR REPLACE FUNCTION guard_payroll_row_financials()
RETURNS TRIGGER AS $$
DECLARE
    v_run_status VARCHAR(20);
BEGIN
    SELECT status INTO v_run_status FROM payroll_runs WHERE run_id = OLD.run_id;
    IF v_run_status = 'PUBLISHED' THEN
        IF NEW.paid_days IS DISTINCT FROM OLD.paid_days
           OR NEW.gross IS DISTINCT FROM OLD.gross
           OR NEW.epf IS DISTINCT FROM OLD.epf
           OR NEW.esic IS DISTINCT FROM OLD.esic
           OR NEW.pt IS DISTINCT FROM OLD.pt
           OR NEW.net_pay IS DISTINCT FROM OLD.net_pay
           OR NEW.emp_code IS DISTINCT FROM OLD.emp_code THEN
            RAISE EXCEPTION 'Cannot mutate financial figures on published payroll run %', OLD.run_id;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_guard_payroll_row_financials ON payroll_rows;
CREATE TRIGGER trg_guard_payroll_row_financials
    BEFORE UPDATE ON payroll_rows
    FOR EACH ROW
    EXECUTE FUNCTION guard_payroll_row_financials();

-- ----------------------------------------------------------------------------
-- 7. APPEND-ONLY AUDIT LOGS & IDEMPOTENCY KEYS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
    id              BIGSERIAL PRIMARY KEY,
    actor_user_id   UUID REFERENCES users(id),
    actor_role      VARCHAR(20),
    entity_type     VARCHAR(40) NOT NULL,
    entity_id       VARCHAR(80) NOT NULL,
    action          VARCHAR(64) NOT NULL,
    details         JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs (entity_type, entity_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is strictly append-only; UPDATE and DELETE are forbidden';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
    BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW
    EXECUTE FUNCTION prevent_audit_log_mutation();

CREATE TABLE IF NOT EXISTS idempotency_keys (
    idempotency_key VARCHAR(128) NOT NULL,
    actor_key       VARCHAR(80) NOT NULL,
    method          VARCHAR(10) NOT NULL,
    path            TEXT NOT NULL,
    request_hash    CHAR(64) NOT NULL,
    response_status SMALLINT NOT NULL,
    response_body   JSONB NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (idempotency_key, actor_key, method, path)
);

-- ----------------------------------------------------------------------------
-- 8. MASTER DATA SEEDS (Sites & Effective-Dated Statutory Rules)
-- ----------------------------------------------------------------------------
INSERT INTO sites (site_code, site_name, state_code, zone) VALUES
    ('BLR01', 'Bengaluru Peenya Industrial Hub', 'KA', 'ZONE_A'),
    ('MUM01', 'Mumbai Bhiwandi Logistics Park', 'MH', 'ZONE_A'),
    ('DEL01', 'Delhi NCR Okhla Phase II', 'DL', 'ZONE_A')
ON CONFLICT (site_code) DO NOTHING;

INSERT INTO statutory_pf_rules (rule_code, effective_from, effective_to, wage_ceiling_inr, employee_rate, employer_epf_rate, employer_eps_rate, eps_wage_ceiling_inr) VALUES
    ('PF_LEGACY_15K', '2014-09-01', '2026-09-16', 15000.00, 0.1200, 0.0367, 0.0833, 15000.00),
    ('PF_REV_25K_2026', '2026-09-17', NULL, 25000.00, 0.1200, 0.0367, 0.0833, 15000.00)
ON CONFLICT (rule_code) DO NOTHING;

INSERT INTO statutory_esic_rules (rule_code, effective_from, effective_to, gross_ceiling_inr, employee_rate, employer_rate) VALUES
    ('ESIC_21K_2019', '2019-07-01', NULL, 21000.00, 0.0075, 0.0325)
ON CONFLICT (rule_code) DO NOTHING;

INSERT INTO statutory_pt_slabs (state_code, effective_from, effective_to, min_gross_inr, max_gross_inr, tax_amount_inr) VALUES
    ('KA', '2023-04-01', NULL, 0.00, 24999.99, 0.00),
    ('KA', '2023-04-01', NULL, 25000.00, NULL, 200.00),
    ('MH', '2023-04-01', NULL, 0.00, 7500.00, 0.00),
    ('MH', '2023-04-01', NULL, 7500.01, 10000.00, 175.00),
    ('MH', '2023-04-01', NULL, 10000.01, NULL, 200.00),
    ('DL', '2023-04-01', NULL, 0.00, NULL, 0.00);

INSERT INTO minimum_wage_rates (state_code, zone, skill_category, effective_from, effective_to, daily_rate_inr, monthly_rate_inr) VALUES
    ('KA', 'ZONE_A', 'UNSKILLED', '2026-04-01', NULL, 615.00, 15990.00),
    ('KA', 'ZONE_A', 'SEMI_SKILLED', '2026-04-01', NULL, 675.00, 17550.00),
    ('KA', 'ZONE_A', 'SKILLED', '2026-04-01', NULL, 745.00, 19370.00),
    ('MH', 'ZONE_A', 'UNSKILLED', '2026-07-01', NULL, 580.00, 15080.00),
    ('MH', 'ZONE_A', 'SEMI_SKILLED', '2026-07-01', NULL, 640.00, 16640.00),
    ('DL', 'ZONE_A', 'UNSKILLED', '2026-04-01', NULL, 692.00, 17992.00);

COMMIT;
