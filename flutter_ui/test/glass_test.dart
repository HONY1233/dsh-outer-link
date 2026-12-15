import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/glass.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/settings_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  setUp(() {
    dshGlassStrength.value = DshGlassStrength.full;
    DshGlassPolicy.debugDisable = true;
  });

  tearDown(() {
    dshGlassStrength.value = DshGlassStrength.full;
    DshGlassPolicy.debugDisable = true;
    messenger.setMockMethodCallHandler(channel, null);
  });

  test('strength round-trips and unknown values fall back to full', () {
    expect(DshGlassStrength.parse('overlays'), DshGlassStrength.overlays);
    expect(DshGlassStrength.parse('off'), DshGlassStrength.off);
    expect(DshGlassStrength.parse('nonsense'), DshGlassStrength.full);
    expect(DshGlassStrength.parse(null), DshGlassStrength.full);

    expect(
      DshGlassPolicy.allows(DshGlassLevel.g1),
      isFalse,
    ); // debugDisable in tests
    DshGlassPolicy.debugDisable = false;
    dshGlassStrength.value = DshGlassStrength.overlays;
    expect(DshGlassPolicy.allows(DshGlassLevel.g1), isTrue);
    expect(DshGlassPolicy.allows(DshGlassLevel.g2), isFalse);
    dshGlassStrength.value = DshGlassStrength.off;
    expect(DshGlassPolicy.allows(DshGlassLevel.g1), isFalse);
  });

  testWidgets('only G1 samples the backdrop while glass is enabled', (
    tester,
  ) async {
    DshGlassPolicy.debugDisable = false;
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: DshBackdrop(
          child: Column(
            children: [
              DshGlass(
                level: DshGlassLevel.g1,
                child: const SizedBox(width: 100, height: 40),
              ),
              DshGlass(
                level: DshGlassLevel.g2,
                child: const SizedBox(width: 100, height: 40),
              ),
            ],
          ),
        ),
      ),
    );
    expect(find.byType(BackdropFilter), findsOneWidget);
  });

  testWidgets('off renders every tier solid without a backdrop sample', (
    tester,
  ) async {
    DshGlassPolicy.debugDisable = false;
    dshGlassStrength.value = DshGlassStrength.off;
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: DshBackdrop(
          child: DshGlass(
            level: DshGlassLevel.g1,
            child: const SizedBox(width: 100, height: 40),
          ),
        ),
      ),
    );
    expect(find.byType(BackdropFilter), findsNothing);
  });

  testWidgets('switching strength does not move a glass surface', (
    tester,
  ) async {
    DshGlassPolicy.debugDisable = false;
    Widget page() => MaterialApp(
      theme: buildDshTheme(),
      home: DshBackdrop(
        child: Center(
          child: DshGlass(
            level: DshGlassLevel.g2,
            padding: const EdgeInsets.all(16),
            child: const Text('固定尺寸内容'),
          ),
        ),
      ),
    );

    await tester.pumpWidget(page());
    final before = tester.getSize(find.byType(DshGlass));

    dshGlassStrength.value = DshGlassStrength.off;
    await tester.pumpWidget(page());
    await tester.pump();
    final after = tester.getSize(find.byType(DshGlass));

    expect(after, before);
  });

  testWidgets('settings offers the three glass strengths', (tester) async {
    MethodCall? seen;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'setGlassStrength') seen = call;
      return {'ok': true};
    });

    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'transports': [
        {'url': 'http://127.0.0.1:3090', 'current': true},
      ],
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('外观'));
    await tester.pumpAndSettle();

    expect(find.text('外观'), findsOneWidget);
    expect(find.text('全玻璃'), findsOneWidget);
    expect(find.text('仅悬浮层'), findsOneWidget);
    expect(find.text('关闭'), findsOneWidget);

    await tester.tap(find.text('关闭'));
    await tester.pump();

    expect(seen?.method, 'setGlassStrength');
    expect(seen?.arguments['value'], 'off');
    expect(dshGlassStrength.value, DshGlassStrength.off);
  });
}
