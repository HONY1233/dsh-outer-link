import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/pixel_whale.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _state({
  List<Map<String, dynamic>> items = const [],
  bool blank = false,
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
  if (!blank)
    'conversation': {
      'sessionId': 's1',
      'title': 'Chat',
      'connected': true,
      'items': items,
      'outgoing': <Object>[],
      'pending': <Object>[],
    },
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  Future<void> pump(WidgetTester tester, Map<String, dynamic> map) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'ok': true};
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(map),
        ),
      ),
    );
    await tester.pump();
  }

  testWidgets('the blank home is conversation-first without the whale', (
    tester,
  ) async {
    await pump(tester, _state(blank: true));

    expect(find.byType(PixelWhale), findsNothing);
    expect(find.text('DeepSeek Harness'), findsOneWidget);
    expect(find.text('输入第一条消息，开始一段对话。'), findsOneWidget);
    expect(find.byType(TextField), findsOneWidget);
    expect(find.byTooltip('导航'), findsOneWidget);
    expect(find.byTooltip('发送第一条消息后可添加附件'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a populated conversation keeps the whale out of the transcript', (
    tester,
  ) async {
    await pump(
      tester,
      _state(items: [
        {
          'kind': 'message',
          'id': 'm1',
          'role': 'user',
          'text': 'hi',
          'seq': 1,
        },
      ]),
    );

    expect(find.byType(PixelWhale), findsNothing);
  });

  testWidgets('reduced motion leaves the blank home static', (tester) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'ok': true};
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: MediaQuery(
          data: const MediaQueryData(
            size: Size(390, 844),
            disableAnimations: true,
          ),
          child: ConversationScreen(
            bridge: DshBridge(),
            state: DshAppState.fromMap(_state(blank: true)),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.byType(PixelWhale), findsNothing);
    expect(tester.takeException(), isNull);
  });
}
