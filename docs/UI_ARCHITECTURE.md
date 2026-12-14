# Kiến trúc giao diện ATBMTT

Tài liệu ánh xạ màn hình hiện có sang hợp đồng API. Cột trạng thái mô tả cách UI cần thể hiện từng kết quả khi triển khai hoặc sửa màn hình. Từ vựng và phạm vi nằm trong [PRODUCT.md](../PRODUCT.md), quy tắc trình bày nằm trong [DESIGN.md](../DESIGN.md).

## App thí sinh · Android

| Bề mặt / mode | Dữ liệu và thao tác | Loading / empty / error / permission |
| --- | --- | --- |
| Đăng nhập · Operate | `POST /auth/login`; khôi phục token bảo mật khi mở app | Chờ xác thực; thiếu thông tin giữ form; sai thông tin, hết phiên và giới hạn thử lại có hướng dẫn riêng; tài khoản sai vai trò không vào luồng thi |
| Danh sách đề · Operate | `GET /exams`; tên, thời lượng, chọn đề, làm mới | Phân biệt đang tải, chưa có đề được giao và tải thất bại; chỉ hiển thị đề API trả về |
| Chi tiết đề và xác nhận · Operate, nội dung thông báo · Read | `GET /exams/{exam_id}` lấy mục đích, dữ liệu thu, quyền truy cập, thời hạn lưu và liên hệ. `POST /exams/{exam_id}/sessions` gửi mã thiết bị giả danh và phiên bản đã xác nhận | Chờ tải hoặc mở phiên; thiếu thông báo thì chưa mở phiên; phiên bản cũ yêu cầu đọc lại; đề ngoài phạm vi báo không truy cập được; xung đột thiết bị giải thích đang có phiên khác |
| Phòng thi · Operate | Phiên trả biến thể cố định, lựa chọn đã lưu, `server_time` và `deadline_at`. `GET /sessions/{session_id}` đọc phiên. `PUT /sessions/{session_id}/answers/{question_id}` lưu lựa chọn. `POST /sessions/{session_id}/events` gửi tín hiệu trong phiên | Chờ tải phiên; đề không có câu là lỗi dữ liệu; hiển thị đang lưu, đã lưu hoặc chưa đồng bộ tại bài làm; lỗi quyền hoặc phiên đã đóng khóa thao tác ghi. Giữ bảo vệ màn hình trong cửa sổ thi |
| Nộp và xem kết quả · Operate | Xác nhận nộp, đếm câu đã chọn và câu bỏ trống; `POST /sessions/{session_id}/submit` trả trạng thái, điểm và tổng số câu | Chờ máy chủ xác nhận; lỗi mạng giữ ngữ cảnh để thử lại; khi còn giờ và còn lựa chọn chờ lưu, app yêu cầu đồng bộ trước khi nộp; sau hết giờ hiển thị kết quả máy chủ và báo nếu còn lựa chọn chưa đồng bộ |

**Vòng đời.** Đăng nhập → chọn đề → đọc và xác nhận thông báo → mở hoặc tiếp tục phiên → làm bài → nộp hoặc hết giờ → xem kết quả. Máy chủ chốt hết giờ khi thao tác tiếp theo quan sát hạn. Đồng hồ về 0 khóa chọn đáp án; màn hình chờ kết quả nếu chưa nhận phản hồi. Yêu cầu nộp lặp trả kết quả đã chốt.

**Lưu khi mất mạng.** UI hiện lựa chọn mới nhất mỗi câu và duy trì trạng thái chờ. Dùng lại `mutation_id` cho lần gửi lại cùng lựa chọn; lựa chọn mới có ID mới. Biên nhận cũ không xóa lựa chọn mới đang chờ. Đếm câu đã chọn trong hộp xác nhận và đếm câu đã lưu là hai số có thể khác nhau. Đồng hồ tiếp tục chạy khi offline.

## Bảng điều khiển giảng viên · Web

| Bề mặt / mode | Dữ liệu và thao tác | Loading / empty / error / permission |
| --- | --- | --- |
| Đăng nhập · Operate | Next.js gọi `POST /auth/login`; lưu token giảng viên trong cookie Secure, HttpOnly; đăng xuất xóa cookie | Chờ xác thực; form trống có nhãn; báo sai thông tin, giới hạn thử lại hoặc hết phiên; yêu cầu vai trò giảng viên |
| Kết quả và cảnh báo · Operate | `GET /exams` chọn đề (hỗ trợ mở trực tiếp qua `?exam=<id>` từ nút **Giám sát**) và `GET /exams/{exam_id}/results` tải bảng. Có làm mới thủ công, tự động tải lại mỗi 5 giây, lọc cảnh báo, thu hồi phiên khẩn cấp và xuất CSV tại dashboard | Phân biệt tải lần đầu, chưa có đề, chưa có phiên và lọc không khớp. Lỗi tải dùng thông báo lỗi; phản hồi thao tác hiện Toast Popup góc phải. Phiên đang thi có điểm và giờ chốt rỗng; ngoài phạm vi báo không truy cập được |
| Chi tiết rà soát · Operate | Mặc định đóng gọn khi vào/quay lại trang; chỉ mở khi giảng viên bấm **Chi tiết** trên 1 phiên, hiển thị R01–R04, lý do, quan sát, ngưỡng và có nút **Đóng** để thu gọn | Không có cảnh báo thì nói rõ trong phạm vi đang xem. Lỗi tải và quyền kế thừa từ kết quả đề |
| Tạo đề · Operate | `GET /students` lấy ID có thể phân công. Chọn chế độ phát hành bằng Segmented Control (`Phát đề ngay`, `Hẹn giờ mở tự động` với giờ mở đề bắt buộc trước khi bật giờ đóng phòng thi tối thiểu `+5 phút` và chọn nhanh `+5p/+10p/+15p`, hoặc `Lưu bản nháp`), tải mẫu hoặc nhập Word (`.docx`), Excel (`.xlsx`), CSV, JSON (chặn Macro/XXE/Zip Bomb ≤ 1 MB qua BFF) hoặc soạn/sửa câu hỏi trực tiếp → xem trước → `POST /exams` → xác nhận | Khóa tạo đề khi tải danh sách thất bại hoặc lịch mở/đóng không hợp lệ. Giữ dữ liệu nhập khi lỗi. API quyết định quyền giảng viên |
| Quản lý đề thi · Operate | `GET /exams`, `PATCH /exams/{id}/status` (`Phát đề` / `Đóng đề` & tab `Hẹn giờ tự động` trong khung Chi tiết 2 cột cân bằng), nút `Giám sát` (`/results?exam=<id>`), `GET /exams/{id}/manage`, `PUT /exams/{id}` (chỉnh sửa thông tin đề & thêm/sửa/xóa câu hỏi khi `session_count == 0`), `PUT /exams/{id}/assignments`, `DELETE /exams/{id}` | Kiểm soát vòng đời ca thi (`Bản nháp` / `Chờ mở` / `Đang mở thi` / `Đã đóng`), xem/sửa câu hỏi & đáp án đúng (chỉ giảng viên; khóa sửa và khóa xóa khi `session_count > 0` với `409 exam_has_sessions`), chuyển tab giữa Phân công & Hẹn giờ tự động |
| Quản lý thí sinh · Operate | `GET /students`, `POST /students`, `PATCH /students/{id}/status`, `DELETE /students/{id}` | Tạo tài khoản thí sinh mới theo chính sách mật khẩu mạnh; lọc theo trạng thái; khóa/mở khóa tài khoản tức thì (thu hồi token); xóa tài khoản xác nhận 2 bước khi `session_count == 0` và khóa xóa (`409 student_has_sessions`) khi đã có phiên thi |
| Bảo mật & Quyền riêng tư · Operate | `GET /audit-logs`, `GET /audit-logs/verify`, `GET /exams/{id}/analytics`, `POST /privacy/retention/run`, `DELETE /privacy/students/{id}` | Xác minh chuỗi băm HMAC-SHA256, xem phân tích M7–M8 tham khảo (tương đồng đáp án, Z-score thời gian, Shannon Entropy), chạy dọn dữ liệu 14/30 ngày và xóa dữ liệu theo GDPR Art. 17 |

Dashboard trình bày thời điểm theo UTC+7. Điểm bất thường 0–4 và điểm bài có cột riêng. Tải CSV là thao tác xuất dữ liệu kết quả đã được API cấp quyền.

## Ranh giới trách nhiệm

| Tầng | Sở hữu |
| --- | --- |
| Flutter / Android | Điều hướng, nhập liệu, trình bày, đồng hồ suy ra từ giờ và hạn máy chủ; lưu token bảo mật, áp dụng `FLAG_SECURE`, gửi tình trạng chuyển nền và tín hiệu root qua client |
| Next.js | Điều hướng dashboard, giữ phiên giảng viên và chuyển tiếp yêu cầu HTTPS đến FastAPI, xem trước CSV/JSON, lọc kết quả và xuất CSV được cấp quyền |
| FastAPI | Xác thực, phạm vi quyền, gán biến thể, khóa thiết bị, nhận lựa chọn/sự kiện, hạn nộp, chấm điểm và tính cảnh báo; kiểm tra dữ liệu tạo đề |
| PostgreSQL | Trạng thái đã được chấp nhận, biên nhận và dữ liệu kết quả; nhất quán khi lưu, nộp hoặc hết giờ xảy ra đồng thời |

### Điều hướng theo lỗi API

| Lỗi | Phản hồi UI |
| --- | --- |
| `401 authentication_required` / `invalid_credentials` | Yêu cầu đăng nhập lại với phiên hết hạn; giữ lỗi sai thông tin trong form đăng nhập |
| `403 forbidden` / `404 not_found` | Báo không truy cập được; dùng thông điệp chung khi API giấu sự tồn tại của đối tượng |
| `403 privacy_notice_required` | Tải lại thông báo và yêu cầu xác nhận đúng phiên bản |
| `409 active_device_session` / `session_closed` | Giải thích xung đột thiết bị hoặc khóa thao tác ghi và đồng bộ kết quả đã chốt |
| `409 id_conflict` / `exam_exists` | Báo xung đột ghi hoặc mã đề đã dùng; giữ dữ liệu nhập khi tạo đề |
| `422 invalid_request` / `429 rate_limited` | Chỉ ra dữ liệu cần sửa khi xác định được; với giới hạn đăng nhập, hướng dẫn chờ rồi thử lại |
| Mạng hoặc lỗi máy chủ | Báo tải/gửi chưa thành công; chỉ hiện đã lưu hoặc đã nộp khi có phản hồi xác nhận |

## Điểm đã chốt cho M6–M8

- Hàng đợi lựa chọn (`pending`) và sự kiện (`events`, đặc biệt tín hiệu chuyển nền `R03`) được lưu bền vững theo `session_id` trong vùng lưu trữ mã hóa Android Keystore (`flutter_secure_storage`) để không mất dữ liệu khi hệ điều hành đóng tiến trình.
- Khi Access Token (15 phút) hết hạn giữa phiên thi, `ExamApi` tự động gọi `POST /auth/refresh` (cơ chế single-flight tránh race condition) và gửi lại yêu cầu đang chờ. Chỉ khi Refresh Token bị thu hồi hoặc hết hạn mới yêu cầu đăng nhập lại, đồng thời giữ nguyên hàng đợi cục bộ để đồng bộ tiếp sau khi xác thực lại.
- Giữ nguyên bố cục và hệ thống giao diện hiện tại của App Android (`mobile/lib/exam_ui.dart`) và Next.js Dashboard (`web/`).

## Mốc đối chiếu khi shape, audit và polish

- Theo một đề từ danh sách đến kết quả. Kiểm tra mở lại cùng phiên, mất mạng, ghi gần hạn, nộp lặp và thông báo còn lựa chọn chưa đồng bộ.
- Theo một đề trên dashboard. Kiểm tra dữ liệu rỗng, lọc không khớp, lỗi quyền và sự khác nhau giữa null, điểm 0 và cảnh báo.
- Khi sửa UI, kiểm tra TalkBack, cỡ chữ lớn, focus bàn phím và tiếng Việt dài. Bảo vệ màn hình và sự kiện chuyển nền cần bằng chứng trên Android thật.

Nguồn đối chiếu gồm [hợp đồng API](API_CONTRACT.md), [kiến trúc mục tiêu](architec.md), [luồng Flutter](../mobile/lib/main.dart), [hàng đợi](../mobile/lib/pending_answers.dart) và [dashboard](../dashboard/app.py).
