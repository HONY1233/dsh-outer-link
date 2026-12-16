import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../bridge.dart';
import '../glass.dart';
import '../models.dart';
import '../plugins_status.dart';
import '../theme.dart';
import '../widgets.dart';
import 'workspace_screen.dart';

/// Full-screen "this computer" page: host info, workspaces, and plugins
/// grouped by runtime status instead of by origin.
class HostPage extends StatefulWidget {
  const HostPage({
    super.key,
    required this.bridge,
    required this.state,
    this.onOpenWorkspace,
  });

  final DshBridge bridge;
  final DshAppState state;
  final ValueChanged<DshWorkspace>? onOpenWorkspace;

  @override
  State<HostPage> createState() => _HostPageState();
}

class _HostPageState extends State<HostPage> {
  StreamSubscription<Map<String, dynamic>>? _sub;
  late DshAppState _state;

  @override
  void initState() {
    super.initState();
    _state = widget.state;
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      final next = DshAppState.fromMap(raw);
      if (next.revision <= _state.revision) return;
      setState(() => _state = next);
    });
    widget.bridge.loadPlugins();
    if (_state.workspaces.isEmpty) widget.bridge.refreshWorkspaces();
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  Future<void> _toggleEntry(DshPlugin plugin) async {
    if (!_state.isAdmin || plugin.locked) return;
    final confirmed = await showDshDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: Text(plugin.enabled ? '关闭插件？' : '启用插件？'),
        content: Text(
          '${plugin.title} 会立即在电脑端${plugin.enabled ? '卸载' : '加载'}，'
          '正在使用它的会话可能受影响。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(plugin.enabled ? '关闭' : '启用'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    try {
      await widget.bridge.setPluginEnabled(plugin.id, !plugin.enabled);
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  Future<void> _toggleBundle(DshPluginGroup group) async {
    final bundle = group.bundle;
    if (bundle == null || bundle.locked || !_state.isAdmin) return;
    final confirmed = await showDshDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: Text(bundle.enabled ? '关闭插件包？' : '启用插件包？'),
        content: Text(
          '「${group.title.isEmpty ? group.id : group.title}」中的插件会立即在电脑端'
          '${bundle.enabled ? '卸载' : '加载'}，正在使用它的会话可能受影响。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(bundle.enabled ? '关闭' : '启用'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    try {
      await widget.bridge.setPluginBundleEnabled(group.id, !bundle.enabled);
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  void _openWorkspace(DshWorkspace workspace) {
    if (widget.onOpenWorkspace != null) {
      widget.onOpenWorkspace!(workspace);
      return;
    }
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) =>
            WorkspaceScreen(bridge: widget.bridge, state: _state),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = _state;
    final host = state.currentHost;
    final hostName = host?.label ??
        state.credentials?.hostLabel ??
        '这台电脑';
    final origin = host?.origin ?? state.credentials?.baseUrl ?? '';
    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: DshGlassAppBar(
          leading: IconButton(
            onPressed: () => Navigator.of(context).maybePop(),
            tooltip: '返回',
            icon: const Icon(Icons.arrow_back),
          ),
          title: const Text('这台电脑'),
          actions: [
            IconButton(
              onPressed: () => widget.bridge.loadPlugins(refresh: true),
              tooltip: '刷新插件',
              icon: const Icon(Icons.refresh, size: 22),
            ),
          ],
        ),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 32),
          children: [
            DshGlass(
              radius: 16,
              padding: const EdgeInsets.all(14),
              child: Row(
                children: [
                  const Icon(Icons.computer, size: 22, color: DshColors.primary),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          hostName,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          origin,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            color: DshColors.textMuted,
                            fontSize: 11.5,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          '${scopeLabel(state.myScope)} · 智能连接${state.credentials?.autoTransport == true || state.credentials?.tunnelEnabled == true ? '已开启' : '已关闭'}',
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
            const SizedBox(height: 16),
            Row(
              children: [
                const Expanded(child: SectionLabel('工作区')),
                Text(
                  '${state.workspaces.length}',
                  style: const TextStyle(color: DshColors.textMuted, fontSize: 12),
                ),
              ],
            ),
            const SizedBox(height: 6),
            if (state.workspaces.isEmpty)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 8),
                child: Text(
                  '未登记工作区',
                  style: TextStyle(color: DshColors.textMuted, fontSize: 12),
                ),
              )
            else
              for (final workspace in state.workspaces)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: DshGlass(
                    radius: 14,
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    child: ListTile(
                      dense: true,
                      leading: const Icon(Icons.folder_outlined, size: 20),
                      title: Text(
                        workspace.title.isEmpty ? workspace.path : workspace.title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      subtitle: Text(
                        workspace.path,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      trailing: Text('${workspace.sessionIds.length}'),
                      onTap: () => _openWorkspace(workspace),
                    ),
                  ),
                ),
            const SizedBox(height: 12),
            Row(
              children: [
                const Expanded(child: SectionLabel('插件')),
                Text(
                  state.pluginsLoading
                      ? '同步中'
                      : '${state.plugins.length} 个 · 按状态分组',
                  style: const TextStyle(color: DshColors.textMuted, fontSize: 11.5),
                ),
              ],
            ),
            const SizedBox(height: 4),
            if (state.pluginsUnavailable)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 16),
                child: Text(
                  '当前宿主不支持插件清单',
                  style: TextStyle(color: DshColors.textMuted, fontSize: 12),
                ),
              )
            else ...[
              if (state.pluginsError != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: ErrorBanner(
                    state.pluginsError!,
                    onRetry: () => widget.bridge.loadPlugins(refresh: true),
                  ),
                ),
              if (!state.isAdmin)
                const Padding(
                  padding: EdgeInsets.only(bottom: 8),
                  child: Text(
                    '当前设备只能查看插件；开关需要管理员设备。',
                    style: TextStyle(color: DshColors.textMuted, fontSize: 12),
                  ),
                ),
              PluginStatusGroups(
                groups: state.pluginGroups,
                items: state.plugins,
                revision: state.pluginRevision,
                isAdmin: state.isAdmin,
                togglingId: state.pluginTogglingId,
                onToggleEntry: _toggleEntry,
                onToggleBundle: _toggleBundle,
              ),
            ],
          ],
        ),
      ),
    );
  }
}
