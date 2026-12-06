import 'package:atbmtt_mobile/pending_answers.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('an older receipt cannot clear a newer pending choice', () {
    final answers = PendingAnswers();
    final first = answers.select('q1', 'a1', 1234);
    final second = answers.select('q1', 'a2', 2345);
    answers.acknowledge(first);
    expect(answers.values, [second]);
    expect(second.elapsedMs, 1234);
    expect(second.id, isNot(first.id));
    answers.acknowledge(second);
    expect(answers.values, isEmpty);
  });
}
