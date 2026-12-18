import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'glass.dart';
import 'models.dart';
import 'theme.dart';

/// Open the automation/schedule panel for the active host.
Future<void> showAutomationSheet(
  BuildContext context, {
  required DshBridge bridge,
  required DshAppState state,
}) {
  return showDshSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (_) => AutomationSheet(bridge: bridge, initial: state),
  );
}

/// Global schedule list plus a bounded per-task delivery history pane.
///
/// Mutations are admin-only and always send the Host's CAS `expectedUpdatedAt`
/// when the row carries one, so a concurrent desktop edit yields a visible
/// conflict instead of a silent overwrite.
class AutomationSheet extends StatefulWidget {
  const AutomationSheet({
    super.key,
    required this.bridge,
    required this.initial,
  });

  final DshBridge bridge;
  final DshAppState initial;

  @override
  State<AutomationSheet> createState() => _AutomationSheetState();
}

class _AutomationSheetState extends State<AutomationSheet> {
  late DshAppState _state;
  StreamSubscription<Map<String, dynamic>>? _sub;
  String? _selectedId;
  bool _editing = false;
  DshScheduleEntry? _editingEntry;

  @override
  void initState() {
    super.initState();
    _state = widget.initial;
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      final next = DshAppState.fromMap(raw);
      setState(() => _state = next);
      final selected = _selectedId;
      if (selected != null &&
          next.automationHistoryTaskId != null &&
          next.automationHistoryTaskId != selected) {
        widget.bridge.loadAutomationHistory(selected);
      }
    }, onError: (_) {});
    widget.bridge.loadAutomationTasks();
  }

  @override
  void dispose() {
    _sub?.cancel();
    if (_selectedId != null) {
      unawaited(widget.bridge.clearAutomationHistory());
    }
    _selectedId = null;
    super.dispose();
  }

  void _openHistory(DshScheduleEntry entry) {
    setState(() {
      _editing = false;
      _editingEntry = null;
      _selectedId = entry.id;
    });
    widget.bridge.loadAutomationHistory(entry.id);
  }

  void _closeHistory() {
    setState(() {
      _editing = false;
      _editingEntry = null;
      _selectedId = null;
    });
    widget.bridge.clearAutomationHistory();
  }

  void _openEditor([DshScheduleEntry? entry]) {
    if (!_state.isAdmin) return;
    setState(() {
      _editing = true;
      _editingEntry = entry;
    });
  }

  Future<void> _confirmDelete(DshScheduleEntry entry) async {
    if (!_state.isAdmin) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('删除定时任务'),
        content: Text('确定删除「${entry.title.isEmpty ? entry.id : entry.title}」？此操作不会删除已投递的会话。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    widget.bridge.deleteAutomationTask(
      entry.id,
      sessionId: entry.sessionId,
      expectedUpdatedAt: entry.updatedAt,
    );
  }

  @override
  Widget build(BuildContext context) {
    final selected = _selectedId == null
        ? null
        : _state.automationTasks
              .where((entry) => entry.id == _selectedId)
              .firstOrNull;
    return SafeArea(
      top: false,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.86,
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: _editing
              ? _ScheduleEditor(
                  bridge: widget.bridge,
                  entry: _editingEntry,
                  sessionId: _state.conversation?.sessionId,
                  onBack: () => setState(() {
                    _editing = false;
                    _editingEntry = null;
                  }),
                  onSubmitted: () => setState(() {
                    _editing = false;
                    _editingEntry = null;
                  }),
                )
              : selected == null
              ? _buildList(context)
              : _buildDetail(context, selected),
        ),
      ),
    );
  }

  Widget _header({
    required String title,
    required String subtitle,
    Widget? leading,
    Widget? trailing,
  }) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(0, 4, 0, 10),
      child: Row(
        children: [
          ?leading,
          if (leading != null) const SizedBox(width: 4),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  subtitle,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: DshColors.textMuted,
                    fontSize: 11,
                    height: 1.35,
                  ),
                ),
              ],
            ),
          ),
          ?trailing,
        ],
      ),
    );
  }

  Widget? _actionBanner() {
    final error = _state.automationActionError;
    final notice = _state.automationNotice;
    if (error == null && notice == null) return null;
    final tone = error != null ? DshColors.danger : DshColors.primary;
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.fromLTRB(10, 4, 4, 4),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: tone.withValues(alpha: 0.3)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              error ?? notice!,
              style: TextStyle(color: tone, fontSize: 11.5),
            ),
          ),
          IconButton(
            tooltip: '关闭提示',
            visualDensity: VisualDensity.compact,
            onPressed: widget.bridge.clearAutomationNotice,
            icon: Icon(Icons.close, size: 16, color: tone),
          ),
        ],
      ),
    );
  }

  Widget _buildList(BuildContext context) {
    final loading = _state.automationLoading;
    final tasks = _state.automationTasks;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _header(
          title: '自动化任务',
          subtitle: _state.isAdmin
              ? '管理员可暂停、运行、编辑或新建；运行记录只读'
              : '只读 · 需要管理员设备才能管理任务',
          trailing: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (_state.isAdmin && !_state.automationUnavailable)
                IconButton(
                  tooltip: '新建任务',
                  onPressed: loading ? null : () => _openEditor(),
                  icon: const Icon(Icons.add, size: 20),
                ),
              IconButton(
                tooltip: '刷新',
                onPressed: loading ? null : widget.bridge.loadAutomationTasks,
                icon: const Icon(Icons.refresh, size: 20),
              ),
            ],
          ),
        ),
        ?_actionBanner(),
        if (loading && tasks.isEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 28),
            child: Center(child: CircularProgressIndicator()),
          )
        else if (_state.automationUnavailable)
          _message(
            '这台电脑没有提供定时任务服务。',
            actionLabel: '重试',
            onAction: widget.bridge.loadAutomationTasks,
          )
        else if (_state.automationError != null && tasks.isEmpty)
          _message(
            _state.automationError!,
            actionLabel: '重试',
            onAction: widget.bridge.loadAutomationTasks,
          )
        else if (tasks.isEmpty)
          _message(
            '没有定时任务。',
            actionLabel: '刷新',
            onAction: widget.bridge.loadAutomationTasks,
          )
        else
          Flexible(
            child: RefreshIndicator(
              onRefresh: widget.bridge.loadAutomationTasks,
              child: ListView.separated(
                shrinkWrap: true,
                padding: const EdgeInsets.only(bottom: 8),
                itemCount: tasks.length,
                separatorBuilder: (_, _) => const SizedBox(height: 8),
                itemBuilder: (context, index) =>
                    _TaskTile(entry: tasks[index], onTap: () => _openHistory(tasks[index])),
              ),
            ),
          ),
      ],
    );
  }

  Widget _buildDetail(BuildContext context, DshScheduleEntry entry) {
    final history = _state.automationHistory;
    final loading = _state.automationHistoryLoading;
    final nextBefore = _state.automationHistoryNextBefore;
    final busy = _state.automationActionId != null;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _header(
          title: entry.title.isEmpty ? entry.id : entry.title,
          subtitle: '${_statusLabel(entry)} · ${_ruleLine(entry)}',
          leading: IconButton(
            tooltip: '返回',
            onPressed: _closeHistory,
            icon: const Icon(Icons.arrow_back, size: 20),
          ),
          trailing: _state.isAdmin
              ? IconButton(
                  tooltip: '编辑任务',
                  onPressed: busy ? null : () => _openEditor(entry),
                  icon: const Icon(Icons.edit_outlined, size: 20),
                )
              : null,
        ),
        ?_actionBanner(),
        if (entry.prompt.trim().isNotEmpty)
          Container(
            margin: const EdgeInsets.only(bottom: 10),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: DshColors.surfaceHigh.withValues(alpha: 0.55),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Text(
              entry.prompt,
              maxLines: 4,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 12, height: 1.4),
            ),
          ),
        if (_state.isAdmin)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                OutlinedButton.icon(
                  onPressed: busy
                      ? null
                      : () => entry.isActive
                            ? widget.bridge.pauseAutomationTask(
                                entry.id,
                                expectedUpdatedAt: entry.updatedAt,
                              )
                            : widget.bridge.resumeAutomationTask(
                                entry.id,
                                expectedUpdatedAt: entry.updatedAt,
                              ),
                  icon: Icon(
                    entry.isActive ? Icons.pause : Icons.play_arrow,
                    size: 16,
                  ),
                  label: Text(entry.isActive ? '暂停' : '恢复'),
                ),
                OutlinedButton.icon(
                  onPressed: busy
                      ? null
                      : () => widget.bridge.runAutomationTask(entry.id),
                  icon: const Icon(Icons.bolt, size: 16),
                  label: const Text('立即运行'),
                ),
                OutlinedButton.icon(
                  onPressed: busy ? null : () => _confirmDelete(entry),
                  icon: const Icon(Icons.delete_outline, size: 16),
                  label: const Text('删除'),
                ),
                if (busy)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 8),
                    child: SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                  ),
              ],
            ),
          ),
        Text(
          '运行记录',
          style: Theme.of(context).textTheme.labelMedium?.copyWith(
            color: DshColors.textMuted,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(height: 6),
        if (_state.automationHistoryRetentionDays > 0 ||
            _state.automationHistoryRetentionRecords > 0)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Text(
              '保留策略：${_state.automationHistoryRetentionDays} 天 / ${_state.automationHistoryRetentionRecords} 条',
              style: const TextStyle(color: DshColors.textMuted, fontSize: 11),
            ),
          ),
        if (loading && history.isEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 22),
            child: Center(child: CircularProgressIndicator()),
          )
        else if (_state.automationHistoryError != null && history.isEmpty)
          _message(
            _state.automationHistoryError!,
            actionLabel: '重试',
            onAction: () => widget.bridge.loadAutomationHistory(entry.id),
          )
        else if (history.isEmpty)
          _message('还没有运行记录。')
        else
          Flexible(
            child: ListView.separated(
              shrinkWrap: true,
              padding: const EdgeInsets.only(bottom: 4),
              itemCount: history.length,
              separatorBuilder: (_, _) => const SizedBox(height: 6),
              itemBuilder: (context, index) => _HistoryTile(record: history[index]),
            ),
          ),
        if (_state.automationHistoryEarlierUnavailable)
          _footnote('更早的运行记录当前离线不可读。')
        else if (_state.automationHistoryEarlierPruned)
          _footnote('更早的运行记录已按保留策略清理。'),
        if (nextBefore != null && !loading)
          Align(
            alignment: Alignment.centerRight,
            child: TextButton(
              onPressed: () =>
                  widget.bridge.loadAutomationHistory(entry.id, before: nextBefore),
              child: const Text('加载更早'),
            ),
          )
        else if (nextBefore != null && loading)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 8),
            child: Center(
              child: SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            ),
          ),
      ],
    );
  }

  Widget _message(String text, {String? actionLabel, VoidCallback? onAction}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 22, horizontal: 8),
      child: Column(
        children: [
          Text(
            text,
            textAlign: TextAlign.center,
            style: const TextStyle(color: DshColors.textMuted, fontSize: 12),
          ),
          if (actionLabel != null && onAction != null) ...[
            const SizedBox(height: 8),
            OutlinedButton(onPressed: onAction, child: Text(actionLabel)),
          ],
        ],
      ),
    );
  }

  Widget _footnote(String text) {
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Text(
        text,
        style: const TextStyle(color: DshColors.textMuted, fontSize: 11),
      ),
    );
  }
}

class _ScheduleEditor extends StatefulWidget {
  const _ScheduleEditor({
    required this.bridge,
    required this.entry,
    required this.sessionId,
    required this.onBack,
    required this.onSubmitted,
  });

  final DshBridge bridge;
  final DshScheduleEntry? entry;
  final String? sessionId;
  final VoidCallback onBack;
  final VoidCallback onSubmitted;

  @override
  State<_ScheduleEditor> createState() => _ScheduleEditorState();
}

class _ScheduleEditorState extends State<_ScheduleEditor> {
  late final TextEditingController _title;
  late final TextEditingController _prompt;
  late final TextEditingController _number;
  late final TextEditingController _time;
  late final TextEditingController _zone;
  late final TextEditingController _expression;
  late final TextEditingController _weekdays;
  late final TextEditingController _rrule;
  late final TextEditingController _at;
  late String _kind;
  bool _bindCurrent = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final entry = widget.entry;
    _title = TextEditingController(text: entry?.title ?? '');
    _prompt = TextEditingController(text: entry?.prompt ?? '');
    _kind = entry != null && entry.kind.isNotEmpty ? entry.kind : 'after';
    if (!_kinds.contains(_kind)) _kind = 'after';
    final seconds = _kind == 'after'
        ? entry?.afterSeconds
        : entry?.everySeconds;
    _number = TextEditingController(
      text: seconds == null ? '60' : _seconds(seconds),
    );
    _time = TextEditingController(text: entry?.time ?? '09:00');
    _zone = TextEditingController(text: entry?.timeZone ?? 'UTC');
    _expression = TextEditingController(
      text: entry?.expression ?? '0 9 * * *',
    );
    _weekdays = TextEditingController(
      text: entry?.weekdays.isNotEmpty == true
          ? entry!.weekdays.join(',')
          : '1',
    );
    _rrule = TextEditingController(
      text: entry?.rrule ?? 'DTSTART;TZID=UTC:20261218T090000\nRRULE:FREQ=DAILY',
    );
    _at = TextEditingController(text: entry?.scheduledAt ?? '');
  }

  @override
  void dispose() {
    _title.dispose();
    _prompt.dispose();
    _number.dispose();
    _time.dispose();
    _zone.dispose();
    _expression.dispose();
    _weekdays.dispose();
    _rrule.dispose();
    _at.dispose();
    super.dispose();
  }

  Map<String, dynamic>? _timing() {
    final zone = _zone.text.trim().isEmpty ? 'UTC' : _zone.text.trim();
    switch (_kind) {
      case 'after':
        final value = double.tryParse(_number.text.trim());
        return value != null && value > 0
            ? {'kind': 'after', 'after_seconds': value}
            : null;
      case 'every':
        final value = double.tryParse(_number.text.trim());
        return value != null && value > 0
            ? {'kind': 'every', 'every_seconds': value}
            : null;
      case 'at':
        final text = _at.text.trim();
        return text.isEmpty ? null : {'kind': 'at', 'at': text};
      case 'daily':
        final time = _time.text.trim();
        return time.isEmpty
            ? null
            : {'kind': 'daily', 'daily': {'time': time, 'time_zone': zone}};
      case 'weekly':
        final time = _time.text.trim();
        final parsed = _weekdays.text
            .split(RegExp(r'[,\s]+'))
            .where((part) => part.isNotEmpty)
            .map(int.tryParse)
            .toList();
        if (time.isEmpty ||
            parsed.isEmpty ||
            parsed.any((day) => day == null || day < 1 || day > 7)) {
          return null;
        }
        final days = parsed.whereType<int>().toSet().toList()..sort();
        return {
          'kind': 'weekly',
          'weekly': {
            'time': time,
            'time_zone': zone,
            'weekdays': days,
          },
        };
      case 'cron':
        final expression = _expression.text.trim();
        return expression.isEmpty
            ? null
            : {
                'kind': 'cron',
                'cron': {'expression': expression, 'time_zone': zone},
              };
      case 'rrule':
        final rrule = _rrule.text.trim();
        return rrule.isEmpty ? null : {'kind': 'rrule', 'rrule': rrule};
      default:
        return null;
    }
  }

  void _submit() {
    final title = _title.text.trim();
    final prompt = _prompt.text;
    if (title.isEmpty || prompt.trim().isEmpty) {
      setState(() => _error = '需要标题和指令');
      return;
    }
    final timing = _timing();
    if (timing == null) {
      setState(() => _error = '时间规则不完整或不合法');
      return;
    }
    final entry = widget.entry;
    if (entry != null) {
      widget.bridge.updateAutomationTask(
        entry.id,
        patch: {'title': title, 'prompt': prompt, 'timing': timing},
        expectedUpdatedAt: entry.updatedAt,
      );
    } else {
      final sessionId = _bindCurrent ? widget.sessionId : null;
      widget.bridge.createAutomationTask(
        title: title,
        prompt: prompt,
        timing: timing,
        sessionId: sessionId,
        target: sessionId == null
            ? null
            : {'kind': 'session', 'sessionId': sessionId},
      );
    }
    widget.onSubmitted();
  }

  @override
  Widget build(BuildContext context) {
    final editing = widget.entry != null;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(0, 4, 0, 8),
          child: Row(
            children: [
              IconButton(
                tooltip: '返回',
                onPressed: widget.onBack,
                icon: const Icon(Icons.arrow_back, size: 20),
              ),
              const SizedBox(width: 4),
              Text(
                editing ? '编辑定时任务' : '新建定时任务',
                style: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
          ),
        ),
        Flexible(
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Text(
                      _error!,
                      style: const TextStyle(
                        color: DshColors.danger,
                        fontSize: 11.5,
                      ),
                    ),
                  ),
                TextField(
                  controller: _title,
                  decoration: const InputDecoration(labelText: '标题'),
                  maxLength: 120,
                ),
                const SizedBox(height: 6),
                TextField(
                  controller: _prompt,
                  decoration: const InputDecoration(labelText: '指令'),
                  minLines: 2,
                  maxLines: 4,
                  maxLength: 4000,
                ),
                const SizedBox(height: 6),
                InputDecorator(
                  decoration: const InputDecoration(labelText: '时间规则'),
                  child: DropdownButtonHideUnderline(
                    child: DropdownButton<String>(
                      value: _kind,
                      isExpanded: true,
                      items: [
                        for (final kind in _kinds)
                          DropdownMenuItem(
                            value: kind,
                            child: Text(_kindLabel(kind)),
                          ),
                      ],
                      onChanged: (value) {
                        if (value == null) return;
                        setState(() => _kind = value);
                      },
                    ),
                  ),
                ),
                if (_kind == 'after' || _kind == 'every')
                  TextField(
                    controller: _number,
                    decoration: InputDecoration(
                      labelText: _kind == 'after' ? '延后秒数' : '间隔秒数',
                      helperText: '大于 0 的数字',
                    ),
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  ),
                if (_kind == 'at')
                  TextField(
                    controller: _at,
                    decoration: const InputDecoration(
                      labelText: '触发时间',
                      helperText: 'RFC3339，例如 2026-12-18T09:00:00+08:00',
                    ),
                  ),
                if (_kind == 'daily' ||
                    _kind == 'weekly' ||
                    _kind == 'cron') ...[
                  if (_kind != 'cron')
                    TextField(
                      controller: _time,
                      decoration: const InputDecoration(
                        labelText: '时间',
                        helperText: 'HH:mm，例如 09:00',
                      ),
                    ),
                  if (_kind == 'cron')
                    TextField(
                      controller: _expression,
                      decoration: const InputDecoration(
                        labelText: 'Cron 表达式',
                        helperText: '五段表达式，例如 0 9 * * *',
                      ),
                    ),
                  if (_kind == 'weekly')
                    TextField(
                      controller: _weekdays,
                      decoration: const InputDecoration(
                        labelText: '星期',
                        helperText: '1–7，逗号分隔，1 为周一',
                      ),
                    ),
                  TextField(
                    controller: _zone,
                    decoration: const InputDecoration(
                      labelText: '时区',
                      helperText: 'IANA 时区，例如 Asia/Shanghai',
                    ),
                  ),
                ],
                if (_kind == 'rrule')
                  TextField(
                    controller: _rrule,
                    decoration: const InputDecoration(
                      labelText: 'RRULE',
                      helperText: 'DTSTART + RRULE 两行',
                    ),
                    minLines: 2,
                    maxLines: 4,
                  ),
                if (!editing && widget.sessionId != null && widget.sessionId!.isNotEmpty)
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    value: _bindCurrent,
                    onChanged: (value) => setState(() => _bindCurrent = value ?? false),
                    title: const Text('投递到当前会话', style: TextStyle(fontSize: 12.5)),
                    subtitle: const Text(
                      '不勾选时由宿主按“新建一次性会话”投递',
                      style: TextStyle(color: DshColors.textMuted, fontSize: 11),
                    ),
                  ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 8),
        Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            TextButton(onPressed: widget.onBack, child: const Text('取消')),
            const SizedBox(width: 8),
            FilledButton(
              onPressed: _submit,
              child: Text(editing ? '保存' : '创建'),
            ),
          ],
        ),
      ],
    );
  }
}

class _TaskTile extends StatelessWidget {
  const _TaskTile({required this.entry, required this.onTap});

  final DshScheduleEntry entry;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final active = entry.isActive;
    return Material(
      color: DshColors.surfaceHigh.withValues(alpha: 0.55),
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Row(
            children: [
              Icon(
                Icons.schedule_outlined,
                size: 18,
                color: active ? DshColors.primary : DshColors.textMuted,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      entry.title.isEmpty ? entry.id : entry.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      _ruleLine(entry),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: DshColors.textMuted,
                        fontSize: 11,
                        height: 1.35,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              _StatusChip(entry: entry),
            ],
          ),
        ),
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.entry});

  final DshScheduleEntry entry;

  @override
  Widget build(BuildContext context) {
    final label = entry.executionActive ? '执行中' : _statusLabel(entry);
    final tone = entry.executionActive
        ? DshColors.warning
        : entry.isActive
        ? DshColors.primary
        : DshColors.textMuted;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(DshRadius.pill),
        border: Border.all(color: tone.withValues(alpha: 0.35)),
      ),
      child: Text(label, style: TextStyle(color: tone, fontSize: 10.5)),
    );
  }
}

class _HistoryTile extends StatelessWidget {
  const _HistoryTile({required this.record});

  final DshScheduleHistoryRecord record;

  @override
  Widget build(BuildContext context) {
    final delivered = record.deliveredAt ?? record.scheduledAt;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: DshColors.surface.withValues(alpha: 0.7),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            delivered ?? record.messageId,
            style: const TextStyle(fontSize: 11.5),
          ),
          if (record.prompt != null && record.prompt!.isNotEmpty) ...[
            const SizedBox(height: 3),
            Text(
              record.prompt!,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                color: DshColors.textMuted,
                fontSize: 11,
                height: 1.35,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

const _kinds = ['after', 'every', 'at', 'daily', 'weekly', 'cron', 'rrule'];

String _kindLabel(String kind) => switch (kind) {
  'after' => '延后一次',
  'every' => '固定间隔',
  'at' => '指定时刻',
  'daily' => '每日',
  'weekly' => '每周',
  'cron' => 'Cron',
  'rrule' => '重复规则（RRULE）',
  _ => kind,
};

String _statusLabel(DshScheduleEntry entry) {
  return switch (entry.status) {
    'paused' => '已暂停',
    'ended' => '已结束',
    'inactive' => '已停用',
    'active' => entry.isActive ? '活跃' : '已停用',
    _ => entry.isActive ? '活跃' : '已停用',
  };
}

String _ruleLine(DshScheduleEntry entry) {
  switch (entry.kind) {
    case 'after':
      final seconds = entry.afterSeconds;
      return seconds == null ? '延后执行' : '延后 ${_seconds(seconds)} 秒';
    case 'every':
      final seconds = entry.everySeconds;
      return seconds == null ? '周期执行' : '每 ${_seconds(seconds)} 秒';
    case 'at':
      return entry.scheduledAt == null ? '定时执行' : '于 ${entry.scheduledAt}';
    case 'daily':
      return [
        '每日',
        if (entry.time != null) entry.time,
        if (entry.timeZone != null) '(${entry.timeZone})',
      ].whereType<String>().join(' ');
    case 'weekly':
      final days = entry.weekdays.isEmpty
          ? ''
          : entry.weekdays.map(_weekday).join('、');
      return [
        days.isEmpty ? '每周' : '每周 $days',
        if (entry.time != null) entry.time,
        if (entry.timeZone != null) '(${entry.timeZone})',
      ].whereType<String>().join(' ');
    case 'cron':
      return [
        'Cron',
        if (entry.expression != null) entry.expression,
        if (entry.timeZone != null) '(${entry.timeZone})',
      ].whereType<String>().join(' ');
    case 'rrule':
      final line = entry.rrule?.split('\n').last ?? '重复规则';
      return entry.timeZone == null ? line : '$line (${entry.timeZone})';
    default:
      return entry.kind.isEmpty ? '定时任务' : entry.kind;
  }
}

String _seconds(double value) =>
    value == value.roundToDouble() ? value.toInt().toString() : value.toStringAsFixed(1);

String _weekday(int day) => switch (day) {
  1 => '周一',
  2 => '周二',
  3 => '周三',
  4 => '周四',
  5 => '周五',
  6 => '周六',
  7 => '周日',
  _ => '$day',
};

extension<T> on Iterable<T> {
  T? get firstOrNull {
    final iterator = this.iterator;
    if (!iterator.moveNext()) return null;
    return iterator.current;
  }
}
