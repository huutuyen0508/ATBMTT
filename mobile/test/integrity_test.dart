import 'package:atbmtt_mobile/api.dart';
import 'package:atbmtt_mobile/integrity.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('vn.atbmtt/exam');
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  Future<Json> body(String mode) =>
      sessionBody(channel, 'exam', 'device', 'v1', mode: mode, project: 123);

  test('demo modes do not contact Google', () async {
    expect(await body('disabled'), {
      'device_id': 'device',
      'privacy_notice_version': 'v1',
    });
    expect((await body('mock'))['integrity_token'], 'mock-valid');
  });

  test('Google receives the same request hash as the backend', () async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      expect(call.method, 'integrityToken');
      expect(call.arguments['project'], 123);
      expect(call.arguments['hash'],
          '17b3893723e215ca51d671e992bdb8caf89f559d1855770beb091a80b453eae5');
      return 'google-token';
    });
    expect((await body('google'))['integrity_token'], 'google-token');
  });

  test('missing Google token prevents opening a session', () async {
    messenger.setMockMethodCallHandler(channel, (_) async => '');
    await expectLater(body('google'), throwsA(isA<ApiError>()));
  });
}
