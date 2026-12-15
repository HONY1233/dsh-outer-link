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

  @override
  void initState() {
    super.initState();
    _state = widget.state;
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      setState(() => _state = DshAppState.fromMap(raw));
    });
    widget.bridge.loadPlugins();
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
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

  @override
  Widget build(BuildContext context) {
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
            if (_state.plugins.isEmpty && _state.pluginsLoading)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 40),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_state.plugins.isEmpty && !_state.pluginsUnavailable)
              const _Notice(
                icon: Icons.extension_outlined,
                title: '没有可展示的插件',
                body: '只有带展示信息的插件会出现在这里，核心模块不列出。',
              )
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
