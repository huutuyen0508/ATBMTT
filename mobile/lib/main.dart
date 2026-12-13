import 'dart:async';
import 'dart:convert';

// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:uuid/uuid.dart';

import 'api.dart';
import 'integrity.dart';
import 'pending_answers.dart';

part 'exam_ui.dart';

void main() => runApp(const ExamApp());

class ExamApp extends StatelessWidget {
  const ExamApp({super.key, this.api});

  final ExamApi? api;

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'ATBMTT Thi trắc nghiệm',
    debugShowCheckedModeBanner: false,
    theme: _examTheme(),
    home: ExamScreen(api: api),
  );
}

class ExamScreen extends StatefulWidget {
  const ExamScreen({super.key, this.api});

  final ExamApi? api;

  @override
  State<ExamScreen> createState() => _ExamScreenState();
}

class _ExamScreenState extends State<ExamScreen> with WidgetsBindingObserver {
  static const native = MethodChannel('vn.atbmtt/exam');
  static const storage = FlutterSecureStorage();
  late final api = widget.api ?? ExamApi();
  final username = TextEditingController();
  final password = TextEditingController();
  final countdown = Stopwatch();
  final questionTimers = QuestionTimers();
  final pending = PendingAnswers();
  PendingAnswer? inFlightAnswer;
  final events = <Json>[];
  final saved = <String, String>{};
  late final Timer ticker;

  List<Json>? exams;
  Json? detail;
  Json? attempt;
  Json? result;
  int index = 0;
  int timeBudget = 0;
  bool consent = false;
  bool obscurePassword = true;
  bool busy = true;
  bool syncing = false;
  bool backgrounded = false;
  bool unsyncedAtClose = false;
  String? error;

  int get remainingMs =>
      (timeBudget - countdown.elapsedMilliseconds).clamp(0, timeBudget);
  bool get active => attempt != null && result == null;
  String get sessionPath =>
      '/sessions/${Uri.encodeComponent(attempt!['id'] as String)}';
  String get _queueStorageKey => 'queue_${attempt!['id']}';
  List<Json> get questions => (attempt!['questions'] as List).cast<Json>();

  Set<String> get answeredQuestionIds => {
    ...saved.keys,
    ...pending.values.map((answer) => answer.question),
  };

  @override
  void initState() {
    super.initState();
    api.onTokensUpdated = (access, refresh) async {
      await storage.write(key: 'token', value: access);
      if (refresh != null) {
        await storage.write(key: 'refresh_token', value: refresh);
      }
    };
    api.onTokensCleared = () async {
      await storage.delete(key: 'token');
      await storage.delete(key: 'refresh_token');
    };
    WidgetsBinding.instance.addObserver(this);
    ticker = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted || !active) return;
      setState(() {});
      if (busy || syncing) return;
      if (remainingMs == 0) {
        unawaited(run(closeAttempt));
      } else if (pending.values.isNotEmpty || events.isNotEmpty) {
        unawaited(sync());
      }
    });
    unawaited(restoreLogin());
  }

  Future<void> _persistQueue() async {
    if (!active) return;
    try {
      await storage.write(
        key: _queueStorageKey,
        value: jsonEncode({
          'pending': pending.toJsonList(),
          'events': events,
        }),
      );
    } catch (_) {
      // Best-effort encrypted local persistence; in-memory queue remains active.
    }
  }

  Future<void> _restoreQueue(String sessionId) async {
    try {
      final raw = await storage.read(key: 'queue_$sessionId');
      if (raw == null || raw.isEmpty) return;
      final parsed = jsonDecode(raw);
      if (parsed is! Map<String, dynamic>) return;
      if (parsed['pending'] case final List<dynamic> storedPending) {
        pending.restoreFromJson(storedPending);
      }
      if (parsed['events'] case final List<dynamic> storedEvents) {
        events
          ..clear()
          ..addAll(storedEvents.whereType<Map>().map(Json.from));
      }
    } catch (_) {
      // Ignore corrupt local queue payloads.
    }
  }

  Future<void> _clearPersistedQueue(String sessionId) async {
    try {
      await storage.delete(key: 'queue_$sessionId');
    } catch (_) {}
  }

  Future<void> restoreLogin() async {
    try {
      api.token = await storage.read(key: 'token');
      api.refreshToken = await storage.read(key: 'refresh_token');
      if (api.token != null || api.refreshToken != null) await loadExams();
    } on ApiError catch (failure) {
      if (failure.status == 401) {
        await storage.delete(key: 'token');
        await storage.delete(key: 'refresh_token');
        api.token = null;
        api.refreshToken = null;
      } else {
        error = failure.message;
      }
    } catch (_) {
      error = 'Không thể khôi phục đăng nhập.';
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    ticker.cancel();
    api.close();
    username.dispose();
    password.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      backgrounded = false;
      if (active && !busy) unawaited(sync());
    } else if (state == AppLifecycleState.paused && active && !backgrounded) {
      backgrounded = true;
      events.add({'event_id': const Uuid().v4(), 'type': 'background'});
      unawaited(_persistQueue());
      if (!busy) unawaited(sync());
    }
  }

  String _friendlyError(ApiError failure) {
    if (failure.status == 429 && failure.code == 'quota_exceeded') {
      return 'Phiên thi đã vượt quá giới hạn số lần gửi yêu cầu.';
    }
    if (failure.status == 429 || failure.code == 'rate_limited') {
      return 'Đăng nhập sai quá nhiều lần. Vui lòng chờ một lát rồi thử lại.';
    }
    return switch (failure.code) {
      'active_account_session' =>
        'Tài khoản của bạn đang có phiên thi hoạt động trên thiết bị khác.',
      'attempt_limit_reached' =>
        'Bạn đã sử dụng hết số lượt làm bài cho phép của đề thi này.',
      'integrity_failed' =>
        'Thiết bị không đạt yêu cầu xác minh toàn vẹn để vào phòng thi.',
      'pin_mismatch' =>
        'Chứng chỉ máy chủ không khớp với khóa bảo mật đã ghim.',
      'device_mismatch' =>
        'Phiên đăng nhập này gắn với thiết bị khác. Vui lòng đăng nhập lại trên đúng thiết bị.',
      'account_locked' =>
        'Tài khoản đã bị khóa. Vui lòng liên hệ giảng viên.',
      'replay_detected' =>
        'Yêu cầu không hợp lệ hoặc lệch giờ thiết bị. Hãy thử lại.',
      _ => failure.message,
    };
  }

  Future<void> run(Future<void> Function() action) async {
    if (busy) return;
    if (mounted) {
      setState(() {
        busy = true;
        error = null;
      });
    }
    try {
      await action();
    } on ApiError catch (failure) {
      if (failure.status == 401 && api.token == null) {
        error = 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
      } else {
        error = _friendlyError(failure);
      }
    } catch (_) {
      error = 'Không thể kết nối hoặc xử lý yêu cầu. Vui lòng thử lại.';
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> loadExams() async {
    final data = await api.request('GET', '/exams');
    exams = (data['exams'] as List).cast<Json>();
  }

  Future<void> refreshExams() => run(loadExams);

  Future<void> login() => run(() async {
    api.token = null;
    api.refreshToken = null;
    String? deviceId;
    try {
      deviceId = await native.invokeMethod<String>('device');
    } catch (_) {
      deviceId = null;
    }
    final response = await api.request('POST', '/auth/login', {
      'username': username.text.trim(),
      'password': password.text,
      if (deviceId != null && deviceId.isNotEmpty) 'device_id': deviceId,
    });
    if (response['role'] != 'student') {
      throw const ApiError(403, 'forbidden', 'Ứng dụng dành cho thí sinh.');
    }
    api.token = response['access_token'] as String;
    api.refreshToken = response['refresh_token'] as String?;
    await storage.write(key: 'token', value: api.token);
    if (api.refreshToken != null) {
      await storage.write(key: 'refresh_token', value: api.refreshToken);
    }
    password.clear();
    if (active) {
      if (remainingMs == 0) {
        await closeAttempt();
      } else {
        unawaited(sync());
      }
    } else {
      await loadExams();
    }
  });

  Future<void> logout() => run(() async {
    if (api.token != null) {
      try {
        await api.request(
          'POST',
          '/auth/logout',
          api.refreshToken != null
              ? {'refresh_token': api.refreshToken}
              : <String, dynamic>{},
        );
      } catch (_) {
        // Proceed with local token cleanup even when offline.
      }
    }
    await storage.delete(key: 'token');
    await storage.delete(key: 'refresh_token');
    api.token = null;
    api.refreshToken = null;
    exams = null;
    detail = null;
  });

  Future<void> openExam(String id) => run(() async {
    detail = await api.request('GET', '/exams/${Uri.encodeComponent(id)}');
    consent = false;
  });

  Future<void> start() => run(() async {
    final id = await native.invokeMethod<String>('device');
    if (id == null) {
      throw const ApiError(
        0,
        'device_unavailable',
        'Không nhận diện được thiết bị.',
      );
    }
    await native.invokeMethod<void>('secure', true);
    try {
      attempt = await api.request(
        'POST',
        '/exams/${Uri.encodeComponent(detail!['id'] as String)}/sessions',
        await sessionBody(
          native,
          detail!['id'] as String,
          id,
          (detail!['privacy_notice'] as Json)['version'] as String,
        ),
      );
    } catch (_) {
      await native.invokeMethod<void>('secure', false);
      rethrow;
    }

    final deadline = DateTime.parse(attempt!['deadline_at'] as String);
    final serverTime = DateTime.parse(attempt!['server_time'] as String);
    timeBudget = deadline
        .difference(serverTime)
        .inMilliseconds
        .clamp(0, 1 << 40);
    countdown.reset();
    countdown.start();
    saved
      ..clear()
      ..addAll((attempt!['answers'] as Json).cast<String, String>());
    pending.clear();
    inFlightAnswer = null;
    events.clear();
    backgrounded = false;
    unsyncedAtClose = false;
    index = 0;
    questionTimers.clear();
    if (questions.isNotEmpty) {
      questionTimers.start(questions.first['id'] as String);
    }
    await _restoreQueue(attempt!['id'] as String);
    final signal = await native.invokeMethod<String>('rootSignal');
    if (signal != null &&
        !events.any((e) => e['type'] == 'root' && e['signal'] == signal)) {
      events.add({
        'event_id': const Uuid().v4(),
        'type': 'root',
        'signal': signal,
      });
    }
    await _persistQueue();
  });

  Future<void> sync() async {
    if (syncing || !active || remainingMs == 0) return;
    if (mounted) setState(() => syncing = true);
    try {
      final retry = inFlightAnswer;
      for (final answer in [
        ?retry,
        ...pending.values.where((answer) => answer.id != retry?.id),
      ]) {
        if (remainingMs == 0) break;
        if (answer != retry && !pending.values.contains(answer)) continue;
        inFlightAnswer = answer;
        await api.request(
          'PUT',
          '$sessionPath/answers/${Uri.encodeComponent(answer.question)}',
          {
            'choice_id': answer.choice,
            'mutation_id': answer.id,
            if (answer.elapsedMs != null) 'elapsed_ms': answer.elapsedMs,
          },
        );
        saved[answer.question] = answer.choice;
        pending.acknowledge(answer);
        inFlightAnswer = null;
        await _persistQueue();
      }
      while (events.isNotEmpty && remainingMs > 0) {
        await api.request('POST', '$sessionPath/events', events.first);
        events.removeAt(0);
        await _persistQueue();
      }
      error = null;
    } on ApiError catch (failure) {
      if (failure.code == 'session_closed') {
        try {
          await closeAttempt();
        } catch (_) {
          error = 'Chờ kết nối để tải kết quả đã chốt.';
        }
      } else if (failure.status == 401) {
        await _persistQueue();
        await storage.delete(key: 'token');
        await storage.delete(key: 'refresh_token');
        api.token = null;
        api.refreshToken = null;
        error = 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.';
      } else {
        error = _friendlyError(failure);
      }
    } catch (_) {
      error = 'Mất kết nối. Các lựa chọn chưa lưu sẽ tự gửi lại.';
    } finally {
      if (mounted) setState(() => syncing = false);
    }
  }

  void choose(String question, String choice) {
    setState(
      () => pending.select(
        question,
        choice,
        saved.containsKey(question)
            ? null
            : questionTimers.elapsedMsFor(question),
      ),
    );
    unawaited(_persistQueue());
    unawaited(sync());
  }

  Future<void> confirmAndSubmit() async {
    if (remainingMs == 0) {
      await submit();
      return;
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => _submitDialog(context),
    );
    if (confirmed == true) {
      await submit();
    }
  }

  Future<void> closeAttempt() async {
    final sessionId = attempt!['id'] as String;
    final response = await api.request('POST', '$sessionPath/submit');
    result = response;
    unsyncedAtClose = pending.values.isNotEmpty;
    countdown.stop();
    pending.clear();
    inFlightAnswer = null;
    events.clear();
    await _clearPersistedQueue(sessionId);
    await native.invokeMethod<void>('secure', false);
  }

  Future<void> submit() => run(() async {
    await sync();
    if (!active) return;
    if (pending.values.isNotEmpty && remainingMs > 0) {
      throw const ApiError(
        0,
        'unsynced',
        'Chưa đồng bộ hết đáp án. Hãy thử lại khi có mạng.',
      );
    }
    await closeAttempt();
  });

  void reset() {
    setState(() {
      attempt = null;
      result = null;
      detail = null;
      saved.clear();
      questionTimers.clear();
      error = null;
    });
  }

  void jumpToQuestion(int targetIndex) {
    if (targetIndex < 0 || targetIndex >= questions.length) return;
    setState(() {
      index = targetIndex;
      questionTimers.switchTo(questions[index]['id'] as String);
    });
  }

  void togglePassword() => setState(() => obscurePassword = !obscurePassword);

  void setConsent(bool? value) => setState(() => consent = value ?? false);

  void backToExams() => setState(() {
    detail = null;
    error = null;
  });

  @override
  Widget build(BuildContext context) => _buildScreen(context);
}
