# ATBMTT Android student client

Run from this directory after starting the API. Supply an HTTPS origin via
`API_BASE_URL`. The client appends `/api/v1`.

```powershell
flutter pub get
flutter analyze
flutter test
flutter run --dart-define=API_BASE_URL=https://10.0.2.2:8443
```

For an Android emulator, `10.0.2.2` is the host address. The server
certificate must include the address or DNS name used by the client. If your
demo uses a dedicated local CA, add it to debug builds while preserving
certificate and host validation:

```powershell
$ca64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\path\to\ca.pem'))
flutter run --dart-define=API_BASE_URL=https://10.0.2.2:8443 --dart-define=DEV_CA_PEM_BASE64=$ca64
```

Only debug builds accept the additional CA. For other builds, use a server
certificate rooted in the system trust store. Pending answers and events stay
in memory while the app process is running. The server retains synchronized
answers and resumes an active attempt for the same account, exam, and device.
