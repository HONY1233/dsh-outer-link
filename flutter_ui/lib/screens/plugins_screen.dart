import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../bridge.dart';
import '../glass.dart';
import '../models.dart';
import '../theme.dart';
import '../widgets.dart';

/// Installed plugins on the paired computer.
///
/// The list mirrors the desktop plugin panel: display fields only, with an
/// admin-only switch. Toggling reloads the plugin on the desktop immediately,
/// so the switch asks for confirmation first.
class PluginsScreen extends StatefulWidget {
  const PluginsScreen({super.key, required this.bridge, required this.state});

  final DshBridge bridge;
  final DshAppState state;

  @override
  State<PluginsScreen> createState() => _PluginsScreenState();
}

class _PluginsScreenState extends State<PluginsScreen> {
  StreamSubscription<Map<String, dynamic>>? _sub;
  late DshAppState _state;
  final Set<String> _expanded = <String>{};
  final Set<String> _seenGroups = <String>{};

  @override
  void initState() {
    super.initState();
    _state = widget.state;
    _syncGroups(_state.pluginGroups);
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      final next = DshAppState.fromMap(raw);
      _syncGroups(next.pluginGroups);
      setState(() => _state = next);
    });
    widget.bridge.loadPlugins();
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  void _syncGroups(List<DshPluginGroup> groups) {
    for (final group in groups) {
      if (_seenGroups.add(group.id) && group.defaultExpanded) {
        _expanded.add(group.id);
      }
    }
  }

  Future<void> _toggle(DshPlugin plugin) async {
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
    if (confirmed != true || !mounted) return;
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
          '「${group.title}」中的插件会立即在电脑端${bundle.enabled ? '卸载' : '加载'}，'
          '正在使用它的会话可能受影响。',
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
    if (confirmed != true || !mounted) return;
    try {
      await widget.bridge.setPluginBundleEnabled(group.id, !bundle.enabled);
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final grouped = _state.pluginGroups.isNotEmpty;
    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: DshGlassAppBar(
          leading: IconButton(
            onPressed: () => Navigator.of(context).pop(),
            tooltip: '返回',
            icon: const Icon(Icons.arrow_back),
          ),
          title: const Text('插件'),
          actions: [
            IconButton(
              onPressed: _state.pluginsLoading
                  ? null
                  : () => widget.bridge.loadPlugins(refresh: true),
              tooltip: '刷新插件',
              icon: const Icon(Icons.refresh, size: 22),
            ),
          ],
        ),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
          children: [
            if (_state.pluginsUnavailable)
              const _Notice(
                icon: Icons.extension_off_outlined,
                title: '当前宿主不支持插件清单',
                body: '升级电脑端插件后，这里会显示已安装插件并支持开关。',
              )
            else if (_state.pluginsError != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: ErrorBanner(
                  _state.pluginsError!,
                  onRetry: () => widget.bridge.loadPlugins(refresh: true),
                ),
              ),
            if (!_state.isAdmin && !_state.pluginsUnavailable)
              const Padding(
                padding: EdgeInsets.only(bottom: 12),
                child: Text(
                  '当前设备只能查看插件；开关需要管理员设备。',
                  style: TextStyle(color: DshColors.textMuted, fontSize: 12),
                ),
              ),
            if (_state.plugins.isEmpty &&
                _state.pluginGroups.isEmpty &&
                _state.pluginsLoading)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 40),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (!grouped &&
                _state.plugins.isEmpty &&
                !_state.pluginsUnavailable)
              const _Notice(
                icon: Icons.extension_outlined,
                title: '没有可展示的插件',
                body: '只有带展示信息的插件会出现在这里，核心模块不列出。',
              )
            else if (grouped)
              ..._buildGrouped(context)
            else
              for (final plugin in _state.plugins)
                Padding(
                  padding: const EdgeInsets.only(bottom: DshSpace.listGap),
                  child: _PluginCard(
                    plugin: plugin,
                    admin: _state.isAdmin,
                    toggling: _state.pluginTogglingId == plugin.id,
                    onToggle: () => _toggle(plugin),
                  ),
                ),
          ],
        ),
      ),
    );
  }

  List<Widget> _buildGrouped(BuildContext context) {
    final groups = _state.pluginGroups;
    final gateway = groups.where((group) => group.kind == 'gateway');
    final official = groups.where((group) => group.kind == 'official');
    final installed = groups.where((group) => group.kind == 'installed');
    final children = <Widget>[];

    for (final group in gateway) {
      for (final plugin in group.items) {
        children.add(
          Padding(
            padding: const EdgeInsets.only(bottom: DshSpace.listGap),
            child: _PluginCard(
              plugin: plugin,
              admin: _state.isAdmin,
              toggling: _state.pluginTogglingId == plugin.id,
              onToggle: () => _toggle(plugin),
            ),
          ),
        );
      }
    }

    if (official.isNotEmpty) {
      children.add(const SizedBox(height: 4));
      children.add(const SectionLabel('官方插件'));
      children.add(const SizedBox(height: 8));
      for (final group in official) {
        children.add(
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: _PluginGroupCard(
              group: group,
              expanded: _expanded.contains(group.id),
              admin: _state.isAdmin,
              busy:
                  _state.pluginTogglingId == 'bundle:${group.id}' ||
                  group.items.any(
                    (item) => _state.pluginTogglingId == item.id,
                  ),
              togglingBundle:
                  _state.pluginTogglingId == 'bundle:${group.id}',
              togglingId: _state.pluginTogglingId,
              onToggleExpanded: () => setState(() {
                if (!_expanded.remove(group.id)) _expanded.add(group.id);
              }),
              onToggleBundle: () => _toggleBundle(group),
              onTogglePlugin: _toggle,
            ),
          ),
        );
      }
    }

    children.add(const SizedBox(height: 14));
    children.add(const SectionLabel('自己安装的插件'));
    children.add(const SizedBox(height: 8));
    if (installed.isEmpty) {
      children.add(
        const _Notice(
          icon: Icons.add_box_outlined,
          title: '还没有自己安装的插件',
          body: '可在电脑端插件管理中安装第三方插件，安装后会显示在这里并支持开关。',
        ),
      );
    } else {
      for (final group in installed) {
        children.add(
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: _PluginGroupCard(
              group: group,
              expanded: _expanded.contains(group.id),
              admin: _state.isAdmin,
              busy:
                  _state.pluginTogglingId == 'bundle:${group.id}' ||
                  group.items.any(
                    (item) => _state.pluginTogglingId == item.id,
                  ),
              togglingBundle:
                  _state.pluginTogglingId == 'bundle:${group.id}',
              togglingId: _state.pluginTogglingId,
              onToggleExpanded: () => setState(() {
                if (!_expanded.remove(group.id)) _expanded.add(group.id);
              }),
              onToggleBundle: () => _toggleBundle(group),
              onTogglePlugin: _toggle,
            ),
          ),
        );
      }
    }
    return children;
  }
}

/// Collapsible plugin category/bundle header with an optional bundle switch.
class _PluginGroupCard extends StatelessWidget {
  const _PluginGroupCard({
    required this.group,
    required this.expanded,
    required this.admin,
    required this.busy,
    required this.togglingBundle,
    required this.togglingId,
    required this.onToggleExpanded,
    required this.onToggleBundle,
    required this.onTogglePlugin,
  });

  final DshPluginGroup group;
  final bool expanded;
  final bool admin;
  final bool busy;
  final bool togglingBundle;
  final String? togglingId;
  final VoidCallback onToggleExpanded;
  final VoidCallback onToggleBundle;
  final ValueChanged<DshPlugin> onTogglePlugin;

  String get _summary {
    final count = group.items.length;
    final failed = group.failedCount;
    if (failed > 0) return '$count · $failed 异常';
    if (group.activeCount > 0) return '$count · ${group.activeCount} 运行中';
    return '$count · 未运行';
  }

  @override
  Widget build(BuildContext context) {
    final bundle = group.bundle;
    return DshGlass(
      level: DshGlassLevel.g2,
      radius: 16,
      padding: const EdgeInsets.fromLTRB(8, 4, 8, 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Semantics(
                  key: ValueKey('plugin-group-toggle:${group.id}'),
                  button: true,
                  expanded: expanded,
                  label: '${group.title}，$expandedLabel',
                  child: InkWell(
                    onTap: onToggleExpanded,
                    borderRadius: BorderRadius.circular(12),
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(4, 8, 4, 8),
                      child: Row(
                        children: [
                          Icon(
                            expanded ? Icons.expand_less : Icons.expand_more,
                            size: 20,
                            color: DshColors.textMuted,
                          ),
                          const SizedBox(width: 4),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  group.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  _summary,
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
                        ],
                      ),
                    ),
                  ),
                ),
              ),
              if (bundle != null)
                Padding(
                  padding: const EdgeInsets.only(right: 4),
                  child: Semantics(
                    label: '${bundle.enabled ? '关闭' : '启用'}${group.title}插件包',
                    child: togglingBundle
                        ? const Padding(
                            padding: EdgeInsets.all(10),
                            child: SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 1.8),
                            ),
                          )
                        : Switch(
                            key: ValueKey('plugin-group-switch:${group.id}'),
                            value: bundle.enabled,
                            onChanged: admin && !bundle.locked && !busy
                                ? (_) => onToggleBundle()
                                : null,
                          ),
                  ),
                ),
            ],
          ),
          if (expanded) ...[
            if (group.description.isNotEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(10, 0, 10, 6),
                child: Text(
                  group.description,
                  style: const TextStyle(
                    color: DshColors.textMuted,
                    fontSize: 11.5,
                    height: 1.35,
                  ),
                ),
              ),
            if (bundle != null && !bundle.enabled)
              const Padding(
                padding: EdgeInsets.fromLTRB(10, 0, 10, 6),
                child: Text(
                  '插件包已关闭，打开右上角开关以启用其中的组件。',
                  style: TextStyle(color: DshColors.textMuted, fontSize: 11),
                ),
              ),
            for (final plugin in group.items)
              Padding(
                padding: const EdgeInsets.only(bottom: DshSpace.listGap),
                child: _PluginCard(
                  plugin: plugin,
                  admin: admin,
                  toggling: togglingId == plugin.id,
                  onToggle: () => onTogglePlugin(plugin),
                ),
              ),
          ],
        ],
      ),
    );
  }

  String get expandedLabel => expanded ? '已展开' : '已折叠';
}

class _PluginCard extends StatelessWidget {
  const _PluginCard({
    required this.plugin,
    required this.admin,
    required this.toggling,
    required this.onToggle,
  });

  final DshPlugin plugin;
  final bool admin;
  final bool toggling;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) {
    final color = switch (plugin.phase) {
      'active' => DshColors.success,
      'failed' => DshColors.danger,
      'loading' || 'pending' || 'unloading' => DshColors.warning,
      _ => DshColors.textMuted,
    };
    return DshGlass(
      level: DshGlassLevel.g2,
      padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
      child: MergeSemantics(
        child: Semantics(
          toggled: plugin.enabled,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _PluginIcon(plugin: plugin),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      plugin.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    if (plugin.description.isNotEmpty) ...[
                      const SizedBox(height: 3),
                      Text(
                        plugin.description,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: DshColors.textMuted,
                          fontSize: 11.5,
                          height: 1.35,
                        ),
                      ),
                    ],
                    const SizedBox(height: 5),
                    Row(
                      children: [
                        Container(
                          width: 6,
                          height: 6,
                          decoration: BoxDecoration(
                            color: color,
                            shape: BoxShape.circle,
                          ),
                        ),
                        const SizedBox(width: 5),
                        Text(
                          plugin.statusLabel,
                          style: TextStyle(color: color, fontSize: 11),
                        ),
                        if (plugin.protected) ...[
                          const SizedBox(width: 8),
                          const Text(
                            '连接依赖 · 不可关闭',
                            style: TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 11,
                            ),
                          ),
                        ] else if (plugin.readOnly) ...[
                          const SizedBox(width: 8),
                          const Text(
                            '电脑端管理',
                            style: TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 11,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 6),
              if (toggling)
                const Padding(
                  padding: EdgeInsets.all(10),
                  child: SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 1.8),
                  ),
                )
              else
                Switch(
                  key: ValueKey('plugin-switch:${plugin.id}'),
                  value: plugin.enabled,
                  onChanged: admin && !plugin.locked
                      ? (_) => onToggle()
                      : null,
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PluginIcon extends StatelessWidget {
  const _PluginIcon({required this.plugin});

  final DshPlugin plugin;

  @override
  Widget build(BuildContext context) {
    final bytes = _decode(plugin.icon);
    return Container(
      width: 34,
      height: 34,
      decoration: BoxDecoration(
        color: DshColors.primary.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(9),
      ),
      clipBehavior: Clip.antiAlias,
      child: bytes == null
          ? const Icon(Icons.extension, size: 18)
          : Image.memory(
              bytes,
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) => const Icon(Icons.extension, size: 18),
            ),
    );
  }

  Uint8List? _decode(String? icon) {
    if (icon == null || !icon.startsWith('data:image/')) return null;
    final comma = icon.indexOf(',');
    if (comma < 0) return null;
    try {
      return base64Decode(icon.substring(comma + 1));
    } catch (_) {
      return null;
    }
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.icon, required this.title, required this.body});

  final IconData icon;
  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    return DshGlass(
      level: DshGlassLevel.g2,
      padding: const EdgeInsets.all(16),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 20, color: DshColors.textMuted),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 5),
                Text(
                  body,
                  style: const TextStyle(
                    color: DshColors.textMuted,
                    fontSize: 12,
                    height: 1.45,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
