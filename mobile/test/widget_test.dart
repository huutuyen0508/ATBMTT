import 'package:atbmtt_mobile/api.dart';
import 'package:atbmtt_mobile/main.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  testWidgets('shows student login on a small screen with large text', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 1.5;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

    await tester.pumpWidget(ExamApp(api: _ExamFixture()));
    await tester.pumpAndSettle();
    expect(find.text('ATBMTT – Đăng nhập thí sinh'), findsOneWidget);
    expect(find.text('Hướng dẫn đăng nhập'), findsOneWidget);
    await tester.ensureVisible(find.byTooltip('Hiện mật khẩu'));
    await tester.pumpAndSettle();
    expect(find.text('Tên đăng nhập'), findsOneWidget);
    expect(find.text('Mật khẩu'), findsOneWidget);
    await tester.tap(find.byTooltip('Hiện mật khẩu'));
    await tester.pump();
    expect(find.byTooltip('Ẩn mật khẩu'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'keeps unsynced choices separate from server receipts before submission',
    (tester) async {
      const native = MethodChannel('vn.atbmtt/exam');
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(native, (call) async {
        return call.method == 'device' ? 'test-device' : null;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(native, null));
      FlutterSecureStorage.setMockInitialValues({'token': 'student-token'});
      final api = _ExamFixture();
      tester.view.physicalSize = const Size(360, 720);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(ExamApp(api: api));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Xem thông tin đề'));
      await tester.pumpAndSettle();
      final start = find.widgetWithText(FilledButton, 'Bắt đầu hoặc tiếp tục');
      await tester.scrollUntilVisible(start, 140);
      expect(tester.widget<FilledButton>(start).onPressed, isNull);
      final consent = find.byType(CheckboxListTile);
      await tester.ensureVisible(consent);
      await tester.tap(consent);
      await tester.pumpAndSettle();
      await tester.ensureVisible(start);
      await tester.tap(start);
      await tester.pumpAndSettle();

      await tester.tap(find.text('Câu tiếp'));
      await tester.pumpAndSettle();
      expect(find.text('Nội dung câu hỏi 2'), findsOneWidget);
      await tester.tap(find.text('Câu trước'));
      await tester.pumpAndSettle();

      final option = find.text('Đáp án A');
      await tester.ensureVisible(option);
      await tester.tap(option);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Nộp bài'));
      await tester.pumpAndSettle();
      expect(find.text('Đã chọn: 1/2 câu'), findsOneWidget);
      expect(find.text('Đã lưu trên máy chủ: 0/2 câu'), findsOneWidget);
      final dialog = find.byType(AlertDialog);
      await tester.tap(
        find.descendant(of: dialog, matching: find.text('Nộp bài')),
      );
      await tester.pumpAndSettle();
      expect(api.submitCount, 0);

      api.online = true;
      await tester.tap(find.text('Nộp bài'));
      await tester.pumpAndSettle();
      await tester.tap(
        find.descendant(of: dialog, matching: find.text('Nộp bài')),
      );
      await tester.pumpAndSettle();
      expect(api.submitCount, 1);
      expect(find.text('Đã nộp bài thành công'), findsOneWidget);
      expect(find.text('0 / 2 điểm'), findsOneWidget);
      expect(find.text('15:05:00\n07/12/2026 (UTC+7)'), findsOneWidget);
      expect(find.text('Biên lai điểm ký số (Ed25519)'), findsOneWidget);

      String? copiedText;
      messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData') {
          copiedText = (call.arguments as Map)['text'] as String?;
        }
        return null;
      });
      addTearDown(
        () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
      );
      final copyBtn = find.text('Sao chép biên lai JSON');
      await tester.ensureVisible(copyBtn);
      await tester.tap(copyBtn);
      await tester.pumpAndSettle();
      expect(copiedText, contains('"receipt_signature"'));
      expect(copiedText, contains('"answers_sha256"'));

      await tester.tap(find.text('Về danh sách đề'));
      await tester.pumpAndSettle();
      expect(find.text('Xem thông tin đề'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
}

class _ExamFixture implements ExamApi {
  @override
  String? token;
  @override
  String? refreshToken;
  @override
  Future<void> Function(String accessToken, String? refreshToken)?
  onTokensUpdated;
  @override
  Future<void> Function()? onTokensCleared;
  bool online = false;
  int submitCount = 0;

  static const exam = {
    'id': 'mock-exam',
    'title': 'Kiểm tra giữa kỳ ATBMTT',
    'duration_seconds': 1200,
  };

  @override
  Future<Json> request(String method, String path, [Json? data]) async {
    switch ((method, path)) {
      case ('GET', '/exams'):
        return {
          'exams': [exam],
        };
      case ('GET', '/exams/mock-exam'):
        return {
          ...exam,
          'privacy_notice': {
            'version': 'v1',
            'purpose': 'Chấm điểm bài thi.',
            'data_collected': 'Lựa chọn và tín hiệu trong phiên thi.',
            'access': 'Giảng viên phụ trách.',
            'retention': 'Trong thời hạn đã công bố.',
            'contact': 'Liên hệ giảng viên.',
          },
        };
      case ('POST', '/exams/mock-exam/sessions'):
        expect(data?['privacy_notice_version'], 'v1');
        return {
          'id': 'session',
          'server_time': '2026-12-07T08:00:00Z',
          'deadline_at': '2026-12-07T08:20:00Z',
          'answers': <String, dynamic>{},
          'questions': [
            for (var i = 1; i <= 2; i++)
              {
                'id': 'q$i',
                'text': 'Nội dung câu hỏi $i',
                'choices': [
                  {'id': 'a', 'text': 'Đáp án A'},
                  {'id': 'b', 'text': 'Đáp án B'},
                ],
              },
          ],
        };
      case ('PUT', '/sessions/session/answers/q1'):
        if (!online) throw StateError('offline');
        return {};
      case ('POST', '/sessions/session/submit'):
        submitCount++;
        return {
          'status': 'submitted',
          'score': 0,
          'total_questions': 2,
          'closed_at': '2026-12-07T08:05:00Z',
          'receipt': {
            'session_id': 'session',
            'exam_id': 'mock-exam',
            'student_id': 'student1',
            'attempt_number': 1,
            'status': 'submitted',
            'score': 0,
            'total_questions': 2,
            'closed_at': '2026-12-07T08:05:00Z',
            'answers_sha256':
                '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
          },
          'receipt_signature':
              'ed25519_mock_signature_0123456789abcdef0123456789abcdef',
        };
      default:
        throw StateError('Unexpected request: $method $path');
    }
  }

  @override
  void close() {}
}
