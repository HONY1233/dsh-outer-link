import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/plugins_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _state({
  String scope = 'admin',
  List<Map<String, dynamic>> plugins = const [],
  bool unavailable = false,
  String? error,
}) => {
  'revision': 1,
  'myScope': scope,
  'plugins': plugins,
  'pluginsUnavailable': unavailable,
  'pluginsError': ?error,
};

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

  Future<void> pump(WidgetTester tester, Map<String, dynamic> map) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: PluginsScreen(bridge: DshBridge(), state: DshAppState.fromMap(map)),
      ),
    );
    await tester.pump();
  }

  testWidgets('lists plugin titles and states, then asks before toggling', (
    tester,
  ) async {
    await pump(tester, _state(plugins: [
      {
        'id': 'browser',
        'title': '浏览器',
        'description': '打开网页并读取内容。',
        'enabled': true,
        'phase': 'active',
      },
      {
        'id': 'automation',
        'title': '自动化任务',
        'enabled': false,
        'phase': 'pending',
        'readOnly': true,
      },
    ]));

    expect(calls.map((call) => call.method), contains('loadPlugins'));
    expect(find.text('浏览器'), findsOneWidget);
    expect(find.text('运行中'), findsOneWidget);
    expect(find.text('等待加载'), findsOneWidget);
    expect(find.text('电脑端管理'), findsOneWidget);

    final switches = tester.widgetList<Switch>(find.byType(Switch)).toList();
    expect(switches.first.value, isTrue);
    expect(switches.last.onChanged, isNull);

    await tester.tap(find.byType(Switch).first);
    await tester.pumpAndSettle();
    expect(find.text('关闭插件？'), findsOneWidget);

    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();

    final toggle = calls.lastWhere(
      (call) => call.method == 'setPluginEnabled',
    );
    expect(toggle.arguments, {'id': 'browser', 'enabled': false});
  });

  testWidgets('the protected connection plugin stays locked', (tester) async {
    await pump(tester, _state(plugins: [
      {
        'id': 'entry-gw',
        'title': 'DeepSeek Harness 移动网关',
        'description': '把手机接上这台电脑的 DeepSeek Harness：配对、会话、插件内容与文件。',
        'enabled': true,
        'phase': 'active',
        'readOnly': true,
        'protected': true,
      },
      {
        'id': 'browser',
        'title': '浏览器',
        'enabled': true,
        'phase': 'active',
      },
    ]));

    expect(find.text('DeepSeek Harness 移动网关'), findsOneWidget);
    expect(find.text('连接依赖 · 不可关闭'), findsOneWidget);
    expect(find.text('电脑端管理'), findsNothing);
    final switches = tester.widgetList<Switch>(find.byType(Switch)).toList();
    expect(switches.first.onChanged, isNull);
    expect(switches.last.onChanged, isNotNull);
    expect(
      calls.where((call) => call.method == 'setPluginEnabled'),
      isEmpty,
    );
  });

  testWidgets('cancelling the confirmation leaves the host alone', (
    tester,
  ) async {
    await pump(tester, _state(plugins: [
      {'id': 'browser', 'title': '浏览器', 'enabled': false},
    ]));

    await tester.tap(find.byType(Switch));
    await tester.pumpAndSettle();
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();

    expect(
      calls.where((call) => call.method == 'setPluginEnabled'),
      isEmpty,
    );
  });

  testWidgets('non-admin devices can look but not toggle', (tester) async {
    await pump(tester, _state(scope: 'operator', plugins: [
      {'id': 'browser', 'title': '浏览器', 'enabled': true},
    ]));

    expect(find.text('当前设备只能查看插件；开关需要管理员设备。'), findsOneWidget);
    expect(tester.widget<Switch>(find.byType(Switch)).onChanged, isNull);
  });

  testWidgets('an older host shows the unsupported notice', (tester) async {
    await pump(tester, _state(unavailable: true));

    expect(find.text('当前宿主不支持插件清单'), findsOneWidget);
    expect(find.byType(Switch), findsNothing);
  });

  testWidgets('a load error offers a retry', (tester) async {
    await pump(tester, _state(error: '插件清单加载失败'));

    expect(find.text('插件清单加载失败'), findsOneWidget);
    await tester.tap(find.text('重试'));
    await tester.pump();
    expect(
      calls.where((call) => call.method == 'loadPlugins').length,
      greaterThan(1),
    );
  });
}
