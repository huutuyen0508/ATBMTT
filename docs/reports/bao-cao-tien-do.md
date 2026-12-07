# BÁO CÁO TIẾN ĐỘ ĐỒ ÁN MÔN HỌC
## Ứng dụng thi trắc nghiệm trực tuyến chống gian lận theo nguyên tắc *Privacy by Design*

- **Môn học:** An toàn và bảo mật thông tin
- **Nhóm thực hiện:**
  - **TV1 (Mobile Android):** Nguyễn Hữu Lộc
  - **TV2 (Backend & PostgreSQL):** Nguyễn Hữu Tuyến
  - **TV3 (Dashboard, QA & Tài liệu):** Trần Đức Mạnh
- **Ngày báo cáo:** 07/12/2026 *(cập nhật đúng ngày nộp nếu thay đổi)*
- **Kho mã nguồn & tài liệu chuẩn:** `README.md`, `docs/product/PRD-Thi-trac-nghiem.docx`, `docs/architec.md`, `docs/API_CONTRACT.md`, `docs/plans/active/mvp-thi-trac-nghiem.md`

---

## 1. Giới thiệu bài toán và định hướng *Privacy by Design*

### 1.1. Bối cảnh và mục tiêu
Trong thi trắc nghiệm trực tuyến trên thiết bị di động, hai yêu cầu thường xung đột nhau là **chống gian lận** (chặn sao chép đề, chia sẻ đáp án theo vị trí, mở nhiều phiên, chuyển ứng dụng tra cứu) và **bảo vệ quyền riêng tư của thí sinh**. Nhiều hệ thống hiện nay thu hình ảnh qua camera, âm thanh qua micro hoặc dữ liệu sinh trắc học, gây lo ngại lớn về rò rỉ dữ liệu cá nhân và môi trường sinh hoạt riêng tư.

Đồ án giải quyết bài toán này theo hướng **Privacy by Design** (bảo vệ quyền riêng tư ngay từ thiết kế):
1. **Không sử dụng camera, micro hay sinh trắc học.** Ứng dụng Android chỉ xin đúng 1 quyền hệ thống tối thiểu là `INTERNET`.
2. **Máy chủ nắm quyền quyết định (*Server-Authoritative*):** Máy chủ xáo trộn biến thể đề riêng cho từng phiên, giữ đáp án đúng hoàn toàn ở phía máy chủ, kiểm soát thời hạn nộp theo đồng hồ PostgreSQL, chấm điểm và tính cảnh báo.
3. **Minh bạch trước khi thu thập:** Trước khi vào thi, thí sinh bắt buộc đọc **Thông báo quyền riêng tư** (mục đích, loại dữ liệu thu thập, ai được xem, thời hạn lưu trữ, kênh liên hệ) và xác nhận phiên bản thông báo mới được cấp phiên.
4. **Tách biệt điểm thi và cảnh báo:** Các tín hiệu bất thường (`R01–R04`) chỉ tạo điểm bất thường (`0–4`) kèm lý do, giá trị quan sát và ngưỡng để giảng viên rà soát thủ công; **không tự động trừ điểm**.

### 1.2. Đối chiếu nguyên tắc GDPR ở mức học thuật
| Điều khoản GDPR | Nguyên tắc | Cách triển khai trong dự án |
| --- | --- | --- |
| **Điều 5** | Tối thiểu hóa dữ liệu & giới hạn lưu trữ | Chỉ lưu tài khoản demo, đáp án, mã thiết bị giả danh, lượt rời app và dấu hiệu root cơ bản; không lưu ảnh/âm thanh/IP làm khóa thiết bị. Chính sách lưu dự kiến: 14 ngày cho sự kiện chống gian lận, 30 ngày cho bài làm/tài khoản. |
| **Điều 6** | Cơ sở xử lý hợp pháp | Tách bạch việc xác nhận đọc thông báo với cơ sở pháp lý; giai đoạn MVP chỉ chạy trên dữ liệu giả lập, cơ sở xử lý thật do đơn vị tổ chức thi chốt trước khi vận hành thực tế. |
| **Điều 13** | Minh bạch thông tin | API `GET /api/v1/exams/{exam_id}` trả nội dung thông báo quyền riêng tư theo phiên bản; App hiển thị đủ 5 mục và dừng trước khi tạo phiên nếu thí sinh không xác nhận. |
| **Điều 25** | Bảo vệ dữ liệu theo thiết kế & mặc định | Tắt `allowBackup`, cấm HTTP thường (`usesCleartextTraffic=false`), lưu JWT trong vùng lưu trữ bảo mật Android (`flutter_secure_storage`), mã thiết bị băm hai lớp (SHA-256 ở client + HMAC-SHA256 ở server). |
| **Điều 17** | Quyền xóa dữ liệu *(Lộ trình sau MVP)* | MVP áp dụng quy trình đặt lại dữ liệu demo có người phụ trách; xóa theo yêu cầu & xóa tự động theo lịch thuộc lộ trình nâng cấp Tuần 5–6 (`M7`). |

---

## 2. Kiến trúc hệ thống và thiết kế bảo mật

### 2.1. Kiến trúc tổng thể 4 thành phần
Hệ thống được tổ chức theo mô hình tập trung vào API Gateway + FastAPI làm chốt chặn bảo mật duy nhất:

```mermaid
flowchart LR
    Student["Thí sinh"] --> App["App Flutter Android\n(FLAG_SECURE, ANDROID_ID hash, Root check)"]
    Teacher["Giảng viên"] --> Dash["Dashboard Streamlit\n(Auto-refresh 5s)"]
    App -->|"HTTPS :8443\n(Local CA bản Demo)"| Caddy["Caddy 2 Gateway\n(TLS internal)"]
    Dash -->|"HTTPS nội bộ\n(/trust/root.crt)"| Caddy
    Caddy -->|"Reverse proxy :8000"| API["FastAPI Backend\n(JWT, Locking, Rules R01-R04)"]
    API -->|"psycopg v3"| DB[("PostgreSQL 17\n(7 bảng, Partial Unique Index)")]
```

| Thành phần | Công nghệ & vị trí mã nguồn | Trách nhiệm chính |
| --- | --- | --- |
| **Ứng dụng thí sinh** | Flutter/Dart + Kotlin Native (`mobile/`) | Đăng nhập, thông báo quyền riêng tư, màn hình làm bài (không có ô nhập/dán văn bản), đồng hồ theo giờ máy chủ, hàng đợi lưu bài khi mất mạng, bật `FLAG_SECURE`, gửi sự kiện rời app & tín hiệu root. |
| **API nghiệp vụ & bảo mật** | FastAPI + Python 3.12 (`backend/`) | Xác thực JWT + phân quyền theo vai trò và phạm vi đề, tạo biến thể đề xáo trộn, khóa phiên theo thiết bị, nhận đáp án/sự kiện chống trùng lặp, chốt hết hạn, chấm điểm và tính 4 quy tắc cảnh báo. |
| **Cơ sở dữ liệu** | PostgreSQL 17 (`backend/schema.sql`, `backend/seed.py`) | Lưu 7 bảng dữ liệu (`accounts`, `exams`, `exam_access`, `sessions`, `answers`, `answer_receipts`, `events`) kèm ràng buộc toàn vẹn và chỉ mục duy nhất bán phần khóa thiết bị. |
| **Cổng HTTPS & Dashboard** | Caddy 2 + Streamlit (`Caddyfile`, `compose.yaml`, `dashboard/`) | Mã hóa HTTPS toàn bộ lưu lượng API (Local CA riêng cho demo), giao diện giảng viên xem điểm/trạng thái, lọc bài có cảnh báo và làm mới mỗi 5 giây. |

### 2.2. Hợp đồng tích hợp API (`/api/v1`)
Toàn bộ 9 đầu cuối đã được thống nhất tại `docs/API_CONTRACT.md` và cài đặt đầy đủ trong `backend/main.py`:

| Endpoint | Quyền truy cập | Chức năng chính |
| --- | --- | --- |
| `POST /api/v1/auth/login` | Công khai | Xác thực mật khẩu `scrypt`, cấp JWT (`HS256`, hạn 2 giờ). |
| `GET /api/v1/exams` | Đã đăng nhập | Trả danh sách đề thuộc phạm vi `exam_access` của tài khoản. |
| `GET /api/v1/exams/{exam_id}` | Đã đăng nhập (đúng phạm vi) | Trả chi tiết đề và nội dung thông báo quyền riêng tư (`privacy_notice`). |
| `POST /api/v1/exams/{exam_id}/sessions` | Thí sinh được phân quyền | Kiểm tra phiên bản thông báo, khóa thiết bị, tạo mới hoặc mở lại phiên đang thi với nguyên biến thể & hạn nộp. |
| `GET /api/v1/sessions/{session_id}` | Chủ phiên | Lấy lại trạng thái phiên, đề biến thể và đáp án đã lưu (không chứa đáp án đúng). |
| `PUT /api/v1/sessions/{session_id}/answers/{question_id}` | Chủ phiên | Lưu đáp án kèm `mutation_id` chống trùng lặp và `elapsed_ms` lần chọn đầu. |
| `POST /api/v1/sessions/{session_id}/events` | Chủ phiên | Ghi nhận sự kiện `background` hoặc `root` kèm `event_id` chống trùng. |
| `POST /api/v1/sessions/{session_id}/submit` | Chủ phiên | Chốt phiên, chấm điểm một lần từ đáp án hợp lệ đã lưu; gọi lại trả kết quả cũ. |
| `GET /api/v1/exams/{exam_id}/results` | Giảng viên được phân quyền | Trả bảng điểm, trạng thái, `anomaly_score` và chi tiết cảnh báo `R01–R04`. |

### 2.3. Các cơ chế An toàn & Bảo mật đã triển khai trong mã nguồn
1. **Xác thực & lưu trữ mật khẩu an toàn (`backend/auth.py`, `backend/main.py`):**
   - Băm mật khẩu bằng `hashlib.scrypt` (`n=16384, r=8, p=1`) kết hợp muối ngẫu nhiên 16 byte; so sánh hằng thời gian bằng `hmac.compare_digest`.
   - Chống *timing attack* khi đăng nhập: tài khoản không tồn tại vẫn chạy đúng một lượt `verify_password` với chuỗi giả trước khi trả lỗi `401 invalid_credentials`.
   - JWT ký `HS256` yêu cầu `JWT_SECRET` tối thiểu 32 byte; mỗi yêu cầu đều kiểm tra hạn token và đối chiếu lại vai trò trong bảng `accounts`.
2. **Phân quyền chặt theo phạm vi (`RBAC + Ownership`):**
   - Thí sinh không truy cập được phiên của thí sinh khác (`404 not_found`), không truy cập được kết quả lớp (`403 forbidden`); Dashboard chặn đăng nhập bằng tài khoản `student`.
3. **Chống lộ đáp án & chống chia sẻ theo vị trí:**
   - Xáo trộn thứ tự câu hỏi và thứ tự 4 lựa chọn bằng `secrets.SystemRandom()` khi mở phiên; hàm `session_view` loại bỏ trường `correct_choice_id` trước khi trả về client.
4. **Khóa 1 phiên hoạt động/thiết bị & xử lý đồng thời (Concurrency):**
   - Phía Android (`MainActivity.kt`) băm `Settings.Secure.ANDROID_ID` bằng SHA-256 kèm tiền tố ứng dụng trước khi gửi; phía server băm thêm lớp HMAC-SHA256 thành `device_key`.
   - Khi mở phiên, backend khóa giao dịch theo `device_key` bằng `pg_advisory_xact_lock(hashtextextended(...))` kết hợp `SELECT ... FOR UPDATE` và chốt chặn vật lý bằng chỉ mục `UNIQUE INDEX sessions_active_device ON sessions (device_key) WHERE status = 'active'`.
   - Cùng tài khoản + cùng đề + cùng thiết bị → mở lại phiên cũ; khác → từ chối `409 active_device_session`.
5. **Chốt hết hạn tin cậy & Idempotency khi mất mạng:**
   - Mọi thao tác chạm tới phiên đều kiểm tra `clock_timestamp() >= deadline_at` trên PostgreSQL sau khi khóa dòng. Nếu quá hạn sẽ tự động chốt `expired`, chấm điểm theo đáp án đã nhận đúng hạn và `commit` bền vững kể cả khi trả lỗi `409 session_closed`.
   - Phía Android dùng `PendingAnswers` (giữ lựa chọn mới nhất mỗi câu kèm `mutation_id` UUID v4; phản hồi cũ đến trễ không ghi đè lựa chọn mới hơn) và `QuestionTimers` (tích lũy thời gian xem theo từng câu).
   - Server kiểm tra `mutation_id` / `event_id` theo phiên: gửi lại cùng nội dung trả nguyên biên nhận cũ (kể cả sau khi phiên đóng); dùng lại ID với nội dung khác trả `409 id_conflict`.
6. **Bảo vệ màn hình & Hardening phía Android (`MainActivity.kt`, `AndroidManifest.xml`, `api.dart`):**
   - Bật `WindowManager.LayoutParams.FLAG_SECURE` khi vào phiên thi và tắt khi kết thúc phiên.
   - Tắt sao lưu ứng dụng (`android:allowBackup="false"`), cấm HTTP không mã hóa (`android:usesCleartextTraffic="false"`), cấm tự động chuyển hướng (`followRedirects = false`), lưu token bằng `flutter_secure_storage`.
   - Kiểm tra dấu hiệu root cơ bản (`/system/bin/su`, `/system/xbin/su`, `/sbin/su`) và theo dõi vòng đời `AppLifecycleState.paused` để ghi nhận chính xác mỗi lượt rời ứng dụng (quay lại không cộng thêm lượt).
7. **4 quy tắc cảnh báo bất thường (`backend/rules.py`):**
   - **`R01` (Trả lời quá nhanh):** Lần chọn đầu tiên có `first_elapsed_ms < 2000 ms`.
   - **`R02` (Đổi đáp án nhiều):** Tổng số lần đổi lựa chọn đã lưu `sum(changed_count) > 5` (không tính lần chọn đầu và yêu cầu gửi trùng).
   - **`R03` (Rời ứng dụng):** Số lượt chuyển ứng dụng xuống nền `>= 2`.
   - **`R04` (Dấu hiệu root):** Có tín hiệu root trong phiên (cảnh báo tối đa 1 lần kèm tên tín hiệu).

---

## 3. Đánh giá tiến độ hoàn thành đến thời điểm báo cáo

### 3.1. Bảng đối chiếu yêu cầu chức năng (`FR-01` → `FR-08`)
| Mã | Yêu cầu chức năng | Tiến độ | Trạng thái hiện tại |
| --- | --- | :---: | --- |
| **FR-01** | Đăng nhập JWT & phân quyền | **100%** | Hoàn thiện trên Backend, Mobile và Dashboard; đã có kiểm thử tự động các mã lỗi `401/403/404`. |
| **FR-02** | Thông báo quyền riêng tư | **100%** | Đã Việt hóa đầy đủ 5 mục, bắt buộc xác nhận phiên bản `v1`, hiển thị hướng dẫn liên hệ giảng viên nếu thí sinh không đồng ý. |
| **FR-03** | Nạp đề seed 20 câu & cấp biến thể | **100%** | Đã seed 20 câu ATBMTT tiếng Việt, xáo trộn câu & đáp án bằng `SystemRandom`, giữ nguyên khi mở lại, không lộ `correct_choice_id`. |
| **FR-04** | Làm bài, lưu bài, mất mạng & nộp bài | **95%** | Đủ hiển thị tiến độ, đồng hồ máy chủ, trạng thái lưu (*Đang đồng bộ / Chưa đồng bộ / Đã lưu*), hộp thoại xác nhận nộp bài, tự đồng bộ lại khi có mạng và chốt hết giờ ở server. Còn cần kiểm chứng thêm bằng thao tác thực tế trên máy Android thật. |
| **FR-05** | Chấm điểm phía máy chủ | **100%** | Chấm 1 điểm/câu đúng, 0 điểm câu sai/bỏ trống, lưu điểm một lần, tách biệt hoàn toàn với cảnh báo. |
| **FR-06** | Bảo vệ màn hình (`FLAG_SECURE`) & ghi sự kiện | **85%** | Đã cài đặt `FLAG_SECURE`, theo dõi `paused/resumed`, kiểm tra `su_binary` và không có ô nhập liệu dán văn bản. Còn thiếu quay/chụp chứng cứ trực tiếp trên điện thoại Android thật. |
| **FR-07** | Khóa phiên đồng thời & mở lại | **100%** | Hoàn thiện khóa giao dịch + Partial Unique Index; đã kiểm chứng yêu cầu đồng thời đa luồng qua bài Acceptance test. |
| **FR-08** | Dashboard giảng viên | **100%** | Hoàn thiện đăng nhập giảng viên, tự động làm mới 5 giây, lọc bài có cảnh báo và hiển thị chi tiết lý do/giá trị quan sát/ngưỡng. |

### 3.2. Phân công công việc theo nhóm
| Vai trò | Thành viên phụ trách | Các đầu việc đã hoàn thành | Các đầu việc tiếp theo |
| --- | --- | --- | --- |
| **TV1 (Mobile Android)** | **Nguyễn Hữu Lộc** | Dựng app Flutter + Kotlin Native (`FLAG_SECURE`, SHA-256 `ANDROID_ID`, root check), luồng 5 màn hình tiếng Việt, `PendingAnswers` + `QuestionTimers`, hộp thoại xác nhận nộp bài, nâng AGP `9.1.1` tương thích Flutter 3.50.2, chạy thông suốt trên Android Emulator `Pixel_7`, unit/widget test 3/3 pass & `flutter analyze` sạch 0 lỗi. | Cài APK lên điện thoại Android thật, quay/chụp minh chứng `AC-01`, `AC-02` (`FLAG_SECURE`), `AC-04` (rời app), cấu hình build Release ký keystore cho bản bàn giao cuối. |
| **TV2 (Backend & PostgreSQL)** | **Nguyễn Hữu Tuyến** | Thiết kế schema 7 bảng PostgreSQL, seed 20 câu, API FastAPI đầy đủ 9 endpoint, `scrypt` + chống timing attack + JWT, advisory lock & Partial Unique Index khóa thiết bị, lazy expiry, idempotency, 4 quy tắc `R01–R04`, Việt hóa `NOTICE`, cấu hình Docker Compose + Caddy HTTPS, test backend & acceptance HTTPS 2/2 pass. | Tách ngân hàng đề ra file JSON/CSV riêng (nếu mở rộng), kiểm thử tải nhẹ 2 máy thật song song và hỗ trợ xử lý phát hiện bảo mật sau quét MobSF. |
| **TV3 (Dashboard, QA & Tài liệu)** | **Trần Đức Mạnh** | Xây dựng Dashboard Streamlit (auto-refresh 5s, lọc cảnh báo, đối chiếu trực tiếp kết quả nộp từ App Android) + bộ test UI, hoàn thiện nội dung thông báo quyền riêng tư, chuẩn hóa tài liệu PRD/kiến trúc/API contract, mở rộng bộ kiểm thử biên `R01–R04`, soạn báo cáo tiến độ & bộ câu hỏi phản biện. | Quét bảo mật APK bằng **MobSF** (lần 1 cơ sở & lần cuối đạt `AC-06`), lập ma trận nghiệm thu đầy đủ `AC-01..AC-07`, tổng hợp báo cáo cuối kỳ & kịch bản demo 10 phút. |

### 3.3. Tiến độ tổng thể ước tính
* **Phân tích, thiết kế & hợp đồng API:** ~95%
* **Mã nguồn MVP (Backend + DB + Dashboard + Mobile + Docker):** ~95%
* **Kiểm thử tự động & luồng End-to-End trên Android Emulator `Pixel_7`:** 100%
* **Kiểm thử trên điện thoại Android thật, quét MobSF & hồ sơ bàn giao cuối (`AC-02..AC-07`):** ~35%
* **Tổng tiến độ toàn dự án MVP:** **~75%**

---

## 4. Kết quả kiểm thử và minh chứng hiện có

### 4.1. Kết quả kiểm thử tự động đã thực thi (2026-12-07)
- **Phân tích tĩnh Flutter (`flutter analyze --no-pub`):** `No issues found!` (0 lỗi, 0 cảnh báo).
- **Kiểm thử đơn vị & widget Flutter (`flutter test`):** **`+3: All tests passed!` (00:02)** — gồm kiểm thử màn hình đăng nhập (`widget_test`), chống ghi đè đáp án lệch thứ tự (`PendingAnswers`) và tích lũy thời gian xem từng câu (`QuestionTimers`).
- **Phân tích tĩnh Python (`ruff check backend dashboard tests`):** `All checks passed!`.
- **Kiểm thử Backend & Dashboard (`pytest backend dashboard -v`):** **`3 passed, 1 skipped` trong 8.62s**:
  - `backend/test_rules.py::test_warning_boundaries_and_single_point_per_rule` — **PASSED** (kiểm chứng đủ ngưỡng biên `R01–R04`).
  - `dashboard/test_app.py::DashboardTest::test_student_token_is_rejected` — **PASSED** (chặn thí sinh đăng nhập Dashboard).
  - `dashboard/test_app.py::DashboardTest::test_teacher_reviews_and_filters_results` — **PASSED** (đăng nhập giảng viên, hiển thị cảnh báo, lọc bài có cảnh báo, đăng xuất).
  - `backend/test_expiry.py::test_expiry_persists_even_when_first_late_event_is_rejected` — **SKIPPED** (chỉ chạy khi truyền `BACKEND_TEST_DATABASE_URL` trỏ tới PostgreSQL thử nghiệm có quyền tạo schema; đã qua trong lần kiểm thử PostgreSQL 17.9 trước đó theo `mvp-thi-trac-nghiem.md`).
- **Hạ tầng Docker Compose (`docker compose up --build -d` & `docker compose ps`):** **4/4 container hoạt động ổn định** (`atbmtt-db-1` healthy, `atbmtt-api-1` up, `atbmtt-gateway-1` healthy trên cổng `8443`, `atbmtt-dashboard-1` up trên `127.0.0.1:8501`), xuất chứng chỉ CA nội bộ `./demo-root.crt` thành công.
- **Kiểm thử nghiệm thu hộp đen qua HTTPS (`tests/test_acceptance.py`):** **`Ran 2 tests in 3.496s — OK`**:
  - `test_exam_roles_repeat_operations_and_warning` — **OK** (2 yêu cầu mở phiên đồng thời trên 1 thiết bị, 2 biến thể đề khác nhau, phân quyền `401/403/404/409`, cảnh báo `R03` đúng ngưỡng 1 vs 2 lượt chuyển nền, gửi lặp đáp án/sự kiện/nộp bài idempotent).
  - `test_r01_r02_and_r04_warning_boundaries` — **OK** (biên `R01` `1999ms`, `R02` 5 lần đổi + retry không kích hoạt vs lần đổi thứ 6 kích hoạt, `R04` tín hiệu `root` tính 1 điểm bất thường).

- **Kiểm thử luồng thực tế End-to-End trên Android Emulator `Pixel_7`:** Đăng nhập tài khoản giả lập `student1` qua HTTPS (`https://10.0.2.2:8443`), xác nhận thông báo quyền riêng tư tiếng Việt (nút bắt đầu bị khóa khi chưa tick), trả lời 4 câu (`Trạng thái: Đã lưu (4/20 câu)`), nộp bài nhận điểm `4/20`, và đối chiếu đồng bộ tức thời trên Dashboard Streamlit (`ccf1e0ff-aa32-4a7f-964b-f99f6cc63b26`, điểm `4/20`, điểm bất thường `0`).

### 4.2. Hình ảnh minh chứng thực tế
- **Hình 1:** Kết quả phân tích tĩnh & kiểm thử đơn vị (`ruff`, `pytest`, `flutter analyze`).  
  ![Kiểm thử tĩnh và đơn vị](evidence/01-test-lint-pytest-analyze.jpg)
- **Hình 2:** Khởi chạy 4 container Docker Compose, xuất CA nội bộ và kiểm thử nghiệm thu HTTPS (`test_acceptance.py` — 2/2 OK; tài khoản/mật khẩu giả lập demo).  
  ![Docker Compose và Acceptance HTTPS](evidence/02-docker-acceptance-https.jpg)
- **Hình 3 – Hình 6:** Luồng thí sinh đầy đủ trên Android Emulator `Pixel_7` (Đăng nhập → Thông báo quyền riêng tư tiếng Việt → Màn hình làm bài & trạng thái đã lưu → Kết quả `4/20`).  
  ![Đăng nhập App](evidence/03-app-login.png)
  ![Thông báo quyền riêng tư](evidence/04-app-privacy-notice.png)
  ![Màn hình làm bài](evidence/05-app-exam-screen.png)
  ![Màn hình kết quả](evidence/06-app-result-screen.png)
- **Hình 7:** Dashboard giảng viên Streamlit (`http://localhost:8501`) cập nhật đồng bộ kết quả `4/20` của `student1` vừa nộp từ App Android cùng các phiên có cảnh báo bất thường (`1` và `3`).  
  ![Dashboard giảng viên](evidence/07-dashboard-results.png)

---

## 5. Threat Model sơ bộ, hạn chế đã nhận diện và kế hoạch giai đoạn tới

### 5.1. Bảng Threat Model sơ bộ
| Mối đe dọa | Biện pháp đã áp dụng trong MVP | Giới hạn đã nhận diện (cần lưu ý/nâng cấp) |
| --- | --- | --- |
| Chia sẻ đáp án theo thứ tự A/B/C/D | Xáo trộn thứ tự câu & đáp án phía server (`SystemRandom`); ẩn `correct_choice_id`. | Thí sinh vẫn có thể trao đổi nội dung chữ của câu hỏi nếu có người hỗ trợ bên ngoài. |
| Chụp / quay màn hình đề thi | Bật `FLAG_SECURE` ở cửa sổ thi. | Không chặn được camera ngoài chụp lại màn hình; hành vi có thể khác nhẹ giữa một số dòng máy Android. |
| Mở nhiều phiên thi trên 1 thiết bị | Mã thiết bị giả danh (`ANDROID_ID` hash + HMAC) + khóa giao dịch + Partial Unique Index. | Thiết bị bị chỉnh sửa sâu (root/hook) có thể giả mạo `ANDROID_ID`. |
| Chuyển app tra cứu tài liệu / dùng máy root | Theo dõi vòng đời `paused` (`R03`) và kiểm tra tệp `su` (`R04`); tách cảnh báo khỏi điểm để giảng viên rà soát. | Cuộc gọi đến hoặc thông báo hệ thống có thể gây chuyển nền; kiểm tra `su` cơ bản chưa phát hiện Magisk ẩn hoặc Frida. |
| Nghe lén, giả mạo yêu cầu, truy cập bài người khác | HTTPS bắt buộc (tắt cleartext), JWT có hạn dùng, kiểm tra vai trò & chủ sở hữu từng endpoint, bí mật nằm ngoài repo (`.env`). | Bản demo dùng Local CA trong chế độ debug; chưa có Certificate Pinning và Play Integrity (thuộc lộ trình nâng cấp). |

### 5.2. Các điểm tồn đọng cần hoàn thiện trước khi bảo vệ cuối kỳ
1. **Kiểm chứng thực tế trên điện thoại Android thật (`AC-01` → `AC-05`):** Ghi rõ model máy, phiên bản hệ điều hành, quay video bằng thiết bị ngoài chứng minh `FLAG_SECURE`, khóa phiên trùng thiết bị và cảnh báo rời app `R03`.
2. **Quét bảo mật tĩnh bằng MobSF (`AC-06`):** Quét bản cơ sở (Baseline), xử lý cấu hình build Release ký keystore riêng (loại bỏ cảnh báo `android:debuggable="true"` của bản debug) và quét lại bản bàn giao cuối để đạt 0 lỗi High/Critical nhóm lưu trữ & truyền tải.
3. **Hoàn thiện xử lý ca biên nâng cao:** Xử lý tự chuyển về màn hình đăng nhập nếu JWT hết hạn giữa chừng và nâng cấp kiểm tra dấu hiệu root/test-keys.
4. **Hoàn tất bộ hồ sơ bàn giao (`AC-07`):** Hoàn thiện báo cáo cuối kỳ, ma trận nghiệm thu chi tiết, slide bảo vệ và diễn tập kịch bản demo 10 phút.

### 5.3. Lộ trình thực hiện giai đoạn tiếp theo
| Giai đoạn | Công việc trọng tâm | Đầu ra cần đạt |
| --- | --- | --- |
| **Giai đoạn 1 (Ngay sau báo cáo tiến độ)** | Chạy thử đầy đủ trên 1–2 máy Android thật qua mạng LAN; chạy quét MobSF lần 1 (Baseline). | Video/ảnh `AC-01..AC-05` + báo cáo MobSF cơ sở. |
| **Giai đoạn 2 (Hoàn thiện bản bàn giao MVP)** | Khắc phục cảnh báo MobSF, chuẩn bị bản APK bàn giao, chạy lại toàn bộ kiểm thử tự động & thủ công. | APK đạt `AC-06`, cập nhật kế hoạch và chuyển `docs/plans/active/mvp-thi-trac-nghiem.md` sang `completed/`. |
| **Giai đoạn 3 (Tổng duyệt & bảo vệ)** | Hoàn thiện báo cáo cuối kỳ, slide, phụ lục GDPR/Threat Model và diễn tập demo 10 phút. | Bộ nộp hoàn chỉnh, người khác dựng lại được theo `README.md`. |
| **Mở rộng *(nếu còn thời gian — Tuần 3–10 PRD)*** | Certificate Pinning, Play Integrity, web quản trị câu hỏi/đề thi, tự động xóa dữ liệu theo hạn 14/30 ngày (GDPR Điều 17), CI/CD. | Phiên bản sẵn sàng triển khai lớp học thực tế. |
