import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'glass.dart';
import 'theme.dart';

/// Inline error surface. Copy follows: what happened · what it affects · next.
class ErrorBanner extends StatelessWidget {
  const ErrorBanner(this.message, {super.key, this.onRetry});

  final String? message;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    if (message == null || message!.trim().isEmpty) {
      return const SizedBox.shrink();
    }
    return DshGlass(
      radius: DshRadius.input,
      padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
      color: DshColors.danger.withValues(alpha: 0.08),
      borderColor: DshColors.danger.withValues(alpha: 0.35),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Padding(
            padding: EdgeInsets.only(top: 1),
            child: Icon(Icons.error_outline, color: DshColors.danger, size: 18),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message!,
              style: const TextStyle(
                color: DshColors.danger,
                fontSize: 13,
                height: 1.4,
              ),
            ),
          ),
          if (onRetry != null)
            TextButton(
              onPressed: onRetry,
              style: TextButton.styleFrom(
                foregroundColor: DshColors.danger,
                minimumSize: const Size(0, 36),
                padding: const EdgeInsets.symmetric(horizontal: 8),
              ),
              child: const Text('重试'),
            ),
        ],
      ),
    );
  }
}

class SectionLabel extends StatelessWidget {
  const SectionLabel(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) => Text(
    text,
    style: const TextStyle(
      color: DshColors.textMuted,
      fontSize: 12,
      fontWeight: FontWeight.w500,
      letterSpacing: 0.2,
    ),
  );
}

/// Small coloured pill used for running state, current transport, and tags.
/// One assistant turn: a 2px rail plus the text/tool/context parts that belong
/// to the same response. The rail turns primary while the host is running.
/// A one-shot entrance for entries that appear while the screen is open.
///
/// The animation is paint-only (opacity + transform), so it never moves the
/// scroll extent. System "remove animations" disables it entirely.
class DshEnterMotion extends StatelessWidget {
  const DshEnterMotion({
    super.key,
    required this.child,
    this.duration = DshMotion.fast,
    this.offsetY = 0,
    this.scaleFrom,
  });

  final Widget child;
  final Duration duration;
  final double offsetY;
  final double? scaleFrom;

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.maybeOf(context)?.disableAnimations ?? false) return child;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: duration,
      curve: Curves.easeOutCubic,
      child: child,
      builder: (context, value, child) {
        Widget result = child!;
        if (offsetY != 0) {
          result = Transform.translate(
            offset: Offset(0, offsetY * (1 - value)),
            child: result,
          );
        }
        if (scaleFrom != null) {
          result = Transform.scale(
            scale: scaleFrom! + (1 - scaleFrom!) * value,
            child: result,
          );
        }
        return Opacity(opacity: value, child: result);
      },
    );
  }
}

class DshTurn extends StatelessWidget {
  const DshTurn({super.key, required this.parts, this.active = false});

  final List<Widget> parts;
  final bool active;

  @override
  Widget build(BuildContext context) {
    final children = <Widget>[];
    for (var i = 0; i < parts.length; i++) {
      if (i > 0) children.add(const SizedBox(height: 8));
      children.add(parts[i]);
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: children,
    );
  }
}

class DshStatusPill extends StatelessWidget {
  const DshStatusPill({
    super.key,
    required this.label,
    required this.color,
    this.icon,
  });

  final String label;
  final Color color;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(DshRadius.pill),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 11, color: color),
            const SizedBox(width: 4),
          ],
          Text(
            label,
            style: TextStyle(color: color, fontSize: 11, height: 1.2),
          ),
        ],
      ),
    );
  }
}

/// Four-bar signal indicator for the left drawer host card.
class DshSignalBars extends StatelessWidget {
  const DshSignalBars({
    super.key,
    required this.signal,
    this.size = 18,
    this.highContrast = false,
  });

  /// 0..4 bars; values outside the range are clamped.
  final int signal;
  final double size;
  final bool highContrast;

  @override
  Widget build(BuildContext context) {
    final level = signal.clamp(0, 4);
    final tone = switch (level) {
      0 => highContrast ? DshColors.text : DshColors.textMuted.withValues(alpha: 0.45),
      1 => DshColors.danger,
      2 => DshColors.warning,
      _ => DshColors.success,
    };
    final off = highContrast
        ? DshColors.background
        : DshColors.outline.withValues(alpha: 0.45);
    final barWidth = (size - 3 * 2) / 4;
    return SizedBox(
      width: size,
      height: size * 0.78,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          for (var i = 1; i <= 4; i++)
            Container(
              width: barWidth,
              height: size * 0.78 * (0.32 + 0.68 * (i / 4)),
              decoration: BoxDecoration(
                color: i <= level ? tone : off,
                border: highContrast
                    ? Border.all(color: DshColors.outline, width: 0.6)
                    : null,
                borderRadius: BorderRadius.circular(1.5),
              ),
            ),
        ],
      ),
    );
  }
}

class StatusDot extends StatelessWidget {
  const StatusDot({super.key, required this.online, this.label, this.color});

  final bool online;
  final String? label;

  /// Overrides the default success/danger colour, e.g. warning while reconnecting.
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final tone = color ?? (online ? DshColors.success : DshColors.danger);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 7,
          height: 7,
          decoration: BoxDecoration(color: tone, shape: BoxShape.circle),
        ),
        if (label != null) ...[
          const SizedBox(width: 6),
          Text(
            label!,
            style: const TextStyle(color: DshColors.textMuted, fontSize: 11),
          ),
        ],
      ],
    );
  }
}

/// Section heading used by the list screens: title, count, optional action.
class DshSectionHeader extends StatelessWidget {
  const DshSectionHeader({
    super.key,
    required this.title,
    this.count,
    this.trailing,
    this.padding = const EdgeInsets.fromLTRB(2, DshSpace.xxl, 2, DshSpace.md),
  });

  final String title;
  final int? count;
  final Widget? trailing;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: padding,
      child: Row(
        children: [
          Text(
            title,
            style: const TextStyle(
              color: DshColors.textMuted,
              fontSize: 12,
              fontWeight: FontWeight.w600,
              letterSpacing: 0.4,
            ),
          ),
          if (count != null) ...[
            const SizedBox(width: 6),
            Text(
              '$count',
              style: const TextStyle(color: DshColors.textMuted, fontSize: 11),
            ),
          ],
          const Spacer(),
          ?trailing,
        ],
      ),
    );
  }
}

/// Three quiet bars that mimic a session row while the first page loads.
class DshSkeletonRow extends StatelessWidget {
  const DshSkeletonRow({super.key});

  @override
  Widget build(BuildContext context) {
    Widget bar(double widthFactor, double height) => FractionallySizedBox(
      widthFactor: widthFactor,
      alignment: Alignment.centerLeft,
      child: Container(
        height: height,
        decoration: BoxDecoration(
          color: DshColors.surfaceHigh.withValues(alpha: 0.55),
          borderRadius: BorderRadius.circular(4),
        ),
      ),
    );

    return Padding(
      padding: const EdgeInsets.only(bottom: DshSpace.listGap),
      child: DshGlass(
        padding: const EdgeInsets.all(DshSpace.cardInset),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            bar(0.62, 12),
            const SizedBox(height: 10),
            bar(0.84, 9),
            const SizedBox(height: 6),
            bar(0.36, 9),
          ],
        ),
      ),
    );
  }
}

String relativeTime(int millis) {
  if (millis <= 0) return '—';
  final delta = DateTime.now().difference(
    DateTime.fromMillisecondsSinceEpoch(millis),
  );
  if (delta.inSeconds < 60) return '刚刚';
  if (delta.inMinutes < 60) return '${delta.inMinutes} 分钟前';
  if (delta.inHours < 24) return '${delta.inHours} 小时前';
  if (delta.inDays < 30) return '${delta.inDays} 天前';
  final date = DateTime.fromMillisecondsSinceEpoch(millis);
  String two(int value) => value.toString().padLeft(2, '0');
  return '${date.year}-${two(date.month)}-${two(date.day)}';
}

String scopeLabel(String scope) {
  switch (scope) {
    case 'admin':
      return '管理员';
    case 'operator':
      return '操作员';
    case 'viewer':
      return '只读';
    default:
      return scope;
  }
}

void showBridgeError(BuildContext context, Object error) {
  final text = error is PlatformException ? error.message : error.toString();
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text ?? '操作失败')));
}

/// Rename dialog that owns its controller, so the exit animation never touches
/// a disposed controller.
class SessionRenameDialog extends StatefulWidget {
  const SessionRenameDialog({super.key, required this.initial});

  final String initial;

  @override
  State<SessionRenameDialog> createState() => _SessionRenameDialogState();
}

class _SessionRenameDialogState extends State<SessionRenameDialog> {
  late final TextEditingController _controller;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: widget.initial);
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _submit() => Navigator.of(context).pop(_controller.text);

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('重命名会话'),
      content: TextField(
        controller: _controller,
        autofocus: true,
        maxLength: 200,
        decoration: const InputDecoration(labelText: '标题'),
        onSubmitted: (_) => _submit(),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('取消'),
        ),
        FilledButton(onPressed: _submit, child: const Text('保存')),
      ],
    );
  }
}
