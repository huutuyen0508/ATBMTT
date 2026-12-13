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

  List<Map<String, dynamic>> toJsonList() => [
    for (final item in _pending.values)
      {
        'question': item.question,
        'choice': item.choice,
        'id': item.id,
        if (item.elapsedMs != null) 'elapsed_ms': item.elapsedMs,
      },
  ];

  void restoreFromJson(List<dynamic> rawItems) {
    _pending.clear();
    for (final entry in rawItems) {
      if (entry is! Map) continue;
      final question = entry['question'];
      final choice = entry['choice'];
      final id = entry['id'];
      final elapsed = entry['elapsed_ms'];
      if (question is String && choice is String && id is String) {
        _pending[question] = (
          question: question,
          choice: choice,
          id: id,
          elapsedMs: elapsed is int ? elapsed : null,
        );
      }
    }
  }

  void clear() => _pending.clear();
}

class QuestionTimers {
  final int Function() _nowMs;
  final _accumulated = <String, int>{};
  String? _currentQuestion;
  int? _startedAtMs;

  QuestionTimers([int Function()? nowMs])
    : _nowMs = nowMs ?? (() => DateTime.now().millisecondsSinceEpoch);

  void start(String questionId) {
    _flush();
    _currentQuestion = questionId;
    _startedAtMs = _nowMs();
  }

  void switchTo(String questionId) {
    if (_currentQuestion == questionId && _startedAtMs != null) return;
    start(questionId);
  }

  int elapsedMsFor(String questionId) {
    final saved = _accumulated[questionId] ?? 0;
    if (_currentQuestion == questionId && _startedAtMs != null) {
      final delta = _nowMs() - _startedAtMs!;
      return saved + (delta > 0 ? delta : 0);
    }
    return saved;
  }

  void clear() {
    _accumulated.clear();
    _currentQuestion = null;
    _startedAtMs = null;
  }

  void _flush() {
    if (_currentQuestion case final id? when _startedAtMs != null) {
      final delta = _nowMs() - _startedAtMs!;
      if (delta > 0) {
        _accumulated[id] = (_accumulated[id] ?? 0) + delta;
      }
    }
    _startedAtMs = null;
  }
}
