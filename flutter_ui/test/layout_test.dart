import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/plugin_content.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/screens/pair_screen.dart';
import 'package:dsh_flutter_ui/screens/plugins_screen.dart';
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

Map<String, dynamic> _pluginContent() => {
  'sessionId': 's1',
  'asOfSeq': 12,
  'sections': {
    'deliverables': {
      'count': 1,
      'items': [
        {
          'path': '/work/DSH/RELEASE.md',
          'description': '构建与签名说明',
          'turn': 1,
          'seq': 3,
          'index': 0,
        },
      ],
    },
    'subagents': {
      'count': 1,
      'items': [
        {
          'id': 'c1',
          'name': 'worker',
          'mode': 'continuable',
          'status': 'running',
          'title': '梳理一个很长很长很长很长的子智能体标题',
          'tokens': 18400,
          'durationMs': 94000,
        },
      ],
    },
    'tasks': {
      'count': 1,
      'items': [
        {
          'id': 't1',
          'subject': '补宿主测试',
          'description': '覆盖六区与上限。',
          'status': 'in_progress',
          'ownerName': 'lead',
          'blockedBy': ['t0'],
        },
      ],
    },
    'jobs': {
      'count': 1,
      'items': [
        {
          'id': 'bash-1',
          'kind': 'bash',
          'label': 'npm test',
          'status': 'running',
          'progress': '3/10',
          'startedAt': 0,
          'output': {'total': 2048, 'earliest': 0},
        },
      ],
    },
    'plan': {
      'count': 2,
      'active': true,
      'items': [
        {'id': 'todo:0', 'subject': '补契约与宿主测试', 'status': 'completed'},
        {'id': 'todo:1', 'subject': '接入客户端计划区', 'status': 'in_progress'},
      ],
    },
    'others': {
      'count': 1,
      'items': [
        {
          'id': 'projection:demo',
          'plugin': 'demo',
          'kind': 'projection',
          'title': 'demoState',
          'summary': '{"phase":"x"}',
          'json': '{"phase":"x"}',
        },
      ],
    },
  },
};

Map<String, dynamic> _pairedMap({
  String? pendingKind,
  bool pluginContent = false,
  bool models = false,
}) => {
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
    if (pluginContent) 'pluginContent': _pluginContent(),
    if (models) ...{
      'modelCurrent': {'provider': 'p', 'model': 'm1'},
      'models': [
        {
          'id': 'p',
          'name': 'Provider P',
          'models': [
            {'id': 'm1', 'name': 'Model One'},
            {'id': 'm2', 'name': 'Model Two'},
          ],
        },
      ],
    },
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
};

DshAppState _paired({
  String? pendingKind,
  bool pluginContent = false,
  bool models = false,
}) => DshAppState.fromMap(
  _pairedMap(
    pendingKind: pendingKind,
    pluginContent: pluginContent,
    models: models,
  ),
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  const stateChannel = EventChannel('dev.dsh.mobile/state');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  setUp(() {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'ok': true};
    });
  });

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
    messenger.setMockStreamHandler(stateChannel, null);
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
    await tester.tap(find.byTooltip('更多'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('会话工具…'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'conversation tools sheet');
    await tester.tap(find.byTooltip('关闭'));
    await tester.pumpAndSettle();

    await tester.pumpWidget(
      _phone(SettingsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'settings screen');
  });

  testWidgets('drawer content, pickers, and pending cards fit 390dp at 2x', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(onListen: (_, _) {}),
    );
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'snapshot') {
        return {
          'ok': true,
          'revision': 1,
          'state': _pairedMap(pluginContent: true, models: true),
        };
      }
      return {'ok': true};
    });

    final state = _paired(pluginContent: true, models: true);
    await tester.pumpWidget(
      _phone(
        SingleChildScrollView(
          child: PluginContentPanel(
            bridge: DshBridge(),
            conversation: state.conversation!,
            expandedJobId: 'bash-1',
            onToggleJob: (_) {},
            onOpenSubagent: (_) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'plugin content');

    await tester.pumpWidget(
      _phone(ConversationScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();
    await tester.tap(find.byTooltip('更换模型'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'model picker');
    expect(find.text('模型与推理'), findsOneWidget);
    await tester.tap(find.text('模型'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'model list');

    for (final kind in ['approval', 'question']) {
      await tester.pumpWidget(
        _phone(
          ConversationScreen(
            bridge: DshBridge(),
            state: _paired(pendingKind: kind),
          ),
        ),
      );
      await tester.pump();
      expect(tester.takeException(), isNull, reason: '$kind card');
    }

    await tester.pumpWidget(
      _phone(PluginsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'plugins screen');
  });

  testWidgets('stats and terminal sheets fit 390dp at 2x', (tester) async {
    await tester.binding.setSurfaceSize(const Size(390, 844));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(onListen: (_, _) {}),
    );
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method != 'snapshot') return {'ok': true};
      return {
        'ok': true,
        'revision': 1,
        'state': {
          'revision': 1,
          'conversation': {
            'sessionId': 's1',
            'stats': {
              'sessionId': 's1',
              'stats': {'turns': 2, 'steps': 3, 'llmMs': 1200},
              'tokens': {'totalTokens': 37, 'outputTokens': 20},
              'pressure': {'projectedTokens': 100, 'contextWindow': 1000},
            },
            'terminal': {
              'terminalId': 't1',
              'shell': '/bin/bash',
              'cwd': '/work/DSH',
              'open': true,
              'running': true,
            },
          },
        },
      };
    });

    await tester.pumpWidget(
      _phone(Scaffold(body: StatsSheet(bridge: DshBridge()))),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'stats sheet');

    final bridge = DshBridge();
    bridge.setDeepLinkHandler((_) {});
    await tester.pumpWidget(_phone(TerminalScreen(bridge: bridge)));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'terminal screen');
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
    await tester.tap(find.byTooltip('更多'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('会话工具…'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'conversation tools sheet');
    await tester.tap(find.byTooltip('关闭'));
    await tester.pumpAndSettle();

    await tester.pumpWidget(
      _narrow(SettingsScreen(bridge: DshBridge(), state: state)),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'settings screen');
  });
}
