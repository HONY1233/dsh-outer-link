import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/screens/workspace_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _snapshot({
  Map<String, dynamic>? conversation,
  Map<String, dynamic>? git,
}) {
  final state = <String, dynamic>{
    'revision': 1,
    'sessions': <Object>[],
  };
  if (conversation != null) state['conversation'] = conversation;
  if (git != null) state['git'] = git;
  return {'ok': true, 'revision': 1, 'state': state};
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  const stateChannel = EventChannel('dev.dsh.mobile/state');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
    messenger.setMockStreamHandler(stateChannel, null);
  });

  testWidgets('stats sheet renders a snapshot taken before subscription', (
    tester,
  ) async {
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(onListen: (_, _) {}),
    );
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'snapshot') {
        return _snapshot(
          conversation: {
            'sessionId': 's1',
            'stats': {
              'sessionId': 's1',
              'stats': {'turns': 2, 'steps': 3, 'llmMs': 1200},
              'tokens': {'totalTokens': 37, 'outputTokens': 20},
              'pressure': {'projectedTokens': 100, 'contextWindow': 1000},
            },
          },
        );
      }
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: Scaffold(body: StatsSheet(bridge: DshBridge())),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('会话统计'), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
    expect(find.text('1.2s'), findsOneWidget);
    expect(find.text('37'), findsOneWidget);
    expect(find.text('100 / 1000 · 10.0%'), findsOneWidget);
  });

  testWidgets('terminal sends input and closes the host process on dispose', (
    tester,
  ) async {
    final calls = <String>[];
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(onListen: (_, _) {}),
    );
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      if (call.method == 'snapshot') {
        return _snapshot(
          conversation: {
            'sessionId': 's1',
            'terminal': {
              'terminalId': 't1',
              'shell': '/bin/bash',
              'cwd': '/work',
              'open': true,
              'running': true,
            },
          },
        );
      }
      return {'ok': true};
    });

    final bridge = DshBridge();
    bridge.setDeepLinkHandler((_) {});
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: TerminalScreen(bridge: bridge),
      ),
    );
    await tester.pumpAndSettle();

    expect(calls, contains('openTerminal'));
    expect(find.text('/bin/bash'), findsOneWidget);
    expect(find.text('运行中'), findsOneWidget);

    await messenger.handlePlatformMessage(
      channel.name,
      const StandardMethodCodec().encodeMethodCall(
        const MethodCall('terminalOutput', {
          'terminalId': 't1',
          'text': 'hello\n',
          'reset': true,
        }),
      ),
      (_) {},
    );
    await tester.pump();
    expect(find.textContaining('hello'), findsOneWidget);

    await tester.enterText(find.byType(TextField), 'echo hi');
    await tester.tap(find.byIcon(Icons.arrow_upward));
    await tester.pump();
    expect(calls, contains('terminalInput'));

    await tester.pumpWidget(const SizedBox());
    await tester.pump();
    expect(calls, contains('closeTerminal'));
  });

  testWidgets('git sheet shows branch counts and recent commits', (
    tester,
  ) async {
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(onListen: (_, _) {}),
    );
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'snapshot') {
        return _snapshot(
          git: {
            'workspaceId': 'w1',
            'summary': {
              'isRepo': true,
              'branch': 'master',
              'counts': {
                'staged': 1,
                'unstaged': 2,
                'untracked': 3,
                'conflicted': 1,
                'total': 7,
              },
            },
            'log': {
              'isRepo': true,
              'items': [
                {
                  'hash': 'abc',
                  'shortHash': 'abc',
                  'author': 'Demo',
                  'time': 1,
                  'subject': 'initial commit',
                },
              ],
            },
          },
        );
      }
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: Scaffold(body: GitSheet(bridge: DshBridge())),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('master'), findsOneWidget);
    expect(find.text('已暂存 1'), findsOneWidget);
    expect(find.text('未暂存 2'), findsOneWidget);
    expect(find.text('未跟踪 3'), findsOneWidget);
    expect(find.text('冲突 1'), findsOneWidget);
    expect(find.text('initial commit'), findsOneWidget);
  });

  testWidgets('git diff screen renders and switches to the staged diff', (
    tester,
  ) async {
    MethodCall? load;
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(onListen: (_, _) {}),
    );
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'loadGitDiff') load = call;
      if (call.method == 'snapshot') {
        return _snapshot(
          git: {
            'workspaceId': 'w1',
            'diff': {
              'isRepo': true,
              'path': 'src/a.txt',
              'text': '+three\n',
              'truncated': false,
            },
            'diffPath': 'src/a.txt',
            'diffStaged': false,
          },
        );
      }
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: GitDiffScreen(
          bridge: DshBridge(),
          workspaceId: 'w1',
          path: 'src/a.txt',
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('差异 · src/a.txt'), findsOneWidget);
    expect(find.textContaining('+three'), findsOneWidget);

    await tester.tap(find.text('已暂存'));
    await tester.pump();
    expect(load?.method, 'loadGitDiff');
    expect(load?.arguments['workspaceId'], 'w1');
    expect(load?.arguments['path'], 'src/a.txt');
    expect(load?.arguments['staged'], isTrue);
  });

  testWidgets('running session sends with the queue or steer mode', (
    tester,
  ) async {
    final sends = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'send') sends.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap({
      'revision': 1,
      'conversation': {
        'sessionId': 's1',
        'title': 'test',
        'items': <Object>[],
        'outgoing': <Object>[],
        'pending': <Object>[],
        'connected': true,
        'running': true,
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.enterText(find.byType(TextField), 'later');
    await tester.pump();
    expect(find.text('排队'), findsOneWidget);

    await tester.tap(find.byIcon(Icons.arrow_upward));
    await tester.pumpAndSettle();
    expect(sends.last.arguments['text'], 'later');
    expect(sends.last.arguments['mode'], 'queue');

    await tester.enterText(find.byType(TextField), 'now');
    await tester.pump();
    await tester.tap(find.text('排队'));
    await tester.pump();
    expect(find.text('插话'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.arrow_upward));
    await tester.pumpAndSettle();
    expect(sends.last.arguments['text'], 'now');
    expect(sends.last.arguments['mode'], 'steer');
  });

  testWidgets('tool card shows path, diff counts and exit code', (tester) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'ok': true};
    });
    final state = DshAppState.fromMap({
      'revision': 1,
      'conversation': {
        'sessionId': 's1',
        'title': 'test',
        'items': [
          {
            'kind': 'tool',
            'callId': 'c1',
            'name': 'edit',
            'title': 'edit src/a.txt',
            'status': 'done',
            'output': 'ok',
            'meta': {
              'kind': 'diff',
              'path': 'src/a.txt',
              'additions': 4,
              'deletions': 2,
              'exitCode': 0,
            },
          },
        ],
        'outgoing': <Object>[],
        'pending': <Object>[],
        'connected': true,
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('diff'), findsOneWidget);
    expect(find.text('+4'), findsOneWidget);
    expect(find.text('−2'), findsOneWidget);
    expect(find.text('src/a.txt'), findsOneWidget);
    expect(find.text('exit 0'), findsOneWidget);
  });
}
