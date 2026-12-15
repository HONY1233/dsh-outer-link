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
  List<Map<String, dynamic>> pluginGroups = const [],
  bool unavailable = false,
  String? error,
}) => {
  'revision': 1,
  'myScope': scope,
  'plugins': plugins,
  'pluginGroups': pluginGroups,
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

  _groupTests(pump, () => calls);
}
Map<String, dynamic> _groupedState({String scope = 'admin', bool withInstalled = true}) => _state(
  scope: scope,
  pluginGroups: [
    {
      'id': 'g_gateway',
      'title': '移动网关',
      'kind': 'gateway',
      'defaultExpanded': true,
      'items': [
        {
          'id': 'entry-gw',
          'title': 'DeepSeek Harness 移动网关',
          'enabled': true,
          'phase': 'active',
          'readOnly': true,
          'protected': true,
        },
      ],
    },
    {
      'id': 'g_core',
      'title': '内置插件',
      'kind': 'official',
      'defaultExpanded': false,
      'items': [
        {
          'id': 'entry-core',
          'title': '核心工具',
          'description': '内置基础工具',
          'enabled': true,
          'phase': 'active',
        },
      ],
    },
    {
      'id': 'g_voice',
      'title': '语音输入',
      'kind': 'official',
      'defaultExpanded': false,
      'bundle': {'enabled': false, 'toggleable': true},
      'items': [
        {
          'id': 'r_voice',
          'title': '语音输入',
          'enabled': false,
          'phase': null,
          'readOnly': true,
        },
      ],
    },
    if (withInstalled)
      {
        'id': 'g_third',
        'title': '我的插件',
        'description': '自己安装的第三方插件',
        'kind': 'installed',
        'defaultExpanded': false,
        'bundle': {'enabled': true, 'toggleable': true},
        'items': [
          {
            'id': 'entry-third',
            'title': '我的插件',
            'enabled': true,
            'phase': 'active',
          },
        ],
      },
  ],
);

void _groupTests(
  Future<void> Function(WidgetTester tester, Map<String, dynamic> map) pump,
  List<MethodCall> Function() getCalls,
) {
  testWidgets('groups official and self-installed plugins with collapsed rows', (
    tester,
  ) async {
    await pump(tester, _groupedState());

    expect(find.text('官方插件'), findsOneWidget);
    expect(find.text('自己安装的插件'), findsOneWidget);
    expect(find.text('DeepSeek Harness 移动网关'), findsOneWidget);
    expect(find.text('内置插件'), findsOneWidget);
    expect(find.text('语音输入'), findsOneWidget);
    expect(find.text('我的插件'), findsOneWidget);
    // Collapsed by default: component rows are not built yet.
    expect(find.text('核心工具'), findsNothing);
    expect(find.text('自己安装的第三方插件'), findsNothing);

    await tester.tap(find.byKey(const ValueKey('plugin-group-toggle:g_core')));
    await tester.pumpAndSettle();
    expect(find.text('核心工具'), findsOneWidget);
    expect(find.text('内置基础工具'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('plugin-group-toggle:g_third')));
    await tester.pumpAndSettle();
    expect(find.text('自己安装的第三方插件'), findsOneWidget);
    expect(find.byKey(const ValueKey('plugin-switch:entry-third')), findsOneWidget);
  });

  testWidgets('bundle switch asks before enabling through the bundle endpoint', (
    tester,
  ) async {
    await pump(tester, _groupedState());

    final voiceSwitch = find.byKey(
      const ValueKey('plugin-group-switch:g_voice'),
    );
    expect(tester.widget<Switch>(voiceSwitch).value, isFalse);

    await tester.tap(voiceSwitch);
    await tester.pumpAndSettle();
    expect(find.text('启用插件包？'), findsOneWidget);
    expect(find.textContaining('语音输入'), findsWidgets);

    await tester.tap(find.text('启用'));
    await tester.pumpAndSettle();

    final toggle = getCalls().lastWhere(
      (call) => call.method == 'setPluginBundleEnabled',
    );
    expect(toggle.arguments, {'id': 'g_voice', 'enabled': true});
  });

  testWidgets('cancelling bundle confirmation leaves the host alone', (
    tester,
  ) async {
    await pump(tester, _groupedState());
    await tester.tap(
      find.byKey(const ValueKey('plugin-group-switch:g_third')),
    );
    await tester.pumpAndSettle();
    expect(find.text('关闭插件包？'), findsOneWidget);
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(
      getCalls().where((call) => call.method == 'setPluginBundleEnabled'),
      isEmpty,
    );
  });

  testWidgets('non-admin cannot toggle bundles or components', (tester) async {
    await pump(tester, _groupedState(scope: 'operator'));
    final switchFinder = find.byKey(
      const ValueKey('plugin-group-switch:g_third'),
    );
    expect(tester.widget<Switch>(switchFinder).onChanged, isNull);
    await tester.tap(find.byKey(const ValueKey('plugin-group-toggle:g_core')));
    await tester.pumpAndSettle();
    expect(
      tester
          .widget<Switch>(find.byKey(const ValueKey('plugin-switch:entry-core')))
          .onChanged,
      isNull,
    );
  });

  testWidgets('no installed plugins shows an empty state', (tester) async {
    await pump(tester, _groupedState(withInstalled: false));
    expect(find.text('还没有自己安装的插件'), findsOneWidget);
  });
}
