# Đánh giá tổng quan dự án ATBMTT

**Ngày cập nhật:** 15/12/2026 (đối chiếu trực tiếp mã nguồn, hạ tầng Docker Compose và kết quả kiểm chứng sống mới nhất).

Sau khi hoàn thiện toàn bộ các vòng nâng cấp bảo mật (MVP + M6–M8 + Round 2–5), dự án **đã hoàn thiện khoảng 93–95% theo phạm vi đồ án cuối kỳ môn An toàn và bảo mật thông tin**, vượt mức yêu cầu tối thiểu của MVP về cả chiều sâu mật mã học, phòng thủ nhiều lớp (Defense-in-Depth), *Privacy by Design* lẫn nghiệp vụ quản trị ca thi của giảng viên.

---

## 1. Tổng quan tiến độ các phân hệ

| Phân hệ | Tiến độ ước tính | Đánh giá |
|---|---:|---|
| Kiến trúc hệ thống & Cô lập hạ tầng | 95% | 🟢 Tốt |
| Backend FastAPI & Nghiệp vụ thi | 98% | 🟢 Rất tốt |
| Database PostgreSQL 17 & Least Privilege | 98% | 🟢 Rất tốt |
| Ứng dụng Android (Flutter + Kotlin) | 92% | 🟢 Tốt *(còn chốt ảnh nghiệm thu thiết bị/emulator)* |
| Website giảng viên (Next.js BFF) | 96% | 🟢 Rất tốt |
| Xác thực, Phân quyền & Quản lý phiên | 98% | 🟢 Rất tốt |
| Bảo mật dữ liệu, Chữ ký số & Audit Chain | 98% | 🟢 Xuất sắc |
| Phòng chống gian lận & Phân tích M7–M8 | 92% | 🟢 Tốt |
| Quyền riêng tư (*Privacy by Design* / GDPR) | 95% | 🟢 Rất tốt |
| Kiểm thử tự động, SAST/DAST/MobSF & CI | 95% | 🟢 Rất tốt |
| Tài liệu kỹ thuật & Báo cáo | 90% | 🟢 Đã đồng bộ mã nguồn mới nhất |

---

## 2. Kiến trúc hệ thống hiện tại

```mermaid
flowchart LR
    Student["Thí sinh"] --> Android["App Flutter Android\n(FLAG_SECURE, Keystore Queue,\nTLS Handshake Pinning, Ed25519 Receipt)"]
    Teacher["Giảng viên"] --> Web["Next.js BFF Dashboard\n(__Host Cookies, Ed25519 Verify,\nOffice 4-Layer Guard, Receipt Verifier)"]
    Android -->|"HTTPS :8443"| Gateway["Caddy 2 Gateway\n(HSTS, CSP, nosniff, 1MB Limit)"]
    Web -->|"HTTPS nội bộ"| Gateway
    Gateway -->|"HTTP nội bộ :8000"| API["FastAPI Backend (non-root, read-only)\n(EdDSA JWT, Refresh Rotation, Dual-Lock,\nAnti-Replay, Audit Chain, M7-M8 Analytics)"]
    API -->|"PostgreSQL TLS (ssl=on)\nRole quiz_app (db-internal)"| DB[("PostgreSQL 17\n13 bảng + Partial Unique Indexes")]
```

### Công nghệ & công cụ bảo mật sử dụng

| Thành phần | Công nghệ / Chuẩn áp dụng |
|---|---|
| Ứng dụng thí sinh | Flutter, Dart, Kotlin Native (`MainActivity.kt`), Android Keystore (`flutter_secure_storage`), R8 Obfuscation |
| Website giảng viên | Next.js 16 (App Router + BFF), TypeScript, Zero-Dependency `.docx`/`.xlsx` parser |
| Backend API | Python 3.12, FastAPI, `psycopg_pool`, `PyJWT` (`EdDSA`), `cryptography` 50.x |
| Cơ sở dữ liệu | PostgreSQL 17 (mạng `db-internal: internal: true`, TLS `ssl=on`, role ít đặc quyền `quiz_app`) |
| Reverse Proxy / TLS | Caddy 2 (`tls internal`, Security Headers, giới hạn body `1MB`) |
| Triển khai & CI | Docker Compose (non-root, `read_only`, `cap_drop: ALL`, `pids_limit`), GitHub Actions |
| Kiểm thử & Quét bảo mật | Pytest (PostgreSQL 17), Playwright E2E, Flutter Test (gồm live TLS server test), Ruff, Bandit, pip-audit, OWASP ZAP, MobSF |

---

## 3. Những chức năng đã hoàn thành

### 3.1. Ứng dụng Android dành cho thí sinh (`mobile/`)

| Nhóm | Chức năng | Trạng thái |
|---|---|---|
| **Nghiệp vụ thi** | Đăng nhập, lưu phiên bảo mật, tự động refresh single-flight, xem danh sách đề được giao (ẩn đề nháp/chưa mở), xác nhận thông báo quyền riêng tư, làm bài với biến thể xáo trộn, đồng hồ theo giờ máy chủ, lưu hàng đợi offline trong Keystore mã hóa, tiếp tục phiên, nộp bài/hết giờ, xem kết quả | ✅ Hoàn thiện |
| **Biên lai ký số** | Hiển thị thẻ **Biên lai điểm ký số (`Ed25519`)** gồm `answers_sha256`, chữ ký số rút gọn và nút **Sao chép biên lai JSON** để đối chiếu chống chối bỏ | ✅ Hoàn thiện |
| **Bảo mật Android** | `FLAG_SECURE` chống chụp/quay màn hình, phát hiện chuyển nền (`R03`), phát hiện Root/Tamper (`su`, Magisk, Frida, Xposed, `/proc/self/maps`, `test-keys`, debugger), định danh thiết bị giả danh 2 lớp (`SHA-256` + `HMAC`), `allowBackup=false`, chặn HTTP cleartext (`network_security_config.xml`), **TLS Handshake Certificate Pinning** (chặn trước khi gửi byte HTTP đầu tiên, hỗ trợ backup pin), Play Integrity pluggable (`disabled`/`mock`/`google`), R8 Obfuscation + `minSdk=29` | ✅ Hoàn thiện *(Play Integrity ở chế độ demo/mock; cần chốt ảnh nghiệm thu trên Emulator/máy Android thật)* |

### 3.2. Website giảng viên (`web/` — Next.js BFF)

| Phân hệ trên Web | Chức năng đã hoàn thành | Trạng thái |
|---|---|---|
| **Quản lý & Tạo đề (`/exams`, `/exams/new`)** | Tạo đề trực tiếp bằng trình soạn câu hỏi, nhập đề từ **Word (`.docx`)**, **Excel (`.xlsx`)**, CSV, JSON hoặc dán văn bản; tải file mẫu `.docx`/`.xlsx`; cấu hình thời lượng, `max_attempts`, vòng đời đề `Bản nháp → Chờ mở (lập lịch opens_at/closes_at) → Đang mở thi → Đã đóng`; phân công thí sinh; xem đáp án đúng (chỉ giảng viên); sửa/xóa đề (tự khóa `409 exam_has_sessions` khi đã có phiên thi) | ✅ Hoàn thiện |
| **Quản lý thí sinh (`/students`)** | Xem danh sách tài khoản thí sinh & số phiên, tạo tài khoản mới (ép chính sách mật khẩu mạnh ≥ 10 ký tự có chữ & số), **Khóa/Mở khóa tài khoản** 1 chạm (khóa lập tức tăng `token_version` & thu hồi toàn bộ JWT/Refresh Token), xóa tài khoản chưa có phiên (khóa xóa nếu đã có phiên thi) | ✅ Hoàn thiện |
| **Kết quả & Giám sát (`/results`)** | Tự làm mới mỗi 5 giây, phân biệt `Đang thi` / `Đã nộp` / `Hết giờ` / `Đã thu hồi`, lọc cảnh báo `R01–R04`, xem lý do/giá trị quan sát/ngưỡng, **Thu hồi phiên khẩn cấp** kèm lý do, xuất bảng điểm CSV an toàn (chống CSV Formula Injection) | ✅ Hoàn thiện |
| **Trung tâm Bảo mật (`/security`)** | Xác minh chuỗi băm **Audit Log HMAC-SHA256**, xem nhật ký bảo mật gần đây, phân tích thống kê M7–M8 (**Tương đồng đáp án**, **Z-score thời gian `fast_outliers`**, **Shannon Entropy**), **Xác minh biên lai điểm ký số `Ed25519`**, chạy dọn dữ liệu quá hạn (14/30 ngày — GDPR Điều 5) và xóa dữ liệu thí sinh theo yêu cầu (GDPR Điều 17) | ✅ Hoàn thiện |

### 3.3. Backend FastAPI & PostgreSQL 17 (`backend/`)
- **13 bảng dữ liệu** (`accounts`, `exams`, `exam_access`, `sessions`, `answers`, `answer_receipts`, `events`, `refresh_tokens`, `revoked_tokens`, `login_attempts`, `request_nonces`, `audit_logs`) kèm Partial Unique Index khóa kép `(student_id, exam_id)` và `device_key`.
- **Bộ dữ liệu demo nâng cao (`backend/seed_demo_analytics.py`):** 3 đề thi ATBMTT, 16 tài khoản thí sinh (`sv01..sv16`, `sv16` bị khóa) và 15 phiên thi mô phỏng đầy đủ các mẫu bất thường (cặp thông đồng `sv01`/`sv02`, trả lời siêu nhanh `sv03`, entropy 0 bit `sv04`, chuyển nền `sv05`).

---

## 4. Đánh giá chuyên sâu về An toàn và bảo mật thông tin

### 4.1. Đối chiếu theo mô hình CIA Triad & Privacy by Design

| Trụ cột | Các giải pháp cốt lõi đã triển khai | Đánh giá |
|---|---|---|
| **Confidentiality (Bí mật)** | TLS toàn trình (Client ↔ Caddy ↔ Next.js ↔ FastAPI ↔ PostgreSQL `ssl=on`), `scrypt` + salt + chống Timing Enumeration, đáp án đúng chỉ ở server, Android `FLAG_SECURE` + Keystore + `allowBackup=false`, cookie `__Host-` `HttpOnly`/`Secure`, ẩn đề `draft`/`scheduled` (`404`), redact bí mật trong log | 🟢 Rất tốt (9.5/10) |
| **Integrity (Toàn vẹn & Chống chối bỏ)** | JWT `Ed25519` (`EdDSA`) + `STRICT_KEY_SEPARATION`, **Biên lai điểm ký số `Ed25519`** (có UI copy trên Mobile & xác minh trên Web), **Audit Log HMAC-SHA256 Hash-Chain** + role PostgreSQL `quiz_app` append-only (cấm `UPDATE`/`DELETE`), Anti-Replay Nonce + Timestamp ±120s, Idempotency `mutation_id`/`event_id`, khóa sửa/xóa đề & sinh viên khi đã có phiên, phòng thủ 4 lớp tệp Office (Magic Bytes, chặn VBA Macro, Zip Bomb/Path Traversal, XXE) | 🟢 Xuất sắc (9.5/10) |
| **Availability (Sẵn sàng)** | Rate Limiting 3 tầng trên PostgreSQL + `TRUSTED_PROXIES` chống giả mạo `X-Forwarded-For`, giới hạn body `1MB`, quota đáp án (500) & sự kiện (100)/phiên, hàng đợi offline Keystore, giới hạn CPU/RAM/PIDs container | 🟢 Khá tốt (8.5/10) |
| **Privacy by Design** | Chỉ xin 1 quyền Android duy nhất (`INTERNET`), không camera/micro/sinh trắc, giả danh thiết bị 2 lớp (`SHA-256` + `HMAC-SHA256`), bắt buộc xác nhận Privacy Notice theo phiên bản, tự động dọn 14/30 ngày (GDPR Điều 5) và xóa theo `student_id` (GDPR Điều 17), cảnh báo không tự động trừ điểm | 🟢 Xuất sắc (9.5/10) |

---

## 5. Kết quả kiểm thử & đánh giá bảo mật (Cập nhật 15/12/2026)

| Hạng mục kiểm chứng | Công cụ / Lệnh | Kết quả mới nhất |
|---|---|---|
| Backend & Dashboard Lint | `ruff check backend dashboard tests` | ✅ **All checks passed** |
| SAST Python | `bandit -r backend dashboard -ll` | ✅ **0 Medium, 0 High** |
| SCA Dependencies | `pip-audit -r backend/requirements.txt` | ✅ **0 lỗ hổng đã biết** (sau nâng `cryptography` 50.x) |
| Backend + Dashboard Integration | `pytest backend dashboard -v` (PostgreSQL 17 thật) | ✅ **27/27 PASS (0 skipped)** |
| Web Unit & Security Office Tests | `npm test` + `tsc --noEmit` + `npm run build` | ✅ **6/6 PASS, 0 lỗi TS, Build OK** |
| Web E2E (TLS + Ed25519 + Office + Z-score + Receipt) | `npm run test:e2e` (Playwright) | ✅ **5/5 PASS (14.0s)** |
| Mobile Static Analysis | `flutter analyze --no-pub` | ✅ **No issues found! (0 issues)** |
| Mobile Unit, Widget & Live TLS Pinning Test | `flutter test --no-pub` | ✅ **10/10 PASS** (chứng minh sai pin = `0` request HTTP tới server giả; kiểm chứng copy biên lai `Ed25519`) |
| Live HTTPS Acceptance (Docker Compose) | `tests/test_acceptance.py` | ✅ **4/4 OK (5.78s)** |
| Live Red-Team vs Blue-Team Demo | `tests/demo_security_scenarios.py` | ✅ **9/9 PASS** (`audit_logs` chain `valid=True`, 225 entries) |
| Live Web `/security` & Receipt Proxy Probe | `https://localhost:8501/security` | ✅ **HTTP 200**, `zscore_questions=12` (`fast_outliers`), `receipts/verify` chuẩn (`authentic=true`, `tampered=false`) |
| DAST Web Dashboard | OWASP ZAP Baseline | ✅ **61 PASS / 0 FAIL** |
| SAST Mobile APK Release | MobSF (`app-release.apk`, R8 + `minSdk=29`) | ✅ **89/100** (**0 High, 0 Critical, 0 Hotspot**) |

---

## 6. Giới hạn phạm vi đồ án & Hướng phát triển (Minh bạch khi phản biện)

Để phản biện trung thực theo tư duy kỹ sư bảo mật, nhóm ghi nhận rõ các giới hạn ngoài phạm vi đồ án môn học:
1. **Nghiệm thu thiết bị Android vật lý:** Phần lớn luồng Android đã được chứng minh bằng `flutter test`, live TLS test và Android Emulator `Pixel_7`; cần chụp bổ sung bằng chứng thao tác trên điện thoại Android thật (hoặc xuất bằng chứng `dumpsys window` / `screencap` trên Emulator) cho `AC-02` (`FLAG_SECURE`), `AC-03` (mất mạng) và `AC-04` (rời app).
2. **Google Play Integrity chế độ `google` thật:** Đã triển khai kiến trúc pluggable đầy đủ (bao gồm `requestHash` binding), nhưng mặc định chạy `disabled`/`mock` do không dùng tài khoản Google Play Console trả phí.
3. **CSP `'unsafe-inline'`:** Cấu hình CSP hiện dùng `'unsafe-inline'` để tương thích Next.js App Router tĩnh; bản production sẽ chuyển sang CSP nonce động theo từng request.
4. **Phân tách vai trò quản trị (`Teacher` vs `Admin/DPO`) & Khả năng sẵn sàng cao:** Hiện mọi tài khoản `teacher` đều thao tác được Audit Log và GDPR Erasure; triển khai thực tế sẽ tách riêng vai trò `DPO/Admin`, bổ sung kiểm thử chịu tải lớn và quy trình sao lưu/phục hồi định kỳ PostgreSQL.
5. **Ứng dụng iOS (`M9`):** Nằm ngoài phạm vi đồ án hiện tại.

---

## 7. Đánh giá tổng kết dưới góc độ đồ án cuối kỳ ATBMTT

Với hiện trạng mã nguồn và bằng chứng kiểm thử ngày **15/12/2026**, dự án **đã đạt và vượt chuẩn một đồ án cuối kỳ môn An toàn & Bảo mật thông tin**:
- Mọi cơ chế bảo mật trọng tâm đều được cài đặt thực sự, có kiểm thử tự động chứng minh (bao gồm cả tấn công mô phỏng Red-Team và TLS Handshake Pinning nhận 0 byte khi sai pin).
- Chu trình chống gian lận & chống chối bỏ đã khép kín từ App Android đến Web Giảng viên (hiển thị & xác minh biên lai `Ed25519`, Audit Log Hash-Chain, phân tích thống kê M7–M8, thu hồi phiên khẩn cấp, quản trị GDPR).
