import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/screens/settings_screen.dart';
import 'package:dsh_flutter_ui/session_list_panel.dart';
import 'package:dsh_flutter_ui/session_tools_sheet.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _map({required Map<String, String> surfaces}) => {
  'revision': 1,
  'credentials': {
    'baseUrl': 'http://127.0.0.1:3090',
    'instanceId': 'dev4001',
    'instanceName': 'WSL',
    'deviceId': 'd1',
  },
  'myScope': 'admin',
  'surfaceStates': surfaces,
  'workspaces': [
    {
      'workspaceId': 'w1',
      'title': 'Project',
      'path': '/work/project',
      'sessionIds': ['s1'],
    },
  ],
  'sessions': [
    {
      'sessionId': 's1',
      'title': 'Fix the build',
      'cwd': '/work/project',
      'updatedAt': 0,
    },
  ],
  'conversation': {
    'sessionId': 's1',
    'title': 'Fix the build',
    'connected': true,
    'running': false,
    'items': <Object>[],
    'outgoing': <Object>[],
    'pending': <Object>[],
    'modelCurrent': {'provider': 'p', 'model': 'm'},
  },
};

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

  testWidgets('absent runtimePanels and feedback hide their drawer entries', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(800, 2000));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final state = DshAppState.fromMap(
      _map(surfaces: {
        'runtimePanels': 'absent',
        'feedback': 'absent',
        'sessionTitle': 'available',
      }),
    );
    await tester.pumpWidget(
      _phone(
        Scaffold(
          body: SessionToolsSheet(
            bridge: DshBridge(),
            initialState: state,
            onOpenWorkspace: () {},
            onTerminal: () {},
            onGit: () {},
            onStats: () {},
            onWebPanel: () {},
            onOpenFloat: () {},
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('LSP 查询'), findsNothing);
    expect(find.text('Cordis 运行时'), findsNothing);
    expect(find.text('反馈'), findsNothing);
  });

  testWidgets('available runtimePanels and feedback keep their drawer entries', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(800, 2000));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final state = DshAppState.fromMap(
      _map(surfaces: {
        'runtimePanels': 'available',
        'feedback': 'available',
        'sessionTitle': 'available',
      }),
    );
    await tester.pumpWidget(
      _phone(
        Scaffold(
          body: SessionToolsSheet(
            bridge: DshBridge(),
            initialState: state,
            onOpenWorkspace: () {},
            onTerminal: () {},
            onGit: () {},
            onStats: () {},
            onWebPanel: () {},
            onOpenFloat: () {},
          ),
        ),
      ),
    );
    await tester.pump();
    final list = find.byType(Scrollable).first;
    await tester.scrollUntilVisible(find.text('LSP 查询'), 200, scrollable: list);
    expect(find.text('LSP 查询'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Cordis 运行时'), 200, scrollable: list);
    expect(find.text('Cordis 运行时'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('反馈'), 200, scrollable: list);
    expect(find.text('反馈'), findsOneWidget);
  });

  testWidgets('absent sessionTitle hides local search in the session list', (
    tester,
  ) async {
    final state = DshAppState.fromMap(
      _map(surfaces: {'sessionTitle': 'absent'}),
    );
    await tester.pumpWidget(
      _phone(
        Scaffold(
          body: SessionListPanel(
            bridge: DshBridge(),
            state: state,
            onOpenSession: (_) {},
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('搜索会话'), findsNothing);
    expect(find.text('Fix the build'), findsWidgets);
  });

  testWidgets('balance snapshot shows supported:false placeholder and reads on demand', (
    tester,
  ) async {
    final calls = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      return {'ok': true};
    });
    await tester.binding.setSurfaceSize(const Size(800, 2000));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final state = DshAppState.fromMap({
      ..._map(surfaces: {'privilegedSurfaces': 'available'}),
      'privilegedStates': {
        'readonly': {'settings.read': 'available'},
      },
      'privilegedBalanceLoaded': true,
      'privilegedBalanceSupported': false,
    });
    await tester.pumpWidget(
      _phone(
        SurfaceStatesSettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.scrollUntilVisible(
      find.textContaining('supported:false'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.textContaining('supported:false'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('刷新余额快照'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('刷新余额快照'));
    await tester.pump();
    expect(calls, contains('loadPrivilegedBalance'));
  });

  testWidgets('absent sessionTitle hides rename in the conversation menu', (
    tester,
  ) async {
    final state = DshAppState.fromMap(
      _map(surfaces: {'sessionTitle': 'absent', 'runtimePanels': 'available'}),
    );
    await tester.pumpWidget(
      _phone(
        ConversationScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.byTooltip('更多'));
    await tester.pumpAndSettle();
    expect(find.text('重命名会话'), findsNothing);
    expect(find.text('会话工具…'), findsOneWidget);
  });
}
