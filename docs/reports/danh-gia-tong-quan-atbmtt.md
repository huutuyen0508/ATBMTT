# Đánh giá tổng quan dự án ATBMTT

Sau khi đối chiếu mã nguồn hiện tại, yêu cầu sản phẩm, kế hoạch MVP, các bản cập nhật bảo mật và bằng chứng kiểm thử, mình đánh giá dự án **đã hoàn thiện khoảng 85–90% nếu xét theo phạm vi đồ án môn An toàn và bảo mật thông tin**.

Đây là mức ước lượng chuyên môn của mình dựa trên chức năng đã triển khai và mức độ kiểm chứng, chưa phải kết quả nghiệm thu chính thức.

Dự án hiện đã có đủ các thành phần để tổ chức một kỳ thi trắc nghiệm trực tuyến, từ tạo đề, làm bài, chấm điểm đến giám sát và phân tích hành vi bất thường.

---

## 1. Tổng quan tiến độ các phân hệ

| Phân hệ | Tiến độ ước tính | Đánh giá |
|---|---:|---|
| Kiến trúc hệ thống | 95% | 🟢 Tốt |
| Backend FastAPI | 95% | 🟢 Tốt |
| Database PostgreSQL | 95% | 🟢 Tốt |
| Ứng dụng Android | 85% | 🟡 Cần nghiệm thu thiết bị thật |
| Website giáo viên | 85% | 🟢 Đủ nghiệp vụ chính |
| Xác thực và phân quyền | 95% | 🟢 Tốt |
| Bảo mật dữ liệu | 90% | 🟢 Tốt |
| Phòng chống gian lận | 85% | 🟡 Cần kiểm chứng thực tế |
| Phân tích hành vi bất thường | 80% | 🟡 Cần đánh giá thuật toán |
| Kiểm thử và CI/CD | 85% | 🟢 Khá tốt |
| Triển khai hệ thống | 85% | 🟡 Cần nghiệm thu bản cuối |
| Tài liệu và báo cáo | 70% | 🟡 Cần cập nhật |

---

## 2. Kiến trúc hệ thống

Dự án đã xây dựng được kiến trúc phân tách tương đối rõ ràng.

```mermaid
flowchart TD
    A[Android - Flutter<br/>Thí sinh]
    B[Next.js Dashboard<br/>Giảng viên]
    C[Caddy Gateway<br/>HTTPS / TLS]
    D[FastAPI<br/>Xác thực và xử lý nghiệp vụ]
    E[(PostgreSQL 17)]
    F[Audit Log<br/>Kiểm tra toàn vẹn]
    G[Analytics<br/>Phân tích gian lận]
    H[Google Play Integrity]

    A --> C
    B --> C
    C --> D
    D --> E
    D --> F
    D --> G
    D -.-> H
```

### Công nghệ đã sử dụng

| Thành phần | Công nghệ |
|---|---|
| Ứng dụng thí sinh | Flutter, Dart, Kotlin |
| Website giáo viên | Next.js, TypeScript |
| Backend | Python, FastAPI |
| Database | PostgreSQL 17 |
| Gateway | Caddy |
| Giao tiếp | HTTPS, REST API, JSON |
| Xác thực | JWT Ed25519 |
| Triển khai | Docker Compose |
| CI | GitHub Actions |
| Kiểm thử | Pytest, Flutter Test, Playwright |
| Đánh giá bảo mật | MobSF, OWASP ZAP, Bandit, pip-audit |

**Nhận xét:** Kiến trúc phù hợp với đồ án bảo mật. Các nghiệp vụ quan trọng như xác thực, quản lý thời gian, lưu đáp án và chấm điểm đều được đặt phía máy chủ.

---

# 3. Những chức năng đã hoàn thành

## 3.1. Ứng dụng Android dành cho thí sinh

### Nghiệp vụ thi

| Chức năng | Trạng thái |
|---|---|
| Đăng nhập tài khoản | ✅ |
| Lưu phiên đăng nhập an toàn | ✅ |
| Xem danh sách đề được giao | ✅ |
| Xem thông tin đề thi | ✅ |
| Xác nhận chính sách quyền riêng tư | ✅ |
| Bắt đầu làm bài | ✅ |
| Xáo trộn câu hỏi và đáp án | ✅ |
| Đồng hồ đếm ngược theo máy chủ | ✅ |
| Chọn và thay đổi đáp án | ✅ |
| Điều hướng nhanh giữa các câu | ✅ |
| Hiển thị tiến độ làm bài | ✅ |
| Tự động đồng bộ đáp án | ✅ |
| Lưu đáp án khi mất mạng | ✅ |
| Tiếp tục phiên thi | ✅ |
| Nộp bài | ✅ |
| Xử lý hết giờ | ✅ |
| Xem kết quả | ✅ |

### Bảo mật Android

| Chức năng | Trạng thái |
|---|---|
| Chặn chụp màn hình bằng FLAG_SECURE | 🟡 Có code, cần kiểm chứng máy thật |
| Phát hiện chuyển nền | 🟡 Cần nghiệm thu |
| Phát hiện dấu hiệu root | ✅ Có code |
| Phát hiện Frida/Xposed | ✅ Có code |
| Định danh thiết bị giả danh | ✅ |
| Lưu token bằng Secure Storage | ✅ |
| Lưu hàng đợi đáp án trong vùng bảo mật | ✅ |
| Certificate Pinning | 🟡 Đã sửa cấu hình, cần kiểm chứng thực tế |
| Google Play Integrity | 🟡 Đã tích hợp, chưa xác minh Google thật |
| R8 Obfuscation | ✅ Đã cấu hình |
| Chặn HTTP không mã hóa | ✅ |

**Đánh giá:** Ứng dụng đã có đầy đủ nghiệp vụ chính của một hệ thống thi trắc nghiệm. Phần cần tập trung tiếp theo là độ ổn định và khả năng bảo vệ trên thiết bị Android thật.

---

## 3.2. Website dành cho giáo viên

Hiện tại website có ba nhóm chức năng chính.

### A. Quản lý và tạo đề thi

| Chức năng | Trạng thái |
|---|---|
| Đăng nhập giáo viên | ✅ |
| Tạo đề thi | ✅ |
| Đặt tên đề thi | ✅ |
| Thiết lập thời gian làm bài | ✅ |
| Thiết lập số lần thi | ✅ |
| Phân công sinh viên | ✅ |
| Nhập đề bằng CSV | ✅ |
| Nhập đề bằng JSON | ✅ |
| Dán nội dung đề | ✅ |
| Tải đề mẫu | ✅ |
| Xem trước câu hỏi | ✅ |
| Kiểm tra dữ liệu đầu vào | ✅ |
| Nhập đề từ Excel | ❌ |
| Nhập đề từ Word | ❌ |
| Soạn từng câu hỏi trực tiếp | ❌ |
| Ngân hàng câu hỏi | ❌ |
| Chỉnh sửa và xóa đề đã tạo | ❌ |

### B. Quản lý kết quả thi

- Xem danh sách phiên thi.
- Xem trạng thái làm bài.
- Xem điểm số.
- Theo dõi thời gian thi.
- Xem cảnh báo bất thường.
- Lọc kết quả.
- Xuất bảng điểm CSV.
- Thu hồi phiên thi khẩn cấp.

### C. Trung tâm bảo mật `/security`

- Kiểm tra tính toàn vẹn của Audit Log.
- Xem nhật ký hoạt động.
- Phân tích sự tương đồng đáp án.
- Phân tích thời gian trả lời.
- Phân tích phân bố lựa chọn đáp án.
- Quản lý thời hạn lưu trữ dữ liệu.
- Xóa dữ liệu sinh viên theo chức năng quyền riêng tư.

**Đánh giá:** Website đã đáp ứng nghiệp vụ cốt lõi. Điểm còn yếu nhất về trải nghiệm sử dụng là quy trình tạo và quản lý đề thi, đặc biệt đối với giáo viên không quen CSV hoặc JSON.

---

## 3.3. Backend và API

Backend hiện có **23 endpoint nghiệp vụ** được khai báo trong [backend/main.py](backend/main.py).

| Nhóm API | Chức năng |
|---|---|
| Authentication | Đăng nhập, làm mới token, đăng xuất, đổi mật khẩu |
| Students | Danh sách, tạo và khóa tài khoản sinh viên |
| Exams | Tạo đề, danh sách đề, chi tiết đề |
| Sessions | Mở phiên, tiếp tục phiên, thu hồi phiên |
| Answers | Lưu đáp án |
| Events | Ghi nhận sự kiện bất thường |
| Submission | Nộp bài và chấm điểm |
| Receipts | Xác minh biên nhận điểm |
| Results | Truy xuất kết quả |
| Analytics | Phân tích hành vi |
| Audit | Truy xuất và xác minh nhật ký |
| Privacy | Dọn và xóa dữ liệu |

Các nghiệp vụ đã được hỗ trợ gồm:

- Chấm điểm phía máy chủ.
- Kiểm soát thời hạn nộp bài.
- Kiểm soát số lần thi.
- Ngăn phiên thi trùng.
- Xử lý yêu cầu gửi lặp.
- Phân quyền theo người dùng và tài nguyên.
- Đảm bảo tính nhất quán dữ liệu bằng transaction.

**Đánh giá:** Backend là một trong những phần hoàn thiện nhất của dự án.

---

# 4. Đánh giá chuyên sâu về An toàn và bảo mật thông tin

Đây là phần có giá trị học thuật nổi bật nhất của đồ án.

## 4.1. Đối chiếu theo mô hình CIA Triad

| Nguyên tắc | Giải pháp đã triển khai | Đánh giá |
|---|---|---|
| **Confidentiality – Bí mật** | HTTPS, TLS, Secure Storage, phân quyền, bảo vệ đáp án | 🟢 Tốt |
| **Integrity – Toàn vẹn** | Ed25519, HMAC, Audit Hash-chain, chữ ký kết quả thi | 🟢 Rất tốt |
| **Availability – Sẵn sàng** | Rate Limiting, Connection Pool, đồng bộ offline, giới hạn tài nguyên | 🟡 Khá |

Phần Availability vẫn cần thêm bằng chứng kiểm thử tải, sao lưu và phục hồi dữ liệu.

## 4.2. Các cơ chế bảo mật đã triển khai

| STT | Cơ chế | Mục đích |
|---:|---|---|
| 1 | HTTPS/TLS | Bảo vệ dữ liệu truyền tải |
| 2 | Password Hashing | Bảo vệ mật khẩu |
| 3 | JWT Ed25519 | Xác thực token bằng chữ ký số |
| 4 | Refresh Token Rotation | Kiểm soát vòng đời token |
| 5 | Token Revocation | Thu hồi quyền truy cập |
| 6 | Device-bound JWT | Ràng buộc tài khoản với thiết bị |
| 7 | RBAC | Phân quyền giáo viên và sinh viên |
| 8 | Rate Limiting | Hạn chế đăng nhập sai liên tục |
| 9 | Anti-Replay | Chống phát lại yêu cầu |
| 10 | Certificate Pinning | Kiểm tra chứng chỉ máy chủ |
| 11 | Secure Storage | Bảo vệ dữ liệu trên thiết bị |
| 12 | FLAG_SECURE | Bảo vệ nội dung màn hình thi |
| 13 | Device Tamper Detection | Phát hiện dấu hiệu can thiệp thiết bị |
| 14 | Play Integrity | Xác minh tính toàn vẹn ứng dụng và thiết bị |
| 15 | Audit Hash-chain | Phát hiện thay đổi nhật ký |
| 16 | Signed Score Receipt | Xác minh tính toàn vẹn kết quả thi |
| 17 | Least Privilege | Giới hạn quyền truy cập database |
| 18 | Database TLS | Mã hóa kết nối database |
| 19 | Data Retention | Kiểm soát thời gian lưu dữ liệu |
| 20 | Container Hardening | Giảm quyền và tài nguyên container |
| 21 | Security Headers | Tăng cường bảo vệ website |
| 22 | R8 Obfuscation | Làm khó quá trình phân tích mã APK |

Các cơ chế trên có mức độ kiểm chứng khác nhau. Việc đã triển khai mã nguồn chưa đồng nghĩa tất cả đều đã được nghiệm thu trong môi trường thực tế.

## 4.3. Privacy by Design

Một điểm cộng của dự án là cách tiếp cận quyền riêng tư.

- Không yêu cầu camera để giám sát thí sinh.
- Không yêu cầu microphone.
- Không thu thập dữ liệu sinh trắc học.
- Sử dụng mã thiết bị giả danh.
- Yêu cầu xác nhận thông báo quyền riêng tư.
- Có cơ chế giới hạn thời gian lưu trữ dữ liệu.
- Có chức năng xóa dữ liệu sinh viên.
- Cảnh báo bất thường không tự động trừ điểm.

Đây là nội dung rất nên đưa vào báo cáo và phần phản biện đồ án. Tuy nhiên, chưa có đủ cơ sở để tuyên bố hệ thống tuân thủ đầy đủ GDPR.

---

# 5. Phòng chống và phân tích gian lận

Dự án đã triển khai nhiều lớp bảo vệ.

| Lớp bảo vệ | Cơ chế |
|---|---|
| Trước khi thi | Xác thực tài khoản, kiểm tra thiết bị, phân công đề |
| Khi bắt đầu thi | Khóa phiên, giới hạn thiết bị, xác nhận quyền riêng tư |
| Trong khi thi | Xáo trộn đề, bảo vệ màn hình, ghi nhận chuyển nền |
| Khi nộp bài | Kiểm tra thời gian, chấm điểm phía máy chủ |
| Sau khi thi | Phân tích đáp án, thời gian, nhật ký và chữ ký kết quả |

### Các thuật toán phân tích đã bổ sung

| Thuật toán | Mục đích |
|---|---|
| Answer Similarity | Xác định các cặp thí sinh có đáp án tương đồng cao |
| Z-score | Phân tích thời gian trả lời bất thường |
| Shannon Entropy | Phân tích mức độ phân bố lựa chọn đáp án |

Mã nguồn tại [backend/analytics.py](backend/analytics.py).

**Điểm cần cải thiện:** Cần kiểm thử các thuật toán trên bộ dữ liệu giả lập lớn hơn, đo tỷ lệ cảnh báo nhầm và đánh giá ảnh hưởng của độ khó câu hỏi.

Hiện tại có thể trình bày đây là hệ thống **hỗ trợ phát hiện dấu hiệu gian lận bằng phương pháp thống kê**. Chưa nên tuyên bố hệ thống có khả năng kết luận chính xác hành vi gian lận.

---

# 6. Dữ liệu và tài khoản demo

| Dữ liệu | Hiện trạng |
|---|---:|
| Tài khoản giáo viên mặc định | 1 |
| Tài khoản sinh viên mặc định | 2 |
| Đề thi seed | 1 |
| Số câu hỏi đề seed | 20 |
| Số đáp án mỗi câu seed | 4 |
| Số câu hỏi mẫu CSV/JSON trên web | 2 |
| Số đáp án mỗi câu mẫu web | 3 |

Mình đánh giá dữ liệu demo hiện còn khá ít, đặc biệt khi dự án đã có chức năng phân tích thống kê.

### Đề xuất dữ liệu phục vụ nghiệm thu

- 3–5 đề thi khác nhau.
- 20–40 câu hỏi mỗi đề.
- 30–50 tài khoản sinh viên giả lập.
- Nhiều phiên thi đã hoàn thành.
- Một số phiên thi có hành vi bất thường giả lập.

Bộ dữ liệu này sẽ giúp dashboard giáo viên và các thuật toán phân tích thể hiện được giá trị rõ ràng hơn.

---

# 7. Kết quả kiểm thử và đánh giá bảo mật

## Kết quả đã được ghi nhận trong repository

| Công cụ | Kết quả đã ghi nhận |
|---|---:|
| Backend + Dashboard Pytest | 23/23 PASS |
| Next.js Unit Test | 3/3 PASS |
| Playwright E2E | 4/4 PASS |
| HTTPS Acceptance | 4/4 PASS |
| Security Demo Scenarios | 9/9 PASS |
| Bandit | 0 Medium, 0 High |
| pip-audit | 0 lỗ hổng đã biết theo lần quét |
| OWASP ZAP | 61 PASS, 0 FAIL |
| MobSF Android | **89/100** |

Nguồn: [Kế hoạch bảo mật M6–M8](docs/plans/active/security-hardening-and-m6-m8.md) và [báo cáo MobSF](docs/reports/evidence/mobsf-release-summary.json).

## Kết quả sau lần sửa code gần nhất

| Kiểm thử | Kết quả |
|---|---:|
| Flutter Test | ✅ 10/10 |
| Backend Integrity Unit Test | ✅ 2/2 |
| Backend Integration Test | ⚠️ Chưa chạy lại do thiếu PyJWT |
| Android Native Build | Chưa thực hiện theo yêu cầu trước |
| Google Play Integrity thực tế | Chưa nghiệm thu |

Các kết quả quét bảo mật trước đây thuộc phiên bản đã được kiểm thử tại thời điểm đó. Bản code mới nhất cần được kiểm chứng lại trước khi bàn giao.

---

# 8. Những phần còn thiếu và cần ưu tiên

## 🔴 P0 — Cần hoàn thành trước khi nghiệm thu

| Công việc | Lý do |
|---|---|
| Kiểm thử trên điện thoại Android thật | Xác minh các chức năng bảo vệ thiết bị |
| Kiểm tra chặn chụp và quay màn hình | Hoàn thành AC-02 |
| Kiểm tra mất mạng và đồng bộ lại | Hoàn thành AC-03 |
| Kiểm tra chuyển nền và chia đôi màn hình | Hoàn thành AC-04 |
| Kiểm chứng Certificate Pinning | Xác nhận cấu hình và hành vi thực tế |
| Kiểm chứng Play Integrity | Xác nhận tích hợp Android và Google |
| Chạy lại toàn bộ test trên bản cuối | Phát hiện lỗi tích hợp |
| Hoàn thiện cấu hình môi trường | Workspace hiện chưa có `.env` |

## 🟠 P1 — Nên bổ sung để nâng chất lượng đồ án

| Công việc | Giá trị |
|---|---|
| Nhập đề từ Excel | Thuận tiện cho giáo viên |
| Soạn câu hỏi trực tiếp trên web | Cải thiện trải nghiệm |
| Quản lý danh sách đề đã tạo | Hoàn thiện nghiệp vụ |
| Quản lý tài khoản sinh viên trên web | Tận dụng API đã có |
| Bổ sung dữ liệu demo | Tăng tính thuyết phục |
| Kiểm thử nhiều thí sinh đồng thời | Đánh giá khả năng chịu tải |
| Kiểm thử sao lưu và phục hồi | Đánh giá tính sẵn sàng |
| Đánh giá độ chính xác cảnh báo | Tăng giá trị học thuật |
| Cập nhật báo cáo và sơ đồ kiến trúc | Đồng bộ với mã nguồn mới |

## 🟡 P2 — Có thể phát triển sau

- Nhập đề từ Word.
- Ngân hàng câu hỏi.
- Phân loại câu hỏi theo độ khó.
- Sinh nhiều mã đề từ ngân hàng câu hỏi.
- Quản lý lớp học.
- Lập lịch thi.
- Xuất báo cáo PDF.
- Giám sát phiên thi theo thời gian thực.

Các mục này là đề xuất mở rộng, không phải điều kiện bắt buộc của MVP hiện tại.

---

# 9. Đánh giá dưới góc độ giảng viên chấm đồ án

Nếu mình đóng vai trò giảng viên phản biện và đánh giá dựa trên mã nguồn cùng bằng chứng hiện có:

| Tiêu chí | Điểm tham khảo |
|---|---:|
| Phân tích và thiết kế hệ thống | 9/10 |
| Mức độ hoàn thiện chức năng | 8.5/10 |
| Áp dụng kiến thức ATBMTT | 9.5/10 |
| Mật mã học và bảo vệ dữ liệu | 9/10 |
| Phòng chống gian lận | 8.5/10 |
| Kiến trúc và tổ chức mã nguồn | 8.5/10 |
| Giao diện và trải nghiệm người dùng | 8/10 |
| Kiểm thử và minh chứng | 8/10 |
| Tính ứng dụng thực tế | 8/10 |
| Tài liệu và khả năng bàn giao | 7/10 |
| **Tổng** | **84/100** |

Đây là thang điểm tự xây dựng để tham khảo, chưa dựa trên rubric chính thức của giảng viên.

---

# 10. Kết luận và định hướng tiếp theo

Theo mình, dự án hiện đã **vượt phạm vi MVP ban đầu về số lượng cơ chế bảo mật**, đặc biệt ở các phần:

- Chữ ký số Ed25519 cho kết quả thi.
- Nhật ký HMAC Hash-chain.
- Xác thực ràng buộc thiết bị.
- Phân tích hành vi bằng thống kê.
- Privacy by Design.
- Kiểm thử bảo mật bằng các công cụ chuyên dụng.

Điểm còn thiếu lớn nhất hiện tại là **bằng chứng nghiệm thu thực tế và mức độ hoàn thiện nghiệp vụ phía giáo viên**.

Mình đề xuất thứ tự thực hiện tiếp theo như sau:

1. **Hoàn thiện website giáo viên**, đặc biệt chức năng tạo và quản lý đề.
2. Bổ sung dữ liệu mẫu đủ lớn để demo.
3. Kiểm thử toàn bộ luồng Android và website trên cùng hệ thống.
4. Nghiệm thu bảo mật trên thiết bị thật.
5. Chạy lại các công cụ quét bảo mật và lưu minh chứng.
6. Hoàn thiện báo cáo, slide và kịch bản phản biện.

Nếu mục tiêu là đạt điểm cao trong môn ATBMTT, mình khuyên ưu tiên chứng minh các cơ chế bảo mật hiện có hoạt động đúng trước khi mở rộng thêm nhiều tính năng mới.

*Đánh giá này dựa trên việc đọc mã nguồn, tài liệu và kết quả kiểm thử đã có. Mình không chỉnh sửa code, build hoặc chạy thêm hệ thống trong lần đánh giá này.*