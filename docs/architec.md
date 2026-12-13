# Kiến trúc hệ thống thi trắc nghiệm

**Trạng thái:** Kiến trúc đã triển khai và gia cố bảo mật (MVP + M6–M8).

Tài liệu diễn giải yêu cầu FR-01–FR-08, tiêu chí AC-01–AC-07 và lộ trình nâng cấp M6–M8 trong [PRD v1.0](product/PRD-Thi-trac-nghiem.docx). Tiến độ và bằng chứng kiểm thử được ghi trong [kế hoạch MVP](plans/active/mvp-thi-trac-nghiem.md) và [kế hoạch gia cố bảo mật M6–M8](plans/active/security-hardening-and-m6-m8.md).

## 1. Thành phần và ranh giới

Caddy 2 (TLS + Security Headers + giới hạn body 1MB) là cổng HTTPS duy nhất. FastAPI là đầu mối nghiệp vụ và bảo mật cho App Android và Next.js BFF. PostgreSQL 17 nằm trong mạng Docker nội bộ cô lập (`db-internal: internal: true`).

```mermaid
flowchart LR
    Student["Thí sinh"] --> Android["App Flutter Android\n(FLAG_SECURE, Keystore Queue, Cert Pinning)"]
    Teacher["Giảng viên"] --> Web["Next.js BFF Dashboard\n(__Host Cookies, Ed25519 Verify)"]
    Android -->|"HTTPS :8443"| Gateway["Caddy 2 Gateway\n(HSTS, CSP, nosniff)"]
    Web -->|"HTTPS nội bộ"| Gateway
    Gateway -->|"HTTP nội bộ :8000"| API["FastAPI Backend (non-root)\n(EdDSA JWT, Refresh Rotation, Dual-Lock, Audit Chain)"]
    API -->|"db-internal"| DB[("PostgreSQL 17")]
    Seed["Dữ liệu đề mẫu · 20 câu"] --> DB
```

| Thành phần | Trách nhiệm | Phụ trách |
| --- | --- | --- |
| Flutter/Dart trên Android | Đăng nhập + tự refresh token (single-flight), thông báo quyền riêng tư, đề và đồng hồ. Lưu bền vững hàng đợi đáp án/sự kiện trong Keystore, Certificate Pinning, `FLAG_SECURE`, phát hiện root mở rộng. | TV1 |
| FastAPI | Xác thực JWT `Ed25519` (`EdDSA`), Refresh Token Rotation + Reuse Detection, thu hồi phiên (`/auth/logout`), chống phát lại nonce, Rate-Limit 3 tầng trên PostgreSQL, khóa kép `(student_id, exam_id)` & `device_key`, quota, Tamper-Evident `audit_logs`, GDPR retention/erasure, Play Integrity pluggable, phân tích M7–M8. | TV2 |
| PostgreSQL 17 | Lưu tài khoản, đề, phiên, biến thể, đáp án, sự kiện, refresh/revoked tokens, rate-limit attempts, nonces và chuỗi băm `audit_logs` trong mạng cô lập. | TV2 |
| Next.js BFF (và Streamlit dự phòng) | Xác minh chữ ký JWT bằng Public Key `Ed25519`, tự xoay vòng cookie `__Host-`, rà soát kết quả/cảnh báo, xuất CSV an toàn và tạo đề (kèm `max_attempts`). | TV3 |

Môi trường demo dùng PostgreSQL 17 qua Docker Compose với container không đặc quyền (`non-root`, `cap_drop: ALL`). Play Integrity chạy kiến trúc pluggable (`disabled`/`mock`/`google`), mặc định ở chế độ demo. iOS thuộc lộ trình M9.

## 2. Luồng thi và vòng đời phiên

1. **Mở phiên.** FastAPI kiểm tra JWT, quyền đối với đề và việc xác nhận thông báo quyền riêng tư. Máy chủ dùng mã thiết bị giả danh để giới hạn một phiên hoạt động trên mỗi thiết bị. Cùng tài khoản trên cùng thiết bị được mở lại phiên đang thi. Yêu cầu tạo thêm phiên hoạt động bị từ chối.
2. **Cấp biến thể.** Máy chủ xáo trộn thứ tự câu hỏi và lựa chọn, lưu theo phiên rồi trả nội dung đề và ID lựa chọn. Đáp án đúng được giữ ở máy chủ. Mở lại phiên trả cùng biến thể và hạn nộp.
3. **Lưu bài.** App gửi lựa chọn và hiển thị trạng thái lưu. API kiểm tra chủ phiên, thời hạn và lựa chọn thuộc biến thể. Khi mất mạng, đồng hồ vẫn chạy và app báo dữ liệu chưa đồng bộ. Máy chủ quyết định dữ liệu nào đã được nhận đúng hạn.
4. **Chốt bài.** Máy chủ chấm các lựa chọn hợp lệ đã nhận đúng hạn. Mỗi câu đúng được một điểm, câu sai hoặc bỏ trống được 0. Khi app gửi lại yêu cầu nộp sau khi đã chốt, API trả kết quả đã lưu.
5. **Rà soát.** Giảng viên xem điểm, trạng thái và cảnh báo trên Streamlit. Cảnh báo có lý do, giá trị quan sát và ngưỡng để giảng viên xem xét. Điểm bài không bị trừ tự động.

| Trạng thái | Hành vi |
| --- | --- |
| Đang thi | Người sở hữu có thể mở lại và lưu lựa chọn hợp lệ trong hạn. |
| Đã nộp | Khóa chỉnh sửa lựa chọn và giữ kết quả đã chốt khi nộp lại. |
| Hết giờ | Khóa chỉnh sửa và chấm từ các lựa chọn hợp lệ đã nhận đúng hạn. |

Việc kiểm tra và tạo phiên phải nhất quán khi có hai yêu cầu đồng thời trên cùng thiết bị. Trạng thái, hạn nộp và điểm cũng phải nhất quán khi lưu đáp án, nộp bài và hết giờ xảy ra gần nhau. **Hướng triển khai đề xuất** là dùng giao dịch và ràng buộc dữ liệu trong PostgreSQL. Thiết kế chi tiết cần làm rõ thời điểm chốt phiên hết hạn và cách xử lý các yêu cầu đến sát hạn.

## 3. Mô hình dữ liệu logic

| Dữ liệu | Nội dung và liên kết |
| --- | --- |
| Tài khoản và quyền | Tài khoản, vai trò, phạm vi đề được truy cập, phiên bản và thời điểm xác nhận thông báo quyền riêng tư. |
| Đề và câu hỏi | Cấu hình đề, danh sách câu, các lựa chọn và đáp án đúng phía máy chủ. |
| Phiên và biến thể | Thí sinh, đề, mã thiết bị giả danh, hạn nộp, trạng thái, thứ tự câu và lựa chọn của phiên. |
| Lựa chọn và điểm | Lựa chọn hợp lệ đã nhận theo phiên và câu hỏi, cùng điểm đã chốt. |
| Sự kiện và cảnh báo | Sự kiện gắn với phiên, có ID để loại trùng, loại và thời điểm nhận. Cảnh báo lưu quy tắc, giá trị quan sát và ngưỡng. |

Tên bảng, cột và ràng buộc vật lý được xác định khi triển khai thiết kế dữ liệu.

## 4. Bảo mật và quyền riêng tư

- **Quyền ở API.** Xác minh JWT có hạn dùng và kiểm tra quyền theo vai trò, đề và phiên. Thí sinh truy cập phiên của mình. Dashboard đọc dữ liệu trong phạm vi giảng viên được giao.
- **Dữ liệu thiết bị.** Token lưu trong vùng lưu trữ bảo mật Android. Hàng đợi sự kiện giữ dữ liệu tối thiểu. Mã giả danh dẫn xuất từ Android ID theo phạm vi ứng dụng được dùng để giới hạn phiên. Model chỉ dùng trong hồ sơ kiểm thử. IP không dùng làm khóa thiết bị.
- **Bảo vệ màn hình.** Áp dụng `FLAG_SECURE` ở cửa sổ thi. Kiểm chứng trên máy Android demo bằng cách xác nhận nội dung đề không xuất hiện trong ảnh hoặc video. Thao tác bị hệ điều hành chặn không bắt buộc có log.
- **Sự kiện và cảnh báo.** App ghi tín hiệu trong phiên, gồm lượt chuyển nền và dấu hiệu root cơ bản. API kiểm quyền, loại trùng theo ID và áp dụng R01–R04 theo PRD. Tín hiệu từ thiết bị có giới hạn và được dùng để hỗ trợ rà soát.
- **Tối thiểu hóa và lưu giữ.** Ứng dụng hoạt động không cần camera, micro hoặc dữ liệu sinh trắc học. Giữ bí mật ngoài repo và giới hạn truy cập nhật ký. Thời hạn lưu, kênh liên hệ và quy trình xóa cần được người phụ trách xác nhận trước khi sử dụng dữ liệu thật.

## 5. Hợp đồng tích hợp

[Hợp đồng API MVP](API_CONTRACT.md) quy định dữ liệu, quyền, mã lỗi và hành vi gửi lại cho đăng nhập, lấy đề, mở hoặc tiếp tục phiên, lưu lựa chọn, gửi sự kiện, nộp bài và đọc kết quả. Hợp đồng cũng ghi quy tắc kiểm hạn, đồng bộ lựa chọn sau khi mất mạng và tiếp nhận sự kiện khi phiên đã đóng.

## 6. Kiểm chứng kiến trúc

| Ranh giới | Bằng chứng dự kiến |
| --- | --- |
| Biến thể và chấm điểm | Demo hai tài khoản nhận hai biến thể, mở lại không đổi đề, payload không lộ đáp án đúng và điểm khớp với bài mẫu. |
| Phân quyền và khóa phiên | Ca đọc hoặc ghi ngoài phạm vi bị từ chối. Hai yêu cầu đồng thời trên cùng thiết bị chỉ tạo một phiên hoạt động, phiên hợp lệ vẫn dùng được. |
| Hạn nộp và yêu cầu lặp | Thử lưu sau hạn, nộp lặp, gửi lại cùng ID sự kiện và mất mạng. Đối chiếu điểm, đáp án và số sự kiện lưu ở máy chủ. |
| Bảo vệ màn hình và cảnh báo | Kiểm chứng chụp hoặc ghi màn hình trên Android thật. Một lượt chuyển nền chưa kích hoạt R03, hai lượt kích hoạt đúng lý do. |
| Bàn giao | Lưu bản build, kết quả MobSF và chứng cứ theo AC-06–AC-07. |
