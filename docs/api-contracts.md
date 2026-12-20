# AamDhanE Onboarding & Payroll System — REST API Contracts (`api-contracts.md`)

> **Base Path:** `/api/v1`  
> **Auth:** `Authorization: Bearer <jwt_access_token>` (15-min TTL) + `X-Device-Id: <uuid>`  
> **Idempotency:** All mutating `POST` / `PUT` / `PATCH` endpoints (except `/auth/refresh`) accept/require `Idempotency-Key: <uuid-v4>`. Duplicate `(Idempotency-Key, actor, method, path)` with identical payload hash returns the stored response (`X-Idempotent-Replay: true`); mismatched payload returns `409 IDEMPOTENCY_CONFLICT`.  
> **Logging:** Zero PII in logs. Phone, Aadhaar, PAN, Bank Account, OTP, and OCR text are never logged.

---

## 1. RBAC Matrix

| Role | Description | Key Capabilities |
| --- | --- | --- |
| `WORKER` | Blue-collar worker PWA | OTP + 4-digit PIN login, DPDP consent, profile & masked doc upload, OCR field confirm, view own payslips & PF slips. |
| `SUPERVISOR` | Site supervisor PWA | Register worker & send OTP consent link, review assigned site onboarding queue (`<= 2` send-backs), mark `JOINED`/`NO_SHOW`, submit Phase 2 attendance. |
| `HR` | HR & Payroll Admin | Verify/reject KYC docs, enter NAPS/NATS contract #, upload HR salary sheet (dry-run/diff), override min wage with reason, publish payroll runs, bank recon dry-run/commit, trigger penny drop. |

---

## 2. Standard Error Envelope

Every `4xx`/`5xx` response returns bilingual (`en` + Hindi/Hinglish `message_hi`) messages for low-end Android PWA toast/banner rendering:

```json
{
  "error": {
    "code": "AADHAAR_UNMASKED_REJECTED",
    "message": "Uploaded Aadhaar image contains 5+ consecutive digits or unmasked QR/12-digit number.",
    "message_hi": "Aadhaar photo ke pehle 8 ank aur QR code sahi se dhake nahi hain. Kripya mask lagakar dubara photo lein.",
    "details": {
      "detected_rule": "CONSECUTIVE_DIGITS_GE_5"
    },
    "request_id": "req_01JFK8Z2M9..."
  }
}
```

---

## 3. System & Health Endpoints

### `GET /health`
- **RBAC:** Public (unauthenticated, no PII).
- **200 OK:**
```json
{
  "status": "ok",
  "services": {
    "postgres": "up",
    "pg_boss": "up",
    "r2": "up",
    "tesseract": "up",
    "msg91": "up",
    "cloud_vision": "degraded"
  },
  "timestamp": "2026-12-17T15:30:00.000Z"
}
```
*(When `tesseract` or `cloud_vision` is `down`, PWA skips OCR pre-fill and routes directly to manual entry — Failure Mode #4.)*

---

## 4. Auth, 4-Digit PIN & DPDP Consent

### `POST /auth/otp/request`
- **RBAC:** Public (rate-limited: 5 req / 15 min per phone HMAC & IP).
- **Headers:** `Idempotency-Key`, `X-Device-Id`
- **Request:**
```json
{
  "phone_e164": "+919876543210",
  "purpose": "LOGIN",
  "preferred_lang": "en-hi"
}
```
- **200 OK:**
```json
{
  "challenge_id": "550e8400-e29b-41d4-a716-446655440000",
  "expires_in_seconds": 300,
  "sms_delivery_mode": "MSG91_QUEUED",
  "has_existing_pin": true
}
```
- **Errors:** `429 OTP_RATE_LIMITED`, `503 SMS_PROVIDER_UNAVAILABLE` (if synchronous dispatch fails and PIN login is suggested).

### `POST /auth/otp/verify`
- **RBAC:** Public.
- **Request:**
```json
{
  "challenge_id": "550e8400-e29b-41d4-a716-446655440000",
  "otp": "482910"
}
```
- **200 OK:**
```json
{
  "access_token": "eyJ...",
  "refresh_token": "rt_...",
  "expires_in_seconds": 900,
  "user": {
    "id": "usr_...",
    "role": "WORKER",
    "phone_last4": "3210",
    "requires_pin_setup": false,
    "requires_dpdp_consent": true
  }
}
```
- **Errors:** `400 OTP_EXPIRED`, `401 OTP_INVALID`, `429 OTP_MAX_ATTEMPTS_EXCEEDED`.

### `POST /auth/pin/setup` & `POST /auth/pin/login`
- **RBAC:** `pin/setup` = Authenticated; `pin/login` = Public (requires prior device `device_id` + `phone_e164` + `pin` to reuse long-lived session without SMS OTP).
- **Request (`pin/login`):**
```json
{
  "phone_e164": "+919876543210",
  "pin": "7391",
  "device_id": "dev_android_a14_9921"
}
```
- **200 OK:** Same token payload as `/auth/otp/verify`.
- **Errors:** `401 PIN_INVALID`, `423 PIN_LOCKED` (after 5 wrong tries -> forces OTP reset).

### `POST /auth/refresh`
- **RBAC:** Public (validates `refresh_token` + `X-Device-Id`).
- **200 OK:** `{ "access_token": "...", "refresh_token": "...", "expires_in_seconds": 900 }`.

### `POST /consents/dpdp`
- **RBAC:** `WORKER`
- **Headers:** `Idempotency-Key`
- **Request:**
```json
{
  "worker_id": "wrk_...",
  "otp_challenge_id": "550e8400-e29b-41d4-a716-446655440000",
  "language": "en-hi",
  "consent_text_version": "v1.0-2026-12",
  "purpose_scopes": ["ONBOARDING_KYC", "PAYROLL_STATUTORY", "FUTURE_JOB_REUSE"],
  "accepted": true
}
```
- **201 Created:**
```json
{
  "consent_id": "cns_...",
  "consented_at": "2026-12-17T15:32:10.000Z",
  "onboarding_status": "DRAFT"
}
```

### `POST /workers/supervisor-consent-link`
- **RBAC:** `SUPERVISOR`
- **Purpose:** Supervisor registers a worker on-site and dispatches a short-lived OTP consent link to the **worker's own phone** (`CONSENT_PENDING`).
- **Headers:** `Idempotency-Key`
- **Request:**
```json
{
  "site_id": "site_blr01",
  "phone_e164": "+919811122233",
  "full_name": "Ramesh Kumar",
  "worker_type": "REGULAR",
  "preferred_lang": "hi"
}
```
- **201 Created:**
```json
{
  "worker_id": "wrk_...",
  "onboarding_status": "CONSENT_PENDING",
  "consent_link_expires_at": "2026-12-18T15:35:00.000Z",
  "sms_status": "QUEUED"
}
```

### `GET /consents/verify/:token`
- **RBAC:** Public (worker opens SMS link on their phone to view Hindi/Hinglish consent & trigger OTP verification).
- **200 OK:** `{ "worker_id": "wrk_...", "site_name": "BLR-Warehouse-01", "masked_phone": "XXXXXX2233", "consent_text_hi": "...", "consent_text_version": "v1.0-2026-12" }`.

---

## 5. Worker Onboarding, Duplicate Detection & State Transitions

### `POST /workers/duplicate-check`
- **RBAC:** `WORKER`, `SUPERVISOR`, `HR`
- **Purpose:** Checks exact HMAC matches (`phone`, `aadhaar`, `pan`, `bank_account`) and trigram fuzzy match (`full_name` + `date_of_birth`) before creating duplicate records (Failure Mode #2).
- **Request:**
```json
{
  "phone_e164": "+919876543210",
  "aadhaar_number": "123456789012",
  "pan_number": "ABCDE1234F",
  "bank_account_number": "001122334455",
  "full_name": "Ramesh Kumar",
  "date_of_birth": "1996-05-14"
}
```
*(Note: raw IDs are hashed in memory via `HMAC_PEPPER` and immediately discarded; never logged.)*
- **200 OK (Exact Match Found -> Reuse Flow):**
```json
{
  "match_type": "EXACT",
  "action_required": "REUSE_EXISTING_PROFILE",
  "existing_worker": {
    "worker_id": "wrk_prev_91",
    "employee_code": "AMD-PUN02-2025-0412",
    "aadhaar_last4": "9012",
    "pan_masked": "XXXXX1234F",
    "reusable_document_ids": ["doc_1", "doc_2", "doc_3"]
  }
}
```

### `POST /workers/:workerId/submit`
- **RBAC:** `WORKER`, `SUPERVISOR` (only after `DPDP` consent is recorded)
- **Headers:** `Idempotency-Key`
- **Request:** Profile fields (`full_name`, `date_of_birth`, `gender`, `worker_type`, `skill_category`, `pan_number`, `bank_account_number`, `ifsc_code`, `aadhaar_number` for encrypted/HMAC storage).
- **200 OK:** `{ "worker_id": "wrk_...", "onboarding_status": "SUBMITTED" }`.
- **Errors:** `409 DUPLICATE_WORKER_BLOCKED`, `422 DPDP_CONSENT_REQUIRED`, `422 INVALID_IFSC_OR_PAN`.

### `POST /workers/:workerId/supervisor-review`
- **RBAC:** `SUPERVISOR`
- **Headers:** `Idempotency-Key`
- **Request:**
```json
{
  "decision": "SEND_BACK",
  "reason_code": "BLURRY_BANK_PASSBOOK",
  "remarks": "IFSC code clearly dikh nahi raha, dubara photo upload karein."
}
```
*(Allowed `decision`: `APPROVE`, `SEND_BACK`, `REJECT`.)*
- **200 OK:**
```json
{
  "worker_id": "wrk_...",
  "onboarding_status": "SENT_BACK",
  "send_back_count": 1,
  "remaining_send_backs": 1
}
```
- **Errors:** `422 MAX_SEND_BACKS_EXCEEDED` (when `send_back_count == 2` and supervisor attempts a 3rd `SEND_BACK`).

### `POST /workers/:workerId/hr-verify`
- **RBAC:** `HR`
- **Headers:** `Idempotency-Key`
- **Request:**
```json
{
  "decision": "APPROVE",
  "expected_joining_date": "2026-12-20",
  "document_decisions": [
    { "document_id": "doc_1", "status": "VERIFIED" },
    { "document_id": "doc_2", "status": "VERIFIED" }
  ],
  "remarks": "All synthetic KYC verified."
}
```
- **200 OK:** `{ "worker_id": "wrk_...", "onboarding_status": "HR_APPROVED", "expected_joining_date": "2026-12-20" }`.

### `PATCH /workers/:workerId/apprentice-contract`
- **RBAC:** `HR`
- **Headers:** `Idempotency-Key`
- **Request:** `{ "apprentice_contract_number": "NAPS-2026-KA-884120" }`
- **200 OK:** `{ "worker_id": "wrk_...", "worker_type": "NAPS", "apprentice_contract_number": "NAPS-2026-KA-884120" }`.

### `POST /workers/:workerId/mark-joining`
- **RBAC:** `SUPERVISOR`
- **Headers:** `Idempotency-Key`
- **Request:** `{ "status": "JOINED" }` (`JOINED` | `NO_SHOW`)
- **200 OK:**
```json
{
  "worker_id": "wrk_...",
  "onboarding_status": "JOINED",
  "employee_code": "AMD-BLR01-2026-0042",
  "joined_at": "2026-12-20T04:15:00.000Z"
}
```
- **Errors:** `422 APPRENTICE_CONTRACT_REQUIRED` (if `worker_type` is `NAPS` or `NATS` and `apprentice_contract_number` is null/empty).

---

## 6. Documents, Server Aadhaar Rejection Gate & OCR

### `POST /documents/upload`
- **RBAC:** `WORKER`, `SUPERVISOR`
- **Content-Type:** `multipart/form-data` (`file`, `worker_id`, `document_type`: `AADHAAR_MASKED_FRONT` | `AADHAAR_MASKED_BACK` | `PAN_CARD` | `BANK_PROOF` | `PROFILE_PHOTO`)
- **Headers:** `Idempotency-Key`
- **Server Pipeline:**
  1. Validate MIME (`image/jpeg`, `image/png`, `image/webp`) and size (`<= 2 MB`).
  2. If `document_type` is `AADHAAR_MASKED_*`:
     - Run **local Tesseract OCR** + QR scan in RAM buffer (**never Google Cloud Vision**).
     - If `>= 5` consecutive digits OR 12-digit **Verhoeff-valid** number OR readable QR payload is found -> **wipe RAM buffer immediately & return `422 AADHAAR_UNMASKED_REJECTED`**.
  3. Envelope-encrypt file with fresh 256-bit `DEK` (`AES-256-GCM`) and upload **ciphertext only** to Cloudflare R2.
  4. For `PAN_CARD` / `BANK_PROOF`, run Tesseract OCR (fallback to Google Cloud Vision if `< 85%` confidence or regex fail, or skip gracefully if OCR down).
- **201 Created:**
```json
{
  "document_id": "doc_...",
  "document_type": "PAN_CARD",
  "aadhaar_gate_passed": true,
  "ocr_status": "COMPLETED",
  "ocr_engine": "TESSERACT",
  "ocr_confidence": 81.4,
  "ocr_needs_review": true,
  "highlight_yellow_fields": ["pan_number"],
  "extracted_preview": {
    "pan_masked": "XXXXX1234F",
    "name_match_score": 0.94
  }
}
```
- **Errors:** `422 AADHAAR_UNMASKED_REJECTED`, `413 FILE_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`.

### `POST /documents/:documentId/confirm-ocr`
- **RBAC:** `WORKER`, `SUPERVISOR`
- **Purpose:** Confirms or corrects yellow-highlighted `< 85%` OCR fields with audit logging (Failure Mode #1).
- **Request:** `{ "confirmed_fields": { "ifsc_code": "SBIN0001234" }, "edited_from_ocr": true }`
- **200 OK:** `{ "document_id": "doc_...", "worker_confirmed_at": "2026-12-17T15:40:00.000Z" }`.

### `POST /documents/:documentId/reuse`
- **RBAC:** `WORKER`, `SUPERVISOR`
- **Purpose:** Links an existing verified document to a returning worker's new application after DPDP reuse consent.
- **Headers:** `Idempotency-Key`
- **Request:** `{ "target_worker_id": "wrk_...", "consent_id": "cns_..." }`
- **201 Created:** `{ "document_id": "doc_new_...", "reused_from_doc_id": "doc_old_..." }`.

### `GET /documents/:documentId/signed-url`
- **RBAC:** `WORKER` (own docs), `SUPERVISOR` (assigned site), `HR` (all)
- **Query:** `?ttl_seconds=600` (clamped between `300` and `900`, i.e., **5–15 minutes**)
- **200 OK:**
```json
{
  "view_url": "/api/v1/documents/stream/eyJhbGciOi...",
  "expires_in_seconds": 600,
  "expires_at": "2026-12-17T15:50:00.000Z"
}
```

### `GET /documents/stream/:token`
- **RBAC:** Token-authenticated (`5–15 min` HMAC-signed ephemeral token).
- **Behavior:** Backend generates short-lived R2 pre-signed GET, fetches ciphertext, unwraps `DEK`, decrypts in memory, and streams binary image with `Cache-Control: private, no-store`.

---

## 7. Payroll Engine (MVP HR Sheet + Phase 2 Attendance + Slips)

### `POST /payroll/sheets/dry-run`
- **RBAC:** `HR`
- **Content-Type:** `multipart/form-data` (`file` CSV/XLSX, `site_id`, `pay_year`, `pay_month`)
- **Purpose:** Failure Mode #6 protection. Validates schema, runs statutory rules (PF ₹25k from `2026-09-17` / ₹15k legacy, ESIC ≤ ₹21k 0.75%/3.25% ceil, PT slab, Min Wage), and produces a **diff preview** vs prior month & active site roster without mutating payroll ledger.
- **200 OK:**
```json
{
  "sheet_upload_id": "sht_...",
  "pay_period": "2026-12",
  "rule_version": "2026.09.17-v1",
  "statutory_pf_ceiling_inr": 25000,
  "summary": {
    "total_rows": 420,
    "valid_rows": 414,
    "schema_error_rows": 2,
    "min_wage_blocked_rows": 3,
    "variance_gt_30pct_warnings": 1,
    "missing_active_workers": 4
  },
  "errors": [
    { "row": 18, "employee_code": "AMD-BLR01-2026-0018", "code": "GROSS_SUM_MISMATCH", "expected": 18500, "got": 19000 },
    { "row": 44, "employee_code": "AMD-BLR01-2026-0044", "code": "PAID_DAYS_EXCEEDS_MONTH", "paid_days": 32, "month_days": 31 }
  ],
  "min_wage_blocks": [
    { "row": 52, "employee_code": "AMD-BLR01-2026-0052", "prorated_daily_inr": 540, "required_min_daily_inr": 615 }
  ],
  "diff_preview": {
    "prior_month_total_net_inr": 6420100.00,
    "current_total_net_inr": 6512450.00,
    "delta_pct": 1.44
  }
}
```

### `POST /payroll/runs`
- **RBAC:** `HR`
- **Headers:** `Idempotency-Key`
- **Request:**
```json
{
  "site_id": "site_blr01",
  "pay_year": 2026,
  "pay_month": 12,
  "source_mode": "HR_SHEET",
  "sheet_upload_id": "sht_..."
}
```
*(In Phase 2, `"source_mode": "ATTENDANCE_ENGINE"` computes items directly from `attendance_records` + `worker_wage_structures`.)*
- **201 Created:** `{ "run_id": "run_...", "status": "DRAFT", "min_wage_blocks_count": 3 }`.

### `POST /payroll/runs/:runId/override-min-wage`
- **RBAC:** `HR`
- **Headers:** `Idempotency-Key`
- **Request:**
```json
{
  "overrides": [
    {
      "payroll_item_id": "itm_...",
      "reason_code": "TRAINING_STIPEND_PRO_RATA",
      "justification": "Approved apprentice stipend adjustment per state circular ref 2026-11."
    }
  ]
}
```
- **200 OK:** `{ "run_id": "run_...", "status": "VALIDATED", "remaining_blocks": 0 }`.

### `POST /payroll/runs/:runId/publish`
- **RBAC:** `HR`
- **Headers:** `Idempotency-Key` (Failure Mode #7: idempotent `run_id` publish)
- **Behavior:** Acquires `FOR UPDATE` row lock, verifies zero unresolved min-wage blocks, sets `is_locked = TRUE` on all `payroll_items`, appends `RUN_PUBLISHED` to `payroll_audit_log`, initializes `payroll_payout_statuses` as `PENDING`, and queues `pg-boss` PDFKit Payslip + PF Slip jobs.
- **200 OK:**
```json
{
  "run_id": "run_...",
  "status": "PUBLISHED",
  "already_published": false,
  "total_workers": 418,
  "total_gross_inr": 7250000.00,
  "total_net_inr": 6512450.00,
  "pdf_jobs_queued": 836,
  "published_at": "2026-12-31T12:00:00.000Z"
}
```
- **Errors:** `409 PAYROLL_RUN_ALREADY_PUBLISHED` (if called with a new `Idempotency-Key` on an already published run), `422 MIN_WAGE_GATE_BLOCKED`.

### `POST /attendance/bulk` *(Phase 2)*
- **RBAC:** `SUPERVISOR`, `HR`
- **Headers:** `Idempotency-Key`
- **Request:**
```json
{
  "site_id": "site_blr01",
  "attendance_date": "2026-12-17",
  "entries": [
    { "worker_id": "wrk_...", "status": "PRESENT", "ot_hours": 2.0 }
  ]
}
```
- **200 OK:** `{ "upserted_count": 1, "attendance_date": "2026-12-17" }`.

### `GET /payroll/my-slips` & `GET /payroll/slips/:slipId/signed-url`
- **RBAC:** `WORKER` (own slips only), `HR`
- **200 OK (`signed-url`):** `{ "download_url": "/api/v1/payroll/slips/stream/eyJ...", "expires_in_seconds": 600 }`.

---

## 8. Bank Reconciliation & Risk-Triggered Penny Drop

### `POST /reconciliation/dry-run`
- **RBAC:** `HR`
- **Content-Type:** `multipart/form-data` (`file` CSV/XLSX, `payroll_run_id`)
- **Purpose:** Failure Mode #5 protection. Matches UTR/account HMAC/amount rows without mutating `payroll_payout_statuses`.
- **200 OK:**
```json
{
  "batch_id": "rec_...",
  "payroll_run_id": "run_...",
  "summary": {
    "total_rows": 418,
    "credited": 405,
    "partly_credited": 2,
    "returned": 6,
    "unmatched": 5
  },
  "unmatched_or_exceptions": [
    {
      "row": 89,
      "employee_code": "AMD-BLR01-2026-0089",
      "status": "RETURNED",
      "expected_net_inr": 15420.00,
      "credited_inr": 0.00,
      "mismatch_reason": "INVALID_IFSC_R03"
    }
  ]
}
```

### `POST /reconciliation/batches/:batchId/commit`
- **RBAC:** `HR`
- **Headers:** `Idempotency-Key`
- **200 OK:** `{ "batch_id": "rec_...", "status": "COMMITTED", "updated_payouts": 413 }`.

### `POST /kyc/penny-drop`
- **RBAC:** `HR`
- **Purpose:** Risk-triggered bank verification (~₹2–₹4/check) ONLY on first-payout anomaly, IFSC warning, or `RETURNED` payout.
- **Headers:** `Idempotency-Key`
- **Request:** `{ "worker_id": "wrk_...", "trigger_reason": "RETURNED_PAYOUT" }`
- **200 OK:** `{ "check_id": "kvc_...", "status": "VERIFIED", "name_match_score": 0.96, "cost_inr": 2.50 }`.

---

## 9. Canonical Error Code Catalog

| HTTP | Error Code | Trigger Condition | Failure Mode / Control |
| --- | --- | --- | --- |
| `400` | `INVALID_SHEET_SCHEMA` | Missing required columns or corrupt CSV/XLSX | FM #5, #6 |
| `401` | `OTP_INVALID` / `PIN_INVALID` | Wrong 6-digit OTP or 4-digit PIN | Auth |
| `403` | `RBAC_FORBIDDEN` | Worker/Supervisor accessing out-of-scope site or HR action | RBAC |
| `409` | `IDEMPOTENCY_CONFLICT` | Reused `Idempotency-Key` with different request payload | FM #3 |
| `409` | `DUPLICATE_WORKER_BLOCKED` | Exact match on phone / Aadhaar HMAC / PAN HMAC / Bank HMAC | FM #2 |
| `409` | `PAYROLL_RUN_ALREADY_PUBLISHED` | Re-publish attempted on already `PUBLISHED` `run_id` | FM #7 |
| `422` | `AADHAAR_UNMASKED_REJECTED` | Server Tesseract found `>= 5` consecutive digits, Verhoeff 12-digit, or QR | DPDP / Aadhaar Gate |
| `422` | `DPDP_CONSENT_REQUIRED` | Onboarding submit attempted before Hindi/Hinglish consent logged | DPDP |
| `422` | `MAX_SEND_BACKS_EXCEEDED` | Supervisor attempted 3rd send-back (`send_back_count == 2`) | Onboarding |
| `422` | `APPRENTICE_CONTRACT_REQUIRED` | Marking `JOINED` for `NAPS`/`NATS` without HR contract number | Onboarding |
| `422` | `GROSS_SUM_MISMATCH` | `gross_salary != sum(earnings)` in HR salary sheet | FM #6 |
| `422` | `PAID_DAYS_EXCEEDS_MONTH` | `paid_days > month_days` or `< 0` | FM #6 |
| `422` | `MIN_WAGE_GATE_BLOCKED` | Prorated wage below effective state/skill minimum without HR override | Payroll |
| `423` | `PIN_LOCKED` | 5 consecutive wrong PIN attempts | Auth |
| `429` | `OTP_RATE_LIMITED` | Exceeded SMS OTP quota per phone/IP | Cost Guardrail |
| `503` | `OCR_DEGRADED_MANUAL_FALLBACK` | Tesseract/Vision unavailable; client routes to manual entry | FM #4 |
