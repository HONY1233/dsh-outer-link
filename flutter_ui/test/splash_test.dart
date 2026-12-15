import 'package:dsh_flutter_ui/pixel_whale.dart';
import 'package:dsh_flutter_ui/splash.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  testWidgets('splash loops the pixel whale while connecting', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SplashScreen(onRetry: () async {}),
      ),
    );

    expect(find.text('DeepSeek Harness'), findsOneWidget);
    expect(find.text('移动控制台'), findsOneWidget);
    expect(find.text('正在连接电脑…'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    final whale = tester.widget<PixelWhale>(find.byType(PixelWhale));
    expect(whale.repeat, isTrue);
    expect(whale.speed, 2);
    expect(whale.intensity, greaterThan(1));

    // Leave the looping ticker no pending frame to complain about.
    await tester.pump(const Duration(milliseconds: 100));
  });

  testWidgets('splash surfaces a bridge failure with retry', (tester) async {
    var retried = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SplashScreen(
          error: 'bridge unavailable',
          onRetry: () async => retried++,
        ),
      ),
    );

    expect(find.text('Flutter 桥接失败'), findsOneWidget);
    expect(find.text('bridge unavailable'), findsOneWidget);
    expect(find.text('正在连接电脑…'), findsNothing);

    await tester.tap(find.text('重试'));
    await tester.pump();
    expect(retried, 1);
  });
}
