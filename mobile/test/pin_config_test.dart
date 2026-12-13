import 'package:atbmtt_mobile/api.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('obsolete pin configuration fails before contacting the API', () async {
    final api = ExamApi(certPins: const []);
    addTearDown(api.close);
    await expectLater(
      api.request('GET', '/exams'),
      throwsA(isA<ApiError>().having(
        (error) => error.message,
        'configuration advice',
        contains('API_CERT_PINS'),
      )),
    );
  }, skip: !const bool.hasEnvironment('API_CERT_PIN_SHA256'));
}
