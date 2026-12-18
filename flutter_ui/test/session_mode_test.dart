import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

const List<Map<String, dynamic>> _presets = [
  {
    'id': 'standard',
    'name': '标准模式',
    'description': '处理代码、文件和资料，适合大多数任务。',
    'isDefault': true,
    'available': true,
  },
  {
    'id': 'ptc',
    'name': 'PTC 模式',
    'description': '更适合批量调用工具。',
    'isDefault': false,
    'available': true,
  },
  {
    'id': 'minimal',
    'name': '极简模式',
    'description': '仅保留最基础的能力。',
    'isDefault': false,
    'available': false,
  },
];

Map<String, dynamic> _map({
  String scope = 'admin',
  Map<String, dynamic>? conversation,
  List<Map<String, dynamic>>? presets,
  bool unavailable = false,
  String? presetsError,
}) => {
  'revision': 1,
  'credentials': {
    'baseUrl': 'http://127.0.0.1:3090',
    'instanceId': 'dev4001',
    'instanceName': 'WSL',
    'deviceId': 'd1',
  },
  'myScope': scope,
  'workspaces': [
    {
      'workspaceId': 'w1',
      'title': 'Project',
      'path': '/work/project',
      'sessionIds': ['s1'],
    },
  ],
  'sessions': [
    {
      'sessionId': 's1',
      'title': 'Fix the build',
      'cwd': '/work/project',
      'updatedAt': 0,
    },
  ],
  'agentPresets': presets ?? _presets,
  'agentPresetsUnavailable': unavailable,
  'agentPresetsError': ?presetsError,
  'conversation': ?conversation,
};

Map<String, dynamic> _conversation({
  bool blank = true,
  bool running = false,
  String? agentPreset = 'standard',
  String? modeError,
}) => {
  'sessionId': 's1',
  'title': 'Fix the build',
  'connected': true,
  'running': running,
  'blank': blank,
  'agentPreset': ?agentPreset,
  'modeError': ?modeError,
  'items': <Object>[],
  'outgoing': <Object>[],
  'pending': <Object>[],
  'modelCurrent': {'provider': 'p', 'model': 'm'},
};

Widget _phone(Widget child) => MaterialApp(theme: buildDshTheme(), home: child);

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

  testWidgets('blank home selects a mode and sends it when creating a session', (
    tester,
  ) async {
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(_map()),
        ),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('请选择工作区'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Project'));
    await tester.pumpAndSettle();

    expect(find.text('标准模式'), findsOneWidget);

    await tester.tap(find.text('标准模式'));
    await tester.pumpAndSettle();
    expect(find.text('选择新会话模式'), findsOneWidget);
    // Unavailable presets cannot be chosen.
    final minimal = tester.widget<ListTile>(
      find.ancestor(of: find.text('极简模式'), matching: find.byType(ListTile)),
    );
    expect(minimal.enabled, isFalse);
    expect(minimal.onTap, isNull);

    await tester.tap(find.text('PTC 模式'));
    await tester.pumpAndSettle();
    expect(find.text('PTC 模式'), findsOneWidget);

    await tester.enterText(find.byType(TextField), 'hello mode');
    await tester.tap(find.byTooltip('发送'));
    await tester.pump();

    final create = calls.lastWhere((call) => call.method == 'createSession');
    expect(create.arguments['workspaceId'], 'w1');
    expect(create.arguments['agentPreset'], 'ptc');
  });

  testWidgets('blank open conversation changes mode through the bridge', (
    tester,
  ) async {
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(_map(conversation: _conversation())),
        ),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('标准模式'));
    await tester.pumpAndSettle();
    expect(find.text('选择会话模式'), findsOneWidget);
    await tester.tap(find.text('PTC 模式'));
    await tester.pumpAndSettle();

    final select = calls.lastWhere(
      (call) => call.method == 'selectSessionMode',
    );
    expect(select.arguments, {'agentPreset': 'ptc'});
  });

  testWidgets('a started conversation locks its mode with a notice', (
    tester,
  ) async {
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(
            _map(
              conversation: _conversation(
                blank: false,
                agentPreset: 'ptc',
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('PTC 模式'), findsOneWidget);
    await tester.tap(find.text('PTC 模式'));
    await tester.pumpAndSettle();

    expect(find.text('会话已开始，模式不可更改'), findsOneWidget);
    expect(find.text('选择会话模式'), findsNothing);
    expect(calls.where((call) => call.method == 'selectSessionMode'), isEmpty);
  });

  testWidgets('non-admin devices see the mode but cannot switch it', (
    tester,
  ) async {
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(_map(scope: 'operator')),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('标准模式'), findsOneWidget);
    await tester.tap(find.text('标准模式'));
    await tester.pumpAndSettle();

    expect(find.text('需要管理员设备才能切换会话模式'), findsOneWidget);
    expect(find.text('选择新会话模式'), findsNothing);
  });

  testWidgets('hosts without a preset service hide the selector', (
    tester,
  ) async {
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(
            _map(
              presets: const [],
              unavailable: true,
              conversation: _conversation(agentPreset: null, blank: false),
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('标准模式'), findsNothing);
    expect(find.text('默认模式'), findsNothing);
  });

  testWidgets('mode switch errors appear as a banner', (tester) async {
    await tester.pumpWidget(
      _phone(
        ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(
            _map(
              conversation: _conversation(
                blank: false,
                modeError: '会话已开始，模式不可更改',
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('会话已开始，模式不可更改'), findsOneWidget);
  });
}
