import 'package:atbmtt_mobile/main.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('shows student login', (tester) async {
    await tester.pumpWidget(const ExamApp());
    await tester.pump();
    expect(find.text('Tên đăng nhập'), findsOneWidget);
    expect(find.text('Mật khẩu'), findsOneWidget);
  });
}
