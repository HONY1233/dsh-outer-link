import 'package:flutter/services.dart';
import 'package:markdown/markdown.dart' as md;
import 'package:material_ui/material_ui.dart';

import 'glass.dart';
import 'panel_gesture.dart';
import 'theme.dart';

/// Renders the assistant Markdown subset used by DeepSeek Harness without a WebView.
///
/// The block list mirrors the Compose renderer: headings, paragraphs, fenced
/// code, lists/task lists, quotes, tables, rules, and inline emphasis/code/
/// links. Unknown constructs fall back to their text content.
class DshMarkdown extends StatefulWidget {
  const DshMarkdown(this.data, {super.key, this.onOpenLink, this.baseStyle});

  final String data;
  final ValueChanged<String>? onOpenLink;
  final TextStyle? baseStyle;

  @override
  State<DshMarkdown> createState() => _DshMarkdownState();
}

class _DshMarkdownState extends State<DshMarkdown> {
  late List<md.Node> _nodes;

  TextStyle get _base =>
      widget.baseStyle ??
      const TextStyle(fontSize: 15, height: 1.55, color: DshColors.text);

  @override
  void initState() {
    super.initState();
    _parse();
  }

  @override
  void didUpdateWidget(covariant DshMarkdown oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.data != widget.data) _parse();
  }

  void _parse() {
    final document = md.Document(
      extensionSet: md.ExtensionSet.gitHubFlavored,
      encodeHtml: false,
    );
    _nodes = document.parse(widget.data);
  }

  @override
  Widget build(BuildContext context) {
    return SelectionArea(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: _blocks(_nodes),
      ),
    );
  }

  List<Widget> _blocks(List<md.Node> nodes) {
    final widgets = <Widget>[];
    for (final node in nodes) {
      final widget = _block(node);
      if (widget != null) widgets.add(widget);
    }
    return widgets;
  }

  Widget? _block(md.Node node) {
    if (node is md.Text) {
      final text = node.text;
      if (text.trim().isEmpty) return null;
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Text.rich(
          TextSpan(children: [TextSpan(text: text)]),
          style: _base,
        ),
      );
    }
    if (node is! md.Element) return null;

    switch (node.tag) {
      case 'p':
        return Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Text.rich(
            TextSpan(children: _inline(node.children ?? const [])),
            style: _base,
          ),
        );
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        final level = int.tryParse(node.tag.substring(1)) ?? 3;
        final size = switch (level) {
          1 => 24.0,
          2 => 21.0,
          3 => 19.0,
          4 => 17.0,
          5 => 16.0,
          _ => 15.0,
        };
        return Padding(
          padding: EdgeInsets.only(top: level <= 2 ? 8 : 4, bottom: 8),
          child: Text.rich(
            TextSpan(children: _inline(node.children ?? const [])),
            style: _base.copyWith(
              fontSize: size,
              fontWeight: FontWeight.w600,
              height: 1.35,
            ),
          ),
        );
      case 'pre':
        return Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: _CodeBlock(
            text: node.textContent.replaceFirst(RegExp(r'\n$'), ''),
            language: _language(node),
          ),
        );
      case 'blockquote':
        return Container(
          width: double.infinity,
          margin: const EdgeInsets.only(bottom: 10),
          padding: const EdgeInsets.fromLTRB(12, 8, 8, 2),
          decoration: const BoxDecoration(
            border: Border(
              left: BorderSide(color: DshColors.primary, width: 3),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: _blocks(node.children ?? const []),
          ),
        );
      case 'ul':
        return _list(node, ordered: false);
      case 'ol':
        return _list(node, ordered: true);
      case 'table':
        return _table(node);
      case 'hr':
        return const Padding(
          padding: EdgeInsets.symmetric(vertical: 8),
          child: Divider(color: DshColors.outline),
        );
      case 'input':
        return null;
      default:
        final children = node.children;
        if (children == null || children.isEmpty) return null;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: _blocks(children),
        );
    }
  }

  String? _language(md.Element pre) {
    for (final child in pre.children ?? const <md.Node>[]) {
      if (child is md.Element && child.tag == 'code') {
        final classes = (child.attributes['class'] ?? '').split(' ');
        for (final name in classes) {
          if (name.startsWith('language-')) return name.substring(9);
        }
      }
    }
    return null;
  }

  Widget _list(md.Element element, {required bool ordered}) {
    final items = <Widget>[];
    var index = 0;
    for (final child in element.children ?? const <md.Node>[]) {
      if (child is! md.Element || child.tag != 'li') continue;
      index += 1;
      var checkbox = false;
      var checked = false;
      final content = <md.Node>[];
      for (final item in child.children ?? const <md.Node>[]) {
        if (item is md.Element && item.tag == 'input') {
          checkbox = true;
          checked = item.attributes['checked'] == 'true';
          continue;
        }
        content.add(item);
      }
      items.add(
        Padding(
          padding: const EdgeInsets.only(bottom: 4),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(
                width: 24,
                child: checkbox
                    ? Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Icon(
                          checked
                              ? Icons.check_box
                              : Icons.check_box_outline_blank,
                          size: 17,
                          color: checked
                              ? DshColors.primary
                              : DshColors.textMuted,
                        ),
                      )
                    : Padding(
                        padding: const EdgeInsets.only(top: 1),
                        child: Text(
                          ordered ? '$index.' : '•',
                          style: _base.copyWith(
                            color: DshColors.textMuted,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
              ),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: _blocks(content),
                ),
              ),
            ],
          ),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: items,
      ),
    );
  }

  Widget _table(md.Element table) {
    final rows = <TableRow>[];
    for (final child in table.children ?? const <md.Node>[]) {
      if (child is! md.Element) continue;
      final isHead = child.tag == 'thead';
      final bodyRows = isHead ? (child.children ?? const []) : [child];
      for (final row in bodyRows) {
        if (row is! md.Element || row.tag != 'tr') continue;
        final cells = <Widget>[];
        for (final cell in row.children ?? const <md.Node>[]) {
          if (cell is! md.Element) continue;
          final header = isHead || cell.tag == 'th';
          cells.add(
            Padding(
              padding: const EdgeInsets.all(8),
              child: Text.rich(
                TextSpan(children: _inline(cell.children ?? const [])),
                style: _base.copyWith(
                  fontSize: 13,
                  height: 1.4,
                  fontWeight: header ? FontWeight.w600 : FontWeight.w400,
                ),
              ),
            ),
          );
        }
        if (cells.isEmpty) continue;
        rows.add(
          TableRow(
            decoration: isHead
                ? BoxDecoration(
                    color: DshColors.surfaceHigh.withValues(alpha: 0.6),
                  )
                : null,
            children: cells,
          ),
        );
      }
    }
    if (rows.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: PanelAwareHorizontalScroll(
        child: Table(
          defaultColumnWidth: const IntrinsicColumnWidth(),
          border: TableBorder.all(color: DshColors.outline, width: 0.7),
          defaultVerticalAlignment: TableCellVerticalAlignment.top,
          children: rows,
        ),
      ),
    );
  }

  List<InlineSpan> _inline(
    List<md.Node> nodes, {
    TextStyle? style,
    bool link = false,
  }) {
    final spans = <InlineSpan>[];
    for (final node in nodes) {
      if (node is md.Text) {
        spans.add(TextSpan(text: node.text, style: style));
        continue;
      }
      if (node is! md.Element) continue;
      switch (node.tag) {
        case 'strong':
        case 'b':
          spans.addAll(
            _inline(
              node.children ?? const [],
              style: (style ?? _base).copyWith(fontWeight: FontWeight.w600),
            ),
          );
        case 'em':
        case 'i':
          spans.addAll(
            _inline(
              node.children ?? const [],
              style: (style ?? _base).copyWith(fontStyle: FontStyle.italic),
            ),
          );
        case 'del':
          spans.addAll(
            _inline(
              node.children ?? const [],
              style: (style ?? _base).copyWith(
                decoration: TextDecoration.lineThrough,
              ),
            ),
          );
        case 'code':
          spans.add(
            TextSpan(
              text: node.textContent,
              style: (style ?? _base).copyWith(
                fontFamily: 'monospace',
                fontSize: 13,
                backgroundColor: DshColors.surfaceHigh.withValues(alpha: 0.8),
              ),
            ),
          );
        case 'a':
          final href = node.attributes['href'] ?? '';
          final linkStyle = (style ?? _base).copyWith(
            color: DshColors.primary,
            decoration: TextDecoration.underline,
            decorationColor: DshColors.primary,
          );
          if (href.isNotEmpty && widget.onOpenLink != null) {
            spans.add(
              WidgetSpan(
                alignment: PlaceholderAlignment.baseline,
                baseline: TextBaseline.alphabetic,
                child: GestureDetector(
                  onTap: () => widget.onOpenLink!(href),
                  child: Text(node.textContent, style: linkStyle),
                ),
              ),
            );
          } else {
            spans.addAll(_inline(node.children ?? const [], style: linkStyle));
          }
        case 'br':
          spans.add(const TextSpan(text: '\n'));
        case 'img':
          final alt = node.attributes['alt'] ?? '';
          if (alt.isNotEmpty) {
            spans.add(
              TextSpan(
                text: alt,
                style: (style ?? _base).copyWith(
                  color: DshColors.textMuted,
                  fontStyle: FontStyle.italic,
                ),
              ),
            );
          }
        default:
          spans.addAll(
            _inline(node.children ?? const [], style: style, link: link),
          );
      }
    }
    return spans;
  }
}

class _CodeBlock extends StatefulWidget {
  const _CodeBlock({required this.text, this.language});

  final String text;
  final String? language;

  @override
  State<_CodeBlock> createState() => _CodeBlockState();
}

class _CodeBlockState extends State<_CodeBlock> {
  static const _foldAfter = 200;
  static const _previewLines = 60;
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    final allLines = widget.text.split('\n');
    final folded = allLines.length > _foldAfter && !_expanded;
    final shown = folded
        ? allLines.take(_previewLines).join('\n')
        : widget.text;
    return DshGlass(
      level: DshGlassLevel.g3,
      radius: 10,
      color: DshColors.background,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(10, 6, 4, 0),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    widget.language ?? 'code',
                    style: const TextStyle(
                      color: DshColors.textMuted,
                      fontSize: 10,
                      fontFamily: 'monospace',
                    ),
                  ),
                ),
                IconButton(
                  tooltip: '复制代码',
                  visualDensity: VisualDensity.compact,
                  iconSize: 16,
                  onPressed: () {
                    Clipboard.setData(ClipboardData(text: widget.text));
                    ScaffoldMessenger.maybeOf(context)
                        ?.showSnackBar(const SnackBar(content: Text('代码已复制')));
                  },
                  icon: const Icon(Icons.copy_all_outlined),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(10, 0, 10, 10),
            child: PanelAwareHorizontalScroll(
              child: SelectableText(
                shown,
                style: const TextStyle(
                  fontFamily: 'monospace',
                  fontSize: 12,
                  height: 1.45,
                  color: DshColors.text,
                ),
              ),
            ),
          ),
          if (folded)
            TextButton.icon(
              onPressed: () => setState(() => _expanded = true),
              icon: const Icon(Icons.unfold_more, size: 16),
              label: Text('展开全部 ${allLines.length} 行'),
            ),
        ],
      ),
    );
  }
}
