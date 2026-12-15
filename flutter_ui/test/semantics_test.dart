import 'dart:ui' show Tristate;

import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/plugins_screen.dart';
import 'package:dsh_flutter_ui/screens/sessions_screen.dart';
import 'package:dsh_flutter_ui/screens/settings_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

DshAppState _state({List<Map<String, dynamic>> plugins = const []}) =>
    DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'instanceName': 'WSL',
        'deviceId': 'd1',
      },
      'myScope': 'admin',
      'sessions': [
        {
          'sessionId': 's1',
          'title': 'A fairly long session title that should ellipsize',
          'cwd': '/work/DSH',
          'updatedAt': 1797070000000,
        },
      ],
      'plugins': plugins,
    });

Widget _app(Widget child) =>
    MaterialApp(theme: buildDshTheme(), home: child);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  setUp(() {
    messenger.setMockMethodCallHandler(channel, (call) async => {'ok': true});
  });

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  testWidgets('a settings switch row merges its label and toggle state', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await tester.binding.setSurfaceSize(const Size(390, 1400));
    try {
      await tester.pumpWidget(
        _app(SettingsScreen(bridge: DshBridge(), state: _state())),
      );
      await tester.pump();
      await tester.tap(find.text('连接与线路'));
      await tester.pumpAndSettle();

      final data = tester
          .getSemantics(find.text('P2P 线路（WebRTC）'))
          .getSemanticsData();
      expect(data.label, contains('P2P 线路（WebRTC）'));
      expect(data.label, contains('需保持通道在线'));
      expect(data.flagsCollection.isToggled, isNot(Tristate.none));
      expect(data.hasAction(SemanticsAction.tap), isTrue);
    } finally {
      handle.dispose();
      await tester.binding.setSurfaceSize(null);
    }
  });

  testWidgets('a session card is one button with title and cwd', (tester) async {
    final handle = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        _app(SessionsScreen(bridge: DshBridge(), state: _state())),
      );
      await tester.pump();

      final data = tester
          .getSemantics(
            find.text('A fairly long session title that should ellipsize'),
          )
          .getSemanticsData();
      expect(data.label, contains('A fairly long session title'));
      expect(data.label, contains('/work/DSH'));
      expect(data.hasAction(SemanticsAction.tap), isTrue);
      expect(data.hasAction(SemanticsAction.longPress), isTrue);
    } finally {
      handle.dispose();
    }
  });

  testWidgets('a drawer item exposes its label as a button', (tester) async {
    final handle = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        _app(SessionsScreen(bridge: DshBridge(), state: _state())),
      );
      await tester.pump();
      await tester.tap(find.byTooltip('导航'));
      await tester.pumpAndSettle();

      final data = tester
          .getSemantics(find.text('设置').last)
          .getSemanticsData();
      expect(data.label, contains('设置'));
      expect(data.hasAction(SemanticsAction.tap), isTrue);
    } finally {
      handle.dispose();
    }
  });

  testWidgets('a plugin toggle announces name and switched state', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        _app(
          PluginsScreen(
            bridge: DshBridge(),
            state: _state(
              plugins: [
                {
                  'id': 'demo',
                  'title': 'Demo Plugin',
                  'description': 'Adds a demo projection.',
                  'enabled': true,
                  'phase': 'active',
                },
              ],
            ),
          ),
        ),
      );
      await tester.pump();

      final data = tester
          .getSemantics(find.text('Demo Plugin'))
          .getSemanticsData();
      expect(data.label, contains('Demo Plugin'));
      expect(data.label, contains('运行中'));
      expect(data.flagsCollection.isToggled, isNot(Tristate.none));
      expect(data.flagsCollection.isToggled, Tristate.isTrue);
      expect(data.hasAction(SemanticsAction.tap), isTrue);
    } finally {
      handle.dispose();
    }
  });
}
