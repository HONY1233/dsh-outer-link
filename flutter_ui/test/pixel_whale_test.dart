import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/pixel_whale.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _state({List<Map<String, dynamic>> items = const []}) => {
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

  Future<bool> waitForPainter(WidgetTester tester) async {
    for (var i = 0; i < 10; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 100)),
      );
      await tester.pump();
      final painted = tester
          .widgetList<CustomPaint>(
            find.descendant(
              of: find.byType(PixelWhale),
              matching: find.byType(CustomPaint),
            ),
          )
          .any((paint) => paint.painter != null);
      if (painted) return true;
    }
    return false;
  }

  testWidgets('the blank conversation home hosts the pixel whale', (
    tester,
  ) async {
    await pump(tester, _state());

    expect(find.byType(PixelWhale), findsOneWidget);
    // The atlas decodes and the first frame paints.
    expect(await waitForPainter(tester), isTrue);
    expect(tester.takeException(), isNull);

    // Tapping blank home replays it; the page forwards the tap to the layer.
    await tester.tapAt(tester.getCenter(find.byType(PixelWhale)));
    await tester.pump(const Duration(milliseconds: 300));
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
            state: DshAppState.fromMap(_state()),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.byType(PixelWhale), findsOneWidget);
    expect(await waitForPainter(tester), isFalse);
    expect(tester.takeException(), isNull);
  });
}
