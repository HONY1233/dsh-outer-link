import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../bridge.dart';
import '../glass.dart';
import '../local_export_dialog.dart';
import '../models.dart';
import '../theme.dart';
import '../widgets.dart';

const _sourceUrl = String.fromEnvironment('DSH_SOURCE_URL');

/// Single full-screen settings page: appearance, version baseline, about and
/// the destructive unpair action. Connection diagnostics and device pairing
/// live in the global ConnectionDock / DockSheet.
class SettingsPage extends StatefulWidget {
  const SettingsPage({
    super.key,
    required this.bridge,
    required this.state,
  });

  final DshBridge bridge;
  final DshAppState state;

  @override
  State<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<SettingsPage> {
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
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  Future<void> _showLegal(String title, String asset) async {
    try {
      final text = await widget.bridge.legalDoc(asset);
      if (!mounted) return;
      await showDshSheet<void>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (sheetContext) => SafeArea(
          top: false,
          child: SizedBox(
            height: MediaQuery.sizeOf(sheetContext).height * 0.72,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 8),
                  Expanded(
                    child: DshGlass(
                      level: DshGlassLevel.g3,
                      padding: const EdgeInsets.all(12),
                      color: DshColors.sunken,
                      child: SingleChildScrollView(
                        child: SelectableText(
                          text.isEmpty ? '声明文件为空' : text,
                          style: const TextStyle(
                            fontFamily: 'monospace',
                            fontSize: 11,
                            height: 1.45,
                            color: DshColors.textMuted,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  Future<void> _exportLocalSessions() async {
    final root = await showLocalSessionExportDialog(context);
    if (root == null || !mounted) return;
    if (root.isEmpty) {
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        const SnackBar(content: Text('请输入显式的 DSH_SESSION_ROOT 绝对路径')),
      );
      return;
    }
    try {
      final saved = await widget.bridge.exportLocalSessions(root);
      if (!mounted) return;
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        SnackBar(content: Text(saved == null ? '已取消导出' : '已导出本地会话到 $saved')),
      );
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  Future<void> _unpair() async {
    final ok = await showDshDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('删除配对？'),
        content: const Text('删除后这台手机需要重新扫码配对，Keystore 中的凭据也会被移除。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await widget.bridge.unpair();
      if (mounted) Navigator.of(context).maybePop();
    } catch (error) {
      if (mounted) showBridgeError(context, error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = _state;
    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: DshGlassAppBar(
          leading: IconButton(
            onPressed: () => Navigator.of(context).maybePop(),
            tooltip: '返回',
            icon: const Icon(Icons.arrow_back),
          ),
          title: const Text('设置'),
        ),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
          children: [
            const SectionLabel('外观'),
            const SizedBox(height: 8),
            DshGlass(
              radius: 14,
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    '玻璃强度',
                    style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 8),
                  ValueListenableBuilder<DshGlassStrength>(
                    valueListenable: dshGlassStrength,
                    builder: (context, current, _) => Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        for (final strength in DshGlassStrength.values)
                          ChoiceChip(
                            label: Text(strength.label),
                            selected: current == strength,
                            onSelected: (_) => widget.bridge
                                .setGlassStrength(strength)
                                .catchError((Object error) {
                                  if (context.mounted) {
                                    showBridgeError(context, error);
                                  }
                                }),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 6),
                  const Text(
                    '全玻璃：悬浮层模糊，卡片与列表透出环境光。\n'
                    '仅悬浮层：只有顶栏、输入栏和弹层有玻璃。\n关闭：全部实心，最省电。',
                    style: TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 11,
                      height: 1.45,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 18),
            const SectionLabel('版本基线'),
            const SizedBox(height: 8),
            DshGlass(
              radius: 14,
              padding: const EdgeInsets.all(12),
              child: Column(
                children: [
                  ValueListenableBuilder<String>(
                    valueListenable: dshAppVersion,
                    builder: (context, version, _) => _row(
                      context,
                      'App 版本',
                      version.isEmpty ? '—' : version,
                    ),
                  ),
                  _row(
                    context,
                    '网关契约',
                    state.connection.contract.isEmpty
                        ? '—'
                        : state.connection.contract,
                  ),
                  _row(
                    context,
                    '宿主能力',
                    state.features.isEmpty
                        ? '旧版宿主（未声明）'
                        : '${state.features.length} 项',
                  ),
                ],
              ),
            ),
            const SizedBox(height: 18),
            const SectionLabel('关于'),
            const SizedBox(height: 8),
            DshGlass(
              radius: 14,
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Column(
                children: [
                  ListTile(
                    dense: true,
                    title: const Text('源码地址'),
                    subtitle: Text(
                      _sourceUrl.isEmpty
                          ? '发布构建时通过 DSH_SOURCE_URL 配置'
                          : _sourceUrl,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    trailing: _sourceUrl.isEmpty
                        ? null
                        : const Icon(Icons.open_in_new, size: 16),
                    onTap: _sourceUrl.isEmpty
                        ? null
                        : () => widget.bridge.openUrl(_sourceUrl),
                  ),
                  ListTile(
                    dense: true,
                    title: const Text('开源许可证'),
                    subtitle: const Text('AGPL-3.0-only'),
                    trailing: const Icon(Icons.chevron_right, size: 18),
                    onTap: () => _showLegal('开源许可证', 'LICENSE'),
                  ),
                  ListTile(
                    dense: true,
                    title: const Text('第三方声明'),
                    subtitle: const Text('依赖、参考项目与许可证'),
                    trailing: const Icon(Icons.chevron_right, size: 18),
                    onTap: () =>
                        _showLegal('第三方声明', 'THIRD_PARTY_NOTICES.md'),
                  ),
                  ListTile(
                    dense: true,
                    title: const Text('导出本地会话'),
                    subtitle: const Text('显式路径 · 脱敏 · 不含凭据与 jobs'),
                    trailing: const Icon(Icons.chevron_right, size: 18),
                    onTap: _exportLocalSessions,
                  ),
                ],
              ),
            ),
            const SizedBox(height: 28),
            OutlinedButton(
              onPressed: _unpair,
              style: OutlinedButton.styleFrom(
                foregroundColor: DshColors.danger,
                side: BorderSide(
                  color: DshColors.danger.withValues(alpha: 0.5),
                ),
              ),
              child: const Text('删除这台电脑的配对'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _row(BuildContext context, String title, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(
            child: Text(
              title,
              style: const TextStyle(fontSize: 12.5),
            ),
          ),
          Flexible(
            child: Text(
              value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              textAlign: TextAlign.right,
              style: const TextStyle(color: DshColors.textMuted, fontSize: 12),
            ),
          ),
        ],
      ),
    );
  }
}
