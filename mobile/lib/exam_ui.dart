part of 'main.dart';

const _primary = Color(0xFF164D64);
const _selected = Color(0xFFE0F2FE);
const _canvas = Color(0xFFF4F7F9);
const _field = Color(0xFFF8FAFC);
const _ink = Color(0xFF0F172A);
const _muted = Color(0xFF475569);
const _outline = Color(0xFFE2E8F0);
const _warning = Color(0xFF92400E);
const _warningTint = Color(0xFFFEF3C7);
const _error = Color(0xFF991B1B);
const _errorTint = Color(0xFFFEF2F2);
const _success = Color(0xFF15803D);

ThemeData _examTheme() {
  final scheme = ColorScheme.fromSeed(seedColor: _primary).copyWith(
    primary: _primary,
    onPrimary: Colors.white,
    surface: Colors.white,
    onSurface: _ink,
    onSurfaceVariant: _muted,
    outline: _outline,
    error: _error,
  );
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(12));
  final border = OutlineInputBorder(
    borderRadius: BorderRadius.circular(12),
    borderSide: const BorderSide(color: _outline),
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: _canvas,
    appBarTheme: const AppBarTheme(
      backgroundColor: Colors.white,
      foregroundColor: _ink,
      surfaceTintColor: Colors.transparent,
      titleTextStyle: TextStyle(
        color: _ink,
        fontSize: 18,
        fontWeight: FontWeight.w700,
      ),
    ),
    cardTheme: CardThemeData(
      color: Colors.white,
      elevation: 1,
      shadowColor: Colors.black12,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        side: const BorderSide(color: _outline),
        borderRadius: BorderRadius.circular(14),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: _field,
      border: border,
      enabledBorder: border,
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(48, 48),
        shape: shape,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(48, 48),
        side: const BorderSide(color: _outline),
        shape: shape,
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
    ),
    dividerTheme: const DividerThemeData(color: _outline),
  );
}

class _Panel extends StatelessWidget {
  const _Panel({required this.child, this.padding = const EdgeInsets.all(16)});

  final Widget child;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(padding: padding, child: child),
  );
}

Widget _tag(String label, IconData icon, Color ink, Color fill) => Container(
  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
  decoration: BoxDecoration(
    color: fill,
    borderRadius: BorderRadius.circular(10),
  ),
  child: Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      Icon(icon, size: 16, color: ink),
      const SizedBox(width: 6),
      Flexible(
        child: Text(
          label,
          style: TextStyle(color: ink, fontWeight: FontWeight.w600),
        ),
      ),
    ],
  ),
);

Widget _message(
  String message, {
  required IconData icon,
  required Color ink,
  required Color fill,
  String? heading,
  bool announce = false,
}) => Semantics(
  liveRegion: announce,
  child: Container(
    padding: const EdgeInsets.all(12),
    decoration: BoxDecoration(
      color: fill,
      borderRadius: BorderRadius.circular(12),
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 20, color: ink),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (heading != null) ...[
                Text(
                  heading,
                  style: TextStyle(color: ink, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 4),
              ],
              Text(message, style: TextStyle(color: ink)),
            ],
          ),
        ),
      ],
    ),
  ),
);

String _durationLabel(int seconds) {
  final minutes = seconds ~/ 60;
  final remainder = seconds % 60;
  if (minutes == 0) return '$remainder giây';
  if (remainder == 0) return '$minutes phút';
  return '$minutes phút $remainder giây';
}

String _closingTime(Object? value) {
  if (value is! String) return '—';
  final date = DateTime.tryParse(value);
  if (date == null) return '—';
  final vn = date.toUtc().add(const Duration(hours: 7));
  String two(int part) => part.toString().padLeft(2, '0');
  return '${two(vn.hour)}:${two(vn.minute)}:${two(vn.second)}'
      '\n${two(vn.day)}/${two(vn.month)}/${vn.year} (UTC+7)';
}

String _shortDigest(String value) {
  if (value.length <= 22) return value;
  return '${value.substring(0, 12)}…${value.substring(value.length - 8)}';
}

extension on _ExamScreenState {
  Widget _buildScreen(BuildContext context) {
    final hasResult = result != null;
    final inRoom = active;
    final showNotice = !inRoom && !hasResult && detail != null;
    final showExams = !inRoom && !hasResult && !showNotice && exams != null;
    final isLogin = !hasResult && !inRoom && !showNotice && !showExams;
    final back = hasResult
        ? reset
        : showNotice
        ? backToExams
        : null;
    final title = hasResult
        ? 'Kết quả bài thi'
        : inRoom
        ? (detail?['title'] as String? ?? 'Phòng thi')
        : showNotice
        ? 'Thông tin kỳ thi'
        : 'Danh sách đề thi';

    final contents = hasResult
        ? _resultView(context)
        : inRoom
        ? _roomView(context)
        : showNotice
        ? _noticeView(context)
        : showExams
        ? _examList(context)
        : <Widget>[_loginView(context)];

    return PopScope(
      canPop: back == null,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && !busy) back?.call();
      },
      child: Scaffold(
        appBar: isLogin
            ? null
            : AppBar(
                automaticallyImplyLeading: false,
                leading: back == null
                    ? const Icon(Icons.verified_user_outlined, color: _primary)
                    : IconButton(
                        tooltip: 'Quay lại danh sách đề',
                        onPressed: busy ? null : back,
                        icon: const Icon(Icons.arrow_back),
                      ),
                title: Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: inRoom
                      ? const TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                        )
                      : null,
                ),
                actions: [
                  if (inRoom)
                    Padding(
                      padding: const EdgeInsets.only(right: 12),
                      child: _clock(),
                    ),
                  if (showExams) ...[
                    IconButton(
                      tooltip: 'Làm mới danh sách đề',
                      onPressed: busy ? null : refreshExams,
                      icon: const Icon(Icons.refresh),
                    ),
                    IconButton(
                      tooltip: 'Đăng xuất',
                      onPressed: busy ? null : logout,
                      icon: const Icon(Icons.logout),
                    ),
                  ],
                ],
              ),
        body: SafeArea(
          bottom: !inRoom && !hasResult,
          child: LayoutBuilder(
            builder: (context, constraints) {
              final content = Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (busy) ...[
                    const LinearProgressIndicator(),
                    const SizedBox(height: 12),
                  ],
                  if (error case final message?) ...[
                    _message(
                      message,
                      icon: Icons.error_outline,
                      ink: _error,
                      fill: _errorTint,
                      announce: true,
                    ),
                    const SizedBox(height: 12),
                  ],
                  ...contents,
                ],
              );
              return SingleChildScrollView(
                key: ValueKey(inRoom ? (title, index) : title),
                padding: const EdgeInsets.all(16),
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    minHeight: (constraints.maxHeight - 32).clamp(
                      0,
                      double.infinity,
                    ),
                  ),
                  child: Align(
                    alignment: isLogin ? Alignment.center : Alignment.topCenter,
                    child: ConstrainedBox(
                      constraints: BoxConstraints(
                        maxWidth: isLogin ? 420 : 640,
                      ),
                      child: content,
                    ),
                  ),
                ),
              );
            },
          ),
        ),
        bottomNavigationBar: inRoom
            ? _footer(_examActions(context))
            : hasResult
            ? _footer(
                FilledButton(
                  onPressed: busy ? null : reset,
                  child: const Text('Về danh sách đề'),
                ),
              )
            : null,
      ),
    );
  }

  Widget _footer(Widget child) => Material(
    color: Colors.white,
    child: SafeArea(
      top: false,
      child: Center(
        heightFactor: 1,
        child: Container(
          width: double.infinity,
          constraints: const BoxConstraints(maxWidth: 672),
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          child: child,
        ),
      ),
    ),
  );

  Widget _loginView(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return _Panel(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Align(
            alignment: Alignment.centerLeft,
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: _selected,
                borderRadius: BorderRadius.circular(12),
              ),
              child: const Padding(
                padding: EdgeInsets.all(12),
                child: Icon(Icons.verified_user_outlined, color: _primary),
              ),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            'ATBMTT – Đăng nhập thí sinh',
            style: text.headlineSmall?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 6),
          const Text(
            'Đăng nhập bằng tài khoản được cấp để vào kỳ thi.',
            style: TextStyle(color: _muted),
          ),
          const SizedBox(height: 16),
          _message(
            'Dùng tài khoản do giảng viên cấp. Liên hệ giảng viên nếu bạn gặp vấn đề khi đăng nhập.',
            heading: 'Hướng dẫn đăng nhập',
            icon: Icons.info_outline,
            ink: _primary,
            fill: _canvas,
          ),
          const SizedBox(height: 20),
          AutofillGroup(
            child: Column(
              children: [
                TextField(
                  controller: username,
                  textInputAction: TextInputAction.next,
                  autofillHints: const [AutofillHints.username],
                  decoration: const InputDecoration(
                    labelText: 'Tên đăng nhập',
                    prefixIcon: Icon(Icons.person_outline),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: password,
                  obscureText: obscurePassword,
                  autofillHints: const [AutofillHints.password],
                  onSubmitted: (_) {
                    if (!busy) unawaited(login());
                  },
                  decoration: InputDecoration(
                    labelText: 'Mật khẩu',
                    prefixIcon: const Icon(Icons.lock_outline),
                    suffixIcon: IconButton(
                      tooltip: obscurePassword
                          ? 'Hiện mật khẩu'
                          : 'Ẩn mật khẩu',
                      onPressed: togglePassword,
                      icon: Icon(
                        obscurePassword
                            ? Icons.visibility_outlined
                            : Icons.visibility_off_outlined,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: busy ? null : login,
            child: const Text('Đăng nhập'),
          ),
        ],
      ),
    );
  }

  List<Widget> _examList(BuildContext context) => [
    Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Text(
        '${exams!.length} đề thi được giao',
        style: const TextStyle(color: _muted),
      ),
    ),
    if (exams!.isEmpty)
      const _Panel(child: Text('Bạn chưa có đề thi nào được phân quyền.')),
    for (final exam in exams!) ...[
      _Panel(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Mã đề: ${exam['id']}', style: const TextStyle(color: _muted)),
            const SizedBox(height: 8),
            Text(
              exam['title'] as String,
              style: Theme.of(context).textTheme.titleMedium
                  ?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 12,
              runSpacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              alignment: WrapAlignment.spaceBetween,
              children: [
                _tag(
                  _durationLabel(exam['duration_seconds'] as int),
                  Icons.schedule,
                  _muted,
                  _field,
                ),
                FilledButton(
                  onPressed: busy ? null : () => openExam(exam['id'] as String),
                  child: const Text('Xem thông tin đề'),
                ),
              ],
            ),
          ],
        ),
      ),
      const SizedBox(height: 12),
    ],
  ];

  List<Widget> _noticeView(BuildContext context) {
    final notice = detail!['privacy_notice'] as Json;
    const fields = [
      ('purpose', 'Mục đích thu thập', Icons.flag_outlined),
      ('data_collected', 'Dữ liệu thu thập', Icons.shield_outlined),
      ('access', 'Quyền truy cập', Icons.group_outlined),
      ('retention', 'Thời hạn lưu giữ', Icons.schedule_outlined),
      ('contact', 'Liên hệ hỗ trợ', Icons.support_agent_outlined),
    ];
    final text = Theme.of(context).textTheme;
    return [
      _Panel(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              detail!['title'] as String,
              style: text.headlineSmall?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 12),
            _tag(
              'Thời lượng: ${_durationLabel(detail!['duration_seconds'] as int)}',
              Icons.schedule,
              _primary,
              _field,
            ),
          ],
        ),
      ),
      const SizedBox(height: 20),
      Text('Thông báo quyền riêng tư', style: text.titleLarge),
      const SizedBox(height: 4),
      Text(
        'Phiên bản ${notice['version']}',
        style: const TextStyle(color: _muted),
      ),
      const SizedBox(height: 12),
      _Panel(
        child: Column(
          children: [
            for (final (i, field) in fields.indexed) ...[
              if (i > 0) const Divider(height: 24),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(field.$3, size: 20, color: _primary),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(field.$2, style: text.titleSmall),
                        const SizedBox(height: 4),
                        Text(
                          '${notice[field.$1]}',
                          style: const TextStyle(color: _muted),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ],
          ],
        ),
      ),
      const SizedBox(height: 12),
      CheckboxListTile(
        contentPadding: EdgeInsets.zero,
        controlAffinity: ListTileControlAffinity.leading,
        value: consent,
        onChanged: busy ? null : setConsent,
        title: const Text('Tôi đã đọc và hiểu thông báo quyền riêng tư'),
      ),
      if (!consent) ...[
        _message(
          'Nếu bạn không xác nhận, hãy liên hệ giảng viên phụ trách để được hướng dẫn.',
          icon: Icons.info_outline,
          ink: _warning,
          fill: _warningTint,
        ),
        const SizedBox(height: 12),
      ],
      FilledButton(
        onPressed: consent && !busy ? start : null,
        child: const Text('Bắt đầu hoặc tiếp tục'),
      ),
    ];
  }

  Widget _clock() {
    final seconds = (remainingMs + 999) ~/ 1000;
    final minutesText = (seconds ~/ 60).toString().padLeft(2, '0');
    final secondsText = (seconds % 60).toString().padLeft(2, '0');
    final (ink, fill) = switch (seconds) {
      <= 120 => (_error, _errorTint),
      <= 300 => (_warning, _warningTint),
      _ => (_primary, _selected),
    };
    return Semantics(
      label: 'Thời gian còn lại: ${seconds ~/ 60} phút ${seconds % 60} giây',
      excludeSemantics: true,
      child: _tag('$minutesText:$secondsText', Icons.timer_outlined, ink, fill),
    );
  }

  List<Widget> _roomView(BuildContext context) {
    if (questions.isEmpty) {
      return [
        _message(
          'Phiên thi không có câu hỏi. Hãy liên hệ giảng viên để được hỗ trợ.',
          icon: Icons.error_outline,
          ink: _error,
          fill: _errorTint,
        ),
      ];
    }

    final unsynced = {
      for (final answer in pending.values) answer.question: answer.choice,
    };
    final question = questions[index];
    final id = question['id'] as String;
    final choice = unsynced[id] ?? saved[id];
    final options = (question['choices'] as List).cast<Json>();
    final start = (index - 2).clamp(
      0,
      questions.length > 5 ? questions.length - 5 : 0,
    );
    final text = Theme.of(context).textTheme;
    final (label, icon, ink, fill) = unsynced.isNotEmpty
        ? (
            '${unsynced.length} lựa chọn chưa đồng bộ',
            Icons.cloud_off_outlined,
            _warning,
            _warningTint,
          )
        : syncing
        ? ('Đang đồng bộ', Icons.sync, _primary, _selected)
        : (
            'Đã lưu ${saved.length}/${questions.length} câu',
            Icons.cloud_done_outlined,
            _success,
            _field,
          );

    return [
      Align(
        alignment: Alignment.centerLeft,
        child: _tag(label, icon, ink, fill),
      ),
      const SizedBox(height: 12),
      _Panel(
        padding: const EdgeInsets.fromLTRB(12, 4, 12, 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextButton.icon(
              onPressed: busy ? null : () => _openQuestionPalette(context),
              icon: const Icon(Icons.grid_view_rounded, size: 18),
              label: const Text('Danh sách câu hỏi'),
            ),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (var i = start; i < questions.length && i < start + 5; i++)
                  _questionNumber(i, unsynced.containsKey(questions[i]['id'])),
              ],
            ),
          ],
        ),
      ),
      const SizedBox(height: 12),
      _Panel(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _tag(
              'Câu ${index + 1} / ${questions.length}',
              Icons.quiz_outlined,
              _primary,
              _selected,
            ),
            const SizedBox(height: 12),
            Text(
              question['text'] as String,
              style: text.titleLarge?.copyWith(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 16),
            for (final (i, option) in options.indexed) ...[
              if (i > 0) const SizedBox(height: 8),
              _choice(
                context,
                letter: String.fromCharCode(65 + i),
                label: option['text'] as String,
                selected: choice == option['id'],
                onTap: remainingMs > 0 && !busy
                    ? () => choose(id, option['id'] as String)
                    : null,
              ),
            ],
          ],
        ),
      ),
    ];
  }

  Widget _choice(
    BuildContext context, {
    required String letter,
    required String label,
    required bool selected,
    required VoidCallback? onTap,
  }) {
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(12),
      side: BorderSide(color: selected ? _primary : _outline),
    );
    return Semantics(
      selected: selected,
      button: true,
      child: Material(
        color: selected ? _selected : _field,
        shape: shape,
        child: InkWell(
          customBorder: shape,
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                DecoratedBox(
                  decoration: BoxDecoration(
                    color: selected ? _primary : _outline,
                    shape: BoxShape.circle,
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(7),
                    child: Text(
                      letter,
                      style: TextStyle(color: selected ? Colors.white : _ink),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    label,
                    style: Theme.of(context).textTheme.bodyLarge,
                  ),
                ),
                if (selected) ...[
                  const SizedBox(width: 8),
                  const Icon(
                    Icons.check_circle_outline,
                    color: _primary,
                    size: 20,
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _questionNumber(int position, bool unsynced, {VoidCallback? onTap}) {
    final current = position == index;
    final answered = saved.containsKey(questions[position]['id']);
    final (ink, fill, icon, status) = unsynced
        ? (_warning, _warningTint, Icons.cloud_off_outlined, 'chưa đồng bộ')
        : answered
        ? (Colors.white, _primary, Icons.check, 'đã lưu')
        : (_ink, _field, null, 'chưa chọn');
    return Semantics(
      label: 'Câu ${position + 1}, $status',
      selected: current,
      button: true,
      child: OutlinedButton(
        onPressed: busy ? null : onTap ?? () => jumpToQuestion(position),
        style: OutlinedButton.styleFrom(
          foregroundColor: ink,
          backgroundColor: fill,
          side: BorderSide(
            color: current ? _primary : _outline,
            width: current ? 2 : 1,
          ),
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        ),
        child: ExcludeSemantics(
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('${position + 1}'),
              if (icon != null) ...[
                const SizedBox(width: 3),
                Icon(icon, size: 12),
              ],
            ],
          ),
        ),
      ),
    );
  }

  void _openQuestionPalette(BuildContext context) {
    final unsynced = pending.values.map((answer) => answer.question).toSet();
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Danh sách câu hỏi',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 8),
              Text(
                'Đã chọn ${answeredQuestionIds.length}/${questions.length} câu',
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (var i = 0; i < questions.length; i++)
                    _questionNumber(
                      i,
                      unsynced.contains(questions[i]['id']),
                      onTap: () {
                        Navigator.of(sheetContext).pop();
                        jumpToQuestion(i);
                      },
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _examActions(BuildContext context) {
    final submit = FilledButton(
      onPressed: busy || syncing ? null : confirmAndSubmit,
      child: Text(remainingMs == 0 ? 'Tải kết quả' : 'Nộp bài'),
    );
    if (questions.isEmpty) return submit;

    final previous = OutlinedButton(
      onPressed: index > 0 && !busy ? () => jumpToQuestion(index - 1) : null,
      child: const Text('Câu trước', textAlign: TextAlign.center),
    );
    final next = OutlinedButton(
      onPressed: index + 1 < questions.length && !busy
          ? () => jumpToQuestion(index + 1)
          : null,
      child: const Text('Câu tiếp', textAlign: TextAlign.center),
    );
    final scaled = MediaQuery.textScalerOf(context).scale(14);
    return LayoutBuilder(
      builder: (context, constraints) {
        if (constraints.maxWidth < 18 * scaled) {
          return Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(child: previous),
                  const SizedBox(width: 8),
                  Expanded(child: next),
                ],
              ),
              const SizedBox(height: 8),
              submit,
            ],
          );
        }
        return Row(
          children: [
            Expanded(child: previous),
            const SizedBox(width: 8),
            Expanded(child: submit),
            const SizedBox(width: 8),
            Expanded(child: next),
          ],
        );
      },
    );
  }

  Widget _submitDialog(BuildContext context) {
    final total = questions.length;
    final answered = answeredQuestionIds.length;
    final pendingCount = pending.values.length;
    return AlertDialog(
      scrollable: true,
      title: const Text('Xác nhận nộp bài'),
      content: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (pendingCount > 0) ...[
            _message(
              'Còn $pendingCount lựa chọn chưa đồng bộ. Khi còn giờ, ứng dụng phải lưu các lựa chọn này trước khi nộp.',
              icon: Icons.cloud_off_outlined,
              ink: _warning,
              fill: _warningTint,
            ),
            const SizedBox(height: 12),
          ],
          Text('Đã chọn: $answered/$total câu'),
          Text('Đã lưu trên máy chủ: ${saved.length}/$total câu'),
          if (answered < total) Text('Chưa chọn: ${total - answered} câu'),
          const SizedBox(height: 12),
          const Text('Sau khi nộp bài, bạn không thể chỉnh sửa đáp án.'),
        ],
      ),
      actions: [
        OutlinedButton(
          onPressed: () => Navigator.of(context).pop(false),
          child: const Text('Tiếp tục làm'),
        ),
        FilledButton(
          onPressed: () => Navigator.of(context).pop(true),
          child: const Text('Nộp bài'),
        ),
      ],
    );
  }

  List<Widget> _resultView(BuildContext context) {
    final score = result!['score'] as int;
    final total = result!['total_questions'] as int;
    final expired = result!['status'] == 'expired';
    final text = Theme.of(context).textTheme;

    final receipt = result!['receipt'] is Map
        ? Map<String, dynamic>.from(result!['receipt'] as Map)
        : null;
    final receiptSignature = result!['receipt_signature'] as String?;
    final hasSignedReceipt =
        receipt != null &&
        receiptSignature != null &&
        receiptSignature.isNotEmpty;

    return [
      _Panel(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Icon(
              expired ? Icons.timer_off_outlined : Icons.check_circle_outline,
              size: 48,
              color: expired ? _warning : _success,
            ),
            const SizedBox(height: 12),
            Text(
              expired ? 'Đã hết giờ làm bài' : 'Đã nộp bài thành công',
              textAlign: TextAlign.center,
              style: text.headlineSmall?.copyWith(fontWeight: FontWeight.w700),
            ),
            if (detail?['title'] case final String title) ...[
              const SizedBox(height: 6),
              Text(
                title,
                textAlign: TextAlign.center,
                style: const TextStyle(color: _muted),
              ),
            ],
            const SizedBox(height: 16),
            DecoratedBox(
              decoration: BoxDecoration(
                color: _canvas,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  children: [
                    const Text(
                      'Điểm số đạt được',
                      style: TextStyle(color: _muted),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '$score / $total điểm',
                      textAlign: TextAlign.center,
                      style: text.headlineSmall?.copyWith(
                        color: _primary,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
            _resultRow('Trạng thái phiên', expired ? 'Hết giờ' : 'Đã nộp'),
            const Divider(),
            _resultRow(
              'Thời gian chốt bài',
              _closingTime(result!['closed_at']),
            ),
          ],
        ),
      ),
      if (hasSignedReceipt) ...[
        const SizedBox(height: 12),
        _Panel(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  const Icon(
                    Icons.verified_outlined,
                    size: 20,
                    color: _primary,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Biên lai điểm ký số (Ed25519)',
                      style: text.titleSmall?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              if (receipt['answers_sha256'] case final String answersHash)
                _resultRow('SHA-256 đáp án', _shortDigest(answersHash)),
              const SizedBox(height: 6),
              _resultRow('Chữ ký Ed25519', _shortDigest(receiptSignature)),
              const SizedBox(height: 12),
              OutlinedButton.icon(
                onPressed: () async {
                  final payload = const JsonEncoder.withIndent('  ').convert({
                    'receipt': receipt,
                    'receipt_signature': receiptSignature,
                  });
                  await Clipboard.setData(ClipboardData(text: payload));
                  if (!context.mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text(
                        'Đã sao chép biên lai điểm ký số (Ed25519).',
                      ),
                    ),
                  );
                },
                icon: const Icon(Icons.copy_outlined, size: 18),
                label: const Text('Sao chép biên lai JSON'),
              ),
            ],
          ),
        ),
      ],
      if (unsyncedAtClose) ...[
        const SizedBox(height: 12),
        _message(
          'Một số lựa chọn chưa kịp đồng bộ khi phiên kết thúc.',
          heading: 'Thông tin đồng bộ',
          icon: Icons.cloud_off_outlined,
          ink: _warning,
          fill: _warningTint,
        ),
      ],
    ];
  }

  Widget _resultRow(String label, String value) => Wrap(
    alignment: WrapAlignment.spaceBetween,
    spacing: 12,
    runSpacing: 4,
    children: [
      Text(label, style: const TextStyle(color: _muted)),
      Text(value, style: const TextStyle(fontWeight: FontWeight.w600)),
    ],
  );
}
