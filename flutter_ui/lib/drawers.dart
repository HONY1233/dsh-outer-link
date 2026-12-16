import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'glass.dart';
import 'models.dart';
import 'theme.dart';
import 'widgets.dart';
import 'workspace_filter.dart';

/// A full-height glass drawer. The [Scaffold] still owns the scrim and the
/// open/close animation; this widget only paints the inner surface.
class DshGlassDrawer extends StatelessWidget {
  const DshGlassDrawer({super.key, required this.child, this.end = false});

  final Widget child;
  final bool end;

  @override
  Widget build(BuildContext context) {
    final screenWidth = MediaQuery.sizeOf(context).width;
    final maxWidth = end ? 368.0 : 344.0;
    // Keep a visible scrim even on 320dp phones, where the default 304dp
    // Material drawer would otherwise cover the whole screen.
    final width = math.min(maxWidth, screenWidth * 0.88);
    final radius = Radius.circular(24);
    return Drawer(
      width: width,
      backgroundColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      shape: const RoundedRectangleBorder(),
      child: DshGlass(
        level: DshGlassLevel.g1,
        borderRadius: end
            ? BorderRadius.horizontal(left: radius)
            : BorderRadius.horizontal(right: radius),
        child: SafeArea(child: child),
      ),
    );
  }
}

/// Brand / context header used at the top of both drawers.
class DshDrawerHeader extends StatelessWidget {
  const DshDrawerHeader({
    super.key,
    required this.icon,
    required this.title,
    this.subtitle,
    this.onClose,
    this.closeTooltip = '关闭',
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final VoidCallback? onClose;
  final String closeTooltip;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 14, 8, 10),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: DshColors.primary.withValues(alpha: 0.14),
              borderRadius: BorderRadius.circular(13),
              border: Border.all(
                color: DshColors.primary.withValues(alpha: 0.28),
              ),
            ),
            child: Icon(icon, size: 20, color: DshColors.primary),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                    height: 1.2,
                  ),
                ),
                if (subtitle != null) ...[
                  const SizedBox(height: 3),
                  Text(
                    subtitle!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 11,
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (onClose != null)
            IconButton(
              onPressed: onClose,
              tooltip: closeTooltip,
              icon: const Icon(Icons.close, size: 20),
            ),
        ],
      ),
    );
  }
}

/// Small uppercase-ish label that separates drawer groups.
class DshDrawerSectionLabel extends StatelessWidget {
  const DshDrawerSectionLabel(this.label, {super.key, this.trailing});

  final String label;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 18, 12, 6),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: const TextStyle(
                color: DshColors.textMuted,
                fontSize: 11,
                fontWeight: FontWeight.w600,
                letterSpacing: 0.7,
              ),
            ),
          ),
          ?trailing,
        ],
      ),
    );
  }
}

/// A 48dp navigation row with an optional selected state.
class DshDrawerItem extends StatelessWidget {
  const DshDrawerItem({
    super.key,
    required this.icon,
    required this.label,
    this.subtitle,
    this.trailing,
    this.selected = false,
    this.destructive = false,
    this.enabled = true,
    this.onTap,
  });

  final IconData icon;
  final String label;
  final String? subtitle;
  final Widget? trailing;
  final bool selected;
  final bool destructive;
  final bool enabled;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final foreground = !enabled
        ? DshColors.textMuted.withValues(alpha: 0.55)
        : destructive
        ? DshColors.danger
        : selected
        ? DshColors.primary
        : DshColors.text;
    return MergeSemantics(
      child: Semantics(
        button: onTap != null,
        selected: selected,
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            onTap: enabled ? onTap : null,
            borderRadius: BorderRadius.circular(14),
            child: AnimatedContainer(
              duration: DshMotion.fast,
              curve: Curves.easeOutCubic,
              constraints: const BoxConstraints(minHeight: 48),
              margin: const EdgeInsets.symmetric(vertical: 1),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: selected
                    ? DshColors.primary.withValues(alpha: 0.12)
                    : Colors.transparent,
                borderRadius: BorderRadius.circular(14),
                border: selected
                    ? Border.all(
                        color: DshColors.primary.withValues(alpha: 0.22),
                      )
                    : null,
              ),
              child: Row(
                children: [
                  Icon(icon, size: 20, color: foreground),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: foreground,
                            fontSize: 14,
                            fontWeight: selected
                                ? FontWeight.w600
                                : FontWeight.w500,
                            height: 1.25,
                          ),
                        ),
                        if (subtitle != null) ...[
                          const SizedBox(height: 2),
                          Text(
                            subtitle!,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 11,
                              height: 1.2,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  if (trailing != null) ...[
                    const SizedBox(width: 8),
                    trailing!,
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Compact current-computer card shared by both drawers.
class DshDrawerHostCard extends StatelessWidget {
  const DshDrawerHostCard({super.key, required this.state, this.onTap});

  final DshAppState state;
  final VoidCallback? onTap;

  String _signalWord(int signal) => switch (signal) {
    0 => '无信号',
    1 => '弱',
    2 => '中',
    _ => '强',
  };

  @override
  Widget build(BuildContext context) {
    final conversation = state.conversation;
    final connection = state.connection;
    final credentials = state.credentials;
    // The Kotlin connection summary is the source of truth: it only reports
    // online after the link + credential were verified, so a stale stream flag
    // cannot paint a green host card over an unusable connection.
    final online = credentials != null && connection.connected;
    final running = conversation?.running ?? false;
    final host = state.currentHost;
    final title =
        host?.label ?? credentials?.hostLabel ?? 'DeepSeek Harness';
    final origin = host?.origin ?? credentials?.baseUrl ?? '';
    final signal = online ? connection.signal : 0;
    final String modeText;
    if (online) {
      modeText = connection.label;
    } else if (connection.peerState == 'revoked' ||
        connection.reason == 'peer-revoked') {
      modeText = '需重新配对';
    } else if (connection.channel == 'switching' ||
        connection.reason == 'route-change') {
      modeText = '正在切换线路';
    } else if (connection.phase == 'connecting') {
      modeText = '连接中';
    } else if (conversation != null || connection.phase == 'recovering') {
      modeText = '重连中';
    } else {
      modeText = '未连接';
    }
    final latency = online ? connection.latencyMs : null;
    final meta = [
      modeText,
      if (latency != null) '${latency}ms',
      if (running) '运行中',
      scopeLabel(state.myScope),
    ].join(' · ');
    final semanticLabel =
        '$title，信号${_signalWord(signal)}，$meta${onTap != null ? '，双击切换电脑' : ''}';

    return DshGlass(
      level: DshGlassLevel.g2,
      radius: 16,
      padding: const EdgeInsets.all(12),
      child: Semantics(
        button: onTap != null,
        label: semanticLabel,
        child: ExcludeSemantics(
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(
                      Icons.computer,
                      size: 18,
                      color: DshColors.primary,
                    ),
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
                    const SizedBox(width: 6),
                    DshSignalBars(signal: signal),
                  ],
                ),
                const SizedBox(height: 7),
                Text(
                  meta,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: online ? DshColors.text : DshColors.textMuted,
                    fontSize: 11.5,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  origin,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: DshColors.textMuted,
                    fontSize: 11,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// A label/value line for the right-hand context drawer.
class DshDrawerInfoRow extends StatelessWidget {
  const DshDrawerInfoRow({
    super.key,
    required this.icon,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Row(
        children: [
          Icon(icon, size: 14, color: DshColors.textMuted),
          const SizedBox(width: 7),
          Text(
            label,
            style: const TextStyle(color: DshColors.textMuted, fontSize: 11),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.right,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 12, height: 1.2),
            ),
          ),
        ],
      ),
    );
  }
}

/// Global navigation: computer switcher, primary destinations and recent
/// sessions. Screen-specific actions are injected as callbacks so this widget
/// never owns the session lifecycle.
class DshLeftDrawer extends StatelessWidget {
  const DshLeftDrawer({
    super.key,
    required this.state,
    required this.onNewSession,
    required this.onOpenPlugins,
    required this.onOpenWorkspace,
    required this.onOpenSettings,
    required this.onManageHosts,
    required this.onSelectWorkspace,
  });

  final DshAppState state;
  final VoidCallback onNewSession;
  final VoidCallback onOpenPlugins;
  final VoidCallback onOpenWorkspace;
  final VoidCallback onOpenSettings;
  final VoidCallback onManageHosts;
  final ValueChanged<String?> onSelectWorkspace;

  void _closeThen(BuildContext context, VoidCallback action) {
    Scaffold.of(context).closeDrawer();
    action();
  }

  void _showAutomation(BuildContext context) {
    Scaffold.of(context).closeDrawer();
    showDshSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (_) => const SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              title: Text(
                '自动化任务',
                style: TextStyle(fontWeight: FontWeight.w600),
              ),
              subtitle: Text('手机端暂不支持定时任务，请在电脑端管理。'),
            ),
            SizedBox(height: 12),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final online = state.conversation?.connected ?? !state.sessionsLoading;
    final workspaceCount = state.workspaces.fold<int>(
      0,
      (sum, workspace) => sum + workspace.sessionIds.length,
    );
    return DshGlassDrawer(
      child: Column(
        children: [
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(8, 4, 8, 12),
              children: [
                const DshDrawerHeader(
                  icon: Icons.hub_outlined,
                  title: 'DeepSeek Harness',
                  subtitle: '移动控制台',
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: DshDrawerHostCard(
                    state: state,
                    onTap: () => _closeThen(context, onManageHosts),
                  ),
                ),
                if (state.isAdmin)
                  DshDrawerItem(
                    icon: Icons.add,
                    label: '新建会话',
                    subtitle: '选择工作区后开始',
                    trailing: state.creatingSession
                        ? const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(strokeWidth: 1.6),
                          )
                        : null,
                    enabled: !state.creatingSession,
                    onTap: () => _closeThen(context, onNewSession),
                  ),
                const DshDrawerSectionLabel('全局面板'),
                DshDrawerItem(
                  icon: Icons.extension_outlined,
                  label: '插件',
                  subtitle: '电脑端已安装的插件',
                  onTap: () => _closeThen(context, onOpenPlugins),
                ),
                DshDrawerItem(
                  icon: Icons.schedule_outlined,
                  label: '自动化任务',
                  subtitle: '请在电脑端管理',
                  onTap: () => _showAutomation(context),
                ),
                const DshDrawerSectionLabel('工作区'),
                ValueListenableBuilder<String?>(
                  valueListenable: dshWorkspaceFilter,
                  builder: (context, selected, _) => Column(
                    children: [
                      DshDrawerItem(
                        icon: Icons.apps,
                        label: '全部工作区',
                        selected: selected == null,
                        trailing: Text(
                          '$workspaceCount',
                          style: const TextStyle(
                            color: DshColors.textMuted,
                            fontSize: 11,
                          ),
                        ),
                        onTap: () =>
                            _closeThen(context, () => onSelectWorkspace(null)),
                      ),
                      for (final workspace in state.workspaces)
                        DshDrawerItem(
                          icon: Icons.folder_outlined,
                          label: workspace.title.isEmpty
                              ? workspace.path
                              : workspace.title,
                          subtitle: workspace.path,
                          selected: selected == workspace.workspaceId,
                          trailing: Text(
                            '${workspace.sessionIds.length}',
                            style: const TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 11,
                            ),
                          ),
                          onTap: () => _closeThen(
                            context,
                            () => onSelectWorkspace(workspace.workspaceId),
                          ),
                        ),
                      if (state.workspaces.isEmpty)
                        const Padding(
                          padding: EdgeInsets.fromLTRB(12, 4, 12, 8),
                          child: Text(
                            '未登记工作区',
                            style: TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 12,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
                DshDrawerItem(
                  icon: Icons.folder_open_outlined,
                  label: '管理工作区',
                  subtitle: '浏览文件与 Git',
                  onTap: () => _closeThen(context, onOpenWorkspace),
                ),
              ],
            ),
          ),
          const Divider(height: 1),
          Padding(
            padding: const EdgeInsets.fromLTRB(8, 4, 8, 0),
            child: DshDrawerItem(
              icon: Icons.settings_outlined,
              label: '设置',
              onTap: () => _closeThen(context, onOpenSettings),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 4, 16, 12),
            child: Row(
              children: [
                ValueListenableBuilder<String>(
                  valueListenable: dshAppVersion,
                  builder: (context, version, _) => Expanded(
                    child: Text(
                      version.isEmpty
                          ? 'DeepSeek Harness'
                          : 'DeepSeek Harness $version',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: DshColors.textMuted,
                        fontSize: 10,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                StatusDot(
                  online: online,
                  label: state.sessionsLoading ? '同步中' : (online ? '在线' : '离线'),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
