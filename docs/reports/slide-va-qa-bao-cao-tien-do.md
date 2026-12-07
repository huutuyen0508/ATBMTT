# DÀN Ý SLIDE THUYẾT TRÌNH & BỘ CÂU HỎI PHẢN BIỆN (Q&A)
## Báo cáo tiến độ đồ án môn An toàn và bảo mật thông tin

**Thành viên & phân công:**
- **TV1 (Mobile Android):** Nguyễn Hữu Lộc
- **TV2 (Backend & PostgreSQL):** Nguyễn Hữu Tuyến
- **TV3 (Dashboard, QA & Tài liệu):** Trần Đức Mạnh

**Thời lượng thuyết trình gợi ý:** 7–10 phút (8 slide gọn, tập trung vào bảo mật & minh chứng thực tế)

---

## PHẦN 1 — DÀN Ý SLIDE CHI TIẾT (8 SLIDE)

### Slide 1: Trang bìa
- **Tiêu đề:** Ứng dụng thi trắc nghiệm trực tuyến chống gian lận theo nguyên tắc *Privacy by Design*
- **Phụ đề:** Báo cáo tiến độ đồ án môn An toàn và bảo mật thông tin
- **Thông tin:**
  - **TV1 (Mobile Android):** Nguyễn Hữu Lộc
  - **TV2 (Backend & PostgreSQL):** Nguyễn Hữu Tuyến
  - **TV3 (Dashboard, QA & Tài liệu):** Trần Đức Mạnh
  - Ngày báo cáo: 07/12/2026.
- **Lời nói gợi ý (30s):** Giới thiệu tên đề tài và điểm nhấn cốt lõi: chống gian lận trên Android **nhưng không dùng camera, micro hay sinh trắc học**.

### Slide 2: Bài toán & Định hướng *Privacy by Design*
- **Nội dung trên slide:**
  - Vấn đề: Hệ thống thi trực tuyến dùng camera/micro gây xâm phạm đời tư và rủi ro lộ dữ liệu cá nhân.
  - 4 trụ cột thiết kế: *(1) Không camera/micro*, *(2) Server-Authoritative*, *(3) Minh bạch trước khi thi (Thông báo quyền riêng tư)*, *(4) Tách điểm thi khỏi cảnh báo*.
  - Bảng mini đối chiếu GDPR (Điều 5, 6, 13, 25; Điều 17 ở lộ trình mở rộng).
- **Lời nói gợi ý (1 phút):** Giải thích ngắn vì sao nhóm chọn cách tiếp cận tối thiểu hóa dữ liệu thay vì giám sát toàn diện.

### Slide 3: Kiến trúc hệ thống & Luồng dữ liệu
- **Nội dung trên slide:**
  - Sơ đồ 4 thành phần: `Flutter Android App` ↔ `Caddy HTTPS (:8443)` ↔ `FastAPI` ↔ `PostgreSQL 17`, và `Streamlit Dashboard (:8501)` ↔ `Caddy HTTPS`.
  - Bảng tóm tắt 9 endpoint `/api/v1` (nhóm theo: Xác thực, Đề & Quyền riêng tư, Phiên & Bài làm, Sự kiện & Chấm điểm, Kết quả giảng viên).
- **Lời nói gợi ý (1 phút):** Nhấn mạnh mọi quyết định quan trọng (đề, đáp án đúng, đồng hồ, điểm, cảnh báo) đều nằm ở máy chủ, client không bao giờ nhận đáp án đúng.

### Slide 4: Các cơ chế An toàn & Bảo mật đã cài đặt (Trọng tâm ăn điểm)
- **Nội dung trên slide (chia 2 cột — Backend/DB và Android):**
  - **Backend & PostgreSQL:**
    - Mật khẩu `scrypt` + muối 16 byte + chống *timing attack* khi sai tài khoản.
    - JWT `HS256` (`>= 32B secret`, hạn 2h) + kiểm tra lại quyền/phạm vi đề ở DB.
    - Khóa thiết bị 1 phiên/máy: `pg_advisory_xact_lock` + Partial Unique Index (`WHERE status = 'active'`).
    - Idempotency (`mutation_id`, `event_id`) & chốt hết hạn theo giờ PostgreSQL (`clock_timestamp()`).
  - **Android & Truyền tải:**
    - Bắt buộc HTTPS (`usesCleartextTraffic=false`, `allowBackup=false`, lưu token bằng `flutter_secure_storage`).
    - `FLAG_SECURE` chặn chụp/quay màn hình trong phiên thi.
    - Giả danh hóa `ANDROID_ID` (SHA-256 ở client + HMAC-SHA256 ở server).
    - Không có ô nhập văn bản → loại bỏ bề mặt dán đáp án.
- **Lời nói gợi ý (1.5 phút):** Trình bày mạch lạc từng lớp phòng thủ từ tầng truyền tải, xác thực, dữ liệu đến thiết bị.

### Slide 5: 4 quy tắc cảnh báo bất thường (`R01–R04`) & Xử lý mất mạng
- **Nội dung trên slide:**
  - Bảng 4 quy tắc: `R01` (< 2000ms lần chọn đầu, có tích lũy thời gian xem từng câu), `R02` (> 5 lần đổi đáp án đã lưu, không tính lần đầu & retry), `R03` (≥ 2 lần rời app xuống nền), `R04` (phát hiện `su_binary`, tính tối đa 1 lần).
  - Mỗi quy tắc = +1 điểm bất thường (tối đa 4), **không tự động trừ điểm**.
  - Cơ chế mất mạng: đồng hồ vẫn chạy, hiển thị số lựa chọn chưa đồng bộ, tự gửi lại khi có mạng mà không ghi đè lựa chọn mới hơn.
- **Lời nói gợi ý (1 phút):** Giải thích vì sao phải tách cảnh báo khỏi điểm để tránh oan cho thí sinh khi có cuộc gọi đến hoặc lỗi mạng.

### Slide 6: Tiến độ hiện tại & Phân công nhóm
- **Nội dung trên slide:**
  - Thanh tiến độ: Tài liệu & API Contract (~95%) · Mã nguồn MVP (~95%) · Kiểm thử máy thật & MobSF (~25%) · **Tổng thể MVP ~70%**.
  - Bảng phân công 3 thành viên (TV1 Mobile, TV2 Backend/DB, TV3 Dashboard/Security/QA) và các phần đã hoàn thành.
- **Lời nói gợi ý (1 phút):** Trung thực về mức độ hoàn thành — mạnh ở thiết kế & code lõi, rõ ràng những gì còn ở chặng kiểm chứng thực tế.

### Slide 7: Minh chứng chạy thử & Kiểm thử tự động
- **Nội dung trên slide:**
  - **Ảnh 1:** Kết quả pass của bộ kiểm thử tự động (`ruff`, `pytest`, `test_acceptance.py` qua HTTPS, `flutter analyze`, `flutter test`).
  - **Ảnh 2:** Màn hình **Dashboard Streamlit** hiển thị điểm & chi tiết cảnh báo `R01–R04`.
  - **Ảnh 3:** Màn hình **App Android** (Thông báo quyền riêng tư + 2 biến thể đề khác nhau / minh chứng `FLAG_SECURE` nếu đã quay).
- **Lời nói gợi ý (1.5–2 phút):** Nếu được phép demo nhanh trực tiếp, mở Dashboard `http://localhost:8501` lọc bài có cảnh báo và chỉ rõ từng trường thông tin.

### Slide 8: Hạn chế hiện tại & Kế hoạch hoàn thiện
- **Nội dung trên slide:**
  - 4 việc cần làm tiếp để chốt đồ án:
    1. Kiểm chứng trên điện thoại Android thật (`FLAG_SECURE`, rời app, 2 máy thi đồng thời).
    2. Quét **MobSF** lần 1 (cơ sở) → chuyển sang bản build Release ký keystore riêng → quét lại đạt chuẩn `AC-06` (0 High/Critical).
    3. Hoàn thiện xử lý ca biên (JWT hết hạn giữa phiên, tăng cường kiểm tra root).
    4. Hoàn thiện báo cáo cuối kỳ, ma trận nghiệm thu `AC-01..AC-07` và tổng duyệt demo 10 phút.
  - Định hướng mở rộng sau MVP (nếu đủ thời gian): Certificate Pinning, Play Integrity, quản trị đề web, xóa dữ liệu tự động theo GDPR Điều 17.
- **Lời nói gợi ý (1 phút):** Kết thúc gọn gàng, cảm ơn giảng viên và mời đặt câu hỏi.

---

## PHẦN 2 — BỘ CÂU HỎI & TRẢ LỜI PHẢN BIỆN (Q&A)

### Câu 1: *Tại sao nhóm không dùng camera hoặc AI nhận diện khuôn mặt để chống gian lận cho "chắc"?*
- **Trả lời gợi ý:** Theo nguyên tắc **tối thiểu hóa dữ liệu (GDPR Điều 5)** và **Privacy by Design (Điều 25)**, thu hình ảnh/âm thanh/sinh trắc học mang rủi ro rất lớn về lộ lọt không gian sống và dữ liệu nhạy cảm của sinh viên, đồng thời tốn hạ tầng lưu trữ và phát sinh nhiều báo động sai (ánh sáng yếu, góc quay). Nhóm chọn tập trung vào các biện pháp kỹ thuật ít xâm phạm nhưng thực tế: xáo trộn đề phía server, khóa 1 phiên/thiết bị, `FLAG_SECURE`, và 4 tín hiệu hành vi tối thiểu để giảng viên rà soát. Nhóm cũng ghi rõ giới hạn này trong Threat Model.

### Câu 2: *Vì sao lại dùng `ANDROID_ID` băm làm khóa thiết bị mà không dùng địa chỉ IP?*
- **Trả lời gợi ý:** Trong phòng thi hoặc Wi-Fi trường học, nhiều thí sinh dùng chung 1 địa chỉ IP công cộng (NAT), hoặc thí sinh dùng 4G có IP thay đổi liên tục khi di chuyển/mất sóng — nếu dùng IP làm khóa thiết bị sẽ chặn nhầm thí sinh khác hoặc phá hỏng khả năng mở lại phiên. Nhóm dùng `Settings.Secure.ANDROID_ID` (theo phạm vi ứng dụng) rồi băm **2 lớp**: SHA-256 ở client và HMAC-SHA256 kèm secret ở server để vừa khóa được phiên trên thiết bị, vừa không lưu định danh thô trong database.

### Câu 3: *`FLAG_SECURE` có chống được gian lận chụp đề 100% không?*
- **Trả lời gợi ý:** Không — nhóm nêu thẳng trong Threat Model là `FLAG_SECURE` chỉ chặn cơ chế chụp ảnh và quay màn hình ở mức hệ điều hành (và ẩn nội dung trong màn hình Recent Apps), **không chặn được dùng điện thoại thứ 2 chụp lại màn hình**. Vì vậy nhóm kết hợp thêm **xáo trộn thứ tự câu hỏi và đáp án theo từng phiên** để dù có chụp đề cũng giảm giá trị của việc truyền đáp án theo vị trí A/B/C/D.

### Câu 4: *Tại sao phát hiện rời app (`R03`) hay dấu hiệu root (`R04`) lại không tự động khóa bài hoặc trừ điểm luôn?*
- **Trả lời gợi ý:** Tín hiệu phía thiết bị luôn có khả năng báo động giả — ví dụ có cuộc gọi đến, thông báo hệ thống bật lên gây sự kiện `paused`, hoặc thiết bị cài ROM tùy biến bị nhận nhầm dấu hiệu root. Do đó nhóm **tách hoàn toàn điểm bài thi khỏi điểm bất thường**, lưu đầy đủ lý do, giá trị quan sát và ngưỡng để **giảng viên đối chiếu ngữ cảnh trước khi kết luận**, đảm bảo công bằng cho thí sinh.

### Câu 5: *Nếu thí sinh cố tình chỉnh lùi đồng hồ trên điện thoại thì có kéo dài được thời gian làm bài không?*
- **Trả lời gợi ý:** Không thể. Thứ nhất, trên app, đồng hồ đếm ngược dùng `Stopwatch` tính theo hiệu `deadline_at - server_time` ngay lúc mở phiên nên không phụ thuộc đồng hồ hệ thống của máy. Thứ hai, quan trọng hơn, **máy chủ mới là nơi quyết định hạn nộp**: mọi yêu cầu lưu đáp án hay gửi sự kiện đều khóa dòng phiên trong PostgreSQL và so sánh với `clock_timestamp()` của máy chủ. Nếu quá hạn, máy chủ tự động chốt trạng thái `expired`, chấm điểm theo các đáp án đã nhận đúng hạn và trả lỗi `409 session_closed`.

### Câu 6: *Hai người bấm đăng nhập mở phiên cùng một lúc trên cùng thiết bị (race condition) thì hệ thống xử lý thế nào?*
- **Trả lời gợi ý:** Nhóm bảo vệ ở **2 lớp** trong PostgreSQL:
  1. Ở tầng giao dịch: dùng `pg_advisory_xact_lock(hashtextextended(device_key, 0))` kết hợp `SELECT ... FOR UPDATE` để tuần tự hóa mọi yêu cầu mở phiên trên cùng một thiết bị.
  2. Ở tầng lược đồ DB: có chỉ mục duy nhất bán phần `CREATE UNIQUE INDEX sessions_active_device ON sessions (device_key) WHERE status = 'active'`.
  - Nhóm cũng đã viết bài kiểm thử đa luồng bằng `ThreadPoolExecutor` + `Barrier(2)` trong `tests/test_acceptance.py` để chứng minh 2 yêu cầu đến cùng thời điểm không thể tạo ra 2 phiên hoạt động song song.

### Câu 7: *Nếu mất mạng giữa chừng khi đang chọn đáp án hoặc app gửi lại yêu cầu bị trùng thì sao?*
- **Trả lời gợi ý:** Khi mất mạng, app lưu lựa chọn mới nhất của từng câu trong hàng đợi `PendingAnswers` kèm một mã `mutation_id` (UUID v4) ổn định và hiển thị rõ số lựa chọn chưa đồng bộ. Khi có mạng trở lại (nếu còn hạn), app tự động gửi lại với cùng `mutation_id`. Máy chủ kiểm tra bảng `answer_receipts`: nếu trùng `mutation_id` và cùng nội dung thì trả lại biên nhận cũ mà **không tăng `changed_count`** (tránh kích hoạt oan quy tắc `R02`); nếu dùng lại ID cũ cho nội dung khác thì trả lỗi `409 id_conflict`.

### Câu 8: *Sao đến giai đoạn báo cáo tiến độ vẫn chưa có kết quả quét MobSF cuối và chưa có Certificate Pinning / Play Integrity?*
- **Trả lời gợi ý:** Theo phạm vi đã chốt ngay từ đầu trong **PRD v1.0**, bản demo MVP tập trung hoàn thiện toàn bộ luồng lõi và 4 lớp bảo vệ cơ bản trước, sau đó bước tiếp theo ngay sau báo cáo tiến độ là chạy kiểm thử đầy đủ trên thiết bị Android thật và quét MobSF (kèm chuyển sang bản build Release ký keystore để loại bỏ cảnh báo `debuggable=true`). Certificate Pinning và Google Play Integrity nằm ở giai đoạn nâng cấp bảo mật `M6` sau khi chốt xong MVP.
