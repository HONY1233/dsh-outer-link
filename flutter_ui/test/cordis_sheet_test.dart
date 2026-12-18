import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/cordis_sheet.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

DshAppState _state({
  List<Map<String, dynamic>> providers = const [],
  Map<String, dynamic>? result,
  String? directoryError,
  String? queryError,
}) => DshAppState.fromMap({
  'revision': 1,
  'credentials': {
    'baseUrl': 'http://127.0.0.1:3090',
    'instanceId': 'dev4001',
    'deviceId': 'd1',
  },
  'myScope': 'viewer',
  'conversation': {'sessionId': 's1'},
  'cordisProviders': providers,
  'cordisResult': ?result,
  'cordisDirectoryError': directoryError,
  'cordisQueryError': queryError,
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

  final providers = [
    {
      'platform': 'host',
      'id': 'Runtime',
      'description': 'Running version',
      'methods': [
        {
          'name': 'getVersion',
          'description': 'Return the exact version',
          'inputSchema': {'type': 'object'},
          'outputSchema': {'type': 'object'},
        },
      ],
    },
    {
      'platform': 'client',
      'id': 'Page',
      'description': 'Connected page state',
      'methods': [
        {
          'name': 'listPageSlots',
          'description': 'List slots',
          'inputSchema': {'type': 'object'},
          'outputSchema': {'type': 'object'},
        },
      ],
    },
  ];

  testWidgets('Cordis sheet lists providers, picks a method and submits input', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1080, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final bridge = DshBridge();
    await tester.pumpWidget(
      _phone(
        CordisSheet(
          bridge: bridge,
          initial: _state(providers: providers),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('Cordis 运行时'), findsOneWidget);
    expect(find.text('Host · Runtime'), findsOneWidget);
    expect(find.text('Client · Page'), findsOneWidget);
    expect(
      calls.any((call) => call.method == 'loadCordisDirectory'),
      isTrue,
    );

    await tester.tap(find.text('getVersion'));
    await tester.pump();
    final fields = find.byType(TextField);
    expect(fields, findsNWidgets(3));
    await tester.enterText(fields.at(2), '{"verbose":true}');
    await tester.tap(find.text('查询'));
    await tester.pump();

    final call = calls.firstWhere((item) => item.method == 'cordisQuery');
    expect(call.arguments, {
      'sessionId': 's1',
      'platform': 'host',
      'provider': 'Runtime',
      'method': 'getVersion',
      'inputJson': '{"verbose":true}',
    });
  });

  testWidgets('Cordis sheet renders result JSON, clear and explicit errors', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1080, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final bridge = DshBridge();
    await tester.pumpWidget(
      _phone(
        CordisSheet(
          bridge: bridge,
          initial: _state(
            providers: providers,
            result: {
              'platform': 'host',
              'provider': 'Runtime',
              'method': 'getVersion',
              'data': {'version': '0.5.183', 'ok': true},
            },
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('查询结果'), findsOneWidget);
    expect(find.text('host / Runtime.getVersion'), findsOneWidget);
    expect(find.textContaining('0.5.183'), findsOneWidget);

    await tester.tap(find.text('清空结果'));
    await tester.pump();
    expect(
      calls.any((call) => call.method == 'clearCordisResult'),
      isTrue,
    );

    await tester.pumpWidget(
      _phone(
        CordisSheet(
          key: const ValueKey('errors'),
          bridge: bridge,
          initial: _state(
            directoryError: '宿主没有提供 Cordis 运行时检查服务',
            queryError: '会话当前不在运行，不能查询 Cordis 运行时',
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.text('宿主没有提供 Cordis 运行时检查服务'), findsOneWidget);
    expect(find.text('会话当前不在运行，不能查询 Cordis 运行时'), findsOneWidget);
  });
}
