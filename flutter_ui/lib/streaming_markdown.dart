import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'glass.dart';
import 'markdown.dart';
import 'theme.dart';

/// Streaming-safe Markdown.
///
/// The bridge can deliver several updates per second. Parsing the whole
/// document on every frame makes tables/code fences reflow; this widget
/// throttles to ~90ms and, while a fenced code block is still open, keeps the
/// completed prefix as Markdown and renders only the partial code as plain
/// monospace. When the fence closes (or the stream ends) the full document is
/// parsed once.
class DshStreamingMarkdown extends StatefulWidget {
  const DshStreamingMarkdown(
    this.data, {
    super.key,
    this.streaming = false,
    this.onOpenLink,
    this.baseStyle,
  });

  final String data;
  final bool streaming;
  final ValueChanged<String>? onOpenLink;
  final TextStyle? baseStyle;

  @override
  State<DshStreamingMarkdown> createState() => _DshStreamingMarkdownState();
}

class _DshStreamingMarkdownState extends State<DshStreamingMarkdown> {
  static const _throttle = Duration(milliseconds: 90);

  Timer? _timer;
  String _stable = '';
  String _codeTail = '';
  String _codeLanguage = '';

  @override
  void initState() {
    super.initState();
    _assign(widget.data);
  }

  @override
  void didUpdateWidget(covariant DshStreamingMarkdown oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.data == widget.data &&
        oldWidget.streaming == widget.streaming) {
      return;
    }
    if (!widget.streaming) {
      _timer?.cancel();
      _timer = null;
      _render(widget.data);
      return;
    }
    // Keep the timer running; it reads the latest widget.data.
    _timer ??= Timer(_throttle, () {
      _timer = null;
      if (mounted) _render(widget.data);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _assign(String data) {
    final split = _splitFence(data);
    _stable = split.stable;
    _codeTail = split.code;
    _codeLanguage = split.language;
  }

  void _render(String data) {
    if (!mounted) {
      _assign(data);
      return;
    }
    setState(() => _assign(data));
  }

  @override
  Widget build(BuildContext context) {
    if (_stable.isEmpty && _codeTail.isEmpty) {
      return const SizedBox.shrink();
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (_stable.isNotEmpty)
          DshMarkdown(
            _stable,
            onOpenLink: widget.onOpenLink,
            baseStyle: widget.baseStyle,
          ),
        if (_codeTail.isNotEmpty)
          _PartiallyStreamedCode(text: _codeTail, language: _codeLanguage),
      ],
    );
  }
}

class _PartiallyStreamedCode extends StatelessWidget {
  const _PartiallyStreamedCode({required this.text, required this.language});

  final String text;
  final String language;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 8),
      child: DshGlass(
        level: DshGlassLevel.g3,
        radius: DshRadius.inner,
        padding: const EdgeInsets.all(10),
        color: DshColors.sunken,
        borderColor: DshColors.outline,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (language.isNotEmpty) ...[
              Text(
                language,
                style: const TextStyle(
                  color: DshColors.textMuted,
                  fontSize: 10,
                ),
              ),
              const SizedBox(height: 4),
            ],
            SelectableText(
              text,
              style: const TextStyle(
                fontFamily: 'monospace',
                fontSize: 11,
                height: 1.45,
                color: DshColors.text,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

typedef _FenceSplit = ({String stable, String code, String language});

/// If [text] currently ends inside a fenced code block, split it at that
/// opening fence. The code returned excludes the fence line itself.
_FenceSplit _splitFence(String text) {
  var offset = 0;
  String? marker;
  var opening = -1;
  final lines = text.split('\n');
  for (final line in lines) {
    final match = RegExp(r'^\s{0,3}(`{3,}|~{3,})').firstMatch(line);
    if (match != null) {
      final fence = match.group(1)!;
      if (marker == null) {
        marker = fence[0];
        opening = offset;
      } else if (fence[0] == marker) {
        marker = null;
        opening = -1;
      }
    }
    offset += line.length + 1;
  }
  if (marker == null || opening < 0) {
    return (stable: text, code: '', language: '');
  }
  final fenceText = text.substring(opening);
  final newline = fenceText.indexOf('\n');
  final firstLine = newline < 0 ? fenceText : fenceText.substring(0, newline);
  final language = firstLine.replaceFirst(RegExp(r'^\s*[`~]+'), '').trim();
  final body = newline < 0 ? '' : fenceText.substring(newline + 1);
  return (stable: text.substring(0, opening), code: body, language: language);
}
