# Kế hoạch chuyển dashboard giảng viên sang Next.js

Ngày 2026-12-10 · Hoàn tất

## Kết quả cần đạt

Ba trang web theo mock trong `uidesign/` phục vụ đăng nhập giảng viên, rà soát phiên, xuất CSV và tạo đề bằng API hiện có. Next.js là dashboard mặc định của Compose sau khi qua kiểm chứng. Giữ Streamlit trong profile dự phòng để đối chiếu và khôi phục.

## Phạm vi và căn cứ

- [Thiết kế](../../UI_ARCHITECTURE.md) và [hợp đồng API](../../API_CONTRACT.md) xác định trạng thái, nhịp làm mới 5 giây, quyền và phạm vi dữ liệu.
- Dùng mock web cho bố cục và Inter. Phạm vi tạo đề và CSV áp dụng cho demo hiện hữu.
- Chuyển UI, xác thực qua server Next.js và tuyến triển khai. Backend FastAPI tiếp tục quyết định quyền, điểm, thời hạn và cảnh báo.

## Tiến độ

- [x] Nền Next.js, đăng nhập/đăng xuất và lớp gọi FastAPI HTTPS.
- [x] Bảng kết quả, làm mới, bộ lọc, chi tiết cảnh báo và xuất CSV.
- [x] Tạo đề từ CSV/JSON, phân công theo ID và xác nhận tạo.
- [x] Chuyển Compose và README, chạy kiểm thử và ghi bằng chứng.

## Rủi ro và khôi phục

- Lỗi tải danh sách thí sinh phải khóa gửi form. Gửi danh sách phân công tường minh để tránh vô tình dùng mặc định giao cho tất cả.
- Kết quả kiểm thử với API giả lập và với FastAPI thật được ghi theo từng môi trường.
- Next.js qua Caddy ở `https://localhost:8501`, giữ cổng dashboard trên loopback. Khi cần đối chiếu dashboard cũ, dùng profile `legacy-dashboard` trên cổng loopback 8502.
- Next.js gọi FastAPI qua tuyến nội bộ HTTPS của Caddy như Streamlit, giữ cách tuyến cũ đi vào giới hạn đăng nhập của API.

## Kiểm chứng

- `npm test` đạt 3/3 ca kiểm tra CSV/JSON và xuất kết quả. `npm run build` qua kiểm tra kiểu và đóng gói cả trên máy local lẫn trong Docker.
- Playwright qua API giả lập HTTPS đạt 3/3 ca. Đã xem ảnh trình duyệt ở desktop và khung 390 px, kiểm tra quyền giảng viên, xuất CSV theo bộ lọc, lỗi tải danh sách và phân công tường minh.
- Compose với FastAPI và PostgreSQL thật đạt 4/4 ca nghiệm thu API qua HTTPS. Luồng trên trình duyệt qua Caddy xác nhận đăng nhập, tạo đề, chỉ phân công thí sinh được chọn, nhận bài nộp điểm 0, rà soát R03, xuất CSV và đăng xuất.
- Caddy xuất tệp CA công khai với quyền đọc cho người dùng `node` trong container. Sau khi tái tạo gateway và web, container đọc được CA và Browser → Next.js → FastAPI hoạt động qua HTTPS.
- Profile dự phòng Streamlit qua kiểm tra cấu hình Compose. Các ca trình duyệt trên profile này thuộc dashboard cũ.
