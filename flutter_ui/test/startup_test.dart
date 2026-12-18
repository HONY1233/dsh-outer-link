import 'dart:async';

import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/main.dart';
import 'package:dsh_flutter_ui/pixel_whale.dart';
import 'package:dsh_flutter_ui/screens/pair_screen.dart';
import 'package:dsh_flutter_ui/screens/sessions_screen.dart';
import 'package:dsh_flutter_ui/splash.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Future<void> _pumpUntilAtlas(WidgetTester tester) async {
  for (var i = 0; i < 20; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 50)),
    );
    await tester.pump();
    final painted = tester
        .widgetList<CustomPaint>(
          find.descendant(
            of: find.byType(PixelWhale),
            matching: find.byType(CustomPaint),
          ),
        )
        .any((paint) => paint.painter != null);
    if (painted) return;
  }
  fail('pixel whale atlas did not paint');
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  const stateChannel = EventChannel('dev.dsh.mobile/state');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  setUp(() {
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'ready') {
        return {
          'ok': true,
          'deepLink': null,
          'glassStrength': 'full',
          'versionName': '0.5.6',
          'versionCode': 12,
        };
      }
      if (call.method == 'snapshot') {
        return {
          'ok': true,
          'revision': 1,
          'state': {'revision': 1, 'sessions': <Object>[]},
        };
      }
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

  testWidgets('startup waits for a full whale pass after the system splash', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(DshFlutterApp(bridge: DshBridge()));
    await tester.pump();
    await tester.pump();

    // The state is ready, but the system splash still covers the whale.
    expect(find.byType(SplashScreen), findsOneWidget);
    expect(
      tester.widget<SplashScreen>(find.byType(SplashScreen)).animationActive,
      isFalse,
    );

    await messenger.handlePlatformMessage(
      channel.name,
      const StandardMethodCodec().encodeMethodCall(
        const MethodCall('systemSplashGone'),
      ),
      (_) {},
    );
    await tester.pump();
    await tester.pump();
    expect(
      tester.widget<SplashScreen>(find.byType(SplashScreen)).animationActive,
      isTrue,
    );

    await _pumpUntilAtlas(tester);
    // The old 900ms timer would already have entered the pair screen here.
    await tester.pump(const Duration(milliseconds: 16));
    await tester.pump(const Duration(milliseconds: 1000));
    expect(find.byType(SplashScreen), findsOneWidget);

    // Complete the 2.85s pass; only then does the root page replace the splash.
    await tester.pump(const Duration(milliseconds: 2000));
    await tester.pump();
    expect(find.byType(SplashScreen), findsNothing);
    expect(find.byType(PairScreen), findsOneWidget);
  });


  testWidgets('A24: first 500ms stays on the splash while handshake proceeds', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    var readyCalls = 0;
    var snapshotCalls = 0;
    final snapshotGate = Completer<Map<String, Object?>>();
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'ready') {
        readyCalls += 1;
        return {
          'ok': true,
          'deepLink': null,
          'glassStrength': 'full',
          'versionName': '0.5.6',
          'versionCode': 12,
        };
      }
      if (call.method == 'snapshot') {
        snapshotCalls += 1;
        return snapshotGate.future;
      }
      return {'ok': true};
    });

    await tester.pumpWidget(DshFlutterApp(bridge: DshBridge()));
    await tester.pump();
    await tester.pump();
    expect(find.byType(SplashScreen), findsOneWidget);
    expect(readyCalls, 1);
    expect(snapshotCalls, 1);

    // Within the first 500ms there is no visible change and no navigation.
    await tester.pump(const Duration(milliseconds: 250));
    expect(find.byType(SplashScreen), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 250));
    expect(find.byType(SplashScreen), findsOneWidget);
    expect(find.byType(PairScreen), findsNothing);

    snapshotGate.complete({
      'ok': true,
      'revision': 1,
      'state': {'revision': 1, 'sessions': <Object>[]},
    });
    await tester.pump();
    await tester.pump();
    // State arrival while the platform splash is still up does not swap pages.
    expect(find.byType(SplashScreen), findsOneWidget);

    await messenger.handlePlatformMessage(
      channel.name,
      const StandardMethodCodec().encodeMethodCall(
        const MethodCall('systemSplashGone'),
      ),
      (_) {},
    );
    await tester.pump();
    await _pumpUntilAtlas(tester);
    await tester.pump(const Duration(milliseconds: 3000));
    await tester.pump();
    expect(find.byType(PairScreen), findsOneWidget);
  });

  testWidgets('A26: an archived deep link falls back to the session list', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'ready') {
        return {
          'ok': true,
          'deepLink': {'type': 'session', 'sessionId': 'archived-1'},
          'glassStrength': 'full',
          'versionName': '0.5.6',
          'versionCode': 12,
        };
      }
      if (call.method == 'snapshot') {
        return {
          'ok': true,
          'revision': 2,
          'state': {
            'revision': 2,
            'credentials': {
              'baseUrl': 'http://127.0.0.1:3090',
              'instanceId': 'dev4001',
              'instanceName': 'WSL',
              'deviceId': 'd1',
            },
            'sessions': <Object>[],
            'archivedSessions': [
              {
                'sessionId': 'archived-1',
                'title': 'Archived chat',
                'archived': true,
                'updatedAt': 1,
              },
            ],
            'sessionListFallback': true,
            'sessionsError': '该会话已归档，请在会话列表中恢复',
          },
        };
      }
      return {'ok': true};
    });

    await tester.pumpWidget(DshFlutterApp(bridge: DshBridge()));
    await tester.pump();
    await tester.pump();
    await messenger.handlePlatformMessage(
      channel.name,
      const StandardMethodCodec().encodeMethodCall(
        const MethodCall('systemSplashGone'),
      ),
      (_) {},
    );
    await tester.pump();
    await _pumpUntilAtlas(tester);
    await tester.pump(const Duration(milliseconds: 3000));
    await tester.pump();

    expect(find.byType(SessionsScreen), findsOneWidget);
    expect(find.text('Archived chat'), findsOneWidget);
    expect(find.textContaining('已归档'), findsWidgets);
    expect(find.text('该会话已归档，请在会话列表中恢复'), findsOneWidget);
  });

  testWidgets('notification permission is asked once after ready and denial keeps phase', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    var permissionCalls = 0;
    MockStreamHandlerEventSink? sink;
    messenger.setMockStreamHandler(
      stateChannel,
      MockStreamHandler.inline(
        onListen: (_, eventSink) {
          sink = eventSink;
        },
      ),
    );
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'ready') {
        return {
          'ok': true,
          'deepLink': null,
          'glassStrength': 'full',
          'versionName': '0.5.6',
          'versionCode': 12,
        };
      }
      if (call.method == 'snapshot') {
        return {
          'ok': true,
          'revision': 1,
          'state': {
            'revision': 1,
            'credentials': {
              'baseUrl': 'http://127.0.0.1:3090',
              'instanceId': 'dev4001',
              'instanceName': 'WSL',
              'deviceId': 'd1',
            },
            'connection': {
              'mode': 'loopback',
              'label': '本机转发',
              'signal': 4,
              'latencyMs': 12,
              'connected': true,
              'phase': 'connected',
              'peerState': 'valid',
              'cursorState': 'fresh',
              'linkState': 'up',
              'streamState': 'live',
            },
            'sessions': <Object>[],
          },
        };
      }
      if (call.method == 'requestNotificationPermission') {
        permissionCalls += 1;
        return {'ok': true, 'status': 'denied'};
      }
      return {'ok': true};
    });

    await tester.pumpWidget(DshFlutterApp(bridge: DshBridge()));
    await tester.pump();
    await tester.pump();
    await messenger.handlePlatformMessage(
      channel.name,
      const StandardMethodCodec().encodeMethodCall(
        const MethodCall('systemSplashGone'),
      ),
      (_) {},
    );
    await tester.pump();
    await _pumpUntilAtlas(tester);
    await tester.pump(const Duration(milliseconds: 3000));
    await tester.pump();
    await tester.pump();
    expect(permissionCalls, 1);
    expect(find.byType(PairScreen), findsNothing);

    // A later state revision must not prompt again, and denial does not change
    // the connected phase.
    sink?.success({
      'type': 'state',
      'state': {
        'revision': 2,
        'credentials': {
          'baseUrl': 'http://127.0.0.1:3090',
          'instanceId': 'dev4001',
          'instanceName': 'WSL',
          'deviceId': 'd1',
        },
        'connection': {
          'mode': 'loopback',
          'label': '本机转发',
          'signal': 4,
          'latencyMs': 12,
          'connected': true,
          'phase': 'connected',
          'peerState': 'valid',
          'cursorState': 'fresh',
          'linkState': 'up',
          'streamState': 'live',
        },
        'sessions': <Object>[],
      },
    });
    await tester.pump();
    await tester.pump();
    expect(permissionCalls, 1);
    expect(find.textContaining('重新配对'), findsNothing);
  });


  testWidgets('edition-tagged deep link forwards edition and instance metadata', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    Map<Object?, Object?>? opened;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'ready') {
        return {
          'ok': true,
          'deepLink': {
            'type': 'session',
            'sessionId': 'sess-edition',
            'edition': 'local',
            'instanceId': 'local-instance-1',
          },
          'glassStrength': 'full',
          'versionName': '0.5.6',
          'versionCode': 12,
        };
      }
      if (call.method == 'snapshot') {
        return {
          'ok': true,
          'revision': 1,
          'state': {
            'revision': 1,
            'credentials': {
              'baseUrl': 'http://127.0.0.1:3090',
              'instanceId': 'dev4001',
              'instanceName': 'WSL',
              'deviceId': 'd1',
            },
            'sessions': <Object>[],
          },
        };
      }
      if (call.method == 'openSession') {
        opened = Map<Object?, Object?>.from(call.arguments as Map);
        return {'ok': true};
      }
      return {'ok': true};
    });

    await tester.pumpWidget(DshFlutterApp(bridge: DshBridge()));
    await tester.pump();
    await tester.pump();
    await tester.pump();
    expect(opened?['sessionId'], 'sess-edition');
    expect(opened?['edition'], 'local');
    expect(opened?['instanceId'], 'local-instance-1');
  });
}
