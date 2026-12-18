import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/lsp_sheet.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

DshAppState _state({
  Map<String, dynamic>? result,
  String? error,
}) => DshAppState.fromMap({
  'revision': 1,
  'credentials': {
    'baseUrl': 'http://127.0.0.1:3090',
    'instanceId': 'dev4001',
    'deviceId': 'd1',
  },
  'myScope': 'viewer',
  'lspError': error,
  'lspResult': ?result,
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

  testWidgets('LSP sheet forwards one-based coordinates and operation', (
    tester,
  ) async {
    final bridge = DshBridge();
    await tester.pumpWidget(
      _phone(
        LspSheet(
          bridge: bridge,
          initial: _state(),
          defaultWorkspaceRoot: '/work',
        ),
      ),
    );
    await tester.pump();

    expect(find.text('LSP 查询'), findsOneWidget);
    expect(find.text('工作区根目录'), findsOneWidget);
    final fields = find.byType(TextField);
    expect(fields, findsNWidgets(4));

    await tester.tap(find.text('查找引用'));
    await tester.pump();
    await tester.enterText(fields.at(1), 'src/a.ts');
    await tester.enterText(fields.at(2), '2');
    await tester.enterText(fields.at(3), '5');
    await tester.tap(find.text('查询'));
    await tester.pump();

    final call = calls.firstWhere((item) => item.method == 'lspQuery');
    expect(call.arguments['operation'], 'findReferences');
    expect(call.arguments['filePath'], 'src/a.ts');
    expect(call.arguments['workspaceRoot'], '/work');
    expect(call.arguments['line'], 2);
    expect(call.arguments['character'], 5);
  });

  testWidgets('LSP sheet renders locations and hover read-only', (
    tester,
  ) async {
    final bridge = DshBridge();
    await tester.pumpWidget(
      _phone(
        LspSheet(
          bridge: bridge,
          initial: _state(
            result: {
              'operation': 'goToDefinition',
              'kind': 'locations',
              'resolvedWorkspaceUri': 'file:///work',
              'locations': [
                {
                  'uri': 'file:///work/src/a.ts',
                  'displayPath': 'src/a.ts',
                  'range': {
                    'start': {'line': 0, 'character': 1},
                    'end': {'line': 0, 'character': 5},
                  },
                },
              ],
            },
          ),
          defaultWorkspaceRoot: '/work',
        ),
      ),
    );
    await tester.pump();

    expect(find.text('查询结果'), findsOneWidget);
    expect(find.text('src/a.ts'), findsOneWidget);
    expect(find.textContaining('L1:2'), findsOneWidget);
    expect(find.textContaining('工作区 URI：file:///work'), findsOneWidget);

    await tester.pumpWidget(
      _phone(
        LspSheet(
          key: const ValueKey('hover-sheet'),
          bridge: bridge,
          initial: _state(
            result: {
              'operation': 'hover',
              'kind': 'hover',
              'hover': {'contents': 'const value: number'},
            },
          ),
          defaultWorkspaceRoot: '/work',
        ),
      ),
    );
    await tester.pump();
    expect(find.text('const value: number'), findsOneWidget);

    await tester.tap(find.text('清空结果'));
    await tester.pump();
    expect(
      calls.any((call) => call.method == 'clearLspResult'),
      isTrue,
    );
  });

  testWidgets('LSP sheet shows explicit errors', (tester) async {
    await tester.pumpWidget(
      _phone(
        LspSheet(
          bridge: DshBridge(),
          initial: _state(error: '宿主没有提供 LSP 服务'),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('宿主没有提供 LSP 服务'), findsOneWidget);
  });
}
