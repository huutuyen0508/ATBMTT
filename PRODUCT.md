# Product

<!-- impeccable:product-schema 1 -->

## Platform

android

App thí sinh dùng Flutter/Material 3 trên Android. Bảng điều khiển giảng viên chạy trên web bằng Streamlit. Hai giao diện gọi FastAPI qua HTTPS/JSON; FastAPI quản lý dữ liệu PostgreSQL.

## Users

| Người dùng | Nhu cầu chính | Kết quả cần thấy |
| --- | --- | --- |
| Thí sinh được phân công đề | Đọc thông báo quyền riêng tư, làm đúng đề trong thời hạn và biết lựa chọn đã được lưu hay chưa | Biến thể ổn định khi tiếp tục phiên, đồng hồ theo giờ máy chủ và kết quả đã chốt |
| Giảng viên được phân công đề | Theo dõi phiên, xem điểm và rà soát cảnh báo có căn cứ | Phân biệt phiên đang thi và phiên đã chốt; đọc được lý do, giá trị quan sát và ngưỡng cảnh báo |

## Product Purpose

ATBMTT là ứng dụng thi trắc nghiệm trực tuyến cho đồ án An toàn và bảo mật thông tin, áp dụng Privacy by Design. Thành công của luồng thi là điểm phản ánh các lựa chọn hợp lệ được máy chủ nhận trong hạn. Thành công của luồng rà soát là giảng viên hiểu vì sao một cảnh báo xuất hiện và có thể tự xem xét.

## Operating Context

- Demo dùng tài khoản và đề giả lập. Android thật là môi trường kiểm chứng bảo vệ màn hình và hành vi chuyển nền.
- Dashboard hiện có lọc cảnh báo, xuất CSV và tạo đề từ CSV/JSON. Tạo đề có API tương ứng nhưng tài liệu kiến trúc và kế hoạch MVP ban đầu xếp quản trị đề web vào lộ trình sau MVP.
- iOS, pinning, Play Integrity và xóa tự động thuộc lộ trình sau MVP.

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
| Đang thi / Đã nộp / Hết giờ | `active` / `submitted` / `expired` |
| Lựa chọn đã lưu / chưa đồng bộ | Có xác nhận từ máy chủ / còn chờ xác nhận |
| Điểm bài / điểm bất thường | Kết quả chấm bài / số quy tắc R01–R04 được kích hoạt (0–4) |
| Cảnh báo | Tín hiệu kèm lý do, giá trị quan sát và ngưỡng để giảng viên rà soát |

### Cần xác nhận

- [OPEN] Tạo đề và xuất CSV thuộc phạm vi phát hành nào?
- [OPEN] Trước khi dùng dữ liệu thật, ai phê duyệt cơ sở xử lý, thời hạn lưu, phạm vi truy cập, quy trình xóa và kênh liên hệ?

## Evidence on Hand

- [Yêu cầu sản phẩm](docs/product/README.md), [kế hoạch và tiêu chí nghiệm thu](docs/plans/active/mvp-thi-trac-nghiem.md).
- [Kiến trúc mục tiêu](docs/architec.md), [hợp đồng tích hợp](docs/API_CONTRACT.md), [bản đồ giao diện](docs/UI_ARCHITECTURE.md).
