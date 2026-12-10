# Kế hoạch triển khai MVP thi trắc nghiệm

Ngày lập kế hoạch: 2026-12-06

## Trạng thái

Đang triển khai và xác minh MVP. Hợp đồng API đã chốt. Backend, dashboard và app Android đã có mã nguồn. Tiến độ nghiệm thu được ghi ở mục Kết quả.

## Bàn giao ca làm việc · 2026-12-10

- **Android.** Đã triển khai sáu mock thí sinh trong `uidesign/`. [Theme và giao diện](../../../mobile/lib/exam_ui.dart) tách khỏi [mã điều phối phiên thi](../../../mobile/lib/main.dart). Phòng thi hiển thị riêng lựa chọn đã chọn, đã lưu và chưa đồng bộ. Chip trạng thái đề và tab lịch sử trong mock còn chờ dữ liệu API. `flutter analyze` sạch, `flutter test` đạt 4/4 và build APK debug thành công. Đã xem ảnh render Flutter với dữ liệu mẫu. Bản UI mới chưa được nghiệm thu trên Android thật hoặc chạy qua API demo từ app vì emulator chưa khởi động được.
- **Web.** Next.js trong `web/` là dashboard mặc định tại `https://localhost:8501`. Streamlit nằm trong profile `legacy-dashboard` tại `http://localhost:8502`. [Kế hoạch chuyển dashboard đã hoàn tất](../completed/nextjs-dashboard.md) ghi 3/3 kiểm thử dữ liệu, 3/3 ca Playwright và 4/4 ca nghiệm thu API. Luồng trình duyệt qua Caddy với FastAPI và PostgreSQL thật đã kiểm chứng tạo đề, phân công đúng thí sinh, nộp bài điểm 0, hiển thị R03 và xuất CSV. Compose project kiểm thử `atbmtt_web_verify` đã dừng và dọn dữ liệu giả lập.
- **Nghiệm thu còn lại.** Dùng [hướng dẫn demo](../../../README.md) để build APK với địa chỉ API và CA của môi trường kiểm thử, rồi chạy luồng Android từ đăng nhập đến kết quả và đối chiếu trên Next.js. Thu bằng chứng `FLAG_SECURE` và tín hiệu chuyển nền trên Android thật, chạy MobSF với APK bàn giao và cập nhật mục Kết quả. Giữ kế hoạch MVP ở trạng thái active đến khi có bằng chứng.
- **Trạng thái Git bàn giao.** Hai tệp `docs/reports/noi-dung-slide-bao-cao-atbmtt.md` và `docs/reports/slide-va-qa-bao-cao-tien-do.md` đã được đánh dấu xóa từ trước khi triển khai UI và nằm ngoài commit giao diện. Kiểm tra `git status --short` ở đầu ca sau trước khi chọn thay đổi cho commit mới.

## Kết quả cần đạt

Hai thí sinh thi cùng đề trên Android, nhận hai biến thể khác nhau, nộp bài và được máy chủ chấm điểm. Giảng viên xem được điểm và lý do cảnh báo trên dashboard. Nhóm bàn giao repo, APK hoặc hướng dẫn build, báo cáo, slide, chứng cứ ba kịch bản và kết quả MobSF vào ngày 10.

## Bối cảnh và phạm vi

[Hồ sơ sản phẩm](../../product/README.md) dẫn đến PRD v1.0. Dùng các mục FR-01–FR-08 và AC-01–AC-07 để đối chiếu. Flutter/Dart phụ trách app Android, FastAPI và PostgreSQL phụ trách nghiệp vụ và dữ liệu, Next.js phụ trách dashboard mặc định. Dữ liệu demo gồm 20 câu seed và tài khoản giả lập.

[Kiến trúc hệ thống](../../architec.md) mô tả luồng thi, ranh giới dữ liệu và bằng chứng kiểm thử cho từng thành phần.

Phạm vi MVP gồm đăng nhập và phân quyền, thông báo quyền riêng tư, biến thể đề, lưu và nộp bài, chấm điểm, khóa phiên theo thiết bị, bảo vệ màn hình và cảnh báo. Lộ trình tuần 3–10 nằm trong PRD. Pinning, Play Integrity, quản trị đề qua web, xóa tự động và iOS thuộc lộ trình đó.

## Nhóm thực hiện

- Môn học: An toàn và bảo mật thông tin.
- Phân công vai trò:
  - **TV1 (Mobile Android):** Nguyễn Hữu Lộc
  - **TV2 (Backend & PostgreSQL):** Nguyễn Hữu Tuyến
  - **TV3 (Dashboard, QA & Tài liệu):** Trần Đức Mạnh
- Thiết bị kiểm thử hiện tại: Android Emulator `Pixel_7` (xác minh luồng end-to-end); sẽ chốt thêm model & phiên bản hệ điều hành của điện thoại Android thật cho ca `AC-02` (`FLAG_SECURE`) và `AC-04` trước bàn giao cuối.

## Tiến độ và điểm kiểm tra

| Mốc | Phụ trách | Công việc | Bằng chứng cần ghi |
| --- | --- | --- | --- |
| Ngày 1 | Cả nhóm | Chốt đề và thiết bị demo. TV1 thử FLAG_SECURE. TV2 dựng FastAPI/PostgreSQL. TV3 chuẩn bị MobSF và threat model. | App mẫu chạy trên máy thật, API kết nối được DB thử nghiệm, có hồ sơ thiết bị. |
| Ngày 2 | TV2 chủ trì | Chốt contract với TV1 và TV3 cho đăng nhập, phiên, bài làm, sự kiện, nộp bài và kết quả. Ghi quyền, mã lỗi và retry. | Mẫu request/response và ca sai quyền, gửi trùng được rà soát giữa ba thành viên. |
| Ngày 3–4 | TV1, TV2, TV3 | Tích hợp màn hình thi, lưu và nộp bài, chấm điểm, dashboard kết quả. | Hai tài khoản có biến thể khác nhau, điểm hiển thị khớp bài mẫu. |
| Ngày 5–6 | TV1, TV2, TV3 | Tích hợp thông báo, chuyển nền, tín hiệu root, khóa phiên, quy tắc và cảnh báo. TV3 quét MobSF lần đầu. | Ca sát ngưỡng, mở lại và từ chối phiên trùng có kết quả. Lưu bản quét cơ sở. |
| Ngày 7 | TV3 điều phối | Chạy ba kịch bản bắt buộc bằng dữ liệu mẫu. | Chứng cứ bảo vệ màn hình, từ chối phiên thứ hai và cảnh báo khi rời app hai lần. |
| Ngày 8–9 | Cả nhóm | Chốt tính năng cuối ngày 8, sửa lỗi, quét lại, hoàn thiện báo cáo và slide. | APK bàn giao, MobSF cuối, ma trận nghiệm thu và kịch bản demo. |
| Ngày 10 | Cả nhóm | Tổng duyệt demo 10 phút và bàn giao. | Người khác chạy được theo README. Đủ chứng cứ và ghi rõ ca chưa đạt nếu có. |

- [x] Tạo hồ sơ kế hoạch và liên kết tài liệu sản phẩm.
- [ ] Chốt ngày bắt đầu, thành viên theo vai trò và thông số đề demo.
- [ ] Hoàn thành các mốc ngày 1–7 và ghi kết quả ngay trong kế hoạch này.
- [ ] Chạy lại nghiệm thu trên bản bàn giao và ghi kết quả trước khi chuyển kế hoạch sang thư mục completed.

## Quyết định cần chốt

- Cả nhóm chốt số câu, thời lượng, thiết bị Android và phiên bản hệ điều hành dùng để nghiệm thu trong ngày 1.
- Hợp đồng tích hợp ngày 2 nằm tại [API_CONTRACT.md](../../API_CONTRACT.md). Chốt hết hạn khi thao tác đầu tiên quan sát được hạn nộp, dùng giờ máy chủ sau khi khóa phiên và chỉ nhận dữ liệu mới trước hạn. Khi mất mạng, app giữ lựa chọn chưa đồng bộ mới nhất theo câu và gửi lại trước khi nộp nếu còn hạn. API chỉ nhận sự kiện mới khi phiên đang hoạt động và trả biên nhận cũ cho ID đã nhận với cùng nội dung.
- TV3 và người phụ trách chốt cơ sở xử lý, thời hạn, quyền truy cập và cách xóa trước khi dùng dữ liệu thật. Các mốc lưu 14 và 30 ngày và mục tiêu làm mới dashboard trong 5 giây trong PRD là đề xuất. MVP dùng dữ liệu giả lập.

## Rủi ro và khôi phục

- Nếu FLAG_SECURE cho kết quả khác nhau giữa thiết bị, ghi model, phiên bản Android và kết quả từng máy. Dùng thiết bị đã kiểm chứng cho demo và ghi giới hạn trong báo cáo.
- Nếu tích hợp chậm, ưu tiên luồng thi đến xem kết quả và ba ca bắt buộc. Ghi mục hoãn và ảnh hưởng nghiệm thu tại đây.
- Nếu dữ liệu demo bị lỗi, tái tạo từ seed trên DB thử nghiệm, rồi chạy lại từ đăng nhập. Lưu chứng cứ trước khi đặt lại. Nếu có lỗi hết giờ hoặc gửi lặp, kiểm tra bản ghi máy chủ trước khi thử lại.

## Kiểm chứng

- **Nghiệp vụ và quyền.** Đối chiếu AC-01 và AC-05 qua hai tài khoản, quyền sai, truy cập phiên người khác, hết giờ, mất mạng và gửi lại. Kiểm tra điểm từ các đáp án hợp lệ đã nhận.
- **Bảo vệ phiên thi.** Đối chiếu AC-02–AC-04 trên Android thật và API của môi trường demo. Kiểm tra nội dung đề không xuất hiện trong ảnh hoặc video, phiên đầu vẫn dùng được khi từ chối phiên trùng, và cảnh báo rời app xuất hiện đúng ngưỡng.
- **Quét và hồ sơ.** Đối chiếu AC-06–AC-07 với APK cuối. Ghi bản build, môi trường, kết quả thực tế và đường dẫn chứng cứ. Ghi lệnh kiểm thử thực tế vào README khi có mã nguồn.

## Kết quả

- Backend FastAPI và dashboard Streamlit đã chạy qua kiểm thử Python. Kiểm thử backend dùng PostgreSQL 17.9 cục bộ, có ca hết hạn và gửi lại sự kiện. Kiểm thử dashboard xác nhận đăng nhập giáo viên và từ chối vai trò thí sinh.
- Bài nghiệm thu qua HTTPS với chứng chỉ CA kiểm thử đã qua, gồm hai biến thể, chấm điểm, quyền truy cập, yêu cầu đồng thời trên một thiết bị, ngưỡng cảnh báo và gửi lại đáp án, sự kiện hoặc yêu cầu nộp. Dashboard cũng lấy thành công hai kết quả từ API đang chạy qua HTTPS.
- Cấu hình Compose qua kiểm tra tĩnh. Docker Engine chưa hoạt động trên máy kiểm thử nên môi trường tích hợp chạy PostgreSQL và Uvicorn cục bộ.
- Dart analyzer, hai bài kiểm thử Flutter và build APK Android debug đã qua. Các ca tự động kiểm tra đăng nhập trên giao diện và cách giữ lựa chọn mới nhất khi biên nhận đến lệch thứ tự.
- Bản APK có CA kiểm thử qua xác minh chữ ký, cài thành công và khởi chạy được trên Android Emulator. UI Automator không lấy được cây giao diện, nên luồng làm bài bằng thao tác trực tiếp trên emulator chưa được xác minh.
- Đã hoàn thiện gói cải tiến Cấp 1 (2026-12-07): Việt hóa thông báo quyền riêng tư phía backend (`NOTICE`), thêm hướng dẫn khi không xác nhận thông báo (`FR-02`), hộp thoại xác nhận nộp bài và nhãn trạng thái lưu trên màn hình thi (`FR-04`), bộ đếm thời gian xem tích lũy theo câu `QuestionTimers` cho `R01`, dọn state đầu phiên, mở rộng ca kiểm thử biên `R01/R02/R04` trong `tests/test_acceptance.py` và làm sạch `flutter analyze` (`No issues found!`).
- Đã dựng chạy thật đầy đủ 4 container Docker Compose (`db`, `api`, `gateway`, `dashboard`), xuất `demo-root.crt` và vượt qua toàn bộ kiểm thử tự động ngày 2026-12-07: `flutter analyze` (0 lỗi), `flutter test` (3/3 pass), `ruff` (pass), `pytest backend dashboard` (3 passed, 1 skipped), và `tests/test_acceptance.py` qua HTTPS (2/2 pass, 3.496s).
- Đã chạy thông suốt toàn luồng trực tiếp trên Android Emulator `Pixel_7` (2026-12-07): nâng Android Gradle Plugin lên `9.1.1` tương thích Flutter 3.50.2, đăng nhập `student1`, hiển thị thông báo quyền riêng tư tiếng Việt (nút bắt đầu bị khóa khi chưa xác nhận kèm hướng dẫn liên hệ giảng viên), làm và lưu 4/20 câu, nộp bài đạt `4/20` và đối chiếu đồng bộ ngay lên Dashboard Streamlit (`ccf1e0ff-aa32-4a7f-964b-f99f6cc63b26`, điểm `4/20`, điểm bất thường `0`).
- Đã soạn bản báo cáo tiến độ (`docs/reports/bao-cao-tien-do.md`, xuất Word tại `docs/reports/Bao-cao-tien-do-ATBMTT.docx` kèm 7 ảnh minh chứng tại `docs/reports/evidence/`) cùng dàn ý slide và bộ câu hỏi phản biện (`docs/reports/slide-va-qa-bao-cao-tien-do.md`).
- Đã triển khai gói nâng cấp toàn diện (2026-12-07) theo chính sách đã chốt:
  - Backend & PostgreSQL: bổ sung `psycopg-pool` ConnectionPool, 3 index phụ trên `sessions`, gộp SQL loại bỏ N+1 và thu hẹp `FOR UPDATE` chỉ khóa phiên quá hạn ở `GET /exams/{exam_id}/results`, thêm `GET /students`, `POST /exams` (tạo đề từ CSV/JSON, mặc định gán toàn bộ thí sinh) và chống brute-force `POST /auth/login` (tối đa 10 lần sai / 60 giây theo IP + username, trả `429 rate_limited`).
  - Dashboard Streamlit: tách 2 tab (*Kết quả & Cảnh báo* có KPI `st.metric`, giờ Việt Nam `UTC+7`, biểu đồ cảnh báo, xuất bảng điểm `.csv` chuẩn Excel; và *Quản lý & Tạo đề thi* hỗ trợ tải file mẫu, upload/dán CSV/JSON và xem trước câu hỏi).
  - Mobile Android Flutter: nâng cấp giao diện Material 3 (thẻ đăng nhập có ẩn/hiện mật khẩu, nút làm mới danh sách đề, thời lượng theo phút, thẻ thông báo quyền riêng tư có icon, chip đồng hồ đổi màu theo mức gấp, thanh tiến độ, nút **DS câu** mở lưới chọn nhanh `1..N`, thẻ đáp án A/B/C/D bo góc và thẻ kết quả trực quan; vẫn giữ 0 ô nhập liệu trên màn hình thi).
  - Kiểm thử tự động đã qua sau nâng cấp: `ruff check` (0 lỗi), `pytest backend dashboard` (7 passed, 1 skipped), `flutter analyze --no-pub` (`No issues found!`). Cần chạy lại `docker compose up --build -d`, `flutter test` và `tests/test_acceptance.py` (gồm 4 bộ ca mới) trên Windows PowerShell để kiểm chứng trực tiếp bản Docker mới.
- Bằng chứng chụp hoặc ghi màn hình trên Android thật, kiểm thử rời app trên thiết bị và quét APK bằng MobSF vẫn thuộc nghiệm thu bàn giao. Giữ kế hoạch ở trạng thái active.
