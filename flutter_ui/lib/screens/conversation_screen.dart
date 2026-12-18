import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import '../bridge.dart';
import '../composer_usage.dart';
import '../feedback_sheet.dart';
import '../connection_dock.dart';
import '../glass.dart';
import '../host_switcher.dart';
import '../layout_shell.dart';
import '../model_picker.dart';
import '../models.dart';
import '../panel_gesture.dart';
import '../plugin_float.dart';
import '../session_tools_sheet.dart';
import '../streaming_markdown.dart';
import '../theme.dart';
import '../vector_motion.dart';
import '../widgets.dart';
import 'host_page.dart';
import 'settings_page.dart';
import 'workspace_screen.dart';

enum _AttachSource { image, file, workspace }

class ConversationScreen extends StatefulWidget {
  const ConversationScreen({
    super.key,
    required this.bridge,
    required this.state,
    this.openDockSheetInitially = false,
  });

  final DshBridge bridge;
  final DshAppState state;

  /// Deep link `target=dock` opens the DockSheet on the first frame.
  final bool openDockSheetInitially;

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

  /// One post-turn refresh; no polling. The host projects stats after the turn.
  Timer? _statsRefresh;

  /// How a message is submitted while a turn is running, mirroring the
  /// desktop composer's queue/steer mode. Defaults to queue.
  String _sendMode = 'queue';

  /// v4 blank home: first message creates the session, then sends once the
  /// native state exposes its conversation.
  String? _blankWorkspaceId;
  String? _blankPresetId;
  bool _creatingFirst = false;
  String? _pendingFirstSend;
  Timer? _firstSendTimer;
  Timer? _referenceTimer;
  String _referenceToken = '';

  /// Left navigation shell overlay (pure navigation; no connection fields).
  bool _leftDrawerOpen = false;

  /// Right context drawer overlay (existing session tools content).
  bool _rightDrawerOpen = false;

  /// DockSheet overlay, anchored above the always-visible ConnectionDock.
  bool _dockSheetOpen = false;

  /// Horizontal swipe state for middle-of-message-flow panel gesture.
  double? _swipeStartX;
  double _swipeDx = 0;

  /// In-app plugin float (v4 P1). It sits below the drawer scrim.
  bool _floatOpen = false;

  @override
  void initState() {
    super.initState();
    if (widget.openDockSheetInitially) {
      _dockSheetOpen = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        widget.bridge.refreshConnection();
        widget.bridge.loadDevices();
      });
    }
    _scroll.addListener(_onScroll);
    _input.addListener(_onInputChanged);
    _images = {...widget.state.attachmentImages};
    _imageSub = widget.bridge.attachmentImages.listen((batch) {
      if (!mounted) return;
      setState(() => _images = {..._images, ...batch});
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _refreshStats();
      _ensurePresets();
    });
  }

  void _ensurePresets({bool refresh = false}) {
    final state = widget.state;
    if (state.agentPresetsUnavailable || state.agentPresetsLoading) return;
    if (!refresh && state.agentPresets.isNotEmpty) return;
    widget.bridge.loadAgentPresets(refresh: refresh);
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
    if (after != null && before?.sessionId != after.sessionId) {
      _statsRefresh?.cancel();
      _refreshStats();
      _floatOpen = false;
    }
    if (oldWidget.state.credentials?.deviceId !=
        widget.state.credentials?.deviceId) {
      _blankPresetId = null;
      _ensurePresets();
    }
    if (widget.state.conversation?.modeError != null &&
        oldWidget.state.conversation?.modeError !=
            widget.state.conversation?.modeError) {
      // Surface the host's mode-switch failure once; the banner in the
      // conversation body also shows it until the next action.
    }
    if (after != null && before?.running == true && after.running == false) {
      _statsRefresh?.cancel();
      _statsRefresh = Timer(const Duration(milliseconds: 800), _refreshStats);
    }
    _maybeSendFirst(after);
    if (after == null) {
      // A closed session returns to the blank home; drop any stale pending
      // first-send so a later session cannot inherit it.
      _firstSendTimer?.cancel();
      _pendingFirstSend = null;
      _creatingFirst = false;
    }
  }

  @override
  void dispose() {
    _statsRefresh?.cancel();
    _firstSendTimer?.cancel();
    _referenceTimer?.cancel();
    _imageSub?.cancel();
    _input.removeListener(_onInputChanged);
    _scroll.removeListener(_onScroll);
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _onInputChanged() {
    final raw = _input.text;
    final match = RegExp(r'(?:^|\s)@([^\s@]*)$').firstMatch(raw);
    final query = match?.group(1) ?? '';
    if (query == _referenceToken) return;
    _referenceToken = query;
    _referenceTimer?.cancel();
    if (query.isEmpty && !raw.endsWith('@')) return;
    _referenceTimer = Timer(const Duration(milliseconds: 180), () {
      if (!mounted) return;
      widget.bridge.loadFileReferences(query).catchError((Object _) {});
    });
  }

  void _onScroll() {
    if (!_scroll.hasClients) return;
    final position = _scroll.position;
    final stick = position.maxScrollExtent - position.pixels < 80;
    if (stick != _stickToBottom) {
      setState(() => _stickToBottom = stick);
    }
  }

  Future<void> _refreshStats() async {
    if (!mounted) return;
    final conversation = widget.state.conversation;
    if (conversation == null || conversation.statsLoading) return;
    try {
      await widget.bridge.loadStats();
    } catch (_) {
      // The state stream carries the error into the usage strip.
    }
  }

  void _openMessageFeedback(String messageId, String preview) {
    final conversation = widget.state.conversation;
    if (conversation == null || messageId.isEmpty) return;
    unawaited(
      showFeedbackSheet(
        context,
        bridge: widget.bridge,
        state: widget.state,
        sessionId: conversation.sessionId,
        focusMessageId: messageId,
        focusPreview: preview,
      ),
    );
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
    if (conversation == null) {
      await _sendFirst(text);
      return;
    }
    final hasDraft =
        conversation.draftImages.isNotEmpty ||
        conversation.draftFiles.isNotEmpty;
    if (text.isEmpty && !hasDraft) return;
    // The composer's queue/steer toggle decides how a running turn receives
    // this message; an idle session just sends.
    final mode = conversation.running == true ? _sendMode : 'auto';
    _input.clear();
    try {
      await widget.bridge.send(text, mode: mode);
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  /// Blank home: the first message is the reason to create the session. Keep
  /// the text locally until the native snapshot exposes `conversation`, then
  /// send exactly once. A timeout restores the draft instead of losing it.
  Future<void> _sendFirst(String text) async {
    if (text.isEmpty || _creatingFirst) return;
    final workspaceId = _blankWorkspaceId;
    final hasWorkspace = workspaceId != null &&
        workspaceId.isNotEmpty &&
        widget.state.workspaces.any((item) => item.workspaceId == workspaceId);
    if (!hasWorkspace) {
      if (mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(
            const SnackBar(
              content: Text('请先选择已登记工作区，再发送消息；无工作区时请在电脑端添加。'),
            ),
          );
      }
      await _pickBlankWorkspace();
      final picked = _blankWorkspaceId;
      if (picked != null && picked.isNotEmpty && mounted) {
        await _sendFirst(text);
      }
      return;
    }
    setState(() {
      _creatingFirst = true;
      _pendingFirstSend = text;
    });
    _input.clear();
    _firstSendTimer?.cancel();
    _firstSendTimer = Timer(const Duration(seconds: 12), () {
      if (!mounted || _pendingFirstSend == null) return;
      final draft = _pendingFirstSend!;
      setState(() {
        _pendingFirstSend = null;
        _creatingFirst = false;
        _input.text = draft;
      });
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('创建会话超时，草稿已恢复')));
    });
    try {
      await widget.bridge.createSession(
        workspaceId: workspaceId,
        agentPreset: _effectiveBlankPresetId,
      );
    } catch (error) {
      _firstSendTimer?.cancel();
      if (!mounted) return;
      setState(() {
        _pendingFirstSend = null;
        _creatingFirst = false;
        _input.text = text;
      });
      showBridgeError(context, error);
    }
  }

  void _maybeSendFirst(DshConversation? conversation) {
    final text = _pendingFirstSend;
    if (text == null || conversation == null) return;
    _pendingFirstSend = null;
    _creatingFirst = false;
    _firstSendTimer?.cancel();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      try {
        await widget.bridge.send(text);
      } catch (error) {
        if (!mounted) return;
        _input.text = text;
        showBridgeError(context, error);
      }
    });
  }

  void _startBlankSession() {
    _input.clear();
    _firstSendTimer?.cancel();
    setState(() {
      _pendingFirstSend = null;
      _creatingFirst = false;
      _floatOpen = false;
    });
    if (widget.state.conversation != null) {
      widget.bridge.closeSession();
    }
  }

  Future<void> _showAttachMenu() async {
    final source = await showDshSheet<_AttachSource>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const ListTile(
              title: Text(
                '添加内容',
                style: TextStyle(fontWeight: FontWeight.w600),
              ),
              subtitle: Text('从手机或这台电脑添加'),
            ),
            ListTile(
              leading: const Icon(Icons.photo_outlined),
              title: const Text('图片'),
              subtitle: const Text('从手机相册选择'),
              onTap: () => Navigator.of(sheetContext).pop(_AttachSource.image),
            ),
            ListTile(
              leading: const Icon(Icons.insert_drive_file_outlined),
              title: const Text('文件'),
              subtitle: const Text('从手机存储选择'),
              onTap: () => Navigator.of(sheetContext).pop(_AttachSource.file),
            ),
            ListTile(
              leading: const Icon(Icons.folder_open_outlined),
              title: const Text('电脑工作区文件'),
              subtitle: Text(
                widget.state.workspaces.isEmpty ? '电脑还没有注册工作区' : '从这台电脑的工作区选择',
              ),
              onTap: () =>
                  Navigator.of(sheetContext).pop(_AttachSource.workspace),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (!mounted || source == null) return;
    switch (source) {
      case _AttachSource.image:
        await _pickAttachment('image');
      case _AttachSource.file:
        await _pickAttachment('any');
      case _AttachSource.workspace:
        await _openWorkspacePicker();
    }
  }

  Future<void> _pickAttachment(String accept) async {
    try {
      await widget.bridge.pickAttachment(accept: accept);
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  Future<void> _openWorkspacePicker() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => WorkspaceScreen(
          bridge: widget.bridge,
          state: widget.state,
          pickFile: true,
        ),
      ),
    );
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

  DshAgentPreset? get _defaultPreset {
    for (final preset in widget.state.agentPresets) {
      if (preset.isDefault) return preset;
    }
    for (final preset in widget.state.agentPresets) {
      if (preset.available) return preset;
    }
    return widget.state.agentPresets.isEmpty
        ? null
        : widget.state.agentPresets.first;
  }

  String? get _effectiveBlankPresetId {
    final chosen = _blankPresetId;
    if (chosen != null) {
      for (final preset in widget.state.agentPresets) {
        if (preset.id == chosen) return preset.id;
      }
    }
    return _defaultPreset?.id;
  }

  String? _presetName(String? id) {
    if (id == null || id.isEmpty) return null;
    for (final preset in widget.state.agentPresets) {
      if (preset.id == id) return preset.displayName;
    }
    return id;
  }

  String? _modeLabelFor(DshConversation conversation) {
    final state = widget.state;
    if (state.agentPresetsUnavailable) return null;
    final id = conversation.agentPreset ?? _defaultPreset?.id;
    if (id == null) return null;
    return _presetName(id) ?? id;
  }

  Future<void> _openModeSheet({
    required String? selectedId,
    required bool canSelect,
    required String title,
  }) async {
    if (!widget.state.isAdmin) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('需要管理员设备才能切换会话模式')));
      return;
    }
    if (!canSelect) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('会话已开始，模式不可更改')));
      return;
    }
    _ensurePresets();
    final picked = await showDshSheet<String>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => _ModeSheet(
        bridge: widget.bridge,
        initialState: widget.state,
        selectedId: selectedId,
        title: title,
      ),
    );
    if (picked == null || !mounted) return;
    final conversation = widget.state.conversation;
    if (conversation == null) {
      setState(() => _blankPresetId = picked);
      return;
    }
    if (picked == conversation.agentPreset) return;
    try {
      await widget.bridge.selectSessionMode(picked);
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  Future<void> _openPermissionPicker() async {
    final state = widget.state;
    if (!state.permissionPresetsAvailable || state.permissionPresets.isEmpty) {
      return;
    }
    if (state.permissionPresetError != null) {
      await widget.bridge.clearPermissionPresetError();
      if (!mounted) return;
    }
    final selected = state.permissionPresetCurrent;
    final defaultPreset = state.permissionPresetDefault;
    final picked = await showDshSheet<DshPermissionPreset>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => Semantics(
        label: '权限预设选择',
        child: SafeArea(
          top: false,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 420),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Padding(
                  padding: EdgeInsets.fromLTRB(16, 4, 16, 0),
                  child: Text(
                    '权限预设',
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                  ),
                ),
                const Padding(
                  padding: EdgeInsets.fromLTRB(16, 4, 16, 8),
                  child: Text(
                    '切换仅对当前会话生效；不写入全局设置。',
                    style: TextStyle(color: DshColors.textMuted, fontSize: 12),
                  ),
                ),
                Flexible(
                  child: ListView(
                    shrinkWrap: true,
                    padding: const EdgeInsets.only(bottom: 12),
                    children: [
                      for (final preset in state.permissionPresets)
                        ListTile(
                          dense: true,
                          title: Text(
                            preset.name.isEmpty ? preset.value : preset.name,
                          ),
                          subtitle: Text(
                            [
                              preset.value,
                              if (preset.description.isNotEmpty)
                                preset.description,
                            ].join(' · '),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                          trailing: preset.value == selected
                              ? const Text(
                                  '当前',
                                  style: TextStyle(
                                    color: DshColors.primary,
                                    fontSize: 12,
                                  ),
                                )
                              : preset.value == defaultPreset
                              ? const Text(
                                  '默认',
                                  style: TextStyle(
                                    color: DshColors.textMuted,
                                    fontSize: 12,
                                  ),
                                )
                              : null,
                          onTap: () => Navigator.of(context).pop(preset),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (picked == null || !mounted) return;
    if (picked.value == selected) return;
    if (picked.value == 'danger-full-access') {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: const Text('切换到完全访问？'),
          content: const Text('danger-full-access 允许会话访问工作区之外的资源。此切换仅对当前会话生效。'),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: const Text('取消'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(dialogContext).pop(true),
              child: const Text('确认切换'),
            ),
          ],
        ),
      );
      if (confirmed != true || !mounted) return;
    }
    await widget.bridge.setPermissionPreset(picked.value);
  }

  Future<void> _openSessionModeSheet(DshConversation conversation) {
    return _openModeSheet(
      selectedId: conversation.agentPreset ?? _defaultPreset?.id,
      canSelect: conversation.blank && !conversation.running,
      title: '选择会话模式',
    );
  }

  Future<void> _openBlankModeSheet() {
    return _openModeSheet(
      selectedId: _effectiveBlankPresetId,
      canSelect: true,
      title: '选择新会话模式',
    );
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

  void _openWorkspace() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) =>
            WorkspaceScreen(bridge: widget.bridge, state: widget.state),
      ),
    );
  }

  void _openHostPage() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => HostPage(bridge: widget.bridge, state: widget.state),
      ),
    );
  }

  void _openSettingsPage() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) =>
            SettingsPage(bridge: widget.bridge, state: widget.state),
      ),
    );
  }

  void _openContextPanel() {
    widget.bridge.refreshConnection();
    final conversation = widget.state.conversation;
    if (conversation != null) {
      final workspace = _workspaceFor(conversation);
      if (workspace != null) widget.bridge.loadGit(workspace.workspaceId);
      widget.bridge.loadPluginContent();
    }
    setState(() {
      _rightDrawerOpen = true;
      _leftDrawerOpen = false;
      _dockSheetOpen = false;
    });
  }

  void _openNavShell() {
    widget.bridge.refreshConnection();
    setState(() {
      _leftDrawerOpen = true;
      _rightDrawerOpen = false;
      _dockSheetOpen = false;
    });
  }

  void _toggleNavShell() {
    if (_leftDrawerOpen) {
      setState(() => _leftDrawerOpen = false);
    } else {
      _openNavShell();
    }
  }

  void _toggleContextPanel() {
    if (_rightDrawerOpen) {
      setState(() => _rightDrawerOpen = false);
    } else {
      _openContextPanel();
    }
  }

  Widget _panelScrim(VoidCallback onTap) {
    return _swipeRegion(
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: ColoredBox(color: Colors.black.withValues(alpha: 0.38)),
      ),
    );
  }

  void _closePanels() {
    if (!_leftDrawerOpen && !_rightDrawerOpen && !_dockSheetOpen) return;
    setState(() {
      _leftDrawerOpen = false;
      _rightDrawerOpen = false;
      _dockSheetOpen = false;
    });
  }

  void _openDockSheet() {
    setState(() {
      _dockSheetOpen = true;
      _leftDrawerOpen = false;
      _rightDrawerOpen = false;
    });
  }

  Future<void> _repairFromDock() async {
    final ok = await showDshDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('重新配对？'),
        content: const Text('当前设备凭据已失效或被撤销，需要删除本机配对后重新扫码。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('重新配对'),
          ),
        ],
      ),
    );
    if (ok == true) widget.bridge.unpair();
  }

  void _onSwipeStart(DragStartDetails details, double width) {
    if (_floatOpen) {
      _swipeStartX = null;
      return;
    }
    final x = details.localPosition.dx;
    // Edges belong to the system back gesture and never open panels.
    if (x < 24 || x > width - 24) {
      _swipeStartX = null;
      return;
    }
    _swipeStartX = x;
    _swipeDx = 0;
  }

  void _onSwipeUpdate(DragUpdateDetails details) {
    if (_swipeStartX == null) return;
    _swipeDx += details.delta.dx;
  }

  void _applyLogicalSwipe(double logical) {
    if (!mounted || _dockSheetOpen || logical.abs() < 48) return;
    setState(() {
      if (logical > 0) {
        // Logical forward swipe opens the left navigation shell.
        if (_leftDrawerOpen) {
          _leftDrawerOpen = false;
        } else {
          _rightDrawerOpen = false;
          _leftDrawerOpen = true;
          _dockSheetOpen = false;
        }
      } else {
        if (_rightDrawerOpen) {
          _rightDrawerOpen = false;
        } else if (widget.state.conversation != null) {
          _leftDrawerOpen = false;
          _rightDrawerOpen = true;
          _dockSheetOpen = false;
          widget.bridge.refreshConnection();
          widget.bridge.loadPluginContent();
        }
      }
    });
  }

  void _onSwipeEnd(DragEndDetails details) {
    if (_swipeStartX == null) return;
    final rtl = Directionality.of(context) == TextDirection.rtl;
    final logical = rtl ? -_swipeDx : _swipeDx;
    _swipeStartX = null;
    _swipeDx = 0;
    _applyLogicalSwipe(logical);
  }

  /// G4/G5: a horizontal code block/table consumes its own drag; once it is
  /// pinned to an edge it dispatches [PanelEdgeSwipeNotification].
  bool _onPanelEdgeSwipe(PanelEdgeSwipeNotification notification) {
    final rtl = Directionality.of(context) == TextDirection.rtl;
    final logical = rtl ? -notification.dx : notification.dx;
    _applyLogicalSwipe(logical);
    return true;
  }

  Widget _swipeRegion(Widget child) {
    return NotificationListener<PanelEdgeSwipeNotification>(
      onNotification: _onPanelEdgeSwipe,
      child: LayoutBuilder(
        builder: (context, constraints) => GestureDetector(
          behavior: HitTestBehavior.translucent,
          onHorizontalDragStart: (d) => _onSwipeStart(d, constraints.maxWidth),
          onHorizontalDragUpdate: _onSwipeUpdate,
          onHorizontalDragEnd: _onSwipeEnd,
          child: child,
        ),
      ),
    );
  }

  Widget _withShell({
    required PreferredSizeWidget appBar,
    required Widget body,
    required bool conversationMode,
  }) {
    final state = widget.state;
    final line = state.connectionLine;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        if (_leftDrawerOpen || _rightDrawerOpen || _dockSheetOpen) {
          _closePanels();
          return;
        }
        if (_floatOpen) {
          setState(() => _floatOpen = false);
          return;
        }
        if (conversationMode) _leaveConversation();
      },
      child: DshBackdrop(
        child: Scaffold(
          backgroundColor: Colors.transparent,
          appBar: appBar,
          body: LayoutBuilder(
            builder: (context, constraints) {
              return Column(
                children: [
                  Expanded(
                    child: Stack(
                      children: [
                        Positioned.fill(child: body),
                        if (_leftDrawerOpen) ...[
                          Positioned.fill(
                            child: _panelScrim(
                              () => setState(() => _leftDrawerOpen = false),
                            ),
                          ),
                          Positioned(
                            top: 0,
                            bottom: 0,
                            left:
                                Directionality.of(context) == TextDirection.rtl
                                ? null
                                : 0,
                            right:
                                Directionality.of(context) == TextDirection.rtl
                                ? 0
                                : null,
                            child: NavShell(
                              bridge: widget.bridge,
                              state: state,
                              onOpenSession: widget.bridge.openSession,
                              onNewSession: _startBlankSession,
                              onOpenHostPage: _openHostPage,
                              onOpenSettingsPage: _openSettingsPage,
                              onManageHosts: _showHosts,
                              onClose: () =>
                                  setState(() => _leftDrawerOpen = false),
                            ),
                          ),
                        ],
                        if (_rightDrawerOpen) ...[
                          Positioned.fill(
                            child: _panelScrim(
                              () => setState(() => _rightDrawerOpen = false),
                            ),
                          ),
                          Positioned(
                            top: 0,
                            bottom: 0,
                            right:
                                Directionality.of(context) == TextDirection.rtl
                                ? null
                                : 0,
                            left:
                                Directionality.of(context) == TextDirection.rtl
                                ? 0
                                : null,
                            child: RightDrawerShell(child: _rightPanel()),
                          ),
                        ],
                        if (_floatOpen)
                          PluginFloatWindow(
                            bridge: widget.bridge,
                            initialState: state,
                            onClose: () => setState(() => _floatOpen = false),
                          ),
                        if (_dockSheetOpen) ...[
                          Positioned.fill(
                            child: GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onTap: () =>
                                  setState(() => _dockSheetOpen = false),
                              child: ColoredBox(
                                color: Colors.black.withValues(alpha: 0.38),
                              ),
                            ),
                          ),
                          Positioned.fill(
                            child: Align(
                              alignment: Alignment.bottomCenter,
                              child: DockSheet(
                                bridge: widget.bridge,
                                initialState: state,
                                onClose: () =>
                                    setState(() => _dockSheetOpen = false),
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  ConnectionDock(
                    line: line,
                    scopeText: scopeLabel(state.myScope),
                    waiting: line.word == '等待',
                    onProbe: widget.bridge.refreshConnection,
                    onRehandshake: widget.bridge.rehandshake,
                    onRepair: _repairFromDock,
                    onOpenDockSheet: _openDockSheet,
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Widget _rightPanel() {
    final conversation = widget.state.conversation;
    if (conversation == null) {
      return const Center(
        child: Text(
          '打开一个会话后查看上下文',
          style: TextStyle(color: DshColors.textMuted, fontSize: 12),
        ),
      );
    }
    return SessionToolsSheet(
      bridge: widget.bridge,
      initialState: widget.state,
      embedded: true,
      onClose: () => setState(() => _rightDrawerOpen = false),
      onOpenWorkspace: _openWorkspace,
      onTerminal: _openTerminal,
      onGit: _openGit,
      onStats: _openStats,
      onWebPanel: _openWebPanel,
      onOpenFloat: _openPluginFloat,
    );
  }

  Future<void> _showHosts() {
    return showHostSwitcherSheet(
      context,
      bridge: widget.bridge,
      state: widget.state,
    );
  }

  Future<void> _openModelPicker() async {
    final choice = await showModelPicker(context, bridge: widget.bridge);
    if (choice == null || !mounted) return;
    try {
      await widget.bridge.selectModel(
        choice.provider,
        choice.model,
        reasoningEffort: choice.effort,
      );
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  /// Workspace that owns the open session: explicit session ids first, then
  /// the longest matching cwd prefix.
  DshWorkspace? _workspaceFor(DshConversation conversation) {
    final state = widget.state;
    for (final workspace in state.workspaces) {
      if (workspace.sessionIds.contains(conversation.sessionId)) {
        return workspace;
      }
    }
    String? cwd;
    for (final session in state.sessions) {
      if (session.sessionId == conversation.sessionId) {
        cwd = session.cwd;
        break;
      }
    }
    if (cwd == null || cwd.isEmpty) return null;
    DshWorkspace? best;
    for (final workspace in state.workspaces) {
      final path = workspace.path;
      if (path.isEmpty) continue;
      if (cwd != path && !cwd.startsWith('$path/')) continue;
      if (best == null || path.length > best.path.length) best = workspace;
    }
    return best;
  }

  Future<void> _openToolsSheet() async {
    if (widget.state.conversation == null) return;
    _openContextPanel();
  }

  void _openPluginFloat() {
    if (widget.state.conversation == null) return;
    widget.bridge.loadPluginContent();
    setState(() => _floatOpen = true);
  }

  /// AppBar/system back: a child session returns to its parent, a root one
  /// closes back to the blank conversation home.
  void _leaveConversation() {
    final conversation = widget.state.conversation;
    if (conversation?.isSubagent ?? false) {
      widget.bridge.backFromConversation();
    } else {
      widget.bridge.closeSession();
    }
  }

  Future<void> _openGit() async {
    final conversation = widget.state.conversation;
    if (conversation == null) return;
    final workspace = _workspaceFor(conversation);
    if (workspace == null) return;
    widget.bridge.loadGit(workspace.workspaceId);
    await showDshSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => GitSheet(bridge: widget.bridge),
    );
    widget.bridge.clearGit();
  }

  Future<void> _openWebPanel() async {
    if (widget.state.webUiUrl.isEmpty) return;
    try {
      await widget.bridge.openWebPanel();
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final conversation = widget.state.conversation;
    if (conversation == null) return _buildBlankHome(context);

    final entries = _entries(conversation);
    final effort = currentEffortLabel(conversation);
    final modelLabel = effort == null
        ? modelDisplayName(conversation)
        : '${modelDisplayName(conversation)} · $effort';

    final appBar = DshGlassAppBar(
      leading: conversation.isSubagent
          ? IconButton(
              onPressed: _leaveConversation,
              tooltip: '返回上级会话',
              icon: const Icon(Icons.arrow_back),
            )
          : Semantics(
              button: true,
              excludeSemantics: true,
              label: _leftDrawerOpen ? '打开会话导航，已展开' : '打开会话导航',
              child: IconButton(
                onPressed: _toggleNavShell,
                tooltip: '导航',
                icon: const Icon(Icons.menu, size: 22),
              ),
            ),
      titleSpacing: 0,
      title: InkWell(
        onTap: _rename,
        borderRadius: BorderRadius.circular(6),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 2),
          child: Text(
            conversation.displayTitle,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w600,
              height: 1.25,
            ),
          ),
        ),
      ),
      actions: [
        Semantics(
          button: true,
          excludeSemantics: true,
          label: _rightDrawerOpen ? '打开会话上下文，已展开' : '打开会话上下文',
          child: IconButton(
            onPressed: _toggleContextPanel,
            tooltip: '上下文',
            icon: const Icon(Icons.view_sidebar_outlined, size: 22),
          ),
        ),
        PopupMenuButton<String>(
          tooltip: '更多',
          icon: const Icon(Icons.more_vert, size: 22),
          onSelected: (value) {
            switch (value) {
              case 'rename':
                _rename();
              case 'tools':
                _openToolsSheet();
              case 'float':
                _openPluginFloat();
              case 'stop':
                widget.bridge.cancel();
              case 'close':
                _leaveConversation();
            }
          },
          itemBuilder: (_) => [
            if (widget.state.surfaceStates.isEmpty ||
                widget.state.surfaceStates['sessionTitle'] != 'absent')
              const PopupMenuItem(value: 'rename', child: Text('重命名会话')),
            const PopupMenuItem(value: 'tools', child: Text('会话工具…')),
            const PopupMenuItem(value: 'float', child: Text('插件浮窗')),
            if (conversation.running)
              const PopupMenuItem(value: 'stop', child: Text('停止生成')),
            const PopupMenuDivider(),
            const PopupMenuItem(value: 'close', child: Text('结束会话')),
          ],
        ),
      ],
    );

    final body = Column(
      children: [
        if (conversation.repairing)
          _RepairingBar(
            from: conversation.repairFromSeq,
            to: conversation.repairTargetSeq,
          )
        else if (conversation.error != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            child: ErrorBanner(conversation.error),
          )
        else if (conversation.modelsError != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            child: ErrorBanner(conversation.modelsError),
          )
        else if (conversation.modeError != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            child: ErrorBanner(conversation.modeError),
          )
        else if (widget.state.permissionPresetError != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            child: ErrorBanner(widget.state.permissionPresetError!),
          ),
        Expanded(
          child: _swipeRegion(
            conversation.loading && conversation.items.isEmpty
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
        ),
        if (!conversation.readOnlySubagent)
          SessionConfigBar(
            state: widget.state,
            conversation: conversation,
            onOpenRightDrawer: _openContextPanel,
            onOpenPermission: _openPermissionPicker,
          ),
        if (conversation.readOnlySubagent)
          _ReadOnlyNotice(mode: conversation.subagentMode)
        else
          _Composer(
            controller: _input,
            running: conversation.running,
            connected: conversation.connected,
            onSend: _send,
            onCancel: widget.bridge.cancel,
            onAttach: _showAttachMenu,
            draftImages: conversation.draftImages,
            draftFiles: conversation.draftFiles,
            uploading: conversation.uploading,
            uploadError: conversation.uploadError,
            uploadProgress: conversation.uploadProgress,
            uploadPaused: conversation.uploadPaused,
            uploadFileName: conversation.uploadFileName,
            commands: widget.state.commands,
            skills: widget.state.skills,
            fileReferences: widget.state.fileReferences,
            onRemoveImage: widget.bridge.removeDraftImage,
            onRemoveFile: widget.bridge.removeDraftFile,
            onClearUploadError: widget.bridge.clearUploadError,
            onResumeUpload: widget.bridge.resumeUpload,
            onCancelUpload: widget.bridge.cancelUpload,
            stats: conversation.stats,
            statsLoading: conversation.statsLoading,
            statsError: conversation.statsError,
            onRetryStats: _refreshStats,
            modelLabel: modelLabel,
            onModelTap: _openModelPicker,
            modelsLoading: conversation.modelsLoading,
            selectingModel: conversation.selectingModel,
            modeLabel: _modeLabelFor(conversation),
            modeLocked:
                !conversation.blank ||
                conversation.running ||
                !widget.state.isAdmin,
            modeBusy: conversation.selectingMode,
            onModeTap: () => _openSessionModeSheet(conversation),
            sendMode: _sendMode,
            onToggleSendMode: () => setState(
              () => _sendMode = _sendMode == 'steer' ? 'queue' : 'steer',
            ),
            onUsageTap: conversation.stats == null
                ? null
                : () => showComposerUsageSheet(context, conversation.stats!),
          ),
      ],
    );
    return _withShell(appBar: appBar, body: body, conversationMode: true);
  }

  Widget _buildBlankHome(BuildContext context) {
    DshWorkspace? selected;
    for (final workspace in widget.state.workspaces) {
      if (workspace.workspaceId == _blankWorkspaceId) {
        selected = workspace;
        break;
      }
    }
    final appBar = DshGlassAppBar(
      leading: Semantics(
        button: true,
        excludeSemantics: true,
        label: _leftDrawerOpen ? '打开会话导航，已展开' : '打开会话导航',
        child: IconButton(
          onPressed: _toggleNavShell,
          tooltip: '导航',
          icon: const Icon(Icons.menu, size: 22),
        ),
      ),
      title: const SizedBox.shrink(),
    );
    final body = SafeArea(
      top: false,
      bottom: false,
      child: Column(
        children: [
          Expanded(
            child: _swipeRegion(
              Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.symmetric(horizontal: 28),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(
                        Icons.auto_awesome,
                        size: 30,
                        color: DshColors.primary,
                      ),
                      const SizedBox(height: 16),
                      const Text(
                        'DeepSeek Harness',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 24,
                          fontWeight: FontWeight.w700,
                          letterSpacing: 0.2,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        _creatingFirst ? '正在创建会话…' : '输入第一条消息，开始一段对话。',
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          color: DshColors.textMuted,
                          fontSize: 13,
                          height: 1.5,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          if (!_creatingFirst)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Wrap(
                  spacing: 2,
                  runSpacing: 0,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    InkWell(
                      onTap: _pickBlankWorkspace,
                      borderRadius: BorderRadius.circular(12),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 7,
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.folder_outlined,
                              size: 15,
                              color: DshColors.textMuted,
                            ),
                            const SizedBox(width: 6),
                            ConstrainedBox(
                              constraints: BoxConstraints(
                                maxWidth: MediaQuery.sizeOf(context).width < 360
                                    ? 150
                                    : 200,
                              ),
                              child: Text(
                                selected == null
                                    ? '请选择工作区'
                                    : (selected.title.isEmpty
                                          ? selected.path
                                          : selected.title),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  color: DshColors.textMuted,
                                  fontSize: 12,
                                ),
                              ),
                            ),
                            const SizedBox(width: 2),
                            const Icon(
                              Icons.expand_more,
                              size: 16,
                              color: DshColors.textMuted,
                            ),
                          ],
                        ),
                      ),
                    ),
                    if (!widget.state.agentPresetsUnavailable &&
                        widget.state.agentPresets.isNotEmpty)
                      InkWell(
                        onTap: _openBlankModeSheet,
                        borderRadius: BorderRadius.circular(12),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 7,
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                widget.state.isAdmin
                                    ? Icons.auto_awesome_outlined
                                    : Icons.lock_outline,
                                size: 15,
                                color: DshColors.textMuted,
                              ),
                              const SizedBox(width: 6),
                              ConstrainedBox(
                                constraints: const BoxConstraints(
                                  maxWidth: 160,
                                ),
                                child: Text(
                                  _presetName(_effectiveBlankPresetId) ??
                                      '默认模式',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    color: DshColors.textMuted,
                                    fontSize: 12,
                                  ),
                                ),
                              ),
                              if (widget.state.isAdmin) ...[
                                const SizedBox(width: 2),
                                const Icon(
                                  Icons.expand_more,
                                  size: 16,
                                  color: DshColors.textMuted,
                                ),
                              ],
                            ],
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          _Composer(
            controller: _input,
            running: false,
            connected: true,
            onSend: _send,
            onCancel: () {},
            onAttach: _showAttachMenu,
            canAttach: false,
            fileReferences: widget.state.fileReferences,
            modelLabel: null,
            onModelTap: null,
            stats: null,
            statsLoading: false,
            statsError: null,
            onUsageTap: null,
          ),
        ],
      ),
    );
    return _withShell(appBar: appBar, body: body, conversationMode: false);
  }

  Future<void> _pickBlankWorkspace() async {
    if (widget.state.workspaces.isEmpty) {
      widget.bridge.refreshWorkspaces();
    }
    final choice = await showDshSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => StreamBuilder<Map<String, dynamic>>(
        stream: widget.bridge.states,
        builder: (context, snapshot) {
          final live = snapshot.hasData
              ? DshAppState.fromMap(snapshot.data!)
              : widget.state;
          return SafeArea(
            top: false,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Padding(
                  padding: EdgeInsets.fromLTRB(20, 4, 20, 8),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      '在哪个工作区开始？',
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
                if (live.workspaces.isEmpty && !live.workspacesLoading)
                  const Padding(
                    padding: EdgeInsets.fromLTRB(20, 8, 20, 12),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: Text(
                        '还没有已登记工作区。请先在电脑端 DSH 或“工作区与文件”页添加工作区，再开始会话。',
                        style: TextStyle(
                          color: DshColors.textMuted,
                          fontSize: 12,
                          height: 1.45,
                        ),
                      ),
                    ),
                  ),
                for (final workspace in live.workspaces)
                  ListTile(
                    leading: const Icon(Icons.folder_outlined, size: 20),
                    title: Text(
                      workspace.title.isEmpty
                          ? workspace.path
                          : workspace.title,
                    ),
                    subtitle: Text(
                      workspace.path,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    trailing: _blankWorkspaceId == workspace.workspaceId
                        ? const Icon(Icons.check, size: 18)
                        : null,
                    onTap: () =>
                        Navigator.pop(sheetContext, workspace.workspaceId),
                  ),
                if (live.workspacesLoading)
                  const Padding(
                    padding: EdgeInsets.all(16),
                    child: LinearProgressIndicator(minHeight: 2),
                  ),
                if (live.workspacesError != null)
                  Padding(
                    padding: const EdgeInsets.all(16),
                    child: Text(
                      live.workspacesError!,
                      style: const TextStyle(
                        color: DshColors.danger,
                        fontSize: 12,
                      ),
                    ),
                  ),
                const SizedBox(height: 12),
              ],
            ),
          );
        },
      ),
    );
    if (!mounted || choice == null || choice.isEmpty) return;
    setState(() => _blankWorkspaceId = choice);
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

    Widget itemView(Map<String, dynamic> item) {
      final messageId = item['id'] as String? ?? '';
      final assistant =
          item['kind'] == 'message' && item['role'] == 'assistant';
      return _ItemView(
        item: item,
        onOpenLink: _openLink,
        images: _images,
        onLoadAttachment: (attachment) =>
            widget.bridge.loadAttachment(attachment),
        onFeedback: assistant && messageId.isNotEmpty
            ? () =>
                  _openMessageFeedback(messageId, item['text'] as String? ?? '')
            : null,
      );
    }

    for (final item in conversation.items) {
      // A user message is its own turn; everything else belongs to the
      // assistant's current turn.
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
                ? _ApprovalCard(
                    pending: pending,
                    bridge: widget.bridge,
                    readOnly: !widget.state.answererAvailable,
                  )
                : _QuestionCard(
                    key: ValueKey(pending['rpcId']),
                    pending: pending,
                    bridge: widget.bridge,
                    readOnly: !widget.state.answererAvailable,
                  ),
          ),
        ),
      );
    }

    return entries;
  }
}

class _RepairingBar extends StatelessWidget {
  const _RepairingBar({required this.from, required this.to});

  final int from;
  final int to;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
      child: DshGlass(
        radius: DshRadius.input,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        color: DshColors.primary.withValues(alpha: 0.08),
        borderColor: DshColors.primary.withValues(alpha: 0.3),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                const DshVectorProgressArc(
                  color: DshColors.primary,
                  size: 12,
                  strokeWidth: 1.6,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    to > from ? '补缺口中 $from→$to' : '补缺口中…',
                    style: const TextStyle(
                      color: DshColors.primary,
                      fontSize: 12,
                      height: 1.3,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            const DshReconnectSweep(color: DshColors.primary),
          ],
        ),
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
    this.onFeedback,
  });

  final Map<String, dynamic> item;
  final ValueChanged<String> onOpenLink;
  final Map<String, String> images;
  final ValueChanged<Map<String, dynamic>>? onLoadAttachment;
  final VoidCallback? onFeedback;

  @override
  Widget build(BuildContext context) {
    switch (item['kind']) {
      case 'tool':
        return _ToolCard(
          item: item,
          images: images,
          onLoadAttachment: onLoadAttachment,
        );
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
          onFeedback: onFeedback,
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
    this.onFeedback,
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
  final VoidCallback? onFeedback;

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

    final assistantBody = Column(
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
    );
    if (onFeedback == null) return assistantBody;
    // SelectionArea in Markdown claims text long-press, so the per-message
    // feedback entry is an explicit compact menu action under the bubble.
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        assistantBody,
        Padding(
          padding: const EdgeInsets.only(top: 2),
          child: IconButton(
            tooltip: '消息反馈',
            visualDensity: VisualDensity.compact,
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
            onPressed: onFeedback,
            icon: const Icon(
              Icons.rate_review_outlined,
              size: 15,
              color: DshColors.textMuted,
            ),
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
  const _ToolCard({
    required this.item,
    this.images = const {},
    this.onLoadAttachment,
  });

  final Map<String, dynamic> item;
  final Map<String, String> images;
  final ValueChanged<Map<String, dynamic>>? onLoadAttachment;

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
    final attachments = _attachmentsOf(item);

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
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500),
        ),
        subtitle: Padding(
          padding: const EdgeInsets.only(top: 3),
          child: Row(
            children: [
              if (status == 'running') ...[
                const DshVectorProgressArc(
                  color: DshColors.primary,
                  size: 11,
                  strokeWidth: 1.5,
                ),
                const SizedBox(width: 5),
              ] else if (status == 'done' ||
                  status == 'ok' ||
                  status == 'success') ...[
                const DshVectorCheck(
                  color: DshColors.success,
                  size: 11,
                  strokeWidth: 1.5,
                ),
                const SizedBox(width: 5),
              ],
              Text(
                _statusLabel(status),
                style: TextStyle(
                  color: _statusColor(status),
                  fontSize: 11,
                  fontWeight: FontWeight.w500,
                ),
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
              ] else ...[
                const SizedBox(width: 8),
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
            attachments: attachments,
            images: images,
            onLoadAttachment: onLoadAttachment,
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
    this.attachments = const [],
    this.images = const {},
    this.onLoadAttachment,
  });

  final String? kind;
  final String title;
  final String summary;
  final String output;
  final bool truncated;
  final String status;
  final String? path;
  final List<Map<String, dynamic>> attachments;
  final Map<String, String> images;
  final ValueChanged<Map<String, dynamic>>? onLoadAttachment;

  @override
  Widget build(BuildContext context) {
    final empty = output.trim().isEmpty;
    final body = switch (kind) {
      'terminal' => _TerminalBody(
        title: title,
        output: output,
        truncated: truncated,
        failed: status == 'error' || status == 'failed',
      ),
      'diff' => empty
          ? const _EmptyToolBody()
          : _RichCodeBlock(spans: _diffSpans(output), truncated: truncated),
      'read' => _ReadBody(
        path: path ?? title,
        output: output,
        truncated: truncated,
      ),
      'search' => empty ? const _EmptyToolBody() : _SearchBody(output: output),
      'web' => _WebBody(
        title: title,
        summary: summary,
        output: output,
        truncated: truncated,
      ),
      'image' => _ImageBody(
        title: title,
        path: path,
        output: output,
        truncated: truncated,
      ),
      _ => empty
          ? const _EmptyToolBody()
          : _CodeBlock(text: output, truncated: truncated),
    };
    if (attachments.isEmpty) return body;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (body is! _EmptyToolBody) ...[body, const SizedBox(height: 8)],
        _AttachmentStrip(
          attachments: attachments,
          images: images,
          onLoad: onLoadAttachment,
        ),
      ],
    );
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
    case 'diff':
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
      padding: const EdgeInsets.only(left: 2),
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

/// Infer a sandbox escalation tier from the Host approval reason.
/// Matches the legacy desktop/host wording `escalate sandbox to <tier>` and the
/// two closed tiers, so the same approval card can mark 「权限升级」 semantics.
String? _approvalEscalationTier(String? reason) {
  final text = reason ?? '';
  final match = RegExp(
    r'escalate sandbox to\s+([a-z-]+)',
    caseSensitive: false,
  ).firstMatch(text);
  final parsed = match?.group(1)?.toLowerCase();
  if (parsed == 'workspace-write' || parsed == 'danger-full-access') {
    return parsed;
  }
  if (text.contains('danger-full-access')) return 'danger-full-access';
  if (text.contains('workspace-write')) return 'workspace-write';
  return null;
}

class _ApprovalCard extends StatelessWidget {
  const _ApprovalCard({
    required this.pending,
    required this.bridge,
    this.readOnly = false,
  });

  final Map<String, dynamic> pending;
  final DshBridge bridge;
  final bool readOnly;

  @override
  Widget build(BuildContext context) {
    final rpcId = pending['rpcId'] as String? ?? '';
    final escalationTier = _approvalEscalationTier(
      pending['reason'] as String?,
    );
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
                    SectionLabel(escalationTier == null ? '需要审批' : '权限升级'),
                    if (escalationTier != null) ...[
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: DshColors.warning.withValues(alpha: 0.14),
                          borderRadius: BorderRadius.circular(DshRadius.pill),
                        ),
                        child: Text(
                          escalationTier,
                          style: const TextStyle(
                            color: DshColors.warning,
                            fontSize: 10,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ],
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
                if (readOnly)
                  const Padding(
                    padding: EdgeInsets.only(bottom: 8),
                    child: Text(
                      '只读：宿主未启用应答，这张卡不会受理操作',
                      style: TextStyle(
                        color: DshColors.textMuted,
                        fontSize: 11,
                      ),
                    ),
                  ),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    TextButton(
                      onPressed: readOnly
                          ? null
                          : () => bridge.answerApproval(rpcId, 'rejected'),
                      style: TextButton.styleFrom(
                        foregroundColor: DshColors.danger,
                      ),
                      child: const Text('拒绝'),
                    ),
                    const SizedBox(width: 8),
                    FilledButton(
                      onPressed: readOnly
                          ? null
                          : () => bridge.answerApproval(rpcId, 'allowed-once'),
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
  const _QuestionCard({
    super.key,
    required this.pending,
    required this.bridge,
    this.readOnly = false,
  });

  final Map<String, dynamic> pending;
  final DshBridge bridge;
  final bool readOnly;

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
                if (widget.readOnly)
                  const Align(
                    alignment: Alignment.centerLeft,
                    child: Padding(
                      padding: EdgeInsets.only(bottom: 8),
                      child: Text(
                        '只读：宿主未启用应答，这张卡不会受理操作',
                        style: TextStyle(
                          color: DshColors.textMuted,
                          fontSize: 11,
                        ),
                      ),
                    ),
                  ),
                Align(
                  alignment: Alignment.centerRight,
                  child: FilledButton(
                    onPressed: widget.readOnly ? null : _submit,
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
                onTap: widget.readOnly
                    ? null
                    : () {
                        setState(() {
                          final set = _selected.putIfAbsent(
                            id,
                            () => <String>{},
                          );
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
                      DshMorphIcon(
                        icon: multi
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

/// One-shot subagent children cannot be prompted from the parent's client;
/// desktop only renders their transcript too.
class _ReadOnlyNotice extends StatelessWidget {
  const _ReadOnlyNotice({required this.mode});

  final String? mode;

  @override
  Widget build(BuildContext context) {
    final external = mode == 'external';
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
      child: DshGlass(
        level: DshGlassLevel.g2,
        radius: 16,
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        child: Row(
          children: [
            const Icon(
              Icons.visibility_outlined,
              size: 17,
              color: DshColors.textMuted,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                external ? '外部子智能体会话，只读' : '一次性子智能体会话，只读；返回上级会话可继续对话',
                style: const TextStyle(
                  color: DshColors.textMuted,
                  fontSize: 12,
                  height: 1.4,
                ),
              ),
            ),
          ],
        ),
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
    this.uploadProgress = 0,
    this.uploadPaused = false,
    this.uploadFileName = '',
    this.commands = const [],
    this.skills = const [],
    this.fileReferences = const [],
    this.onRemoveImage,
    this.onRemoveFile,
    this.onClearUploadError,
    this.onResumeUpload,
    this.onCancelUpload,
    this.stats,
    this.statsLoading = false,
    this.statsError,
    this.onRetryStats,
    this.modelLabel,
    this.onModelTap,
    this.modelsLoading = false,
    this.selectingModel = false,
    this.modeLabel,
    this.modeLocked = false,
    this.modeBusy = false,
    this.onModeTap,
    this.sendMode = 'queue',
    this.onToggleSendMode,
    this.onUsageTap,
    this.canAttach = true,
  });

  final TextEditingController controller;
  final bool running;
  final bool connected;
  final VoidCallback onSend;
  final VoidCallback onCancel;
  final VoidCallback onAttach;
  final bool canAttach;
  final List<Map<String, dynamic>> draftImages;
  final List<Map<String, dynamic>> draftFiles;
  final bool uploading;
  final String? uploadError;
  final double uploadProgress;
  final bool uploadPaused;
  final String uploadFileName;
  final List<DshCommand> commands;
  final List<DshSkill> skills;
  final List<DshFileReference> fileReferences;
  final ValueChanged<int>? onRemoveImage;
  final ValueChanged<int>? onRemoveFile;
  final VoidCallback? onClearUploadError;
  final VoidCallback? onResumeUpload;
  final VoidCallback? onCancelUpload;
  final DshStatsResponse? stats;
  final bool statsLoading;
  final String? statsError;
  final VoidCallback? onRetryStats;

  /// Current model name (with effort when set), shown in the composer seat.
  final String? modelLabel;
  final VoidCallback? onModelTap;
  final bool modelsLoading;
  final bool selectingModel;

  /// Current session mode label; hidden when the host has no preset roster.
  final String? modeLabel;
  final bool modeLocked;
  final bool modeBusy;
  final VoidCallback? onModeTap;

  /// `queue` or `steer`; only meaningful while a turn is running.
  final String sendMode;
  final VoidCallback? onToggleSendMode;
  final VoidCallback? onUsageTap;

  @override
  Widget build(BuildContext context) {
    final hasDrafts = draftImages.isNotEmpty || draftFiles.isNotEmpty;
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 6, 12, 8),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            DshGlass(
              level: DshGlassLevel.g1,
              radius: 20,
              blurSigma: 12,
              padding: const EdgeInsets.fromLTRB(6, 6, 6, 6),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (hasDrafts ||
                      uploading ||
                      uploadPaused ||
                      uploadError != null)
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
                          if (hasDrafts || uploading || uploadPaused)
                            SizedBox(
                              height: 20,
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Semantics(
                                      liveRegion: true,
                                      excludeSemantics: true,
                                      label: uploading
                                          ? (uploadPaused
                                                ? '附件上传已暂停，等待重连'
                                                : connected
                                                ? '正在上传附件'
                                                : '连接已断开，附件上传暂停，恢复后继续')
                                          : uploadPaused
                                          ? '附件上传已暂停，等待重连'
                                          : null,
                                      child: Text(
                                        uploading
                                            ? (uploadPaused
                                                  ? '上传已暂停，等待重连'
                                                  : !connected
                                                  ? '连接已断开，附件上传暂停'
                                                  : uploadProgress > 0
                                                  ? '正在上传附件… ${(uploadProgress * 100).clamp(0, 100).round()}%'
                                                  : '正在上传附件…')
                                            : uploadPaused
                                            ? '上传已暂停，等待重连'
                                            : '',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(
                                          color: DshColors.textMuted,
                                          fontSize: 11,
                                        ),
                                      ),
                                    ),
                                  ),
                                  if (uploadPaused && onResumeUpload != null)
                                    TextButton(
                                      onPressed: onResumeUpload,
                                      style: TextButton.styleFrom(
                                        minimumSize: const Size(0, 20),
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 6,
                                        ),
                                        tapTargetSize:
                                            MaterialTapTargetSize.shrinkWrap,
                                      ),
                                      child: const Text(
                                        '继续',
                                        style: TextStyle(fontSize: 11),
                                      ),
                                    ),
                                  if ((uploading || uploadPaused) &&
                                      onCancelUpload != null)
                                    TextButton(
                                      onPressed: onCancelUpload,
                                      style: TextButton.styleFrom(
                                        minimumSize: const Size(0, 20),
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 6,
                                        ),
                                        tapTargetSize:
                                            MaterialTapTargetSize.shrinkWrap,
                                      ),
                                      child: const Text(
                                        '取消',
                                        style: TextStyle(fontSize: 11),
                                      ),
                                    ),
                                ],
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
                  if (running && onToggleSendMode != null)
                    ValueListenableBuilder<TextEditingValue>(
                      valueListenable: controller,
                      builder: (context, value, _) => value.text.trim().isEmpty
                          ? const SizedBox.shrink()
                          : Padding(
                              padding: const EdgeInsets.fromLTRB(8, 0, 6, 2),
                              child: Row(
                                children: [
                                  const Spacer(),
                                  _SendModeChip(
                                    mode: sendMode,
                                    onTap: onToggleSendMode!,
                                  ),
                                ],
                              ),
                            ),
                    ),
                  Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (commands.isNotEmpty)
                        ValueListenableBuilder<TextEditingValue>(
                          valueListenable: controller,
                          builder: (context, value, _) {
                            final raw = value.text.trimLeft();
                            if (!raw.startsWith('/') ||
                                raw.contains(' ') ||
                                raw.contains('\n')) {
                              return const SizedBox.shrink();
                            }
                            final prefix = raw.substring(1).toLowerCase();
                            final matches = commands
                                .where(
                                  (command) =>
                                      command.name.isNotEmpty &&
                                      command.name.toLowerCase().startsWith(
                                        prefix,
                                      ),
                                )
                                .take(6)
                                .toList();
                            if (matches.isEmpty) return const SizedBox.shrink();
                            return SizedBox(
                              height: 36,
                              child: ListView.separated(
                                scrollDirection: Axis.horizontal,
                                padding: const EdgeInsets.fromLTRB(8, 2, 8, 0),
                                itemCount: matches.length,
                                separatorBuilder: (_, _) =>
                                    const SizedBox(width: 6),
                                itemBuilder: (context, index) {
                                  final command = matches[index];
                                  return Semantics(
                                    button: true,
                                    label:
                                        '命令 /${command.name}：${command.description}',
                                    child: ActionChip(
                                      visualDensity: VisualDensity.compact,
                                      label: Text(
                                        '/${command.name}',
                                        style: const TextStyle(fontSize: 12),
                                      ),
                                      tooltip: command.description,
                                      onPressed: () {
                                        final next = '/${command.name} ';
                                        controller.value = TextEditingValue(
                                          text: next,
                                          selection: TextSelection.collapsed(
                                            offset: next.length,
                                          ),
                                        );
                                      },
                                    ),
                                  );
                                },
                              ),
                            );
                          },
                        ),
                      if (skills.isNotEmpty)
                        ValueListenableBuilder<TextEditingValue>(
                          valueListenable: controller,
                          builder: (context, value, _) {
                            final raw = value.text.trimLeft();
                            if (!raw.startsWith('/') ||
                                raw.contains(' ') ||
                                raw.contains('\n')) {
                              return const SizedBox.shrink();
                            }
                            final prefix = raw.substring(1).toLowerCase();
                            final matches = skills
                                .where(
                                  (skill) =>
                                      skill.name.isNotEmpty &&
                                      skill.name.toLowerCase().startsWith(
                                        prefix,
                                      ),
                                )
                                .take(6)
                                .toList();
                            if (matches.isEmpty) return const SizedBox.shrink();
                            return SizedBox(
                              height: 36,
                              child: ListView.separated(
                                scrollDirection: Axis.horizontal,
                                padding: const EdgeInsets.fromLTRB(8, 2, 8, 0),
                                itemCount: matches.length,
                                separatorBuilder: (_, _) =>
                                    const SizedBox(width: 6),
                                itemBuilder: (context, index) {
                                  final skill = matches[index];
                                  return Semantics(
                                    button: true,
                                    label:
                                        '技能 /${skill.name}：${skill.description}',
                                    child: ActionChip(
                                      avatar: const Icon(
                                        Icons.auto_awesome_outlined,
                                        size: 14,
                                      ),
                                      visualDensity: VisualDensity.compact,
                                      label: Text(
                                        '/${skill.name}',
                                        style: const TextStyle(fontSize: 12),
                                      ),
                                      tooltip: skill.description,
                                      onPressed: () {
                                        final next = '/${skill.name} ';
                                        controller.value = TextEditingValue(
                                          text: next,
                                          selection: TextSelection.collapsed(
                                            offset: next.length,
                                          ),
                                        );
                                      },
                                    ),
                                  );
                                },
                              ),
                            );
                          },
                        ),
                      if (fileReferences.isNotEmpty)
                        ValueListenableBuilder<TextEditingValue>(
                          valueListenable: controller,
                          builder: (context, value, _) {
                            final raw = value.text;
                            final match = RegExp(r'(?:^|\s)@([^\s@]*)$')
                                .firstMatch(raw);
                            if (match == null) return const SizedBox.shrink();
                            return SizedBox(
                              height: 36,
                              child: ListView.separated(
                                scrollDirection: Axis.horizontal,
                                padding: const EdgeInsets.fromLTRB(8, 2, 8, 0),
                                itemCount: fileReferences.length,
                                separatorBuilder: (_, _) =>
                                    const SizedBox(width: 6),
                                itemBuilder: (context, index) {
                                  final reference = fileReferences[index];
                                  return Semantics(
                                    button: true,
                                    label: '引用 ${reference.path}',
                                    child: ActionChip(
                                      visualDensity: VisualDensity.compact,
                                      avatar: Icon(
                                        reference.isDirectory
                                            ? Icons.folder_outlined
                                            : Icons.description_outlined,
                                        size: 15,
                                      ),
                                      label: Text(
                                        '@${reference.path}',
                                        style: const TextStyle(fontSize: 12),
                                      ),
                                      onPressed: () {
                                        final before = raw.substring(
                                          0,
                                          match.start,
                                        );
                                        final space =
                                            match.group(0)!.startsWith(' ')
                                            ? ' '
                                            : '';
                                        final next =
                                            '$before$space@${reference.path} ';
                                        controller.value = TextEditingValue(
                                          text: next,
                                          selection: TextSelection.collapsed(
                                            offset: next.length,
                                          ),
                                        );
                                      },
                                    ),
                                  );
                                },
                              ),
                            );
                          },
                        ),
                      if (modeLabel != null)
                        Padding(
                          padding: const EdgeInsets.fromLTRB(8, 0, 6, 0),
                          child: Row(
                            children: [
                              _ComposerModeChip(
                                label: modeLabel!,
                                locked: modeLocked,
                                busy: modeBusy,
                                onTap: onModeTap,
                              ),
                            ],
                          ),
                        ),
                      TextField(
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
                          contentPadding: EdgeInsets.fromLTRB(10, 10, 10, 4),
                        ),
                      ),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.center,
                        children: [
                          IconButton(
                            onPressed: canAttach && !uploading
                                ? onAttach
                                : null,
                            tooltip: canAttach ? '添加内容' : '发送第一条消息后可添加附件',
                            visualDensity: VisualDensity.compact,
                            icon: const Icon(Icons.add, size: 21),
                          ),
                          if (onModelTap != null)
                            _ComposerModelButton(
                              label: modelLabel ?? '默认模型',
                              busy: modelsLoading || selectingModel,
                              onTap: onModelTap!,
                            ),
                          const Spacer(),
                          if (running) ...[
                            IconButton.filledTonal(
                              onPressed: onCancel,
                              tooltip: '停止',
                              style: IconButton.styleFrom(
                                minimumSize: const Size(42, 42),
                                padding: EdgeInsets.zero,
                              ),
                              icon: const Icon(
                                Icons.stop_circle_outlined,
                                size: 22,
                              ),
                            ),
                            const SizedBox(width: 6),
                          ],
                          IconButton.filled(
                            onPressed: connected && !uploading ? onSend : null,
                            tooltip: running
                                ? (sendMode == 'steer' ? '插话发送' : '排队发送')
                                : (connected ? '发送' : '未连接'),
                            style: IconButton.styleFrom(
                              minimumSize: const Size(42, 42),
                              padding: EdgeInsets.zero,
                            ),
                            icon: const Icon(Icons.arrow_upward, size: 21),
                          ),
                        ],
                      ),
                    ],
                  ),
                ],
              ),
            ),
            DshComposerUsage(
              stats: stats,
              loading: statsLoading,
              error: statsError,
              onRetry: onRetryStats,
              onTap: onUsageTap,
            ),
          ],
        ),
      ),
    );
  }

  Widget _draftRow(String label, VoidCallback? onRemove) {
    return Semantics(
      label: '已添加附件 $label',
      excludeSemantics: true,
      child: Row(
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
      ),
    );
  }
}

/// Compact model seat in the composer, mirroring the desktop control row.
class _ComposerModelButton extends StatelessWidget {
  const _ComposerModelButton({
    required this.label,
    required this.busy,
    required this.onTap,
  });

  final String label;
  final bool busy;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final compact = MediaQuery.sizeOf(context).width < 360;
    return Tooltip(
      message: '更换模型',
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 132),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(14),
          child: Padding(
            padding: EdgeInsets.symmetric(
              horizontal: compact ? 6 : 8,
              vertical: 7,
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.memory, size: 16),
                if (!compact) ...[
                  const SizedBox(width: 5),
                  Flexible(
                    child: Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 11.5),
                    ),
                  ),
                ],
                const SizedBox(width: 3),
                if (busy)
                  const SizedBox(
                    width: 12,
                    height: 12,
                    child: CircularProgressIndicator(strokeWidth: 1.6),
                  )
                else
                  const Icon(Icons.expand_more, size: 15),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Queue/steer toggle shown while a running turn has a draft.
class _SendModeChip extends StatelessWidget {
  const _SendModeChip({required this.mode, required this.onTap});

  final String mode;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final steer = mode == 'steer';
    final compact = MediaQuery.sizeOf(context).width < 360;
    return Tooltip(
      message: steer ? '插话发送：立即打断当前回合' : '排队发送：等当前回合结束',
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(13),
        child: Container(
          constraints: const BoxConstraints(minHeight: 26),
          padding: EdgeInsets.symmetric(
            horizontal: compact ? 6 : 9,
            vertical: 3,
          ),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(13),
            border: Border.all(color: DshColors.outline.withValues(alpha: 0.6)),
            color: DshColors.surface.withValues(alpha: 0.5),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              DshMorphIcon(icon: steer ? Icons.bolt : Icons.queue, size: 13),
              if (!compact) ...[
                const SizedBox(width: 4),
                Text(steer ? '插话' : '排队', style: const TextStyle(fontSize: 11)),
              ],
            ],
          ),
        ),
      ),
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
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Text(
              label,
              style: const TextStyle(color: DshColors.textMuted, fontSize: 13),
            ),
          ),
          const SizedBox(width: 12),
          Flexible(
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: const TextStyle(fontSize: 13),
            ),
          ),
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

/// Compact current-mode chip in the conversation composer. Locked sessions
/// stay tappable only to explain why the host refuses the switch.
class _ComposerModeChip extends StatelessWidget {
  const _ComposerModeChip({
    required this.label,
    required this.locked,
    required this.busy,
    this.onTap,
  });

  final String label;
  final bool locked;
  final bool busy;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final enabled = !busy && onTap != null;
    return MergeSemantics(
      child: Semantics(
        button: enabled,
        label: locked ? '会话模式：$label，已锁定' : '会话模式：$label，点击切换',
        child: InkWell(
          onTap: enabled ? onTap : null,
          borderRadius: BorderRadius.circular(10),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 5),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  locked ? Icons.lock_outline : Icons.auto_awesome_outlined,
                  size: 13,
                  color: DshColors.textMuted,
                ),
                const SizedBox(width: 4),
                ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 150),
                  child: Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 11.5,
                    ),
                  ),
                ),
                if (busy)
                  const Padding(
                    padding: EdgeInsets.only(left: 6),
                    child: SizedBox(
                      width: 11,
                      height: 11,
                      child: CircularProgressIndicator(strokeWidth: 1.5),
                    ),
                  )
                else if (!locked && onTap != null) ...[
                  const SizedBox(width: 1),
                  const Icon(
                    Icons.expand_more,
                    size: 14,
                    color: DshColors.textMuted,
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Mode picker bound to live bridge state so a late roster still appears.
class _ModeSheet extends StatefulWidget {
  const _ModeSheet({
    required this.bridge,
    required this.initialState,
    required this.selectedId,
    required this.title,
  });

  final DshBridge bridge;
  final DshAppState initialState;
  final String? selectedId;
  final String title;

  @override
  State<_ModeSheet> createState() => _ModeSheetState();
}

class _ModeSheetState extends State<_ModeSheet> {
  late DshAppState _state = widget.initialState;
  StreamSubscription<Map<String, dynamic>>? _sub;

  @override
  void initState() {
    super.initState();
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      final next = DshAppState.fromMap(raw);
      if (next.revision <= _state.revision) return;
      setState(() => _state = next);
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final presets = _state.agentPresets;
    return SafeArea(
      top: false,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.72,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 4),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    widget.title,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    '模式决定该会话可用的工具与能力，开始对话后不可更改。',
                    style: TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 11.5,
                      height: 1.4,
                    ),
                  ),
                ],
              ),
            ),
            if (_state.agentPresetsError != null)
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 6,
                ),
                child: ErrorBanner(
                  _state.agentPresetsError,
                  onRetry: () => widget.bridge.loadAgentPresets(refresh: true),
                ),
              ),
            if (_state.agentPresetsUnavailable)
              const Padding(
                padding: EdgeInsets.all(20),
                child: Text(
                  '当前宿主不支持会话模式选择。',
                  style: TextStyle(color: DshColors.textMuted, fontSize: 12),
                ),
              )
            else if (presets.isEmpty && _state.agentPresetsLoading)
              const Padding(
                padding: EdgeInsets.all(24),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (presets.isEmpty)
              const Padding(
                padding: EdgeInsets.all(20),
                child: Text(
                  '宿主没有返回可用模式。',
                  style: TextStyle(color: DshColors.textMuted, fontSize: 12),
                ),
              )
            else
              Flexible(
                child: ListView(
                  shrinkWrap: true,
                  padding: const EdgeInsets.fromLTRB(8, 4, 8, 12),
                  children: [
                    for (final preset in presets)
                      ListTile(
                        enabled: preset.available,
                        onTap: preset.available
                            ? () => Navigator.pop(context, preset.id)
                            : null,
                        leading: Icon(
                          preset.id == widget.selectedId
                              ? Icons.radio_button_checked
                              : Icons.radio_button_unchecked,
                          size: 20,
                          color: preset.available
                              ? (preset.id == widget.selectedId
                                    ? DshColors.primary
                                    : DshColors.textMuted)
                              : DshColors.textMuted.withValues(alpha: 0.5),
                        ),
                        title: Row(
                          children: [
                            Flexible(
                              child: Text(
                                preset.displayName,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w500,
                                  color: preset.available
                                      ? DshColors.text
                                      : DshColors.textMuted,
                                ),
                              ),
                            ),
                            if (preset.isDefault) ...[
                              const SizedBox(width: 6),
                              const DshStatusPill(
                                label: '默认',
                                color: DshColors.primary,
                              ),
                            ],
                            if (!preset.available) ...[
                              const SizedBox(width: 6),
                              const Text(
                                '暂不可用',
                                style: TextStyle(
                                  color: DshColors.textMuted,
                                  fontSize: 11,
                                ),
                              ),
                            ],
                          ],
                        ),
                        subtitle: preset.description.isEmpty
                            ? null
                            : Text(
                                preset.description,
                                style: TextStyle(
                                  color: DshColors.textMuted.withValues(
                                    alpha: preset.available ? 1 : 0.6,
                                  ),
                                  fontSize: 12,
                                  height: 1.4,
                                ),
                              ),
                      ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}
