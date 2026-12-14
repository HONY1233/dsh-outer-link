import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _state({
  String? currentEffort,
  Object? models,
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
    {'sessionId': 's1', 'title': 'Chat', 'updatedAt': 0},
  ],
  'conversation': {
    'sessionId': 's1',
    'title': 'Chat',
    'connected': true,
    'items': <Object>[],
    'outgoing': <Object>[],
    'pending': <Object>[],
    'modelCurrent': {
      'provider': 'p1',
      'model': 'm1',
      'reasoningEffort': ?currentEffort,
    },
    'models':
        models ??
        [
          {
            'id': 'p1',
            'name': 'Provider One',
            'models': [
              {
                'id': 'm1',
                'name': 'Model One',
                'reasoning': {
                  'defaultEffort': 'low',
                  'efforts': [
                    {'id': 'low', 'name': 'Low'},
                    {'id': 'high', 'name': 'High'},
                  ],
                },
              },
              {'id': 'm2', 'name': 'Model Two'},
              {'id': 'm3', 'name': 'Model Three'},
            ],
          },
          {
            'id': 'p2',
            'name': 'Provider Two',
            'models': [
              {'id': 'm4', 'name': 'Model Four'},
              {
                'id': 'm5',
                'name': 'Model Five',
                'reasoning': {
                  'defaultEffort': 'low',
                  'efforts': [
                    {'id': 'low', 'name': 'Low'},
                    {'id': 'high', 'name': 'High'},
                  ],
                },
              },
            ],
          },
        ],
  },
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  const stateChannel = EventChannel('dev.dsh.mobile/state');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  setUp(() {
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(onListen: (_, _) {}),
    );
  });

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
    messenger.setMockStreamHandler(stateChannel, null);
  });

  Future<List<MethodCall>> pumpConversation(
    WidgetTester tester,
    Map<String, dynamic> stateMap,
  ) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      if (call.method == 'snapshot') {
        return {'ok': true, 'revision': 1, 'state': stateMap};
      }
      return {'ok': true};
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(stateMap),
        ),
      ),
    );
    await tester.pump();
    return calls;
  }

  testWidgets('the sheet follows the catalog as it arrives', (tester) async {
    MockStreamHandlerEventSink? events;
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(
        onListen: (_, sink) {
          events = sink;
        },
      ),
    );
    final loading = _state(models: <Object>[])
      ..['conversation'] = {
        ...(_state(models: <Object>[])['conversation'] as Map<String, dynamic>),
        'modelsLoading': true,
      };
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      if (call.method == 'snapshot') {
        return {'ok': true, 'revision': 1, 'state': loading};
      }
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(loading),
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.byTooltip('更换模型'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.byType(CircularProgressIndicator), findsWidgets);

    final loaded = _state();
    events?.success({'type': 'state', 'state': loaded});
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('模型与推理'), findsOneWidget);
    expect(find.text('Model One'), findsWidgets);
  });

  testWidgets('composer seat shows the model and effort display names', (
    tester,
  ) async {
    await pumpConversation(tester, _state(currentEffort: 'high'));

    expect(find.text('Model One · High'), findsOneWidget);
    expect(find.byTooltip('更换模型'), findsOneWidget);
  });

  testWidgets('model pane searches when the catalog is large', (tester) async {
    await pumpConversation(tester, _state());

    await tester.tap(find.byTooltip('更换模型'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('模型'));
    await tester.pumpAndSettle();

    expect(find.text('选择模型'), findsOneWidget);
    expect(find.text('Provider One'), findsOneWidget);
    expect(find.text('Provider Two'), findsOneWidget);
    expect(find.byType(TextField), findsNWidgets(2));

    final search = find.byType(TextField).last;
    await tester.enterText(search, 'five');
    await tester.pumpAndSettle();

    expect(find.text('Model Five'), findsOneWidget);
    expect(find.text('Provider One'), findsNothing);

    await tester.enterText(search, 'zzz');
    await tester.pumpAndSettle();
    expect(find.text('没有匹配的模型'), findsOneWidget);
  });

  testWidgets('picking a model with efforts asks for the effort first', (
    tester,
  ) async {
    final calls = await pumpConversation(tester, _state());

    await tester.tap(find.byTooltip('更换模型'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('模型'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Model Five'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Model Five'));
    await tester.pumpAndSettle();

    expect(find.text('推理等级'), findsOneWidget);
    expect(find.text('Default'), findsOneWidget);
    expect(find.text('Low'), findsOneWidget);

    await tester.tap(find.text('High'));
    await tester.pumpAndSettle();

    final selected = calls.lastWhere((call) => call.method == 'selectModel');
    expect(selected.arguments, {
      'provider': 'p2',
      'model': 'm5',
      'reasoningEffort': 'high',
    });
  });

  testWidgets('a stalled catalog shows a retry that forces a refresh', (
    tester,
  ) async {
    final loading = _state(models: <Object>[])
      ..['conversation'] = {
        ...(_state(models: <Object>[])['conversation'] as Map<String, dynamic>),
        'modelsLoading': true,
      };
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      if (call.method == 'snapshot') {
        return {'ok': true, 'revision': 1, 'state': loading};
      }
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(loading),
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.byTooltip('更换模型'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('模型目录加载超时'), findsNothing);

    await tester.pump(const Duration(seconds: 13));
    expect(find.text('模型目录加载超时'), findsOneWidget);

    await tester.tap(find.text('重试'));
    await tester.pump();
    final retry = calls.lastWhere((call) => call.method == 'loadModels');
    expect(retry.arguments['refresh'], isTrue);
    expect(find.text('模型目录加载超时'), findsNothing);
  });

  testWidgets('the sheet stays above the keyboard while searching', (
    tester,
  ) async {
    await pumpConversation(tester, _state());

    await tester.tap(find.byTooltip('更换模型'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('模型'));
    await tester.pumpAndSettle();

    tester.view.viewInsets = const FakeViewPadding(bottom: 300);
    addTearDown(tester.view.resetViewInsets);
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.text('搜索模型…'), findsOneWidget);
    await tester.tap(find.byType(TextField).last);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  testWidgets('the effort pane can reset the model to its default', (
    tester,
  ) async {
    final calls = await pumpConversation(
      tester,
      _state(
        currentEffort: 'high',
        models: [
          {
            'id': 'p1',
            'name': 'Provider One',
            'models': [
              {
                'id': 'm1',
                'name': 'Model One',
                'reasoning': {
                  'defaultEffort': 'low',
                  'efforts': [
                    {'id': 'low', 'name': 'Low'},
                    {'id': 'high', 'name': 'High'},
                  ],
                },
              },
            ],
          },
        ],
      ),
    );

    await tester.tap(find.byTooltip('更换模型'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('推理等级'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Default'));
    await tester.pumpAndSettle();

    final selected = calls.lastWhere((call) => call.method == 'selectModel');
    expect(selected.arguments['provider'], 'p1');
    expect(selected.arguments['model'], 'm1');
    expect(selected.arguments.containsKey('reasoningEffort'), isFalse);
  });
}
