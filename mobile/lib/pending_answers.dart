import 'package:uuid/uuid.dart';

typedef PendingAnswer = ({
  String question,
  String choice,
  String id,
  int? elapsedMs,
});

class PendingAnswers {
  final _pending = <String, PendingAnswer>{};

  List<PendingAnswer> get values => _pending.values.toList();

  PendingAnswer select(String question, String choice, int? elapsedMs) {
    return _pending[question] = (
      question: question,
      choice: choice,
      id: const Uuid().v4(),
      elapsedMs: _pending[question]?.elapsedMs ?? elapsedMs,
    );
  }

  void acknowledge(PendingAnswer answer) {
    if (_pending[answer.question]?.id == answer.id) {
      _pending.remove(answer.question);
    }
  }

  void clear() => _pending.clear();
}
