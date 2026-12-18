import 'package:dsh_flutter_ui/pixel_whale.dart';
import 'package:dsh_flutter_ui/splash.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Future<void> _pumpUntilAtlas(WidgetTester tester) async {
  for (var i = 0; i < 20; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 50)),
    );
    await tester.pump();
    final painted = tester
        .widgetList<CustomPaint>(
          find.descendant(
            of: find.byType(PixelWhale),
            matching: find.byType(CustomPaint),
          ),
        )
        .any((paint) => paint.painter != null);
    if (painted) return;
  }
  fail('pixel whale atlas did not paint');
}

Future<void> _pumpUntil(WidgetTester tester, bool Function() done) async {
  for (var i = 0; i < 20; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 50)),
    );
    await tester.pump();
    if (done()) return;
  }
  fail('condition did not become true');
}

void main() {
  testWidgets('splash plays the whale once and completes after a full pass', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    var completed = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SplashScreen(
          onRetry: () async {},
          onAnimationCompleted: () => completed++,
        ),
      ),
    );

    expect(find.text('DeepSeek Harness'), findsOneWidget);
    expect(find.text('移动控制台'), findsOneWidget);
    expect(find.text('正在连接电脑…'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    final whale = tester.widget<PixelWhale>(find.byType(PixelWhale));
    expect(whale.autoplay, isTrue);
    expect(whale.speed, 2);
    expect(whale.intensity, greaterThan(1));
    expect(whale.onCompleted, isNotNull);

    await _pumpUntilAtlas(tester);
    expect(completed, 0);

    // 2× playback lasts 2.85s; the splash must not complete early.
    await tester.pump(const Duration(milliseconds: 16));
    await tester.pump(const Duration(milliseconds: 2000));
    expect(completed, 0);
    await tester.pump(const Duration(milliseconds: 1000));
    await tester.pump();
    expect(completed, 1);

    // One pass only: no loop and no second completion.
    await tester.pump(const Duration(seconds: 4));
    expect(completed, 1);
  });

  testWidgets('splash waits for the platform splash before playing', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    var completed = 0;

    Widget build(bool active) => MaterialApp(
      theme: buildDshTheme(),
      home: SplashScreen(
        onRetry: () async {},
        animationActive: active,
        onAnimationCompleted: () => completed++,
      ),
    );

    await tester.pumpWidget(build(false));
    await tester.pump();
    expect(
      tester.widget<PixelWhale>(find.byType(PixelWhale)).autoplay,
      isFalse,
    );
    await tester.pump(const Duration(seconds: 3));
    expect(completed, 0);

    await tester.pumpWidget(build(true));
    await tester.pump();
    expect(tester.widget<PixelWhale>(find.byType(PixelWhale)).autoplay, isTrue);
    await _pumpUntilAtlas(tester);
    expect(completed, 0);
    await tester.pump(const Duration(milliseconds: 2000));
    expect(completed, 0);
    await tester.pump(const Duration(milliseconds: 1000));
    await tester.pump();
    expect(completed, 1);
  });

  testWidgets('reduced motion completes the splash without playing', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    var completed = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: MediaQuery(
          data: const MediaQueryData(
            size: Size(390, 844),
            disableAnimations: true,
          ),
          child: SplashScreen(
            onRetry: () async {},
            onAnimationCompleted: () => completed++,
          ),
        ),
      ),
    );
    await tester.pump();
    await _pumpUntil(tester, () => completed > 0);
    expect(completed, 1);
    await tester.pump(const Duration(seconds: 4));
    expect(completed, 1);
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
