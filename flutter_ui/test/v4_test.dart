import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/layout_shell.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _map({
  bool conversation = false,
  bool running = false,
  bool pluginContent = false,
}) => {
  'revision': 1,
  'credentials': {
    'baseUrl': 'http://127.0.0.1:3090',
    'instanceId': 'dev4001',
    'instanceName': 'WSL',
    'deviceId': 'd1',
  },
  'myScope': 'admin',
  'workspaces': [
    {
      'workspaceId': 'w1',
      'title': 'Project',
      'path': '/work/project',
      'sessionIds': ['s1', 's2'],
    },
  ],
  'sessions': [
    {
      'sessionId': 's1',
      'title': 'Fix the build',
      'cwd': '/work/project',
      'updatedAt': 0,
      'pinned': true,
    },
    {
      'sessionId': 's2',
      'title': 'Review transport fallback',
      'cwd': '/work/project',
      'updatedAt': 0,
      'running': true,
    },
  ],
  'archivedSessions': [
    {
      'sessionId': 's3',
      'title': 'Old archived chat',
      'updatedAt': 0,
      'archived': true,
    },
  ],
  if (conversation)
    'conversation': {
      'sessionId': 's1',
      'title': 'Fix the build',
      'connected': true,
      'running': running,
      'items': <Object>[],
      'outgoing': <Object>[],
      'pending': <Object>[],
      'modelCurrent': {'provider': 'p', 'model': 'm'},
      if (pluginContent)
        'pluginContent': {
          'sessionId': 's1',
          'asOfSeq': 2,
          'sections': {
            'plan': {
              'count': 1,
              'active': true,
              'items': [
                {
                  'id': 'todo:0',
                  'subject': '补齐 v4 验收',
                  'status': 'in_progress',
                },
              ],
            },
            'others': {'count': 0, 'items': []},
          },
        },
    },
};

Widget _phone(Widget child) => MaterialApp(theme: buildDshTheme(), home: child);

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

  testWidgets('blank home creates a session and sends the first message once', (
    tester,
  ) async {
    final bridge = DshBridge();
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: bridge,
          state: DshAppState.fromMap(_map()),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('输入第一条消息，开始一段对话。'), findsOneWidget);
    await tester.tap(find.text('请选择工作区'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Project'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'hello v4');
    await tester.tap(find.byTooltip('发送'));
    await tester.pump();

    final create = calls.where((call) => call.method == 'createSession').toList();
    expect(create.length, 1);
    expect(create.single.arguments['workspaceId'], 'w1');

    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: bridge,
          state: DshAppState.fromMap(_map(conversation: true)),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();

    final sends = calls.where((call) => call.method == 'send').toList();
    expect(sends.length, 1);
    expect(sends.single.arguments['text'], 'hello v4');
  });

  testWidgets('blank home without a workspace prompts for one and does not create', (
    tester,
  ) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final map = _map();
    map['workspaces'] = <Object>[];
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(map),
        ),
      ),
    );
    await tester.pump();

    await tester.enterText(find.byType(TextField), 'need workspace');
    await tester.tap(find.byTooltip('发送'));
    await tester.pumpAndSettle();

    expect(
      find.textContaining('请先选择已登记工作区'),
      findsOneWidget,
    );
    expect(find.textContaining('还没有已登记工作区'), findsOneWidget);
    expect(calls.where((call) => call.method == 'createSession'), isEmpty);
  });

  testWidgets('blank home restores the draft when session creation fails', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      if (call.method == 'createSession') {
        return {'ok': false, 'error': 'offline'};
      }
      return {'ok': true};
    });
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(_map()),
        ),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('请选择工作区'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Project'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'keep me');
    await tester.tap(find.byTooltip('发送'));
    await tester.pump();
    await tester.pump();

    expect(
      tester.widget<TextField>(find.byType(TextField)).controller?.text,
      'keep me',
    );
    expect(find.text('输入第一条消息，开始一段对话。'), findsOneWidget);
  });

  testWidgets('blank home disables attachments until a session exists', (
    tester,
  ) async {
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(_map()),
        ),
      ),
    );
    await tester.pump();

    final attach = tester.widget<IconButton>(
      find.byWidgetPredicate(
        (widget) =>
            widget is IconButton &&
            widget.tooltip == '发送第一条消息后可添加附件',
      ),
    );
    expect(attach.onPressed, isNull);
  });

  testWidgets('left drawer lists workspaces, archived sessions and opens one', (
    tester,
  ) async {
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(_map()),
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();

    expect(find.text('工作区'), findsWidgets);
    expect(find.textContaining('已归档'), findsOneWidget);
    expect(find.text('Fix the build'), findsOneWidget);
    expect(find.textContaining('全部工作区'), findsOneWidget);
    final nav = find.byType(NavShell);
    expect(nav, findsOneWidget);
    expect(find.text('Review transport fallback'), findsOneWidget);

    await tester.ensureVisible(find.textContaining('已归档'));
    await tester.tap(find.textContaining('已归档'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Old archived chat'));
    expect(find.text('Old archived chat'), findsOneWidget);

    await tester.ensureVisible(find.text('工作区').first);
    await tester.tap(find.text('工作区').first);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Fix the build'));
    await tester.tap(find.text('Fix the build'));
    await tester.pumpAndSettle();
    expect(
      calls.any(
        (call) =>
            call.method == 'openSession' &&
            call.arguments['sessionId'] == 's1',
      ),
      isTrue,
    );
  });

  testWidgets('left drawer search filters locally and actions archive', (
    tester,
  ) async {
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(_map()),
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('搜索会话'));
    await tester.pump();
    await tester.enterText(
      find.descendant(
        of: find.byType(NavShell),
        matching: find.byType(TextField),
      ),
      'transport',
    );
    await tester.pump();
    expect(find.text('Review transport fallback'), findsOneWidget);
    expect(find.text('Fix the build'), findsNothing);

    await tester.longPress(find.text('Review transport fallback'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('归档'));
    await tester.pumpAndSettle();
    expect(
      calls.any(
        (call) =>
            call.method == 'archiveSession' &&
            call.arguments['sessionId'] == 's2' &&
            call.arguments['archived'] == true,
      ),
      isTrue,
    );
  });

  testWidgets('more menu opens session tools with plugin content and float', (
    tester,
  ) async {
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(
            _map(conversation: true, pluginContent: true),
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.byTooltip('工具'), findsNothing);
    expect(find.byTooltip('导航'), findsOneWidget);
    await tester.tap(find.byTooltip('更多'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('会话工具…'));
    await tester.pumpAndSettle();

    expect(find.text('会话工具'), findsOneWidget);
    expect(find.text('补齐 v4 验收'), findsOneWidget);
    expect(find.text('在浮窗中查看插件内容'), findsOneWidget);

    await tester.tap(find.text('在浮窗中查看插件内容'));
    await tester.pumpAndSettle();
    expect(find.byTooltip('最小化浮窗'), findsOneWidget);
    expect(find.byTooltip('关闭浮窗'), findsOneWidget);
    expect(find.byTooltip('关闭浮窗'), findsOneWidget);

    await tester.tap(find.byTooltip('最小化浮窗'));
    await tester.pumpAndSettle();
    expect(find.text('插件内容'), findsOneWidget);
    await tester.tap(find.byTooltip('关闭浮窗'));
    await tester.pumpAndSettle();
    expect(find.byTooltip('最小化浮窗'), findsNothing);
  });

  testWidgets('plugin float drags and resizes inside the viewport', (
    tester,
  ) async {
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(
            _map(conversation: true, pluginContent: true),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.byTooltip('更多'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('插件浮窗'));
    await tester.pumpAndSettle();

    final window = find.byKey(const ValueKey('plugin-float-window'));
    final before = tester.getRect(window);
    await tester.drag(
      find.byKey(const ValueKey('plugin-float-drag')),
      const Offset(-40, 0),
    );
    await tester.pumpAndSettle();
    final moved = tester.getRect(window);
    expect(moved.left, lessThan(before.left));

    await tester.drag(
      find.byKey(const ValueKey('plugin-float-resize')),
      const Offset(40, 60),
    );
    await tester.pumpAndSettle();
    final resized = tester.getRect(window);
    expect(resized.width, greaterThan(moved.width));
    expect(resized.height, lessThanOrEqualTo(before.height + 400));
    expect(tester.takeException(), isNull);
  });

  testWidgets('v4 blank, drawer, tools and float fit 320dp at 2x text', (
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
            state: DshAppState.fromMap(_map()),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(tester.takeException(), isNull, reason: 'blank home');
    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'left drawer');
  });

  testWidgets('v4 tools sheet and float fit 320dp at 2x text', (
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
            state: DshAppState.fromMap(
              _map(conversation: true, pluginContent: true),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.byTooltip('更多'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('会话工具…'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'tools sheet');
    await tester.tap(find.byTooltip('关闭'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('更多'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('插件浮窗'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull, reason: 'plugin float');
  });
}
