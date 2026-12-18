import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

DshAppState _state(
  List<Map<String, dynamic>> pending, {
  String answererState = 'available',
}) => DshAppState.fromMap({
  'revision': 1,
  'answererState': answererState,
  'conversation': {
    'sessionId': 's1',
    'title': 'test',
    'items': <Object>[],
    'outgoing': <Object>[],
    'pending': pending,
    'connected': true,
  },
});

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  testWidgets('question card submits selected labels', (tester) async {
    MethodCall? answer;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'answerQuestion') answer = call;
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(
          bridge: DshBridge(),
          state: _state([
            {
              'kind': 'question',
              'rpcId': 'q1',
              'sessionId': 's1',
              'questions': [
                {
                  'id': 'color',
                  'question': 'Which color?',
                  'multiSelect': false,
                  'options': [
                    {'label': 'Red'},
                    {'label': 'Blue'},
                  ],
                },
              ],
            },
          ]),
        ),
      ),
    );

    expect(find.text('需要你的选择'), findsOneWidget);
    await tester.tap(find.text('Red'));
    await tester.pump();
    await tester.tap(find.text('提交'));
    await tester.pump();

    expect(answer?.method, 'answerQuestion');
    expect(answer?.arguments['rpcId'], 'q1');
    final answers = answer?.arguments['answers'] as List;
    expect((answers.single as Map)['selected'], ['Red']);
  });

  testWidgets('approval card sends allowed-once', (tester) async {
    MethodCall? answer;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'answerApproval') answer = call;
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(
          bridge: DshBridge(),
          state: _state([
            {
              'kind': 'approval',
              'rpcId': 'a1',
              'sessionId': 's1',
              'toolName': 'bash',
              'reason': 'run tests',
            },
          ]),
        ),
      ),
    );

    expect(find.text('需要审批'), findsOneWidget);
    await tester.tap(find.text('允许一次'));
    await tester.pump();

    expect(answer?.method, 'answerApproval');
    expect(answer?.arguments['rpcId'], 'a1');
    expect(answer?.arguments['outcome'], 'allowed-once');
  });

  testWidgets('escalation approval card marks permission upgrade', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(
          bridge: DshBridge(),
          state: _state([
            {
              'kind': 'approval',
              'rpcId': 'a2',
              'sessionId': 's1',
              'toolName': 'bash',
              'reason': 'escalate sandbox to danger-full-access: rm -rf build',
            },
          ]),
        ),
      ),
    );

    expect(find.text('权限升级'), findsOneWidget);
    expect(find.text('需要审批'), findsNothing);
    expect(find.text('danger-full-access'), findsOneWidget);
  });

  testWidgets('stub answerer renders both cards read-only', (tester) async {
    MethodCall? answer;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'answerQuestion' ||
          call.method == 'answerApproval') {
        answer = call;
      }
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(
          bridge: DshBridge(),
          state: _state([
            {
              'kind': 'approval',
              'rpcId': 'a-stub',
              'sessionId': 's1',
              'toolName': 'bash',
              'reason': 'run tests',
            },
            {
              'kind': 'question',
              'rpcId': 'q-stub',
              'sessionId': 's1',
              'questions': [
                {
                  'id': 'color',
                  'question': 'Which color?',
                  'multiSelect': false,
                  'options': [
                    {'label': 'Red'},
                    {'label': 'Blue'},
                  ],
                },
              ],
            },
          ], answererState: 'stub'),
        ),
      ),
    );

    expect(
      find.text('只读：宿主未启用应答，这张卡不会受理操作'),
      findsNWidgets(2),
    );
    await tester.tap(find.text('允许一次'), warnIfMissed: false);
    await tester.tap(find.text('Red'), warnIfMissed: false);
    await tester.tap(find.text('提交'), warnIfMissed: false);
    await tester.pump();
    expect(answer, isNull);
  });

  testWidgets('system back closes the conversation instead of the app', (
    tester,
  ) async {
    MethodCall? close;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'closeSession') close = call;
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(bridge: DshBridge(), state: _state(const [])),
      ),
    );

    await tester.binding.handlePopRoute();
    await tester.pump();

    expect(close?.method, 'closeSession');
  });
}
