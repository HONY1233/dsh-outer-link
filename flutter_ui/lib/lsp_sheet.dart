import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'bridge.dart';
import 'drawers.dart';
import 'glass.dart';
import 'models.dart';
import 'theme.dart';

/// Open the read-only LSP query panel for the current workspace.
Future<void> showLspSheet(
  BuildContext context, {
  required DshBridge bridge,
  required DshAppState state,
  String defaultWorkspaceRoot = '',
}) {
  return showDshSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (_) => LspSheet(
      bridge: bridge,
      initial: state,
      defaultWorkspaceRoot: defaultWorkspaceRoot,
    ),
  );
}

const _operations = <String>[
  'goToDefinition',
  'findReferences',
  'goToImplementation',
  'hover',
];

String _operationLabel(String operation) => switch (operation) {
  'goToDefinition' => '跳转定义',
  'findReferences' => '查找引用',
  'goToImplementation' => '查找实现',
  'hover' => '悬停信息',
  _ => operation,
};

/// Four-operation LSP query form over the Host `ctx.lsp` seam.
///
/// Coordinates are entered one-based (matching editors) and the repository
/// converts them to the seam's zero-based UTF-16 positions.
class LspSheet extends StatefulWidget {
  const LspSheet({
    super.key,
    required this.bridge,
    required this.initial,
    this.defaultWorkspaceRoot = '',
  });

  final DshBridge bridge;
  final DshAppState initial;
  final String defaultWorkspaceRoot;

  @override
  State<LspSheet> createState() => _LspSheetState();
}

class _LspSheetState extends State<LspSheet> {
  late DshAppState _state;
  StreamSubscription<Map<String, dynamic>>? _sub;
  String _operation = 'goToDefinition';
  final _filePath = TextEditingController();
  late final TextEditingController _workspaceRoot;
  final _line = TextEditingController(text: '1');
  final _character = TextEditingController(text: '1');

  @override
  void initState() {
    super.initState();
    _state = widget.initial;
    _workspaceRoot = TextEditingController(text: widget.defaultWorkspaceRoot);
    _sub = widget.bridge.states.listen((raw) {
      if (!mounted) return;
      setState(() => _state = DshAppState.fromMap(raw));
    }, onError: (_) {});
  }

  @override
  void dispose() {
    _sub?.cancel();
    _filePath.dispose();
    _workspaceRoot.dispose();
    _line.dispose();
    _character.dispose();
    super.dispose();
  }

  void _submit() {
    final line = int.tryParse(_line.text.trim()) ?? 0;
    final character = int.tryParse(_character.text.trim()) ?? 0;
    unawaited(
      widget.bridge.lspQuery(
        operation: _operation,
        filePath: _filePath.text.trim(),
        workspaceRoot: _workspaceRoot.text.trim(),
        line: line,
        character: character,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final result = _state.lspResult;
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
                      'LSP 查询',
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
                    '使用宿主 ctx.lsp 的四种只读语义查询，坐标从 1 开始。',
                    style: TextStyle(color: DshColors.textMuted, fontSize: 11),
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      for (final operation in _operations)
                        ChoiceChip(
                          label: Text(
                            _operationLabel(operation),
                            style: const TextStyle(fontSize: 12),
                          ),
                          selected: _operation == operation,
                          onSelected: _state.lspLoading
                              ? null
                              : (_) => setState(() => _operation = operation),
                        ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _workspaceRoot,
                    decoration: const InputDecoration(labelText: '工作区根目录'),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _filePath,
                    decoration: const InputDecoration(
                      labelText: '文件路径（相对工作区或绝对路径）',
                    ),
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _line,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: '行（从 1 开始）'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _character,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(
                            labelText: '列（从 1 开始）',
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      FilledButton.icon(
                        onPressed: _state.lspLoading ? null : _submit,
                        icon: const Icon(Icons.travel_explore, size: 16),
                        label: Text(_state.lspLoading ? '查询中…' : '查询'),
                      ),
                      const SizedBox(width: 8),
                      if (result != null || _state.lspError != null)
                        TextButton(
                          onPressed: () =>
                              unawaited(widget.bridge.clearLspResult()),
                          child: const Text('清空结果'),
                        ),
                    ],
                  ),
                  if (_state.lspLoading)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 12),
                      child: LinearProgressIndicator(minHeight: 2),
                    ),
                  if (_state.lspError != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: Text(
                        _state.lspError!,
                        style: const TextStyle(
                          color: DshColors.warning,
                          fontSize: 12,
                        ),
                      ),
                    ),
                  if (result != null) ...[
                    const DshDrawerSectionLabel('查询结果'),
                    _resultBody(result),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _resultBody(DshLspResult result) {
    if (result.kind == 'hover') {
      final hover = result.hover;
      if (hover == null || hover.contents.trim().isEmpty) {
        return const Text(
          '没有悬停信息。',
          style: TextStyle(color: DshColors.textMuted, fontSize: 12),
        );
      }
      return DshGlass(
        level: DshGlassLevel.g2,
        radius: 12,
        padding: const EdgeInsets.all(12),
        child: SelectableText(
          hover.contents,
          style: const TextStyle(fontSize: 12, height: 1.45),
        ),
      );
    }
    if (result.kind == 'locations') {
      if (result.locations.isEmpty) {
        return const Text(
          '没有找到位置。',
          style: TextStyle(color: DshColors.textMuted, fontSize: 12),
        );
      }
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final location in result.locations)
            DshDrawerItem(
              icon: Icons.code,
              label: location.displayPath.isNotEmpty
                  ? location.displayPath
                  : location.uri,
              subtitle:
                  'L${location.range.start.line + 1}:${location.range.start.character + 1}'
                  ' – L${location.range.end.line + 1}:${location.range.end.character + 1}',
              onTap: () {
                final uri = location.uri;
                if (uri.isEmpty) return;
                unawaited(Clipboard.setData(ClipboardData(text: uri)));
              },
            ),
          if (result.resolvedWorkspaceUri.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 4, 12, 0),
              child: Text(
                '工作区 URI：${result.resolvedWorkspaceUri}',
                style: const TextStyle(
                  color: DshColors.textMuted,
                  fontSize: 10,
                ),
              ),
            ),
        ],
      );
    }
    return Text(
      '未知结果类型：${result.kind}',
      style: const TextStyle(color: DshColors.warning, fontSize: 12),
    );
  }
}
