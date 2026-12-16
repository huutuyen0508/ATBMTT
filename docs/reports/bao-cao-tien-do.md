# BÁO CÁO TIẾN ĐỘ & NGHIỆM THU ĐỒ ÁN MÔN HỌC
## Ứng dụng thi trắc nghiệm trực tuyến chống gian lận theo nguyên tắc *Privacy by Design*

- **Môn học:** An toàn và bảo mật thông tin
- **Nhóm thực hiện:**
  - **TV1 (Mobile Android):** Nguyễn Hữu Lộc
  - **TV2 (Backend & PostgreSQL):** Nguyễn Hữu Tuyến
  - **TV3 (Dashboard, QA & Tài liệu):** Trần Đức Mạnh
- **Ngày cập nhật:** 15/12/2026
- **Kho mã nguồn & tài liệu chuẩn:** `README.md`, `PRODUCT.md`, `docs/product/PRD-Thi-trac-nghiem.docx`, `docs/architec.md`, `docs/API_CONTRACT.md`, `docs/plans/active/mvp-thi-trac-nghiem.md`, `docs/plans/active/security-hardening-and-m6-m8.md`

---

## 1. Giới thiệu bài toán và định hướng *Privacy by Design*

### 1.1. Bối cảnh và mục tiêu
Trong thi trắc nghiệm trực tuyến trên thiết bị di động, hai yêu cầu thường xung đột nhau là **chống gian lận** (chặn chụp/quay đề, chia sẻ đáp án theo vị trí, thi hộ nhiều máy, rời ứng dụng tra cứu, sửa điểm/sửa log) và **bảo vệ quyền riêng tư của thí sinh**. Nhiều hệ thống hiện nay quay video qua camera, ghi âm qua micro hoặc thu dữ liệu sinh trắc học, gây lo ngại lớn về lộ lọt dữ liệu cá nhân và môi trường sinh hoạt riêng tư.

Đồ án giải quyết bài toán theo nguyên tắc **Privacy by Design** kết hợp **Phòng thủ theo chiều sâu (Defense-in-Depth)**:
1. **Không sử dụng camera, micro hay sinh trắc học.** Ứng dụng Android chỉ yêu cầu đúng 1 quyền hệ thống tối thiểu là `INTERNET`.
2. **Máy chủ nắm quyền quyết định (*Server-Authoritative*):** Máy chủ xáo trộn biến thể đề riêng cho từng phiên bằng CSPRNG (`secrets.SystemRandom`), giữ đáp án đúng hoàn toàn ở phía máy chủ, quản lý lịch mở/đóng đề và hạn nộp theo đồng hồ PostgreSQL, chấm điểm, ký số biên lai điểm `Ed25519` và tính cảnh báo.
3. **Minh bạch trước khi thu thập:** Trước khi vào thi, thí sinh bắt buộc đọc **Thông báo quyền riêng tư** (mục đích, loại dữ liệu thu thập, phạm vi truy cập, thời hạn lưu trữ 14/30 ngày, kênh liên hệ) và xác nhận phiên bản thông báo mới được cấp phiên (server lưu `privacy_notice_accepted_at`).
4. **Tách biệt điểm thi và cảnh báo:** Các tín hiệu bất thường (`R01–R04`) và chỉ báo thống kê hậu kiểm (`M7–M8`) chỉ phục vụ giảng viên rà soát thủ công; **không tự động trừ điểm**.

### 1.2. Đối chiếu nguyên tắc GDPR trong thiết kế hệ thống
| Điều khoản GDPR | Nguyên tắc | Cách triển khai thực tế trong dự án |
| --- | --- | --- |
| **Điều 5** | Tối thiểu hóa dữ liệu & giới hạn lưu trữ | Chỉ lưu tài khoản, đáp án, mã thiết bị giả danh, lượt rời app và dấu hiệu root/tamper; không lưu ảnh/âm thanh/IP làm khóa thiết bị. Đã cài đặt dọn dữ liệu tự động (`backend/retention.py` và nút trên `/security`): **14 ngày** cho sự kiện giám sát, **30 ngày** cho phiên thi đã đóng cùng token/nonce hết hạn. |
| **Điều 6** | Cơ sở xử lý hợp pháp | Giai đoạn đồ án chạy trên dữ liệu giả lập; trước khi vận hành với sinh viên thật, đơn vị tổ chức thi sẽ phê duyệt văn bản pháp lý chính thức. |
| **Điều 13** | Minh bạch thông tin | API `GET /api/v1/exams/{exam_id}` trả nội dung thông báo quyền riêng tư theo phiên bản; App hiển thị đủ 5 mục và khóa nút vào thi nếu chưa xác nhận. |
| **Điều 17** | Quyền được lãng quên (Xóa dữ liệu) | Đã triển khai đầy đủ API `DELETE /api/v1/privacy/students/{student_id}` và giao diện xác nhận trên `/security`: xóa sạch phiên, đáp án, biên nhận, sự kiện, thu hồi toàn bộ token của thí sinh và ghi vết ẩn danh trong `audit_logs`. |
| **Điều 25** | Bảo vệ dữ liệu theo thiết kế & mặc định | Tắt `allowBackup`, cấm HTTP cleartext, lưu JWT & hàng đợi offline trong Android Keystore (`flutter_secure_storage`), mã thiết bị băm hai lớp (`SHA-256` ở client + `HMAC-SHA256` ở server), tách khóa mật mã nghiêm ngặt. |

---

## 2. Kiến trúc hệ thống và các lớp bảo mật đã triển khai

### 2.1. Kiến trúc tổng thể 4 container cô lập
Hệ thống chạy qua Docker Compose gồm 4 dịch vụ chính (`gateway`, `web`, `api`, `db`) với mạng cơ sở dữ liệu nội bộ hoàn toàn cô lập (`db-internal: internal: true`):

```mermaid
flowchart LR
    Student["Thí sinh"] --> App["App Flutter Android\n(FLAG_SECURE, Keystore Queue,\nTLS Handshake Pinning, Ed25519 Receipt)"]
    Teacher["Giảng viên"] --> Web["Next.js BFF Dashboard\n(__Host Cookies, Ed25519 Verify,\nOffice 4-Layer Guard, /security)"]
    App -->|"HTTPS :8443"| Caddy["Caddy 2 Gateway\n(HSTS, CSP, nosniff, 1MB Limit)"]
    Web -->|"HTTPS nội bộ (/trust/root.crt)"| Caddy
    Caddy -->|"Reverse proxy :8000"| API["FastAPI Backend (non-root, read-only)\n(EdDSA JWT, Refresh Rotation, Dual-Lock,\nAnti-Replay, Audit Chain, M7-M8)"]
    API -->|"PostgreSQL TLS (ssl=on)\nRole quiz_app (db-internal)"| DB[("PostgreSQL 17\n13 bảng + Partial Unique Indexes")]
```

| Thành phần | Công nghệ & vị trí mã nguồn | Trách nhiệm chính |
| --- | --- | --- |
| **Ứng dụng thí sinh** | Flutter/Dart + Kotlin Native (`mobile/`) | Đăng nhập ràng buộc thiết bị, tự động xoay vòng token (single-flight), thông báo quyền riêng tư, làm bài, đồng hồ máy chủ, hàng đợi Keystore khi mất mạng, `FLAG_SECURE`, TLS Handshake Certificate Pinning, phát hiện Root/Frida/Xposed, Play Integrity pluggable, hiển thị & sao chép **Biên lai điểm ký số `Ed25519`**. |
| **Web Giảng viên (BFF)** | Next.js 16 + TypeScript (`web/`) | Xác minh chữ ký JWT bằng Public Key `Ed25519`, quản lý cookie `__Host-` (`HttpOnly`, `Secure`, `SameSite=Lax`), kiểm tra `Origin` chống CSRF, tạo/quản lý đề (gồm bộ đọc `.docx`/`.xlsx` không thư viện ngoài có phòng thủ 4 lớp), quản lý/khóa thí sinh, giám sát trực tiếp 5s, thu hồi phiên khẩn cấp, xuất CSV chống Formula Injection, trung tâm `/security` (kiểm chứng Audit Chain, phân tích M7–M8, xác minh biên lai `Ed25519`, quản trị GDPR). *(Dashboard Streamlit tại `dashboard/` giữ ở profile dự phòng `legacy-dashboard`).* |
| **Backend API** | FastAPI + Python 3.12 (`backend/`) | 26+ endpoint nghiệp vụ & bảo mật: `scrypt` + chống timing attack, JWT `Ed25519` + tách khóa nghiêm ngặt, Refresh Token Rotation + Reuse Detection, thu hồi phiên/tài khoản tức thì, Anti-Replay Nonce ±120s, Rate Limit 3 tầng trên DB, khóa kép phiên thi + `max_attempts`, chấm điểm server-side + biên lai ký số `Ed25519`, Audit Log chuỗi băm `HMAC-SHA256`, phân tích M7–M8, GDPR retention/erasure. |
| **Cơ sở dữ liệu & Gateway** | PostgreSQL 17 + Caddy 2 (`backend/schema.sql`, `Caddyfile`, `compose.yaml`) | 13 bảng dữ liệu chuẩn hóa, TLS nội bộ `ssl=on`, role vận hành ít đặc quyền `quiz_app` (chỉ `SELECT`/`INSERT` trên `audit_logs`, biến `DATABASE_URL` quản trị bị `unset` trước khi chạy `uvicorn`), container `non-root`, `read_only`, `cap_drop: ALL`, `no-new-privileges`, giới hạn CPU/RAM/PIDs. |

### 2.2. Các cơ chế An toàn & Bảo mật trọng tâm đã cài đặt
1. **Xác thực mật mã mạnh & quản lý phiên (`backend/auth.py`, `backend/main.py`):**
   - Băm mật khẩu `scrypt(n=2^14, r=8, p=1)` kèm muối ngẫu nhiên 16 byte, so sánh hằng thời gian `hmac.compare_digest` và chạy dummy hash khi tài khoản không tồn tại để chống *Timing Enumeration*.
   - JWT ký số bất đối xứng **`Ed25519` (`EdDSA`)**, tách khóa nghiêm ngặt (`STRICT_KEY_SEPARATION=1`) giữa khóa JWT, `DEVICE_HMAC_SECRET` và `AUDIT_HMAC_SECRET`; Web BFF chỉ nắm Public Key nên không thể giả mạo token.
   - **Refresh Token Rotation + Reuse Detection:** Phát hiện dùng lại refresh token đã xoay vòng sẽ thu hồi toàn bộ `family_id` và tăng `token_version` đá ngay mọi Access Token liên quan; hỗ trợ thu hồi khi đăng xuất (`revoked_tokens`) và khi khóa tài khoản/đổi mật khẩu.
   - **Device-Bound JWT (`dvk`) & Khóa kép (Dual-Locking):** Ràng buộc token với mã thiết bị giả danh, khóa tuần tự 2 advisory lock (`student_exam` → `device`) + 2 Partial Unique Index trên PostgreSQL, giới hạn `max_attempts`.
2. **Bảo mật đường truyền, chống phát lại & chống brute-force:**
   - HTTPS/TLS toàn trình (gồm cả PostgreSQL `ssl=on` + `sslmode=require`), Security Headers đầy đủ, tắt Swagger `/docs` mặc định, giới hạn body `1MB`.
   - **TLS Handshake Certificate Pinning (`mobile/lib/api.dart`, `mobile/lib/pinning.dart`):** Xác minh mã băm `SHA-256` chứng chỉ máy chủ (hỗ trợ pin chính + pin dự phòng), hostname và thời hạn hiệu lực **ngay trong bước bắt tay TLS** (`SecurityContext(withTrustedRoots: false)` + `badCertificateCallback`), đảm bảo **0 byte HTTP** (mật khẩu/token) bị rò rỉ sang proxy/Rogue CA nếu sai pin.
   - **Anti-Replay (`REQUIRE_ANTI_REPLAY=1`):** Bắt buộc `X-Request-Nonce` (UUIDv4 lưu duy nhất theo `(scope, nonce)`) và `X-Request-Timestamp` (±120 giây) trên các thao tác nhạy cảm; lưu đáp án và sự kiện dùng `mutation_id` / `event_id` đảm bảo idempotency.
   - **Rate Limit 3 tầng trên PostgreSQL + Anti-XFF Spoofing:** 10 lần/60s theo `(IP, user)`, 30 lần/60s theo `IP`, 20 lần/5 phút theo `user`, chỉ tin `X-Forwarded-For` từ `TRUSTED_PROXIES`; kết hợp quota 500 lượt lưu đáp án và 100 sự kiện/phiên.
3. **Bảo mật Web BFF & Phòng thủ 4 lớp tệp Office (`web/lib/office.ts`, `web/lib/results.ts`):**
   - Cookie `__Host-`, kiểm tra `Origin` chống CSRF, vô hiệu hóa công thức Excel (`=`, `+`, `-`, `@`) chống CSV Formula Injection.
   - Bộ phân tích `.docx`/`.xlsx` không thư viện ngoài kiểm tra: (1) ZIP Magic Bytes, (2) chặn `.doc`/`.xls`/`.docm`/`.xlsm` & quét chặn `vbaProject.bin` (Macro VBA), (3) chống **Zip Bomb** (≤1MB nén, ≤2MB XML giải nén, tỷ lệ ≤120x, ≤200 entry) & **Path Traversal**, (4) chặn **XXE / Billion Laughs** (`<!DOCTYPE`, `<!ENTITY`).
4. **Toàn vẹn dữ liệu, chống chối bỏ & phòng chống gian lận:**
   - **Tamper-Evident Audit Log (`backend/audit.py`):** Chuỗi băm `HMAC-SHA256` nối tiếp nhau (`prev_hash` → `entry_hash`), tự động redact bí mật, kết hợp phân quyền DB `quiz_app` append-only.
   - **Biên lai điểm ký số `Ed25519`:** Ký số kết quả kèm `answers_sha256` khi chốt bài, hiển thị & cho phép sao chép JSON trên App Android và xác minh trực tiếp trên Web `/security`.
   - **Bảo vệ Android & Giám sát hành vi:** `FLAG_SECURE`, `allowBackup=false`, R8 Obfuscation, phát hiện Root/Frida/Xposed/Debugger, Play Integrity pluggable, 4 quy tắc cảnh báo `R01–R04`, 3 thuật toán thống kê hậu kiểm `M7–M8` (Answer Similarity, Timing Z-score `fast_outliers`, Shannon Entropy) và thu hồi phiên khẩn cấp.

---

## 3. Đánh giá tiến độ hoàn thành (Cập nhật 15/12/2026)

### 3.1. Đối chiếu yêu cầu chức năng MVP (`FR-01` → `FR-08`) & mở rộng (`M6` → `M8`)
| Mã | Yêu cầu | Tiến độ | Trạng thái hiện tại |
| --- | --- | :---: | --- |
| **FR-01** | Đăng nhập JWT & phân quyền | **100%** | Nâng cấp lên `Ed25519`, Refresh Rotation + Reuse Detection, Device-Bound JWT, khóa tài khoản tức thì. |
| **FR-02** | Thông báo quyền riêng tư | **100%** | Đủ 5 mục tiếng Việt, lưu `privacy_notice_accepted_at`, có chính sách & công cụ GDPR Điều 5/17. |
| **FR-03** | Nạp đề & cấp biến thể | **100%** | Hỗ trợ seed + tạo/sửa/xóa/lập lịch đề từ Word/Excel/CSV/JSON, xáo trộn CSPRNG, ẩn đáp án đúng. |
| **FR-04** | Làm bài, mất mạng & nộp bài | **98%** | Hàng đợi Keystore mã hóa, đồng hồ máy chủ, idempotent sync, hiển thị biên lai ký số `Ed25519`. |
| **FR-05** | Chấm điểm phía máy chủ | **100%** | Chấm 1 điểm/câu đúng phía server, chốt một lần, cấp biên lai ký số `Ed25519`, tách biệt cảnh báo. |
| **FR-06** | Bảo vệ màn hình & sự kiện | **92%** | `FLAG_SECURE`, chuyển nền `R03`, Root/Frida/Xposed `R04`, TLS Handshake Pinning, Play Integrity pluggable. Còn chốt ảnh chụp bằng chứng cuối trên Emulator/máy thật. |
| **FR-07** | Khóa phiên đồng thời & mở lại | **100%** | Khóa kép `(student_id, exam_id)` & `device_key`, kiểm soát `max_attempts`, thu hồi phiên khẩn cấp. |
| **FR-08** | Dashboard giảng viên | **100%** | Chuyển sang Next.js BFF đầy đủ 5 phân hệ (`/results`, `/exams`, `/exams/new`, `/students`, `/security`). |
| **M6–M8** | Hardening, GDPR & Analytics | **95%** | Hoàn thiện Audit Hash-Chain, GDPR 14/30 ngày & Erasure, phân tích Similarity/Z-score/Entropy, CI/CD, MobSF 89/100, OWASP ZAP 61/0. |

### 3.2. Phân công công việc theo nhóm
| Vai trò | Thành viên phụ trách | Các đầu việc đã hoàn thành | Phần việc hoàn tất cuối cùng |
| --- | --- | --- | --- |
| **TV1 (Mobile Android)** | **Nguyễn Hữu Lộc** | App Flutter Material 3 + Kotlin Native (`FLAG_SECURE`, SHA-256 `ANDROID_ID`, Root/Frida/Xposed detection, Play Integrity), `PendingAnswers` + `QuestionTimers` + Keystore queue, single-flight refresh, **TLS Handshake Certificate Pinning**, thẻ **Biên lai điểm ký số `Ed25519`**, Release APK ký keystore 4096-bit + R8 obfuscation đạt MobSF **89/100**, `flutter analyze` 0 lỗi, `flutter test` **10/10 PASS**. | Chốt bằng chứng ảnh/video `AC-02`, `AC-03`, `AC-04` trên Emulator (`Pixel_7`) hoặc máy Android thật. |
| **TV2 (Backend & PostgreSQL)** | **Nguyễn Hữu Tuyến** | Schema 13 bảng PostgreSQL 17 + role ít đặc quyền `quiz_app` (append-only `audit_logs`), FastAPI 26+ endpoint, `Ed25519` + `STRICT_KEY_SEPARATION`, Refresh Rotation + Reuse Detection, Device-Bound JWT, Anti-Replay Nonce, Rate Limit 3 tầng, khóa kép & lịch thi, Biên lai ký số `Ed25519`, Audit Log Hash-Chain, GDPR Retention/Erasure, M7–M8 Analytics, seeder demo analytics, Docker Compose hardened (TLS DB, non-root, read-only), Bandit **0 Medium/High**, `pip-audit` **0 CVE**, `pytest` **27/27 PASS**. | Duy trì ổn định môi trường demo Docker và hỗ trợ diễn tập kịch bản Red-Team vs Blue-Team khi bảo vệ. |
| **TV3 (Dashboard, QA & Tài liệu)** | **Trần Đức Mạnh** | Xây dựng Web Dashboard Next.js BFF hoàn chỉnh (`/results`, `/exams`, `/exams/new`, `/students`, `/security`), bộ đọc `.docx`/`.xlsx` bảo mật 4 lớp, form xác minh biên lai `Ed25519`, sửa đồng bộ bảng Z-score `fast_outliers`, bộ test `npm test` **6/6**, Playwright E2E **5/5**, quét OWASP ZAP (**61 PASS / 0 FAIL**) & MobSF (**89/100**), kiểm thử HTTPS Acceptance (**4/4**) & Red-Team demo (**9/9**), cập nhật tài liệu kiến trúc & báo cáo. | Tổng duyệt kịch bản demo 10 phút và hoàn thiện bản nộp cuối cùng (`AC-07`). |

### 3.3. Tiến độ tổng thể ước tính
- **Phân tích, thiết kế & hợp đồng API:** 100%
- **Mã nguồn & Gia cố bảo mật (MVP + M6–M8):** 98%
- **Kiểm thử tự động, SAST/DAST/MobSF & Live Docker Verification:** 98%
- **Chốt bằng chứng thao tác Android (`AC-02..AC-04`) & tổng duyệt bảo vệ:** ~80%
- **Tổng tiến độ toàn dự án:** **~94%**

---

## 4. Kết quả kiểm thử và minh chứng (Cập nhật 15/12/2026)

### 4.1. Kết quả kiểm thử tự động & kiểm chứng sống mới nhất
- **Phân tích tĩnh & bảo mật Python:**
  - `ruff check backend dashboard tests`: **All checks passed!**
  - `bandit -r backend dashboard -ll`: **0 Medium / 0 High**
  - `pip-audit -r backend/requirements.txt`: **No known vulnerabilities found**
- **Kiểm thử tích hợp Backend & Dashboard trên PostgreSQL 17 (`pytest backend dashboard -v`):** **`27 passed (0 skipped)` trong 27.02s**, bao gồm Ed25519 key separation, Refresh Rotation + Reuse Detection, Device-Bound JWT, Signed Score Receipt, Anti-Replay Nonce, Rate Limit 3 tầng, Audit Hash-Chain tamper detection, PostgreSQL least-privilege append-only `audit_logs`, GDPR retention/erasure, M7–M8 analytics, vòng đời đề `draft/scheduled/published/closed` và khóa tài khoản.
- **Kiểm thử Web Next.js BFF (`web/`):**
  - `npm test`: **6/6 PASS** (gồm bộ test chặn Macro VBA, Path Traversal, XXE, Zip Bomb).
  - `npm run typecheck` (`tsc --noEmit`): **0 lỗi**.
  - `npm run build`: **Thành công**.
  - `npm run test:e2e` (Playwright): **5/5 PASS (14.0s)** — kiểm chứng đăng nhập TLS + cookie `__Host-`, xuất CSV, nhập đề Word `.docx`, vòng đời đề/thí sinh, Audit Hash-Chain, bảng Z-score `fast_outliers`, xác minh biên lai `Ed25519` (hợp lệ & bị sửa điểm), dọn GDPR và thu hồi phiên khẩn cấp.
- **Kiểm thử Mobile Flutter (`mobile/`):**
  - `flutter analyze --no-pub`: **No issues found! (7.8s)**.
  - `flutter test --no-pub`: **10/10 PASS** (1 ca skip có điều kiện `API_CERT_PIN_SHA256`), bao gồm kiểm thử **TLS Handshake Pinning thật** trên `HttpServer.bindSecure` (chứng minh sai pin ngắt kết nối ngay ở TLS handshake với `0` request HTTP tới server giả; khớp pin chính & pin dự phòng thành công) và widget test thẻ **Biên lai điểm ký số `Ed25519`** + sao chép JSON vào clipboard.
- **Kiểm chứng sống trên Docker Compose (`db`, `api`, `gateway`, `web`):**
  - `tests/test_acceptance.py`: **4/4 OK (5.78s)** qua HTTPS (`REQUIRE_ANTI_REPLAY=1`, `STRICT_KEY_SEPARATION=1`).
  - `tests/demo_security_scenarios.py`: **9/9 PASS** (`Swagger /docs` trả `404` + HSTS, Refresh Reuse Detection đá token ngay lập tức, Anti-Replay `409`, Device-Bound `403`, Multi-Device Lock `409`, Signed Score Receipt `authentic=True / tampered=False`, Attempt Limit `409`, Audit Hash-Chain `valid=True` qua `225` bản ghi, Server-Side Logout `401`).
  - Xác minh trực tiếp `https://localhost:8501/security`: HTTP `200`, đề `atbmtt-mat-ma-hoc` trả `12` câu có `fast_outliers`, proxy `POST /api/dashboard/receipts/verify` trả `{"valid": true}` cho biên lai thật và `{"valid": false}` cho biên lai bị sửa điểm.
- **Quét bảo mật ứng dụng:**
  - **OWASP ZAP Baseline (Web):** **61 PASS / 0 FAIL**.
  - **MobSF Static Analysis (`app-release.apk`, R8 + `minSdk=29`):** **89/100** (**0 High, 0 Critical, 0 Hotspot**, bằng chứng lưu tại `docs/reports/evidence/mobsf-release-summary.json`).

### 4.2. Hình ảnh minh chứng đã lưu trong kho mã nguồn
- **Hình 1:** Kết quả phân tích tĩnh & kiểm thử đơn vị (`ruff`, `pytest`, `flutter analyze`).  
  ![Kiểm thử tĩnh và đơn vị](evidence/01-test-lint-pytest-analyze.jpg)
- **Hình 2:** Khởi chạy 4 container Docker Compose, xuất CA nội bộ và kiểm thử nghiệm thu HTTPS.  
  ![Docker Compose và Acceptance HTTPS](evidence/02-docker-acceptance-https.jpg)
- **Hình 3 – Hình 6:** Luồng thí sinh đầy đủ trên Android Emulator `Pixel_7` (Đăng nhập → Thông báo quyền riêng tư tiếng Việt → Màn hình làm bài & trạng thái đã lưu → Kết quả).  
  ![Đăng nhập App](evidence/03-app-login.png)
  ![Thông báo quyền riêng tư](evidence/04-app-privacy-notice.png)
  ![Màn hình làm bài](evidence/05-app-exam-screen.png)
  ![Màn hình kết quả](evidence/06-app-result-screen.png)
- **Hình 7:** Đối chiếu kết quả & cảnh báo trên Dashboard giảng viên.  
  ![Dashboard giảng viên](evidence/07-dashboard-results.png)

---

## 5. Threat Model, giới hạn phạm vi và công việc chốt cuối

### 5.1. Ma trận Threat Model cập nhật
| Mối đe dọa | Cơ chế phòng thủ đã triển khai | Giới hạn còn lại & hướng xử lý |
| --- | --- | --- |
| Nghe lén / MITM bằng Rogue CA trên Wi-Fi phòng thi | HTTPS/TLS toàn trình (gồm DB `ssl=on`), cấm cleartext HTTP, **TLS Handshake Certificate Pinning** (chặn từ trước gói HTTP đầu tiên, hỗ trợ backup pin). | Cần xoay vòng backup pin khi đổi chứng chỉ sản xuất. |
| Đánh cắp token / phát lại yêu cầu / Brute-force | JWT `Ed25519` hạn ngắn + tách khóa, Refresh Rotation + Reuse Detection, Device-Bound JWT (`dvk`), Anti-Replay Nonce ±120s, Rate Limit 3 tầng + `TRUSTED_PROXIES`, cookie `__Host-` + kiểm tra `Origin`. | Bản production có thể bổ sung CSP nonce động thay `'unsafe-inline'`. |
| Thi hộ / chia sẻ đề / chụp màn hình / chỉnh giờ máy | Khóa kép `(student_id, exam_id)` & `device_key`, `max_attempts`, xáo trộn đề CSPRNG, ẩn đáp án đúng, đồng hồ PostgreSQL, `FLAG_SECURE`, cảnh báo `R01–R04`, thống kê `M7–M8`, thu hồi phiên khẩn cấp. | Không chặn được thiết bị camera ngoài chụp lại màn hình; tín hiệu client được hỗ trợ đối chiếu bằng Play Integrity (`google` ở bản sản xuất). |
| Giả mạo điểm số / sửa xóa nhật ký điều tra | **Biên lai điểm ký số `Ed25519`** (copy từ App, xác minh trên Web), **Audit Log HMAC-SHA256 Hash-Chain** + role PostgreSQL `quiz_app` append-only. | Cần tách riêng vai trò `Admin/DPO` và `Teacher` khi triển khai quy mô trường học. |
| Mã độc tệp đề Office / CSV Formula Injection | Phòng thủ 4 lớp tệp `.docx`/`.xlsx` (Magic Bytes, chặn Macro VBA `vbaProject.bin`, Zip Bomb/Path Traversal, XXE) & sanitize ô CSV bắt đầu bằng `=`, `+`, `-`, `@`. | Tiếp tục cập nhật định kỳ các bản vá phụ thuộc qua CI `pip-audit`/`npm audit`. |

### 5.2. Đầu việc cuối cùng trước khi bảo vệ
1. **Chốt minh chứng Android (`AC-02`, `AC-03`, `AC-04`):** Chụp bổ sung ảnh thao tác trên Android Emulator (`Pixel_7`, kèm lệnh `adb shell dumpsys window` / `screencap` chứng minh `FLAG_SECURE`) hoặc trên điện thoại Android thật nếu mượn được trước ngày bảo vệ, cùng ảnh thẻ biên lai `Ed25519` và trang `/security` mới.
2. **Tổng duyệt kịch bản demo 10 phút:** Chạy trọn luồng Giảng viên tạo đề (Word `.docx`) → Thí sinh thi & nhận biên lai `Ed25519` → Giảng viên giám sát, xác minh biên lai thật/giả, kiểm chứng Audit Log Hash-Chain và chạy script Red-Team vs Blue-Team (`tests/demo_security_scenarios.py`).
