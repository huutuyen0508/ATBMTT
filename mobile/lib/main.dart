import 'dart:async';

// ignore: deprecated_member_use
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
  Widget build(BuildContext context) {
    const seed = Color(0xFF164D64);
    final scheme = ColorScheme.fromSeed(
      seedColor: seed,
      surface: const Color(0xFFF4F7F9),
    );
    return MaterialApp(
      title: 'ATBMTT Thi trắc nghiệm',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: scheme,
        scaffoldBackgroundColor: const Color(0xFFF4F7F9),
        appBarTheme: const AppBarTheme(
          backgroundColor: seed,
          foregroundColor: Colors.white,
          elevation: 0,
        ),
        cardTheme: CardThemeData(
          color: Colors.white,
          elevation: 1,
          shadowColor: Colors.black12,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: const BorderSide(color: Color(0xFFE2E8F0)),
          ),
        ),
        inputDecorationTheme: InputDecorationTheme(
          filled: true,
          fillColor: const Color(0xFFF8FAFC),
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
        ),
        filledButtonTheme: FilledButtonThemeData(
          style: FilledButton.styleFrom(
            minimumSize: const Size(double.infinity, 48),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
            ),
          ),
        ),
      ),
      home: const ExamScreen(),
    );
  }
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
  List<Json> get questions => (attempt!['questions'] as List).cast<Json>();

  Set<String> get answeredQuestionIds => {
    ...saved.keys,
    ...pending.values.map((answer) => answer.question),
  };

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

  String _friendlyError(ApiError failure) {
    if (failure.status == 429 || failure.code == 'rate_limited') {
      return 'Đăng nhập sai quá nhiều lần. Vui lòng chờ một lát rồi thử lại.';
    }
    return failure.message;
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
      error = _friendlyError(failure);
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
    unawaited(sync());
  }

  Future<void> confirmAndSubmit() async {
    if (remainingMs == 0) {
      await submit();
      return;
    }
    final answered = answeredQuestionIds.length;
    final unanswered = questions.length - answered;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Xác nhận nộp bài'),
        content: Text(
          'Bạn đã chọn $answered/${questions.length} câu'
          '${unanswered > 0 ? ' (còn $unanswered câu chưa chọn)' : ''}. '
          'Sau khi nộp bài sẽ không thể chỉnh sửa đáp án.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Tiếp tục làm'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(100, 40)),
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Nộp bài'),
          ),
        ],
      ),
    );
    if (confirmed == true) {
      await submit();
    }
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

  void openQuestionPalette() {
    final answered = answeredQuestionIds;
    final unsyncedIds = pending.values.map((a) => a.question).toSet();
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Danh sách câu hỏi (${answered.length}/${questions.length} đã chọn)',
                style: Theme.of(context).textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.bold,
                ),
              ),
              const SizedBox(height: 12),
              Flexible(
                child: GridView.builder(
                  shrinkWrap: true,
                  itemCount: questions.length,
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 5,
                    mainAxisSpacing: 8,
                    crossAxisSpacing: 8,
                    childAspectRatio: 1.25,
                  ),
                  itemBuilder: (context, idx) {
                    final qId = questions[idx]['id'] as String;
                    final isCurrent = idx == index;
                    final isUnsynced = unsyncedIds.contains(qId);
                    final isAnswered = answered.contains(qId);
                    final bg = isUnsynced
                        ? const Color(0xFFFEF3C7)
                        : isAnswered
                        ? const Color(0xFF164D64)
                        : const Color(0xFFF1F5F9);
                    final fg = isUnsynced
                        ? const Color(0xFF92400E)
                        : isAnswered
                        ? Colors.white
                        : const Color(0xFF334155);
                    return InkWell(
                      borderRadius: BorderRadius.circular(10),
                      onTap: () {
                        Navigator.of(context).pop();
                        jumpToQuestion(idx);
                      },
                      child: Container(
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: bg,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(
                            color: isCurrent
                                ? const Color(0xFF0F172A)
                                : const Color(0xFFCBD5E1),
                            width: isCurrent ? 2.2 : 1,
                          ),
                        ),
                        child: Text(
                          '${idx + 1}',
                          style: TextStyle(
                            color: fg,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  String _formatExamDuration(int seconds) {
    final mins = seconds ~/ 60;
    final rem = seconds % 60;
    if (mins == 0) return '$rem giây';
    if (rem == 0) return '$mins phút';
    return '$mins phút $rem giây';
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('ATBMTT · Thi trắc nghiệm'),
      actions: [
        if (exams != null && attempt == null && detail == null)
          IconButton(
            tooltip: 'Làm mới danh sách đề',
            onPressed: busy ? null : refreshExams,
            icon: const Icon(Icons.refresh),
          ),
        if (exams != null && attempt == null)
          TextButton(
            style: TextButton.styleFrom(foregroundColor: Colors.white),
            onPressed: busy ? null : logout,
            child: const Text('Đăng xuất'),
          ),
      ],
    ),
    body: SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (busy || syncing)
            const Padding(
              padding: EdgeInsets.only(bottom: 12),
              child: LinearProgressIndicator(),
            ),
          if (error case final message?)
            Container(
              margin: const EdgeInsets.only(bottom: 12),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: const Color(0xFFFEF2F2),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFFFECACA)),
              ),
              child: Row(
                children: [
                  const Icon(Icons.error_outline, color: Color(0xFFB91C1C)),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      message,
                      style: const TextStyle(color: Color(0xFF991B1B)),
                    ),
                  ),
                ],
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
    const SizedBox(height: 16),
    Card(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Icon(
              Icons.verified_user_rounded,
              size: 48,
              color: Color(0xFF164D64),
            ),
            const SizedBox(height: 10),
            Text(
              'Đăng nhập thí sinh',
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                fontWeight: FontWeight.bold,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              'Môi trường thi bảo mật · Privacy by Design',
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: const Color(0xFF64748B),
              ),
            ),
            const SizedBox(height: 20),
            TextField(
              controller: username,
              textInputAction: TextInputAction.next,
              decoration: const InputDecoration(
                labelText: 'Tên đăng nhập',
                prefixIcon: Icon(Icons.person_outline),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: password,
              obscureText: obscurePassword,
              onSubmitted: (_) {
                if (!busy) unawaited(login());
              },
              decoration: InputDecoration(
                labelText: 'Mật khẩu',
                prefixIcon: const Icon(Icons.lock_outline),
                suffixIcon: IconButton(
                  onPressed: () =>
                      setState(() => obscurePassword = !obscurePassword),
                  icon: Icon(
                    obscurePassword ? Icons.visibility_off : Icons.visibility,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 18),
            FilledButton(
              onPressed: busy ? null : login,
              child: const Text('Đăng nhập'),
            ),
          ],
        ),
      ),
    ),
  ];

  List<Widget> examList() => [
    Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            'Đề thi được giao',
            style: Theme.of(context).textTheme.headlineSmall?.copyWith(
              fontWeight: FontWeight.bold,
            ),
          ),
          Text(
            '${exams!.length} đề',
            style: const TextStyle(
              color: Color(0xFF64748B),
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    ),
    if (exams!.isEmpty)
      const Card(
        child: Padding(
          padding: EdgeInsets.all(20),
          child: Text('Bạn chưa có đề thi nào được phân quyền.'),
        ),
      ),
    for (final exam in exams!)
      Card(
        margin: const EdgeInsets.only(bottom: 10),
        child: ListTile(
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 16,
            vertical: 8,
          ),
          leading: CircleAvatar(
            backgroundColor: const Color(0xFFE0F2FE),
            foregroundColor: const Color(0xFF164D64),
            child: const Icon(Icons.assignment_outlined),
          ),
          title: Text(
            exam['title'] as String,
            style: const TextStyle(fontWeight: FontWeight.w600),
          ),
          subtitle: Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              'Thời lượng: ${_formatExamDuration(exam['duration_seconds'] as int)} · Mã: ${exam['id']}',
            ),
          ),
          trailing: const Icon(Icons.chevron_right),
          onTap: busy ? null : () => openExam(exam['id'] as String),
        ),
      ),
  ];

  List<Widget> noticeView() {
    final notice = detail!['privacy_notice'] as Json;
    const fields = [
      ('purpose', 'Mục đích', Icons.flag_outlined),
      ('data_collected', 'Dữ liệu thu thập', Icons.shield_outlined),
      ('access', 'Quyền truy cập', Icons.group_outlined),
      ('retention', 'Lưu giữ', Icons.schedule_outlined),
      ('contact', 'Liên hệ', Icons.support_agent_outlined),
    ];
    return [
      Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                detail!['title'] as String,
                style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                  fontWeight: FontWeight.bold,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                'Thông báo quyền riêng tư · Phiên bản ${notice['version']}',
                style: const TextStyle(
                  color: Color(0xFF164D64),
                  fontWeight: FontWeight.w600,
                ),
              ),
              const Divider(height: 24),
              for (final (key, label, icon) in fields)
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(icon, size: 20, color: const Color(0xFF164D64)),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              label,
                              style: const TextStyle(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              '${notice[key]}',
                              style: const TextStyle(color: Color(0xFF475569)),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ),
      const SizedBox(height: 10),
      Card(
        child: CheckboxListTile(
          value: consent,
          onChanged: busy
              ? null
              : (value) => setState(() => consent = value ?? false),
          title: const Text(
            'Tôi đã đọc và hiểu thông báo quyền riêng tư',
            style: TextStyle(fontWeight: FontWeight.w500),
          ),
        ),
      ),
      if (!consent)
        Container(
          margin: const EdgeInsets.only(top: 10),
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: const Color(0xFFFFFBEB),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: const Color(0xFFFDE68A)),
          ),
          child: const Text(
            'Nếu bạn không xác nhận thông báo quyền riêng tư, ứng dụng sẽ dừng trước khi tạo phiên thi. Vui lòng liên hệ giảng viên phụ trách để được hướng dẫn.',
            style: TextStyle(color: Color(0xFF92400E)),
          ),
        ),
      const SizedBox(height: 14),
      FilledButton(
        onPressed: consent && !busy ? start : null,
        child: const Text('Bắt đầu hoặc tiếp tục'),
      ),
      const SizedBox(height: 6),
      TextButton(
        onPressed: busy ? null : () => setState(() => detail = null),
        child: const Text('Quay lại danh sách đề'),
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
    final urgent = seconds <= 120;
    final warning = seconds <= 300 && !urgent;
    final timerBg = urgent
        ? const Color(0xFFFEE2E2)
        : warning
        ? const Color(0xFFFEF3C7)
        : const Color(0xFFE0F2FE);
    final timerFg = urgent
        ? const Color(0xFFB91C1C)
        : warning
        ? const Color(0xFF92400E)
        : const Color(0xFF164D64);

    final statusText = syncing
        ? 'Đang đồng bộ đáp án...'
        : unsynced.isNotEmpty
        ? '${unsynced.length} lựa chọn chưa đồng bộ'
        : 'Đã lưu (${saved.length}/${questions.length} câu)';
    final statusColor = syncing
        ? const Color(0xFF0369A1)
        : unsynced.isNotEmpty
        ? const Color(0xFFB45309)
        : const Color(0xFF15803D);

    final answeredCount = answeredQuestionIds.length;
    final progress = questions.isEmpty ? 0.0 : answeredCount / questions.length;

    return [
      Card(
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    'Câu ${index + 1}/${questions.length}',
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 5,
                    ),
                    decoration: BoxDecoration(
                      color: timerBg,
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.timer_outlined, size: 16, color: timerFg),
                        const SizedBox(width: 4),
                        Text(
                          'Còn $durationText',
                          style: TextStyle(
                            color: timerFg,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: LinearProgressIndicator(value: progress, minHeight: 7),
              ),
              const SizedBox(height: 8),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    'Trạng thái: $statusText',
                    style: TextStyle(
                      color: statusColor,
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  Text(
                    'Đã chọn $answeredCount/${questions.length}',
                    style: const TextStyle(
                      color: Color(0xFF64748B),
                      fontSize: 12,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
      const SizedBox(height: 10),
      Card(
        child: Padding(
          padding: const EdgeInsets.all(18),
          child: Text(
            current['text'] as String,
            style: Theme.of(context).textTheme.titleLarge?.copyWith(
              fontWeight: FontWeight.w600,
              height: 1.35,
            ),
          ),
        ),
      ),
      const SizedBox(height: 10),
      for (var i = 0; i < choices.length; i++) ...[
        () {
          final item = choices[i];
          final selected = choice == item['id'];
          final letter = String.fromCharCode(65 + i);
          return Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: InkWell(
              borderRadius: BorderRadius.circular(14),
              onTap: remainingMs > 0 && !busy
                  ? () => choose(id, item['id'] as String)
                  : null,
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 14,
                ),
                decoration: BoxDecoration(
                  color: selected ? const Color(0xFFE0F2FE) : Colors.white,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: selected
                        ? const Color(0xFF164D64)
                        : const Color(0xFFCBD5E1),
                    width: selected ? 1.8 : 1,
                  ),
                ),
                child: Row(
                  children: [
                    CircleAvatar(
                      radius: 14,
                      backgroundColor: selected
                          ? const Color(0xFF164D64)
                          : const Color(0xFFF1F5F9),
                      foregroundColor: selected
                          ? Colors.white
                          : const Color(0xFF334155),
                      child: Text(
                        letter,
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        item['text'] as String,
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: selected
                              ? FontWeight.w600
                              : FontWeight.normal,
                        ),
                      ),
                    ),
                    if (selected)
                      const Icon(
                        Icons.check_circle,
                        color: Color(0xFF164D64),
                        size: 20,
                      ),
                  ],
                ),
              ),
            ),
          );
        }(),
      ],
      const SizedBox(height: 8),
      Row(
        children: [
          Expanded(
            child: OutlinedButton.icon(
              onPressed: index > 0 && !busy
                  ? () => jumpToQuestion(index - 1)
                  : null,
              icon: const Icon(Icons.chevron_left),
              label: const Text('Trước'),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: OutlinedButton.icon(
              onPressed: busy ? null : openQuestionPalette,
              icon: const Icon(Icons.grid_view_rounded, size: 18),
              label: const Text('DS câu'),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: OutlinedButton.icon(
              onPressed: index + 1 < questions.length && !busy
                  ? () => jumpToQuestion(index + 1)
                  : null,
              icon: const Icon(Icons.chevron_right),
              label: const Text('Tiếp'),
            ),
          ),
        ],
      ),
      const SizedBox(height: 12),
      FilledButton.icon(
        onPressed: busy || syncing ? null : confirmAndSubmit,
        icon: Icon(
          remainingMs == 0 ? Icons.download_done : Icons.send_rounded,
          size: 18,
        ),
        label: Text(remainingMs == 0 ? 'Tải kết quả' : 'Nộp bài'),
      ),
    ];
  }

  List<Widget> resultView() {
    final score = result!['score'] as int;
    final total = result!['total_questions'] as int;
    final ratio = total > 0 ? score / total : 0.0;
    final expired = result!['status'] == 'expired';
    return [
      const SizedBox(height: 12),
      Card(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            children: [
              Icon(
                expired ? Icons.timer_off_outlined : Icons.task_alt_rounded,
                size: 56,
                color: expired
                    ? const Color(0xFFB45309)
                    : const Color(0xFF15803D),
              ),
              const SizedBox(height: 12),
              Text(
                expired ? 'Đã hết giờ làm bài' : 'Đã nộp bài thành công',
                style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                  fontWeight: FontWeight.bold,
                ),
              ),
              const SizedBox(height: 16),
              Text(
                '$score / $total',
                style: Theme.of(context).textTheme.displaySmall?.copyWith(
                  color: const Color(0xFF164D64),
                  fontWeight: FontWeight.bold,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                'Tỷ lệ đúng: ${(ratio * 100).round()}%',
                style: const TextStyle(color: Color(0xFF64748B)),
              ),
              const SizedBox(height: 14),
              ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: LinearProgressIndicator(value: ratio, minHeight: 8),
              ),
              if (unsyncedAtClose) ...[
                const SizedBox(height: 14),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFFBEB),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: const Color(0xFFFDE68A)),
                  ),
                  child: const Text(
                    'Một số lựa chọn chưa kịp đồng bộ khi phiên kết thúc.',
                    style: TextStyle(color: Color(0xFF92400E)),
                  ),
                ),
              ],
              const SizedBox(height: 20),
              FilledButton(
                onPressed: busy ? null : reset,
                child: const Text('Quay lại danh sách đề'),
              ),
            ],
          ),
        ),
      ),
    ];
  }
}
