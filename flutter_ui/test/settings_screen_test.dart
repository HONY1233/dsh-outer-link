import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/settings_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

DshAppState _state() => DshAppState.fromMap({
  'revision': 1,
  'credentials': {
    'baseUrl': 'http://127.0.0.1:3090',
    'instanceId': 'dev4001',
    'instanceName': 'WSL',
    'deviceId': 'd1',
  },
  'myScope': 'admin',
  'devices': [
    {
      'deviceId': 'd1',
      'name': 'This phone',
      'scope': 'operator',
      'lastSeenAt': 0,
      'current': true,
    },
    {
      'deviceId': 'd2',
      'name': 'Tablet',
      'scope': 'operator',
      'lastSeenAt': 0,
      'current': false,
    },
  ],
});

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  const stateChannel = EventChannel('dev.dsh.mobile/state');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
    messenger.setMockStreamHandler(stateChannel, null);
  });

  testWidgets('admin can change another device scope', (tester) async {
    MethodCall? scoped;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'setScope') scoped = call;
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: _state()),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('已配对设备'));
    await tester.pumpAndSettle();

    // Only the non-current device exposes the scope action; it may start
    // below the lazy list's build window.
    await tester.scrollUntilVisible(find.text('权限'), 200);
    await tester.pumpAndSettle();
    expect(find.text('权限'), findsOneWidget);
    await tester.tap(find.text('权限'));
    await tester.pumpAndSettle();

    expect(find.textContaining('Tablet'), findsWidgets);
    await tester.tap(find.text('只读'));
    await tester.pumpAndSettle();

    expect(scoped?.method, 'setScope');
    expect(scoped?.arguments['deviceId'], 'd2');
    expect(scoped?.arguments['scope'], 'viewer');
  });

  testWidgets('operator does not see scope actions', (tester) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'ok': true};
    });

    final operatorState = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'operator',
      'devices': [
        {
          'deviceId': 'd2',
          'name': 'Tablet',
          'scope': 'operator',
          'lastSeenAt': 0,
          'current': false,
        },
      ],
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: operatorState),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('已配对设备'));
    await tester.pumpAndSettle();

    expect(find.text('权限'), findsNothing);
  });

  testWidgets('switching a transport sends the selected URL', (tester) async {
    MethodCall? selected;
    MethodCall? probed;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'selectTransport') selected = call;
      if (call.method == 'probeTransports') probed = call;
      return {'ok': true};
    });

    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'operator',
      'transports': [
        {
          'url': 'http://127.0.0.1:3090',
          'current': true,
          'reachable': true,
          'latencyMs': 12,
        },
        {
          'url': 'http://100.64.0.5:3090',
          'current': false,
          'reachable': false,
          'error': '连不上',
        },
      ],
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(find.text('http://100.64.0.5:3090'), 200);
    await tester.pumpAndSettle();
    expect(find.text('当前 · 可达 · 12ms'), findsOneWidget);
    expect(find.text('不可达 · 连不上'), findsOneWidget);

    await tester.tap(find.text('http://100.64.0.5:3090'));
    await tester.pump();

    expect(selected?.method, 'selectTransport');
    expect(selected?.arguments['url'], 'http://100.64.0.5:3090');

    await tester.tap(find.text('探测'));
    await tester.pump();

    expect(probed?.method, 'probeTransports');
  });

  testWidgets('connection card explains why the route is offline', (
    tester,
  ) async {
    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'operator',
      'connection': {
        'mode': 'offline',
        'label': '未连接',
        'signal': 0,
        'connected': false,
      },
      'transports': [
        {
          'url': 'http://127.0.0.1:3090',
          'current': true,
          'reachable': false,
          'error': '设备已被撤销，请重新配对',
        },
      ],
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();

    expect(find.text('未连接 · 设备已被撤销，请重新配对'), findsOneWidget);
  });

  testWidgets('add transport dialog submits the typed URL', (tester) async {
    MethodCall? added;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'addLine') added = call;
      return {'ok': true};
    });

    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'transports': [
        {'url': 'http://127.0.0.1:3090', 'current': true},
      ],
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('添加线路'));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byType(TextField).first,
      'http://127.0.0.1:3091',
    );
    await tester.enterText(find.byType(TextField).last, '备用');
    await tester.tap(find.text('添加'));
    // Regression: disposing the controller with the dialog used to throw
    // "_dependents.isEmpty is not true" during the exit transition.
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(added?.method, 'addLine');
    expect(added?.arguments['url'], 'http://127.0.0.1:3091');
    expect(added?.arguments['name'], '备用');
    expect(added?.arguments['transport'], 'http');
  });

  testWidgets('settings rebuilds on state events while pushed', (tester) async {
    MockStreamHandlerEventSink? sink;
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(
        onListen: (_, events) {
          sink = events;
        },
      ),
    );
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: _state()),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();

    sink!.success({
      'type': 'state',
      'revision': 2,
      'state': {
        'revision': 2,
        'credentials': {
          'baseUrl': 'http://127.0.0.1:3090',
          'instanceId': 'dev4001',
          'deviceId': 'd1',
        },
        'transports': [
          {
            'url': 'http://127.0.0.1:3090',
            'current': true,
            'reachable': true,
            'latencyMs': 7,
          },
        ],
      },
    });
    // The event travels through the platform message queue.
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('当前 · 可达 · 7ms'), 200);
    expect(find.text('当前 · 可达 · 7ms'), findsOneWidget);
  });

  testWidgets('smart connection switch forwards the new value', (tester) async {
    MethodCall? seen;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'setSmartConnection') seen = call;
      return {'ok': true};
    });

    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'transports': [
        {'url': 'http://127.0.0.1:3090', 'current': true},
      ],
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();

    final autoSwitch = find.byType(Switch).last;
    await tester.ensureVisible(autoSwitch);
    await tester.pumpAndSettle();
    expect(tester.widget<Switch>(autoSwitch).value, isTrue);
    await tester.tap(autoSwitch);
    await tester.pump();

    expect(seen?.method, 'setSmartConnection');
    expect(seen?.arguments['enabled'], false);
  });

  testWidgets('transport priority arrows move the fallback order', (
    tester,
  ) async {
    MethodCall? moved;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'moveTransport') moved = call;
      return {'ok': true};
    });

    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'transports': [
        {'url': 'http://127.0.0.1:3090', 'current': true},
        {'url': 'http://100.64.0.5:3090', 'current': false},
        {'url': 'https://dsh.example.com', 'current': false},
      ],
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();

    await tester.drag(find.byType(ListView), const Offset(0, -500));
    await tester.pumpAndSettle();
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byIcon(Icons.arrow_downward).first);
    await tester.pumpAndSettle();
    // The first fallback can move down; the second can move up.
    await tester.tap(find.byIcon(Icons.arrow_downward).first);
    await tester.pump();

    expect(moved?.method, 'moveTransport');
    expect(moved?.arguments['url'], 'http://100.64.0.5:3090');
    expect(moved?.arguments['offset'], 1);
  });

  testWidgets('renaming a device sends the trimmed name', (tester) async {
    MethodCall? renamed;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'renameDevice') renamed = call;
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: _state()),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('已配对设备'));
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(find.text('This phone'), 200);
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.edit_outlined).first);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '  My Phone  ');
    await tester.tap(find.text('保存'));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(renamed?.method, 'renameDevice');
    expect(renamed?.arguments['deviceId'], 'd1');
    expect(renamed?.arguments['name'], 'My Phone');
  });
  testWidgets('p2p section shows latency and triggers a probe', (tester) async {
    MethodCall? probed;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'probeP2p') probed = call;
      return {'ok': true};
    });

    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3091',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'p2p': {
        'probing': false,
        'connected': true,
        'latencyMs': 9,
        'channel': 'dsh',
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('高级诊断'), 200);
    await tester.pumpAndSettle();
    await tester.tap(find.text('高级诊断'));
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(find.text('重测通道'), 120);
    await tester.pumpAndSettle();
    expect(find.text('已连接 · dsh · 9ms'), findsOneWidget);
    await tester.tap(find.text('重测通道'));
    await tester.pump();

    expect(probed?.method, 'probeP2p');
  });
  testWidgets('tunnel section shows HTTP/SSE results and probes', (
    tester,
  ) async {
    MethodCall? tunneled;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'testP2pTunnel') tunneled = call;
      return {'ok': true};
    });

    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3091',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'p2pTunnel': {'healthMs': 14, 'sessions': 6, 'sseFrames': 1},
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('高级诊断'), 200);
    await tester.pumpAndSettle();
    await tester.tap(find.text('高级诊断'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('测试隧道'), 200);
    await tester.pumpAndSettle();

    expect(find.text('隧道正常 · HTTP 14ms · 会话 6 · SSE 1 帧'), findsOneWidget);
    await tester.tap(find.text('测试隧道'));
    await tester.pump();

    expect(tunneled?.method, 'testP2pTunnel');
  });
  testWidgets('smart connection status and diagnostics render', (tester) async {
    MethodCall? toggled;
    MethodCall? rehandshook;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'setSmartConnection') toggled = call;
      if (call.method == 'rehandshake') rehandshook = call;
      return {'ok': true};
    });

    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3091',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
        'autoTransport': false,
        'tunnelEnabled': false,
      },
      'features': ['connectionSummary', 'rehandshake'],
      'p2pSupported': true,
      'connection': {
        'mode': 'p2p',
        'label': 'P2P 直连',
        'signal': 4,
        'latencyMs': 22,
        'connected': true,
        'phase': 'connected',
        'peerState': 'valid',
        'cursorState': 'fresh',
        'channel': 'p2p',
        'linkState': 'up',
        'streamState': 'live',
        'pendingApprovals': 2,
        'pendingReplayed': true,
        'rehandshakeCount': 1,
        'retryTierMs': 2000,
        'contract': '2026-12-01',
        'generation': 'gen_1',
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();

    expect(find.text('智能连接'), findsOneWidget);
    expect(find.text('稳定性诊断'), findsOneWidget);
    expect(find.text('基线代次'), findsOneWidget);
    expect(find.text('gen_1'), findsOneWidget);
    expect(find.text('2 · 已回放'), findsOneWidget);

    final smartSwitch = find.byType(Switch).first;
    await tester.ensureVisible(smartSwitch);
    await tester.pumpAndSettle();
    expect(tester.widget<Switch>(smartSwitch).value, isFalse);
    await tester.tap(smartSwitch);
    await tester.pump();

    expect(toggled?.method, 'setSmartConnection');
    expect(toggled?.arguments['enabled'], true);

    await tester.scrollUntilVisible(find.text('重新握手'), 200);
    await tester.pumpAndSettle();
    await tester.tap(find.text('重新握手'));
    await tester.pump();
    expect(rehandshook?.method, 'rehandshake');
  });

  testWidgets('about exports local sessions only from an explicit path', (
    tester,
  ) async {
    MethodCall? exported;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'exportLocalSessions') {
        exported = call;
        return {'ok': true, 'saved': 'dsh-local-sessions.json', 'sessions': 2};
      }
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: _state()),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('关于'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('导出本地会话'), 300);
    await tester.pumpAndSettle();
    await tester.tap(find.text('导出本地会话'));
    await tester.pumpAndSettle();
    expect(find.text('导出本地会话'), findsWidgets);
    await tester.enterText(
      find.byType(TextField),
      '/home/example/explicit-sessions',
    );
    await tester.tap(find.text('选择保存位置'));
    await tester.pumpAndSettle();

    expect(exported?.method, 'exportLocalSessions');
    expect(
      exported?.arguments['sessionRoot'],
      '/home/example/explicit-sessions',
    );
    expect(find.textContaining('已导出本地会话到 dsh-local-sessions.json'), findsOneWidget);
  });

  testWidgets('connection diagnostics can be saved as a redacted package', (
    tester,
  ) async {
    MethodCall? saved;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'saveDiagnosticPackage') {
        saved = call;
        return {'ok': true, 'saved': 'dsh-diagnostics.json'};
      }
      return {'ok': true};
    });
    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3091',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'features': ['connectionSummary'],
      'connection': {
        'mode': 'p2p',
        'label': 'P2P 直连',
        'connected': true,
        'phase': 'connected',
        'contract': '2026-12-01',
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('保存诊断包'), 200);
    await tester.pumpAndSettle();
    await tester.tap(find.text('保存诊断包'));
    await tester.pumpAndSettle();

    expect(saved?.method, 'saveDiagnosticPackage');
    final content = saved?.arguments['content'] as String;
    expect(content, contains('"contract":"2026-12-01"'));
    expect(find.textContaining('已保存诊断包到 dsh-diagnostics.json'), findsOneWidget);
  });

  testWidgets('about shows the host version and bundled license', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'legalDoc') {
        expect(call.arguments['name'], 'LICENSE');
        return 'AGPL-3.0-only test license';
      }
      return {'ok': true};
    });
    dshAppVersion.value = '0.1.0 (1)';
    addTearDown(() => dshAppVersion.value = '');

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: _state()),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('关于'));
    await tester.pumpAndSettle();
    expect(find.text('0.1.0 (1)'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('开源许可证'), 300);
    await tester.pump();
    await tester.tap(find.text('开源许可证'));
    await tester.pumpAndSettle();

    expect(find.textContaining('AGPL-3.0-only test license'), findsOneWidget);
  });

  testWidgets('settings root converges routes into one connection entry', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'ok': true};
    });

    final map = <String, dynamic>{
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'instanceName': 'WSL',
        'deviceId': 'd1',
      },
      'myScope': 'admin',
      'features': ['connectionSummary', 'rehandshake'],
      'connection': {
        'mode': 'p2p',
        'label': 'P2P 直连',
        'signal': 4,
        'latencyMs': 22,
        'connected': true,
        'phase': 'connected',
        'peerState': 'valid',
        'linkState': 'up',
        'streamState': 'live',
      },
      'transports': [
        {
          'url': 'http://127.0.0.1:3090',
          'current': true,
          'reachable': true,
          'latencyMs': 11,
        },
      ],
    };

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(map),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('连接与线路'), findsOneWidget);
    expect(find.text('P2P 直连 · 22ms'), findsOneWidget);
    expect(find.text('外观'), findsOneWidget);
    expect(find.text('已配对设备'), findsOneWidget);
    expect(find.text('关于'), findsOneWidget);
    // Route cards and switches live in the subpage, keeping the root tidy.
    expect(find.text('自动选择线路'), findsNothing);
    expect(find.text('玻璃强度'), findsNothing);

    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();
    expect(find.text('当前连接'), findsOneWidget);
    expect(find.text('智能连接'), findsOneWidget);
    expect(find.text('稳定性诊断'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('高级诊断'), 200);
    await tester.pumpAndSettle();
    await tester.tap(find.text('高级诊断'));
    await tester.pumpAndSettle();
    expect(find.text('测试隧道'), findsOneWidget);
  });
  testWidgets('surface and privileged diagnostics render read-only states', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async => {'ok': true});
    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'operator',
      'surfaceStates': {
        'commands': 'available',
        'askUser': 'locked',
        'nativeNotifications': 'absent',
      },
      'privilegedStates': {
        'readonly': {'llm.listProviders': 'available'},
        'interactive': {'host.pickDirectory': 'locked'},
      },
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('功能入口与特权（只读）'), 200);
    await tester.tap(find.text('功能入口与特权（只读）'));
    await tester.pumpAndSettle();
    expect(find.text('斜杠命令'), findsOneWidget);
    expect(find.text('提问'), findsOneWidget);
    expect(find.text('可用'), findsNWidgets(2));
    expect(find.text('锁定'), findsNWidgets(2));
    expect(find.text('不可用'), findsWidgets);
    expect(find.text('llm.listProviders'), findsOneWidget);
    expect(find.text('host.pickDirectory'), findsOneWidget);
  });

  testWidgets('absent iepose-mesh entry explains client requirement', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async => {'ok': true});
    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'operator',
      'transports': [
        {
          'url': 'http://127.0.0.1:3090',
          'current': true,
          'reachable': true,
          'latencyMs': 11,
          'source': 'host',
          'readOnly': true,
          'channel': 'lan',
        },
      ],
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('节点小宝组网'), 200);
    expect(find.textContaining('未检测到 100.x 线路'), findsOneWidget);
    await tester.tap(find.text('节点小宝组网'));
    await tester.pumpAndSettle();
    expect(find.text('节点小宝组网未检测到入口'), findsOneWidget);
    expect(find.textContaining('不放宽可信 Host'), findsOneWidget);
  });

  testWidgets('locked external channel shows explanation without changing phase', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'ok': true};
    });
    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'operator',
      'connection': {
        'mode': 'loopback',
        'label': '本机转发',
        'signal': 3,
        'latencyMs': 11,
        'connected': true,
        'phase': 'connected',
        'peerState': 'valid',
        'linkState': 'up',
        'streamState': 'live',
      },
      'transports': [
        {
          'url': 'http://127.0.0.1:3090',
          'current': true,
          'reachable': true,
          'latencyMs': 11,
        },
        {
          'url': 'https://zero.example',
          'current': false,
          'reachable': null,
          'name': 'ZeroNews',
          'source': 'host',
          'readOnly': true,
          'channel': 'zeronews',
          'locked': true,
          'reason': 'quota-exhausted',
        },
      ],
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();
    expect(find.textContaining('已锁定 · quota-exhausted'), findsOneWidget);
    expect(state.connection.phase, 'connected');
    expect(state.connection.connected, isTrue);
  });


  testWidgets('privileged provider read is explicit and rendered', (
    tester,
  ) async {
    MethodCall? loaded;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'loadPrivilegedProviders') loaded = call;
      return {'ok': true};
    });
    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'viewer',
      'privilegedStates': {
        'readonly': {'llm.listProviders': 'available'},
      },
      'privilegedProviders': [
        {'id': 'deepseek', 'name': 'DeepSeek'},
      ],
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('功能入口与特权（只读）'), 200);
    await tester.tap(find.text('功能入口与特权（只读）'));
    await tester.pumpAndSettle();
    expect(find.text('宿主提供方（只读）'), findsOneWidget);
    expect(find.text('DeepSeek'), findsOneWidget);
    expect(find.text('deepseek'), findsOneWidget);
    await tester.ensureVisible(find.text('读取提供方列表'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('读取提供方列表'));
    await tester.pump();
    expect(loaded?.method, 'loadPrivilegedProviders');
  });

  testWidgets('settings exposes workspace, permission, and model subpages', (
    tester,
  ) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'admin',
      'conversation': {
        'sessionId': 's1',
        'title': 'demo',
        'items': <Object>[],
        'outgoing': <Object>[],
        'pending': <Object>[],
        'connected': true,
      },
      'permissionPresets': [
        {'value': 'workspace-write', 'name': 'Workspace Write'},
        {'value': 'danger-full-access', 'name': 'Full access'},
      ],
      'permissionPresetsAvailable': true,
      'permissionPresetDefault': 'workspace-write',
      'permissionPresetsCurrent': 'workspace-write',
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.scrollUntilVisible(find.text('权限预设'), 200);
    expect(find.text('工作区与文件'), findsOneWidget);
    expect(find.text('模型与推理'), findsOneWidget);

    await tester.tap(find.text('权限预设'));
    await tester.pumpAndSettle();
    expect(find.textContaining('切换仅对当前会话生效'), findsOneWidget);
    await tester.tap(find.text('Full access'));
    await tester.pumpAndSettle();
    expect(find.text('切换到完全访问？'), findsOneWidget);
    await tester.tap(find.text('确认切换'));
    await tester.pumpAndSettle();
    final set = calls.lastWhere((call) => call.method == 'setPermissionPreset');
    expect(set.arguments['value'], 'danger-full-access');

    await tester.tap(find.byTooltip('返回'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('模型与推理'), 200);
    await tester.tap(find.text('模型与推理'));
    await tester.pumpAndSettle();
    expect(find.text('当前会话模型'), findsOneWidget);
    expect(find.text('选择模型'), findsOneWidget);
  });

  testWidgets('transfer download page sends fileId and shows saved state', (
    tester,
  ) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'viewer',
      'transferDownload': {
        'fileId': 'file_${'a' * 24}',
        'name': 'archive.zip',
        'progress': 1.0,
        'receivedBytes': 10,
        'totalBytes': 10,
        'savedName': '下载/DSH/archive.zip',
      },
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.scrollUntilVisible(find.text('文件下载'), 300);
    await tester.tap(find.text('文件下载'));
    await tester.pumpAndSettle();
    expect(find.text('archive.zip'), findsOneWidget);
    expect(find.textContaining('已保存：下载/DSH/archive.zip'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'file_${'b' * 24}');
    await tester.tap(find.text('开始下载'));
    await tester.pump();
    final download = calls.lastWhere(
      (call) => call.method == 'downloadTransferFile',
    );
    expect(download.arguments['fileId'], 'file_${'b' * 24}');
  });

  testWidgets('privileged settings and preset reads are explicit key summaries', (
    tester,
  ) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap({
      'revision': 1,
      'credentials': {
        'baseUrl': 'http://127.0.0.1:3090',
        'instanceId': 'dev4001',
        'deviceId': 'd1',
      },
      'myScope': 'viewer',
      'conversation': {
        'sessionId': 's1',
        'title': 'demo',
        'agentPreset': 'review',
        'items': <Object>[],
        'outgoing': <Object>[],
        'pending': <Object>[],
        'connected': true,
      },
      'privilegedStates': {
        'readonly': {
          'settings.read': 'available',
          'agentPreset.read': 'available',
        },
      },
      'privilegedSettingsKeys': ['revision', 'items'],
      'privilegedPresetKeys': ['name'],
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: SettingsScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('连接与线路'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('功能入口与特权（只读）'), 200);
    await tester.tap(find.text('功能入口与特权（只读）'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('读取设置摘要'), 200);
    expect(find.textContaining('设置字段：revision、items'), findsOneWidget);
    await tester.tap(find.text('读取设置摘要'));
    await tester.pump();
    expect(
      calls.lastWhere((call) => call.method == 'loadPrivilegedSettingsRead'),
      isNotNull,
    );
    await tester.scrollUntilVisible(find.text('读取当前模式预设'), 200);
    expect(find.textContaining('模式预设字段：name'), findsOneWidget);
    await tester.tap(find.text('读取当前模式预设'));
    await tester.pump();
    final preset = calls.lastWhere(
      (call) => call.method == 'loadPrivilegedAgentPresetRead',
    );
    expect(preset.arguments['agentPreset'], 'review');
  });
}
