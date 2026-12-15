import 'package:material_ui/material_ui.dart';

import 'glass.dart';
import 'models.dart';
import 'theme.dart';

/// Compact usage line under the composer. It never blocks the input and stays
/// silent until the host has something to show.
class DshComposerUsage extends StatelessWidget {
  const DshComposerUsage({
    super.key,
    this.stats,
    this.loading = false,
    this.error,
    this.onRetry,
    this.onTap,
  });

  final DshStatsResponse? stats;
  final bool loading;
  final String? error;
  final VoidCallback? onRetry;

  /// Opens the detailed usage sheet; only used when [stats] has data.
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final data = stats;
    if (data == null && !loading && error == null) {
      return const SizedBox.shrink();
    }

    final pressure = data?.pressure;
    final tokens = data?.tokens;
    final session = data?.stats;
    final used = pressure?.pressureTokens ?? pressure?.projectedTokens;
    final window = pressure?.contextWindow;
    final ratio = used != null && window != null && window > 0
        ? used / window
        : null;

    if (data == null) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(14, 5, 14, 0),
        child: Row(
          children: [
            Expanded(
              child: Text(
                loading ? '正在读取用量…' : '用量暂不可用',
                style: const TextStyle(
                  color: DshColors.textMuted,
                  fontSize: 10.5,
                ),
              ),
            ),
            if (!loading && onRetry != null)
              TextButton(
                onPressed: onRetry,
                style: TextButton.styleFrom(
                  minimumSize: const Size(0, 26),
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                child: const Text('重试', style: TextStyle(fontSize: 10.5)),
              ),
          ],
        ),
      );
    }

    final details = <String>[
      if (used != null && window != null)
        '上下文 ${formatTokenCount(used)} / ${formatTokenCount(window)}'
            '${ratio == null ? '' : ' · ${(ratio * 100).toStringAsFixed(1)}%'}',
      if ((tokens?.outputTokens ?? 0) > 0)
        '输出 ${formatTokenCount(tokens!.outputTokens)}',
      if ((session?.turns ?? 0) > 0) '${session!.turns} 回合',
      if (error != null) '用量刷新失败',
    ];
    if (details.isEmpty) return const SizedBox.shrink();
    final content = Padding(
      padding: const EdgeInsets.fromLTRB(14, 5, 14, 0),
      child: Row(
        children: [
          Expanded(
            child: Text(
              details.join(' · '),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                color: error != null ? DshColors.warning : DshColors.textMuted,
                fontSize: 10.5,
                height: 1.3,
              ),
            ),
          ),
          if (error != null && onRetry != null)
            TextButton(
              onPressed: onRetry,
              style: TextButton.styleFrom(
                minimumSize: const Size(0, 26),
                padding: const EdgeInsets.symmetric(horizontal: 8),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              child: const Text('重试', style: TextStyle(fontSize: 10.5)),
            ),
        ],
      ),
    );
    if (onTap == null) return content;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: content,
    );
  }
}

/// Detailed usage sheet behind the compact composer line.
Future<void> showComposerUsageSheet(
  BuildContext context,
  DshStatsResponse stats,
) {
  final pressure = stats.pressure;
  final tokens = stats.tokens;
  final session = stats.stats;
  final used = pressure?.pressureTokens ?? pressure?.projectedTokens;
  final window = pressure?.contextWindow;
  final ratio = used != null && window != null && window > 0
      ? used / window
      : null;
  return showDshSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (_) => SafeArea(
      top: false,
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.only(bottom: 20),
        children: [
          const Padding(
            padding: EdgeInsets.fromLTRB(20, 4, 20, 8),
            child: Text(
              '上下文用量',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
            ),
          ),
          if (used != null && window != null)
            _UsageRow(
              label: '上下文',
              value:
                  '${formatTokenCount(used)} / ${formatTokenCount(window)}'
                  '${ratio == null ? '' : ' · ${(ratio * 100).toStringAsFixed(1)}%'}',
            ),
          if (tokens != null) ...[
            _UsageRow(
              label: '未缓存输入',
              value: formatTokenCount(tokens.uncachedInputTokens),
            ),
            _UsageRow(label: '输出', value: formatTokenCount(tokens.outputTokens)),
            _UsageRow(
              label: '缓存读',
              value: formatTokenCount(tokens.cacheReadTokens),
            ),
            _UsageRow(
              label: '缓存写',
              value: formatTokenCount(tokens.cacheWriteTokens),
            ),
            _UsageRow(label: '合计', value: formatTokenCount(tokens.totalTokens)),
          ],
          if (session != null)
            _UsageRow(
              label: '回合 / 步数',
              value: '${session.turns} / ${session.steps}',
            ),
        ],
      ),
    ),
  );
}

class _UsageRow extends StatelessWidget {
  const _UsageRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 8),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: const TextStyle(
                color: DshColors.textMuted,
                fontSize: 12.5,
              ),
            ),
          ),
          Text(
            value,
            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
          ),
        ],
      ),
    );
  }
}

/// Short token counts for the composer: 999, 1.2k, 12k, 1.1m.
String formatTokenCount(int value) {
  if (value <= 0) return '0';
  if (value < 1000) return '$value';
  if (value < 1000000) return '${_trim(value / 1000)}k';
  return '${_trim(value / 1000000)}m';
}

String _trim(double value) {
  final fixed = value >= 100
      ? value.toStringAsFixed(0)
      : value.toStringAsFixed(1);
  return fixed.endsWith('.0') ? fixed.substring(0, fixed.length - 2) : fixed;
}
