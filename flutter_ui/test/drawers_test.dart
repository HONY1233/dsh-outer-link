import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/connection_dock.dart';
import 'package:dsh_flutter_ui/layout_shell.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/screens/sessions_screen.dart';
import 'package:dsh_flutter_ui/screens/settings_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:dsh_flutter_ui/widgets.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _state({
  String scope = 'admin',
  bool running = false,
  bool withConversation = false,
  String webUiUrl = '',
}) => {
  'revision': 1,
  'credentials': {
    'baseUrl': 'http://127.0.0.1:3090',
    'instanceId': 'dev4001',
    'instanceName': 'WSL',
    'deviceId': 'd1',
  },
  'myScope': scope,
  'webUi': {'url': webUiUrl},
  'hosts': [
    {
      'deviceId': 'd1',
      'label': 'WSL',
      'baseUrl': 'http://127.0.0.1:3090',
      'instanceId': 'dev4001',
      'current': true,
      'lastUsedAt': 0,
    },
    {
      'deviceId': 'd2',
      'label': 'Studio',
      'baseUrl': 'https://dsh.example.com',
      'instanceId': 'dev4002',
      'current': false,
      'lastUsedAt': 0,
    },
  ],
  'sessions': [
    {
      'sessionId': 's1',
      'title': 'Fix the build',
      'cwd': '/work/DSH',
      'updatedAt': 1797070000000,
    },
    {
      'sessionId': 's2',
      'title': 'Review transport fallback',
      'cwd': '/work/DSH',
      'running': true,
      'updatedAt': 1797070000000,
    },
  ],
  if (withConversation)
    'conversation': {
      'sessionId': 's1',
      'title': 'Fix the build',
      'items': [],
      'outgoing': [],
      'pending': [],
      'running': running,
      'connected': true,
      'loading': false,
      'hasMore': false,
      'lastSeq': 3,
      'modelCurrent': {'provider': 'p', 'model': 'm1'},
    },
};

DshAppState _app(Map<String, dynamic> map) => DshAppState.fromMap(map);

Widget _phone(Widget child) => MaterialApp(theme: buildDshTheme(), home: child);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  const stateChannel = EventChannel('dev.dsh.mobile/state');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  late List<String> calls;

  setUp(() {
    calls = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      return {'ok': true};
    });
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(onListen: (_, _) {}),
    );
  });

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
    messenger.setMockStreamHandler(stateChannel, null);
  });

  testWidgets('sessions left drawer mirrors the desktop sidebar', (
    tester,
  ) async {
    final state = _app(_state());
    await tester.pumpWidget(
      _phone(SessionsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();

    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();

    final drawer = find.byType(Drawer);
    expect(drawer, findsOneWidget);
    expect(find.text('移动控制台'), findsOneWidget);
    expect(find.text('新建会话'), findsOneWidget);
    expect(find.text('全局面板'), findsOneWidget);
    expect(find.text('插件'), findsOneWidget);
    expect(find.text('自动化任务'), findsOneWidget);
    expect(find.text('全部工作区'), findsOneWidget);
    expect(find.text('未登记工作区'), findsOneWidget);
    expect(find.text('最近会话'), findsNothing);

    await tester.tap(find.text('设置'));
    await tester.pumpAndSettle();

    expect(find.byType(SettingsScreen), findsOneWidget);
    expect(find.text('移动控制台'), findsNothing);
  });

  testWidgets('sessions back closes its drawer at the app root', (
    tester,
  ) async {
    final state = _app(_state());
    await tester.pumpWidget(
      _phone(SessionsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();

    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();
    expect(find.text('移动控制台'), findsOneWidget);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();

    expect(find.text('移动控制台'), findsNothing);
    expect(find.byType(SessionsScreen), findsOneWidget);
  });

  testWidgets('sessions host row still opens the shared switcher', (
    tester,
  ) async {
    final state = _app(_state());
    await tester.pumpWidget(
      _phone(SessionsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();

    await tester.tap(find.text('WSL').first);
    await tester.pumpAndSettle();

    expect(find.text('已配对的电脑'), findsOneWidget);
    expect(find.text('Studio'), findsOneWidget);
    expect(find.text('添加电脑'), findsOneWidget);
  });

  testWidgets('left drawer starts a new session after closing', (tester) async {
    final state = _app(_state());
    await tester.pumpWidget(
      _phone(SessionsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();

    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('新建会话'));
    await tester.pumpAndSettle();

    expect(find.text('在哪个工作区新建？'), findsOneWidget);
    expect(find.text('移动控制台'), findsNothing);
    expect(calls, contains('refreshWorkspaces'));
  });

  testWidgets('the session list has no right drawer or floating button', (
    tester,
  ) async {
    final state = _app(_state());
    await tester.pumpWidget(
      _phone(SessionsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();

    expect(find.byTooltip('页面工具'), findsNothing);
    expect(find.byType(FloatingActionButton), findsNothing);

    await tester.tap(find.byTooltip('搜索'));
    await tester.pumpAndSettle();
    expect(find.byType(TextField), findsOneWidget);
  });

  testWidgets('conversation back closes its drawer before the session', (
    tester,
  ) async {
    final state = _app(_state(withConversation: true));
    await tester.pumpWidget(
      _phone(ConversationScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();

    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();
    expect(find.byType(NavShell), findsOneWidget);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.byType(NavShell), findsNothing);
    expect(calls, isNot(contains('closeSession')));

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(calls, contains('closeSession'));
  });

  testWidgets('conversation tools drawer lists tools and environment', (
    tester,
  ) async {
    final state = _app(
      _state(scope: 'operator', withConversation: true, running: true),
    );
    await tester.pumpWidget(
      _phone(ConversationScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();

    await tester.tap(find.byTooltip('更多'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('会话工具…'));
    await tester.pumpAndSettle();

    expect(find.text('环境'), findsOneWidget);
    expect(find.text('工作目录'), findsOneWidget);
    expect(find.text('分支'), findsOneWidget);
    expect(find.text('未登记工作区'), findsOneWidget);
    expect(find.text('需要先登记工作区'), findsOneWidget);
    expect(find.text('文件'), findsOneWidget);
    expect(find.text('终端'), findsOneWidget);
    expect(find.text('变更'), findsWidgets);
    await tester.drag(find.byType(ListView).last, const Offset(0, -420));
    await tester.pumpAndSettle();
    expect(find.text('统计'), findsOneWidget);
    expect(find.text('更换模型'), findsNothing);
    expect(find.text('电脑 Web 面板'), findsNothing);

    await tester.tap(find.text('终端'));
    await tester.pumpAndSettle();

    expect(find.textContaining('终端需要管理员权限'), findsOneWidget);
    expect(find.text('环境'), findsNothing);
  });

  testWidgets('the Web UI entry appears only when the host configures it', (
    tester,
  ) async {
    final state = _app(
      _state(
        withConversation: true,
        webUiUrl: 'https://dsh.example.com',
      ),
    );
    await tester.pumpWidget(
      _phone(ConversationScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();

    await tester.tap(find.byTooltip('更多'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('会话工具…'));
    await tester.pumpAndSettle();
    await tester.drag(find.byType(ListView).last, const Offset(0, -420));
    await tester.pumpAndSettle();

    expect(find.text('电脑 Web 面板'), findsOneWidget);
    expect(find.textContaining('实验'), findsOneWidget);
  });

  testWidgets('a one-shot child session is read-only and returns to its parent', (
    tester,
  ) async {
    final map = _state(withConversation: true);
    final conversation = map['conversation'] as Map<String, dynamic>;
    conversation['parentSessionId'] = 'p1';
    conversation['subagentMode'] = 'one-shot';
    await tester.pumpWidget(
      _phone(ConversationScreen(bridge: DshBridge(), state: _app(map))),
    );
    await tester.pump();

    expect(find.textContaining('只读'), findsOneWidget);
    expect(find.text('发送消息...'), findsNothing);
    expect(find.byTooltip('返回上级会话'), findsOneWidget);

    await tester.binding.handlePopRoute();
    await tester.pump();

    expect(calls, contains('backFromConversation'));
    expect(calls, isNot(contains('closeSession')));
  });

  testWidgets('conversation more menu stops a running turn', (tester) async {
    final state = _app(_state(withConversation: true, running: true));
    await tester.pumpWidget(
      _phone(ConversationScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();

    await tester.tap(find.byTooltip('更多'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('停止生成'));
    await tester.pumpAndSettle();

    expect(calls, contains('cancel'));
  });

  Map<String, dynamic> connectionMap({
    required String sentence,
    required String word,
    required String? action,
    required int signal,
    required bool stale,
  }) {
    final map = _state(withConversation: true);
    map['connectionLine'] = {
      'sentence': sentence,
      'word': word,
      'action': action,
      'signal': signal,
      'stale': stale,
    };
    map['connection'] = {
      'mode': 'p2p',
      'label': 'P2P 直连',
      'signal': signal,
      'latencyMs': 22,
      'connected': word == '可操作',
      'phase': word == '可操作' ? 'connected' : 'offline',
      'peerState': word == '可操作' ? 'valid' : 'none',
      'linkState': word == '可操作' ? 'up' : 'down',
      'streamState': word == '可操作' ? 'live' : 'down',
      'cursorState': 'fresh',
    };
    return map;
  }

  testWidgets('connection dock shows mode, signal and latency while nav has none', (
    tester,
  ) async {
    final map = connectionMap(
      sentence: 'P2P 直连 · 22ms',
      word: '可操作',
      action: '探测线路',
      signal: 4,
      stale: false,
    );
    await tester.pumpWidget(
      _phone(ConversationScreen(bridge: DshBridge(), state: _app(map))),
    );
    await tester.pump();

    expect(find.text('P2P 直连 · 22ms'), findsOneWidget);
    expect(find.bySemanticsLabel('连接状态：P2P 直连 · 22ms，强，管理员'), findsOneWidget);
    final bars = tester.widget<DshSignalBars>(
      find.descendant(
        of: find.byType(ConnectionDock),
        matching: find.byType(DshSignalBars),
      ),
    );
    expect(bars.signal, 4);

    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();

    expect(find.byType(NavShell), findsOneWidget);
    expect(
      find.descendant(
        of: find.byType(NavShell),
        matching: find.textContaining('22ms'),
      ),
      findsNothing,
    );
    expect(
      find.descendant(
        of: find.byType(NavShell),
        matching: find.byType(DshSignalBars),
      ),
      findsNothing,
    );
    expect(
      find.bySemanticsLabel('WSL，双击切换电脑，切换主机'),
      findsOneWidget,
    );
    expect(calls, contains('refreshConnection'));
  });

  testWidgets('offline dock shows conservative line and drops signal bars to none', (
    tester,
  ) async {
    final map = connectionMap(
      sentence: '未连接',
      word: '需你处理',
      action: '重新配对',
      signal: 0,
      stale: true,
    );
    final conversation = map['conversation'] as Map<String, dynamic>;
    conversation['connected'] = false;
    await tester.pumpWidget(
      _phone(ConversationScreen(bridge: DshBridge(), state: _app(map))),
    );
    await tester.pump();

    expect(find.text('未连接'), findsOneWidget);
    expect(
      find.bySemanticsLabel('连接状态：未连接，无信号，管理员，离线数据'),
      findsOneWidget,
    );
    final bars = tester.widget<DshSignalBars>(
      find.descendant(
        of: find.byType(ConnectionDock),
        matching: find.byType(DshSignalBars),
      ),
    );
    expect(bars.signal, 0);
  });

  testWidgets('missing connectionLine falls back conservatively to offline', (
    tester,
  ) async {
    final map = _state(withConversation: true);
    map['connectionLine'] = {'sentence': '44ms', 'word': 'broken'};
    await tester.pumpWidget(
      _phone(ConversationScreen(bridge: DshBridge(), state: _app(map))),
    );
    await tester.pump();

    expect(find.text('未连接'), findsOneWidget);
    expect(
      find.bySemanticsLabel('连接状态：未连接，无信号，管理员，离线数据'),
      findsOneWidget,
    );
  });
}
