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

  test('question timers accumulate viewing time when revisiting a question', () {
    var clock = 1000;
    final timers = QuestionTimers(() => clock);
    timers.start('q1');
    clock += 1500;
    timers.switchTo('q2');
    clock += 3000;
    expect(timers.elapsedMsFor('q1'), 1500);
    expect(timers.elapsedMsFor('q2'), 3000);
    timers.switchTo('q1');
    clock += 800;
    expect(timers.elapsedMsFor('q1'), 2300);
    timers.clear();
    expect(timers.elapsedMsFor('q1'), 0);
  });
}
