# AamDhanE Onboarding & Payroll System — Architecture & Technical Specification (`SPEC.md`)

> **Document Status:** Locked Architecture Baseline (`01-Architecture-Core-Doc`)  
> **Effective Date:** December 17, 2026  
> **Data Policy:** Synthetic / dummy worker data only (zero real PII in development, staging, or evaluation).  
> **Target Monthly Budget:** `< ₹4,000/month` at 6,000 active workers (`₹3,728–₹4,014/mo` verified at `₹92.32/USD`).

---

## 1. Executive Overview & Locked Constraints

AamDhanE manages blue-collar staffing across multiple client sites, onboarding and paying workers who primarily use **low-end Android phones** over **patchy 2G/3G/4G networks** and prefer **Hindi / Hinglish** interfaces.

### 1.1 Scale & Operational Envelope
| Metric | Current Baseline (MVP) | Modeled Scale Target | Notes |
| --- | --- | --- | --- |
| Active Workers / Month | **6,000** | **12,000** | Load-tested at 12,000 workers (`p95 < 2s` API response) |
| Monthly Churn | **15%–20%** | **15%–20%** | ~1,200 new onboardings/mo (6k) • ~2,400/mo (12k) |
| Repeat Re-hires | High | High | Existing KYC vault reused with fresh DPDP consent |
| Client Environment | Basic Android PWA | Basic Android PWA | Offline IndexedDB queue, ~200 KB client-side photo compression |
| Language UX | Hindi / Hinglish | Hindi / Hinglish | Cached i18n strings in Workbox Service Worker |

### 1.2 Locked Technology Stack
| Layer | Locked Choice | Rationale |
| --- | --- | --- |
| **Frontend** | Single **React + Vite PWA** (Workbox + IndexedDB) | Role-gated views (`WORKER`, `SUPERVISOR`, `HR`), installable on low-RAM Android, offline queue for patchy 2G/3G. |
| **Backend** | **Node.js + Express** Modular Monolith | Single deployable unit; fast streaming I/O for sheet parsing, encryption, and PDF generation. |
| **Database & Queue** | **PostgreSQL 16** + **`pg-boss`** on the **same DigitalOcean BLR1 VPS** | ACID transactions for payroll ledger, trigram duplicate search, `pg-boss` job queue eliminates Redis cost/ops. |
| **Object Storage** | **Cloudflare R2** (**envelope-encrypted ciphertext only**) | Zero egress fees; R2 lacks India-only pinning, so only AES-256-GCM ciphertext is stored (KEK kept outside R2/DB). |
| **SMS & Auth** | **MSG91 SMS OTP** + **long-lived session / 4-digit PIN reuse** | DLT-compliant Hindi/Hinglish OTPs; PIN reuse caps monthly OTP volume to ~3,000–3,500 OTPs at 6k workers. |
| **Document OCR** | **Self-hosted Tesseract** first + **Google Cloud Vision fallback** | Cloud Vision is used **strictly for PAN & bank docs only — NEVER Aadhaar**. |
| **PDF Engine** | **PDFKit** (via `pg-boss` async worker) | Generates thousands of payslips & PF slips in seconds without headless Chromium RAM overhead. |

---

## 2. Monorepo Folder Structure

The codebase is organized as a unified monorepo with strict module boundaries:

```text
crewpay/
├── docs/
│   ├── SPEC.md                       # Single source of truth (this document)
│   └── api-contracts.md              # Complete REST API contracts, RBAC matrix & error codes
├── backend/
│   ├── package.json
│   ├── .env.example                  # Required secrets (PEPPER/HMAC, KEK, R2, MSG91, PG)
│   ├── db/
│   │   ├── schema.sql                # Complete PostgreSQL 16 schema + triggers + statutory seeds
│   │   └── migrations/               # Incremental versioned SQL migrations (post-MVP)
│   └── src/
│       ├── app.js                    # Express app wiring, helmet, CORS, redacting logger, error handler
│       ├── server.js                 # HTTP server + pg-boss worker bootstrap + graceful shutdown
│       ├── config/
│       │   ├── env.js                # Validated env loader (fails fast if KEK/HMAC keys missing)
│       │   └── logger.js             # Pino structured logger with mandatory PII redaction paths
│       ├── shared/
│       │   ├── crypto/
│       │   │   ├── envelope.js       # AES-256-GCM field & R2 object envelope encryption/decryption
│       │   │   ├── hmac.js           # Out-of-DB keyed HMAC-SHA256 for Aadhaar/PAN/Bank deduplication
│       │   │   └── verhoeff.js       # 12-digit Aadhaar Verhoeff checksum validator
│       │   ├── middleware/
│       │   │   ├── auth.js           # JWT access verification + device binding
│       │   │   ├── rbac.js           # Role guards (WORKER, SUPERVISOR, HR)
│       │   │   ├── idempotency.js    # Idempotency-Key request deduplication & payload hash check
│       │   │   └── rateLimit.js      # OTP, PIN & upload rate limiters
│       │   ├── storage/
│       │   │   └── r2Client.js       # S3-compatible R2 client + 5–15 min signed access token helper
│       │   └── queue/
│       │       └── boss.js           # pg-boss queues (ocr, pdf-slips, sms-otp, backups)
│       └── modules/
│           ├── auth/                 # OTP request/verify, 4-digit PIN reuse, refresh tokens, DPDP consent
│           ├── onboarding/           # Worker profile, duplicate detector, supervisor/HR state machine, NAPS/NATS
│           ├── documents/            # Client-masked upload, server Tesseract Aadhaar gate, OCR fallback, reuse
│           ├── payroll/              # MVP sheet dry-run/diff, statutory validator, Phase 2 attendance, PDFKit slips
│           ├── reconciliation/       # Bank payout CSV/XLSX dry-run & commit, risk-triggered penny drop
│           └── audit/                # Queryable immutable audit trail & compliance exports
└── frontend/
    ├── package.json
    ├── vite.config.js                # Vite + vite-plugin-pwa (Workbox offline cache & background sync)
    ├── index.html
    └── src/
        ├── main.jsx
        ├── App.jsx                   # Role-based router (Worker PWA / Supervisor PWA / HR Portal)
        ├── i18n/
        │   ├── hi.json               # Hindi strings
        │   └── hinglish.json         # Hinglish strings (default worker/supervisor UX)
        ├── offline/
        │   ├── db.js                 # IndexedDB store for queued onboarding payloads & compressed photos
        │   ├── syncEngine.js         # Exponential backoff replay with persistent Idempotency-Key
        │   └── imageCompress.js      # Client-side canvas compression (~200 KB) + Aadhaar masking overlay
        ├── shared/
        │   ├── apiClient.js          # Fetch wrapper (JWT refresh, Idempotency-Key injection, offline fallback)
        │   └── components/           # Large-tap mobile components, AadhaarMaskCanvas, YellowOcrField
        └── features/
            ├── auth/                 # OTP login, 4-digit PIN lockscreen, DPDP consent screen
            ├── worker/               # Onboarding wizard, reusable docs, payslip/PF slip viewer
            ├── supervisor/           # Site screening queue (<=2 send-backs), Joined/No-show, consent link sender
            └── hr/                   # Doc verification, NAPS/NATS contract gate, Payroll dry-run/publish, Bank recon
```

---

## 3. System Architecture & Data Flow

```text
+-----------------------------------------------------------------------------------+
| CLIENT LAYER (Basic Android PWA • Offline IndexedDB + Workbox • Hindi/Hinglish)    |
|  [Worker View]                [Supervisor View]               [HR Admin View]     |
|  - OTP + 4-digit PIN          - Site queue (<=2 send-backs)   - Doc verify        |
|  - Canvas Aadhaar Mask        - Send OTP consent link         - NAPS/NATS gate    |
|  - ~200KB Compress + Queue    - Mark Joined / No-show         - Sheet Dry-run/Pub |
+----------------------------------------+------------------------------------------+
                                         | HTTPS (TLS 1.3) + Idempotency-Key
                                         v
+-----------------------------------------------------------------------------------+
| BACKEND API LAYER — Node.js + Express Modular Monolith (DigitalOcean BLR1 VPS)    |
|  [Auth & DPDP]  [Onboarding SM]  [Docs & Aadhaar Gate]  [Payroll]  [Reconcile]    |
|  - MSG91 OTP    - Dup Check      - In-RAM Tesseract     - MVP Sheet - Bank CSV    |
|  - PIN / JWT    - NAPS Gate      - Reject >=5d/Verhoeff - Statut.   - Penny Drop  |
|  - Consent Log  - AMD Code Gen   - Envelope Encrypt     - Audit Log               |
+------------------+-----------------------------+----------------------+-----------+
                   |                             |                      |
                   v                             v                      v
+--------------------------------+  +-------------------------+  +------------------+
| DATA & QUEUE (Same BLR1 VPS)   |  | PRIVATE OBJECT STORE    |  | EXTERNAL APIS    |
|  PostgreSQL 16 + pg-boss       |  | Cloudflare R2           |  | - MSG91 (SMS)    |
|  - AES-256-GCM + HMAC cols     |  | - Ciphertext ONLY       |  | - Cloud Vision   |
|  - Effective statutory tables  |  | - 5-15m signed access   |  |   (PAN/Bank ONLY)|
|  - Append-only payroll ledger  |  | - Zero egress fees      |  | - Risk-triggered |
+--------------------------------+  +-------------------------+  |   Penny Drop     |
                                                                 +------------------+
```

---

## 4. Onboarding State Machine & Business Rules

### 4.1 Lifecycle States
1. **`DRAFT` / `CONSENT_PENDING`**:
   - Worker logs in via 6-digit SMS OTP (`MSG91`) and records explicit **Hindi/Hinglish DPDP consent** (versioned text, timestamp, purpose scopes, OTP verification reference).
   - **Supervisor-Added Flow**: When a supervisor registers a worker on-site without the worker's own session, the worker starts in `CONSENT_PENDING` and receives a **short-lived SMS OTP consent link** on **their own mobile number**. The worker cannot advance past `CONSENT_PENDING` until they complete OTP verification and accept DPDP consent on their own phone.
   - Worker sets a **4-digit PIN** bound to a long-lived device refresh token (`30 days` sliding) to avoid repeat SMS OTP fees.
2. **`SUBMITTED` (Pending Supervisor Screening)**:
   - Worker submits profile + compressed KYC photos (or selects **Document Reuse** if duplicate check matched an existing verified worker).
   - Duplicate check runs automatically on `phone`, `aadhaar_hmac`, `pan_hmac`, `bank_account_hmac`, and fuzzy `(full_name, dob)` trigram match.
3. **`SENT_BACK` (Max 2 Send-Backs)**:
   - Supervisor inspects physical originals on-site against uploaded images and OCR-extracted fields.
   - Supervisor may send back for correction (`SENT_BACK`) up to a hard limit of **2 times** (`send_back_count <= 2`, enforced by DB `CHECK` constraint and API guard). A 3rd issue must transition to `REJECTED` or escalate to HR review.
4. **`SUPERVISOR_APPROVED` (Pending HR Verification)**:
   - Supervisor confirms physical check passed; application enters HR queue.
5. **`HR_APPROVED` (Ready to Join)**:
   - HR verifies/rejects each document (`aadhaar_masked`, `pan`, `bank_proof`, `photo`), validates IFSC/PAN regex, and sets `expected_joining_date`.
   - HR can also return the file to the supervisor (`SENT_BACK_TO_SUPERVISOR`) or reject (`REJECTED`).
6. **`JOINED` or `NO_SHOW`**:
   - On or after `expected_joining_date`, Supervisor marks the worker `JOINED` or `NO_SHOW`.
   - **NAPS / NATS Apprentice Gate**: If `worker_type IN ('NAPS', 'NATS')`, the API **blocks** `JOINED` transition and **blocks** employee code generation (`422 APPRENTICE_CONTRACT_REQUIRED`) until HR enters a valid government `apprentice_contract_number`.
   - **Employee Code Generation**: Upon transitioning to `JOINED`, PostgreSQL atomically assigns `AMD-<SITE_CODE>-<YYYY>-<XXXX>` (e.g., `AMD-BLR01-2026-0001`) using a per-site-year atomic counter table (`employee_code_sequences`).

```text
  [CONSENT_PENDING] ──(Worker OTP + DPDP Consent)──► [DRAFT] ──(Submit Docs)──► [SUBMITTED]
                                                        ▲                            │
                                                        └──(Supervisor Send-Back <=2)┤
                                                                                     ▼
  [NO_SHOW] ◄──(Supervisor Marks)── [HR_APPROVED] ◄──(HR Verifies Docs)── [SUPERVISOR_APPROVED]
                                          │
                       (Supervisor Marks JOINED;
                        NAPS/NATS blocked unless contract # set)
                                          ▼
                                      [JOINED] ──► Auto-generate AMD-SITE-YYYY-XXXX
```

---

## 5. DPDP Act 2023 & Aadhaar Safety Controls

| Control Layer | Exact Technical Implementation |
| --- | --- |
| **1. Client-Side Canvas Masking** | Before any upload leaves the browser, `AadhaarMaskCanvas` draws opaque black mask rectangles over the **first 8 digits** AND the **QR code** region, flattens the bitmap onto a new `<canvas>`, and exports a compressed ~200 KB JPEG/WebP. Original unmasked image data is discarded from memory and never placed in IndexedDB or `FormData`. |
| **2. Server-Side Aadhaar Rejection Gate** | Aadhaar uploads MUST hit the backend API directly (never direct-to-R2). Before encryption or storage, the server runs **local Tesseract OCR** (never Cloud Vision) on an ephemeral `Buffer` in RAM. It **immediately rejects (`422 AADHAAR_UNMASKED_REJECTED`) and wipes the buffer** if:<br>• Normalized text contains **5 or more consecutive digits** (`\d{5,}`), OR<br>• Any 12-digit sequence passes the **Verhoeff checksum** (`verhoeffValidate(digits12) === true`), OR<br>• A readable QR payload is detected in the image. |
| **3. Sensitive ID Cryptography** | Aadhaar, PAN, and Bank Account numbers are **never stored in plaintext** in PostgreSQL or logs:<br>• `*_encrypted`: **AES-256-GCM** ciphertext (`iv || ciphertext || auth_tag`) using `FIELD_KEK` from out-of-DB environment secrets.<br>• `*_hmac`: **HMAC-SHA256** (`64-char hex`) using `HMAC_PEPPER` (stored strictly outside PostgreSQL) for O(1) exact duplicate detection.<br>• `*_last4` / `*_masked`: Last 4 digits only (`XXXX-XXXX-1234`) for UI display. |
| **4. R2 Envelope Encryption** | Because Cloudflare R2 does not guarantee India-only physical storage pinning, **only ciphertext leaves the VPS**:<br>1. Backend generates a random 256-bit `DEK` per object.<br>2. File bytes are encrypted with `AES-256-GCM(DEK, file_iv)`.<br>3. `DEK` is wrapped with `AES-256-GCM(R2_KEK, dek_iv)` and metadata is stored in PostgreSQL (`worker_documents` / `payroll_slips`).<br>4. Only ciphertext is uploaded to R2. |
| **5. Short-Lived Access (5–15 min)** | Zero public R2 URLs. Document/payslip downloads use a **5–15 minute HMAC-signed single-purpose URL** (`expires_in` configurable `300s–900s`). Backend fetches ciphertext from R2 via a short-lived R2 pre-signed GET, unwraps `DEK` in memory, decrypts, and streams over TLS with `Cache-Control: private, no-store`. |
| **6. Zero PII in Logs** | `pino` redacts `req.headers.authorization`, `*.aadhaar*`, `*.pan*`, `*.bank_account*`, `*.phone*`, `*.otp*`, and raw OCR text. All audit logs reference `worker_id` / `employee_code` and `*_hmac` or `*_last4` only. |
| **7. Purpose-Bound Consent** | Timestamped Hindi/Hinglish consent records versioned legal text and purpose scopes (`ONBOARDING_KYC`, `PAYROLL_STATUTORY`, `FUTURE_JOB_REUSE`). Document reuse across future sites requires explicit reuse confirmation. |

---

## 6. Payroll Engine Specification

### 6.1 Two-Phase Architecture
- **MVP (Source of Truth = HR Uploaded Salary Sheet)**:
  - HR uploads CSV/XLSX sheet -> backend parses into a **dry-run validation & diff preview** (`payroll_sheet_uploads`) before creating/locking any run.
  - **Row-Level Deterministic Validator** checks every row:
    1. **Earnings Sum Check**: `gross_salary == basic + hra + other_earnings + overtime_pay` (tolerance `<= ₹1.00` for integer rounding; exact mismatch flagged/blocked).
    2. **Paid Days Check**: `0 <= paid_days <= month_days` (where `month_days` is exact calendar days of `pay_month`, 28/29/30/31).
    3. **PF (EPF) Effective-Dated Ceiling**:
       - Lookup `statutory_pf_rules` by payroll period end date (`pay_period_end`):
         - `<= 2026-09-16`: Wage ceiling **₹15,000/month** (legacy preserved for historical/backdated runs).
         - `>= 2026-09-17`: Wage ceiling **₹25,000/month**.
       - `pf_wage = min(earned_basic + da, pf_ceiling)` (unless worker `voluntary_pf_above_ceiling = true`).
       - `pf_emp = round(pf_wage * 0.12)` (12%); `pf_er_eps` (8.33% capped at statutory EPS ceiling) + `pf_er_epf` (remainder of 12%).
    4. **ESIC Effective-Dated Rule**:
       - Lookup `statutory_esic_rules` (`threshold = ₹21,000/month`):
       - Applicable when `gross_salary <= ₹21,000/month`.
       - `esic_emp = ceil(gross_salary * 0.0075)` (**0.75% rounded UP** to next rupee).
       - `esic_er = ceil(gross_salary * 0.0325)` (**3.25% rounded UP** to next rupee).
    5. **Professional Tax (PT) Slab**:
       - Lookup `statutory_pt_slabs` by `site.state_code`, `pay_period_end`, `pay_month` (handles Feb/March state adjustments), and `gross_salary`.
    6. **Minimum Wage Gate**:
       - Lookup `minimum_wage_rates` by `site.state_code`, `site.zone`, and `worker.skill_category` effective on `pay_period_end`.
       - Compare prorated daily wage (`gross_salary / paid_days` for `paid_days > 0`) against statutory `daily_rate` (or prorated monthly rate).
       - **Any shortfall blocks publishing** until HR submits an explicit **Minimum Wage Override** with a mandatory reason code & justification logged to `payroll_audit_log`.
- **Phase 2 (Attendance-Driven Automatic Salary Calculation)**:
  - Supervisor records daily/monthly attendance (`PRESENT`, `ABSENT`, `PAID_LEAVE`, `WEEK_OFF`, `HOLIDAY`, `OT_HOURS`) in PWA or bulk CSV.
  - Engine pulls active `worker_wage_structures`, calculates `paid_days` and prorated earnings (`earned_basic = (monthly_basic / month_days) * paid_days`, etc.), and runs the **exact same statutory validator, immutable ledger, and PDFKit slip pipeline**.

### 6.2 Immutable Ledger, Idempotent Publishing & Bank Reconciliation
- **Idempotent Run Publishing**: `payroll_runs` enforces a unique primary run per `(site_id, pay_year, pay_month)` where `run_type = 'PRIMARY'` and `status != 'CANCELLED'`. Publishing requires an `Idempotency-Key` and acquires a row lock (`FOR UPDATE`). Re-publishing an already `PUBLISHED` `run_id` never duplicates ledger rows or PDF jobs.
- **Append-Only Audit Trail**: PostgreSQL triggers (`trg_payroll_items_lock`, `trg_payroll_audit_immutable`) reject any `UPDATE` or `DELETE` on finalized `payroll_items` and all rows in `payroll_audit_log`. Corrections must create a new `ADJUSTMENT` run/item referencing `parent_payroll_item_id`.
- **PDFKit Outputs**: On publish, `pg-boss` queues asynchronous PDFKit jobs to render **Payslips** and **PF Slips** (Hindi/English bilingual labels), envelope-encrypt them, upload ciphertext to R2, and enqueue SMS notification alerts.
- **Bank Reconciliation**: HR uploads bank payout CSV/XLSX -> **dry-run preview** matches rows via `employee_code + bank_account_hmac + net_pay` (and `utr_number`) -> HR confirms commit -> statuses update to `CREDITED`, `PARTLY_CREDITED`, `RETURNED`, or `PENDING`. Failed/returned payouts can trigger a **risk-triggered Bank Penny Drop** before re-attempting payout.

---

## 7. Verified 2026 Cost Sheet (`FX = ₹92.32 / USD`, Dec 17, 2026)

Models assume **15%–20% monthly churn** (~1,200 new onboardings/mo at 6k active; ~2,400/mo at 12k active), aggressive KYC reuse for returning workers, and **long-lived session + 4-digit PIN reuse** (cutting worker login OTPs by ~45%–55% vs naive OTP-every-login).

### 7.1 Monthly Infrastructure & Operating Breakdown

| Line Item | Naive 6k/mo | Optimised 6k/mo | Scaled 12k/mo | Pricing Basis & Notes (`₹92.32/USD`) |
| --- | --- | --- | --- | --- |
| **App + DB + Worker VPS (DO BLR1)** | ~₹2,693 | **₹2,216** | **₹4,431** | 6k: 2 vCPU / 4 GB RAM (`$24/mo × 92.32`); 12k: 4 vCPU / 8 GB RAM (`$48/mo`). PostgreSQL + `pg-boss` + Tesseract co-located. |
| **18% GST on DigitalOcean** | ~₹485 | **₹399** | **₹798** | Mandatory 18% GST on cloud hosting invoice. |
| **~3% Forex Markup** | ~₹95 | **₹78** | **₹157** | ~3% international card FX fee on USD VPS billing. |
| **Domain, DNS & Offsite Backups** | ₹150 | **₹150** | **₹150** | `.in` domain amortized + Cloudflare Free DNS/SSL + encrypted DB backup snapshot. |
| **Cloudflare R2 Storage** | ₹0 | **₹0** | **₹15** | 6k (~8–10 GB) fits in 10 GB free tier; 12k (~18–20 GB) ≈ `$0.15/mo`. **Zero egress fees.** |
| **MSG91 SMS OTPs** | ~₹1,311 *(~4.4k OTPs)* | **₹885–₹1,033** *(3k–3.5k OTPs)* | **₹2,246** *(~7.6k OTPs)* | ~₹0.295/OTP incl. GST/DLT. PIN + long-lived session cuts 6k volume to 3,000–3,500 OTPs/mo. |
| **Google Cloud Vision Fallback** | ~₹138 | **₹0–₹138** | **₹0–₹138** | **PAN/Bank docs ONLY (never Aadhaar)**. First 1,000 units/mo free; 1k–2k fallback calls = `$1.50` (`₹138`). |
| **Paid KYC Penny Drop** | Excluded *(₹8,400 if all)* | **₹0 baseline** *(risk-triggered)* | **₹0 baseline** *(risk-triggered)* | ~₹2–₹4/check triggered **only** on IFSC/bank mismatch, anomaly flag, or returned payout (not per onboarding). |
| **TOTAL MONTHLY COST** | **~₹4,872 / mo** | **₹3,728–₹4,014 / mo** | **₹7,797–₹7,935 / mo** | **Optimised 6k meets `< ₹4,000/mo` target** (`₹0.62–₹0.67/worker`); 12k = `₹0.65–₹0.66/worker`. |

### 7.2 Cost Guardrails
- **Hard Billing Alerts**: Alert ops at **80% monthly OTP/Vision quota** (`2,800` OTPs / `900` Vision units at 6k).
- **Document Reuse First**: Returning workers reuse verified masked Aadhaar/PAN/Bank vault entries instead of re-running OCR/OTP cycles.
- **No Unnecessary Paid KYC**: Supervisor physical verification + Tesseract + regex/checksum catches 95%+ errors at ₹0; paid Penny Drop runs strictly on flagged risk exceptions.

---

## 8. The 7 Mandatory Failure Modes & Mitigations

| # | Failure Mode | Impact | Detection | Concrete Mitigation Strategy |
| --- | --- | --- | --- | --- |
| **1** | **Wrong OCR Extraction (`< 85%` confidence)** | Misspelled name, wrong IFSC, or wrong bank account causing failed payouts. | Tesseract confidence `< 85%`, or PAN/IFSC regex/checksum failure. | For PAN/Bank only (never Aadhaar), fallback to Google Cloud Vision. Highlight `< 85%` fields in **yellow**; require worker confirmation + supervisor visual check against physical ID; 1-click manual edit logged to audit trail. |
| **2** | **Duplicate Workers** | Double onboarding, duplicate PF/UAN, or ghost workers on payroll. | Exact match on `phone`, `aadhaar_hmac`, `pan_hmac`, or `bank_account_hmac`; fuzzy `pg_trgm` match (`similarity >= 0.78`) on `full_name` + `dob`. | **Block new worker creation** on exact match; surface existing profile to HR/Supervisor for **Document Reuse** with fresh DPDP consent. Fuzzy matches flag `DUPLICATE_SUSPECT` for HR clearance. |
| **3** | **Patchy Network / Double Submit (`Idempotency-Key`)** | Worker taps Submit 3× on 2G, creating duplicate records or losing photos. | Duplicate `Idempotency-Key` header in `idempotency_keys` table; payload SHA-256 comparison. | Client stores compressed photos (~200 KB) + form JSON in **IndexedDB offline queue** with a stable UUIDv4 `Idempotency-Key` and retries with exponential backoff. Server replays saved response for identical key+payload (`409` on payload mismatch). |
| **4** | **OCR / SMS / Storage Downtime** | Onboarding stalls mid-flow if Tesseract worker, Cloud Vision, or MSG91 fails. | `/health` probe failures, `pg-boss` retry count `> 3`, or provider 5xx/timeout. | **Graceful degradation**: If OCR fails/times out, skip auto-prefill and route directly to manual worker/supervisor entry. Queue PDF generation and non-critical SMS via `pg-boss` retries. Existing workers log in offline-tolerant/PIN mode without SMS dependency. |
| **5** | **Bad Bank Transfer Sheet** | Row mismatches leave worker payouts stuck in `PENDING`. | CSV/XLSX header/schema validation + account/amount mismatch against locked `payroll_items`. | Mandatory **Dry-Run Preview** (`POST /reconciliation/dry-run`) showing `matched`, `partly_credited`, `returned`, and `unmatched` rows before HR commits any status update. |
| **6** | **Malformed / Changed HR Salary Sheet** | Corrupt Excel columns, altered gross/days, or silent wage drops reach workers. | Strict schema parser + row-level statutory checks + **Diff Preview** vs active roster & prior month (`> 30%` variance). | Dry-run upload (`POST /payroll/sheets/dry-run`) validates `gross == sum(earnings)`, `paid_days <= month_days`, PF/ESIC/PT/Minimum Wage, and surfaces missing/variance rows before HR can create or publish a run. |
| **7** | **Double-Publishing a Payroll Run** | Duplicate ledger entries, double bank payouts, duplicate payslip SMS blasts. | Duplicate `Idempotency-Key`, unique partial index on `(site_id, pay_year, pay_month)` primary run, and `status = 'PUBLISHED'`. | Acquire PostgreSQL row lock (`FOR UPDATE`) on `payroll_runs`. If `run_id` is already `PUBLISHED`, return existing run metadata idempotently (on matching key) or reject with `409 PAYROLL_RUN_ALREADY_PUBLISHED` without mutating ledger or queuing duplicate PDFKit jobs. |

---

## 9. 10-Week Phased Build Plan & Exit Criteria

| Phase | Timeline | Deliverables | Exit Criteria |
| --- | --- | --- | --- |
| **Phase 1: Core Onboarding & Safety** | Weeks 1–3 | OTP + 4-digit PIN + Hindi/Hinglish DPDP consent (incl. supervisor consent link), IndexedDB offline queue, client canvas Aadhaar mask + server Tesseract rejection gate, R2 envelope encryption, Supervisor (`<=2` send-backs), HR verify + NAPS/NATS gate, `AMD-SITE-YYYY-XXXX` generator. | 50 synthetic onboardings end-to-end with **zero unmasked Aadhaar leaks** and zero duplicate records. |
| **Phase 2: Payroll Engine & Slips** | Weeks 4–6 | Effective-dated PF (`₹25k`/`₹15k`), ESIC (`₹21k`, `0.75%`/`3.25%` ceil), PT & Min Wage tables; MVP HR sheet dry-run/diff validator; Phase 2 attendance model; immutable append-only ledger; PDFKit payslip & PF slip generator. | Engine & validator outputs match HR reference sheets across 3 dummy sites with **zero variance**. |
| **Phase 3: Reconciliation & OCR Assist** | Weeks 7–8 | Bank transfer CSV/XLSX dry-run + commit (`CREDITED`/`PARTLY_CREDITED`/`RETURNED`/`PENDING`), Tesseract + Cloud Vision fallback (PAN/bank only), risk-triggered penny drop hook. | 95%+ valid bank rows auto-reconcile; bad sheets caught in dry-run. |
| **Phase 4: Scale Test & Hardening** | Weeks 9–10 | Load test at **12,000 synthetic workers**, backup/restore drill on DO BLR1 VPS + R2, throttled 2G/3G low-end Android PWA QA, supervisor Hindi quick-guide. | Sub-2s API p95 latency at 12k scale; verified backup restore; zero PII in logs. |
