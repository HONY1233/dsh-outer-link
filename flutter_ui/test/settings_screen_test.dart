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
}
