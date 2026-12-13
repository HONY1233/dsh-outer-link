import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/screens/sessions_screen.dart';
import 'package:dsh_flutter_ui/screens/workspace_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

const _png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGA'
    'hKmMIQAAAABJRU5ErkJggg==';

Map<String, dynamic> _app({
  List<Map<String, dynamic>> sessions = const [],
  List<Map<String, dynamic>> workspaces = const [],
  Map<String, dynamic>? browser,
  Map<String, dynamic>? conversation,
  Map<String, String> attachmentImages = const {},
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
  'workspaces': workspaces,
  'browser': browser ?? <String, dynamic>{},
  'attachmentImages': attachmentImages,
  'conversation': conversation,
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  test('workspace rows keep their session id list', () {
    final workspace = DshWorkspace.fromMap({
      'workspaceId': 'ws-1',
      'sessionIds': ['a', 'b'],
    });
    expect(workspace.sessionIds, ['a', 'b']);
  });

  testWidgets('new session offers a workspace and forwards its id', (
    tester,
  ) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap(
      _app(
        workspaces: [
          {
            'workspaceId': 'ws-1',
            'title': 'DSH',
            'path': '/home/me/DSH',
            'sessionIds': ['s1'],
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

    await tester.tap(find.text('新建'));
    await tester.pumpAndSettle();
    expect(find.text('在哪个工作区新建？'), findsOneWidget);
    expect(find.text('使用默认目录'), findsOneWidget);

    await tester.tap(find.text('DSH'));
    await tester.pumpAndSettle();
    final create = calls.lastWhere((call) => call.method == 'createSession');
    expect(create.arguments['workspaceId'], 'ws-1');
  });

  testWidgets('the workspace screen lists roots and opens one', (tester) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap(
      _app(
        workspaces: [
          {
            'workspaceId': 'ws-1',
            'title': 'DSH',
            'path': '/home/me/DSH',
            'sessionIds': [],
          },
        ],
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: WorkspaceScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('DSH'));
    await tester.pumpAndSettle();
    expect(
      calls.where((call) => call.method == 'openWorkspace').single.arguments,
      {'workspaceId': 'ws-1'},
    );
  });

  testWidgets('the composer forwards the attachment picker', (tester) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true, 'name': 'photo.png'};
    });
    final state = DshAppState.fromMap(
      _app(
        conversation: {
          'sessionId': 's1',
          'title': 'Chat',
          'connected': true,
          'items': [],
          'outgoing': [],
        },
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();

    await tester.tap(find.byTooltip('添加附件'));
    await tester.pumpAndSettle();
    expect(calls.any((call) => call.method == 'pickAttachment'), isTrue);
  });

  testWidgets('a user message renders a cached image and an uncached label', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async => {'ok': true});
    final state = DshAppState.fromMap(
      _app(
        attachmentImages: {'a-1': _png},
        conversation: {
          'sessionId': 's1',
          'title': 'Chat',
          'connected': true,
          'items': [
            {
              'kind': 'message',
              'id': 'm1',
              'role': 'user',
              'text': 'look',
              'seq': 1,
              'time': 0,
              'attachments': [
                {
                  'type': 'image',
                  'attachmentId': 'a-1',
                  'mediaType': 'image/png',
                  'bytes': 68,
                  'width': 1,
                  'height': 1,
                },
                {
                  'type': 'image',
                  'attachmentId': 'a-2',
                  'mediaType': 'image/png',
                  'bytes': 68,
                  'width': 1,
                  'height': 1,
                  'name': 'later.png',
                },
              ],
            },
          ],
          'outgoing': [],
        },
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();

    expect(find.byType(Image), findsOneWidget);
    expect(find.text('later.png'), findsOneWidget);
  });

  testWidgets('staged drafts are removable', (tester) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap(
      _app(
        conversation: {
          'sessionId': 's1',
          'title': 'Chat',
          'connected': true,
          'items': [],
          'outgoing': [],
          'draftFiles': [
            {'receiptId': 'r-1', 'name': 'notes.txt', 'bytes': 2048},
          ],
        },
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();

    expect(find.textContaining('notes.txt'), findsOneWidget);
    await tester.tap(find.byTooltip('移除附件'));
    await tester.pump();
    expect(
      calls.where((call) => call.method == 'removeDraftFile').single.arguments,
      {'index': 0},
    );
  });
}
