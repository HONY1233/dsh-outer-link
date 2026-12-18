import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/feedback_sheet.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

DshAppState _state({
  String scope = 'viewer',
  List<Map<String, dynamic>> items = const [],
  bool unavailable = false,
}) => DshAppState.fromMap({
  'revision': 1,
  'credentials': {
    'baseUrl': 'http://127.0.0.1:3090',
    'instanceId': 'dev4001',
    'deviceId': 'd1',
  },
  'myScope': scope,
  'feedbackSessionId': 's1',
  'feedbackItems': items,
  'feedbackUnavailable': unavailable,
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

  final items = [
    {
      'messageId': 'msg-1234567890abcdef',
      'rating': 'positive',
      'note': 'clear answer',
      'version': 'v-1',
      'createdAt': 1000,
      'updatedAt': 1100,
    },
    {'messageId': 'msg-2', 'rating': 'negative', 'version': 'v-2'},
  ];

  testWidgets('feedback sheet lists message feedback read-only for viewers', (
    tester,
  ) async {
    final bridge = DshBridge();
    await tester.pumpWidget(
      _phone(
        FeedbackSheet(
          bridge: bridge,
          initial: _state(items: items),
          sessionId: 's1',
        ),
      ),
    );
    await tester.pump();

    expect(find.text('反馈'), findsOneWidget);
    expect(find.textContaining('不会进入模型上下文'), findsOneWidget);
    expect(
      calls.any(
        (call) =>
            call.method == 'loadMessageFeedback' &&
            call.arguments['sessionId'] == 's1',
      ),
      isTrue,
    );
    expect(find.text('clear answer'), findsOneWidget);
    expect(find.text('待改进'), findsOneWidget);
    expect(find.textContaining('当前设备为只读'), findsOneWidget);
    expect(find.text('记录会话反馈'), findsNothing);

    await tester.tap(find.text('clear answer'));
    await tester.pump();
    expect(find.textContaining('消息反馈 · msg-12'), findsOneWidget);
    expect(find.text('更新消息反馈'), findsNothing);
    expect(find.text('移除'), findsNothing);
  });

  testWidgets('feedback sheet shows unavailable and error states explicitly', (
    tester,
  ) async {
    final bridge = DshBridge();
    await tester.pumpWidget(
      _phone(
        FeedbackSheet(
          bridge: bridge,
          initial: _state(scope: 'admin', unavailable: true),
          sessionId: 's1',
        ),
      ),
    );
    await tester.pump();
    expect(find.text('这台电脑没有提供消息反馈服务。'), findsOneWidget);
    expect(find.text('重试'), findsOneWidget);
  });

  testWidgets(
    'admin records session feedback and updates message feedback CAS',
    (tester) async {
      final bridge = DshBridge();
      await tester.pumpWidget(
        _phone(
          FeedbackSheet(
            bridge: bridge,
            initial: _state(scope: 'admin', items: items),
            sessionId: 's1',
            focusMessageId: 'msg-1234567890abcdef',
            focusPreview: 'assistant reply preview',
          ),
        ),
      );
      await tester.pump();

      expect(find.text('assistant reply preview'), findsOneWidget);
      expect(find.textContaining('消息反馈 · msg-12'), findsOneWidget);

      // Session feedback with category and text.
      await tester.enterText(find.byType(TextField).at(0), 'slow response');
      await tester.tap(find.text('记录会话反馈'));
      await tester.pump();
      final record = calls.firstWhere(
        (call) => call.method == 'recordSessionFeedback',
      );
      expect(record.arguments['sessionId'], 's1');
      expect(record.arguments['text'], 'slow response');
      expect(record.arguments['category'], isNull);

      // Message feedback update carries the observed version and note.
      await tester.enterText(find.byType(TextField).at(1), 'updated note');
      await tester.ensureVisible(find.text('更新消息反馈'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('更新消息反馈'));
      await tester.pump();
      final put = calls.firstWhere(
        (call) => call.method == 'putMessageFeedback',
      );
      expect(put.arguments['sessionId'], 's1');
      expect(put.arguments['messageId'], 'msg-1234567890abcdef');
      expect(put.arguments['rating'], 'positive');
      expect(put.arguments['note'], 'updated note');
      expect(put.arguments['ifVersion'], 'v-1');

      await tester.ensureVisible(find.text('移除'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('移除'));
      await tester.pump();
      final removed = calls.firstWhere(
        (call) => call.method == 'deleteMessageFeedback',
      );
      expect(removed.arguments['messageId'], 'msg-1234567890abcdef');
      expect(removed.arguments['ifVersion'], 'v-1');
    },
  );

  testWidgets('assistant message feedback action opens the sheet', (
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
      'myScope': 'admin',
      'conversation': {
        'sessionId': 's1',
        'title': 'test',
        'items': [
          {
            'kind': 'message',
            'id': 'msg-9',
            'role': 'assistant',
            'text': 'Reply body',
            'seq': 1,
            'time': 100,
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
        home: ConversationScreen(bridge: bridge, state: state),
      ),
    );
    await tester.pump();

    await tester.tap(find.byTooltip('消息反馈'));
    await tester.pumpAndSettle();

    expect(find.textContaining('消息反馈 · msg-9'), findsOneWidget);
    expect(
      calls.any(
        (call) =>
            call.method == 'loadMessageFeedback' &&
            call.arguments['sessionId'] == 's1',
      ),
      isTrue,
    );
  });
}
