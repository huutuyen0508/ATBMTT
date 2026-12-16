import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:atbmtt_mobile/api.dart';
import 'package:atbmtt_mobile/pinning.dart';
import 'package:flutter_test/flutter_test.dart';

String? _resolveOpenSsl() {
  final env = Platform.environment['TEST_OPENSSL'];
  final candidates = <String>[
    if (env != null && env.isNotEmpty) env,
    'openssl',
    r'C:\Program Files\Git\usr\bin\openssl.exe',
    r'C:\Program Files\Git\mingw64\bin\openssl.exe',
  ];
  try {
    final whereGit = Process.runSync(
      Platform.isWindows ? 'where' : 'which',
      ['git'],
    );
    if (whereGit.exitCode == 0) {
      for (final line in whereGit.stdout.toString().split('\n')) {
        final gitPath = line.trim();
        if (gitPath.isEmpty) continue;
        final gitRoot = File(gitPath).parent.parent.path;
        candidates.add('$gitRoot${Platform.pathSeparator}usr${Platform.pathSeparator}bin${Platform.pathSeparator}openssl.exe');
        candidates.add('$gitRoot${Platform.pathSeparator}mingw64${Platform.pathSeparator}bin${Platform.pathSeparator}openssl.exe');
      }
    }
  } catch (_) {}
  for (final candidate in candidates) {
    try {
      final result = Process.runSync(candidate, ['version']);
      if (result.exitCode == 0) return candidate;
    } catch (_) {}
  }
  return null;
}

Uint8List _pemToDer(String pem) {
  final body = pem
      .split('\n')
      .map((line) => line.trim())
      .where((line) => line.isNotEmpty && !line.startsWith('-----'))
      .join();
  return base64Decode(body);
}

void main() {
  test('obsolete pin configuration fails before contacting the API', () async {
    final api = ExamApi(certPins: const []);
    addTearDown(api.close);
    await expectLater(
      api.request('GET', '/exams'),
      throwsA(
        isA<ApiError>().having(
          (error) => error.message,
          'configuration advice',
          contains('API_CERT_PINS'),
        ),
      ),
    );
  }, skip: !const bool.hasEnvironment('API_CERT_PIN_SHA256'));

  test(
    'enforces SHA-256 pinning during TLS handshake before sending HTTP bytes',
    () async {
      final openssl = _resolveOpenSsl();
      expect(openssl, isNotNull, reason: 'OpenSSL binary is required for TLS test');

      final tempDir = Directory.systemTemp.createTempSync('atbmtt_pin_test_');
      addTearDown(() => tempDir.deleteSync(recursive: true));
      final keyPath = '${tempDir.path}${Platform.pathSeparator}server.key';
      final certPath = '${tempDir.path}${Platform.pathSeparator}server.crt';

      final gen = Process.runSync(openssl!, [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=127.0.0.1',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
        '-keyout',
        keyPath,
        '-out',
        certPath,
      ]);
      expect(gen.exitCode, 0, reason: 'openssl stderr: ${gen.stderr}');

      final certDer = _pemToDer(File(certPath).readAsStringSync());
      final realPin = 'sha256/${CertificatePinning.fingerprintBase64(certDer)}';
      final wrongPin = 'sha256/${base64Encode(Uint8List(32))}';

      final serverCtx = SecurityContext()
        ..useCertificateChain(certPath)
        ..usePrivateKey(keyPath);
      final server = await HttpServer.bindSecure(
        InternetAddress.loopbackIPv4,
        0,
        serverCtx,
      );
      addTearDown(() => server.close(force: true));

      var receivedRequests = 0;
      server.listen((req) async {
        receivedRequests++;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({'ok': true}));
        await req.response.close();
      });

      final baseUrl = 'https://127.0.0.1:${server.port}';

      // 1. Mismatched pin aborts TLS handshake: server receives ZERO HTTP requests (no credential leakage).
      final blockedApi = ExamApi(baseUrl: baseUrl, certPins: [wrongPin]);
      addTearDown(blockedApi.close);
      await expectLater(
        blockedApi.request('POST', '/auth/login', {
          'username': 'student1',
          'password': 'SecretPassword123',
        }),
        throwsA(
          isA<ApiError>().having((e) => e.code, 'error code', 'pin_mismatch'),
        ),
      );
      expect(receivedRequests, 0);

      // 2. Matching primary pin succeeds.
      final validApi = ExamApi(baseUrl: baseUrl, certPins: [realPin]);
      addTearDown(validApi.close);
      final okResp = await validApi.request('GET', '/exams');
      expect(okResp['ok'], true);
      expect(receivedRequests, 1);

      // 3. Matching backup pin succeeds.
      final backupApi = ExamApi(
        baseUrl: baseUrl,
        certPins: [wrongPin, realPin],
      );
      addTearDown(backupApi.close);
      final backupResp = await backupApi.request('GET', '/exams');
      expect(backupResp['ok'], true);
      expect(receivedRequests, 2);
    },
  );
}
