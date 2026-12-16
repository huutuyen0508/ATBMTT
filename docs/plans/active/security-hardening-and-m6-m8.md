# Execution Plan: Security Hardening & M6–M8 Completion

Date: 2026-12-13

## Status

Active

## Outcome

Harden the ATBMTT exam platform end-to-end (Backend, PostgreSQL, Caddy/Docker, Next.js BFF, Flutter Android) while staying strictly aligned with `docs/product/PRD-Thi-trac-nghiem.docx` (MVP + M6–M8) and preserving the existing UI visual design. Every security control is backed by automated executable proof (`pytest` against real PostgreSQL 17, Playwright E2E, `flutter test`, HTTPS acceptance & Red-Team/Blue-Team demo scenarios, and CI).

## Context

- Product & PRD authority: [PRODUCT.md](../../../PRODUCT.md), [PRD-Thi-trac-nghiem.docx](../../product/PRD-Thi-trac-nghiem.docx)
- Integration contract: [API_CONTRACT.md](../../API_CONTRACT.md)
- UI behavior contract: [UI_ARCHITECTURE.md](../../UI_ARCHITECTURE.md)
- Active MVP plan: [mvp-thi-trac-nghiem.md](mvp-thi-trac-nghiem.md)

## Scope

In scope:

- Phase 1: Contract & policy updates (`API_CONTRACT.md`, `PRODUCT.md`, `UI_ARCHITECTURE.md`).
- Phase 2: Backend & PostgreSQL security core — dual-locking `(student_id, exam_id)` + `max_attempts`, `Ed25519` (`EdDSA`) JWT + key separation + Refresh Token Rotation with Reuse Detection + server-side logout/revocation, anti-replay nonces (`M6`), PostgreSQL 3-tier rate limiting + trusted proxy + per-session quotas, `privacy_notice_accepted_at` (`FR-02`), tamper-evident HMAC hash-chain `audit_logs`, GDPR Art. 5/17 retention & student erasure (`M7`), pluggable Play Integrity verifier (`M6`), and advisory M7–M8 analytics (`analytics.py`).
- Phase 3: Infrastructure & Web BFF hardening — Caddy security headers + 1MB body limit, non-root `api` container + isolated `db-internal` network, Next.js `Ed25519` public-key JWT verification + automatic `__Host-` access/refresh cookie rotation + server-side logout + `max_attempts` field, Streamlit CSV formula sanitization.
- Phase 4: Android hardening (`M6`) — single-flight refresh, encrypted local queue for `pending` and `events`, `network_security_config.xml`, SPKI SHA-256 certificate pinning with backup pin, expanded root/tamper signals, release signing + R8 obfuscation.
- Phase 5: CI workflow (`.github/workflows/ci.yml`), expanded HTTPS acceptance tests, Red-Team/Blue-Team security demo script, and synchronized architecture/README docs.

Out of scope:

- UI visual redesign of Android screens or Next.js dashboard pages.
- Paid Google Play Console setup (Play Integrity uses pluggable `disabled`/`mock`/`google` architecture).
- iOS client (`M9`).

## Approach

Execute sequentially from contract → Backend/DB core + PostgreSQL security tests → Docker/Caddy/Web BFF + Playwright tests → Android hardening + Flutter tests → CI + HTTPS acceptance + Red-Team demo script. Validate every phase with real executable commands before moving to the next.

## Risks And Recovery

- `Ed25519` JWT requires `cryptography` in Python `.venv` and container image; provide a deterministic `backend/keygen.py` helper and clean fallback instructions in `.env.example` and `README.md`.
- Schema migrations on an existing local Docker Postgres volume (`postgres-data`): write idempotent `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` statements in `backend/schema.sql` so existing demo DBs upgrade cleanly without losing data, and document clean reset via `docker compose down -v` if needed.
- Keep `R01–R04` warning thresholds strictly unchanged to preserve `AC-05` compatibility.

## Progress

- [x] Phase 1: Update `API_CONTRACT.md`, `PRODUCT.md`, `UI_ARCHITECTURE.md` and create this active plan.
- [x] Phase 2: Implement Backend & PostgreSQL security core and pass `ruff` + `pytest` (`test_security.py`, `test_expiry.py`, `test_rules.py` — 19/19 passed on PostgreSQL 17).
- [x] Phase 3: Harden Docker/Caddy and upgrade Next.js BFF + Streamlit CSV safety; verify with `npm test` (3/3), `tsc --noEmit`, `npm run build`, Playwright E2E (3/3 with Ed25519 signature verification), `pytest dashboard` (5/5), and `docker compose config`.
- [x] Phase 4: Harden Android app (single-flight refresh, Keystore encrypted queue, SHA-256 certificate pinning + backup pin, `network_security_config.xml`, expanded root/tamper checks, release signing + R8); verify with `flutter analyze` (0 issues) and `flutter test` (6/6 passed).
- [x] Phase 5: Add GitHub Actions CI, expand HTTPS acceptance + Red-Team/Blue-Team demo script, rebuild hardened Docker Compose stack, and run live HTTPS verification.

## Decisions

- 2026-12-13: Use `Ed25519` (`EdDSA`) for JWT signing and separate `DEVICE_HMAC_SECRET` / `AUDIT_HMAC_SECRET` so Next.js BFF verifies JWT signatures using only the public key.
- 2026-12-13: Store 3-tier login rate-limit state and tamper-evident HMAC hash-chain audit logs in PostgreSQL 17 (no Redis) to preserve ACID integrity and minimal attack surface.
- 2026-12-13: Implement Play Integrity (`M6`) as a pluggable verifier (`PLAY_INTEGRITY_MODE=disabled|mock|google`), defaulting to `disabled` in local demo without paid Google Play Console credentials.
- 2026-12-13: Preserve the existing Android (`exam_ui.dart`) and Next.js dashboard visual layouts.

## Validation

- Focused proof: `ruff check backend dashboard tests`, `pytest backend dashboard -v` (with `BACKEND_TEST_DATABASE_URL` running real PostgreSQL 17), `npm test` + `npm run build` + `npm run test:e2e`, `flutter analyze` + `flutter test`.
- Integration or end-to-end proof: `docker compose up --build -d` + `tests/test_acceptance.py` + `tests/demo_security_scenarios.py` over HTTPS.
- Repository-required checks: Zero regressions across existing tests, clean static analysis, updated docs.

## Result

Phases 1–5 implemented and verified on 2026-12-13:
- `ruff check backend dashboard tests`: All checks passed.
- `pytest backend dashboard -v` against real PostgreSQL 17: **19/19 passed (0 skipped)**, covering Ed25519 JWT key separation, Refresh Token Rotation + Reuse Detection, server-side logout revocation, dual-locking + `max_attempts`, 3-tier DB rate limiting + anti-XFF spoofing, anti-replay nonces, per-session quotas, pluggable Play Integrity, tamper-evident HMAC audit hash-chain, GDPR 14/30-day retention & student erasure, M7–M8 analytics, and legacy Streamlit CSV formula sanitization.
- Next.js BFF (`web/`): `npm test` (3/3), `tsc --noEmit` (0 errors), `npm run build` (clean), and Playwright E2E (3/3 with real Ed25519 public-key verification, `__Host-` access/refresh cookies, and `max_attempts`).
- Android Mobile (`mobile/`): `flutter analyze --no-pub` (0 issues), `flutter test --no-pub` (6/6 passed, including FIPS 180-4 SHA-256 certificate pinning primary/backup/mismatch and encrypted Keystore queue serialization).
- Hardened Docker Compose (`db`, `api` running as non-root `uid=10001(appuser)`, `gateway`, `web` running as `uid=1000(node)`, isolated `db-internal` network): live HTTPS acceptance suite `tests/test_acceptance.py` (**4/4 OK in 5.8s**), live Red-Team vs Blue-Team demo `tests/demo_security_scenarios.py` (7/7 checks verified, audit hash-chain intact), and `docker compose exec api python -m backend.retention` passed.

Round 2 Defense-in-Depth Upgrades (2026-12-13 evening):
- Backend & DB: `STRICT_KEY_SEPARATION=1` (with dedicated `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY`, `DEVICE_HMAC_SECRET`, `AUDIT_HMAC_SECRET`, `POSTGRES_APP_PASSWORD` populated in `.env`), Device-Bound JWT (`dvk` enforced with `403 device_mismatch`), Ed25519 Signed Score Receipts (`POST /api/v1/receipts/verify`), PostgreSQL least-privilege role `quiz_app` with append-only `audit_logs` (`SELECT`/`INSERT` only; admin `DATABASE_URL` unset before `uvicorn` exec), password policy & `POST /api/v1/auth/change-password`, student creation/locking, emergency session revocation (`POST /api/v1/sessions/{id}/revoke`), and `backend/cert_pin.py`.
- Container & Network: internal PostgreSQL TLS (`ssl=on` + `sslmode=require`), `read_only: true` + `tmpfs: [/tmp]` + resource limits (`mem_limit`, `cpus`, `pids_limit`) on `api` and `web`, `REQUIRE_ANTI_REPLAY=1`.
- Web BFF (`web/`): Added `/security` console (Audit Hash-Chain verification, M7–M8 analytics, GDPR Art. 17 retention & erasure) and emergency session revocation in `/results`; verified with `npm test` (3/3), `tsc --noEmit` (0 errors), `npm run build`, and Playwright E2E (**4/4 passed**).
- Android (`mobile/`): Device-bound login (`device_id`), anti-replay headers on session open, Frida/Xposed anti-tamper detection in `MainActivity.kt`; verified with `flutter analyze` (0 issues) and `flutter test` (6/6 passed).
- SAST & SCA: Fixed 2 Medium Bandit findings (`B608` static SQL queries, `B310` strict `HTTPSConnection`) → **Bandit 0 Medium / 0 High** across 2,766 LOC; upgraded `cryptography>=50.0.0,<51` (`50.0.2`) after `pip-audit` detected 7 CVEs in `46.0.7` → **`pip-audit`: No known vulnerabilities found**.
- Live Docker Compose + Security Scans (2026-12-13):
  - `pytest backend dashboard -v` against real PostgreSQL 17: **23/23 passed (0 skipped)**, including `test_postgres_least_privilege_enforces_append_only_audit_logs`, `test_device_bound_token_signed_receipt_and_session_revocation`, and `test_account_lifecycle_password_policy_and_locking`.
  - Hardened 4-container Compose stack verified live: PostgreSQL `ssl = on`, `pg_stat_ssl` confirmed `quiz_app` connected with `ssl = t`, `api` running as `uid=10001(appuser)` with `Read-only file system`, `web` verifying `Ed25519` `JWT_PUBLIC_KEY` live (`WEB_LOGIN: 200`, `WEB_AUDIT_VERIFY: valid=true`, `WEB_SECURITY_PAGE: 200`).
  - Live HTTPS acceptance `tests/test_acceptance.py`: **4/4 OK (5.78s)** with `REQUIRE_ANTI_REPLAY=1` & `STRICT_KEY_SEPARATION=1`; `tests/demo_security_scenarios.py`: **9/9 live security checks passed** (`audit_logs` hash-chain `valid=True`, 59 entries); `python -m backend.cert_pin localhost:8443 ./demo-root.crt` extracted live leaf & SPKI SHA-256 pins.
  - OWASP ZAP DAST baseline scan against `web`: after adding Defense-in-Depth headers directly in `web/next.config.ts`, achieved **0 FAIL / 61 PASS** (Anti-clickjacking, X-Content-Type-Options, CSP, Permissions-Policy all PASS).
  - Android Release APK (`mobile/build/app/outputs/flutter-apk/app-release.apk`, 47.5MB) built with R8 obfuscation (`isMinifyEnabled=true`, `isShrinkResources=true`), `minSdk=29`, `network_security_config.xml` (`cleartextTrafficPermitted="false"`), embedded SHA-256 certificate pin, and signed with a dedicated 4096-bit RSA PKCS12 release keystore (`CN=ATBMTT Exam Release`, stored outside repo; `mobile/android/key.properties` gitignored).
  - MobSF Static Security Scan (`AC-06`):
    - Baseline scan (`hash: 3da5bb6bab6bad4add9bf99624f11e35`): **74/100** (High: 1 `minSdk=24`, Warning: 3 including `network` trust-system-certs, Secure: 3).
    - Remediated (`minSdk = maxOf(flutter.minSdkVersion, 29)` in `mobile/android/app/build.gradle.kts` and simplified `<base-config cleartextTrafficPermitted="false" />` in `network_security_config.xml`), rebuilt and re-scanned (`hash: 58eeacf5870b667579a3f134835e6382`, evidence saved at `docs/reports/evidence/mobsf-release-summary.json`): **89/100 — 0 High, 0 Critical, 0 Hotspot, 0 Storage/Network/Auth warnings** (only 2 upstream AndroidX/Flutter R8 framework warnings: `androidx.profileinstaller.ProfileInstallReceiver` protected by `android.permission.DUMP` and framework `Random`), **3 Secure** (`disallow clear text traffic`, `root detection capabilities`, `no privacy trackers`).

Round 3 Teacher Dashboard & Demo Analytics Upgrades (2026-12-14):
- Secure Zero-Dependency Office Import (`web/lib/office.ts`, `/api/dashboard/import-questions`, `/api/dashboard/templates/{docx|xlsx}`): supports Word (`.docx` with `*A.`, `Đáp án: B`, Word underline/red formatting, and Word tables) and Excel (`.xlsx`) with 4 upload security layers (ZIP magic bytes, Macro `.docm`/`.xlsm`/`vbaProject.bin` rejection, Zip Bomb ≤1MB/≤2MB `maxOutputLength` & Path Traversal guard, and XXE `<!DOCTYPE`/`<!ENTITY` rejection).
- Teacher Web UX (`web/`): upgraded `/exams/new` with Word/Excel upload + template downloads + inline question authoring/editing; added `/exams` (exam listing, teacher-only answer-key inspection via `GET /exams/{id}/manage`, reassignment via `PUT /exams/{id}/assignments`, and delete protection `409 exam_has_sessions` via `DELETE /exams/{id}`); added `/students` (create student with strong password policy & 1-click lock/unlock revoking active tokens).
- Optional Rich Demo Analytics Seeder (`backend/seed_demo_analytics.py`): standalone idempotent CLI seeding 3 ATBMTT exams, 16 students (`sv01..sv16`, `sv16` locked), and 15 simulated sessions (`sv01`/`sv02` collusion similarity, `sv03` timing Z-score, `sv04` 0-bit Shannon entropy, `sv05` R03 background leaves).
- Verification (2026-12-14):
  - `web`: `npm test` **6/6 PASS**, `tsc --noEmit` **0 errors**, `npm run build` OK, Playwright E2E **5/5 PASS (6.5s)**.
  - `backend` + `dashboard`: `ruff check` OK, `bandit -ll` **0 Medium / 0 High**, PostgreSQL 17 `pytest backend dashboard -v` **25/25 PASS (0 skipped)**.
  - `mobile`: `flutter test --no-pub` **All tests passed** (including teammate `38aa8bf` Play Integrity & pin config tests).
  - Live Docker Compose (`db`, `api`, `gateway`, `web`): `tests/test_acceptance.py` **4/4 OK (5.89s)**, `tests/demo_security_scenarios.py` **9/9 PASS** (`audit_logs` chain `valid=True`, 121 entries), live HTTPS `https://localhost:8501` probe verified `routes=5/5`, `.docx` (3 questions), `.xlsx` (2 questions), `.docm` Macro blocked (`422`), `18` student accounts (`locked=['sv16']`), and live M7–M8 analytics (`similar_pairs=1`, `zscores=12`, `low_entropy=['sv04']`).

Round 4 Exam Lifecycle & Unified Teacher Dashboard Polish (2026-12-14):
- Backend & DB: added `exams.status` (`draft | published | closed`, default `'published'`) and server-authoritative schedule columns `exams.opens_at` / `exams.closes_at` in `backend/schema.sql`, `PATCH /api/v1/exams/{id}/status` (teacher-only, anti-replay, audit-logged, supports manual publish/close and schedule updates, blocks reverting to `draft` after sessions exist), hid `draft`/`scheduled` exams from student `GET /exams` & `GET /exams/{id}` (`404`), and blocked new sessions outside the open window with `403 exam_not_open` while preserving resume for active sessions.
- Web UI/UX: added global floating `ToastProvider` (top-right, dismissable), unified `.page-heading` white card banner & 18px vertical spacing across all 5 teacher screens, removed redundant Refresh buttons on `/exams` and `/students`, fixed single-line action buttons & sticky headers, updated `/results` so session detail stays collapsed by default until clicked with a matching `Đóng` button, added progressive-disclosure automatic open/close scheduling (`UTC+7`) on `/exams/new` and inside `/exams` detail panel (0 extra buttons added to table), added `Phát đề` / `Đóng đề` / `Giám sát` (`/results?exam=<id>`) controls, and displayed `question_timing_zscores` on `/security`.
- Docs synchronized: `docs/API_CONTRACT.md`, `docs/UI_ARCHITECTURE.md`, `PRODUCT.md`.
- Verification: `ruff` + `bandit -ll` (0 Medium/High), PostgreSQL 17 `pytest backend dashboard -v` (**27/27 PASS, 0 skipped**), `web` `npm test` (**6/6 PASS**), `tsc --noEmit` (0 errors), `next build`, Playwright E2E (**5/5 PASS**, including 390px mobile zero-overflow, collapsed-by-default `/results` detail + Close button, and draft→publish→close flow), and live Docker Compose HTTPS verification.

Round 5 Final Security Polish & Live Verification (2026-12-15):
- Web `/security` & BFF: Fixed `question_timing_zscores` field mismatch (`fast_outliers` vs `outliers`) in `web/app/(teacher)/security/security-screen.tsx` and added `fast_outliers` coverage to `web/tests/fixture-server.mjs` + `web/tests/dashboard.spec.ts`; added Ed25519 Signed Score Receipt verification proxy (`POST /api/dashboard/receipts/verify`) and teacher verification form on `/security` (detects both authentic and tampered receipts).
- Mobile Android (`mobile/`):
  - Displayed Ed25519 Signed Score Receipt card (`answers_sha256`, truncated `Ed25519` signature, and one-click JSON clipboard copy) on the exam result screen (`mobile/lib/exam_ui.dart`) with widget test coverage (`mobile/test/widget_test.dart`).
  - Upgraded Certificate Pinning (`mobile/lib/api.dart`) to enforce SHA-256 leaf pinning **during the TLS handshake** via `SecurityContext(withTrustedRoots: false)` + `badCertificateCallback` (verifying host, certificate validity window, and SHA-256 pin before any HTTP headers/credentials leave the client, eliminating first-request credential leakage against rogue CAs), backed by a live `HttpServer.bindSecure` test in `mobile/test/pin_config_test.dart` proving `0` HTTP requests reach a mismatched-pin server while primary and backup pins succeed.
- Live Verification (2026-12-15):
  - Backend & Dashboard: `ruff check` OK, `bandit -ll` **0 Medium / 0 High**, PostgreSQL 17 `pytest backend dashboard -v` **27/27 PASS (0 skipped, 27.02s)**.
  - Web Dashboard: `npm test` **6/6 PASS**, `tsc --noEmit` **0 errors**, `npm run build` OK, Playwright E2E **5/5 PASS (14.0s)** (including `fast_outliers` Z-score table and authentic/tampered Ed25519 receipt verification).
  - Mobile Flutter: `flutter analyze --no-pub` **0 issues (7.8s)**, `flutter test --no-pub` **10/10 PASS** (1 env-gated skip).
  - Live Docker Compose (`db`, `api`, `gateway`, `web`): `tests/test_acceptance.py` **4/4 OK (5.78s)**, `tests/demo_security_scenarios.py` **9/9 PASS** (`audit_logs` hash-chain `valid=True`, 225 entries), live HTTPS probe on `https://localhost:8501/security` confirmed HTTP 200, receipt verification UI present, `atbmtt-mat-ma-hoc` analytics returning `12` Z-score questions with `fast_outliers`, and `POST /api/dashboard/receipts/verify` returning `{"valid": true}` for an authentic Ed25519 receipt and `{"valid": false}` for a tampered score.

Remaining manual sign-off task (Android Emulator / physical Android phone):
- Capture visual sign-off screenshots on Android Emulator (`Pixel_7`) or a physical Android phone for `AC-02` (`FLAG_SECURE` via `dumpsys window` / OS screenshot block), `AC-03` (offline queue sync), and `AC-04` (background/split-screen warning event).
