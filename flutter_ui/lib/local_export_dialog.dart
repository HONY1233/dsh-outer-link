import 'package:material_ui/material_ui.dart';

import 'glass.dart';

/// Explicit local-session export path prompt. Returns the typed path, or null
/// when cancelled; the Kotlin side validates the absolute path and builds the
/// redacted export before opening the system save picker.
Future<String?> showLocalSessionExportDialog(BuildContext context) {
  return showDshDialog<String>(
    context: context,
    builder: (_) => const _LocalExportDialog(),
  );
}

class _LocalExportDialog extends StatefulWidget {
  const _LocalExportDialog();

  @override
  State<_LocalExportDialog> createState() => _LocalExportDialogState();
}

class _LocalExportDialogState extends State<_LocalExportDialog> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('导出本地会话'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            '输入显式绝对路径 DSH_SESSION_ROOT；不会回退到 ~/.dsh。'
            '只导出该目录下脱敏后的持久事件，不含凭据与 jobs。',
            style: TextStyle(fontSize: 12, height: 1.45),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _controller,
            autofocus: true,
            decoration: const InputDecoration(
              labelText: 'DSH_SESSION_ROOT',
              hintText: '/absolute/session/root',
            ),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context, _controller.text.trim()),
          child: const Text('选择保存位置'),
        ),
      ],
    );
  }
}
