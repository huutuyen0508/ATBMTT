---
name: ATBMTT
description: Hệ thống giao diện thi trắc nghiệm và rà soát kết quả
colors:
  primary: "#164D64"
  primary-tint: "#E0F2FE"
  ink: "#0F172A"
  muted: "#475569"
  outline: "#E2E8F0"
  canvas: "#F4F7F9"
  field: "#F8FAFC"
  surface: "#FFFFFF"
  warning-ink: "#92400E"
  warning-fill: "#FEF3C7"
  warning-tint: "#FFFBEB"
  review-ink: "#C2410C"
  review-tint: "#FFF7ED"
  error-ink: "#991B1B"
  error-fill: "#FEE2E2"
  error-tint: "#FEF2F2"
  success-ink: "#15803D"
rounded:
  control: "12px"
  android-card: "14px"
---

## Overview

Giữ nhận diện hiện hành với xanh lam trầm, nền sáng và bề mặt trắng. Thứ tự đọc trong phòng thi ưu tiên thời gian, câu hỏi, lựa chọn và tình trạng lưu. Trên dashboard, ưu tiên đề đang xem, trạng thái phiên, điểm và bằng chứng cảnh báo.

| Mode | Mục tiêu | Áp dụng |
| --- | --- | --- |
| Operate | Hoàn thành thao tác | Đăng nhập, làm bài, xem kết quả, rà soát và tạo đề |
| Read | Hiểu thông tin | Nội dung thông báo quyền riêng tư trong bước mở phiên |
| Persuade | Cân nhắc và quyết định | Chưa có bề mặt được xác nhận |
| Experience | Tập trung vào tác phẩm | Chưa có bề mặt được xác nhận |

## Colors

Các giá trị trên lấy từ theme Flutter và CSS dashboard. Trên Android, dùng role của `ColorScheme` cho Material 3. Các cặp dưới đây mô tả nền sáng hiện hành.

| Vai trò | Sắc đậm | Nền/tint | Cách dùng |
| --- | --- | --- | --- |
| Nhận diện và lựa chọn | `primary` | `primary-tint` | Nút chính dùng chữ trắng trên `primary`. Lựa chọn đang chọn có viền và dấu chọn. App bar Android dùng chữ `ink` trên `surface` theo mẫu UI. |
| Nền trung tính | `ink`, `muted` | `surface`, `canvas`, `field` | Văn bản, nền màn hình và trường nhập; `outline` phân nhóm bề mặt |
| Cần chú ý | `warning-ink` | `warning-fill`, `warning-tint` | Chưa đồng bộ hoặc cần chú ý thời hạn, kèm nhãn giải thích |
| Rà soát | `review-ink` | `review-tint` | Quy tắc có cảnh báo trong dashboard, kèm mã và giá trị |
| Lỗi | `error-ink` | `error-fill`, `error-tint` | Lỗi cản trở thao tác và hướng xử lý |
| Hoàn tất | `success-ink` | `surface` | Biểu tượng hoàn tất kèm nhãn kết quả từ API |

## Typography

| Cấp | Android | Next.js | Dùng cho |
| --- | --- | --- | --- |
| Tiêu đề màn hình | `headlineSmall` hoặc app bar Material | `h1` | Tên màn hình hoặc ngữ cảnh hiện hành |
| Tiêu đề nhóm | `titleLarge` / `titleMedium` | `h2` / `h3` | Câu hỏi, nhóm thông tin, khu vực thao tác |
| Nội dung | `bodyLarge` / `bodyMedium` | Văn bản mặc định | Đề, lựa chọn, thông báo và lý do cảnh báo |
| Số quan trọng | Role tiêu đề Material | Chữ số dạng bảng cho KPI và điểm | Đồng hồ, điểm, số phiên |
| Nhãn và chú thích | `labelLarge` / `bodySmall` | Nhãn form và chú thích 12–14px | Nhãn nút, thời điểm cập nhật và trạng thái phụ |

Dùng font nền tảng trên Android và Inter tự phục vụ trên dashboard. Kiểm tra dấu tiếng Việt và cho phép ngắt dòng. Trên Android giữ hệ số cỡ chữ hệ thống và role Material theo sp.

## Layout

- Android dùng một cột cuộn theo thứ tự đọc. Nhịp tham chiếu 8/12/16/24 dp cho khoảng cách gần, trong nhóm, lề và tách nhóm. Dành chỗ cho thanh hệ thống và bàn phím; giữ nút và bộ điều hướng câu dùng được khi chữ phóng to.
- Dashboard dùng sidebar ở khung rộng và điều hướng phía trên ở khung hẹp. Bốn ô chỉ số nằm trước bảng, chi tiết cảnh báo nằm sau bảng. Bảng cho phép cuộn ngang và tra cứu bằng bàn phím khi khung hẹp.
- [OPEN] Phạm vi hỗ trợ tablet, màn hình hẹp và giao diện tối cần đạt mức nào? Chốt trước khi cam kết breakpoint hoặc palette tối.

## Elevation & Depth

Dashboard dùng nền và viền để nhóm số liệu và quy tắc. Android giữ card Material có elevation nhẹ (1); dùng dialog Material cho quyết định nộp bài.

## Shapes

Dùng bán kính `control` cho trường nhập, nút Android và nhóm chỉ số dashboard. Dùng `android-card` cho card Flutter. Các giá trị px trong frontmatter biểu diễn cùng trị số dp khi dùng trong Flutter.

## Components

| Mẫu | Dùng lại và xử lý trạng thái |
| --- | --- |
| Nút và trường nhập | Dùng widget Material và phần tử HTML gốc với nhãn theo hành động. Có focus rõ, lỗi gắn với trường và khóa gửi lặp trong lúc chờ. Vùng chạm Android hướng đến tối thiểu 48 × 48 dp khi triển khai hoặc sửa. |
| Lựa chọn và điều hướng câu | Cả hàng lựa chọn là mục tiêu chạm; thể hiện được trạng thái chọn cho trình đọc màn hình. Ô điều hướng thể hiện câu hiện tại, đã chọn và chưa đồng bộ bằng dấu hiệu ngoài màu. |
| Thông báo trạng thái | Dùng tiến trình khi đang chờ, nhãn ngắn khi đồng bộ và lỗi có hành động phục hồi. Giữ thông báo chưa đồng bộ gần bài làm hoặc kết quả liên quan. |
| Bảng và chi tiết cảnh báo | Bảng dùng nhãn cột nhất quán; phần mở rộng theo phiên giữ mã quy tắc, lý do, giá trị và ngưỡng. Trạng thái rỗng nêu rõ bộ lọc hay toàn bộ đề đang rỗng. |
| Xác nhận nộp | Dialog Material có số câu đã chọn, hậu quả của thao tác, nút “Tiếp tục làm” và “Nộp bài”. |

## Do's and Don'ts

- Giữ focus rõ trên web, hỗ trợ TalkBack trên Android và kiểm tra độ tương phản của chữ, viền điều khiển và focus ở bề mặt thực.
- Loại gradient, kính mờ, bóng đổ trang trí, số thứ tự trang trí và thẻ lồng nhau trong luồng thi.
- Loại badge lặp lại heading, icon thiếu nhãn, chữ mờ cho thông tin quan trọng và trạng thái chỉ phân biệt bằng màu.
- Loại hiệu ứng nhấp nháy đồng hồ, animation cản trở thao tác và ngôn ngữ quy kết gian lận từ cảnh báo.

Nguồn giao diện hiện hành gồm [theme và widget Android](mobile/lib/exam_ui.dart) và [stylesheet dashboard Next.js](web/app/globals.css). [Mẫu UI](uidesign/) là tham chiếu cho bố cục các màn hình.
