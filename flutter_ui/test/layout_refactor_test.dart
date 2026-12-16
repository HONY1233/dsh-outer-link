import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/connection_dock.dart';
import 'package:dsh_flutter_ui/layout_shell.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/plugins_status.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/screens/host_page.dart';
import 'package:dsh_flutter_ui/screens/settings_page.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _state({
  bool conversation = true,
  bool blank = false,
  String scope = 'admin',
  String lineSentence = '本机转发 · 11ms',
  String lineWord = '可操作',
  String? lineAction = '探测线路',
  int lineSignal = 4,
  bool lineStale = false,
  List<Map<String, dynamic>>? agentPresets,
  bool presetsUnavailable = false,
  List<Map<String, dynamic>>? items,
  List<Map<String, dynamic>>? pluginGroups,
  List<Map<String, dynamic>>? plugins,
}) => {
  'revision': 1,
  'credentials': {
    'baseUrl': 'http://127.0.0.1:3090',
    'instanceId': 'dev4001',
    'instanceName': 'WSL',
    'deviceId': 'd1',
    'autoTransport': true,
  },
  'myScope': scope,
  'webUi': {'url': ''},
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
  'agentPresets': agentPresets ??
      const [
        {
          'id': 'standard',
          'name': '标准模式',
          'isDefault': true,
          'available': true,
        },
        {'id': 'ptc', 'name': 'PTC 模式', 'isDefault': false, 'available': true},
      ],
  'agentPresetsUnavailable': presetsUnavailable,
  'connection': {
    'mode': 'loopback',
    'label': '本机转发',
    'signal': lineSignal,
    'latencyMs': 11,
    'connected': lineWord == '可操作',
    'phase': lineWord == '可操作' ? 'connected' : 'connected',
    'peerState': lineWord == '可操作' ? 'valid' : 'none',
    'linkState': lineWord == '可操作' ? 'up' : 'down',
    'streamState': lineWord == '可操作' ? 'live' : 'reopening',
    'cursorState': 'fresh',
    'pendingApprovals': 0,
    'contract': '2026-12-12',
  },
  'connectionLine': {
    'sentence': lineSentence,
    'word': lineWord,
    'action': lineAction,
    'signal': lineSignal,
    'stale': lineStale,
  },
  'features': ['pluginGroups', 'connectionSummary', 'sessionRepair'],
  'pluginRevision': 'r3',
  'deviceLine': [],
  'devices': [
    {
      'deviceId': 'd1',
      'name': 'This phone',
      'scope': 'admin',
      'current': true,
    },
  ],
  'plugins': ?plugins,
  'pluginGroups': ?pluginGroups,
  if (conversation)
    'conversation': {
      'sessionId': 's1',
      'title': 'Fix the build',
      'connected': lineWord == '可操作',
      'blank': blank,
      'agentPreset': blank ? 'standard' : 'ptc',
      'running': false,
      'items': items ??
          const [
            {
              'kind': 'message',
              'id': 'm1',
              'role': 'user',
              'text': 'Check the build',
              'seq': 1,
            },
            {
              'kind': 'message',
              'id': 'm2',
              'role': 'assistant',
              'text': 'A reply with a code block.\n\n```dart\nfinal veryLong = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";\n```',
              'seq': 2,
            },
          ],
      'outgoing': <Object>[],
      'pending': <Object>[],
      'modelCurrent': {'provider': 'p', 'model': 'm'},
    },
};

DshAppState _app(Map<String, dynamic> map) => DshAppState.fromMap(map);
Widget _phone(Widget child) => MaterialApp(theme: buildDshTheme(), home: child);

const _groupFixture = [
  {
    'id': 'gateway',
    'title': '网关',
    'kind': 'gateway',
    'bundle': {'enabled': true, 'toggleable': false, 'protected': true},
    'items': [
      {
        'id': 'entry-gw',
        'title': '移动网关',
        'description': '连接网关',
        'enabled': true,
        'phase': 'active',
        'protected': true,
        'readOnly': true,
      },
    ],
  },
  {
    'id': 'official',
    'title': '官方',
    'kind': 'official',
    'bundle': {'enabled': true, 'toggleable': true, 'protected': false},
    'items': [
      {
        'id': 'browser',
        'title': '浏览器',
        'description': '打开网页',
        'enabled': true,
        'phase': 'failed',
      },
      {
        'id': 'files',
        'title': '文件',
        'description': '文件浏览',
        'enabled': true,
        'phase': 'active',
      },
    ],
  },
  {
    'id': 'installed',
    'title': '自装',
    'kind': 'installed',
    'items': [
      {
        'id': 'auto',
        'title': '自动化任务',
        'description': '定时任务',
        'enabled': false,
        'phase': 'pending',
      },
    ],
  },
];

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  const stateChannel = EventChannel('dev.dsh.mobile/state');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  late List<MethodCall> calls;
  MockStreamHandlerEventSink? sink;

  setUp(() {
    calls = <MethodCall>[];
    sink = null;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(
        onListen: (_, events) {
          sink = events;
        },
      ),
    );
  });

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
    messenger.setMockStreamHandler(stateChannel, null);
  });

  group('ConnectionDock', () {
    testWidgets('renders line semantics and maps all four actions', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      final fired = <String>[];
      var line = const DshConnectionLine(
        sentence: 'P2P 直连 · 22ms',
        word: '可操作',
        action: '探测线路',
        signal: 4,
        stale: false,
      );

      await tester.pumpWidget(
        _phone(
          Scaffold(
            body: StatefulBuilder(
              builder: (context, setState) => Align(
                alignment: Alignment.bottomCenter,
                child: ConnectionDock(
                  line: line,
                  scopeText: '管理员',
                  onProbe: () => fired.add('probe'),
                  onRehandshake: () => fired.add('rehandshake'),
                  onRepair: () => fired.add('repair'),
                  onOpenDockSheet: () => fired.add('dock'),
                ),
              ),
            ),
          ),
        ),
      );

      expect(
        find.bySemanticsLabel('连接状态：P2P 直连 · 22ms，强，管理员'),
        findsOneWidget,
      );
      final dock = tester.getSize(find.byType(ConnectionDock));
      expect(dock.height, greaterThanOrEqualTo(40));
      expect(dock.height, lessThanOrEqualTo(56));
      await tester.tap(find.text('探测线路'));
      expect(fired, ['probe']);

      for (final entry in <String, String>{
        '重新握手': 'rehandshake',
        '重新配对': 'repair',
        '查看诊断': 'dock',
      }.entries) {
        line = DshConnectionLine(
          sentence: '重连中…',
          word: '等待',
          action: entry.key,
          signal: 3,
          stale: false,
        );
        await tester.pumpWidget(
          _phone(
            Scaffold(
              body: Align(
                alignment: Alignment.bottomCenter,
                child: ConnectionDock(
                  line: line,
                  scopeText: '管理员',
                  onProbe: () => fired.add('probe'),
                  onRehandshake: () => fired.add('rehandshake'),
                  onRepair: () => fired.add('repair'),
                  onOpenDockSheet: () => fired.add('dock'),
                ),
              ),
            ),
          ),
        );
        expect(
          find.bySemanticsLabel('连接状态：重连中…，无信号，管理员'),
          findsOneWidget,
        );
        await tester.tap(find.text(entry.key));
        expect(fired.last, entry.value);
      }
      handle.dispose();
    });

    testWidgets('stale appends offline marker and 200% uses short sentence', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      await tester.pumpWidget(
        _phone(
          MediaQuery(
            data: const MediaQueryData(
              size: Size(320, 640),
              textScaler: TextScaler.linear(2),
            ),
            child: Scaffold(
              body: Align(
                alignment: Alignment.bottomCenter,
                child: ConnectionDock(
                  line: const DshConnectionLine(
                    sentence: '正在建立连接',
                    word: '等待',
                    action: null,
                    signal: 0,
                    stale: false,
                  ),
                  scopeText: '管理员',
                ),
              ),
            ),
          ),
        ),
      );
      expect(find.text('连接中'), findsOneWidget);
      expect(tester.takeException(), isNull);
      expect(
        tester.getSize(find.byType(ConnectionDock)).height,
        lessThanOrEqualTo(56),
      );

      await tester.pumpWidget(
        _phone(
          Scaffold(
            body: Align(
              alignment: Alignment.bottomCenter,
              child: ConnectionDock(
                line: const DshConnectionLine(
                  sentence: '未连接',
                  word: '需你处理',
                  action: '查看诊断',
                  signal: 0,
                  stale: true,
                ),
                scopeText: '管理员',
              ),
            ),
          ),
        ),
      );
      expect(
        find.bySemanticsLabel('连接状态：未连接，无信号，管理员，离线数据'),
        findsOneWidget,
      );
      handle.dispose();
    });
  });

  group('DockSheet and geometry', () {
    testWidgets('four-layer health, four actions, diagnostics and devices', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      final state = _app(_state());
      await tester.pumpWidget(
        _phone(ConversationScreen(bridge: DshBridge(), state: state)),
      );
      await tester.pump();

      await tester.tap(find.byTooltip('连接诊断'));
      await tester.pumpAndSettle();

      expect(find.byType(DockSheet), findsOneWidget);
      expect(
        find.bySemanticsLabel(
          '连接状态：本机转发 · 11ms；链路正常；凭据有效；事件流实时；'
          '待审批 0 项；游标 新鲜；推送兜底 未配置',
        ),
        findsOneWidget,
      );
      for (final action in ['探测线路', '重新握手', '重新配对']) {
        expect(find.text(action), findsWidgets);
      }
      expect(find.text('设备'), findsOneWidget);
      final sheetScroll = find.descendant(
        of: find.byType(DockSheet),
        matching: find.byType(Scrollable),
      );
      await tester.scrollUntilVisible(
        find.text('添加电脑'),
        160,
        scrollable: sheetScroll.first,
      );
      await tester.pumpAndSettle();
      expect(find.text('This phone'), findsOneWidget);
      expect(find.text('添加电脑'), findsOneWidget);
      expect(find.textContaining('Quick Tunnel'), findsOneWidget);

      await tester.scrollUntilVisible(
        find.text('查看诊断'),
        -120,
        scrollable: sheetScroll.first,
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('查看诊断'));
      await tester.pumpAndSettle();
      expect(find.text('phase'), findsOneWidget);
      expect(find.text('复制诊断'), findsOneWidget);
      expect(find.text('generated'), findsNothing);

      // Dock remains visible and the sheet stays above its top edge.
      final dock = find.byType(ConnectionDock);
      final dockRect = tester.getRect(dock);
      final sheetRect = tester.getRect(find.byType(DockSheet));
      expect(sheetRect.bottom, lessThanOrEqualTo(dockRect.top + 0.5));
      expect(sheetRect.height, lessThanOrEqualTo(600 * 0.7 + 0.5));

      // A live state snapshot updates the sheet without resetting diagnostics.
      sink!.success({
        'type': 'state',
        'revision': 2,
        'state': {
          ..._state(
            lineSentence: '部分历史正在同步',
            lineWord: '等待',
            lineAction: null,
          ),
          'revision': 2,
        },
      });
      await tester.pump();
      await tester.pump();
      expect(find.text('phase'), findsOneWidget);
      handle.dispose();
    });

    testWidgets('pulling the Dock row up opens DockSheet', (tester) async {
      final state = _app(_state());
      await tester.pumpWidget(
        _phone(ConversationScreen(bridge: DshBridge(), state: state)),
      );
      await tester.pump();
      final dock = tester.getRect(find.byType(ConnectionDock));
      await tester.dragFrom(
        Offset(120, dock.center.dy),
        const Offset(0, -70),
      );
      await tester.pumpAndSettle();
      expect(find.byType(DockSheet), findsOneWidget);
    });

    testWidgets('Dock remains visible beneath left, right and dock overlays', (
      tester,
    ) async {
      final state = _app(_state());
      await tester.pumpWidget(
        _phone(ConversationScreen(bridge: DshBridge(), state: state)),
      );
      await tester.pump();

      final dockRect = tester.getRect(find.byType(ConnectionDock));
      expect(dockRect.bottom, 600);

      await tester.tap(find.byTooltip('导航'));
      await tester.pumpAndSettle();
      expect(find.byType(NavShell), findsOneWidget);
      final navRect = tester.getRect(find.byType(NavShell));
      expect(navRect.bottom, lessThanOrEqualTo(dockRect.top + 0.5));
      expect(navRect.width, lessThanOrEqualTo(800 * 0.85));
      expect(navRect.width, greaterThanOrEqualTo(280));

      await tester.tap(find.byTooltip('导航'));
      await tester.pumpAndSettle();
      expect(find.byType(NavShell), findsNothing);

      await tester.tap(find.byTooltip('上下文'));
      await tester.pumpAndSettle();
      expect(find.byType(RightDrawerShell), findsOneWidget);
      final rightRect = tester.getRect(find.byType(RightDrawerShell));
      expect(rightRect.bottom, lessThanOrEqualTo(dockRect.top + 0.5));
      expect(find.text('会话工具'), findsOneWidget);
    });

    testWidgets('panel entries push full-screen HostPage and SettingsPage', (
      tester,
    ) async {
      final state = _app(_state());
      await tester.pumpWidget(
        _phone(ConversationScreen(bridge: DshBridge(), state: state)),
      );
      await tester.pump();

      await tester.tap(find.byTooltip('导航'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('这台电脑'));
      await tester.pumpAndSettle();
      expect(find.byType(HostPage), findsOneWidget);
      expect(find.text('这台电脑'), findsOneWidget);

      await tester.tap(find.byTooltip('返回'));
      await tester.pumpAndSettle();
      expect(find.byType(ConversationScreen), findsOneWidget);

      await tester.tap(find.byTooltip('导航'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('设置'));
      await tester.pumpAndSettle();
      expect(find.byType(SettingsPage), findsOneWidget);
      expect(find.text('外观'), findsOneWidget);
      expect(find.text('版本基线'), findsOneWidget);
      expect(find.text('关于'), findsOneWidget);
    });
  });

  group('SessionConfigBar', () {
    testWidgets('active summary opens right context and locked summary greys', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      var opened = 0;
      final active = _app(_state(blank: true)).conversation!;
      await tester.pumpWidget(
        _phone(
          Scaffold(
            body: SessionConfigBar(
              state: _app(_state(blank: true)),
              conversation: active,
              onOpenRightDrawer: () => opened++,
            ),
          ),
        ),
      );
      expect(find.text('Project · 标准模式 · m'), findsOneWidget);
      expect(
        find.bySemanticsLabel('会话配置：Project，标准模式，m，可更改；打开会话上下文'),
        findsOneWidget,
      );
      await tester.tap(find.text('Project · 标准模式 · m'));
      expect(opened, 1);

      final locked = _app(_state(blank: false)).conversation!;
      await tester.pumpWidget(
        _phone(
          Scaffold(
            body: SessionConfigBar(
              state: _app(_state(blank: false)),
              conversation: locked,
              onOpenRightDrawer: () => opened++,
            ),
          ),
        ),
      );
      expect(find.text('Project · PTC 模式 · m'), findsOneWidget);
      expect(find.byIcon(Icons.lock_outline), findsOneWidget);
      expect(
        find.bySemanticsLabel('会话配置：Project，PTC 模式，m，已锁定；打开会话上下文'),
        findsOneWidget,
      );

      await tester.pumpWidget(
        _phone(
          Scaffold(
            body: SessionConfigBar(
              state: _app(
                _state(
                  blank: false,
                  presetsUnavailable: true,
                  agentPresets: const [],
                ),
              ),
              conversation: locked,
              onOpenRightDrawer: () => opened++,
            ),
          ),
        ),
      );
      expect(find.text('Project · m'), findsOneWidget);
      expect(
        find.bySemanticsLabel('会话配置：Project，m，已锁定；打开会话上下文'),
        findsOneWidget,
      );
      handle.dispose();
    });
  });

  group('gestures and overlays', () {
    testWidgets('swipe opens left/right, reverse switches, edges ignored', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      final state = _app(_state());
      await tester.pumpWidget(
        _phone(ConversationScreen(bridge: DshBridge(), state: state)),
      );
      await tester.pump();

      // G1 mid-flow right swipe -> left navigation.
      await tester.dragFrom(const Offset(400, 260), const Offset(140, 0));
      await tester.pumpAndSettle();
      expect(find.byType(NavShell), findsOneWidget);
      expect(find.byType(RightDrawerShell), findsNothing);
      expect(find.byType(ConnectionDock), findsOneWidget);

      // G8 tap scrim closes it.
      await tester.tapAt(const Offset(700, 260));
      await tester.pumpAndSettle();
      expect(find.byType(NavShell), findsNothing);

      // G2 mid-flow left swipe -> right context drawer.
      await tester.dragFrom(const Offset(400, 260), const Offset(-140, 0));
      await tester.pumpAndSettle();
      expect(find.byType(RightDrawerShell), findsOneWidget);
      expect(find.byType(NavShell), findsNothing);
      await tester.tapAt(const Offset(100, 260));
      await tester.pumpAndSettle();
      expect(find.byType(RightDrawerShell), findsNothing);

      // G7 open left, reverse swipe switches to right without stacking.
      await tester.tap(find.byTooltip('导航'));
      await tester.pumpAndSettle();
      expect(find.byType(NavShell), findsOneWidget);
      await tester.dragFrom(const Offset(600, 260), const Offset(-140, 0));
      await tester.pumpAndSettle();
      expect(find.byType(NavShell), findsNothing);
      expect(find.byType(RightDrawerShell), findsOneWidget);
      await tester.tapAt(const Offset(100, 260));
      await tester.pumpAndSettle();

      // G9 edge swipes never open a panel.
      await tester.dragFrom(const Offset(5, 260), const Offset(140, 0));
      await tester.pumpAndSettle();
      expect(find.byType(NavShell), findsNothing);
      await tester.dragFrom(const Offset(795, 260), const Offset(-140, 0));
      await tester.pumpAndSettle();
      expect(find.byType(RightDrawerShell), findsNothing);

      // G10 Dock row belongs to the Dock, not the swipe region.
      final dock = tester.getRect(find.byType(ConnectionDock));
      await tester.dragFrom(
        Offset(200, dock.center.dy),
        const Offset(140, 0),
      );
      await tester.pumpAndSettle();
      expect(find.byType(NavShell), findsNothing);

      // G11 AppBar buttons toggle and expose expanded semantics.
      await tester.tap(find.byTooltip('导航'));
      await tester.pumpAndSettle();
      expect(
        find.bySemanticsLabel('打开会话导航，已展开'),
        findsOneWidget,
      );
      await tester.tap(find.byTooltip('导航'));
      await tester.pumpAndSettle();
      expect(find.byType(NavShell), findsNothing);
      expect(find.bySemanticsLabel('打开会话导航'), findsOneWidget);
      handle.dispose();
    });

    testWidgets('RTL mirrors panel sides and swipe direction', (tester) async {
      final state = _app(_state());
      await tester.pumpWidget(
        MaterialApp(
          theme: buildDshTheme(),
          builder: (context, child) =>
              Directionality(textDirection: TextDirection.rtl, child: child!),
          home: ConversationScreen(bridge: DshBridge(), state: state),
        ),
      );
      await tester.pump();

      await tester.dragFrom(const Offset(400, 260), const Offset(-140, 0));
      await tester.pumpAndSettle();
      final nav = tester.getRect(find.byType(NavShell));
      expect(nav.right, 800);
      expect(find.byType(RightDrawerShell), findsNothing);

      await tester.tap(find.byTooltip('导航'));
      await tester.pumpAndSettle();
      await tester.dragFrom(const Offset(400, 260), const Offset(140, 0));
      await tester.pumpAndSettle();
      final right = tester.getRect(find.byType(RightDrawerShell));
      expect(right.left, 0);
    });

    testWidgets('G4 code block consumes horizontal drag before panels', (
      tester,
    ) async {
      final state = _app(_state());
      await tester.pumpWidget(
        _phone(ConversationScreen(bridge: DshBridge(), state: state)),
      );
      await tester.pump();

      final code = find.byType(SelectableText);
      expect(code, findsWidgets);
      final rect = tester.getRect(code.last);
      await tester.dragFrom(rect.center, const Offset(-120, 0));
      await tester.pumpAndSettle();
      expect(find.byType(NavShell), findsNothing);
      expect(find.byType(RightDrawerShell), findsNothing);
    });

    testWidgets('G5 code block hands over to panels at the scroll boundary', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(const Size(390, 844));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final longLine = 'final veryLong = "${'a' * 240}";';
      final state = _app(
        _state(
          items: [
            {
              'kind': 'message',
              'id': 'm1',
              'role': 'assistant',
              'text': '```dart\n$longLine\n```',
              'seq': 1,
            },
          ],
        ),
      );
      await tester.pumpWidget(
        _phone(ConversationScreen(bridge: DshBridge(), state: state)),
      );
      await tester.pump();

      final code = find.byType(SelectableText);
      expect(code, findsOneWidget);
      final scroller = find.ancestor(
        of: code,
        matching: find.byType(SingleChildScrollView),
      );
      final scrollable = find.descendant(
        of: scroller,
        matching: find.byType(Scrollable),
      );
      final position = tester.state<ScrollableState>(scrollable.first).position;
      expect(position.maxScrollExtent, greaterThan(0));
      position.jumpTo(position.maxScrollExtent);
      await tester.pump();
      final viewport = tester.getRect(scroller.first);
      await tester.dragFrom(
        Offset(viewport.left + 120, viewport.center.dy),
        const Offset(-140, 0),
      );
      await tester.pumpAndSettle();
      expect(find.byType(RightDrawerShell), findsOneWidget);
      expect(find.byType(NavShell), findsNothing);
    });

    testWidgets('G6 DockSheet disables swipe while Dock stays clickable', (
      tester,
    ) async {
      final state = _app(_state());
      await tester.pumpWidget(
        _phone(ConversationScreen(bridge: DshBridge(), state: state)),
      );
      await tester.pump();
      await tester.tap(find.byTooltip('连接诊断'));
      await tester.pumpAndSettle();
      expect(find.byType(DockSheet), findsOneWidget);

      await tester.dragFrom(const Offset(400, 200), const Offset(160, 0));
      await tester.pumpAndSettle();
      expect(find.byType(NavShell), findsNothing);
      expect(find.byType(RightDrawerShell), findsNothing);
      expect(find.byType(DockSheet), findsOneWidget);

      await tester.tap(find.byTooltip('收起'));
      await tester.pumpAndSettle();
      expect(find.byType(DockSheet), findsNothing);
    });

    testWidgets('320dp at 200% text has no overflow across overlays', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(const Size(320, 640));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        MaterialApp(
          theme: buildDshTheme(),
          home: MediaQuery(
            data: const MediaQueryData(
              size: Size(320, 640),
              textScaler: TextScaler.linear(2),
            ),
            child: ConversationScreen(
              bridge: DshBridge(),
              state: _app(
                _state(
                  lineSentence: '重连中… · 主机响应较慢',
                  lineWord: '等待',
                  lineAction: null,
                  lineSignal: 0,
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(tester.takeException(), isNull, reason: 'conversation');
      expect(
        tester.getSize(find.byType(ConnectionDock)).height,
        lessThanOrEqualTo(56),
      );
      await tester.tap(find.byTooltip('导航'));
      await tester.pump(const Duration(milliseconds: 50));
      expect(tester.takeException(), isNull, reason: 'nav');
      await tester.tap(find.byTooltip('导航'));
      await tester.pump(const Duration(milliseconds: 50));
      await tester.tap(find.byTooltip('上下文'));
      await tester.pump(const Duration(milliseconds: 50));
      expect(tester.takeException(), isNull, reason: 'right');
      await tester.tap(find.byTooltip('关闭'));
      await tester.pump(const Duration(milliseconds: 50));
      await tester.tap(find.byTooltip('连接诊断'));
      await tester.pump(const Duration(milliseconds: 50));
      expect(tester.takeException(), isNull, reason: 'dock sheet');
    });
  });

  group('PluginStatusGroups and HostPage', () {
    testWidgets('groups by status with inline origin tags and bundle action', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      final state = _app(_state(pluginGroups: _groupFixture));
      final toggled = <String>[];
      final bundles = <String>[];
      await tester.pumpWidget(
        _phone(
          Scaffold(
            body: SingleChildScrollView(
              child: PluginStatusGroups(
                groups: state.pluginGroups,
                items: state.plugins,
                revision: state.pluginRevision,
                isAdmin: true,
                onToggleEntry: (plugin) => toggled.add(plugin.id),
                onToggleBundle: (group) => bundles.add(group.id),
              ),
            ),
          ),
        ),
      );

      expect(find.bySemanticsLabel('需要关注，2'), findsOneWidget);
      expect(find.bySemanticsLabel('运行中，1'), findsOneWidget);
      expect(find.bySemanticsLabel('已关闭，1'), findsOneWidget);
      expect(find.text('移动网关'), findsOneWidget);
      expect(find.text('浏览器'), findsOneWidget);
      expect(find.text('文件'), findsOneWidget);
      expect(find.text('自动化任务'), findsNothing);
      expect(find.text('网关'), findsOneWidget);
      expect(find.text('官方'), findsWidgets);
      expect(find.text('关闭插件包'), findsWidgets);

      await tester.tap(find.text('已关闭'));
      await tester.pumpAndSettle();
      expect(find.text('自动化任务'), findsOneWidget);
      expect(find.text('自装'), findsOneWidget);

      // Protected gateway entry switch is disabled.
      final gatewaySwitch = tester.widget<Switch>(
        find.byType(Switch).first,
      );
      expect(gatewaySwitch.onChanged, isNull);

      await tester.tap(find.text('关闭插件包').first);
      expect(bundles, ['official']);

      await tester.tap(find.byType(Switch).at(2));
      expect(toggled, contains('files'));
      handle.dispose();
    });

    testWidgets('falls back to flat items grouped by status', (tester) async {
      final handle = tester.ensureSemantics();
      final state = _app(
        _state(
          plugins: const [
            {
              'id': 'entry-gw',
              'title': '移动网关',
              'enabled': true,
              'phase': 'active',
              'protected': true,
            },
            {
              'id': 'files',
              'title': '文件',
              'enabled': true,
              'phase': 'active',
            },
            {
              'id': 'dev',
              'title': '开发工具',
              'enabled': false,
              'phase': 'pending',
            },
          ],
        ),
      );
      await tester.pumpWidget(
        _phone(
          Scaffold(
            body: PluginStatusGroups(
              groups: state.pluginGroups,
              items: state.plugins,
              isAdmin: false,
            ),
          ),
        ),
      );
      expect(find.bySemanticsLabel('需要关注，1'), findsOneWidget);
      expect(find.bySemanticsLabel('运行中，1'), findsOneWidget);
      expect(find.bySemanticsLabel('已关闭，1'), findsOneWidget);
      expect(find.text('开发工具'), findsNothing);
      handle.dispose();
    });

    testWidgets('HostPage shows host, workspaces and admin confirmations', (
      tester,
    ) async {
      final state = _app(_state(pluginGroups: _groupFixture));
      await tester.pumpWidget(
        _phone(HostPage(bridge: DshBridge(), state: state)),
      );
      await tester.pump();
      expect(find.text('这台电脑'), findsOneWidget);
      expect(find.text('WSL'), findsOneWidget);
      expect(find.text('Project'), findsOneWidget);
      expect(find.text('需要关注'), findsOneWidget);
      expect(calls.any((c) => c.method == 'loadPlugins'), isTrue);

      // Main admin toggle: files is the third Switch (gateway, browser, files).
      await tester.scrollUntilVisible(
        find.byType(Switch).at(2),
        120,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byType(Switch).at(2));
      await tester.pumpAndSettle();
      expect(find.text('关闭插件？'), findsOneWidget);
      await tester.tap(find.text('关闭'));
      await tester.pumpAndSettle();
      final toggle = calls.lastWhere((c) => c.method == 'setPluginEnabled');
      expect(toggle.arguments['id'], 'files');
      expect(toggle.arguments['enabled'], false);

      await tester.ensureVisible(find.text('关闭插件包').first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('关闭插件包').first);
      await tester.pumpAndSettle();
      expect(find.text('关闭插件包？'), findsOneWidget);
      await tester.tap(find.text('关闭'));
      await tester.pumpAndSettle();
      final bundle = calls.lastWhere(
        (c) => c.method == 'setPluginBundleEnabled',
      );
      expect(bundle.arguments['id'], 'official');
      expect(bundle.arguments['enabled'], false);
    });
  });

  group('320dp narrow pages', () {
    testWidgets('HostPage and SettingsPage fit 320dp at 200% text', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(const Size(320, 640));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      Widget scaled(Widget child) => MaterialApp(
        theme: buildDshTheme(),
        home: MediaQuery(
          data: const MediaQueryData(
            size: Size(320, 640),
            textScaler: TextScaler.linear(2),
          ),
          child: child,
        ),
      );
      await tester.pumpWidget(
        scaled(
          HostPage(
            bridge: DshBridge(),
            state: _app(_state(pluginGroups: _groupFixture)),
          ),
        ),
      );
      await tester.pump();
      expect(tester.takeException(), isNull, reason: 'host page');
      await tester.pumpWidget(
        scaled(
          SettingsPage(bridge: DshBridge(), state: _app(_state())),
        ),
      );
      await tester.pump();
      expect(tester.takeException(), isNull, reason: 'settings page');
    });
  });

  group('SettingsPage', () {
    testWidgets('single page handles appearance, legal docs and unpair', (
      tester,
    ) async {
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call);
        if (call.method == 'legalDoc') {
          return 'license text';
        }
        return {'ok': true};
      });
      final state = _app(_state());
      await tester.pumpWidget(
        _phone(SettingsPage(bridge: DshBridge(), state: state)),
      );
      await tester.pump();

      expect(find.text('设置'), findsOneWidget);
      expect(find.text('外观'), findsOneWidget);
      expect(find.text('版本基线'), findsOneWidget);
      expect(find.text('关于'), findsOneWidget);
      expect(find.text('连接与线路'), findsNothing);
      expect(find.byType(SettingsPage), findsOneWidget);

      await tester.tap(find.text('仅悬浮层'));
      await tester.pumpAndSettle();
      final glass = calls.lastWhere((c) => c.method == 'setGlassStrength');
      expect(glass.arguments['value'], 'overlays');

      await tester.tap(find.text('开源许可证'));
      await tester.pumpAndSettle();
      expect(
        find.byWidgetPredicate(
          (widget) => widget is SelectableText && widget.data == 'license text',
        ),
        findsOneWidget,
      );
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.byType(SettingsPage), findsOneWidget);

      await tester.scrollUntilVisible(
        find.text('删除这台电脑的配对'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      expect(find.text('删除这台电脑的配对'), findsOneWidget);
      await tester.tap(find.text('删除这台电脑的配对'));
      await tester.pumpAndSettle();
      expect(find.text('删除配对？'), findsOneWidget);
      await tester.tap(find.text('删除'));
      await tester.pumpAndSettle();
      expect(calls.any((c) => c.method == 'unpair'), isTrue);
    });
  });
}
