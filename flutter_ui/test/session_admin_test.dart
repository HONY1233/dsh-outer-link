import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/screens/sessions_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:dsh_flutter_ui/widgets.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _state({
  List<Map<String, dynamic>> sessions = const [],
  List<Map<String, dynamic>> archivedSessions = const [],
  Map<String, dynamic>? search,
  Map<String, dynamic>? conversation,
}) => {
  'revision': 1,
  'credentials': {
    'baseUrl': 'http://127.0.0.1:3090',
    'instanceId': 'dev4001',
    'instanceName': 'WSL',
    'deviceId': 'd1',
  },
  'myScope': 'admin',
  'sessions': sessions,
  'archivedSessions': archivedSessions,
  'search': search ?? {'query': '', 'items': [], 'loading': false},
  'conversation': conversation,
};

DshAppState _app(Map<String, dynamic> map) => DshAppState.fromMap(map);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  testWidgets('search forwards the query after the debounce and renders hits', (
    tester,
  ) async {
    MethodCall? searched;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'searchSessions') searched = call;
      return {'ok': true};
    });

    final state = _app(
      _state(
        sessions: [
          {
            'sessionId': 's1',
            'title': 'Fix the parser',
            'running': false,
            'updatedAt': 0,
          },
        ],
        search: {
          'query': 'parser',
          'items': [
            {'sessionId': 's1', 'snippet': 'the parser drops tables'},
          ],
          'loading': false,
        },
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SessionsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();

    await tester.tap(find.byIcon(Icons.search));
    await tester.pump();
    await tester.enterText(find.byType(TextField), 'parser');
    await tester.pump(const Duration(milliseconds: 400));

    expect(searched?.method, 'searchSessions');
    expect(searched?.arguments['query'], 'parser');
    expect(find.text('the parser drops tables'), findsOneWidget);
  });

  testWidgets('long-press renames a session with the trimmed title', (
    tester,
  ) async {
    MethodCall? renamed;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'renameSession') renamed = call;
      return {'ok': true};
    });

    final state = _app(
      _state(
        sessions: [
          {
            'sessionId': 's1',
            'title': 'Old title',
            'running': false,
            'updatedAt': 0,
          },
        ],
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SessionsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();

    await tester.longPress(find.text('Old title'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('重命名'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).last, '  New title  ');
    await tester.tap(find.text('保存'));
    await tester.pumpAndSettle();

    expect(renamed?.method, 'renameSession');
    expect(renamed?.arguments['sessionId'], 's1');
    expect(renamed?.arguments['title'], 'New title');
  });

  testWidgets('pinned sessions get their own section and can be unpinned', (
    tester,
  ) async {
    MethodCall? pinnedCall;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'pinSession') pinnedCall = call;
      return {'ok': true};
    });

    final state = _app(
      _state(
        sessions: [
          {
            'sessionId': 's1',
            'title': 'Pinned',
            'running': false,
            'updatedAt': 0,
            'pinned': true,
          },
          {'sessionId': 's2', 'title': 'Loose', 'running': false, 'updatedAt': 0},
        ],
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SessionsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();

    expect(find.text('置顶'), findsOneWidget);
    await tester.longPress(find.text('Pinned'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('取消置顶'));
    await tester.pumpAndSettle();

    expect(pinnedCall?.method, 'pinSession');
    expect(pinnedCall?.arguments['sessionId'], 's1');
    expect(pinnedCall?.arguments['pinned'], false);
    expect(find.text('已取消置顶'), findsOneWidget);
  });

  testWidgets('a rejected pin shows the host reason', (tester) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'pinSession') {
        throw PlatformException(code: 'not-found', message: '会话不存在');
      }
      return {'ok': true};
    });

    final state = _app(
      _state(
        sessions: [
          {'sessionId': 's1', 'title': 'Loose', 'running': false, 'updatedAt': 0},
        ],
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SessionsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();

    await tester.longPress(find.text('Loose'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('置顶'));
    await tester.pumpAndSettle();

    expect(find.text('会话不存在'), findsOneWidget);
  });

  testWidgets('archived sessions render in their own section and restore', (
    tester,
  ) async {
    MethodCall? archivedCall;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'archiveSession') archivedCall = call;
      return {'ok': true};
    });

    final state = _app(
      _state(
        sessions: [
          {'sessionId': 's1', 'title': 'Active', 'running': false, 'updatedAt': 0},
        ],
        archivedSessions: [
          {
            'sessionId': 's2',
            'title': 'Old one',
            'running': false,
            'updatedAt': 0,
            'archived': true,
          },
        ],
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SessionsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();

    expect(find.text('已归档'), findsOneWidget);
    expect(find.text('Old one'), findsOneWidget);

    await tester.longPress(find.text('Old one'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('恢复会话'));
    await tester.pumpAndSettle();

    expect(archivedCall?.method, 'archiveSession');
    expect(archivedCall?.arguments['sessionId'], 's2');
    expect(archivedCall?.arguments['archived'], false);
  });

  testWidgets('model picker loads the catalog and selects a model', (
    tester,
  ) async {
    final calls = <String>[];
    MethodCall? selected;
    final stateMap = _state(
      sessions: [
        {'sessionId': 's1', 'title': 'Chat', 'running': false, 'updatedAt': 0},
      ],
      conversation: {
        'sessionId': 's1',
        'title': 'Chat',
        'items': [],
        'outgoing': [],
        'pending': [],
        'running': false,
        'connected': true,
        'loading': false,
        'hasMore': false,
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
    );
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      if (call.method == 'snapshot') {
        return {'ok': true, 'revision': 1, 'state': stateMap};
      }
      if (call.method == 'selectModel') selected = call;
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(bridge: DshBridge(), state: _app(stateMap)),
      ),
    );
    await tester.pump();

    await tester.tap(find.byTooltip('更换模型'));
    await tester.pumpAndSettle();

    expect(calls, contains('loadModels'));
    expect(find.text('模型与推理'), findsOneWidget);
    expect(find.text('Model One'), findsWidgets);

    await tester.tap(find.text('模型'));
    await tester.pumpAndSettle();
    expect(find.text('Provider P'), findsOneWidget);
    await tester.tap(find.text('Model Two'));
    await tester.pumpAndSettle();

    expect(selected?.method, 'selectModel');
    expect(selected?.arguments['provider'], 'p');
    expect(selected?.arguments['model'], 'm2');
  });

  testWidgets('local search filters titles and cwd without waiting for host', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async => {'ok': true});
    final now = DateTime.now().millisecondsSinceEpoch;
    final state = _app(
      _state(
        sessions: [
          {
            'sessionId': 's1',
            'title': 'Parser refactor',
            'cwd': '/work/parser',
            'updatedAt': now,
          },
          {
            'sessionId': 's2',
            'title': 'Release notes',
            'cwd': '/work/site',
            'updatedAt': now - 1000,
          },
        ],
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SessionsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();

    await tester.tap(find.byIcon(Icons.search));
    await tester.pump();
    await tester.enterText(find.byType(TextField), 'release');
    await tester.pump();

    expect(find.text('Release notes'), findsOneWidget);
    expect(find.text('Parser refactor'), findsNothing);

    await tester.enterText(find.byType(TextField), 'parser');
    await tester.pump();
    expect(find.text('Parser refactor'), findsOneWidget);
    expect(find.text('Release notes'), findsNothing);

    await tester.enterText(find.byType(TextField), 'zzz');
    await tester.pump();
    expect(find.text('没有匹配的会话'), findsOneWidget);

    await tester.pump(const Duration(milliseconds: 400));
  });

  testWidgets('section headers stay pinned and keep running first', (
    tester,
  ) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    final state = _app(
      _state(
        sessions: [
          {'sessionId': 's1', 'title': 'Idle session', 'updatedAt': now},
          {
            'sessionId': 's2',
            'title': 'Running session',
            'running': true,
            'updatedAt': now - 1000,
          },
        ],
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SessionsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();

    final slivers = tester.widgetList<SliverPersistentHeader>(
      find.byType(SliverPersistentHeader),
    );
    expect(slivers.length, 2);
    expect(slivers.every((sliver) => sliver.pinned), isTrue);

    final headers = tester
        .widgetList<DshSectionHeader>(find.byType(DshSectionHeader))
        .toList();
    final running = headers.firstWhere((header) => header.title == '运行中');
    final recent = headers.firstWhere((header) => header.title == '最近');
    expect(
      tester.getTopLeft(find.byWidget(running)).dy,
      lessThan(tester.getTopLeft(find.byWidget(recent)).dy),
    );
  });
}
