---
name: ATBMTT
colors:
  surface: '#FFFFFF'
  surface-dim: '#d7dadc'
  surface-bright: '#f7fafc'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f1f4f6'
  surface-container: '#ebeef0'
  surface-container-high: '#e5e9eb'
  surface-container-highest: '#e0e3e5'
  on-surface: '#181c1e'
  on-surface-variant: '#41484c'
  inverse-surface: '#2d3133'
  inverse-on-surface: '#eef1f3'
  outline: '#E2E8F0'
  outline-variant: '#c1c7cd'
  surface-tint: '#32647c'
  primary: '#003649'
  on-primary: '#ffffff'
  primary-container: '#164d64'
  on-primary-container: '#8cbdd8'
  inverse-primary: '#9ccde8'
  secondary: '#515f74'
  on-secondary: '#ffffff'
  secondary-container: '#d5e3fc'
  on-secondary-container: '#57657a'
  tertiary: '#4a2a00'
  on-tertiary: '#ffffff'
  tertiary-container: '#654011'
  on-tertiary-container: '#e2ad74'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#c1e8ff'
  primary-fixed-dim: '#9ccde8'
  on-primary-fixed: '#001e2b'
  on-primary-fixed-variant: '#154c63'
  secondary-fixed: '#d5e3fc'
  secondary-fixed-dim: '#b9c7df'
  on-secondary-fixed: '#0d1c2e'
  on-secondary-fixed-variant: '#3a485b'
  tertiary-fixed: '#ffddbb'
  tertiary-fixed-dim: '#f3bc82'
  on-tertiary-fixed: '#2b1700'
  on-tertiary-fixed-variant: '#633f10'
  background: '#f7fafc'
  on-background: '#181c1e'
  surface-variant: '#e0e3e5'
  primary-tint: '#E0F2FE'
  ink: '#0F172A'
  field: '#F8FAFC'
  warning-ink: '#92400E'
  warning-fill: '#FEF3C7'
  warning-tint: '#FFFBEB'
  review-ink: '#C2410C'
  review-tint: '#FFF7ED'
  error-ink: '#991B1B'
  error-fill: '#FEE2E2'
  error-tint: '#FEF2F2'
  success-ink: '#15803D'
typography:
  headline-lg:
    fontFamily: Inter
    fontSize: 28px
    fontWeight: '700'
    lineHeight: 36px
    letterSpacing: -0.02em
  headline-sm:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.01em
  title-lg:
    fontFamily: Inter
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
  title-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 24px
  metric-lg:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '700'
    lineHeight: 32px
  metric-md:
    fontFamily: Inter
    fontSize: 22px
    fontWeight: '700'
    lineHeight: 28px
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  label-lg:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '600'
    lineHeight: 20px
  caption:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1rem
  margin: 1.5rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 0.75rem
  space-lg: 1rem
  space-xl: 1.5rem
---

## Brand & Style

Hệ thống thiết kế này phục vụ hai bề mặt cốt lõi: ứng dụng thi trắc nghiệm trực tuyến trên Android (Material 3) dành cho thí sinh và bảng điều khiển rà soát kết quả trên Web dành cho giảng viên. Đối tượng sử dụng cần sự tập trung cao độ, thao tác chính xác dưới áp lực thời gian (trong phòng thi) và khả năng quét dữ liệu, đối chiếu bằng chứng nhanh chóng (khi rà soát).

Phong cách chủ đạo là **Corporate / Modern** kết hợp **Minimalism** hướng thao tác:
- **Rõ ràng và ưu tiên đọc:** Thứ tự thị giác trong phòng thi đặt thời gian, câu hỏi, lựa chọn và trạng thái lưu lên hàng đầu. Trên dashboard, ưu tiên đề đang xem, trạng thái phiên, điểm số và bằng chứng cảnh báo.
- **Không trang trí thừa:** Loại bỏ hoàn toàn gradient, hiệu ứng kính mờ (glassmorphism), bóng đổ trang trí, số thứ tự trang trí và các thẻ lồng nhau trong luồng làm bài.
- **Hỗ trợ tiếng Việt chuẩn xác:** Đảm bảo dấu thanh tiếng Việt hiển thị rõ ràng, không bị cắt xén ở mọi kích thước chữ, đặc biệt khi phóng to cỡ chữ hệ thống.

## Colors

Hệ thống thiết kế sử dụng chế độ sáng (`light`) làm mặc định, lấy sắc xanh lam trầm (`#164D64`) làm màu nhận diện chính trên nền xám nhạt (`#F4F7F9`) và bề mặt trắng (`#FFFFFF`). Trên Android, các màu được ánh xạ vào `ColorScheme` của Material 3.

- **Nhận diện & Lựa chọn:** `primary` (`#164D64`) dùng cho app bar (chữ trắng), nút hành động chính và viền lựa chọn đang chọn kết hợp nền `primary-tint` (`#E0F2FE`).
- **Trung tính & Bề mặt:** `ink` (`#0F172A`) cho văn bản chính, `secondary` (`#475569`) cho thông tin phụ, `outline` (`#E2E8F0`) để phân tách nhóm bề mặt, `field` (`#F8FAFC`) cho ô nhập liệu.
- **Trạng thái ngữ nghĩa (luôn đi kèm nhãn hoặc biểu tượng, không chỉ dựa vào màu):**
  - **Cần chú ý (`warning-ink` `#92400E` / `warning-fill` `#FEF3C7` / `warning-tint` `#FFFBEB`):** Dùng cho trạng thái chưa đồng bộ hoặc nhắc nhở thời hạn.
  - **Rà soát (`review-ink` `#C2410C` / `review-tint` `#FFF7ED`):** Dùng cho quy tắc có cảnh báo trên dashboard, kèm mã và giá trị cụ thể.
  - **Lỗi (`error-ink` `#991B1B` / `error-fill` `#FEE2E2` / `error-tint` `#FEF2F2`):** Dùng cho lỗi cản trở thao tác kèm hướng xử lý.
  - **Hoàn tất (`success-ink` `#15803D` trên `surface` `#FFFFFF`):** Dùng cho biểu tượng hoàn tất và nhãn kết quả từ API.

## Typography

Hệ thống thiết kế sử dụng **Inter** làm phông chữ thống nhất cho cả tiêu đề, nội dung và nhãn điều khiển nhờ khả năng hiển thị dấu tiếng Việt rõ ràng và hỗ trợ tốt chữ số dạng bảng (`tabular-nums`) cho đồng hồ đếm ngược, điểm số và số phiên.

- **Phân cấp trên Android (Material 3):** Ánh xạ `headline-sm` vào `headlineSmall` (tên màn hình), `title-lg` / `title-md` vào `titleLarge` / `titleMedium` (câu hỏi, nhóm thông tin), `body-lg` / `body-md` vào `bodyLarge` / `bodyMedium` (đề bài, lựa chọn), và `label-lg` / `caption` vào `labelLarge` / `bodySmall`. Giữ nguyên hệ số cỡ chữ hệ thống (`sp`) để hỗ trợ người dùng phóng to chữ.
- **Phân cấp trên Web Dashboard:** Ánh xạ `headline-lg` cho tiêu đề trang, `title-lg` cho tiêu đề phần, `metric-lg` / `metric-md` (tương đương `1.45rem / 700`) cho các ô chỉ số và số quy tắc, `caption` (`0.8rem`) cho mô tả quy tắc và thời điểm cập nhật.

## Layout & Spacing

Hệ thống thiết kế áp dụng **Fluid Grid** thích ứng theo ngữ cảnh thiết bị, đảm bảo khoảng thở rõ ràng giữa các nhóm thông tin:

- **Mobile (Android):** Bố cục một cột cuộn dọc theo thứ tự đọc tự nhiên. Tuân thủ nhịp khoảng cách **8 / 12 / 16 / 24 dp** (`0.5rem` / `0.75rem` / `1rem` / `1.5rem`) cho khoảng cách gần, trong nhóm, lề màn hình và tách nhóm. Luôn dành vùng an toàn cho thanh điều hướng hệ thống và bàn phím ảo; đảm bảo nút bấm và bộ điều hướng câu hỏi không bị che khuất khi cỡ chữ hệ thống phóng to.
- **Web Dashboard (Desktop & Tablet):** Sử dụng lưới 12 cột linh hoạt trong khung rộng. Hàng chỉ số tóm tắt đặt trước bảng dữ liệu với bố cục 4 cột trên màn hình rộng (lề dọc `1.5rem` trên, `2rem` dưới; padding ô chỉ số `0.75rem × 1rem`). Khi thu hẹp màn hình, các cột chỉ số tự động xuống hàng và bảng dữ liệu giữ khả năng cuộn ngang, tra cứu bằng bàn phím.

## Elevation & Depth

Hệ thống thiết kế ưu tiên phân tầng bằng **màu nền và đường viền sắc nét** thay vì bóng đổ trang trí:

- **Web Dashboard:** Sử dụng phương pháp **Low-contrast outlines**. Các khối số liệu và thẻ quy tắc dùng nền trắng (`#FFFFFF`) đặt trên nền canvas (`#F4F7F9`) kết hợp viền `1px` màu `outline` (`#E2E8F0`), không đổ bóng.
- **Mobile (Android Material 3):** Các thẻ câu hỏi và thẻ thông tin sử dụng **Tonal layers** kết hợp elevation mức nhẹ (`1dp`) của Material 3 để tách biệt nhẹ nhàng khỏi nền. Các quyết định quan trọng (như xác nhận nộp bài) sử dụng hộp thoại Material (`Dialog`) chuẩn để tạo lớp phủ tập trung.

## Shapes

Hệ thống thiết kế sử dụng ngôn ngữ hình khối bo góc vừa phải (`roundedness: 2`), tạo cảm giác hiện đại, thân thiện nhưng vẫn giữ tính nghiêm túc của môi trường thi cử và rà soát:

- **Điều khiển & Nhóm chỉ số (`12px` / `0.75rem`):** Áp dụng cho trường nhập liệu, nút bấm trên Android và các ô chỉ số tóm tắt trên Web Dashboard.
- **Thẻ nội dung Android (`14px` / `0.875rem`):** Áp dụng cho các card chứa câu hỏi và khối thông tin trên ứng dụng Flutter/Android.

## Components

Mọi thành phần giao diện tuân thủ nguyên tắc: nhãn theo hành động, trạng thái focus rõ ràng trên web, hỗ trợ TalkBack trên Android và không phân biệt trạng thái chỉ bằng màu sắc.

- **Nút bấm (Buttons):** Nút chính dùng nền `primary` (`#164D64`) chữ trắng; nút phụ dùng viền `outline` (`#E2E8F0`). Vùng chạm trên Android tối thiểu `48 × 48 dp`. Ngăn chặn gửi lặp (disable + hiển thị tiến trình) trong lúc chờ phản hồi API.
- **Trường nhập liệu (Input Fields):** Nền `field` (`#F8FAFC`), viền `outline` (`#E2E8F0`), bo góc `12px`. Khi có lỗi, viền chuyển `error-ink` (`#991B1B`) kèm thông báo lỗi gắn trực tiếp bên dưới trường.
- **Lựa chọn & Radio/Checkbox (Selection Controls):** Toàn bộ hàng lựa chọn là một vùng chạm. Phương án đang chọn có viền `primary` (`#164D64`), nền `primary-tint` (`#E0F2FE`) và dấu chọn rõ ràng cho cả thị giác lẫn trình đọc màn hình.
- **Bộ điều hướng câu hỏi (Question Navigator):** Các ô số câu thể hiện rõ 3 trạng thái: câu hiện tại, câu đã chọn và câu chưa đồng bộ bằng ký hiệu/viền bổ sung ngoài màu sắc.
- **Thẻ & Thông báo trạng thái (Cards & Status Banners):** Không lồng thẻ trong luồng thi. Thông báo chưa đồng bộ (`warning-tint` / `warning-ink`) đặt gần bài làm hoặc kết quả liên quan. Lỗi hệ thống (`error-tint` / `error-ink`) luôn kèm nút hành động phục hồi.
- **Bảng & Chi tiết cảnh báo (Tables & Chips):** Bảng trên dashboard dùng nhãn cột nhất quán. Phần mở rộng theo phiên hiển thị rõ mã quy tắc, lý do, giá trị thực tế và ngưỡng quy định bằng nhãn `review-tint` / `review-ink`. Trạng thái rỗng phải nêu rõ do bộ lọc hay do toàn bộ đề chưa có dữ liệu.
- **Hộp thoại xác nhận nộp bài (Submission Dialog):** Dùng Material Dialog hiển thị tổng số câu đã chọn, hậu quả của thao tác nộp bài, cùng hai nút rõ ràng: **"Tiếp tục làm"** và **"Nộp bài"**.