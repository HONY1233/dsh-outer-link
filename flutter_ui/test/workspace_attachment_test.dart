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
  List<Map<String, dynamic>> commands = const [],
  List<Map<String, dynamic>> skills = const [],
  List<Map<String, dynamic>> fileReferences = const [],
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
  'commands': commands,
  'skills': skills,
  'fileReferences': fileReferences,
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

    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('新建会话'));
    await tester.pumpAndSettle();
    expect(find.text('在哪个工作区新建？'), findsOneWidget);
    expect(find.text('使用默认目录'), findsNothing);

    await tester.tap(find.text('DSH'));
    await tester.pumpAndSettle();
    final create = calls.lastWhere((call) => call.method == 'createSession');
    expect(create.arguments['workspaceId'], 'ws-1');
  });

  testWidgets('new session without workspaces shows guidance and does not create', (
    tester,
  ) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap(_app());
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SessionsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.byTooltip('导航'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('新建会话'));
    await tester.pumpAndSettle();

    expect(find.textContaining('还没有已登记工作区'), findsOneWidget);
    expect(find.text('使用默认目录'), findsNothing);
    expect(calls.where((call) => call.method == 'createSession'), isEmpty);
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

    await tester.tap(find.byTooltip('添加内容'));
    await tester.pumpAndSettle();
    expect(find.text('添加内容'), findsOneWidget);
    expect(find.text('图片'), findsOneWidget);
    expect(find.text('电脑工作区文件'), findsOneWidget);

    await tester.tap(find.text('文件'));
    await tester.pumpAndSettle();
    final pick = calls.firstWhere((call) => call.method == 'pickAttachment');
    expect(pick.arguments['accept'], 'any');
  });

  testWidgets('the composer image shortcut asks for an image', (tester) async {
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
    await tester.tap(find.byTooltip('添加内容'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('图片'));
    await tester.pumpAndSettle();
    final pick = calls.firstWhere((call) => call.method == 'pickAttachment');
    expect(pick.arguments['accept'], 'image');
  });

  testWidgets('targetKey workspace entries browse and preview with their keys', (
    tester,
  ) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap(
      _app(
        browser: {
          'workspaceId': 'ws-1',
          'title': 'DSH',
          'path': '',
          'targetKey': 'tk1.root',
          'parentTargetKey': '',
          'entries': [
            {
              'name': 'src',
              'type': 'directory',
              'targetKey': 'tk1.dir',
              'displayPath': 'src',
            },
            {
              'name': 'shot.png',
              'type': 'file',
              'targetKey': 'tk1.file',
              'displayPath': 'shot.png',
            },
          ],
        },
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: WorkspaceScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('src'));
    await tester.pump();
    final browse = calls.firstWhere((call) => call.method == 'browseWorkspace');
    expect(browse.arguments, {'path': 'src', 'targetKey': 'tk1.dir'});
    await tester.tap(find.text('shot.png'));
    await tester.pump();
    final open = calls.firstWhere((call) => call.method == 'openWorkspaceFile');
    expect(open.arguments, {'path': 'shot.png', 'targetKey': 'tk1.file'});
  });

  testWidgets('workspace preview renders image base64 and PDF metadata', (
    tester,
  ) async {
    final imageState = DshAppState.fromMap(
      _app(
        browser: {
          'workspaceId': 'ws-1',
          'title': 'DSH',
          'path': '',
          'file': {
            'path': 'shot.png',
            'kind': 'image',
            'mediaType': 'image/png',
            'encoding': 'base64',
            'base64': _png,
            'size': 68,
          },
        },
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: WorkspaceScreen(bridge: DshBridge(), state: imageState),
      ),
    );
    await tester.pump();
    expect(find.byType(Image), findsOneWidget);

    final pdfState = DshAppState.fromMap(
      _app(
        browser: {
          'workspaceId': 'ws-1',
          'title': 'DSH',
          'path': '',
          'file': {
            'path': 'doc.pdf',
            'kind': 'pdf',
            'mediaType': 'application/pdf',
            'encoding': 'base64',
            'base64': 'JVBERi0=',
            'size': 2048,
          },
        },
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: WorkspaceScreen(bridge: DshBridge(), state: pdfState),
      ),
    );
    await tester.pump();
    expect(find.textContaining('PDF 预览'), findsOneWidget);
    expect(find.textContaining('doc.pdf'), findsWidgets);
  });

  testWidgets('the workspace picker stages the selected file', (tester) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap(
      _app(
        browser: {
          'workspaceId': 'ws-1',
          'title': 'DSH',
          'path': 'src',
          'entries': [
            {'name': 'main.dart', 'type': 'file', 'size': 14},
          ],
        },
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: WorkspaceScreen(
          bridge: DshBridge(),
          state: state,
          pickFile: true,
        ),
      ),
    );
    await tester.pump();
    expect(find.text('选择文件 · DSH'), findsOneWidget);
    await tester.tap(find.text('main.dart'));
    await tester.pump();
    final attach = calls.firstWhere(
      (call) => call.method == 'attachWorkspaceFile',
    );
    expect(attach.arguments, {'workspaceId': 'ws-1', 'path': 'src/main.dart'});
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


  testWidgets('chunked upload progress pauses, resumes and cancels', (
    tester,
  ) async {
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
          'uploading': true,
          'uploadProgress': 0.4,
          'uploadReceivedBytes': 400,
          'uploadTotalBytes': 1000,
          'uploadFileName': 'big.bin',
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

    expect(find.textContaining('40%'), findsOneWidget);
    expect(find.text('取消'), findsOneWidget);

    final paused = DshAppState.fromMap(
      _app(
        conversation: {
          'sessionId': 's1',
          'title': 'Chat',
          'connected': true,
          'items': [],
          'outgoing': [],
          'uploading': false,
          'uploadPaused': true,
          'uploadProgress': 0.4,
          'uploadFileName': 'big.bin',
        },
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(bridge: DshBridge(), state: paused),
      ),
    );
    await tester.pump();
    expect(find.text('上传已暂停，等待重连'), findsOneWidget);
    await tester.tap(find.text('继续'));
    await tester.pump();
    expect(calls.any((call) => call.method == 'resumeUpload'), isTrue);
    await tester.tap(find.text('取消'));
    await tester.pump();
    expect(calls.any((call) => call.method == 'cancelUpload'), isTrue);
  });


  testWidgets('slash input offers host command suggestions', (tester) async {
    messenger.setMockMethodCallHandler(channel, (call) async => {'ok': true});
    final state = DshAppState.fromMap(
      _app(
        commands: [
          {'name': 'plan', 'description': 'Plan the task'},
          {'name': 'feedback', 'description': 'Send feedback'},
        ],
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
    await tester.enterText(find.byType(TextField), '/p');
    await tester.pump();
    expect(find.text('/plan'), findsOneWidget);
    await tester.tap(find.text('/plan'));
    await tester.pump();
    final field = tester.widget<TextField>(find.byType(TextField));
    expect(field.controller?.text, '/plan ');
  });


  testWidgets('slash input offers host skill suggestions', (tester) async {
    messenger.setMockMethodCallHandler(channel, (call) async => {'ok': true});
    final state = DshAppState.fromMap(
      _app(
        skills: [
          {
            'name': 'release-notes',
            'description': 'Write release notes',
            'modelInvocable': true,
          },
        ],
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
    await tester.enterText(find.byType(TextField), '/rel');
    await tester.pump();
    expect(find.text('/release-notes'), findsOneWidget);
    await tester.tap(find.text('/release-notes'));
    await tester.pump();
    final field = tester.widget<TextField>(find.byType(TextField));
    expect(field.controller?.text, '/release-notes ');
  });

  testWidgets('at-sign input offers file reference suggestions', (tester) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap(
      _app(
        fileReferences: [
          {'path': 'src/main.dart', 'kind': 'file'},
        ],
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
    await tester.enterText(find.byType(TextField), '@ma');
    await tester.pump(const Duration(milliseconds: 220));
    final lookup = calls.where((call) => call.method == 'loadFileReferences');
    expect(lookup, isNotEmpty);
    expect(lookup.last.arguments, {'query': 'ma'});
    expect(find.text('@src/main.dart'), findsOneWidget);
    await tester.tap(find.text('@src/main.dart'));
    await tester.pump();
    final field = tester.widget<TextField>(find.byType(TextField));
    expect(field.controller?.text, '@src/main.dart ');
  });


  testWidgets('A19: upload row keeps a fixed height across progress changes', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async => {'ok': true});
    Map<String, dynamic> conversation(double progress) => {
      'sessionId': 's1',
      'title': 'Chat',
      'connected': true,
      'items': [],
      'outgoing': [],
      'uploading': true,
      'uploadProgress': progress,
      'uploadFileName': 'big.bin',
    };
    Future<double> rowHeight(double progress) async {
      final state = DshAppState.fromMap(
        _app(conversation: conversation(progress)),
      );
      await tester.pumpWidget(
        MaterialApp(
          theme: buildDshTheme(),
          home: ConversationScreen(bridge: DshBridge(), state: state),
        ),
      );
      await tester.pump();
      final status = find.textContaining('正在上传附件');
      expect(status, findsOneWidget);
      final row = find.ancestor(of: status, matching: find.byType(Row)).first;
      return tester.getSize(row).height;
    }

    final low = await rowHeight(0.1);
    final high = await rowHeight(0.9);
    expect(low, 20);
    expect(high, low);
  });

  testWidgets('A20/A27/A28: paused upload is inline, readable once and does not block input', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    try {
      messenger.setMockMethodCallHandler(channel, (call) async => {'ok': true});
      final state = DshAppState.fromMap(
        _app(
          conversation: {
            'sessionId': 's1',
            'title': 'Chat',
            'connected': true,
            'items': [],
            'outgoing': [],
            'uploading': false,
            'uploadPaused': true,
            'uploadProgress': 0.4,
            'uploadFileName': 'big.bin',
            'draftFiles': [
              {'receiptId': 'r-0', 'name': 'notes.txt', 'bytes': 2048},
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

      expect(find.text('上传已暂停，等待重连'), findsOneWidget);
      expect(find.byType(SnackBar), findsNothing);
      final pausedSemantics = tester.getSemantics(
        find.bySemanticsLabel('附件上传已暂停，等待重连'),
      );
      expect(
        pausedSemantics.getSemanticsData().label,
        '附件上传已暂停，等待重连',
      );
      final draftSemantics = tester.getSemantics(
        find.bySemanticsLabel('已添加附件 notes.txt · 2 KB'),
      );
      expect(
        draftSemantics.getSemanticsData().label,
        '已添加附件 notes.txt · 2 KB',
      );

      // Weak-network budget pauses transfer without blocking typing or send.
      await tester.enterText(find.byType(TextField), 'still usable');
      await tester.pump();
      final field = tester.widget<TextField>(find.byType(TextField));
      expect(field.controller?.text, 'still usable');
      final send = tester
          .widgetList<IconButton>(find.byType(IconButton))
          .firstWhere((button) => button.tooltip == '发送');
      expect(send.onPressed, isNotNull);
    } finally {
      handle.dispose();
    }
  });

}
