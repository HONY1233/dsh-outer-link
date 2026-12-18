import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'glass.dart';
import 'models.dart';
import 'theme.dart';

/// Open the message/session feedback panel for one conversation.
Future<void> showFeedbackSheet(
  BuildContext context, {
  required DshBridge bridge,
  required DshAppState state,
  required String sessionId,
  String? focusMessageId,
  String? focusPreview,
}) {
  return showDshSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (_) => FeedbackSheet(
      bridge: bridge,
      initial: state,
      sessionId: sessionId,
      focusMessageId: focusMessageId,
      focusPreview: focusPreview,
    ),
  );
}

const _feedbackCategories = <String>[
  'task-result',
  'instruction-following',
  'product-interaction',
  'service-stability',
  'resource-cost',
  'security-privacy-permission',
  'other',
];

String _categoryLabel(String value) => switch (value) {
  'task-result' => '任务结果',
  'instruction-following' => '指令遵循',
  'product-interaction' => '产品交互',
  'service-stability' => '服务稳定性',
  'resource-cost' => '资源消耗',
  'security-privacy-permission' => '安全与隐私',
  'other' => '其他',
  _ => value,
};

String _shortId(String id) {
  if (id.length <= 12) return id;
  return '${id.substring(0, 6)}…${id.substring(id.length - 4)}';
}

/// Per-message rating/note sidecar plus one log-only session feedback remark.
///
/// The Host keeps both out of model history. Message mutations always carry
/// the observed `ifVersion`, so a concurrent desktop edit surfaces as a
/// conflict instead of overwriting the other device.
class FeedbackSheet extends StatefulWidget {
  const FeedbackSheet({
    super.key,
    required this.bridge,
    required this.initial,
    required this.sessionId,
    this.focusMessageId,
    this.focusPreview,
  });

  final DshBridge bridge;
  final DshAppState initial;
  final String sessionId;
  final String? focusMessageId;
  final String? focusPreview;

  @override
  State<FeedbackSheet> createState() => _FeedbackSheetState();
}

class _FeedbackSheetState extends State<FeedbackSheet> {
  late DshAppState _state;
  StreamSubscription<Map<String, dynamic>>? _sub;
  String? _focusMessageId;
  String? _focusPreview;
  String? _rating;
  bool _focusPrefilled = false;
  final _note = TextEditingController();
  final _sessionText = TextEditingController();
  String? _category;

  @override
  void initState() {
    super.initState();
    _state = widget.initial;
    final initialFocus = widget.focusMessageId?.trim();
    if (initialFocus != null && initialFocus.isNotEmpty) {
      _focusMessageId = initialFocus;
      _focusPreview = widget.focusPreview;
      _prefillFocus();
    }
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      final next = DshAppState.fromMap(raw);
      setState(() => _state = next);
      _prefillFocus();
    }, onError: (_) {});
    unawaited(widget.bridge.loadMessageFeedback(widget.sessionId));
  }

  @override
  void dispose() {
    _sub?.cancel();
    unawaited(widget.bridge.clearMessageFeedback());
    _note.dispose();
    _sessionText.dispose();
    super.dispose();
  }

  DshMessageFeedbackItem? _findItem(String messageId) {
    for (final item in _state.feedbackItems) {
      if (item.messageId == messageId) return item;
    }
    return null;
  }

  void _prefillFocus() {
    final id = _focusMessageId;
    if (id == null || _focusPrefilled) return;
    final existing = _findItem(id);
    if (existing == null) return;
    _focusPrefilled = true;
    _rating = existing.rating;
    _note.text = existing.note ?? '';
  }

  void _selectFocus(DshMessageFeedbackItem item) {
    setState(() {
      _focusMessageId = item.messageId;
      _focusPreview = null;
      _rating = item.rating;
      _note.text = item.note ?? '';
      _focusPrefilled = true;
    });
  }

  void _submitFocus() {
    final id = _focusMessageId;
    final rating = _rating;
    if (id == null || rating == null || !_state.isAdmin) return;
    final raw = _note.text;
    final note = raw.trim().isEmpty ? null : raw;
    final existing = _findItem(id);
    unawaited(
      widget.bridge.putMessageFeedback(
        sessionId: widget.sessionId,
        messageId: id,
        rating: rating,
        note: note,
        ifVersion: existing?.version,
      ),
    );
  }

  void _deleteFocus() {
    final id = _focusMessageId;
    if (id == null || !_state.isAdmin) return;
    final existing = _findItem(id);
    if (existing == null) return;
    unawaited(
      widget.bridge.deleteMessageFeedback(
        sessionId: widget.sessionId,
        messageId: id,
        ifVersion: existing.version,
      ),
    );
  }

  void _submitSessionFeedback() {
    if (!_state.isAdmin) return;
    final raw = _sessionText.text;
    final text = raw.trim().isEmpty ? null : raw;
    unawaited(
      widget.bridge.recordSessionFeedback(
        sessionId: widget.sessionId,
        text: text,
        category: _category,
      ),
    );
    _sessionText.clear();
    setState(() => _category = null);
  }

  @override
  Widget build(BuildContext context) {
    final busy = _state.feedbackActionKey != null;
    return SafeArea(
      top: false,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.86,
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _header(),
              ?_actionBanner(),
              Flexible(
                child: ListView(
                  shrinkWrap: true,
                  padding: const EdgeInsets.only(bottom: 8),
                  children: [
                    if (!_state.isAdmin)
                      _hint('当前设备为只读：可以查看反馈记录，提交或修改需要管理员设备。'),
                    _sessionCard(busy),
                    const SizedBox(height: 14),
                    if (_focusMessageId != null) ...[
                      _focusCard(busy),
                      const SizedBox(height: 14),
                    ],
                    _messagesSection(busy),
                    const SizedBox(height: 10),
                    _hint('点击助手消息下方的反馈按钮也可以直接为那条消息提交反馈。'),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _header() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(0, 4, 0, 10),
      child: Row(
        children: [
          const Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '反馈',
                  style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
                ),
                SizedBox(height: 3),
                Text(
                  '消息与会话反馈 · 不会进入模型上下文',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: DshColors.textMuted,
                    fontSize: 11,
                    height: 1.35,
                  ),
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: '关闭',
            onPressed: () => Navigator.of(context).maybePop(),
            icon: const Icon(Icons.close, size: 20),
          ),
        ],
      ),
    );
  }

  Widget? _actionBanner() {
    final error = _state.feedbackActionError;
    final notice = _state.feedbackNotice;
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
            onPressed: widget.bridge.clearFeedbackNotice,
            icon: Icon(Icons.close, size: 16, color: tone),
          ),
        ],
      ),
    );
  }

  Widget _hint(String text) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Text(
        text,
        style: const TextStyle(
          color: DshColors.textMuted,
          fontSize: 11,
          height: 1.35,
        ),
      ),
    );
  }

  Widget _sectionTitle(String title, {Widget? trailing}) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        children: [
          Expanded(
            child: Text(
              title,
              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
            ),
          ),
          ?trailing,
        ],
      ),
    );
  }

  Widget _sessionCard(bool busy) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: DshColors.surfaceHigh.withValues(alpha: 0.55),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: DshColors.outline.withValues(alpha: 0.35)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _sectionTitle('会话反馈'),
          _hint('记录一次会话级意见，仅写入会话日志。可只选分类，或留空表示请求复核。'),
          InputDecorator(
            decoration: const InputDecoration(labelText: '分类（可选）'),
            child: DropdownButtonHideUnderline(
              child: DropdownButton<String>(
                value: _category ?? '',
                isExpanded: true,
                items: [
                  const DropdownMenuItem<String>(value: '', child: Text('不分类')),
                  for (final value in _feedbackCategories)
                    DropdownMenuItem<String>(
                      value: value,
                      child: Text(_categoryLabel(value)),
                    ),
                ],
                onChanged: _state.isAdmin
                    ? (value) => setState(() {
                        _category = value == null || value.isEmpty
                            ? null
                            : value;
                      })
                    : null,
              ),
            ),
          ),
          const SizedBox(height: 6),
          TextField(
            controller: _sessionText,
            enabled: _state.isAdmin,
            minLines: 2,
            maxLines: 4,
            maxLength: 4096,
            decoration: const InputDecoration(
              labelText: '备注（可选）',
              hintText: '描述你遇到的问题或建议',
            ),
          ),
          if (_state.isAdmin)
            Align(
              alignment: Alignment.centerRight,
              child: FilledButton(
                onPressed: busy ? null : _submitSessionFeedback,
                child: const Text('记录会话反馈'),
              ),
            ),
        ],
      ),
    );
  }

  Widget _focusCard(bool busy) {
    final id = _focusMessageId!;
    final existing = _findItem(id);
    final preview = _focusPreview;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: DshColors.primary.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: DshColors.primary.withValues(alpha: 0.28)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _sectionTitle(
            '消息反馈 · ${_shortId(id)}',
            trailing: IconButton(
              tooltip: '关闭消息反馈',
              visualDensity: VisualDensity.compact,
              onPressed: () => setState(() {
                _focusMessageId = null;
                _focusPreview = null;
                _rating = null;
                _focusPrefilled = false;
                _note.clear();
              }),
              icon: const Icon(Icons.close, size: 16),
            ),
          ),
          if (preview != null && preview.trim().isNotEmpty) ...[
            Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(
                color: DshColors.sunken.withValues(alpha: 0.45),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Text(
                preview.trim(),
                maxLines: 3,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 11.5, height: 1.35),
              ),
            ),
          ],
          Wrap(
            spacing: 8,
            children: [
              ChoiceChip(
                label: const Text('有帮助'),
                selected: _rating == 'positive',
                onSelected: _state.isAdmin
                    ? (selected) =>
                          setState(() => _rating = selected ? 'positive' : null)
                    : null,
              ),
              ChoiceChip(
                label: const Text('待改进'),
                selected: _rating == 'negative',
                onSelected: _state.isAdmin
                    ? (selected) =>
                          setState(() => _rating = selected ? 'negative' : null)
                    : null,
              ),
            ],
          ),
          const SizedBox(height: 6),
          TextField(
            controller: _note,
            enabled: _state.isAdmin,
            minLines: 1,
            maxLines: 3,
            maxLength: 4096,
            decoration: const InputDecoration(
              labelText: '补充说明（可选）',
              hintText: '说明这条回复哪里好或哪里需要改进',
            ),
          ),
          if (_state.isAdmin)
            Row(
              children: [
                Expanded(
                  child: FilledButton(
                    onPressed: busy || _rating == null ? null : _submitFocus,
                    child: Text(existing == null ? '提交消息反馈' : '更新消息反馈'),
                  ),
                ),
                if (existing != null) ...[
                  const SizedBox(width: 8),
                  OutlinedButton(
                    onPressed: busy ? null : _deleteFocus,
                    child: const Text('移除'),
                  ),
                ],
              ],
            ),
        ],
      ),
    );
  }

  Widget _messagesSection(bool busy) {
    final loading = _state.feedbackLoading;
    final items = _state.feedbackItems;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _sectionTitle(
          '已记录的消息反馈',
          trailing: IconButton(
            tooltip: '刷新消息反馈',
            visualDensity: VisualDensity.compact,
            onPressed: loading
                ? null
                : () => widget.bridge.loadMessageFeedback(widget.sessionId),
            icon: const Icon(Icons.refresh, size: 18),
          ),
        ),
        if (loading && items.isEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 20),
            child: Center(child: CircularProgressIndicator()),
          )
        else if (_state.feedbackUnavailable)
          _message(
            '这台电脑没有提供消息反馈服务。',
            actionLabel: '重试',
            onAction: () => widget.bridge.loadMessageFeedback(widget.sessionId),
          )
        else if (_state.feedbackError != null && items.isEmpty)
          _message(
            _state.feedbackError!,
            actionLabel: '重试',
            onAction: () => widget.bridge.loadMessageFeedback(widget.sessionId),
          )
        else if (items.isEmpty)
          _message(
            '这个会话还没有消息反馈。',
            actionLabel: '刷新',
            onAction: () => widget.bridge.loadMessageFeedback(widget.sessionId),
          )
        else
          for (final item in items) ...[
            _MessageFeedbackTile(
              item: item,
              selected: item.messageId == _focusMessageId,
              onTap: () => _selectFocus(item),
            ),
            const SizedBox(height: 8),
          ],
      ],
    );
  }

  Widget _message(String text, {String? actionLabel, VoidCallback? onAction}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 16),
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
}

class _MessageFeedbackTile extends StatelessWidget {
  const _MessageFeedbackTile({
    required this.item,
    required this.selected,
    required this.onTap,
  });

  final DshMessageFeedbackItem item;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tone = item.positive ? DshColors.success : DshColors.warning;
    return Material(
      color: selected
          ? DshColors.primary.withValues(alpha: 0.12)
          : DshColors.surfaceHigh.withValues(alpha: 0.45),
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(10, 9, 10, 9),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(
                item.positive
                    ? Icons.thumb_up_alt_outlined
                    : Icons.thumb_down_alt_outlined,
                size: 16,
                color: tone,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Text(
                          item.positive ? '有帮助' : '待改进',
                          style: TextStyle(
                            color: tone,
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            _shortId(item.messageId),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 10.5,
                            ),
                          ),
                        ),
                      ],
                    ),
                    if (item.note != null && item.note!.isNotEmpty) ...[
                      const SizedBox(height: 3),
                      Text(
                        item.note!,
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12, height: 1.35),
                      ),
                    ],
                  ],
                ),
              ),
              const Icon(
                Icons.chevron_right,
                size: 16,
                color: DshColors.textMuted,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
