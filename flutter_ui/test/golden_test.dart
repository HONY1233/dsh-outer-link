import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/screens/pair_screen.dart';
import 'package:dsh_flutter_ui/screens/sessions_screen.dart';
import 'package:dsh_flutter_ui/screens/settings_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

/// Golden coverage for the four main surfaces at a fixed 390x844 viewport.
///
/// Text renders with the test font (Ahem), so these guard layout/colour and
/// not typeface; run with `flutter test --update-goldens test/golden_test.dart`
/// after intentional visual changes.
DshAppState _state({bool paired = true}) => DshAppState.fromMap({
  'revision': 1,
  if (paired) 'credentials': {
    'baseUrl': 'http://127.0.0.1:3090',
    'instanceId': 'dev4001',
    'instanceName': 'WSL',
    'deviceId': 'd1',
    'autoTransport': true,
  },
  'myScope': 'admin',
  'sessions': [
    {
      'sessionId': 's1',
      'title': 'Fix the build',
      'cwd': '/home/user/DSH',
      'updatedAt': 0,
      'lastSeq': 12,
    },
    {
      'sessionId': 's2',
      'title': 'Review transport fallback',
      'cwd': '/home/user/DSH',
      'updatedAt': 0,
      'running': true,
      'lastSeq': 3,
    },
  ],
  'transports': [
    {
      'url': 'http://127.0.0.1:3090',
      'current': true,
      'reachable': true,
      'latencyMs': 11,
    },
    {
      'url': 'http://127.0.0.1:3091',
      'current': false,
      'reachable': true,
      'latencyMs': 18,
    },
  ],
  'p2p': {'connected': true, 'latencyMs': 22, 'channel': 'dsh'},
  'p2pTunnel': {'healthMs': 14, 'sessions': 2, 'sseFrames': 1},
  'devices': [
    {
      'deviceId': 'd1',
      'name': 'This phone',
      'platform': 'android',
      'scope': 'operator',
      'lastSeenAt': 0,
      'current': true,
    },
    {
      'deviceId': 'd2',
      'name': 'CLI Pixel',
      'platform': 'cli',
      'scope': 'operator',
      'lastSeenAt': 0,
      'current': false,
    },
  ],
  'conversation': {
    'sessionId': 's1',
    'title': 'Fix the build',
    'connected': true,
    'lastSeq': 3,
    'items': [
      {
        'kind': 'message',
        'role': 'user',
        'text': 'Why is assembleDebug slow?',
        'time': 0,
        'seq': 1,
      },
      {
        'kind': 'message',
        'role': 'assistant',
        'text':
            'The Flutter **debug** engine dominates the APK. Run `flutter analyze` first.',
        'time': 0,
        'seq': 2,
      },
      {
        'kind': 'tool',
        'callId': 'c1',
        'name': 'terminal',
        'title': 'flutter analyze',
        'status': 'done',
        'output': 'No issues found!',
        'time': 0,
        'seq': 3,
      },
    ],
  },
});

Widget _phone(Widget child) => MaterialApp(theme: buildDshTheme(), home: child);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  const stateChannel = EventChannel('dev.dsh.mobile/state');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  setUp(() {
    messenger.setMockMethodCallHandler(channel, (call) async => {'ok': true});
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(onListen: (_, _) {}),
    );
  });

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
    messenger.setMockStreamHandler(stateChannel, null);
  });

  Future<void> golden(
    WidgetTester tester,
    Widget screen,
    String name,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_phone(screen));
    await tester.pumpAndSettle();
    await expectLater(
      find.byType(MaterialApp),
      matchesGoldenFile('goldens/$name.png'),
    );
  }

  testWidgets('pair golden', (tester) async {
    await golden(
      tester,
      PairScreen(bridge: DshBridge(), state: _state(paired: false)),
      'pair',
    );
  });

  testWidgets('sessions golden', (tester) async {
    await golden(
      tester,
      SessionsScreen(bridge: DshBridge(), state: _state()),
      'sessions',
    );
  });

  testWidgets('conversation golden', (tester) async {
    await golden(
      tester,
      ConversationScreen(bridge: DshBridge(), state: _state()),
      'conversation',
    );
  });

  testWidgets('settings golden', (tester) async {
    await golden(
      tester,
      SettingsScreen(bridge: DshBridge(), state: _state()),
      'settings',
    );
  });
}
