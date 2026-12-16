import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/screens/pair_screen.dart';
import 'package:dsh_flutter_ui/pixel_whale.dart';
import 'package:dsh_flutter_ui/screens/host_page.dart';
import 'package:dsh_flutter_ui/screens/settings_page.dart';
import 'package:dsh_flutter_ui/splash.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

/// Golden coverage for the four main surfaces at a fixed 390x844 viewport.
///
/// Text renders with the test font (Ahem), so these guard layout/colour and
/// not typeface; run with `flutter test --update-goldens test/golden_test.dart`
/// after intentional visual changes.
DshAppState _state({
  bool paired = true,
  bool withConversation = true,
  bool pluginContent = false,
}) =>
    DshAppState.fromMap({
      'revision': 1,
      if (paired)
        'credentials': {
          'baseUrl': 'http://127.0.0.1:3090',
          'instanceId': 'dev4001',
          'instanceName': 'WSL',
          'deviceId': 'd1',
          'autoTransport': true,
        },
      'myScope': 'admin',
      'connection': {
        'mode': 'loopback',
        'label': '本机转发',
        'signal': 4,
        'latencyMs': 11,
        'connected': true,
        'phase': 'connected',
        'peerState': 'valid',
        'linkState': 'up',
        'streamState': 'live',
        'cursorState': 'fresh',
      },
      'connectionLine': {
        'sentence': '本机转发 · 11ms',
        'word': '可操作',
        'action': '探测线路',
        'signal': 4,
        'stale': false,
      },
      'features': ['pluginGroups', 'connectionSummary', 'sessionRepair'],
      'workspaces': [
        {
          'workspaceId': 'w1',
          'title': 'DSH',
          'path': '/work/DSH',
          'sessionIds': ['s1', 's2'],
        },
      ],
      'git': {
        'workspaceId': 'w1',
        'summary': {
          'isRepo': true,
          'branch': 'main',
          'counts': {'staged': 1, 'unstaged': 2, 'untracked': 3, 'total': 6},
        },
      },
      'plugins': [
        {
          'id': 'entry-gw',
          'title': 'DeepSeek Harness 移动网关',
          'description': '把手机接上这台电脑的 DeepSeek Harness：配对、会话、插件内容与文件。',
          'enabled': true,
          'phase': 'active',
          'readOnly': true,
          'protected': true,
        },
        {
          'id': 'browser',
          'title': '浏览器',
          'description': '在电脑上打开网页并读取页面内容。',
          'enabled': true,
          'phase': 'active',
          'readOnly': false,
        },
        {
          'id': 'automation',
          'title': '自动化任务',
          'description': '定时运行后台任务。',
          'enabled': false,
          'phase': 'pending',
          'readOnly': true,
        },
      ],
      'sessions': [
        {
          'sessionId': 's1',
          'title': 'Fix the build',
          'cwd': '/work/DSH',
          'updatedAt': 0,
          'lastSeq': 12,
        },
        {
          'sessionId': 's2',
          'title': 'Review transport fallback',
          'cwd': '/work/DSH',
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
      if (withConversation)
        'conversation': {
          'sessionId': 's1',
          'title': 'Fix the build',
          'connected': true,
          'lastSeq': 3,
          if (pluginContent)
            'pluginContent': {
              'sessionId': 's1',
              'asOfSeq': 12,
              'sections': {
                'deliverables': {
                  'count': 2,
                  'items': [
                    {
                      'path': '/work/DSH/RELEASE.md',
                      'description': '构建与签名说明',
                      'turn': 2,
                      'seq': 8,
                      'index': 0,
                    },
                    {
                      'path': '/work/DSH/coverage.png',
                      'turn': 2,
                      'seq': 9,
                      'index': 1,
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
                      'title': '梳理传输回退',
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
                      'description': '覆盖五区与上限。',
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
                  'count': 3,
                  'active': true,
                  'items': [
                    {
                      'id': 'todo:0',
                      'subject': '补契约与宿主测试',
                      'status': 'completed',
                    },
                    {
                      'id': 'todo:1',
                      'subject': '接入客户端计划区',
                      'status': 'in_progress',
                    },
                    {'id': 'todo:2', 'subject': '设备验收', 'status': 'pending'},
                  ],
                },
                'others': {'count': 0, 'items': []},
              },
            },
          'modelCurrent': {'provider': 'deepseek', 'model': 'v4'},
          'models': [
            {
              'id': 'deepseek',
              'name': 'DeepSeek',
              'models': [
                {
                  'id': 'v4',
                  'name': 'DeepSeek V4',
                  'reasoning': {
                    'defaultEffort': 'medium',
                    'efforts': [
                      {'id': 'low', 'name': 'Low'},
                      {'id': 'medium', 'name': 'Medium'},
                      {'id': 'high', 'name': 'High'},
                    ],
                  },
                },
              ],
            },
          ],
          'stats': {
            'sessionId': 's1',
            'stats': {
              'turns': 3,
              'steps': 12,
              'llmMs': 4200,
              'toolMs': 1800,
              'ttftMs': 420,
              'ttftSteps': 1,
              'decodeMs': 2100,
              'decodeTokens': 1200,
            },
            'tokens': {
              'uncachedInputTokens': 8200,
              'outputTokens': 3100,
              'cacheReadTokens': 2000,
              'cacheWriteTokens': 0,
              'totalTokens': 13300,
            },
            'pressure': {
              'pressureTokens': 12400,
              'projectedTokens': 12400,
              'contextWindow': 128000,
            },
          },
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
              'text': 'The Flutter **debug** engine dominates the APK. Run `flutter analyze` first.',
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
    String name, {
    Future<void> Function(WidgetTester tester)? open,
  }) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_phone(screen));
    await tester.pumpAndSettle();
    if (open != null) {
      await open(tester);
      await tester.pumpAndSettle();
    }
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

  testWidgets('chat blank home golden', (tester) async {
    await golden(
      tester,
      ConversationScreen(
        bridge: DshBridge(),
        state: _state(withConversation: false),
      ),
      'chat_blank',
    );
  });

  testWidgets('chat left drawer sessions golden', (tester) async {
    await golden(
      tester,
      ConversationScreen(
        bridge: DshBridge(),
        state: _state(withConversation: false),
      ),
      'chat_left_drawer_sessions',
      open: (tester) async {
        await tester.tap(find.byTooltip('导航'));
      },
    );
  });

  testWidgets('plugins golden', (tester) async {
    await golden(
      tester,
      HostPage(bridge: DshBridge(), state: _state()),
      'plugins',
    );
  });

  testWidgets('conversation golden', (tester) async {
    await golden(
      tester,
      ConversationScreen(bridge: DshBridge(), state: _state()),
      'conversation',
    );
  });

  testWidgets('conversation left drawer golden', (tester) async {
    await golden(
      tester,
      ConversationScreen(bridge: DshBridge(), state: _state()),
      'conversation_left_drawer',
      open: (tester) async {
        await tester.tap(find.byTooltip('导航'));
      },
    );
  });

  testWidgets('conversation session tools golden', (tester) async {
    await golden(
      tester,
      ConversationScreen(bridge: DshBridge(), state: _state()),
      'chat_session_tools',
      open: (tester) async {
        await tester.tap(find.byTooltip('更多'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('会话工具…'));
      },
    );
  });

  testWidgets('conversation plugin content golden', (tester) async {
    await golden(
      tester,
      ConversationScreen(
        bridge: DshBridge(),
        state: _state(pluginContent: true),
      ),
      'conversation_plugin_content',
      open: (tester) async {
        await tester.tap(find.byTooltip('更多'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('会话工具…'));
      },
    );
  });

  testWidgets('conversation plugin float golden', (tester) async {
    await golden(
      tester,
      ConversationScreen(
        bridge: DshBridge(),
        state: _state(pluginContent: true),
      ),
      'chat_plugin_float',
      open: (tester) async {
        await tester.tap(find.byTooltip('更多'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('插件浮窗'));
      },
    );
  });

  testWidgets('pixel whale golden', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: const Scaffold(
          backgroundColor: DshColors.background,
          body: PixelWhale(autoplay: true),
        ),
      ),
    );
    await tester.pump();
    // The atlas decodes through the engine; wait for the first painted frame.
    for (var i = 0; i < 10; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 100)),
      );
      await tester.pump();
      final painter = tester
          .widgetList<CustomPaint>(
            find.descendant(
              of: find.byType(PixelWhale),
              matching: find.byType(CustomPaint),
            ),
          )
          .any((paint) => paint.painter != null);
      if (painter) break;
    }
    await tester.pump(const Duration(milliseconds: 2700));
    await expectLater(
      find.byType(MaterialApp),
      matchesGoldenFile('goldens/pixel_whale.png'),
    );
    // Let the playback finish so no ticker outlives the test.
    await tester.pump(const Duration(seconds: 4));
  });

  testWidgets('splash golden', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SplashScreen(onRetry: () async {}),
      ),
    );
    await tester.pump();
    // The atlas decodes through the engine; wait for the first painted frame.
    for (var i = 0; i < 10; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 100)),
      );
      await tester.pump();
      final painter = tester
          .widgetList<CustomPaint>(
            find.descendant(
              of: find.byType(PixelWhale),
              matching: find.byType(CustomPaint),
            ),
          )
          .any((paint) => paint.painter != null);
      if (painter) break;
    }
    // 2× playback: 1.3s lands around the middle of the breach.
    await tester.pump(const Duration(milliseconds: 1300));
    await expectLater(
      find.byType(MaterialApp),
      matchesGoldenFile('goldens/splash.png'),
    );
  });

  testWidgets('settings golden', (tester) async {
    await golden(
      tester,
      SettingsPage(bridge: DshBridge(), state: _state()),
      'settings',
    );
  });
}
