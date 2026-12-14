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

/// 390dp-wide phone at 200% text: the acceptance check for M2d layout.
Widget _phone(Widget child) => MaterialApp(
  theme: buildDshTheme(),
  builder: (context, app) => MediaQuery(
    data: MediaQuery.of(context).copyWith(
      size: const Size(390, 844),
      textScaler: const TextScaler.linear(2),
    ),
    child: app!,
  ),
  home: child,
);

Widget _narrow(Widget child) => MaterialApp(
  theme: buildDshTheme(),
  builder: (context, app) => MediaQuery(
    data: MediaQuery.of(context)
        .copyWith(size: const Size(320, 640), textScaler: TextScaler.noScaling),
    child: app!,
  ),
  home: child,
);

DshAppState _paired({String? pendingKind}) => DshAppState.fromMap({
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
      'cwd': '/home/user/DSH',
      'updatedAt': 1797070000000,
    },
  ],
  'devices': [
    {
      'deviceId': 'd1',
      'name': 'This phone',
      'scope': 'operator',
      'lastSeenAt': 1797070000000,
      'current': true,
    },
  ],
  'transports': [
    {'url': 'http://127.0.0.1:3090', 'current': true, 'reachable': true},
    {'url': 'https://dsh.example.com', 'current': false, 'reachable': false},
  ],
  'conversation': {
    'sessionId': 's1',
    'title': 'Layout',
    'connected': true,
    'items': [
      {'kind': 'message', 'id': 'm1', 'role': 'user', 'text': 'hi', 'seq': 1},
      {
        'kind': 'message',
        'id': 'm2',
        'role': 'assistant',
        'text': '## Heading\n\nSome **bold** text and `code`.\n\n- item',
        'seq': 2,
      },
    ],
    'pending': pendingKind == null
        ? <Object>[]
        : [
            {
              'kind': pendingKind,
              'rpcId': 'p1',
              'sessionId': 's1',
              'toolName': 'bash',
              'reason': 'Needs approval',
              'questions': [
                {
                  'id': 'q',
                  'question': 'Pick one',
                  'multiSelect': false,
                  'options': [
                    {'label': 'Red'},
                  ],
                },
              ],
            },
          ],
  },
});

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  setUp(() {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'ok': true};
    });
  });

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  testWidgets('pair, sessions, conversation, settings fit 390dp at 2x', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    final pairState = DshAppState.fromMap({'revision': 1});
    await tester.pumpWidget(
      _phone(PairScreen(bridge: DshBridge(), state: pairState)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'pair screen');

    final state = _paired();
    await tester.pumpWidget(
      _phone(SessionsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'sessions screen');
    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'sessions left drawer');
    tester.state<ScaffoldState>(find.byType(Scaffold)).closeDrawer();
    await tester.pumpAndSettle();
    expect(find.byTooltip('页面工具'), findsNothing);

    await tester.pumpWidget(
      _phone(ConversationScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'conversation screen');
    expect(find.byTooltip('更换模型'), findsOneWidget);
    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'conversation left drawer');
    tester.state<ScaffoldState>(find.byType(Scaffold)).closeDrawer();
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('工具'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'conversation right drawer');
    tester.state<ScaffoldState>(find.byType(Scaffold)).closeEndDrawer();
    await tester.pumpAndSettle();

    await tester.pumpWidget(
      _phone(SettingsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'settings screen');
  });

  testWidgets('the four screens fit a 320dp narrow phone', (tester) async {
    await tester.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    final pairState = DshAppState.fromMap({'revision': 1});
    await tester.pumpWidget(
      _narrow(PairScreen(bridge: DshBridge(), state: pairState)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'pair screen');

    final state = _paired();
    await tester.pumpWidget(
      _narrow(SessionsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'sessions screen');
    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'sessions left drawer');
    tester.state<ScaffoldState>(find.byType(Scaffold)).closeDrawer();
    await tester.pumpAndSettle();
    expect(find.byTooltip('页面工具'), findsNothing);

    await tester.pumpWidget(
      _narrow(ConversationScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'conversation screen');
    expect(find.byTooltip('更换模型'), findsOneWidget);
    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'conversation left drawer');
    tester.state<ScaffoldState>(find.byType(Scaffold)).closeDrawer();
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('工具'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'conversation right drawer');
    tester.state<ScaffoldState>(find.byType(Scaffold)).closeEndDrawer();
    await tester.pumpAndSettle();

    await tester.pumpWidget(
      _narrow(SettingsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'settings screen');
  });
}
