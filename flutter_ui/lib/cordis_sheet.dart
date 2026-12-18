import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'drawers.dart';
import 'glass.dart';
import 'models.dart';
import 'theme.dart';

/// Open the read-only Cordis runtime inspection panel.
Future<void> showCordisSheet(
  BuildContext context, {
  required DshBridge bridge,
  required DshAppState state,
}) {
  return showDshSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (_) => CordisSheet(bridge: bridge, initial: state),
  );
}

String _platformLabel(String platform) => switch (platform) {
  'host' => 'Host',
  'client' => 'Client',
  _ => platform,
};

/// Read-only provider/method directory and query form over `ctx.cordisInspect`.
///
/// Queries require a live Host Agent for the current session and a connected
/// Harness page for Client providers; the Host returns explicit 409/503 errors
/// instead of fabricating results. No mutation or hot-update path is exposed.
class CordisSheet extends StatefulWidget {
  const CordisSheet({super.key, required this.bridge, required this.initial});

  final DshBridge bridge;
  final DshAppState initial;

  @override
  State<CordisSheet> createState() => _CordisSheetState();
}

class _CordisSheetState extends State<CordisSheet> {
  late DshAppState _state;
  StreamSubscription<Map<String, dynamic>>? _sub;
  String _platform = 'host';
  final _provider = TextEditingController();
  final _method = TextEditingController();
  final _input = TextEditingController();

  @override
  void initState() {
    super.initState();
    _state = widget.initial;
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      setState(() => _state = DshAppState.fromMap(raw));
    }, onError: (_) {});
    unawaited(widget.bridge.loadCordisDirectory());
  }

  @override
  void dispose() {
    _sub?.cancel();
    _provider.dispose();
    _method.dispose();
    _input.dispose();
    super.dispose();
  }

  void _pick(DshCordisInspectProvider provider, DshCordisInspectMethod method) {
    setState(() {
      _platform = provider.platform;
      _provider.text = provider.id;
      _method.text = method.name;
    });
  }

  void _submit() {
    final sessionId = _state.conversation?.sessionId ?? '';
    if (sessionId.isEmpty) return;
    final rawInput = _input.text.trim();
    unawaited(
      widget.bridge.cordisQuery(
        sessionId: sessionId,
        platform: _platform,
        provider: _provider.text.trim(),
        method: _method.text.trim(),
        inputJson: rawInput.isEmpty ? null : rawInput,
      ),
    );
  }

  String _pretty(Object? data) {
    try {
      return const JsonEncoder.withIndent('  ').convert(data);
    } catch (_) {
      return '$data';
    }
  }

  Widget _directory() {
    final providers = _state.cordisProviders;
    final children = <Widget>[];
    if (_state.cordisDirectoryLoading) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 10),
        child: LinearProgressIndicator(minHeight: 2),
      );
    }
    if (_state.cordisDirectoryError != null) {
      return Row(
        children: [
          Expanded(
            child: Text(
              _state.cordisDirectoryError!,
              style: const TextStyle(color: DshColors.warning, fontSize: 12),
            ),
          ),
          TextButton(
            onPressed: () => unawaited(widget.bridge.loadCordisDirectory()),
            child: const Text('重试'),
          ),
        ],
      );
    }
    if (providers.isEmpty) {
      return const Text(
        '宿主没有提供 Cordis 运行时检查服务。',
        style: TextStyle(color: DshColors.textMuted, fontSize: 12),
      );
    }
    for (final provider in providers) {
      children.add(
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: DshGlass(
            level: DshGlassLevel.g2,
            radius: 12,
            padding: const EdgeInsets.all(10),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${_platformLabel(provider.platform)} · ${provider.id}',
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                if (provider.description.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(
                      provider.description,
                      style: const TextStyle(
                        color: DshColors.textMuted,
                        fontSize: 10,
                      ),
                    ),
                  ),
                for (final method in provider.methods)
                  InkWell(
                    onTap: () => _pick(provider, method),
                    borderRadius: BorderRadius.circular(8),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            method.name,
                            style: const TextStyle(fontSize: 12),
                          ),
                          if (method.description.isNotEmpty)
                            Text(
                              method.description,
                              style: const TextStyle(
                                color: DshColors.textMuted,
                                fontSize: 10,
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(
            onPressed: () => unawaited(widget.bridge.loadCordisDirectory()),
            child: const Text('刷新目录'),
          ),
        ),
        ...children,
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final sessionId = _state.conversation?.sessionId ?? '';
    final result = _state.cordisResult;
    return SafeArea(
      top: false,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.86,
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
                      'Cordis 运行时',
                      style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600),
                    ),
                  ),
                  IconButton(
                    onPressed: () => Navigator.of(context).maybePop(),
                    tooltip: '关闭',
                    icon: const Icon(Icons.close, size: 20),
                  ),
                ],
              ),
            ),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                children: [
                  const Text(
                    '只读查询宿主与客户端运行时契约；不会调用业务方法或修改插件闭包。',
                    style: TextStyle(color: DshColors.textMuted, fontSize: 11),
                  ),
                  const DshDrawerSectionLabel('提供方目录'),
                  _directory(),
                  const DshDrawerSectionLabel('查询参数'),
                  Wrap(
                    spacing: 6,
                    children: [
                      for (final platform in const ['host', 'client'])
                        ChoiceChip(
                          label: Text(
                            _platformLabel(platform),
                            style: const TextStyle(fontSize: 12),
                          ),
                          selected: _platform == platform,
                          onSelected: _state.cordisQueryLoading
                              ? null
                              : (_) => setState(() => _platform = platform),
                        ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _provider,
                    decoration: const InputDecoration(labelText: '提供方'),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _method,
                    decoration: const InputDecoration(labelText: '方法'),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _input,
                    maxLines: 3,
                    decoration: const InputDecoration(labelText: '输入 JSON（可选）'),
                  ),
                  if (sessionId.isEmpty)
                    const Padding(
                      padding: EdgeInsets.only(top: 8),
                      child: Text(
                        '请先打开一个会话后再查询。',
                        style: TextStyle(color: DshColors.warning, fontSize: 11),
                      ),
                    ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      FilledButton.icon(
                        onPressed:
                            _state.cordisQueryLoading || sessionId.isEmpty
                            ? null
                            : _submit,
                        icon: const Icon(Icons.account_tree_outlined, size: 16),
                        label: Text(
                          _state.cordisQueryLoading ? '查询中…' : '查询',
                        ),
                      ),
                      const SizedBox(width: 8),
                      if (result != null || _state.cordisQueryError != null)
                        TextButton(
                          onPressed: () =>
                              unawaited(widget.bridge.clearCordisResult()),
                          child: const Text('清空结果'),
                        ),
                    ],
                  ),
                  if (_state.cordisQueryLoading)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 12),
                      child: LinearProgressIndicator(minHeight: 2),
                    ),
                  if (_state.cordisQueryError != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: Text(
                        _state.cordisQueryError!,
                        style: const TextStyle(
                          color: DshColors.warning,
                          fontSize: 12,
                        ),
                      ),
                    ),
                  if (result != null) ...[
                    const DshDrawerSectionLabel('查询结果'),
                    Text(
                      '${result.platform} / ${result.provider}.${result.method}',
                      style: const TextStyle(
                        color: DshColors.textMuted,
                        fontSize: 11,
                      ),
                    ),
                    const SizedBox(height: 6),
                    DshGlass(
                      level: DshGlassLevel.g2,
                      radius: 12,
                      padding: const EdgeInsets.all(12),
                      child: SelectableText(
                        _pretty(result.data),
                        style: const TextStyle(
                          fontSize: 11,
                          height: 1.4,
                          fontFamily: 'monospace',
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
