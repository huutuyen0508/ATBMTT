# Báo cáo đánh giá tổng quan dự án ATBMTT

**Ngày đánh giá:** 13/12/2026  
**Phạm vi:** Hệ thống thi trắc nghiệm trực tuyến cho môn An toàn và bảo mật thông tin  
**Phiên bản:** Commit `674511c` và các thay đổi cục bộ về Certificate Pinning, Play Integrity cùng kiểm thử liên quan.

## 1. Kết luận

Dự án đã triển khai luồng thi từ tạo và phân công đề, làm bài trên Android, lưu đáp án, chấm điểm đến xem kết quả và rà soát cảnh báo trên web. Mức hoàn thiện ước tính **85–90% trong phạm vi đồ án**. Đây là nhận định dựa trên chức năng và bằng chứng hiện có. Nhóm chưa nghiệm thu bản bàn giao cuối.

Điểm nổi bật là chữ ký số cho kết quả thi, nhật ký có thể phát hiện sửa đổi, kiểm soát phiên theo thiết bị và phân tích hành vi mà không cần camera hay micro. Hai việc cần ưu tiên là kiểm chứng trên điện thoại thật và chạy lại toàn bộ luồng với dashboard Next.js sau các thay đổi bảo mật.

## 2. Tiến độ theo phân hệ

Các tỷ lệ dưới đây là ước lượng chuyên môn, không có trọng số hay công thức tổng hợp chính thức. Phần trăm phản ánh cả phạm vi đã triển khai và mức độ kiểm chứng.

| Phân hệ | Ước tính | Nhận xét |
|---|---:|---|
| Kiến trúc hệ thống | 95% | Phân tách ứng dụng, dịch vụ và dữ liệu |
| Backend FastAPI | 95% | Có các nghiệp vụ thi và quản trị cốt lõi |
| PostgreSQL | 95% | Có giao dịch, phân quyền và TLS |
| Ứng dụng Android | 85% | Cần nghiệm thu trên thiết bị thật |
| Website giáo viên | 85% | Còn hạn chế ở khâu soạn và quản lý đề |
| Xác thực và phân quyền | 95% | Có quản lý vòng đời token và giới hạn theo thiết bị |
| Bảo mật dữ liệu | 90% | Cần kiểm chứng cấu hình chứng chỉ trên bản cuối |
| Phòng chống gian lận | 85% | Cần quan sát hành vi thực tế trên Android |
| Phân tích hành vi | 80% | Chưa đo tỷ lệ cảnh báo nhầm |
| Kiểm thử và CI | 85% | Có kiểm thử nhiều lớp, cần chạy lại sau sửa đổi |
| Triển khai | 85% | Cần nghiệm thu cấu hình bàn giao |
| Tài liệu và báo cáo | 70% | Cần cập nhật theo giao diện và kiến trúc mới |

## 3. Kiến trúc và công nghệ

Thí sinh dùng Flutter, Dart và Kotlin trên Android. Giảng viên dùng Next.js và TypeScript. Caddy cung cấp HTTPS. FastAPI xử lý xác thực, phân quyền, thời hạn thi, lưu đáp án và chấm điểm. PostgreSQL 17 lưu dữ liệu nghiệp vụ. Hệ thống dùng Docker Compose để triển khai và GitHub Actions để chạy kiểm tra tự động.

```mermaid
flowchart TD
    A[Android Flutter] --> C[Caddy HTTPS]
    B[Dashboard Next.js] --> C
    C --> D[FastAPI]
    D --> E[(PostgreSQL 17)]
    D --> F[Kiểm tra nhật ký]
    D --> G[Phân tích hành vi]
    D -. Chế độ Google .-> H[Google Play Integrity]
```

Nguyên tắc quan trọng trong [mô tả sản phẩm](../../PRODUCT.md) là máy chủ chỉ tính điểm từ lựa chọn hợp lệ nhận trong hạn. Đồng hồ trên ứng dụng dựa vào thời gian máy chủ. Đáp án đang chờ đồng bộ có thể chưa được tính nếu đến máy chủ sau hạn nộp.

## 4. Chức năng đã triển khai

### 4.1. Ứng dụng Android

- **Trước khi thi**, sinh viên đăng nhập, xem đề được giao, đọc thông tin đề và xác nhận phiên bản thông báo quyền riêng tư.
- **Trong khi thi**, ứng dụng hiển thị câu hỏi và đáp án đã xáo trộn, đồng hồ, tiến độ, danh sách câu và trạng thái đồng bộ. Sinh viên có thể đổi lựa chọn hoặc tiếp tục phiên đang mở trên cùng thiết bị.
- **Khi mất mạng**, ứng dụng giữ lựa chọn chưa đồng bộ trong hàng đợi, lưu vào vùng bảo mật và thử gửi lại. Đồng hồ vẫn chạy.
- **Khi kết thúc**, hệ thống xử lý nộp bài hoặc hết giờ và hiển thị kết quả do máy chủ chốt.

Ứng dụng có mã bảo vệ cửa sổ thi bằng `FLAG_SECURE`, ghi nhận chuyển nền, phát hiện dấu hiệu root, Frida và Xposed, lưu token an toàn và dùng mã thiết bị giả danh. Bản release có cấu hình R8 và chặn HTTP không mã hóa. Hiệu quả trên thiết bị thật vẫn cần được kiểm chứng.

### 4.2. Website giảng viên

| Khu vực | Chức năng hiện có |
|---|---|
| Tạo đề | Đặt tên, thời lượng, số lần thi, phân công sinh viên, tải mẫu, nhập tệp hoặc dán CSV/JSON, kiểm tra và xem trước câu hỏi |
| Kết quả | Theo dõi phiên, trạng thái, điểm số và thời gian, lọc cảnh báo, xuất CSV, thu hồi phiên khẩn cấp |
| Bảo mật | Xem và xác minh nhật ký, xem thống kê bất thường, chạy dọn dữ liệu quá hạn và xóa dữ liệu sinh viên |

[Form tạo đề](../../web/app/(teacher)/exams/new/create-exam-form.tsx) hiện chỉ nhận CSV và JSON. Giáo viên chưa thể nhập trực tiếp Word hoặc Excel, soạn từng câu bằng biểu mẫu, quản lý ngân hàng câu hỏi hay sửa và xóa đề đã tạo. API quản lý tài khoản sinh viên đã có nhưng giao diện quản trị chưa bao phủ đầy đủ các thao tác đó.

### 4.3. Backend và cơ sở dữ liệu

[FastAPI](../../backend/main.py) khai báo **23 endpoint nghiệp vụ**. Các nhóm chức năng gồm xác thực và đổi mật khẩu, quản lý sinh viên, tạo và phân công đề, quản lý phiên, lưu đáp án, ghi nhận sự kiện, nộp bài, xác minh biên nhận, xem kết quả, phân tích hành vi, kiểm tra nhật ký và quản lý dữ liệu cá nhân.

Máy chủ kiểm tra quyền trên từng tài nguyên, giới hạn số lần thi, kiểm soát phiên trùng, xử lý yêu cầu gửi lại và dùng giao dịch cơ sở dữ liệu để duy trì tính nhất quán. Chi tiết giao tiếp nằm trong [hợp đồng API](../API_CONTRACT.md).

## 5. Đánh giá an toàn và bảo mật

| Thuộc tính | Giải pháp đã triển khai | Đánh giá |
|---|---|---|
| Bí mật | HTTPS, TLS cho PostgreSQL, lưu trữ bảo mật, phân quyền và giữ đáp án đúng phía máy chủ | Tốt |
| Toàn vẹn | Chữ ký Ed25519, HMAC, chuỗi băm nhật ký và biên nhận điểm có chữ ký | Rất tốt về thiết kế |
| Sẵn sàng | Giới hạn tần suất, nhóm kết nối cơ sở dữ liệu, hàng đợi offline và giới hạn tài nguyên container | Cần kiểm thử tải, sao lưu và phục hồi |

### Xác thực, dữ liệu và hạ tầng

- Hệ thống băm mật khẩu, ký JWT bằng Ed25519, luân chuyển và thu hồi refresh token, ràng buộc phiên với thiết bị và phân quyền theo vai trò.
- Máy chủ giới hạn tần suất đăng nhập, kiểm tra thời điểm và mã dùng một lần cho các yêu cầu nhạy cảm. Khóa ký JWT và các bí mật HMAC được tách riêng.
- PostgreSQL có vai trò ứng dụng với quyền hạn chế. Tài khoản này chỉ được đọc và thêm bản ghi nhật ký. Chuỗi HMAC hỗ trợ phát hiện thay đổi.
- Container API và web chạy với quyền hạn chế, hệ thống tệp chỉ đọc và giới hạn tài nguyên. Web có các tiêu đề bảo mật HTTP.

### Hai thay đổi gần nhất cần nghiệm thu

1. **Certificate Pinning.** Hướng dẫn đã thống nhất `API_CERT_PINS` với SHA-256 của toàn bộ chứng chỉ máy chủ dạng DER. Ứng dụng báo lỗi nếu chỉ dùng tên biến cũ. Khi không cấu hình pin, ứng dụng vẫn cho phép kết nối theo cơ chế TLS thông thường. Trong [mã hiện tại](../../mobile/lib/api.dart), ứng dụng so khớp pin sau khi nhận phản hồi. Cần đánh giá thời điểm kiểm tra trước khi kết luận pinning bảo vệ dữ liệu gửi đi.
2. **Play Integrity.** Flutter gọi SDK Android và gửi token khi mở phiên. Backend kiểm tra mã băm gắn với đề, thiết bị và phiên bản thông báo quyền riêng tư. Chế độ mặc định là `disabled`. Kiểm thử giả lập đã qua, còn thiếu xác minh với Google Play thật và bản Android mới.

### Quyền riêng tư

Ứng dụng không yêu cầu camera, micro hay sinh trắc học để giám sát. Hệ thống dùng mã thiết bị giả danh, yêu cầu xác nhận thông báo quyền riêng tư và hỗ trợ dọn sự kiện sau 14 ngày, phiên đã đóng sau 30 ngày. Giảng viên có thể yêu cầu xóa dữ liệu sinh viên. Chưa có đủ bằng chứng để kết luận tuân thủ đầy đủ GDPR.

## 6. Phân tích gian lận và dữ liệu demo

[Mô-đun phân tích](../../backend/analytics.py) so sánh đáp án giữa các cặp thí sinh, dùng Z-score để rà soát thời gian trả lời và Shannon entropy để đo mức phân tán của vị trí đáp án được chọn. Các tín hiệu này hỗ trợ giảng viên xem xét, không tự động trừ điểm hay kết luận gian lận.

| Nguồn | Quy mô hiện tại |
|---|---|
| [Dữ liệu khởi tạo](../../backend/seed.py) | 1 giáo viên, 2 sinh viên, 1 đề gồm 20 câu, mỗi câu 4 lựa chọn |
| [Mẫu CSV và JSON trên web](../../web/lib/questions.ts) | Cùng 2 câu hỏi, mỗi câu 3 lựa chọn |

Với hai sinh viên, dữ liệu demo chỉ tạo được một cặp so sánh giữa hai người. Để đánh giá độ tin cậy, nên chuẩn bị 3–5 đề, mỗi đề 20–40 câu, cùng 30–50 tài khoản giả lập. Cần có cả phiên bình thường và phiên có hành vi bất thường đã biết để đo cảnh báo nhầm và xem xét ảnh hưởng của độ khó câu hỏi.

## 7. Bằng chứng kiểm thử

### Kết quả được ghi nhận trước các thay đổi cục bộ

Theo [kế hoạch bảo mật M6–M8](../plans/active/security-hardening-and-m6-m8.md) và [báo cáo MobSF](evidence/mobsf-release-summary.json), nhóm đã ghi nhận các kết quả sau trên phiên bản được kiểm tra tại thời điểm đó.

| Hạng mục | Kết quả ghi nhận |
|---|---|
| Pytest backend và dashboard | 23/23 đạt |
| Unit test Next.js | 3/3 đạt |
| Playwright E2E | 4/4 đạt |
| Nghiệm thu HTTPS | 4/4 đạt |
| Kịch bản demo bảo mật | 9/9 đạt |
| Bandit | 0 phát hiện mức trung bình hoặc cao |
| pip-audit | Không phát hiện lỗ hổng đã biết tại thời điểm quét |
| OWASP ZAP | 61 PASS, 0 FAIL |
| MobSF Android | 89/100, còn 2 cảnh báo |

[Kế hoạch MVP](../plans/active/mvp-thi-trac-nghiem.md) ghi nhận một lần chạy trên máy giả lập Pixel 7 với kết quả 4/20 đồng bộ tới Streamlit. Cần kiểm tra lại luồng tương ứng với dashboard Next.js hiện tại.

### Sau khi sửa cấu hình pin và tích hợp Play Integrity

| Hạng mục | Kết quả |
|---|---|
| Flutter Test | 10/10 đạt trong lần chạy có cấu hình kiểm tra tên biến pin cũ |
| Unit test Play Integrity phía backend | 2/2 đạt với phản hồi Google giả lập |
| Kiểm thử tích hợp backend | Chưa chạy lại được do môi trường thiếu PyJWT |
| Biên dịch Android và xác minh SDK trên thiết bị | Chưa thực hiện sau thay đổi |
| Google Play Integrity thực tế | Chưa nghiệm thu |

Các kết quả trên không xác nhận bản mới nhất đã vượt qua toàn bộ kiểm thử tích hợp và quét bảo mật.

## 8. Công việc còn lại

### P0 — Nghiệm thu bản bàn giao

- [ ] Hoàn thiện cấu hình môi trường và chạy lại bộ kiểm thử tích hợp với PostgreSQL, API, Android và Next.js.
- [ ] AC-02 — Kiểm tra chặn chụp và ghi màn hình trên điện thoại Android thật.
- [ ] AC-03 — Kiểm tra mất mạng, khôi phục hàng đợi, đồng bộ lại và đối chiếu điểm với đáp án máy chủ nhận trong hạn.
- [ ] AC-04 — Kiểm tra chuyển nền, chia đôi màn hình và cảnh báo tương ứng trên dashboard.
- [ ] Xác minh pin đúng, pin sai, pin dự phòng và thời điểm kiểm tra chứng chỉ.
- [ ] Kiểm tra Play Integrity trên ứng dụng được Google Play công nhận.
- [ ] Chạy lại các kiểm thử và quét bảo mật trên bản cuối, lưu phiên bản, môi trường và bằng chứng.

### P1 — Cải thiện trải nghiệm và chất lượng đánh giá

Ưu tiên nhập Excel, soạn câu hỏi trực tiếp, quản lý đề đã tạo và quản lý tài khoản sinh viên trên web. Mở rộng dữ liệu mẫu, đo độ chính xác cảnh báo, kiểm thử tải đồng thời và diễn tập phục hồi dữ liệu. Cập nhật sơ đồ kiến trúc, báo cáo, slide và kịch bản trình diễn.

### P2 — Hướng phát triển sau MVP

Có thể bổ sung nhập Word, ngân hàng câu hỏi, phân loại độ khó, sinh mã đề, quản lý lớp, lập lịch thi, xuất PDF và giám sát thời gian thực. Đây là đề xuất mở rộng ngoài phạm vi nghiệm thu hiện tại.

## 9. Điểm tham khảo

Thang điểm tự đánh giá dưới đây tách biệt với tỷ lệ hoàn thiện dự án. Giảng viên chưa cung cấp thang chấm chính thức cho bản đánh giá này.

| Tiêu chí | Điểm tối đa 10 |
|---|---:|
| Phân tích và thiết kế hệ thống | 9 |
| Mức độ hoàn thiện chức năng | 8,5 |
| Áp dụng kiến thức an toàn và bảo mật thông tin | 9,5 |
| Mật mã học và bảo vệ dữ liệu | 9 |
| Phòng chống gian lận | 8,5 |
| Kiến trúc và tổ chức mã nguồn | 8,5 |
| Giao diện và trải nghiệm người dùng | 8 |
| Kiểm thử và minh chứng | 8 |
| Tính ứng dụng thực tế | 8 |
| Tài liệu và khả năng bàn giao | 7 |
| **Tổng** | **84/100** |

## 10. Khuyến nghị bàn giao

Ưu tiên chứng minh một phiên thi hoàn chỉnh trên điện thoại thật, từ lúc giáo viên giao đề đến khi đối chiếu điểm và cảnh báo trên Next.js. Ghi lại dữ liệu trước và sau khi mất mạng, thời gian máy chủ, đáp án đã nhận và kết quả đã chốt. Bộ bằng chứng này sẽ giúp nhóm giải thích được cách hệ thống bảo vệ tính công bằng của kỳ thi và giới hạn của từng cơ chế bảo mật.
