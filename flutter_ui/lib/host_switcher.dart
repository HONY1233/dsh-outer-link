import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'glass.dart';
import 'models.dart';
import 'theme.dart';
import 'widgets.dart';

/// Paired computers, with switch / rename / forget and one "add" entry.
///
/// Shared by the sessions header and the left drawer so host management has a
/// single implementation.
Future<void> showHostSwitcherSheet(
  BuildContext context, {
  required DshBridge bridge,
  required DshAppState state,
}) async {
  await showDshSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (sheetContext) => StreamBuilder<Map<String, dynamic>>(
      stream: bridge.states,
      builder: (context, snapshot) {
        final live = snapshot.hasData
            ? DshAppState.fromMap(snapshot.data!)
            : state;
        return SafeArea(
          top: false,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Padding(
                padding: EdgeInsets.fromLTRB(20, 4, 20, 8),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    '已配对的电脑',
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
                  ),
                ),
              ),
              for (final host in live.hosts)
                ListTile(
                  leading: Icon(
                    host.current ? Icons.computer : Icons.computer_outlined,
                    size: 22,
                    color: host.current ? DshColors.primary : null,
                  ),
                  title: Row(
                    children: [
                      Flexible(
                        child: Text(
                          host.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      if (host.current) ...[
                        const SizedBox(width: 8),
                        const DshStatusPill(
                          label: '当前',
                          color: DshColors.primary,
                        ),
                      ],
                    ],
                  ),
                  subtitle: Text(
                    host.origin,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  onTap: host.current
                      ? null
                      : () {
                          Navigator.pop(sheetContext);
                          bridge.switchHost(host.deviceId);
                        },
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        tooltip: '改名',
                        visualDensity: VisualDensity.compact,
                        icon: const Icon(Icons.edit_outlined, size: 18),
                        onPressed: () async {
                          final alias = await _askHostAlias(context, host);
                          if (alias != null && alias.isNotEmpty) {
                            bridge.renameHost(host.deviceId, alias);
                          }
                        },
                      ),
                      IconButton(
                        tooltip: '删除',
                        visualDensity: VisualDensity.compact,
                        icon: const Icon(Icons.delete_outline, size: 18),
                        onPressed: () async {
                          final ok = await _confirmForgetHost(context, host);
                          if (ok) bridge.forgetHost(host.deviceId);
                        },
                      ),
                    ],
                  ),
                ),
              const Divider(height: 1),
              ListTile(
                leading: const Icon(Icons.add_link, size: 22),
                title: const Text('添加电脑'),
                subtitle: const Text('扫码或粘贴配对串，添加后仍可切回'),
                onTap: () {
                  Navigator.pop(sheetContext);
                  bridge.beginAddHost();
                },
              ),
              const SizedBox(height: 8),
            ],
          ),
        );
      },
    ),
  );
}

Future<String?> _askHostAlias(BuildContext context, DshHost host) {
  final controller = TextEditingController(text: host.label);
  return showDshDialog<String>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      title: const Text('电脑名称'),
      content: TextField(
        controller: controller,
        autofocus: true,
        maxLength: 40,
        decoration: const InputDecoration(labelText: '只保存在这台手机'),
        onSubmitted: (value) => Navigator.pop(dialogContext, value.trim()),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(dialogContext),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(dialogContext, controller.text.trim()),
          child: const Text('保存'),
        ),
      ],
    ),
  );
}

Future<bool> _confirmForgetHost(BuildContext context, DshHost host) async {
  final removingCurrent = host.current;
  final confirmed = await showDshDialog<bool>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      title: Text('删除「${host.label}」？'),
      content: Text(
        removingCurrent
            ? '这台手机将不再连接该电脑，设备凭据从本机删除。'
                  '电脑端仍可在设备列表里撤销它。'
            : '仅从这台手机删除该电脑的配对。',
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(dialogContext, false),
          child: const Text('取消'),
        ),
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: DshColors.danger),
          onPressed: () => Navigator.pop(dialogContext, true),
          child: const Text('删除'),
        ),
      ],
    ),
  );
  return confirmed ?? false;
}
