import 'package:dsh_flutter_ui/automation_sheet.dart';
import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

DshAppState _state({
  List<Map<String, dynamic>> tasks = const [],
  bool isAdmin = false,
}) =>
    DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': isAdmin ? 'admin' : 'viewer',
      'automationTasks': tasks,
      'automationHistory': [
        {
          'messageId': 'm1',
          'scheduledAt': '2026-12-17T01:00:00Z',
          'deliveredAt': '2026-12-17T01:00:02Z',
          'prompt': 'check status',
        },
      ],
      'automationHistoryTaskId': 'task-1',
      'automationHistoryRetentionDays': 7,
      'automationHistoryRetentionRecords': 100,
      'automationHistoryNextBefore': 'm0',
    });

Widget _phone(Widget child) => MaterialApp(
  theme: buildDshTheme(),
  home: Scaffold(body: child),
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  const stateChannel = EventChannel('dev.dsh.mobile/state');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  late List<MethodCall> calls;

  setUp(() {
    calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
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

  final tasks = [
    {
      'id': 'task-1',
      'sessionId': 's1',
      'kind': 'cron',
      'title': 'Daily report',
      'prompt': 'summarize the workspace',
      'state': 'active',
      'status': 'active',
      'expression': '0 9 * * *',
      'timeZone': 'Asia/Shanghai',
      'scheduledAt': '2026-12-18T01:00:00Z',
      'updatedAt': '2026-12-17T00:00:00Z',
    },
    {
      'id': 'task-2',
      'kind': 'rrule',
      'title': 'Weekly review',
      'prompt': 'review',
      'state': 'inactive',
      'status': 'paused',
      'rrule': 'DTSTART;TZID=Europe/Berlin:20261218T090000\nRRULE:FREQ=WEEKLY',
      'involvedSessionIds': ['s1'],
    },
  ];

  testWidgets('automation sheet lists tasks and opens read-only history', (
    tester,
  ) async {
    final bridge = DshBridge();
    await tester.pumpWidget(
      _phone(AutomationSheet(bridge: bridge, initial: _state(tasks: tasks))),
    );
    await tester.pump();

    expect(find.text('自动化任务'), findsOneWidget);
    expect(find.text('Daily report'), findsOneWidget);
    expect(find.textContaining('0 9 * * *'), findsOneWidget);
    expect(find.text('Weekly review'), findsOneWidget);
    expect(
      calls.any((call) => call.method == 'loadAutomationTasks'),
      isTrue,
    );

    await tester.tap(find.text('Daily report'));
    await tester.pump();

    expect(
      calls.any(
        (call) =>
            call.method == 'loadAutomationHistory' &&
            call.arguments['id'] == 'task-1',
      ),
      isTrue,
    );
    expect(find.text('运行记录'), findsOneWidget);
    expect(find.text('check status'), findsOneWidget);
    expect(find.textContaining('保留策略：7 天 / 100 条'), findsOneWidget);
    expect(find.text('加载更早'), findsOneWidget);

    await tester.tap(find.byTooltip('返回'));
    await tester.pump();
    expect(
      calls.any((call) => call.method == 'clearAutomationHistory'),
      isTrue,
    );
    expect(find.text('Daily report'), findsOneWidget);
  });

  testWidgets('automation sheet shows an explicit unavailable state', (
    tester,
  ) async {
    final bridge = DshBridge();
    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'viewer',
      'automationUnavailable': true,
    });
    await tester.pumpWidget(
      _phone(AutomationSheet(bridge: bridge, initial: state)),
    );
    await tester.pump();

    expect(find.text('这台电脑没有提供定时任务服务。'), findsOneWidget);
    expect(find.text('重试'), findsOneWidget);
  });

  testWidgets('admin can pause, run, edit, delete and create schedules', (
    tester,
  ) async {
    final bridge = DshBridge();
    await tester.pumpWidget(
      _phone(
        AutomationSheet(
          bridge: bridge,
          initial: _state(tasks: tasks, isAdmin: true),
        ),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('Daily report'));
    await tester.pump();

    await tester.tap(find.text('暂停'));
    await tester.pump();
    expect(
      calls.any(
        (call) =>
            call.method == 'pauseAutomationTask' &&
            call.arguments['id'] == 'task-1' &&
            call.arguments['expectedUpdatedAt'] == '2026-12-17T00:00:00Z',
      ),
      isTrue,
    );

    await tester.tap(find.text('立即运行'));
    await tester.pump();
    expect(
      calls.any(
        (call) =>
            call.method == 'runAutomationTask' &&
            call.arguments['id'] == 'task-1',
      ),
      isTrue,
    );

    await tester.tap(find.byTooltip('编辑任务'));
    await tester.pump();
    expect(find.text('编辑定时任务'), findsOneWidget);
    await tester.tap(find.text('保存'));
    await tester.pump();
    final update = calls.firstWhere(
      (call) => call.method == 'updateAutomationTask',
    );
    expect(update.arguments['id'], 'task-1');
    expect(update.arguments['expectedUpdatedAt'], '2026-12-17T00:00:00Z');
    final patch = update.arguments['patchJson'] as String;
    expect(patch, contains('"kind":"cron"'));
    expect(patch, contains('"expression":"0 9 * * *"'));

    await tester.tap(find.text('Daily report'));
    await tester.pump();
    await tester.tap(find.text('删除'));
    await tester.pumpAndSettle();
    expect(find.text('删除定时任务'), findsOneWidget);
    await tester.tap(find.text('删除').last);
    await tester.pumpAndSettle();
    expect(
      calls.any(
        (call) =>
            call.method == 'deleteAutomationTask' &&
            call.arguments['id'] == 'task-1' &&
            call.arguments['expectedUpdatedAt'] == '2026-12-17T00:00:00Z',
      ),
      isTrue,
    );
  });

  testWidgets('admin can create a schedule from the editor', (tester) async {
    final bridge = DshBridge();
    await tester.pumpWidget(
      _phone(
        AutomationSheet(
          bridge: bridge,
          initial: _state(tasks: tasks, isAdmin: true),
        ),
      ),
    );
    await tester.pump();

    await tester.tap(find.byTooltip('新建任务'));
    await tester.pump();
    expect(find.text('新建定时任务'), findsOneWidget);
    final fields = find.byType(TextField);
    await tester.enterText(fields.at(0), 'Later task');
    await tester.enterText(fields.at(1), 'do the thing');
    await tester.tap(find.text('创建'));
    await tester.pump();
    final create = calls.firstWhere(
      (call) => call.method == 'createAutomationTask',
    );
    expect(create.arguments['title'], 'Later task');
    expect(create.arguments['prompt'], 'do the thing');
    expect(create.arguments['timingJson'], contains('"after_seconds":60.0'));
  });
}
