# Product

<!-- impeccable:product-schema 1 -->

## Platform

android

App thí sinh dùng Flutter/Material 3 trên Android. Bảng điều khiển giảng viên dùng Next.js. Hai giao diện gọi FastAPI qua HTTPS/JSON; FastAPI quản lý dữ liệu PostgreSQL.

## Users

| Người dùng | Nhu cầu chính | Kết quả cần thấy |
| --- | --- | --- |
| Thí sinh được phân công đề | Đọc thông báo quyền riêng tư, làm đúng đề trong thời hạn và biết lựa chọn đã được lưu hay chưa | Biến thể ổn định khi tiếp tục phiên, đồng hồ theo giờ máy chủ và kết quả đã chốt |
| Giảng viên được phân công đề | Theo dõi phiên, xem điểm và rà soát cảnh báo có căn cứ | Phân biệt phiên đang thi và phiên đã chốt; đọc được lý do, giá trị quan sát và ngưỡng cảnh báo |

## Product Purpose

ATBMTT là ứng dụng thi trắc nghiệm trực tuyến cho đồ án An toàn và bảo mật thông tin, áp dụng Privacy by Design. Thành công của luồng thi là điểm phản ánh các lựa chọn hợp lệ được máy chủ nhận trong hạn. Thành công của luồng rà soát là giảng viên hiểu vì sao một cảnh báo xuất hiện và có thể tự xem xét.

## Operating Context

- Demo dùng tài khoản và đề giả lập. Android thật là môi trường kiểm chứng bảo vệ màn hình và hành vi chuyển nền.
- Dashboard giảng viên hỗ trợ đầy đủ quản trị ca thi (tạo đề từ Word `.docx` / Excel `.xlsx` / CSV / JSON hoặc soạn trực tiếp, vòng đời đề `Bản nháp → Đang mở thi → Đã đóng`, phân công thí sinh, quản lý/khóa tài khoản thí sinh, giám sát trực tiếp mỗi 5 giây, thu hồi phiên khẩn cấp, xuất CSV, xác minh Audit Log HMAC-SHA256, phân tích thống kê M7–M8 và quản trị GDPR).
- iOS (`M9`) thuộc lộ trình sau phạm vi đồ án hiện tại.

## Capabilities and Constraints

- Giữ phân quyền tại API. Thí sinh truy cập phiên của mình và đề được giao. Giảng viên xem kết quả trong phạm vi được giao. Token Android lưu trong vùng bảo mật. Đáp án đúng nằm phía máy chủ đối với luồng thí sinh.
- Giữ bước xác nhận phiên bản thông báo quyền riêng tư trước khi mở phiên. Dùng mã thiết bị giả danh; mỗi thiết bị có tối đa một phiên hoạt động. Cùng tài khoản, đề và thiết bị tiếp tục cùng biến thể và hạn nộp.
- Giữ đồng hồ theo dữ liệu máy chủ. Khi mất mạng, thời gian tiếp tục chạy và UI cho biết lựa chọn chưa đồng bộ. Điểm do máy chủ chốt từ lựa chọn hợp lệ nhận trong hạn, mỗi câu đúng một điểm.
- Giữ bảo vệ cửa sổ thi bằng `FLAG_SECURE`. App hoạt động không cần camera, micro hay sinh trắc học. Tín hiệu chuyển nền và root phục vụ rà soát; cảnh báo không tự trừ điểm.

### Thuật ngữ

| Dùng trong UI | Nghĩa |
| --- | --- |
| Đề thi / biến thể | Cấu hình kỳ thi / thứ tự câu hỏi và lựa chọn cố định trong một phiên |
| Phiên thi | Lượt làm bài do API cấp, có chủ phiên và hạn nộp |
| Đang thi / Đã nộp / Hết giờ / Đã thu hồi | `active` / `submitted` / `expired` / `revoked` |
| Bản nháp / Chờ mở / Đang mở thi / Đã đóng | Trạng thái hiệu lực ca thi `draft` / `scheduled` / `published` / `closed` theo giờ máy chủ PostgreSQL (`opens_at` / `closes_at`) |
| Lựa chọn đã lưu / chưa đồng bộ | Có xác nhận từ máy chủ / còn chờ xác nhận |
| Điểm bài / điểm bất thường | Kết quả chấm bài / số quy tắc R01–R04 được kích hoạt (0–4) |
| Cảnh báo | Tín hiệu kèm lý do, giá trị quan sát và ngưỡng để giảng viên rà soát |

### Quyết định đã chốt

- Tạo đề (kèm cấu hình `max_attempts`) và xuất CSV nằm trong phạm vi bản nộp cuối cùng (đã triển khai từ M7) với quyền hạn chỉ dành cho tài khoản `teacher`.
- Chính sách dữ liệu demo & GDPR Điều 5/17: giữ dữ liệu sự kiện chống gian lận tối đa 14 ngày, phiên/bài làm tối đa 30 ngày, hỗ trợ xóa tự động (`retention`) và xóa theo yêu cầu `student_id`. Trước khi vận hành với sinh viên thật ngoài môn học, đơn vị tổ chức thi sẽ phê duyệt văn bản pháp lý chính thức theo Điều 6.
- Play Integrity (M6) triển khai theo kiến trúc pluggable (`disabled`/`mock`/`google`), mặc định chạy chế độ demo/mock cho đồ án môn học vì không sử dụng tài khoản Google Play Console trả phí.

## Evidence on Hand

- [Yêu cầu sản phẩm](docs/product/README.md), [kế hoạch và tiêu chí nghiệm thu](docs/plans/active/mvp-thi-trac-nghiem.md).
- [Kiến trúc mục tiêu](docs/architec.md), [hợp đồng tích hợp](docs/API_CONTRACT.md), [bản đồ giao diện](docs/UI_ARCHITECTURE.md).
