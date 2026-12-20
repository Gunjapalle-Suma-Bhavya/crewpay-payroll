-- ============================================================================
-- CrewPay (AamDhanE) — Migration 002: Assignment PDF Feature Gaps
--   1. UAN (encrypted + masked last4 + HMAC) & monthly_wage_inr on worker_profiles
--   2. Optional documents: EDUCATION_CERT, PAST_JOB_PROOF
--   3. worker_applications table for reusing vault documents across applications
--   4. attendance_records table for attendance -> automatic salary calculation
-- ============================================================================

BEGIN;

-- 1. UAN & optional monthly wage rate on worker_profiles
ALTER TABLE worker_profiles
    ADD COLUMN IF NOT EXISTS uan_last4 CHAR(4),
    ADD COLUMN IF NOT EXISTS uan_encrypted TEXT,
    ADD COLUMN IF NOT EXISTS uan_hmac CHAR(64) UNIQUE,
    ADD COLUMN IF NOT EXISTS monthly_wage_inr NUMERIC(12, 2) CHECK (monthly_wage_inr IS NULL OR monthly_wage_inr >= 0);

-- 2. Expand documents.doc_type CHECK constraint to allow optional Education & Past Job Proof
DO $$
DECLARE
    v_conname TEXT;
BEGIN
    SELECT conname INTO v_conname
    FROM pg_constraint
    WHERE conrelid = 'documents'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%doc_type%';
    IF v_conname IS NOT NULL THEN
        EXECUTE format('ALTER TABLE documents DROP CONSTRAINT %I', v_conname);
    END IF;
END $$;

ALTER TABLE documents
    ADD CONSTRAINT chk_documents_doc_type CHECK (
        doc_type IN (
            'PHOTO',
            'AADHAAR_MASKED',
            'PAN',
            'BANK_PASSBOOK',
            'EDUCATION_CERT',
            'PAST_JOB_PROOF'
        )
    );

-- 3. Multi-application tracking (supports document reuse across sites/roles)
CREATE TABLE IF NOT EXISTS worker_applications (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                 UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    site_id                 UUID NOT NULL REFERENCES sites(id),
    skill_category          VARCHAR(24) NOT NULL DEFAULT 'UNSKILLED'
                                CHECK (skill_category IN ('UNSKILLED', 'SEMI_SKILLED', 'SKILLED', 'HIGHLY_SKILLED')),
    is_apprentice           BOOLEAN NOT NULL DEFAULT FALSE,
    naps_nats_contract_no   VARCHAR(64),
    employee_code           VARCHAR(32),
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
    send_back_count         SMALLINT NOT NULL DEFAULT 0 CHECK (send_back_count >= 0 AND send_back_count <= 2),
    expected_joining_date   DATE,
    joined_at               TIMESTAMPTZ,
    reused_doc_ids          JSONB NOT NULL DEFAULT '[]'::jsonb,
    remarks                 TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_worker_apps_user_created ON worker_applications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_worker_apps_site_status ON worker_applications (site_id, status);

-- Backfill one application row for each existing worker_profiles row that has a site_id
INSERT INTO worker_applications (
    user_id, site_id, skill_category, is_apprentice, naps_nats_contract_no,
    employee_code, status, send_back_count, expected_joining_date, joined_at,
    remarks, created_at, updated_at
)
SELECT
    wp.user_id, wp.site_id, wp.skill_category, wp.is_apprentice, wp.naps_nats_contract_no,
    wp.employee_code, wp.status, wp.send_back_count, wp.expected_joining_date, wp.joined_at,
    COALESCE(wp.hr_remarks, wp.supervisor_remarks), wp.created_at, wp.updated_at
FROM worker_profiles wp
WHERE wp.site_id IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM worker_applications wa WHERE wa.user_id = wp.user_id
  );

-- 4. Attendance records (site-scoped monthly attendance -> auto salary calculation)
CREATE TABLE IF NOT EXISTS attendance_records (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id             UUID NOT NULL REFERENCES sites(id),
    worker_user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month               CHAR(7) NOT NULL CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    paid_days           NUMERIC(5, 2) NOT NULL CHECK (paid_days >= 0 AND paid_days <= 31),
    overtime_hours      NUMERIC(6, 2) NOT NULL DEFAULT 0 CHECK (overtime_hours >= 0),
    other_earnings      NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (other_earnings >= 0),
    other_deductions    NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (other_deductions >= 0),
    notes               TEXT,
    recorded_by         UUID REFERENCES users(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (site_id, worker_user_id, month)
);

CREATE INDEX IF NOT EXISTS idx_attendance_site_month ON attendance_records (site_id, month);

COMMIT;
