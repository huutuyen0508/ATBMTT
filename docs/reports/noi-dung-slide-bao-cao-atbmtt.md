# ATBMTT · Báo cáo chuyên sâu về bảo mật

**10 slide · 10 phút.** Mỗi slide có nội dung chiếu, lời thuyết trình và nguồn đối chiếu. Phần trình bày tập trung vào tài sản cần bảo vệ, cơ chế trong mã nguồn, giới hạn bảo vệ và bằng chứng nghiệm thu.

## Slide 1 · Mô hình đe dọa và ranh giới tin cậy

**Thời lượng** 45 giây

### Nội dung chiếu

| Tài sản | Rủi ro chính | Nơi thực thi kiểm soát |
| --- | --- | --- |
| Tài khoản và token | Đoán mật khẩu, lộ token | API xác thực, kho bảo mật Android |
| Đề thi và đáp án đúng | Sao chép nội dung, lộ đáp án | Cửa sổ Android, dữ liệu chỉ giữ tại máy chủ |
| Lựa chọn, hạn nộp và điểm | Ghi quá hạn, ghi trùng, tranh chấp đồng thời | FastAPI và giao dịch PostgreSQL |
| Kết quả và tín hiệu phiên | Đọc dữ liệu ngoài phạm vi, diễn giải quá mức | Phân quyền API, quy trình rà soát của giảng viên |

### Lời thuyết trình

> Điện thoại và dashboard gửi yêu cầu qua HTTPS. Quyết định bảo mật nằm ở FastAPI và PostgreSQL. Hệ thống kiểm tra ai được thao tác, thao tác trên đề hay phiên nào, dữ liệu đến lúc nào và trạng thái nào đã được chốt. Dữ liệu thời gian và tín hiệu từ điện thoại hỗ trợ hiển thị hoặc rà soát; chúng có mức tin cậy thấp hơn trạng thái do máy chủ nắm giữ.

**Minh họa** Vẽ một đường ranh giới giữa Android/Streamlit và FastAPI/PostgreSQL. [Kiến trúc](../architec.md)

## Slide 2 · Bảo vệ thông tin đăng nhập

**Thời lượng** 60 giây

### Nội dung chiếu

- Mật khẩu băm bằng `scrypt`, salt ngẫu nhiên 16 byte cho mỗi bản băm.
- Tham số `N = 2¹⁴, r = 8, p = 1`; so sánh kết quả bằng `compare_digest`.
- Tài khoản không tồn tại vẫn đi qua bước kiểm tra băm, dùng chung thông báo đăng nhập sai.
- Giới hạn 10 lần sai trong 60 giây theo cặp IP và tên đăng nhập; trả `429` và `Retry-After`.

### Lời thuyết trình

> Salt giúp mỗi bản băm có đầu vào riêng, còn scrypt làm tăng chi phí kiểm tra mật khẩu. Khi đăng nhập sai, API dùng chung phản hồi và vẫn thực hiện công việc băm đối với tên không tồn tại để giảm khác biệt có thể quan sát. Bộ đếm giới hạn hiện đặt trong bộ nhớ từng tiến trình. Khi đánh giá triển khai nhiều tiến trình, cần kiểm chứng tính nhất quán của giới hạn và cấu hình tin cậy của proxy cung cấp IP.

**Minh họa** Vẽ hai lớp liên tiếp gồm kiểm tra giới hạn và xác minh mật khẩu. [Mã xác thực](../../backend/auth.py) · [Luồng đăng nhập](../../backend/main.py:208)

## Slide 3 · JWT xác thực danh tính, API cấp quyền theo tài nguyên

**Thời lượng** 60 giây

### Nội dung chiếu

- JWT ký `HS256`, bí mật cấu hình tối thiểu 32 byte, hạn token hai giờ.
- API kiểm chữ ký, `exp`, `sub`, `role` và đối chiếu vai trò với tài khoản trong cơ sở dữ liệu.
- Thí sinh chỉ đọc/ghi phiên của mình. Giảng viên chỉ xem kết quả của đề được cấp quyền.
- Android lưu token bằng `FlutterSecureStorage`. Thiếu hoặc hết hạn token trả `401`; tài nguyên ngoài phạm vi có thể trả `404`.

### Lời thuyết trình

> Một JWT hợp lệ cho API biết danh tính và vai trò của người gọi. Để trả dữ liệu, máy chủ còn phải kiểm tra quan hệ giữa tài khoản và đề hoặc phiên. Ví dụ, hai tài khoản cùng vai trò thí sinh vẫn có phạm vi phiên khác nhau. API xác định quyền từ cơ sở dữ liệu ở thời điểm yêu cầu. Thu hồi phiên xác thực chủ động là hạng mục mở rộng trong PRD.

**Minh họa** Một yêu cầu đi qua hai chốt gồm “Token hợp lệ” và “Có quyền trên đề hoặc phiên”. [Mã JWT](../../backend/auth.py) · [Hợp đồng API](../API_CONTRACT.md)

## Slide 4 · HTTPS và chuỗi tin cậy

**Thời lượng** 55 giây

### Nội dung chiếu

```text
Android / Streamlit ── HTTPS ── Caddy ── FastAPI
```

- Caddy kết thúc TLS với chứng chỉ do CA nội bộ của demo cấp.
- Android yêu cầu URL API dùng HTTPS; bản debug có thể nạp thêm CA demo.
- Client xác minh chứng chỉ và tên máy chủ; client Android tắt tự động chuyển hướng.
- Pinning và Play Integrity thuộc phạm vi nâng cấp M6.

### Lời thuyết trình

> Khi trình bày HTTPS cần chỉ rõ đoạn được bảo vệ: từ client tới Caddy. Sau gateway, Caddy chuyển tiếp vào FastAPI trong môi trường demo. Android chỉ chấp nhận URL HTTPS và cấu hình CA nội bộ cho bản debug. CA bổ sung giúp xác minh chứng chỉ demo theo chuỗi tin cậy. M6 dự kiến giới hạn điểm cuối bằng pin và có pin dự phòng; Play Integrity bổ sung tín hiệu toàn vẹn thiết bị hoặc ứng dụng cần được xác minh phía máy chủ.

**Minh họa** Tô đậm đoạn client đến Caddy và ghi rõ vị trí kết thúc TLS. [Cấu hình Caddy](../../Caddyfile) · [Client Android](../../mobile/lib/api.dart) · [PRD](../product/PRD-Thi-trac-nghiem.docx)

## Slide 5 · Khóa phiên thiết bị và kiểm soát đồng thời

**Thời lượng** 65 giây

### Nội dung chiếu

```text
ANDROID_ID → mã băm phía app → HMAC phía API → khóa thiết bị
```

- Một khóa thiết bị có tối đa một phiên `active`.
- Cùng tài khoản, đề và thiết bị tiếp tục phiên với biến thể và hạn nộp ban đầu.
- Khóa giao dịch tuần tự hóa mở phiên; chỉ mục duy nhất có điều kiện giữ ràng buộc ở PostgreSQL.
- API từ chối yêu cầu mở phiên không tương thích với phiên đang hoạt động.

### Lời thuyết trình

> Kiểm tra rồi tạo phiên qua hai thao tác rời có thể gặp tranh chấp khi hai yêu cầu đến gần nhau. Backend khóa giao dịch theo khóa thiết bị và PostgreSQL có chỉ mục duy nhất cho phiên đang hoạt động. Hai lớp này giữ ràng buộc khi có yêu cầu đồng thời. Mã gửi từ Android là dữ liệu giả danh dùng để quản lý phiên. Việc xác minh tính toàn vẹn thiết bị là phạm vi riêng của M6.

**Minh họa** Vẽ hai yêu cầu hội tụ ở khóa giao dịch và một phiên hoạt động ở đầu ra. [Mở phiên](../../backend/main.py:354) · [Chỉ mục duy nhất](../../backend/schema.sql:36)

## Slide 6 · Toàn vẹn bài làm, thời hạn và gửi lại

**Thời lượng** 80 giây

### Nội dung chiếu

- Máy chủ cấp biến thể cố định theo phiên và giữ đáp án đúng.
- Sau khi khóa phiên, API kiểm giờ máy chủ, chủ phiên và tính hợp lệ của lựa chọn trong biến thể.
- Gửi lại cùng ID và nội dung trả biên nhận cũ; ID trùng với nội dung khác bị từ chối.
- Hết giờ: chốt từ lựa chọn hợp lệ đã nhận trong hạn. Nộp lặp trả kết quả đã lưu.

### Lời thuyết trình

> Máy chủ kiểm chủ phiên trước khi xử lý lượt ghi. Với dữ liệu mới, thời điểm tính hạn là giờ máy chủ sau khi lấy khóa, nên app chỉnh đồng hồ không kéo dài hạn. Nếu mạng gián đoạn, app giữ lựa chọn mới nhất mỗi câu và dùng lại ID khi gửi lại cùng yêu cầu. Giả sử phản hồi bị thất lạc, máy chủ có thể trả lại biên nhận mà không ghi thêm lần nữa. Cơ chế này xử lý retry của thao tác phiên; PRD còn yêu cầu bảo vệ chống phát lại cho yêu cầu nhạy cảm ở mốc M6.

**Minh họa** Trục thời gian gồm một lượt ghi trước hạn, một lượt gửi lại cùng ID và một lượt ghi mới tới sau hạn. [Hạn nộp và retry](../API_CONTRACT.md#cutoff-and-retries) · [Kiểm quyền và biên nhận](../../backend/main.py:388)

## Slide 7 · Bảo vệ cửa sổ thi và quyền riêng tư

**Thời lượng** 55 giây

### Nội dung chiếu

- `FLAG_SECURE` được bật ở cửa sổ thi để chặn chụp hoặc ghi màn hình qua hệ điều hành.
- Thí sinh xác nhận đúng phiên bản thông báo trước khi mở phiên.
- Thu lựa chọn, mã thiết bị giả danh, lượt chuyển nền và dấu hiệu root cơ bản; không yêu cầu camera, micro hoặc sinh trắc học.
- Trước khi dùng dữ liệu thật cần chốt cơ sở xử lý, thời hạn lưu và quy trình xóa.

### Lời thuyết trình

> Bảo vệ cửa sổ thi giúp hạn chế việc lưu nội dung qua chức năng chụp và ghi của Android. Camera bên ngoài nằm ngoài phạm vi đó. Ở phía dữ liệu, thông báo cho biết mục đích, dữ liệu thu, ai được xem, cách xử lý dữ liệu demo và kênh liên hệ. Bản demo dùng tài khoản giả lập. Hồ sơ bàn giao cần kiểm tra bằng chứng trên thiết bị thật và mô tả cách quản lý dữ liệu khi chuyển sang sử dụng thực tế.

**Minh họa** Dùng ảnh thông báo quyền riêng tư và khoanh phần dữ liệu thu, quyền truy cập, thời hạn lưu. [Thông báo](evidence/04-app-privacy-notice.png) · [Mã Android](../../mobile/android/app/src/main/kotlin/vn/atbmtt/atbmtt_mobile/MainActivity.kt)

## Slide 8 · Cảnh báo và giới hạn suy luận

**Thời lượng** 60 giây

### Nội dung chiếu

| Quy tắc | Điều kiện kích hoạt |
| --- | --- |
| R01 | Lựa chọn đầu tiên được chấp nhận có thời gian xem do app báo dưới 2.000 ms |
| R02 | Hơn 5 lần đổi lựa chọn được lưu, bỏ qua lượt chọn đầu và retry |
| R03 | Ít nhất 2 sự kiện chuyển nền được chấp nhận |
| R04 | Tín hiệu root cơ bản, tính tối đa một lần mỗi phiên |

**Điểm bất thường** 0–4. Mỗi quy tắc cộng một điểm. Điểm bài được chấm độc lập.

### Lời thuyết trình

> Giảng viên thấy lý do, giá trị quan sát và ngưỡng chứ không chỉ thấy một con số. Ví dụ, một lần chuyển nền chưa tạo R03, hai lượt hợp lệ mới tạo cảnh báo. Thời gian xem do app báo và kiểm tra root cơ bản đều có giới hạn. Các tín hiệu cho biết phiên nào cần xem lại, còn việc diễn giải cần bối cảnh. M8 đặt mục tiêu đánh giá trên dữ liệu có nhãn khi đủ mẫu và ghi rõ số ca đúng, sai.

**Minh họa** Chiếu một phiên trên dashboard và chỉ vào mã quy tắc, giá trị quan sát, ngưỡng. [Quy tắc](../API_CONTRACT.md#cutoff-and-retries) · [Dashboard](evidence/07-dashboard-results.png)

## Slide 9 · Kiểm thử bảo mật và chứng cứ

**Thời lượng** 60 giây

### Nội dung chiếu

| Tình huống | Kết quả kỳ vọng | Trạng thái theo hồ sơ |
| --- | --- | --- |
| Gọi API ngoài phạm vi | Từ chối đọc/ghi dữ liệu phiên hoặc đề | Có kiểm thử quyền qua HTTPS |
| Mở phiên đồng thời cùng thiết bị | Chỉ một phiên hoạt động, phiên hợp lệ vẫn dùng được | Có ca nghiệm thu API |
| Lưu hoặc nộp lặp, dữ liệu đến sau hạn | Biên nhận/kết quả ổn định, lượt ghi mới ngoài hạn bị từ chối | Có bằng chứng API; cần chạy lại trên bản bàn giao |
| Chụp/ghi màn hình, chuyển nền | Nội dung đề không xuất hiện; R03 đúng ở ngưỡng hai lượt | Còn chờ bằng chứng Android thật |
| Quét APK cuối | Đạt ngưỡng MobSF theo tiêu chí AC-06 | Còn chờ kết quả |

### Lời thuyết trình

> Em sẽ chiếu bằng chứng nghiệm thu HTTPS trước, rồi chỉ một phiên có cảnh báo để đối chiếu lý do và ngưỡng. Kết quả API chứng minh hành vi đã thử trong môi trường đó. Kiểm thử chụp/ghi màn hình và chuyển nền cần thêm minh chứng từ Android thật. Kết quả quét APK cuối phải gắn với đúng bản build bàn giao.

**Minh họa** Chiếu ảnh nghiệm thu HTTPS và đánh dấu các ca đã chạy. [Minh chứng kiểm thử](evidence/02-docker-acceptance-https.jpg) · [Nhật ký nghiệm thu](../plans/active/mvp-thi-trac-nghiem.md#kết-quả)

## Slide 10 · Điều kiện hoàn thành phần bảo mật

**Thời lượng** 60 giây

### Nội dung chiếu

- **AC-02 đến AC-05:** chứng cứ theo bản build cho bảo vệ màn hình, khóa thiết bị, ngưỡng cảnh báo, kiểm quyền và các ca biên.
- **AC-06:** bản quét MobSF cuối có 0 High/Critical trong nhóm lưu trữ và truyền tải, tối đa 3 Low có giải trình.
- **AC-07:** threat model, ma trận kiểm thử, ngưỡng cảnh báo, đối chiếu quyền riêng tư và quy tắc lưu/xóa dữ liệu.
- **M6–M9:** kiểm chứng các nâng cấp bảo mật, quyền riêng tư và đóng gói theo phạm vi chốt trong PRD.

### Lời thuyết trình

> Bản hiện tại có nhiều lớp bảo vệ, từ xác thực và phân quyền đến khóa phiên, kiểm hạn và cảnh báo có căn cứ. Điều kiện hoàn thành là chứng minh các lớp đó bằng kết quả theo đúng thiết bị, môi trường và bản build. Phần còn chờ gồm Android thật, quét APK cuối và các hạng mục bảo mật mở rộng đã chốt. Với dữ liệu thật, cần có cả bằng chứng về quyền truy cập và quy trình lưu, xóa dữ liệu.

**Minh họa** Dùng checklist nghiệm thu với trạng thái “Đã có chứng cứ” và “Còn chờ” như slide trước. [PRD](../product/PRD-Thi-trac-nghiem.docx) · [Kế hoạch nghiệm thu](../plans/active/mvp-thi-trac-nghiem.md)

## Phụ lục phản biện · Ngoài 10 phút

| Câu hỏi | Trả lời ngắn |
| --- | --- |
| JWT hợp lệ có đọc được phiên của người khác không? | API kiểm chủ phiên sau khi xác thực. Vai trò thí sinh giống nhau, phạm vi từng tài khoản khác nhau. |
| CA demo có phải pinning không? | Client dùng CA demo để xác minh chuỗi chứng chỉ và danh tính máy chủ. Pinning là cơ chế bổ sung trong M6. |
| Hai yêu cầu mở phiên cùng lúc có tạo hai bản ghi đang thi không? | Khóa giao dịch tuần tự hóa yêu cầu trên cùng khóa thiết bị. Chỉ mục duy nhất giữ ràng buộc một phiên đang hoạt động. |
| Cơ chế retry đã chống phát lại hoàn toàn chưa? | Biên nhận theo ID giữ kết quả ổn định khi gửi lại cùng thao tác. M6 có yêu cầu riêng về chống phát lại cho yêu cầu nhạy cảm và thu hồi phiên. |
| Có thể kết luận gian lận từ root hoặc chuyển nền không? | Các tín hiệu có giới hạn và đi kèm lý do, số quan sát, ngưỡng để rà soát. Điểm bài được tính độc lập. |
| Bản cuối đã đạt ngưỡng MobSF chưa? | Hồ sơ hiện chưa có kết quả quét APK cuối. Số liệu trên slide là ngưỡng cần đạt theo PRD. |
