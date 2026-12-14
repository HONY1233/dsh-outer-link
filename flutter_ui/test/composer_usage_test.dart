import 'package:dsh_flutter_ui/composer_usage.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

DshStatsResponse _stats() => DshStatsResponse.fromMap({
  'sessionId': 's1',
  'stats': {'turns': 3, 'steps': 12},
  'tokens': {
    'uncachedInputTokens': 8200,
    'outputTokens': 3100,
    'cacheReadTokens': 2000,
    'cacheWriteTokens': 0,
    'totalTokens': 13300,
  },
  'pressure': {
    'pressureTokens': 12400,
    'projectedTokens': 12400,
    'contextWindow': 128000,
  },
});

Widget _host(Widget child) => MaterialApp(
  theme: buildDshTheme(),
  home: Scaffold(
    backgroundColor: DshColors.background,
    body: Align(alignment: Alignment.bottomCenter, child: child),
  ),
);

void main() {
  test('formats token counts compactly', () {
    expect(formatTokenCount(0), '0');
    expect(formatTokenCount(999), '999');
    expect(formatTokenCount(12400), '12.4k');
    expect(formatTokenCount(128000), '128k');
    expect(formatTokenCount(1000000), '1m');
  });

  testWidgets('shows context, token and turn usage', (tester) async {
    await tester.pumpWidget(_host(DshComposerUsage(stats: _stats())));

    expect(find.text('9.7%'), findsOneWidget);
    expect(find.textContaining('12.4k / 128k'), findsOneWidget);
    expect(find.text('↑ 8.2k'), findsOneWidget);
    expect(find.text('↓ 3.1k'), findsOneWidget);
    expect(find.text('缓存 2k'), findsOneWidget);
    expect(find.text('3 回合 · 12 步'), findsOneWidget);
  });

  testWidgets('loading and failure stay quiet and retryable', (tester) async {
    var retried = false;
    await tester.pumpWidget(
      _host(DshComposerUsage(loading: true, onRetry: () => retried = true)),
    );
    expect(find.text('正在读取用量…'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);

    await tester.pumpWidget(
      _host(DshComposerUsage(error: 'offline', onRetry: () => retried = true)),
    );
    expect(find.text('用量暂不可用'), findsOneWidget);
    await tester.tap(find.text('重试'));
    expect(retried, isTrue);
  });

  testWidgets('fits 320dp at 2x text', (tester) async {
    await tester.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(
          size: Size(320, 640),
          textScaler: TextScaler.linear(2),
        ),
        child: _host(DshComposerUsage(stats: _stats())),
      ),
    );
    expect(tester.takeException(), isNull);
  });
}
