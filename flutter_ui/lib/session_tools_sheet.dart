import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'cordis_sheet.dart';
import 'drawers.dart';
import 'feedback_sheet.dart';
import 'glass.dart';
import 'lsp_sheet.dart';
import 'models.dart';
import 'plugin_content.dart';
import 'theme.dart';
import 'widgets.dart';

/// Full-height sheet that replaces the v3 right drawer. It owns its plugin
/// polling while visible so the conversation screen keeps a single overlay
/// lifecycle.
class SessionToolsSheet extends StatefulWidget {
  const SessionToolsSheet({
    super.key,
    required this.bridge,
    required this.initialState,
    required this.onOpenWorkspace,
    required this.onTerminal,
    required this.onGit,
    required this.onStats,
    required this.onWebPanel,
    required this.onOpenFloat,
    this.embedded = false,
    this.onClose,
  });

  final DshBridge bridge;
  final DshAppState initialState;
  final VoidCallback onOpenWorkspace;
  final VoidCallback onTerminal;
  final VoidCallback onGit;
  final VoidCallback onStats;
  final VoidCallback onWebPanel;
  final VoidCallback onOpenFloat;

  /// Embedded in the overlay right drawer instead of a modal bottom sheet.
  final bool embedded;
  final VoidCallback? onClose;

  @override
  State<SessionToolsSheet> createState() => _SessionToolsSheetState();
}

class _SessionToolsSheetState extends State<SessionToolsSheet> {
  StreamSubscription<Map<String, dynamic>>? _sub;
  late DshAppState _state;
  Timer? _poll;
  int _ticks = 0;
  String? _expandedJobId;

  DshConversation? get _conversation => _state.conversation;

  @override
  void initState() {
    super.initState();
    _state = widget.initialState;
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      final next = DshAppState.fromMap(raw);
      if (next.revision <= _state.revision) return;
      setState(() => _state = next);
    });
    widget.bridge.loadPluginContent();
    _poll = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
  }

  @override
  void dispose() {
    _poll?.cancel();
    _sub?.cancel();
    super.dispose();
  }

  void _tick() {
    final conversation = _conversation;
    if (conversation == null) return;
    if (_expandedJobId != null) {
      final output = conversation.jobOutputs[_expandedJobId];
      if (output == null || output.running) {
        widget.bridge.loadJobOutput(_expandedJobId!);
      }
      return;
    }
    _ticks += 1;
    if (_ticks % 3 != 0) return;
    widget.bridge.loadPluginContent();
  }

  void _toggleJob(String? id) {
    setState(() => _expandedJobId = id);
    if (id != null) widget.bridge.loadJobOutput(id);
  }

  void _closeShell() {
    if (widget.onClose != null) {
      widget.onClose!();
    } else {
      Navigator.of(context).maybePop();
    }
  }

  void _openSubagent(DshSubagent subagent) {
    _closeShell();
    widget.bridge.openSubagent(
      subagent.id,
      title: (subagent.title?.isNotEmpty ?? false)
          ? subagent.title
          : subagent.displayName,
      mode: subagent.mode,
    );
  }

  void _runThenClose(VoidCallback action) {
    _closeShell();
    action();
  }

  @override
  Widget build(BuildContext context) {
    final conversation = _conversation;
    if (conversation == null) {
      return const SafeArea(
        child: SizedBox(height: 180, child: Center(child: Text('会话已关闭'))),
      );
    }
    final state = _state;
    final surfaces = state.surfaceStates;
    // Missing/absent surface states degrade entries explicitly instead of
    // presenting dead controls; legacy hosts without the closed map keep the
    // existing entries.
    bool surfaceAvailable(String key) =>
        surfaces.isEmpty || surfaces[key] != 'absent';
    final runtimePanelsAvailable = surfaceAvailable('runtimePanels');
    final feedbackAvailable = surfaceAvailable('feedback');
    final connected = conversation.connected;
    final running = conversation.running;
    final hostLabel =
        state.currentHost?.label ??
        state.credentials?.hostLabel ??
        'DeepSeek Harness';
    final workspace = _workspaceFor(conversation, state);
    String? cwd;
    for (final session in state.sessions) {
      if (session.sessionId == conversation.sessionId) {
        cwd = session.cwd;
        break;
      }
    }
    final summary = state.git.summary;
    final counts = summary?.counts;
    final branch = summary?.branch ?? '—';
    final changes = counts == null
        ? '—'
        : counts.clean
        ? '无改动'
        : '${counts.total} 处';
    final statusColor = !connected
        ? DshColors.warning
        : running
        ? DshColors.success
        : DshColors.primary;
    final statusLabel = connected ? (running ? '运行中' : '已连接') : '重连中';

    final presetLabel = state.agentPresetsUnavailable
        ? '—'
        : _presetLabel(
            conversation.agentPreset ??
                state.agentPresets
                    .where((item) => item.isDefault)
                    .map((item) => item.id)
                    .firstOrNull,
          );
    final modelLabel = conversation.modelCurrent?.label ?? '—';
    return SafeArea(
      top: false,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: widget.embedded
              ? double.infinity
              : MediaQuery.sizeOf(context).height * 0.86,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 8, 4),
              child: Row(
                children: [
                  const Expanded(
                    child: Text(
                      '会话工具',
                      style: TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  IconButton(
                    onPressed: _closeShell,
                    tooltip: '关闭',
                    icon: const Icon(Icons.close, size: 20),
                  ),
                ],
              ),
            ),
            Expanded(
              child: ListView(
                scrollCacheExtent: const ScrollCacheExtent.pixels(1200),
                padding: const EdgeInsets.fromLTRB(8, 0, 8, 16),
                children: [
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 4),
                    child: DshGlass(
                      level: DshGlassLevel.g2,
                      radius: 16,
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(
                                child: Text(
                                  conversation.displayTitle,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w600,
                                    height: 1.3,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              StatusDot(
                                online: connected,
                                color: statusColor,
                                label: statusLabel,
                              ),
                            ],
                          ),
                          DshDrawerInfoRow(
                            icon: Icons.computer,
                            label: '电脑',
                            value: hostLabel,
                          ),
                        ],
                      ),
                    ),
                  ),
                  const DshDrawerSectionLabel('环境'),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        DshDrawerInfoRow(
                          icon: Icons.folder_outlined,
                          label: '工作目录',
                          value: cwd?.isNotEmpty == true
                              ? cwd!
                              : (workspace?.path ?? '—'),
                        ),
                        DshDrawerInfoRow(
                          icon: Icons.auto_awesome_outlined,
                          label: '会话模式',
                          value: presetLabel,
                        ),
                        DshDrawerInfoRow(
                          icon: Icons.memory,
                          label: '模型',
                          value: modelLabel,
                        ),
                        DshDrawerInfoRow(
                          icon: Icons.call_split,
                          label: '分支',
                          value: workspace == null ? '—' : branch,
                        ),
                        DshDrawerInfoRow(
                          icon: Icons.difference_outlined,
                          label: '变更',
                          value: workspace == null ? '—' : changes,
                        ),
                        if (workspace == null)
                          const Padding(
                            padding: EdgeInsets.only(top: 4),
                            child: Text(
                              '未登记工作区',
                              style: TextStyle(
                                color: DshColors.textMuted,
                                fontSize: 11,
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 10, 12, 0),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: OutlinedButton.icon(
                        onPressed: () {
                          _closeShell();
                          widget.onOpenFloat();
                        },
                        icon: const Icon(
                          Icons.picture_in_picture_alt,
                          size: 16,
                        ),
                        label: const Text('在浮窗中查看插件内容'),
                        style: OutlinedButton.styleFrom(
                          visualDensity: VisualDensity.compact,
                          textStyle: const TextStyle(fontSize: 12),
                        ),
                      ),
                    ),
                  ),
                  PluginContentPanel(
                    bridge: widget.bridge,
                    conversation: conversation,
                    state: state,
                    expandedJobId: _expandedJobId,
                    onToggleJob: _toggleJob,
                    onOpenSubagent: _openSubagent,
                  ),
                  const DshDrawerSectionLabel('工具'),
                  DshDrawerItem(
                    icon: Icons.folder_open_outlined,
                    label: '文件',
                    subtitle: '工作区文件与 diff',
                    onTap: () => _runThenClose(widget.onOpenWorkspace),
                  ),
                  DshDrawerItem(
                    icon: Icons.terminal,
                    label: '终端',
                    subtitle: state.isAdmin ? '打开宿主终端' : '需要管理员权限',
                    trailing: state.isAdmin
                        ? null
                        : const Icon(
                            Icons.lock_outline,
                            size: 15,
                            color: DshColors.textMuted,
                          ),
                    onTap: () => _runThenClose(widget.onTerminal),
                  ),
                  DshDrawerItem(
                    icon: Icons.insights,
                    label: '变更',
                    subtitle: workspace == null ? '需要先登记工作区' : '分支与改动',
                    enabled: workspace != null,
                    onTap: () => _runThenClose(widget.onGit),
                  ),
                  DshDrawerItem(
                    icon: Icons.analytics_outlined,
                    label: '统计',
                    subtitle: '上下文、token 与回合',
                    onTap: () => _runThenClose(widget.onStats),
                  ),
                  if (runtimePanelsAvailable)
                    DshDrawerItem(
                      icon: Icons.travel_explore_outlined,
                      label: 'LSP 查询',
                      subtitle: '定义、引用、实现与悬停（只读）',
                      onTap: () {
                        showLspSheet(
                          context,
                          bridge: widget.bridge,
                          state: _state,
                          defaultWorkspaceRoot:
                              cwd ?? workspace?.path ?? '',
                        );
                        _closeShell();
                      },
                    ),
                  if (runtimePanelsAvailable)
                    DshDrawerItem(
                      icon: Icons.account_tree_outlined,
                      label: 'Cordis 运行时',
                      subtitle: '只读查询宿主与客户端契约',
                      onTap: () {
                        showCordisSheet(
                          context,
                          bridge: widget.bridge,
                          state: _state,
                        );
                        _closeShell();
                      },
                    ),
                  if (feedbackAvailable)
                    DshDrawerItem(
                      icon: Icons.rate_review_outlined,
                      label: '反馈',
                      subtitle: '消息与会话反馈 · 不进入模型上下文',
                      onTap: () {
                        final sessionId = _conversation?.sessionId ?? '';
                        if (sessionId.isEmpty) return;
                        showFeedbackSheet(
                          context,
                          bridge: widget.bridge,
                          state: _state,
                          sessionId: sessionId,
                        );
                        _closeShell();
                      },
                    ),
                  if (state.webUiUrl.isNotEmpty)
                    DshDrawerItem(
                      icon: Icons.public_outlined,
                      label: '电脑 Web 面板',
                      subtitle: '实验 · 完整 Web UI，需在电脑端登录',
                      onTap: () => _runThenClose(widget.onWebPanel),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  String _presetLabel(String? id) {
    if (id == null || id.isEmpty) return '默认模式';
    for (final preset in _state.agentPresets) {
      if (preset.id == id) return preset.displayName;
    }
    return id;
  }

  DshWorkspace? _workspaceFor(DshConversation conversation, DshAppState state) {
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
}
