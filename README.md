# ATBMTT

Ứng dụng thi trắc nghiệm Android cho đồ án An toàn và bảo mật thông tin. FastAPI quản lý phiên và chấm điểm trên PostgreSQL. Giảng viên xem điểm, rà soát cảnh báo và tạo đề trên dashboard Next.js. Bản demo dùng đề và tài khoản giả lập.

- [Kiến trúc](docs/architec.md)
- [Hợp đồng API](docs/API_CONTRACT.md)
- [Kế hoạch và nghiệm thu MVP](docs/plans/active/mvp-thi-trac-nghiem.md)

## Khởi động bản demo

Cần Docker với Compose v2, Flutter SDK và Android SDK. Sao chép `.env.example` thành `.env` và điền các giá trị sau:

| Biến | Giá trị dùng cho demo |
| --- | --- |
| `POSTGRES_PASSWORD` | Chuỗi ngẫu nhiên gồm chữ và số, dùng trong URL kết nối PostgreSQL. |
| `JWT_SECRET` | Bí mật ngẫu nhiên ít nhất 32 byte. |
| `DEMO_PASSWORD` | Mật khẩu chung cho ba tài khoản thử nghiệm `teacher`, `student1`, `student2`. |
| `DEMO_HOST` | IP LAN của máy chạy Compose nếu dùng Android thật, hoặc `10.0.2.2` với Android Emulator. |

```powershell
docker compose config --quiet
docker compose up --build -d
docker compose ps
```

Dashboard mở tại `https://localhost:8501` trên máy chạy Compose. Đăng nhập bằng tài khoản `teacher`. API xác thực qua HTTPS cổng 8443. Caddy tạo CA riêng cho bản demo. Xuất chứng chỉ gốc công khai để cấu hình trình duyệt và máy kiểm thử:

```powershell
docker compose cp gateway:/trust/root.crt ./demo-root.crt
```

Để đối chiếu với dashboard Streamlit, chạy `docker compose --profile legacy-dashboard up -d dashboard` và mở `http://localhost:8502`.

Bản Flutter debug nhận chứng chỉ CA demo qua tham số build và xác minh tên/IP của máy chủ. Dùng tên/IP trùng `DEMO_HOST`. Mỗi thí sinh dùng tài khoản và thiết bị riêng khi kiểm chứng hai phiên đồng thời.

```powershell
$ca64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path demo-root.crt)))
$demoHost = '10.0.2.2'
Set-Location mobile
flutter pub get
flutter analyze
flutter test
flutter run "--dart-define=API_BASE_URL=https://${demoHost}:8443" "--dart-define=DEV_CA_PEM_BASE64=$ca64"
```

Để tạo APK cho cùng môi trường demo, dùng `flutter build apk --debug` với hai tham số `--dart-define` như trên. Tệp build nằm tại `mobile/build/app/outputs/flutter-apk/app-debug.apk`.

Để dừng các dịch vụ demo và giữ dữ liệu đã tạo, dùng `docker compose down`.

## Kiểm thử

Kiểm tra Next.js với Node.js 22.18 trở lên trong thư mục `web`.

```powershell
npm ci
npm test
npm run build
```

Kiểm thử trình duyệt dùng Playwright và máy chủ API giả lập qua TLS. Cần `openssl` trong PATH hoặc trỏ `TEST_OPENSSL` đến chương trình OpenSSL.

```powershell
npx playwright install chromium
npm run test:e2e
```

Tại thư mục gốc, tạo môi trường Python 3.12 rồi cài các phụ thuộc kiểm thử:

```powershell
python -m pip install -r backend/requirements.txt -r dashboard/requirements.txt pytest httpx ruff
python -m ruff check backend dashboard tests
python -m pytest backend dashboard -q
```

Đặt `BACKEND_TEST_DATABASE_URL` trỏ đến PostgreSQL thử nghiệm có quyền tạo schema để chạy thêm ca hết hạn. Ca này tạo schema riêng và dọn schema sau khi chạy.

Với một môi trường demo cô lập đã khởi động, cấu hình các biến `RUN_ACCEPTANCE=1`, `API_BASE_URL` (URL HTTPS của bản demo), `API_CA_FILE` (đường dẫn tới chứng chỉ gốc công khai) và `DEMO_PASSWORD`, rồi chạy:

```powershell
python -m unittest discover -s tests -p 'test_*.py' -v
```

Đối chiếu yêu cầu và bằng chứng thử nghiệm với [kế hoạch MVP](docs/plans/active/mvp-thi-trac-nghiem.md). Các ca bảo vệ màn hình và rời app cần kiểm tra thêm trên thiết bị Android thật. Sử dụng APK demo và tài khoản giả lập khi thu bằng chứng.
