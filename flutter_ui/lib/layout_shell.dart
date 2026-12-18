import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'drawers.dart';
import 'glass.dart';
import 'models.dart';
import 'session_list_panel.dart';
import 'theme.dart';

/// Glass panel used by the overlay navigation and context shells. It stops
/// above the ConnectionDock because the conversation screen owns both in one
/// Stack/Column layout.
class DshGlassPanel extends StatelessWidget {
  const DshGlassPanel({
    super.key,
    required this.child,
    this.end = false,
    this.width,
  });

  final Widget child;
  final bool end;
  final double? width;

  @override
  Widget build(BuildContext context) {
    final screenWidth = MediaQuery.sizeOf(context).width;
    final preferred = width ?? (end ? 368.0 : 344.0);
    final computed = math.min(screenWidth, math.max(280.0, math.min(preferred, screenWidth * 0.85)));
    final radius = Radius.circular(24);
    return SizedBox(
      width: computed,
      child: DshGlass(
        level: DshGlassLevel.g1,
        borderRadius: end
            ? BorderRadius.horizontal(left: radius)
            : BorderRadius.horizontal(right: radius),
        child: SafeArea(bottom: false, child: child),
      ),
    );
  }
}

/// Left navigation shell: host switch row, session list, and the two
/// full-screen entries. It deliberately reads zero connection summary fields.
class NavShell extends StatelessWidget {
  const NavShell({
    super.key,
    required this.bridge,
    required this.state,
    required this.onOpenSession,
    required this.onOpenHostPage,
    required this.onOpenSettingsPage,
    required this.onManageHosts,
    required this.onNewSession,
    this.onClose,
  });

  final DshBridge bridge;
  final DshAppState state;
  final ValueChanged<String> onOpenSession;
  final VoidCallback onOpenHostPage;
  final VoidCallback onOpenSettingsPage;
  final VoidCallback onManageHosts;
  final VoidCallback onNewSession;
  final VoidCallback? onClose;

  void _run(VoidCallback action) {
    onClose?.call();
    action();
  }

  @override
  Widget build(BuildContext context) {
    final host = state.currentHost;
    final title = host?.label ?? state.credentials?.hostLabel ?? '我的电脑';
    final rtl = Directionality.of(context) == TextDirection.rtl;
    return DshGlassPanel(
      end: rtl,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 6, 4),
            child: Row(
              children: [
                const Icon(Icons.hub_outlined, size: 18, color: DshColors.primary),
                const SizedBox(width: 8),
                const Expanded(
                  child: Text(
                    'DeepSeek Harness',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
                  ),
                ),
                if (onClose != null)
                  IconButton(
                    onPressed: onClose,
                    tooltip: '关闭导航',
                    icon: const Icon(Icons.close, size: 20),
                  ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8),
            child: Semantics(
              button: true,
              excludeSemantics: true,
              label: '$title，双击切换电脑，切换主机',
              child: InkWell(
                onTap: onManageHosts,
                borderRadius: BorderRadius.circular(14),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 48),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                    child: Row(
                      children: [
                        const Icon(Icons.computer, size: 18, color: DshColors.primary),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                        const Text(
                          '切换',
                          style: TextStyle(color: DshColors.textMuted, fontSize: 11.5),
                        ),
                        const Icon(
                          Icons.expand_more,
                          size: 18,
                          color: DshColors.textMuted,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8),
            child: DshDrawerItem(
              icon: Icons.add,
              label: '新建会话',
              enabled: !state.creatingSession,
              onTap: () => _run(onNewSession),
            ),
          ),
          Expanded(
            child: SingleChildScrollView(
              child: SessionListPanel(
                bridge: bridge,
                state: state,
                shrinkWrap: true,
                onOpenSession: (sessionId) {
                  onClose?.call();
                  onOpenSession(sessionId);
                },
              ),
            ),
          ),
          const Divider(height: 1),
          Padding(
            padding: const EdgeInsets.fromLTRB(8, 4, 8, 8),
            child: Column(
              children: [
                DshDrawerItem(
                  icon: Icons.computer_outlined,
                  label: '这台电脑',
                  onTap: () => _run(onOpenHostPage),
                ),
                DshDrawerItem(
                  icon: Icons.settings_outlined,
                  label: '设置',
                  onTap: () => _run(onOpenSettingsPage),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Right shell that hosts the previously existing session tools content.
class RightDrawerShell extends StatelessWidget {
  const RightDrawerShell({
    super.key,
    required this.child,
    this.onClose,
  });

  final Widget child;
  final VoidCallback? onClose;

  @override
  Widget build(BuildContext context) {
    final rtl = Directionality.of(context) == TextDirection.rtl;
    return DshGlassPanel(
      end: !rtl,
      child: child,
    );
  }
}

/// Read-only workspace / mode / model summary above the composer. Tapping the
/// row opens the right context panel; individual selectors remain available
/// inside the panel / composer.
class SessionConfigBar extends StatelessWidget {
  const SessionConfigBar({
    super.key,
    required this.state,
    required this.conversation,
    required this.onOpenRightDrawer,
    this.onOpenMode,
    this.onOpenModel,
    this.onOpenPermission,
  });

  final DshAppState state;
  final DshConversation conversation;
  final VoidCallback onOpenRightDrawer;
  final VoidCallback? onOpenMode;
  final VoidCallback? onOpenModel;
  final VoidCallback? onOpenPermission;

  DshWorkspace? _workspace() {
    for (final w in state.workspaces) {
      if (w.sessionIds.contains(conversation.sessionId)) return w;
    }
    for (final s in state.sessions) {
      if (s.sessionId != conversation.sessionId) continue;
      final cwd = s.cwd;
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
    return null;
  }

  String _presetName(String? id) {
    if (id == null || id.isEmpty) return '默认模式';
    for (final preset in state.agentPresets) {
      if (preset.id == id) return preset.displayName;
    }
    return id;
  }

  String? _permissionLabel() {
    if (!state.permissionPresetsAvailable || state.permissionPresets.isEmpty) {
      return null;
    }
    final wanted = state.permissionPresetCurrent ?? state.permissionPresetDefault;
    if (wanted != null && wanted.isNotEmpty) {
      for (final preset in state.permissionPresets) {
        if (preset.value == wanted) {
          return preset.name.isEmpty ? preset.value : preset.name;
        }
      }
      return wanted;
    }
    final first = state.permissionPresets.first;
    return first.name.isEmpty ? first.value : first.name;
  }

  @override
  Widget build(BuildContext context) {
    final workspace = _workspace();
    final workspaceLabel = workspace == null
        ? '默认工作目录'
        : (workspace.title.isEmpty ? workspace.path : workspace.title);
    final preset = state.agentPresetsUnavailable
        ? null
        : _presetName(
            conversation.agentPreset ??
                state.agentPresets
                    .where((item) => item.isDefault)
                    .map((item) => item.id)
                    .firstOrNull,
          );
    final model = conversation.modelCurrent?.label;
    final permission = _permissionLabel();
    final locked =
        !conversation.blank || conversation.running || !state.isAdmin;
    final summary = [
      workspaceLabel,
      ?preset,
      if (model != null && model.isNotEmpty) model,
      if (permission != null) '权限：$permission',
    ].join(' · ');
    final semanticParts = <String>[
      workspaceLabel,
      ?preset,
      if (model != null && model.isNotEmpty) model,
      if (permission != null) '权限 $permission',
    ];
    final semantics =
        '会话配置：${semanticParts.join('，')}，'
        '${locked ? '已锁定' : '可更改'}；打开会话上下文';
    return Semantics(
      button: true,
      excludeSemantics: true,
      label: semantics,
      child: InkWell(
        onTap: onOpenRightDrawer,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 12, 4),
            child: Row(
              children: [
                const Icon(Icons.tune, size: 16, color: DshColors.textMuted),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    summary,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 11.5,
                      color: locked ? DshColors.textMuted : DshColors.text,
                    ),
                  ),
                ),
                if (permission != null && onOpenPermission != null)
                  Semantics(
                    button: true,
                    label: '切换权限预设，当前 $permission',
                    child: IconButton(
                      tooltip: '切换权限预设',
                      onPressed: onOpenPermission,
                      icon: const Icon(Icons.shield_outlined, size: 16),
                      color: DshColors.textMuted,
                      padding: const EdgeInsets.all(6),
                      constraints: const BoxConstraints(minWidth: 32, minHeight: 32),
                      visualDensity: VisualDensity.compact,
                    ),
                  ),
                if (locked)
                  const Padding(
                    padding: EdgeInsets.only(left: 6),
                    child: Icon(Icons.lock_outline, size: 14, color: DshColors.textMuted),
                  ),
                const Icon(
                  Icons.chevron_right,
                  size: 18,
                  color: DshColors.textMuted,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
