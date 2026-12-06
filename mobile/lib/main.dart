import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:uuid/uuid.dart';

import 'api.dart';
import 'pending_answers.dart';

void main() => runApp(const ExamApp());

class ExamApp extends StatelessWidget {
  const ExamApp({super.key});

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'ATBMTT Thi trắc nghiệm',
    theme: ThemeData(colorSchemeSeed: const Color(0xFF164D64)),
    home: const ExamScreen(),
  );
}

class ExamScreen extends StatefulWidget {
  const ExamScreen({super.key});

  @override
  State<ExamScreen> createState() => _ExamScreenState();
}

class _ExamScreenState extends State<ExamScreen> with WidgetsBindingObserver {
  static const native = MethodChannel('vn.atbmtt/exam');
  static const storage = FlutterSecureStorage();
  final api = ExamApi();
  final username = TextEditingController();
  final password = TextEditingController();
  final countdown = Stopwatch();
  final questionTimer = Stopwatch();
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
  List<Json> get questions => (attempt!['questions'] as List).cast<Json>();

  @override
  void initState() {
    super.initState();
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

  Future<void> restoreLogin() async {
    try {
      api.token = await storage.read(key: 'token');
      if (api.token != null) await loadExams();
    } on ApiError catch (failure) {
      if (failure.status == 401) {
        await storage.delete(key: 'token');
        api.token = null;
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
      if (!busy) unawaited(sync());
    }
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
      error = failure.message;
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

  Future<void> login() => run(() async {
    api.token = null;
    final response = await api.request('POST', '/auth/login', {
      'username': username.text.trim(),
      'password': password.text,
    });
    if (response['role'] != 'student') {
      throw const ApiError(403, 'forbidden', 'Ứng dụng dành cho thí sinh.');
    }
    api.token = response['access_token'] as String;
    await storage.write(key: 'token', value: api.token);
    password.clear();
    if (active) {
      if (remainingMs == 0) await closeAttempt();
    } else {
      await loadExams();
    }
  });

  Future<void> logout() => run(() async {
    await storage.delete(key: 'token');
    api.token = null;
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
        {
          'device_id': id,
          'privacy_notice_version':
              (detail!['privacy_notice'] as Json)['version'],
        },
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
    saved.addAll((attempt!['answers'] as Json).cast<String, String>());
    index = 0;
    questionTimer.reset();
    questionTimer.start();
    final signal = await native.invokeMethod<String>('rootSignal');
    if (signal != null) {
      events.add({
        'event_id': const Uuid().v4(),
        'type': 'root',
        'signal': signal,
      });
    }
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
      }
      while (events.isNotEmpty && remainingMs > 0) {
        await api.request('POST', '$sessionPath/events', events.first);
        events.removeAt(0);
      }
      error = null;
    } on ApiError catch (failure) {
      if (failure.code == 'session_closed') {
        try {
          await closeAttempt();
        } catch (_) {
          error = 'Chờ kết nối để tải kết quả đã chốt.';
        }
      } else {
        error = failure.message;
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
        saved.containsKey(question) ? null : questionTimer.elapsedMilliseconds,
      ),
    );
    unawaited(sync());
  }

  Future<void> closeAttempt() async {
    final response = await api.request('POST', '$sessionPath/submit');
    result = response;
    unsyncedAtClose = pending.values.isNotEmpty;
    countdown.stop();
    pending.clear();
    inFlightAnswer = null;
    events.clear();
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
      error = null;
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('Thi trắc nghiệm'),
      actions: [
        if (exams != null && attempt == null)
          TextButton(
            onPressed: busy ? null : logout,
            child: const Text('Đăng xuất'),
          ),
      ],
    ),
    body: SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          if (busy || syncing) const LinearProgressIndicator(),
          if (error case final message?)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Text(
                message,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ),
          if (result != null)
            ...resultView()
          else if (active)
            ...examView()
          else if (detail != null)
            ...noticeView()
          else if (exams != null)
            ...examList()
          else
            ...loginView(),
        ],
      ),
    ),
  );

  List<Widget> loginView() => [
    TextField(
      controller: username,
      decoration: const InputDecoration(labelText: 'Tên đăng nhập'),
    ),
    TextField(
      controller: password,
      obscureText: true,
      decoration: const InputDecoration(labelText: 'Mật khẩu'),
    ),
    const SizedBox(height: 16),
    FilledButton(
      onPressed: busy ? null : login,
      child: const Text('Đăng nhập'),
    ),
  ];

  List<Widget> examList() => [
    Text('Đề thi được giao', style: Theme.of(context).textTheme.headlineSmall),
    if (exams!.isEmpty) const Text('Bạn chưa có đề thi.'),
    for (final exam in exams!)
      ListTile(
        title: Text(exam['title'] as String),
        subtitle: Text('${exam['duration_seconds']} giây'),
        trailing: const Icon(Icons.chevron_right),
        onTap: busy ? null : () => openExam(exam['id'] as String),
      ),
  ];

  List<Widget> noticeView() {
    final notice = detail!['privacy_notice'] as Json;
    const fields = {
      'purpose': 'Mục đích',
      'data_collected': 'Dữ liệu thu thập',
      'access': 'Quyền truy cập',
      'retention': 'Lưu giữ',
      'contact': 'Liên hệ',
    };
    return [
      Text(
        detail!['title'] as String,
        style: Theme.of(context).textTheme.headlineSmall,
      ),
      const Text('Thông báo quyền riêng tư'),
      for (final field in fields.entries)
        ListTile(
          title: Text(field.value),
          subtitle: Text('${notice[field.key]}'),
        ),
      CheckboxListTile(
        value: consent,
        onChanged: busy
            ? null
            : (value) => setState(() => consent = value ?? false),
        title: const Text('Tôi đã đọc thông báo'),
      ),
      FilledButton(
        onPressed: consent && !busy ? start : null,
        child: const Text('Bắt đầu hoặc tiếp tục'),
      ),
      TextButton(
        onPressed: busy ? null : () => setState(() => detail = null),
        child: const Text('Danh sách đề'),
      ),
    ];
  }

  List<Widget> examView() {
    final current = questions[index];
    final id = current['id'] as String;
    final choices = (current['choices'] as List).cast<Json>();
    final unsynced = pending.values;
    final choice =
        unsynced.where((answer) => answer.question == id).firstOrNull?.choice ??
        saved[id];
    final seconds = (remainingMs + 999) ~/ 1000;
    final durationText =
        '${seconds ~/ 60}:${(seconds % 60).toString().padLeft(2, '0')}';
    return [
      Text('Câu ${index + 1}/${questions.length} · Còn $durationText'),
      if (unsynced.isNotEmpty) Text('${unsynced.length} lựa chọn chưa đồng bộ'),
      Text(
        current['text'] as String,
        style: Theme.of(context).textTheme.headlineSmall,
      ),
      for (final item in choices)
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: Icon(
            choice == item['id']
                ? Icons.radio_button_checked
                : Icons.radio_button_unchecked,
          ),
          selected: choice == item['id'],
          title: Text(item['text'] as String),
          onTap: remainingMs > 0 && !busy
              ? () => choose(id, item['id'] as String)
              : null,
        ),
      Wrap(
        spacing: 12,
        children: [
          OutlinedButton(
            onPressed: index > 0 && !busy ? () => changeQuestion(-1) : null,
            child: const Text('Câu trước'),
          ),
          OutlinedButton(
            onPressed: index + 1 < questions.length && !busy
                ? () => changeQuestion(1)
                : null,
            child: const Text('Câu tiếp'),
          ),
        ],
      ),
      FilledButton(
        onPressed: busy || syncing ? null : submit,
        child: Text(remainingMs == 0 ? 'Tải kết quả' : 'Nộp bài'),
      ),
    ];
  }

  void changeQuestion(int delta) {
    setState(() {
      index += delta;
      questionTimer.reset();
    });
  }

  List<Widget> resultView() => [
    Text(
      result!['status'] == 'expired' ? 'Đã hết giờ' : 'Đã nộp bài',
      style: Theme.of(context).textTheme.headlineSmall,
    ),
    Text('Điểm ${result!['score']}/${result!['total_questions']}'),
    if (unsyncedAtClose)
      const Text('Một số lựa chọn chưa đồng bộ khi phiên kết thúc.'),
    FilledButton(
      onPressed: busy ? null : reset,
      child: const Text('Quay lại danh sách'),
    ),
  ];
}
