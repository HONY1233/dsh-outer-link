import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import '../bridge.dart';
import '../glass.dart';
import '../models.dart';
import '../streaming_markdown.dart';
import '../theme.dart';
import '../widgets.dart';

class ConversationScreen extends StatefulWidget {
  const ConversationScreen({
    super.key,
    required this.bridge,
    required this.state,
  });

  final DshBridge bridge;
  final DshAppState state;

  @override
  State<ConversationScreen> createState() => _ConversationScreenState();
}

class _ConversationScreenState extends State<ConversationScreen> {
  final _input = TextEditingController();
  final _scroll = ScrollController();

  /// Follow new content only while the reader is already near the bottom.
  bool _stickToBottom = true;

  /// Attachment bytes arrive as one-off pushes, not in the full state payload.
  late Map<String, String> _images;
  StreamSubscription<Map<String, String>>? _imageSub;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_onScroll);
    _images = {...widget.state.attachmentImages};
    _imageSub = widget.bridge.attachmentImages.listen((batch) {
      if (!mounted) return;
      setState(() => _images = {..._images, ...batch});
    });
  }

  @override
  void didUpdateWidget(covariant ConversationScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    final before = oldWidget.state.conversation;
    final after = widget.state.conversation;
    final changed =
        after != null &&
        (before?.items.length != after.items.length ||
            before?.draftText != after.draftText ||
            before?.outgoing.length != after.outgoing.length ||
            before?.pending.length != after.pending.length);
    if (changed && _stickToBottom) _scrollToBottom();
  }

  @override
  void dispose() {
    _imageSub?.cancel();
    _scroll.removeListener(_onScroll);
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _onScroll() {
    if (!_scroll.hasClients) return;
    final position = _scroll.position;
    final stick = position.maxScrollExtent - position.pixels < 80;
    if (stick != _stickToBottom) {
      setState(() => _stickToBottom = stick);
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scroll.hasClients) return;
      _scroll.animateTo(
        _scroll.position.maxScrollExtent,
        duration: DshMotion.scroll,
        curve: Curves.easeOutCubic,
      );
    });
  }

  Future<void> _send() async {
    final text = _input.text.trim();
    final conversation = widget.state.conversation;
    final hasDraft =
        (conversation?.draftImages.isNotEmpty ?? false) ||
        (conversation?.draftFiles.isNotEmpty ?? false);
    if (text.isEmpty && !hasDraft) return;
    var mode = 'auto';
    if (conversation?.running == true) {
      final picked = await showDshSheet<String>(
        context: context,
        showDragHandle: true,
        builder: (sheetContext) => SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const ListTile(
                title: Text(
                  '会话正在运行',
                  style: TextStyle(fontWeight: FontWeight.w600),
                ),
                subtitle: Text('选择这条消息怎么处理'),
              ),
              ListTile(
                leading: const Icon(Icons.queue),
                title: const Text('排队发送'),
                subtitle: const Text('等当前回合结束后再处理'),
                onTap: () => Navigator.of(sheetContext).pop('queue'),
              ),
              ListTile(
                leading: const Icon(Icons.bolt),
                title: const Text('打断并引导'),
                subtitle: const Text('立即打断当前回合，把这条作为引导'),
                onTap: () => Navigator.of(sheetContext).pop('steer'),
              ),
              const SizedBox(height: 8),
            ],
          ),
        ),
      );
      if (picked == null) return;
      mode = picked;
    }
    _input.clear();
    try {
      await widget.bridge.send(text, mode: mode);
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  Future<void> _pickAttachment() async {
    try {
      await widget.bridge.pickAttachment();
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  Future<void> _openLink(String url) async {
    try {
      await widget.bridge.openUrl(url);
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  Future<void> _rename() async {
    final conversation = widget.state.conversation;
    if (conversation == null) return;
    final title = await showDshDialog<String>(
      context: context,
      builder: (_) => SessionRenameDialog(initial: conversation.displayTitle),
    );
    final trimmed = title?.trim() ?? '';
    if (trimmed.isNotEmpty) {
      await widget.bridge.renameSession(conversation.sessionId, trimmed);
    }
  }

  Future<void> _openStats() async {
    await widget.bridge.loadStats();
    if (!mounted) return;
    await showDshSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => StatsSheet(bridge: widget.bridge),
    );
  }

  Future<void> _openTerminal() async {
    if (!widget.state.isAdmin) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('终端需要管理员权限：请让电脑端把本设备设为 admin。')),
      );
      return;
    }
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        fullscreenDialog: true,
        builder: (_) => TerminalScreen(bridge: widget.bridge),
      ),
    );
  }

  Future<void> _openModelPicker() async {
    await widget.bridge.loadModels();
    if (!mounted) return;
    final snapshot = await widget.bridge.snapshot();
    final conversation = snapshot.conversation;
    if (conversation == null || !mounted) return;
    final current = conversation.modelCurrent;
    final selected = await showDshSheet<(String, DshModel)>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.of(context).size.height * 0.7,
          ),
          child: conversation.modelsLoading && conversation.models.isEmpty
              ? const SizedBox(
                  height: 160,
                  child: Center(child: CircularProgressIndicator()),
                )
              : ListView(
                  shrinkWrap: true,
                  padding: const EdgeInsets.only(bottom: 24),
                  children: [
                    const Padding(
                      padding: EdgeInsets.fromLTRB(20, 4, 20, 8),
                      child: Text(
                        '选择模型',
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    if (conversation.models.isEmpty)
                      Padding(
                        padding: const EdgeInsets.all(20),
                        child: Text(
                          conversation.modelsError ?? '没有可用的模型目录',
                          style: const TextStyle(
                            color: DshColors.textMuted,
                            fontSize: 13,
                          ),
                        ),
                      ),
                    for (final group in conversation.models) ...[
                      Padding(
                        padding: const EdgeInsets.fromLTRB(20, 12, 20, 4),
                        child: Text(
                          group.name,
                          style: const TextStyle(
                            color: DshColors.textMuted,
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      for (final model in group.models)
                        ListTile(
                          title: Text(model.name),
                          subtitle: model.description == null
                              ? null
                              : Text(
                                  model.description!,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                ),
                          trailing:
                              current?.provider == group.id &&
                                  current?.model == model.id
                              ? const Icon(
                                  Icons.check,
                                  color: DshColors.primary,
                                )
                              : null,
                          onTap: () =>
                              Navigator.of(context).pop((group.id, model)),
                        ),
                    ],
                  ],
                ),
        ),
      ),
    );
    if (selected == null || !mounted) return;
    final (provider, model) = selected;

    var effort = model.reasoning?.defaultEffort;
    final efforts = model.reasoning?.efforts ?? const <DshModelEffort>[];
    if (efforts.isNotEmpty) {
      final picked = await showDshSheet<String>(
        context: context,
        showDragHandle: true,
        builder: (context) => SafeArea(
          child: ListView(
            shrinkWrap: true,
            children: [
              const Padding(
                padding: EdgeInsets.fromLTRB(20, 4, 20, 8),
                child: Text(
                  '推理档位',
                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                ),
              ),
              for (final option in efforts)
                ListTile(
                  title: Text(option.name),
                  subtitle: option.description == null
                      ? null
                      : Text(option.description!),
                  trailing: option.id == effort
                      ? const Icon(Icons.check, color: DshColors.primary)
                      : null,
                  onTap: () => Navigator.of(context).pop(option.id),
                ),
              if (efforts.isNotEmpty)
                ListTile(
                  title: const Text('跟随默认'),
                  onTap: () => Navigator.of(context).pop(''),
                ),
            ],
          ),
        ),
      );
      if (picked == null) return;
      effort = picked.isEmpty ? null : picked;
    }

    await widget.bridge.selectModel(
      provider,
      model.id,
      reasoningEffort: effort,
    );
  }

  @override
  Widget build(BuildContext context) {
    final conversation = widget.state.conversation;
    if (conversation == null) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }

    final entries = _entries(conversation);

    return PopScope(
      // System back returns to the session list instead of finishing the app;
      // closing the session is what clears the repository conversation state.
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) widget.bridge.closeSession();
      },
      child: DshBackdrop(
        child: Scaffold(
          backgroundColor: Colors.transparent,
          appBar: DshGlassAppBar(
            leading: IconButton(
              onPressed: widget.bridge.closeSession,
              tooltip: '返回会话列表',
              icon: const Icon(Icons.arrow_back),
            ),
            titleSpacing: 0,
            title: InkWell(
              onTap: _rename,
              borderRadius: BorderRadius.circular(6),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 2),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      conversation.displayTitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                        height: 1.25,
                      ),
                    ),
                    const SizedBox(height: 3),
                    StatusDot(
                      online: conversation.connected,
                      color: conversation.connected
                          ? (conversation.running
                                ? DshColors.success
                                : DshColors.primary)
                          : DshColors.warning,
                      label: conversation.connected
                          ? (conversation.running ? '运行中' : '已连接')
                          : '重连中',
                    ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton.icon(
                onPressed: _openModelPicker,
                icon: const Icon(Icons.memory, size: 18),
                label: Text(
                  conversation.modelCurrent?.model ?? '模型',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12),
                ),
              ),
              const SizedBox(width: 4),
              PopupMenuButton<String>(
                tooltip: '更多',
                onSelected: (value) {
                  if (value == 'stats') _openStats();
                  if (value == 'terminal') _openTerminal();
                },
                itemBuilder: (_) => const [
                  PopupMenuItem(
                    value: 'stats',
                    child: ListTile(
                      leading: Icon(Icons.insights),
                      title: Text('会话统计'),
                      contentPadding: EdgeInsets.zero,
                    ),
                  ),
                  PopupMenuItem(
                    value: 'terminal',
                    child: ListTile(
                      leading: Icon(Icons.terminal),
                      title: Text('终端'),
                      contentPadding: EdgeInsets.zero,
                    ),
                  ),
                ],
              ),
            ],
          ),
          body: Column(
            children: [
              if (!conversation.connected)
                const _ReconnectBar()
              else if (conversation.error != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                  child: ErrorBanner(conversation.error),
                )
              else if (conversation.modelsError != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                  child: ErrorBanner(conversation.modelsError),
                ),
              Expanded(
                child: conversation.loading && conversation.items.isEmpty
                    ? const Center(child: CircularProgressIndicator())
                    : Stack(
                        children: [
                          ListView.builder(
                            controller: _scroll,
                            keyboardDismissBehavior:
                                ScrollViewKeyboardDismissBehavior.onDrag,
                            padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                            itemCount: entries.length,
                            itemBuilder: (_, index) => entries[index],
                          ),
                          if (!_stickToBottom)
                            Positioned(
                              right: 16,
                              bottom: 12,
                              child: _JumpToBottom(
                                onTap: () {
                                  setState(() => _stickToBottom = true);
                                  _scrollToBottom();
                                },
                              ),
                            ),
                        ],
                      ),
              ),
              _Composer(
                controller: _input,
                running: conversation.running,
                connected: conversation.connected,
                onSend: _send,
                onCancel: widget.bridge.cancel,
                onAttach: _pickAttachment,
                draftImages: conversation.draftImages,
                draftFiles: conversation.draftFiles,
                uploading: conversation.uploading,
                uploadError: conversation.uploadError,
                onRemoveImage: widget.bridge.removeDraftImage,
                onRemoveFile: widget.bridge.removeDraftFile,
                onClearUploadError: widget.bridge.clearUploadError,
              ),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _entries(DshConversation conversation) {
    final entries = <Widget>[
      if (conversation.hasMore)
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: Center(
            child: TextButton(
              onPressed: conversation.loadingOlder
                  ? null
                  : widget.bridge.loadOlder,
              child: Text(conversation.loadingOlder ? '加载中…' : '加载更早的消息'),
            ),
          ),
        ),
    ];

    var turn = <Widget>[];
    void flushTurn() {
      if (turn.isEmpty) return;
      entries.add(
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: conversation.running
              ? DshEnterMotion(
                  duration: DshMotion.turn,
                  offsetY: 4,
                  child: DshTurn(parts: turn, active: true),
                )
              : DshTurn(parts: turn, active: false),
        ),
      );
      turn = <Widget>[];
    }

    Widget itemView(Map<String, dynamic> item) => _ItemView(
      item: item,
      onOpenLink: _openLink,
      images: _images,
      onLoadAttachment: (attachment) =>
          widget.bridge.loadAttachment(attachment),
    );

    int? lastDay;
    for (final item in conversation.items) {
      final time = item['time'] as int? ?? 0;
      if (time > 0) {
        final day = DateTime.fromMillisecondsSinceEpoch(time);
        final key = day.year * 10000 + day.month * 100 + day.day;
        if (lastDay != null && lastDay != key) {
          flushTurn();
          entries.add(_DayDivider(label: _dayLabel(day)));
        }
        lastDay = key;
      }
      // A user message is its own turn; everything else belongs to the
      // assistant's current turn so text, tools and context share one rail.
      if (item['kind'] == 'message' && item['role'] == 'user') {
        flushTurn();
        entries.add(
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: itemView(item),
          ),
        );
      } else {
        turn.add(itemView(item));
      }
    }

    for (final message in conversation.outgoing) {
      flushTurn();
      entries.add(
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: DshEnterMotion(
            child: _MessageBubble(
              role: 'user',
              text: message['text'] as String? ?? '',
              pending: true,
              onOpenLink: _openLink,
              attachments: _attachmentsOf(message),
              images: _images,
              onLoadAttachment: (attachment) =>
                  widget.bridge.loadAttachment(attachment),
            ),
          ),
        ),
      );
    }

    if (conversation.draftText.isNotEmpty ||
        conversation.draftReasoning.isNotEmpty) {
      turn.add(
        _MessageBubble(
          role: 'assistant',
          text: conversation.draftText,
          reasoning: conversation.draftReasoning,
          streaming: true,
          onOpenLink: _openLink,
        ),
      );
    }
    flushTurn();

    for (final pending in conversation.pending) {
      entries.add(
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: DshEnterMotion(
            scaleFrom: 0.98,
            child: pending['kind'] == 'approval'
                ? _ApprovalCard(pending: pending, bridge: widget.bridge)
                : _QuestionCard(
                    key: ValueKey(pending['rpcId']),
                    pending: pending,
                    bridge: widget.bridge,
                  ),
          ),
        ),
      );
    }

    return entries;
  }
}

String _dayLabel(DateTime day) {
  final now = DateTime.now();
  final today = DateTime(now.year, now.month, now.day);
  final target = DateTime(day.year, day.month, day.day);
  final diff = today.difference(target).inDays;
  if (diff == 0) return '今天';
  if (diff == 1) return '昨天';
  String two(int value) => value.toString().padLeft(2, '0');
  return '${day.year}-${two(day.month)}-${two(day.day)}';
}

class _ReconnectBar extends StatelessWidget {
  const _ReconnectBar();

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
      child: DshGlass(
        radius: DshRadius.input,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        color: DshColors.warning.withValues(alpha: 0.08),
        borderColor: DshColors.warning.withValues(alpha: 0.3),
        child: const Row(
          children: [
            SizedBox(
              width: 12,
              height: 12,
              child: CircularProgressIndicator(
                strokeWidth: 1.6,
                color: DshColors.warning,
              ),
            ),
            SizedBox(width: 8),
            Text(
              '正在重连…',
              style: TextStyle(
                color: DshColors.warning,
                fontSize: 12,
                height: 1.3,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _DayDivider extends StatelessWidget {
  const _DayDivider({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 4, 4, 14),
      child: Row(
        children: [
          const Expanded(child: Divider()),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10),
            child: Text(
              label,
              style: const TextStyle(color: DshColors.textMuted, fontSize: 11),
            ),
          ),
          const Expanded(child: Divider()),
        ],
      ),
    );
  }
}

class _JumpToBottom extends StatelessWidget {
  const _JumpToBottom({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return DshGlass(
      level: DshGlassLevel.g1,
      radius: DshRadius.pill,
      blurSigma: 8,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          customBorder: const StadiumBorder(),
          child: const Padding(
            padding: EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  Icons.arrow_downward,
                  size: 14,
                  color: DshColors.textMuted,
                ),
                SizedBox(width: 4),
                Text(
                  '回到底部',
                  style: TextStyle(color: DshColors.textMuted, fontSize: 11),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _ItemView extends StatelessWidget {
  const _ItemView({
    required this.item,
    required this.onOpenLink,
    this.images = const {},
    this.onLoadAttachment,
  });

  final Map<String, dynamic> item;
  final ValueChanged<String> onOpenLink;
  final Map<String, String> images;
  final ValueChanged<Map<String, dynamic>>? onLoadAttachment;

  @override
  Widget build(BuildContext context) {
    switch (item['kind']) {
      case 'tool':
        return _ToolCard(item: item);
      case 'context':
        return _ContextCard(item: item);
      default:
        return _MessageBubble(
          role: item['role'] as String? ?? 'assistant',
          text: item['text'] as String? ?? '',
          reasoning: item['reasoning'] as String?,
          onOpenLink: onOpenLink,
          attachments: _attachmentsOf(item),
          images: images,
          onLoadAttachment: onLoadAttachment,
        );
    }
  }
}

/// Read the durable attachment rows a user message carries.
List<Map<String, dynamic>> _attachmentsOf(Map<String, dynamic> message) {
  final raw = message['attachments'];
  if (raw is! List) return const [];
  return raw
      .whereType<Map>()
      .map((entry) => entry.cast<String, dynamic>())
      .toList();
}

class _MessageBubble extends StatelessWidget {
  const _MessageBubble({
    required this.role,
    required this.text,
    this.reasoning,
    this.pending = false,
    this.streaming = false,
    this.onOpenLink,
    this.attachments = const [],
    this.images = const {},
    this.onLoadAttachment,
  });

  final String role;
  final String text;
  final String? reasoning;
  final bool pending;
  final bool streaming;
  final ValueChanged<String>? onOpenLink;
  final List<Map<String, dynamic>> attachments;
  final Map<String, String> images;
  final ValueChanged<Map<String, dynamic>>? onLoadAttachment;

  @override
  Widget build(BuildContext context) {
    final hasReasoning = reasoning != null && reasoning!.trim().isNotEmpty;
    if (text.isEmpty && !hasReasoning && attachments.isEmpty) {
      return const SizedBox.shrink();
    }
    final user = role == 'user';

    if (user) {
      return Align(
        alignment: Alignment.centerRight,
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxWidth: MediaQuery.sizeOf(context).width * 0.82,
          ),
          child: DshGlass(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
            color: DshColors.primary.withValues(alpha: 0.14),
            borderColor: DshColors.primary.withValues(alpha: 0.28),
            borderRadius: const BorderRadius.only(
              topLeft: Radius.circular(16),
              topRight: Radius.circular(16),
              bottomLeft: Radius.circular(16),
              bottomRight: Radius.circular(4),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (attachments.isNotEmpty) ...[
                  _AttachmentStrip(
                    attachments: attachments,
                    images: images,
                    onLoad: onLoadAttachment,
                  ),
                  if (text.isNotEmpty) const SizedBox(height: 6),
                ],
                if (text.isNotEmpty)
                  SelectableText(
                    text,
                    style: const TextStyle(fontSize: 15, height: 1.55),
                  ),
                if (pending) ...[
                  const SizedBox(height: 4),
                  Text(
                    '发送中…',
                    style: TextStyle(
                      color: DshColors.textMuted.withValues(alpha: 0.9),
                      fontSize: 10,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      );
    }

    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: 26,
          height: 26,
          margin: const EdgeInsets.only(top: 2),
          decoration: BoxDecoration(
            color: DshColors.primary.withValues(alpha: 0.10),
            shape: BoxShape.circle,
            border: Border.all(
              color: DshColors.primary.withValues(alpha: 0.22),
            ),
          ),
          child: const Icon(
            Icons.auto_awesome,
            size: 14,
            color: DshColors.primary,
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (hasReasoning) ...[
                _ReasoningBlock(text: reasoning!, streaming: streaming),
                if (text.isNotEmpty) const SizedBox(height: 8),
              ],
              if (text.isNotEmpty)
                DshStreamingMarkdown(
                  text,
                  streaming: streaming,
                  onOpenLink: onOpenLink,
                  baseStyle: const TextStyle(
                    fontSize: 15,
                    height: 1.6,
                    color: DshColors.text,
                  ),
                ),
              if (streaming) const _StreamingCaret(),
            ],
          ),
        ),
      ],
    );
  }
}

class _AttachmentStrip extends StatelessWidget {
  const _AttachmentStrip({
    required this.attachments,
    required this.images,
    this.onLoad,
  });

  final List<Map<String, dynamic>> attachments;
  final Map<String, String> images;
  final ValueChanged<Map<String, dynamic>>? onLoad;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final attachment in attachments) ...[
          if (attachment['type'] == 'image')
            _image(context, attachment)
          else
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.insert_drive_file_outlined, size: 14),
                const SizedBox(width: 4),
                Flexible(
                  child: Text(
                    attachment['name'] as String? ?? '附件',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 12),
                  ),
                ),
              ],
            ),
          const SizedBox(height: 4),
        ],
      ],
    );
  }

  Widget _image(BuildContext context, Map<String, dynamic> attachment) {
    final id = attachment['attachmentId'] as String? ?? '';
    final base64 = images[id];
    if (base64 != null && base64.isNotEmpty) {
      final bytes = base64Decode(base64);
      return ClipRRect(
        borderRadius: BorderRadius.circular(10),
        child: Image.memory(
          bytes,
          fit: BoxFit.contain,
          width: 220,
          errorBuilder: (_, _, _) => const Text('图片无法解码'),
        ),
      );
    }
    return InkWell(
      onTap: onLoad == null ? null : () => onLoad!(attachment),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.image_outlined, size: 14),
          const SizedBox(width: 4),
          Text(
            attachment['name'] as String? ?? '图片（点击加载）',
            style: const TextStyle(fontSize: 12),
          ),
        ],
      ),
    );
  }
}

class _ReasoningBlock extends StatefulWidget {
  const _ReasoningBlock({required this.text, this.streaming = false});

  final String text;
  final bool streaming;

  @override
  State<_ReasoningBlock> createState() => _ReasoningBlockState();
}

class _ReasoningBlockState extends State<_ReasoningBlock> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final length = widget.text.runes.length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        InkWell(
          onTap: () => setState(() => _open = !_open),
          borderRadius: BorderRadius.circular(DshRadius.inner),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Row(
              children: [
                const Icon(
                  Icons.psychology_outlined,
                  size: 14,
                  color: DshColors.textMuted,
                ),
                const SizedBox(width: 5),
                Text(
                  '推理 · $length 字',
                  style: const TextStyle(
                    color: DshColors.textMuted,
                    fontSize: 11,
                  ),
                ),
                const SizedBox(width: 4),
                Icon(
                  _open ? Icons.expand_less : Icons.expand_more,
                  size: 14,
                  color: DshColors.textMuted,
                ),
              ],
            ),
          ),
        ),
        if (_open)
          Container(
            width: double.infinity,
            margin: const EdgeInsets.only(top: 4),
            child: DshGlass(
              level: DshGlassLevel.g3,
              radius: DshRadius.inner,
              padding: const EdgeInsets.all(10),
              color: DshColors.surface,
              borderColor: DshColors.outline,
              child: SelectableText(
                widget.text,
                style: const TextStyle(
                  color: DshColors.textMuted,
                  fontSize: 12,
                  height: 1.5,
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _StreamingCaret extends StatefulWidget {
  const _StreamingCaret();

  @override
  State<_StreamingCaret> createState() => _StreamingCaretState();
}

class _StreamingCaretState extends State<_StreamingCaret>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(vsync: this, duration: DshMotion.caret);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final reduce = MediaQuery.disableAnimationsOf(context);
    if (reduce && _controller.isAnimating) {
      _controller.stop();
      _controller.value = 1;
    } else if (!reduce && !_controller.isAnimating) {
      _controller.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return FadeTransition(
      opacity: Tween<double>(begin: 0.2, end: 1).animate(_controller),
      child: const Text(
        '▍',
        style: TextStyle(color: DshColors.primary, fontSize: 15, height: 1.1),
      ),
    );
  }
}

class _ToolCard extends StatelessWidget {
  const _ToolCard({required this.item});

  final Map<String, dynamic> item;

  @override
  Widget build(BuildContext context) {
    final status = item['status'] as String? ?? 'running';
    final output = item['output'] as String? ?? '';
    final summary = item['summary'] as String? ?? '';
    final args = item['argumentsJson'] as String? ?? '';
    final name = item['name'] as String? ?? 'tool';
    final title = item['title'] as String? ?? name;
    final meta = item['meta'];
    final kind = meta is Map ? meta['kind'] as String? : null;
    final truncated = meta is Map && meta['truncated'] == true;
    final path = meta is Map ? meta['path'] as String? : null;
    final additions = meta is Map ? meta['additions'] : null;
    final deletions = meta is Map ? meta['deletions'] : null;
    final exitCode = meta is Map ? meta['exitCode'] : null;
    final hasCounts = additions != null || deletions != null;

    return DshGlass(
      radius: 14,
      color: DshColors.surface,
      child: ExpansionTile(
        tilePadding: const EdgeInsets.fromLTRB(12, 4, 12, 4),
        childrenPadding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
        leading: Container(
          width: 30,
          height: 30,
          decoration: BoxDecoration(
            color: DshColors.surfaceHigh,
            borderRadius: BorderRadius.circular(DshRadius.inner),
          ),
          child: Icon(
            _toolIcon(kind, name),
            size: 16,
            color: _toolColor(kind, status),
          ),
        ),
        title: Text(
          title,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500),
        ),
        subtitle: Padding(
          padding: const EdgeInsets.only(top: 4),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  DshStatusPill(
                    label: _statusLabel(status),
                    color: _statusColor(status),
                  ),
                  if (summary.trim().isNotEmpty) ...[
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        summary,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: DshColors.textMuted,
                          fontSize: 11,
                        ),
                      ),
                    ),
                  ] else
                    Expanded(
                      child: Text(
                        _toolDetail(kind, name, output, path),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: DshColors.textMuted,
                          fontSize: 11,
                        ),
                      ),
                    ),
                ],
              ),
              if (kind != null ||
                  exitCode != null ||
                  hasCounts ||
                  (path != null && path.trim().isNotEmpty)) ...[
                const SizedBox(height: 5),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (kind != null) _MetaTag(kind),
                    if (exitCode != null)
                      _MetaTag(
                        'exit $exitCode',
                        color: exitCode == 0 ? null : DshColors.danger,
                      ),
                    if (hasCounts) ...[
                      _MetaTag('+${additions ?? 0}', color: DshColors.success),
                      _MetaTag('−${deletions ?? 0}', color: DshColors.danger),
                    ],
                    if (path != null &&
                        path.trim().isNotEmpty &&
                        kind != 'read' &&
                        kind != 'image')
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 220),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.description_outlined,
                              size: 11,
                              color: DshColors.textMuted,
                            ),
                            const SizedBox(width: 3),
                            Flexible(
                              child: Text(
                                path,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  color: DshColors.textMuted,
                                  fontSize: 10,
                                ),
                              ),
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
        children: [
          _ToolBody(
            kind: kind,
            title: title,
            summary: summary,
            output: output,
            truncated: truncated,
            status: status,
            path: path,
          ),
          if (args.trim().isNotEmpty && args != '{}') ...[
            const SizedBox(height: 8),
            _CodeBlock(text: _prettyJson(args)),
          ],
        ],
      ),
    );
  }

  String _prettyJson(String raw) {
    try {
      return JsonEncoder.withIndent('  ').convert(jsonDecode(raw));
    } catch (_) {
      return raw;
    }
  }
}

/// Renders a tool result by `meta.kind`. Every branch is intentionally light:
/// the card header already carries status, title and meta tags; this is the
/// expanded body only.
class _ToolBody extends StatelessWidget {
  const _ToolBody({
    required this.kind,
    required this.title,
    required this.summary,
    required this.output,
    required this.truncated,
    required this.status,
    this.path,
  });

  final String? kind;
  final String title;
  final String summary;
  final String output;
  final bool truncated;
  final String status;
  final String? path;

  @override
  Widget build(BuildContext context) {
    final empty = output.trim().isEmpty;
    switch (kind) {
      case 'terminal':
        return _TerminalBody(
          title: title,
          output: output,
          truncated: truncated,
          failed: status == 'error' || status == 'failed',
        );
      case 'diff':
        return empty
            ? const _EmptyToolBody()
            : _RichCodeBlock(spans: _diffSpans(output), truncated: truncated);
      case 'read':
        return _ReadBody(
          path: path ?? title,
          output: output,
          truncated: truncated,
        );
      case 'search':
        return empty ? const _EmptyToolBody() : _SearchBody(output: output);
      case 'web':
        return _WebBody(
          title: title,
          summary: summary,
          output: output,
          truncated: truncated,
        );
      case 'image':
        return _ImageBody(
          title: title,
          path: path,
          output: output,
          truncated: truncated,
        );
      default:
        return empty
            ? const _EmptyToolBody()
            : _CodeBlock(text: output, truncated: truncated);
    }
  }
}

class _EmptyToolBody extends StatelessWidget {
  const _EmptyToolBody();

  @override
  Widget build(BuildContext context) => const Align(
    alignment: Alignment.centerLeft,
    child: Text(
      '暂无输出',
      style: TextStyle(color: DshColors.textMuted, fontSize: 12),
    ),
  );
}

class _TerminalBody extends StatelessWidget {
  const _TerminalBody({
    required this.title,
    required this.output,
    required this.truncated,
    required this.failed,
  });

  final String title;
  final String output;
  final bool truncated;
  final bool failed;

  @override
  Widget build(BuildContext context) {
    final spans = <InlineSpan>[];
    if (output.trim().isEmpty) {
      spans.add(
        TextSpan(
          text: failed ? '命令没有输出（执行失败）' : '命令没有输出',
          style: const TextStyle(color: DshColors.textMuted),
        ),
      );
    } else {
      final lines = output.split('\n');
      for (var i = 0; i < lines.length; i++) {
        final line = lines[i];
        final error = failed || _looksLikeError(line);
        spans.add(
          TextSpan(
            text: i == lines.length - 1 ? line : '$line\n',
            style: TextStyle(color: error ? DshColors.danger : DshColors.text),
          ),
        );
      }
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (title.trim().isNotEmpty) ...[
          SelectableText(
            '\$ $title',
            style: const TextStyle(
              fontFamily: 'monospace',
              fontSize: 11,
              color: DshColors.textMuted,
            ),
          ),
          const SizedBox(height: 6),
        ],
        _RichCodeBlock(spans: spans, truncated: truncated),
      ],
    );
  }
}

class _ReadBody extends StatelessWidget {
  const _ReadBody({
    required this.path,
    required this.output,
    required this.truncated,
  });

  final String path;
  final String output;
  final bool truncated;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (path.trim().isNotEmpty) ...[
          Row(
            children: [
              const Icon(
                Icons.description_outlined,
                size: 13,
                color: DshColors.textMuted,
              ),
              const SizedBox(width: 4),
              Expanded(
                child: Text(
                  path,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontFamily: 'monospace',
                    fontSize: 12,
                    color: DshColors.textMuted,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
        ],
        _CodeBlock(text: output, truncated: truncated),
      ],
    );
  }
}

class _SearchBody extends StatelessWidget {
  const _SearchBody({required this.output});

  final String output;

  @override
  Widget build(BuildContext context) {
    final lines = output
        .split('\n')
        .where((line) => line.trim().isNotEmpty)
        .toList();
    final shown = lines.take(20).toList();
    final spans = <InlineSpan>[];
    final pattern = RegExp(r'^(.+?):(\d+):(.*)$');
    for (final line in shown) {
      final match = pattern.firstMatch(line);
      if (match == null) {
        spans.add(
          TextSpan(
            text: '$line\n',
            style: const TextStyle(color: DshColors.textMuted),
          ),
        );
        continue;
      }
      spans.add(
        TextSpan(
          children: [
            TextSpan(
              text: '${match.group(1)}:${match.group(2)}',
              style: const TextStyle(color: DshColors.primary),
            ),
            TextSpan(
              text: '${match.group(3)}\n',
              style: const TextStyle(color: DshColors.text),
            ),
          ],
        ),
      );
    }
    return _RichCodeBlock(
      spans: spans,
      footer: lines.length > shown.length ? '只显示前 20 条命中' : null,
    );
  }
}

class _WebBody extends StatelessWidget {
  const _WebBody({
    required this.title,
    required this.summary,
    required this.output,
    required this.truncated,
  });

  final String title;
  final String summary;
  final String output;
  final bool truncated;

  @override
  Widget build(BuildContext context) {
    final url = _firstUrl(output);
    final domain = url.isEmpty ? '' : (Uri.tryParse(url)?.host ?? url);
    final text = summary.trim().isEmpty
        ? output
              .split('\n')
              .where((line) => line.trim().isNotEmpty)
              .take(2)
              .join(' ')
        : summary.trim();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Icon(Icons.language, size: 16, color: DshColors.success),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                title,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ),
          ],
        ),
        if (domain.isNotEmpty) ...[
          const SizedBox(height: 2),
          Text(
            domain,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(color: DshColors.primary, fontSize: 11),
          ),
        ],
        if (text.isNotEmpty) ...[
          const SizedBox(height: 4),
          Text(
            text,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: DshColors.textMuted,
              fontSize: 12,
              height: 1.4,
            ),
          ),
        ],
        if (output.trim().isNotEmpty) ...[
          const SizedBox(height: 8),
          _CodeBlock(text: output, truncated: truncated),
        ],
      ],
    );
  }
}

class _ImageBody extends StatelessWidget {
  const _ImageBody({
    required this.title,
    this.path,
    required this.output,
    required this.truncated,
  });

  final String title;
  final String? path;
  final String output;
  final bool truncated;

  @override
  Widget build(BuildContext context) {
    final detail = (path == null || path!.trim().isEmpty) ? title : path!;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            SizedBox(
              width: 56,
              height: 56,
              child: DshGlass(
                level: DshGlassLevel.g3,
                radius: 10,
                color: DshColors.surfaceHigh,
                borderColor: DshColors.outline,
                child: const Icon(
                  Icons.image_outlined,
                  size: 24,
                  color: DshColors.textMuted,
                ),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 13),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    detail,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 11,
                    ),
                  ),
                  const SizedBox(height: 2),
                  const Text(
                    '设备端不加载远程图片',
                    style: TextStyle(color: DshColors.textMuted, fontSize: 10),
                  ),
                ],
              ),
            ),
          ],
        ),
        if (output.trim().isNotEmpty) ...[
          const SizedBox(height: 8),
          _CodeBlock(text: output, truncated: truncated),
        ],
      ],
    );
  }
}

class _RichCodeBlock extends StatelessWidget {
  const _RichCodeBlock({
    required this.spans,
    this.truncated = false,
    this.footer,
  });

  final List<InlineSpan> spans;
  final bool truncated;
  final String? footer;

  @override
  Widget build(BuildContext context) {
    return DshGlass(
      level: DshGlassLevel.g3,
      radius: DshRadius.inner,
      padding: const EdgeInsets.all(10),
      color: DshColors.sunken,
      borderColor: DshColors.outline,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SelectableText.rich(
            TextSpan(
              style: const TextStyle(
                fontFamily: 'monospace',
                fontSize: 11,
                height: 1.45,
                color: DshColors.text,
              ),
              children: spans,
            ),
          ),
          if (truncated) ...[
            const SizedBox(height: 6),
            const Text(
              '输出已截断',
              style: TextStyle(color: DshColors.warning, fontSize: 11),
            ),
          ],
          if (footer != null) ...[
            const SizedBox(height: 6),
            Text(
              footer!,
              style: const TextStyle(color: DshColors.textMuted, fontSize: 10),
            ),
          ],
        ],
      ),
    );
  }
}

List<InlineSpan> _diffSpans(String text) {
  final spans = <InlineSpan>[];
  final lines = text.split('\n');
  for (var i = 0; i < lines.length; i++) {
    final line = lines[i];
    final suffix = i == lines.length - 1 ? '' : '\n';
    if (line.startsWith('+++') || line.startsWith('---')) {
      spans.add(
        TextSpan(
          text: '$line$suffix',
          style: const TextStyle(color: DshColors.textMuted),
        ),
      );
    } else if (line.startsWith('+')) {
      spans.add(
        TextSpan(
          text: '$line$suffix',
          style: TextStyle(
            color: DshColors.success,
            backgroundColor: DshColors.success.withValues(alpha: 0.10),
          ),
        ),
      );
    } else if (line.startsWith('-')) {
      spans.add(
        TextSpan(
          text: '$line$suffix',
          style: TextStyle(
            color: DshColors.danger,
            backgroundColor: DshColors.danger.withValues(alpha: 0.10),
          ),
        ),
      );
    } else if (line.startsWith('@@')) {
      spans.add(
        TextSpan(
          text: '$line$suffix',
          style: const TextStyle(color: DshColors.primary),
        ),
      );
    } else {
      spans.add(
        TextSpan(
          text: '$line$suffix',
          style: const TextStyle(color: DshColors.textMuted),
        ),
      );
    }
  }
  return spans;
}

bool _looksLikeError(String line) {
  return RegExp(
    r'(\berror\b|\bfailed\b|\bfatal\b|exception|失败)',
    caseSensitive: false,
  ).hasMatch(line);
}

class _MetaTag extends StatelessWidget {
  const _MetaTag(this.label, {this.color});

  final String label;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final tint = color ?? DshColors.textMuted;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: tint.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(5),
      ),
      child: Text(
        label,
        style: TextStyle(color: tint, fontSize: 10, height: 1.2),
      ),
    );
  }
}

IconData _toolIcon(String? kind, String name) {
  switch (kind) {
    case 'terminal':
      return Icons.terminal;
    case 'diff':
      return Icons.difference_outlined;
    case 'read':
      return Icons.description_outlined;
    case 'search':
      return Icons.search;
    case 'web':
      return Icons.language;
    case 'image':
      return Icons.image_outlined;
    case 'subagent':
      return Icons.hub_outlined;
    case 'plan':
      return Icons.checklist_outlined;
    default:
      if (name.contains('bash') || name.contains('shell')) {
        return Icons.terminal;
      }
      return Icons.build_outlined;
  }
}

Color _toolColor(String? kind, String status) {
  if (status == 'error' || status == 'failed') return DshColors.danger;
  switch (kind) {
    case 'terminal':
      return DshColors.success;
    case 'diff':
      return DshColors.warning;
    case 'read':
    case 'search':
      return DshColors.primary;
    case 'web':
      return DshColors.success;
    case 'image':
      return DshColors.warning;
    case 'subagent':
    case 'plan':
      return DshColors.primary;
    default:
      return DshColors.textMuted;
  }
}

String _toolDetail(String? kind, String name, String output, String? path) {
  switch (kind) {
    case 'web':
      final url = _firstUrl(output);
      if (url.isNotEmpty) {
        return Uri.tryParse(url)?.host ?? url;
      }
      return name;
    case 'image':
      return (path == null || path.trim().isEmpty) ? name : path;
    case 'read':
      return (path == null || path.trim().isEmpty) ? name : path;
    default:
      return name;
  }
}

String _firstUrl(String text) {
  final match = RegExp(r'https?://[^\s)\]\}]+').firstMatch(text);
  return match?.group(0) ?? '';
}

String _statusLabel(String status) {
  switch (status) {
    case 'running':
      return '运行中';
    case 'done':
    case 'ok':
    case 'success':
      return '完成';
    case 'error':
    case 'failed':
      return '失败';
    case 'cancelled':
      return '已取消';
    default:
      return status;
  }
}

Color _statusColor(String status) {
  switch (status) {
    case 'running':
      return DshColors.primary;
    case 'error':
    case 'failed':
      return DshColors.danger;
    case 'cancelled':
      return DshColors.warning;
    default:
      return DshColors.textMuted;
  }
}

class _ContextCard extends StatelessWidget {
  const _ContextCard({required this.item});

  final Map<String, dynamic> item;

  @override
  Widget build(BuildContext context) {
    final text = item['text'] as String? ?? '';
    if (text.trim().isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(left: 36),
      child: ExpansionTile(
        tilePadding: const EdgeInsets.symmetric(horizontal: 4),
        childrenPadding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
        minTileHeight: 40,
        leading: const Icon(
          Icons.info_outline,
          size: 16,
          color: DshColors.textMuted,
        ),
        title: Text(
          '上下文 · ${item['sourceKind'] ?? 'context'}',
          style: const TextStyle(color: DshColors.textMuted, fontSize: 12),
        ),
        subtitle: Text(
          text,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(color: DshColors.textMuted, fontSize: 11),
        ),
        children: [
          SelectableText(
            text,
            style: const TextStyle(
              color: DshColors.textMuted,
              fontSize: 12,
              height: 1.5,
            ),
          ),
        ],
      ),
    );
  }
}

class _CodeBlock extends StatelessWidget {
  const _CodeBlock({required this.text, this.truncated = false});

  final String text;
  final bool truncated;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: double.infinity,
      child: DshGlass(
        level: DshGlassLevel.g3,
        radius: DshRadius.inner,
        padding: const EdgeInsets.all(10),
        color: DshColors.sunken,
        borderColor: DshColors.outline,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SelectableText(
              text,
              style: const TextStyle(
                fontFamily: 'monospace',
                fontSize: 11,
                height: 1.45,
              ),
            ),
            if (truncated) ...[
              const SizedBox(height: 6),
              const Text(
                '输出已截断',
                style: TextStyle(color: DshColors.warning, fontSize: 11),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _ApprovalCard extends StatelessWidget {
  const _ApprovalCard({required this.pending, required this.bridge});

  final Map<String, dynamic> pending;
  final DshBridge bridge;

  @override
  Widget build(BuildContext context) {
    final rpcId = pending['rpcId'] as String? ?? '';
    return DshGlass(
      radius: 14,
      color: DshColors.surfaceHigh,
      borderColor: DshColors.warning.withValues(alpha: 0.3),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(height: 2, color: DshColors.warning),
          Padding(
            padding: const EdgeInsets.all(DshSpace.cardInset),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const SectionLabel('需要审批'),
                    const Spacer(),
                    Icon(
                      Icons.shield_outlined,
                      size: 16,
                      color: DshColors.warning.withValues(alpha: 0.9),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  pending['toolName'] as String? ?? '工具调用',
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w500,
                  ),
                ),
                if ((pending['reason'] as String? ?? '').trim().isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text(
                    pending['reason'] as String,
                    style: const TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 13,
                      height: 1.5,
                    ),
                  ),
                ],
                const SizedBox(height: 12),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    TextButton(
                      onPressed: () => bridge.answerApproval(rpcId, 'rejected'),
                      style: TextButton.styleFrom(
                        foregroundColor: DshColors.danger,
                      ),
                      child: const Text('拒绝'),
                    ),
                    const SizedBox(width: 8),
                    FilledButton(
                      onPressed: () =>
                          bridge.answerApproval(rpcId, 'allowed-once'),
                      child: const Text('允许一次'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _QuestionCard extends StatefulWidget {
  const _QuestionCard({super.key, required this.pending, required this.bridge});

  final Map<String, dynamic> pending;
  final DshBridge bridge;

  @override
  State<_QuestionCard> createState() => _QuestionCardState();
}

class _QuestionCardState extends State<_QuestionCard> {
  final Map<String, Set<String>> _selected = {};
  final Map<String, TextEditingController> _custom = {};

  @override
  void initState() {
    super.initState();
    for (final prompt in _prompts) {
      final id = prompt['id'] as String? ?? '';
      _selected[id] = <String>{};
      _custom[id] = TextEditingController();
    }
  }

  @override
  void dispose() {
    for (final controller in _custom.values) {
      controller.dispose();
    }
    super.dispose();
  }

  List<Map<String, dynamic>> get _prompts =>
      (widget.pending['questions'] as List?)
          ?.whereType<Map>()
          .map((map) => Map<String, dynamic>.from(map))
          .toList() ??
      const [];

  Future<void> _submit() async {
    final answers = <Map<String, dynamic>>[];
    for (final prompt in _prompts) {
      final id = prompt['id'] as String? ?? '';
      answers.add({
        'id': id,
        'selected': (_selected[id] ?? const <String>{}).toList(),
        'custom': _custom[id]?.text.trim(),
      });
    }
    try {
      await widget.bridge.answerQuestion(
        widget.pending['rpcId'] as String? ?? '',
        answers,
      );
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    return DshGlass(
      radius: 14,
      color: DshColors.surfaceHigh,
      borderColor: DshColors.primary.withValues(alpha: 0.3),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(height: 2, color: DshColors.primary),
          Padding(
            padding: const EdgeInsets.all(DshSpace.cardInset),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const SectionLabel('需要你的选择'),
                const SizedBox(height: 10),
                ..._prompts.map(_promptView),
                const SizedBox(height: 4),
                Align(
                  alignment: Alignment.centerRight,
                  child: FilledButton(
                    onPressed: _submit,
                    child: const Text('提交'),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _promptView(Map<String, dynamic> prompt) {
    final id = prompt['id'] as String? ?? '';
    final multi = prompt['multiSelect'] as bool? ?? false;
    final options =
        (prompt['options'] as List?)
            ?.whereType<Map>()
            .map((map) => Map<String, dynamic>.from(map))
            .toList() ??
        const <Map<String, dynamic>>[];
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              if ((prompt['header'] as String? ?? '').isNotEmpty)
                Expanded(
                  child: Text(
                    prompt['header'] as String,
                    style: const TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 11,
                    ),
                  ),
                )
              else
                const Spacer(),
              if (multi)
                const Text(
                  '可多选',
                  style: TextStyle(color: DshColors.textMuted, fontSize: 11),
                ),
            ],
          ),
          if ((prompt['header'] as String? ?? '').isNotEmpty)
            const SizedBox(height: 3),
          Text(
            prompt['question'] as String? ?? '',
            style: const TextStyle(fontSize: 15, height: 1.45),
          ),
          if ((prompt['detail'] as String? ?? '').isNotEmpty) ...[
            const SizedBox(height: 3),
            Text(
              prompt['detail'] as String,
              style: const TextStyle(color: DshColors.textMuted, fontSize: 12),
            ),
          ],
          const SizedBox(height: 6),
          ...options.map((option) {
            final label = option['label'] as String? ?? '';
            final selected = _selected[id]?.contains(label) ?? false;
            return Padding(
              padding: const EdgeInsets.only(bottom: 2),
              child: InkWell(
                onTap: () {
                  setState(() {
                    final set = _selected.putIfAbsent(id, () => <String>{});
                    if (multi) {
                      selected ? set.remove(label) : set.add(label);
                    } else {
                      set
                        ..clear()
                        ..add(label);
                    }
                  });
                },
                borderRadius: BorderRadius.circular(DshRadius.inner),
                child: Container(
                  constraints: const BoxConstraints(minHeight: 48),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 10,
                  ),
                  decoration: BoxDecoration(
                    color: selected
                        ? DshColors.primary.withValues(alpha: 0.10)
                        : Colors.transparent,
                    borderRadius: BorderRadius.circular(DshRadius.inner),
                    border: Border.all(
                      color: selected
                          ? DshColors.primary.withValues(alpha: 0.3)
                          : Colors.transparent,
                    ),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        multi
                            ? (selected
                                  ? Icons.check_box
                                  : Icons.check_box_outline_blank)
                            : (selected
                                  ? Icons.radio_button_checked
                                  : Icons.radio_button_off),
                        size: 20,
                        color: selected
                            ? DshColors.primary
                            : DshColors.textMuted,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(label, style: const TextStyle(fontSize: 14)),
                            if ((option['description'] as String? ?? '')
                                .isNotEmpty)
                              Text(
                                option['description'] as String,
                                style: const TextStyle(
                                  color: DshColors.textMuted,
                                  fontSize: 11,
                                ),
                              ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            );
          }),
          const SizedBox(height: 8),
          TextField(
            controller: _custom[id],
            minLines: 1,
            maxLines: 3,
            style: const TextStyle(fontSize: 14),
            decoration: const InputDecoration(
              isDense: true,
              labelText: '其他回答（可选）',
            ),
          ),
        ],
      ),
    );
  }
}

class _Composer extends StatelessWidget {
  const _Composer({
    required this.controller,
    required this.running,
    required this.connected,
    required this.onSend,
    required this.onCancel,
    required this.onAttach,
    this.draftImages = const [],
    this.draftFiles = const [],
    this.uploading = false,
    this.uploadError,
    this.onRemoveImage,
    this.onRemoveFile,
    this.onClearUploadError,
  });

  final TextEditingController controller;
  final bool running;
  final bool connected;
  final VoidCallback onSend;
  final VoidCallback onCancel;
  final VoidCallback onAttach;
  final List<Map<String, dynamic>> draftImages;
  final List<Map<String, dynamic>> draftFiles;
  final bool uploading;
  final String? uploadError;
  final ValueChanged<int>? onRemoveImage;
  final ValueChanged<int>? onRemoveFile;
  final VoidCallback? onClearUploadError;

  @override
  Widget build(BuildContext context) {
    final hasDrafts = draftImages.isNotEmpty || draftFiles.isNotEmpty;
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 6, 12, 8),
        child: DshGlass(
          level: DshGlassLevel.g1,
          radius: 20,
          blurSigma: 12,
          padding: const EdgeInsets.fromLTRB(6, 6, 6, 6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (hasDrafts || uploading || uploadError != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(8, 4, 4, 0),
                  child: Column(
                    children: [
                      for (var i = 0; i < draftImages.length; i++)
                        _draftRow(
                          draftImages[i]['name'] as String? ?? '图片',
                          () => onRemoveImage?.call(i),
                        ),
                      for (var i = 0; i < draftFiles.length; i++)
                        _draftRow(
                          '${draftFiles[i]['name'] ?? '附件'} · '
                          '${((draftFiles[i]['bytes'] as num? ?? 0) / 1024).round()} KB',
                          () => onRemoveFile?.call(i),
                        ),
                      if (uploading)
                        const Align(
                          alignment: Alignment.centerLeft,
                          child: Text(
                            '正在上传附件…',
                            style: TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 11,
                            ),
                          ),
                        ),
                      if (uploadError != null)
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                uploadError!,
                                style: const TextStyle(
                                  color: DshColors.danger,
                                  fontSize: 11,
                                ),
                              ),
                            ),
                            TextButton(
                              onPressed: onClearUploadError,
                              child: const Text('知道了'),
                            ),
                          ],
                        ),
                    ],
                  ),
                ),
              Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  IconButton(
                    onPressed: uploading ? null : onAttach,
                    tooltip: '添加附件',
                    icon: const Icon(Icons.attach_file, size: 20),
                  ),
                  Expanded(
                    child: TextField(
                      controller: controller,
                      minLines: 1,
                      maxLines: 5,
                      textInputAction: TextInputAction.newline,
                      style: const TextStyle(fontSize: 15, height: 1.4),
                      decoration: const InputDecoration(
                        hintText: '发送消息…',
                        filled: false,
                        isDense: true,
                        border: InputBorder.none,
                        enabledBorder: InputBorder.none,
                        focusedBorder: InputBorder.none,
                        contentPadding: EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 12,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  if (running) ...[
                    IconButton.filledTonal(
                      onPressed: onCancel,
                      tooltip: '停止',
                      style: IconButton.styleFrom(
                        minimumSize: const Size(44, 44),
                        padding: EdgeInsets.zero,
                      ),
                      icon: const Icon(Icons.stop_circle_outlined, size: 22),
                    ),
                    const SizedBox(width: 6),
                  ],
                  IconButton.filled(
                    onPressed: connected && !uploading ? onSend : null,
                    tooltip: running ? '排队发送或打断引导' : (connected ? '发送' : '未连接'),
                    style: IconButton.styleFrom(
                      minimumSize: const Size(44, 44),
                      padding: EdgeInsets.zero,
                    ),
                    icon: const Icon(Icons.arrow_upward, size: 22),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _draftRow(String label, VoidCallback? onRemove) {
    return Row(
      children: [
        Expanded(
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(color: DshColors.textMuted, fontSize: 11),
          ),
        ),
        IconButton(
          onPressed: onRemove,
          tooltip: '移除附件',
          visualDensity: VisualDensity.compact,
          icon: const Icon(Icons.close, size: 14),
        ),
      ],
    );
  }
}

/// Whole-log statistics sheet. Subscribes to the state stream so the numbers
/// update if the host projects more while the sheet is open.
class StatsSheet extends StatefulWidget {
  const StatsSheet({super.key, required this.bridge});

  final DshBridge bridge;

  @override
  State<StatsSheet> createState() => _StatsSheetState();
}

class _StatsSheetState extends State<StatsSheet> {
  StreamSubscription<Map<String, dynamic>>? _sub;
  DshStatsResponse? _stats;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      final conversation = DshAppState.fromMap(raw).conversation;
      setState(() {
        _stats = conversation?.stats ?? _stats;
        _loading = conversation?.statsLoading ?? false;
        _error = conversation?.statsError;
      });
    });
    // `loadStats` may finish before this sheet subscribes; seed from the
    // current snapshot so the sheet never sticks on the spinner.
    widget.bridge
        .snapshot()
        .then((state) {
          if (!mounted) return;
          final conversation = state.conversation;
          final stats = conversation?.stats;
          if (stats == null) return;
          setState(() {
            _stats = stats;
            _loading = conversation?.statsLoading ?? false;
            _error = conversation?.statsError;
          });
        })
        .catchError((Object _) {});
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final stats = _stats;
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.of(context).size.height * 0.7,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                '会话统计',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 12),
              if (_error != null)
                ErrorBanner(_error!)
              else if (_loading && stats == null)
                const Center(
                  child: Padding(
                    padding: EdgeInsets.all(24),
                    child: CircularProgressIndicator(),
                  ),
                )
              else if (stats == null || stats.stats == null)
                const Text(
                  '这台电脑还没有这个会话的统计数据。',
                  style: TextStyle(color: DshColors.textMuted),
                )
              else ...[
                _StatRow('轮次', '${stats.stats!.turns}'),
                _StatRow('步骤', '${stats.stats!.steps}'),
                _StatRow('模型耗时', _duration(stats.stats!.llmMs)),
                _StatRow('工具耗时', _duration(stats.stats!.toolMs)),
                _StatRow('首字延迟', _duration(stats.stats!.ttftMs)),
                if (stats.stats!.ttftSteps > 0)
                  _StatRow('首字步骤数', '${stats.stats!.ttftSteps}'),
                _StatRow('解码耗时', _duration(stats.stats!.decodeMs)),
                _StatRow('解码 tokens', '${stats.stats!.decodeTokens}'),
                if (stats.tokens != null) ...[
                  const Divider(height: 24),
                  const Text(
                    'Token 用量',
                    style: TextStyle(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 6),
                  _StatRow('未缓存输入', '${stats.tokens!.uncachedInputTokens}'),
                  _StatRow('输出', '${stats.tokens!.outputTokens}'),
                  _StatRow('缓存读', '${stats.tokens!.cacheReadTokens}'),
                  _StatRow('缓存写', '${stats.tokens!.cacheWriteTokens}'),
                  _StatRow('合计', '${stats.tokens!.totalTokens}'),
                ],
                if (stats.pressure != null) ...[
                  const Divider(height: 24),
                  const Text(
                    '上下文',
                    style: TextStyle(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 6),
                  _StatRow(
                    stats.pressure!.projectedTokens == null &&
                            stats.pressure!.pressureTokens == null
                        ? '上下文窗口'
                        : '预计占用',
                    _pressureLabel(stats.pressure!),
                  ),
                ],
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _StatRow extends StatelessWidget {
  const _StatRow(this.label, this.value);

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: const TextStyle(color: DshColors.textMuted, fontSize: 13),
            ),
          ),
          Text(value, style: const TextStyle(fontSize: 13)),
        ],
      ),
    );
  }
}

String _duration(int ms) {
  if (ms <= 0) return '—';
  if (ms < 1000) return '${ms}ms';
  final seconds = ms / 1000;
  if (seconds < 60) return '${seconds.toStringAsFixed(1)}s';
  final minutes = seconds / 60;
  if (minutes < 60) return '${minutes.toStringAsFixed(1)}min';
  return '${(minutes / 60).toStringAsFixed(1)}h';
}

String _pressureLabel(DshContextPressure pressure) {
  final used = pressure.projectedTokens ?? pressure.pressureTokens;
  final window = pressure.contextWindow;
  if (used == null) return window == null ? '未知' : '$window';
  if (window == null || window <= 0) return '$used tokens';
  final percent = used * 100 / window;
  return '$used / $window · ${percent.toStringAsFixed(1)}%';
}

/// One host shell attached to the conversation. Closing the route also closes
/// the host terminal so no orphan shell survives the screen.
class TerminalScreen extends StatefulWidget {
  const TerminalScreen({super.key, required this.bridge});

  final DshBridge bridge;

  @override
  State<TerminalScreen> createState() => _TerminalScreenState();
}

class _TerminalScreenState extends State<TerminalScreen> {
  final _input = TextEditingController();
  final _scroll = ScrollController();

  StreamSubscription<Map<String, dynamic>>? _stateSub;
  StreamSubscription<Map<String, dynamic>>? _outputSub;
  DshTerminalInfo _info = const DshTerminalInfo();
  String _output = '';
  bool _closing = false;

  @override
  void initState() {
    super.initState();
    _outputSub = widget.bridge.terminalOutput.listen((event) {
      if (!mounted) return;
      final text = event['text'] as String? ?? '';
      final reset = event['reset'] == true;
      setState(() => _output = reset ? text : '$_output$text');
      _scrollToBottom();
    });
    _stateSub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      final conversation = DshAppState.fromMap(raw).conversation;
      if (conversation == null) return;
      setState(() => _info = conversation.terminal);
    });
    widget.bridge
        .snapshot()
        .then((state) {
          if (!mounted) return;
          final terminal = state.conversation?.terminal;
          if (terminal != null) setState(() => _info = terminal);
        })
        .catchError((Object _) {});
    widget.bridge.openTerminal();
  }

  @override
  void dispose() {
    _stateSub?.cancel();
    _outputSub?.cancel();
    _input.dispose();
    _scroll.dispose();
    if (!_closing) widget.bridge.closeTerminal();
    super.dispose();
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_scroll.hasClients) return;
      _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  Future<void> _close() async {
    _closing = true;
    await widget.bridge.closeTerminal();
    if (mounted) Navigator.of(context).pop();
  }

  Future<void> _send() async {
    final text = _input.text;
    if (text.trim().isEmpty) return;
    _input.clear();
    try {
      await widget.bridge.sendTerminal(text);
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final terminal = _info;
    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: DshGlassAppBar(
          title: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                terminal.shell.isEmpty ? '终端' : terminal.shell,
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w600,
                ),
              ),
              Text(
                terminal.cwd.isEmpty ? '宿主用户权限' : terminal.cwd,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 10,
                  color: DshColors.textMuted,
                ),
              ),
            ],
          ),
          actions: [
            StatusDot(
              online: terminal.running,
              color: terminal.running ? DshColors.success : DshColors.warning,
              label: terminal.running
                  ? '运行中'
                  : (terminal.exitCode != null
                        ? '已退出 ${terminal.exitCode}'
                        : '未运行'),
            ),
            IconButton(
              onPressed: _close,
              tooltip: '关闭终端',
              icon: const Icon(Icons.close),
            ),
          ],
        ),
        body: Column(
          children: [
            if (terminal.error != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                child: ErrorBanner(terminal.error!),
              ),
            Expanded(
              child: DshGlass(
                level: DshGlassLevel.g3,
                radius: 0,
                color: const Color(0xFF101418),
                child: terminal.starting && _output.isEmpty
                    ? const Center(child: CircularProgressIndicator())
                    : SingleChildScrollView(
                        controller: _scroll,
                        padding: const EdgeInsets.all(12),
                        child: SelectableText(
                          _output.isEmpty ? '（等待输出）' : _output,
                          style: const TextStyle(
                            fontFamily: 'monospace',
                            fontSize: 12,
                            height: 1.35,
                            color: Color(0xFFD7E0EA),
                          ),
                        ),
                      ),
              ),
            ),
            if (terminal.truncated)
              const Padding(
                padding: EdgeInsets.symmetric(horizontal: 16, vertical: 4),
                child: Text(
                  '较早的输出已被裁剪。',
                  style: TextStyle(fontSize: 10, color: DshColors.textMuted),
                ),
              ),
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
                child: Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _input,
                        style: const TextStyle(
                          fontFamily: 'monospace',
                          fontSize: 13,
                        ),
                        decoration: const InputDecoration(
                          hintText: '输入命令，回车发送',
                          isDense: true,
                        ),
                        textInputAction: TextInputAction.send,
                        onSubmitted: (_) => _send(),
                      ),
                    ),
                    const SizedBox(width: 8),
                    IconButton.filled(
                      onPressed: terminal.open ? _send : null,
                      tooltip: '发送',
                      icon: const Icon(Icons.arrow_upward, size: 20),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
