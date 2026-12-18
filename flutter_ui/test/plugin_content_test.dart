import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/drawers.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/plugin_content.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _section(
  List<Map<String, dynamic>> items, {
  String? error,
}) => {
  'count': items.length,
  'items': items,
  'error': error,
  'retryable': error != null,
};

Map<String, dynamic> _content({
  List<Map<String, dynamic>> deliverables = const [],
  List<Map<String, dynamic>> subagents = const [],
  List<Map<String, dynamic>> tasks = const [],
  List<Map<String, dynamic>> jobs = const [],
  List<Map<String, dynamic>> others = const [],
  Map<String, dynamic>? plan,
  Map<String, dynamic>? goal,
  List<Map<String, dynamic>> skills = const [],
  List<Map<String, dynamic>> workflows = const [],
  String? deliverableError,
  List<Map<String, dynamic>> sources = const [],
}) => {
  'sessionId': 's1',
  'asOfSeq': 9,
  'truncated': false,
  if (sources.isNotEmpty) 'sources': sources,
  'sections': {
    'deliverables': _section(deliverables, error: deliverableError),
    'subagents': _section(subagents),
    'tasks': _section(tasks),
    'jobs': _section(jobs),
    'plan': plan ?? {'count': 0, 'items': [], 'active': false},
    'goal': ?goal,
    'skills': _section(skills),
    'workflows': _section(workflows),
    'others': _section(others),
  },
};

Map<String, dynamic> _conversation({
  Map<String, dynamic>? content,
  Map<String, dynamic> jobOutputs = const {},
  String? error,
  String? parentSessionId,
  String? subagentMode,
}) => {
  'sessionId': 's1',
  'title': 'Fix the build',
  'items': [],
  'outgoing': [],
  'pending': [],
  'connected': true,
  'lastSeq': 9,
  'pluginContent': content,
  'jobOutputs': jobOutputs,
  'pluginContentError': error,
  'parentSessionId': parentSessionId,
  'subagentMode': subagentMode,
};

Widget _panel(
  Map<String, dynamic> conversation, {
  DshBridge? bridge,
  DshAppState? state,
  String? expandedJobId,
  ValueChanged<String?>? onToggleJob,
  ValueChanged<DshSubagent>? onOpenSubagent,
}) => MaterialApp(
  theme: buildDshTheme(),
  home: Scaffold(
    body: SingleChildScrollView(
      child: PluginContentPanel(
        bridge: bridge ?? DshBridge(),
        conversation: DshConversation.fromMap(conversation),
        state: state,
        expandedJobId: expandedJobId,
        onToggleJob: onToggleJob ?? (_) {},
        onOpenSubagent: onOpenSubagent ?? (_) {},
      ),
    ),
  ),
);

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

  testWidgets('renders the five sections with counts', (tester) async {
    await tester.pumpWidget(
      _panel(
        _conversation(
          content: _content(
            deliverables: [
              {
                'path': '/w/report.md',
                'description': '构建报告',
                'turn': 1,
                'seq': 3,
                'index': 0,
              },
            ],
            subagents: [
              {
                'id': 'c1',
                'name': 'worker',
                'mode': 'continuable',
                'status': 'running',
                'title': '梳理迁移',
                'tokens': 12345,
                'durationMs': 61000,
              },
            ],
            tasks: [
              {
                'id': 't1',
                'subject': '补测试',
                'description': '先补宿主测试',
                'status': 'in_progress',
                'ownerName': 'lead',
                'blockedBy': ['t0'],
              },
            ],
            jobs: [
              {
                'id': 'bash-1',
                'kind': 'bash',
                'label': 'npm test',
                'status': 'running',
                'progress': '3/10',
                'startedAt': 0,
                'output': {'total': 512, 'earliest': 0},
              },
            ],
            others: [
              {
                'id': 'projection:myState',
                'plugin': 'my-plugin',
                'kind': 'projection',
                'title': 'myState',
                'summary': '{"phase":"x"}',
                'json': '{"phase":"x"}',
              },
            ],
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('交付物 · 1'), findsOneWidget);
    expect(find.text('report.md'), findsOneWidget);
    expect(find.text('子智能体 · 1'), findsOneWidget);
    expect(find.text('worker'), findsOneWidget);
    expect(find.text('共享任务 · 1'), findsOneWidget);
    expect(find.text('补测试'), findsOneWidget);
    expect(find.text('后台任务 · 1'), findsOneWidget);
    expect(find.text('npm test'), findsOneWidget);
    expect(find.text('其他插件数据 · 1'), findsOneWidget);
    expect(find.text('myState'), findsOneWidget);
  });

  testWidgets('empty content renders nothing', (tester) async {
    await tester.pumpWidget(_panel(_conversation(content: _content())));
    await tester.pump();

    expect(find.textContaining('交付物'), findsNothing);
    expect(find.textContaining('子智能体'), findsNothing);
    expect(find.textContaining('计划与待办'), findsNothing);
    expect(find.byType(DshDrawerSectionLabel), findsNothing);
  });

  testWidgets('plan items render status labels and plan mode', (tester) async {
    await tester.pumpWidget(
      _panel(
        _conversation(
          content: _content(
            plan: {
              'count': 3,
              'active': true,
              'items': [
                {'id': 'todo:0', 'subject': '补契约', 'status': 'completed'},
                {'id': 'todo:1', 'subject': '补宿主', 'status': 'in_progress'},
                {'id': 'todo:2', 'subject': '补客户端', 'status': 'pending'},
              ],
            },
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('计划与待办 · 3'), findsOneWidget);
    expect(find.text('计划模式'), findsOneWidget);
    expect(find.text('补契约'), findsOneWidget);
    expect(find.text('已完成'), findsOneWidget);
    expect(find.text('进行中'), findsOneWidget);
    expect(find.text('待办'), findsOneWidget);
  });

  testWidgets('a failed plan projection offers its reason', (tester) async {
    await tester.pumpWidget(
      _panel(
        _conversation(
          content: _content(
            plan: {
              'count': 0,
              'items': [],
              'active': false,
              'error': '投影不可用',
              'retryable': true,
            },
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('计划与待办'), findsOneWidget);
    expect(find.text('投影不可用'), findsOneWidget);
  });

  testWidgets('a section stops at five rows until unfolded', (tester) async {
    final items = List.generate(
      7,
      (index) => {
        'path': '/w/file-$index.md',
        'turn': 1,
        'seq': index,
        'index': index,
      },
    );
    await tester.pumpWidget(
      _panel(_conversation(content: _content(deliverables: items))),
    );
    await tester.pump();

    expect(find.text('file-4.md'), findsOneWidget);
    expect(find.text('file-5.md'), findsNothing);
    expect(find.text('展开其余 2 项'), findsOneWidget);

    await tester.tap(find.text('展开其余 2 项'));
    await tester.pumpAndSettle();

    expect(find.text('file-6.md'), findsOneWidget);
    expect(find.text('收起'), findsOneWidget);
  });

  testWidgets('a failed section offers a forced reload', (tester) async {
    await tester.pumpWidget(
      _panel(_conversation(content: _content(deliverableError: '宿主读取交付物失败'))),
    );
    await tester.pump();

    expect(find.text('宿主读取交付物失败'), findsOneWidget);
    await tester.tap(find.byTooltip('重试').first);
    await tester.pump();

    expect(calls, contains('loadPluginContent'));
  });

  testWidgets('an expanded job shows output and stops on the second tap', (
    tester,
  ) async {
    await tester.pumpWidget(
      _panel(
        _conversation(
          content: _content(
            jobs: [
              {
                'id': 'bash-1',
                'kind': 'bash',
                'label': 'npm test',
                'status': 'running',
                'startedAt': 0,
                'output': {'total': 40, 'earliest': 0},
              },
            ],
          ),
          jobOutputs: {
            'bash-1': {
              'text': 'pass 104\n',
              'next': 7,
              'lossy': true,
              'status': 'running',
            },
          },
        ),
        expandedJobId: 'bash-1',
      ),
    );
    await tester.pump();

    expect(find.textContaining('pass 104'), findsOneWidget);
    expect(find.text('较早输出已丢弃'), findsOneWidget);

    await tester.tap(find.byTooltip('停止任务'));
    await tester.pump();
    expect(calls, isNot(contains('stopJob')));

    await tester.tap(find.byTooltip('再次点击确认停止'));
    await tester.pump();
    expect(calls, contains('stopJob'));
  });

  testWidgets('tapping a subagent asks the screen to open it', (tester) async {
    DshSubagent? opened;
    await tester.pumpWidget(
      _panel(
        _conversation(
          content: _content(
            subagents: [
              {
                'id': 'c1',
                'name': 'worker',
                'mode': 'one-shot',
                'status': 'completed',
              },
            ],
          ),
        ),
        onOpenSubagent: (subagent) => opened = subagent,
      ),
    );
    await tester.pump();

    await tester.tap(find.text('worker'));
    await tester.pump();

    expect(opened?.id, 'c1');
    expect(opened?.mode, 'one-shot');
  });

  testWidgets('other plugin data opens a pretty JSON dialog', (tester) async {
    await tester.pumpWidget(
      _panel(
        _conversation(
          content: _content(
            others: [
              {
                'id': 'projection:myState',
                'plugin': 'my-plugin',
                'kind': 'projection',
                'title': 'myState',
                'summary': '{"phase":"x"}',
                'json': '{"phase":"x"}',
              },
            ],
          ),
        ),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('myState'));
    await tester.pumpAndSettle();

    expect(find.textContaining('"phase": "x"'), findsOneWidget);
    expect(find.text('复制'), findsOneWidget);

    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();
    expect(find.text('复制'), findsNothing);
  });

  testWidgets('other plugin data groups by source and uses resolved titles', (
    tester,
  ) async {
    await tester.pumpWidget(
      _panel(
        _conversation(
          content: _content(
            sources: [
              {'id': 'builtin:plan', 'title': '计划与待办', 'kind': 'builtin'},
              {
                'id': 'plugin:demo',
                'title': '演示插件',
                'kind': 'plugin',
                'count': 2,
              },
              {
                'id': 'plugin:unknown',
                'title': 'unknown',
                'kind': 'plugin',
                'count': 1,
              },
            ],
            others: [
              {
                'id': 'record:1:plugin:demo/state',
                'plugin': 'demo',
                'pluginTitle': '演示插件',
                'kind': 'record',
                'title': 'state',
                'summary': '{"step":1}',
                'json': '{"step":1}',
              },
              {
                'id': 'record:2:plugin:demo/event',
                'plugin': 'demo',
                'pluginTitle': '演示插件',
                'kind': 'record',
                'title': 'event',
                'summary': '{"step":2}',
                'json': '{"step":2}',
              },
              {
                'id': 'record:3:plugin:unknown/item',
                'plugin': 'unknown',
                'kind': 'record',
                'title': 'item',
                'summary': '{"ok":true}',
                'json': '{"ok":true}',
              },
            ],
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('其他插件数据 · 3'), findsOneWidget);
    expect(find.text('演示插件 · 2'), findsOneWidget);
    expect(find.text('unknown · 1'), findsOneWidget);
    expect(find.text('state'), findsOneWidget);
    expect(find.text('event'), findsOneWidget);
    expect(find.text('item'), findsOneWidget);
  });

  testWidgets('plugin groups fold independently after five rows', (
    tester,
  ) async {
    await tester.pumpWidget(
      _panel(
        _conversation(
          content: _content(
            sources: [
              {
                'id': 'plugin:demo',
                'title': '演示插件',
                'kind': 'plugin',
                'count': 6,
              },
            ],
            others: [
              for (var index = 0; index < 6; index++)
                {
                  'id': 'record:$index:plugin:demo/state',
                  'plugin': 'demo',
                  'pluginTitle': '演示插件',
                  'kind': 'record',
                  'title': 'item-$index',
                  'summary': '{}',
                  'json': '{}',
                },
            ],
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('演示插件 · 6'), findsOneWidget);
    expect(find.text('item-4'), findsOneWidget);
    expect(find.text('item-5'), findsNothing);
    expect(find.text('展开其余 1 项'), findsOneWidget);

    await tester.tap(find.text('展开其余 1 项'));
    await tester.pump();
    expect(find.text('item-5'), findsOneWidget);
  });

  testWidgets('a presented file opens the preview sheet and renders text', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      if (call.method == 'snapshot') {
        return {
          'ok': true,
          'state': {
            'conversation': {
              ..._conversation(),
              'deliverablePreview': {
                'ok': true,
                'kind': 'text',
                'path': '/w/report.md',
                'name': 'report.md',
                'mediaType': 'text/markdown',
                'bytes': 12,
                'text': '# 报告\n完成',
              },
            },
          },
        };
      }
      return {'ok': true};
    });
    await tester.pumpWidget(
      _panel(
        _conversation(
          content: _content(
            deliverables: [
              {
                'path': '/w/report.md',
                'description': '构建报告',
                'turn': 1,
                'seq': 1,
                'index': 0,
              },
            ],
          ),
        ),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('report.md'));
    // The sheet animates in while the host reply is still pending.
    await tester.pump(const Duration(milliseconds: 400));

    expect(calls, contains('loadDeliverable'));
    expect(calls, contains('snapshot'));

    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.textContaining('# 报告'), findsOneWidget);

    await tester.binding.handlePopRoute();
    await tester.pump(const Duration(milliseconds: 400));
    expect(calls, contains('clearDeliverable'));
  });

  testWidgets('runtime panels render goal, workflow and skills with admin actions', (
    tester,
  ) async {
    final methods = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      methods.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'admin',
      'goalNotice': '已更新目标',
    });
    await tester.pumpWidget(
      _panel(
        _conversation(
          content: _content(
            goal: {
              'id': 'goal-1',
              'revision': 2,
              'objective': 'Ship runtime panel',
              'phase': 'active',
              'maxGoalRounds': 6,
              'roundsStarted': 1,
              'blockedReason': {'code': 'x', 'message': '等待审批'},
            },
            workflows: [
              {
                'id': 'workflow-run-1',
                'name': 'survey',
                'status': 'running',
                'seq': 2,
                'phases': [
                  {
                    'phase': 'scan',
                    'members': [
                      {
                        'seq': 0,
                        'label': 'worker',
                        'status': 'running',
                        'childId': 'c1',
                      },
                    ],
                  },
                ],
              },
            ],
            skills: [
              {
                'name': 'release',
                'description': 'Release helper',
                'modelInvocable': true,
              },
              {'name': 'only-user', 'description': '', 'modelInvocable': false},
            ],
          ),
        ),
        state: state,
      ),
    );
    await tester.pump();

    expect(find.text('目标'), findsOneWidget);
    expect(find.text('Ship runtime panel'), findsOneWidget);
    expect(find.text('进行中'), findsOneWidget);
    expect(find.textContaining('第 1/6 轮'), findsOneWidget);
    expect(find.textContaining('等待审批'), findsOneWidget);
    expect(find.text('已更新目标'), findsOneWidget);
    expect(find.text('工作流 · 1'), findsOneWidget);
    expect(find.text('survey'), findsOneWidget);
    expect(find.textContaining('1 阶段 · 1 成员'), findsOneWidget);
    expect(find.text('技能 · 2'), findsOneWidget);
    expect(find.text('/release'), findsOneWidget);
    expect(find.textContaining('仅用户'), findsOneWidget);

    await tester.tap(find.text('暂停'));
    await tester.pump();
    final pause = methods.firstWhere((call) => call.method == 'goalAction');
    expect(pause.arguments['sessionId'], 's1');
    expect(pause.arguments['action'], 'pause');
    expect(pause.arguments['refId'], 'goal-1');
    expect(pause.arguments['refRevision'], 2);

    await tester.tap(find.text('survey'));
    await tester.pumpAndSettle();
    expect(find.text('scan'), findsOneWidget);
    expect(find.text('worker'), findsOneWidget);
  });
}
