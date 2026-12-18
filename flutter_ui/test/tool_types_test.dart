import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:dsh_flutter_ui/widgets.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

DshAppState _toolState(Map<String, dynamic> tool) => DshAppState.fromMap({
  'revision': 1,
  'conversation': {
    'sessionId': 's1',
    'title': 'tools',
    'items': [tool],
    'outgoing': <Object>[],
    'pending': <Object>[],
    'connected': true,
  },
});

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  setUp(() {
    messenger.setMockMethodCallHandler(channel, (call) async => {'ok': true});
  });

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  Future<void> pumpTool(WidgetTester tester, Map<String, dynamic> tool) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(bridge: DshBridge(), state: _toolState(tool)),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text(tool['title'] as String).first);
    await tester.pumpAndSettle();
  }

  testWidgets('terminal shows a command prefix and highlights failures', (
    tester,
  ) async {
    await pumpTool(tester, {
      'kind': 'tool',
      'callId': 'c1',
      'name': 'bash',
      'title': 'cat missing.txt',
      'status': 'failed',
      'output': 'ok\nError: no such file',
      'time': 0,
      'seq': 1,
      'meta': {'kind': 'terminal', 'exitCode': 1},
    });

    expect(find.text(r'$ cat missing.txt'), findsOneWidget);
    final selectable = tester.widget<SelectableText>(
      find.byType(SelectableText).last,
    );
    final text = selectable.textSpan!.toPlainText();
    expect(text, contains('Error: no such file'));
  });

  testWidgets('diff colors added and removed lines', (tester) async {
    await pumpTool(tester, {
      'kind': 'tool',
      'callId': 'c1',
      'name': 'edit',
      'title': 'edit a.txt',
      'status': 'done',
      'output': '@@ -1 +1 @@\n-old\n+new',
      'time': 0,
      'seq': 1,
      'meta': {'kind': 'diff', 'path': 'a.txt', 'additions': 1, 'deletions': 1},
    });

    final selectable = tester.widget<SelectableText>(
      find.byType(SelectableText).first,
    );
    final text = selectable.textSpan!.toPlainText();
    expect(text, contains('-old'));
    expect(text, contains('+new'));
  });

  testWidgets('search highlights path:line hits and caps at 20', (
    tester,
  ) async {
    await pumpTool(tester, {
      'kind': 'tool',
      'callId': 'c1',
      'name': 'grep',
      'title': 'grep foo',
      'status': 'done',
      'output': List.generate(25, (i) => 'lib/file$i.dart:$i:foo').join('\n'),
      'time': 0,
      'seq': 1,
      'meta': {'kind': 'search'},
    });

    final selectable = tester.widget<SelectableText>(
      find.byType(SelectableText).first,
    );
    final text = selectable.textSpan!.toPlainText();
    expect(text, contains('lib/file0.dart:0'));
    expect(text, isNot(contains('lib/file20.dart:20')));
    expect(find.text('只显示前 20 条命中'), findsOneWidget);
  });

  testWidgets('web shows the domain and summary', (tester) async {
    await pumpTool(tester, {
      'kind': 'tool',
      'callId': 'c1',
      'name': 'fetch',
      'title': 'Read the docs',
      'summary': 'A short page summary',
      'status': 'done',
      'output': 'https://example.com/docs\nA short page summary',
      'time': 0,
      'seq': 1,
      'meta': {'kind': 'web'},
    });

    expect(find.text('example.com'), findsOneWidget);
    expect(find.text('A short page summary'), findsWidgets);
  });

  testWidgets('image shows a placeholder instead of loading the URL', (
    tester,
  ) async {
    await pumpTool(tester, {
      'kind': 'tool',
      'callId': 'c1',
      'name': 'screenshot',
      'title': 'shot.png',
      'status': 'done',
      'output': 'https://example.com/shot.png',
      'time': 0,
      'seq': 1,
      'meta': {'kind': 'image', 'path': '/tmp/shot.png'},
    });

    expect(find.text('设备端不加载远程图片'), findsOneWidget);
    expect(find.text('/tmp/shot.png'), findsWidgets);
  });

  testWidgets('read_image tool result shows and loads its image attachment', (
    tester,
  ) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    await pumpTool(tester, {
      'kind': 'tool',
      'callId': 'c1',
      'name': 'read_image',
      'title': 'Read image',
      'status': 'ok',
      'output': 'Read image shot.png',
      'time': 0,
      'seq': 1,
      'meta': {'kind': 'read', 'path': '/work/shot.png'},
      'attachments': [
        {
          'type': 'image',
          'attachmentId': 'a-9',
          'mediaType': 'image/png',
          'bytes': 68,
          'width': 1,
          'height': 1,
          'name': 'shot.png',
        },
      ],
    });

    expect(find.text('shot.png'), findsOneWidget);
    await tester.tap(find.text('shot.png'));
    await tester.pump();
    final load = calls.firstWhere(
      (call) => call.method == 'loadAttachment',
    );
    expect(load.arguments['attachmentId'], 'a-9');
    expect(load.arguments['mediaType'], 'image/png');
    expect(load.arguments['name'], 'shot.png');
  });

  testWidgets('assistant text, tool and context share one turn rail', (
    tester,
  ) async {
    final state = DshAppState.fromMap({
      'revision': 1,
      'conversation': {
        'sessionId': 's1',
        'title': 'turn',
        'items': [
          {
            'kind': 'message',
            'role': 'assistant',
            'text': 'Working on it.',
            'time': 0,
            'seq': 1,
          },
          {
            'kind': 'tool',
            'callId': 'c1',
            'name': 'bash',
            'title': 'echo hi',
            'status': 'done',
            'output': 'hi',
            'time': 0,
            'seq': 2,
          },
          {
            'kind': 'context',
            'sourceKind': 'system',
            'text': 'extra context',
            'time': 0,
            'seq': 3,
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
        home: ConversationScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(DshTurn), findsOneWidget);
    expect(find.text('Working on it.'), findsOneWidget);
    expect(find.text('echo hi'), findsOneWidget);
    expect(find.textContaining('上下文'), findsOneWidget);
  });
}
