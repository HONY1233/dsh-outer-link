import 'package:material_ui/material_ui.dart';

import 'connection_dock.dart';
import 'glass.dart';
import 'models.dart';
import 'theme.dart';
import 'widgets.dart';

/// Plugin list re-grouped by runtime status (need attention / running /
/// disabled). Official/self-installed becomes an inline label; the wire
/// `groups` and `revision` fields are unchanged.
class PluginStatusGroups extends StatefulWidget {
  const PluginStatusGroups({
    super.key,
    required this.groups,
    required this.items,
    this.revision = '',
    this.isAdmin = false,
    this.togglingId,
    this.onToggleEntry,
    this.onToggleBundle,
  });

  final List<DshPluginGroup> groups;
  final List<DshPlugin> items;
  final String revision;
  final bool isAdmin;
  final String? togglingId;
  final ValueChanged<DshPlugin>? onToggleEntry;
  final ValueChanged<DshPluginGroup>? onToggleBundle;

  @override
  State<PluginStatusGroups> createState() => _PluginStatusGroupsState();
}

class _PluginStatusGroupsState extends State<PluginStatusGroups> {
  bool _attentionOpen = true;
  bool _runningOpen = true;
  bool _disabledOpen = false;

  @override
  Widget build(BuildContext context) {
    final entries = <_PluginEntry>[];
    final seen = <String>{};
    if (widget.groups.isNotEmpty) {
      for (final group in widget.groups) {
        final tag = switch (group.kind) {
          'gateway' => '网关',
          'installed' => '自装',
          _ => '官方',
        };
        for (final plugin in group.items) {
          if (!seen.add(plugin.id)) continue;
          entries.add(_PluginEntry(plugin, group, tag));
        }
      }
    } else {
      for (final plugin in widget.items) {
        if (!seen.add(plugin.id)) continue;
        entries.add(_PluginEntry(plugin, null, plugin.protected ? '网关' : '插件'));
      }
    }
    if (entries.isEmpty) {
      return const _Empty();
    }
    final attention = <_PluginEntry>[];
    final running = <_PluginEntry>[];
    final disabled = <_PluginEntry>[];
    for (final entry in entries) {
      if (_needsAttention(entry)) {
        attention.add(entry);
      } else if (entry.plugin.enabled) {
        running.add(entry);
      } else {
        disabled.add(entry);
      }
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (attention.isNotEmpty) ...[
          DshFoldableHeader(
            title: '需要关注',
            summary: '${attention.length}',
            expanded: _attentionOpen,
            onToggle: () => setState(() => _attentionOpen = !_attentionOpen),
          ),
          if (_attentionOpen)
            ...attention.map(_entryTile),
        ],
        if (running.isNotEmpty) ...[
          DshFoldableHeader(
            title: '运行中',
            summary: '${running.length}',
            expanded: _runningOpen,
            onToggle: () => setState(() => _runningOpen = !_runningOpen),
          ),
          if (_runningOpen) ...running.map(_entryTile),
        ],
        if (disabled.isNotEmpty) ...[
          DshFoldableHeader(
            title: '已关闭',
            summary: '${disabled.length}',
            expanded: _disabledOpen,
            onToggle: () => setState(() => _disabledOpen = !_disabledOpen),
          ),
          if (_disabledOpen) ...disabled.map(_entryTile),
        ],
      ],
    );
  }

  bool _needsAttention(_PluginEntry entry) {
    final plugin = entry.plugin;
    final bundle = entry.group?.bundle;
    return plugin.protected ||
        plugin.phase == 'failed' ||
        entry.group?.kind == 'gateway' ||
        (bundle != null && !bundle.enabled);
  }

  Widget _entryTile(_PluginEntry entry) {
    final plugin = entry.plugin;
    final group = entry.group;
    final locked = plugin.locked || group?.kind == 'gateway';
    final busy = widget.togglingId == plugin.id ||
        (group != null && widget.togglingId == 'bundle:${group.id}');
    final status = plugin.protected
        ? '连接依赖 · 不可关闭'
        : (plugin.readOnly ? '电脑端管理' : plugin.statusLabel);
    final canToggle = widget.isAdmin && !locked && !busy && widget.onToggleEntry != null;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: DshGlass(
        radius: 14,
        padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        plugin.title.isEmpty ? plugin.id : plugin.title,
                        style: const TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      DshStatusPill(
                        label: entry.tag,
                        color: DshColors.textMuted,
                      ),
                      if (plugin.phase == 'failed')
                        const DshStatusPill(
                          label: '异常',
                          color: DshColors.danger,
                        ),
                    ],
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
                      ),
                    ),
                  ],
                  const SizedBox(height: 3),
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          status,
                          style: const TextStyle(
                            color: DshColors.textMuted,
                            fontSize: 11,
                          ),
                        ),
                      ),
                      if (group?.bundle != null &&
                          widget.isAdmin &&
                          !group!.bundle!.locked &&
                          widget.onToggleBundle != null) ...[
                        const SizedBox(width: 6),
                        TextButton(
                          onPressed: busy
                              ? null
                              : () => widget.onToggleBundle!(group),
                          style: TextButton.styleFrom(
                            visualDensity: VisualDensity.compact,
                            padding: const EdgeInsets.symmetric(horizontal: 6),
                            minimumSize: const Size(40, 32),
                            textStyle: const TextStyle(fontSize: 11),
                          ),
                          child: Text(
                            group.bundle!.enabled ? '关闭插件包' : '启用插件包',
                          ),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
            Switch(
              value: plugin.enabled,
              onChanged: canToggle
                  ? (_) => widget.onToggleEntry!(plugin)
                  : null,
            ),
          ],
        ),
      ),
    );
  }
}

class _PluginEntry {
  const _PluginEntry(this.plugin, this.group, this.tag);
  final DshPlugin plugin;
  final DshPluginGroup? group;
  final String tag;
}

class _Empty extends StatelessWidget {
  const _Empty();

  @override
  Widget build(BuildContext context) {
    return const Padding(
      padding: EdgeInsets.symmetric(vertical: 24),
      child: Center(
        child: Text(
          '没有可展示的插件',
          style: TextStyle(color: DshColors.textMuted, fontSize: 12),
        ),
      ),
    );
  }
}
