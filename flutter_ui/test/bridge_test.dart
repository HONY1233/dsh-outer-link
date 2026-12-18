import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/glass.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  test('snapshot parses revision and display-only credentials', () async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      expect(call.method, 'snapshot');
      return {
        'ok': true,
        'revision': 4,
        'state': {
          'revision': 4,
          'credentials': {
            'baseUrl': 'http://127.0.0.1:3090',
            'instanceId': 'dev4001',
            'instanceName': 'WSL',
            'deviceId': 'dev_1',
          },
          'sessions': <Object>[],
        },
      };
    });

    final state = await DshBridge().snapshot();
    expect(state.revision, 4);
    expect(state.credentials?.hostLabel, 'WSL');
    expect(state.credentials?.deviceId, 'dev_1');
  });

  test('snapshot exposes every paired host and prefers the alias', () async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {
        'ok': true,
        'revision': 7,
        'state': {
          'revision': 7,
          'credentials': {
            'baseUrl': 'http://127.0.0.1:3090',
            'instanceId': 'dev4001',
            'instanceName': 'WSL',
            'alias': '书桌',
            'deviceId': 'dev_1',
          },
          'hosts': [
            {
              'deviceId': 'dev_1',
              'label': '书桌',
              'baseUrl': 'http://127.0.0.1:3090',
              'instanceId': 'dev4001',
              'current': true,
              'lastUsedAt': 2,
            },
            {
              'deviceId': 'dev_2',
              'label': '笔记本',
              'baseUrl': 'http://192.168.1.5:3090',
              'instanceId': 'dev4002',
              'current': false,
              'lastUsedAt': 1,
            },
          ],
          'addingHost': true,
          'sessions': <Object>[],
        },
      };
    });

    final state = await DshBridge().snapshot();
    expect(state.credentials?.hostLabel, '书桌');
    expect(state.hosts.length, 2);
    expect(state.currentHost?.deviceId, 'dev_1');
    expect(state.hosts[1].origin, '192.168.1.5:3090');
    expect(state.addingHost, isTrue);
  });

  test('host commands forward their identifiers', () async {
    final seen = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      seen.add(call);
      return {'ok': true};
    });

    final bridge = DshBridge();
    await bridge.beginAddHost();
    await bridge.cancelAddHost();
    await bridge.switchHost('dev_2');
    await bridge.forgetHost('dev_3');
    await bridge.renameHost('dev_4', '书房');

    expect(seen.map((call) => call.method), [
      'beginAddHost',
      'cancelAddHost',
      'switchHost',
      'forgetHost',
      'renameHost',
    ]);
    expect(seen[2].arguments['deviceId'], 'dev_2');
    expect(seen[3].arguments['deviceId'], 'dev_3');
    expect(seen[4].arguments['alias'], '书房');
  });

  test('loadThrough forwards the seq cursor on the bridge', () async {
    final seen = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      seen.add(call);
      return {'ok': true};
    });
    final bridge = DshBridge();
    await bridge.loadOlder();
    await bridge.loadThrough(123);
    await bridge.loadPrivilegedBalance();
    expect(seen.map((call) => call.method), [
      'loadOlder',
      'loadThrough',
      'loadPrivilegedBalance',
    ]);
    expect(seen[1].arguments['seq'], 123);
  });

  test('attachment images arrive as one-off pushes', () async {
    final bridge = DshBridge();
    bridge.setDeepLinkHandler((_) {});
    final received = <Map<String, String>>[];
    final subscription = bridge.attachmentImages.listen(received.add);

    const codec = StandardMethodCodec();
    await messenger.handlePlatformMessage(
      channel.name,
      codec.encodeMethodCall(
        const MethodCall('attachmentImage', {
          'attachmentId': 'a-1',
          'data': 'cG5n',
        }),
      ),
      (_) {},
    );
    await Future<void>.delayed(Duration.zero);

    expect(received.single['a-1'], 'cG5n');
    expect(bridge.imageCache['a-1'], 'cG5n');
    await subscription.cancel();
  });

  test('send forwards the queue/steer mode', () async {
    final seen = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      seen.add(call);
      return {'ok': true};
    });

    final bridge = DshBridge();
    await bridge.send('hi');
    await bridge.send('later', mode: 'queue');
    await bridge.send('now', mode: 'steer');

    expect(seen.map((call) => call.method), ['send', 'send', 'send']);
    expect(seen[0].arguments['mode'], 'auto');
    expect(seen[1].arguments['mode'], 'queue');
    expect(seen[2].arguments['mode'], 'steer');
  });

  test('pair forwards uri and empty base URL', () async {
    MethodCall? seen;
    messenger.setMockMethodCallHandler(channel, (call) async {
      seen = call;
      return {'ok': true};
    });

    await DshBridge().pair('dshpair://v1?data=x');
    expect(seen?.method, 'pair');
    expect(seen?.arguments['uri'], 'dshpair://v1?data=x');
    expect(seen?.arguments['baseUrl'], '');
  });

  test('command failure surfaces as PlatformException', () async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'ok': false, 'error': 'nope'};
    });

    expect(() => DshBridge().send('hi'), throwsA(isA<PlatformException>()));
  });

  test('lan discovery starts, stops and delivers hosts and errors', () async {
    final seen = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      seen.add(call);
      return {'ok': true};
    });

    final bridge = DshBridge();
    bridge.setDeepLinkHandler((_) {});
    final hosts = <List<DshLanHost>>[];
    final errors = <String>[];
    final hostSub = bridge.lanHosts.listen(hosts.add);
    final errorSub = bridge.lanErrors.listen(errors.add);

    await bridge.startLanDiscovery();
    await bridge.stopLanDiscovery();

    const codec = StandardMethodCodec();
    await messenger.handlePlatformMessage(
      channel.name,
      codec.encodeMethodCall(
        const MethodCall('lanHosts', {
          'hosts': [
            {
              'serviceName': 'DSH (dev4001)',
              'name': 'Desk',
              'host': '192.168.1.20',
              'port': 51887,
              'instanceId': 'dev4001',
              'path': '/api/mobile/v1',
              'baseUrl': 'http://192.168.1.20:51887',
            },
          ],
        }),
      ),
      (_) {},
    );
    await messenger.handlePlatformMessage(
      channel.name,
      codec.encodeMethodCall(const MethodCall('lanError', 'no multicast')),
      (_) {},
    );
    await Future<void>.delayed(Duration.zero);

    expect(seen.map((call) => call.method), [
      'startLanDiscovery',
      'stopLanDiscovery',
    ]);
    expect(hosts.single.single.name, 'Desk');
    expect(hosts.single.single.baseUrl, 'http://192.168.1.20:51887');
    expect(errors.single, 'no multicast');
    await hostSub.cancel();
    await errorSub.cancel();
  });

  test('scanPairQr returns the native scanner result', () async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      expect(call.method, 'scanPairQr');
      return {'ok': true, 'uri': 'dshpair://v1?data=scanned'};
    });

    expect(await DshBridge().scanPairQr(), 'dshpair://v1?data=scanned');
  });

  test('scanPairQr surfaces cancellation as a PlatformException', () async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'ok': false, 'error': '已取消扫码'};
    });

    expect(
      () => DshBridge().scanPairQr(),
      throwsA(
        isA<PlatformException>().having(
          (error) => error.message,
          'message',
          contains('取消'),
        ),
      ),
    );
  });

  test('deep links pushed by the host reach the handler', () async {
    final bridge = DshBridge();
    Map<String, dynamic>? received;
    bridge.setDeepLinkHandler((link) => received = link);

    await messenger.handlePlatformMessage(
      channel.name,
      const StandardMethodCodec().encodeMethodCall(
        const MethodCall('deepLink', {
          'type': 'pair',
          'uri': 'dshpair://v1?data=pushed',
        }),
      ),
      (_) {},
    );

    expect(received?['type'], 'pair');
    expect(received?['uri'], 'dshpair://v1?data=pushed');
  });

  test('ready replays a buffered deep link', () async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      expect(call.method, 'ready');
      return {
        'ok': true,
        'deepLink': {'type': 'session', 'sessionId': 's-42'},
      };
    });

    expect((await DshBridge().ready())?['sessionId'], 's-42');
  });

  test('setAutoTransport forwards the switch state', () async {
    MethodCall? seen;
    messenger.setMockMethodCallHandler(channel, (call) async {
      seen = call;
      return {'ok': true};
    });

    await DshBridge().setAutoTransport(false);
    expect(seen?.method, 'setAutoTransport');
    expect(seen?.arguments['enabled'], false);
  });

  test('terminal transcript arrives as one-off pushes', () async {
    final bridge = DshBridge();
    bridge.setDeepLinkHandler((_) {});
    final received = <Map<String, dynamic>>[];
    final subscription = bridge.terminalOutput.listen(received.add);

    await messenger.handlePlatformMessage(
      channel.name,
      const StandardMethodCodec().encodeMethodCall(
        const MethodCall('terminalOutput', {
          'terminalId': 't1',
          'text': 'hello\n',
          'reset': true,
        }),
      ),
      (_) {},
    );
    await Future<void>.delayed(Duration.zero);

    expect(received.single['terminalId'], 't1');
    expect(received.single['text'], 'hello\n');
    expect(received.single['reset'], isTrue);
    await subscription.cancel();
  });

  test('stats, terminal and git commands forward their arguments', () async {
    final seen = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      seen.add(call);
      return {'ok': true};
    });

    final bridge = DshBridge();
    await bridge.loadStats();
    await bridge.openTerminal();
    await bridge.sendTerminal('echo hi');
    await bridge.closeTerminal();
    await bridge.loadGit('w1');
    await bridge.loadGitDiff('w1', 'src/a.dart', staged: true);
    await bridge.clearGit();

    expect(seen.map((call) => call.method), [
      'loadStats',
      'openTerminal',
      'terminalInput',
      'closeTerminal',
      'loadGit',
      'loadGitDiff',
      'clearGit',
    ]);
    expect(seen[2].arguments['text'], 'echo hi');
    expect(seen[2].arguments['submit'], isTrue);
    expect(seen[4].arguments['workspaceId'], 'w1');
    expect(seen[5].arguments['path'], 'src/a.dart');
    expect(seen[5].arguments['staged'], isTrue);
  });

  test('workspace attachment forwards the workspace and path', () async {
    MethodCall? seen;
    messenger.setMockMethodCallHandler(channel, (call) async {
      seen = call;
      return {'ok': true};
    });

    await DshBridge().attachWorkspaceFile('w1', 'src/main.dart');

    expect(seen?.method, 'attachWorkspaceFile');
    expect(seen?.arguments, {'workspaceId': 'w1', 'path': 'src/main.dart'});
  });

  test('the platform splash exit reaches listeners', () async {
    final bridge = DshBridge();
    bridge.setDeepLinkHandler((_) {});
    final exits = <void>[];
    final subscription = bridge.splashExits.listen(exits.add);

    await messenger.handlePlatformMessage(
      channel.name,
      const StandardMethodCodec().encodeMethodCall(
        const MethodCall('systemSplashGone'),
      ),
      (_) {},
    );
    await Future<void>.delayed(Duration.zero);

    expect(exits, hasLength(1));
    await subscription.cancel();
  });

  test('ready loads the persisted glass strength', () async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'ready') {
        return {
          'ok': true,
          'deepLink': null,
          'glassStrength': 'overlays',
          'versionName': '0.1.0',
          'versionCode': 1,
        };
      }
      return {'ok': true};
    });
    addTearDown(() => dshGlassStrength.value = DshGlassStrength.full);
    addTearDown(() => dshAppVersion.value = '');

    final bridge = DshBridge();
    await bridge.ready();
    expect(dshGlassStrength.value, DshGlassStrength.overlays);
    expect(dshAppVersion.value, '0.1.0 (1)');

    await bridge.setGlassStrength(DshGlassStrength.off);
    expect(dshGlassStrength.value, DshGlassStrength.off);
  });

  test('legalDoc fetches a bundled notice by name', () async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      expect(call.method, 'legalDoc');
      expect(call.arguments['name'], 'THIRD_PARTY_NOTICES.md');
      return 'third-party notices';
    });

    expect(
      await DshBridge().legalDoc('THIRD_PARTY_NOTICES.md'),
      'third-party notices',
    );
  });

  test('skill and goal panel commands forward their arguments', () async {
    final seen = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      seen.add(call);
      return {'ok': true};
    });
    final bridge = DshBridge();
    await bridge.loadSkills();
    await bridge.goalAction(
      sessionId: 's1',
      action: 'edit',
      refId: 'goal-1',
      refRevision: 3,
      objective: 'Next',
      maxGoalRounds: 9,
    );
    await bridge.clearGoalNotice();
    expect(seen.map((call) => call.method), [
      'loadSkills',
      'goalAction',
      'clearGoalNotice',
    ]);
    expect(seen[1].arguments, {
      'sessionId': 's1',
      'action': 'edit',
      'refId': 'goal-1',
      'refRevision': 3,
      'objective': 'Next',
      'maxGoalRounds': 9,
    });
  });

  test('Cordis inspect commands forward platform, method and input', () async {
    final seen = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      seen.add(call);
      return {'ok': true};
    });
    final bridge = DshBridge();
    await bridge.loadCordisDirectory();
    await bridge.cordisQuery(
      sessionId: 's1',
      platform: 'host',
      provider: 'Service',
      method: 'listService',
      inputJson: '{"service":"fs"}',
    );
    await bridge.cordisQuery(
      sessionId: 's1',
      platform: 'host',
      provider: 'Runtime',
      method: 'getVersion',
    );
    await bridge.clearCordisResult();
    expect(seen.map((call) => call.method), [
      'loadCordisDirectory',
      'cordisQuery',
      'cordisQuery',
      'clearCordisResult',
    ]);
    expect(seen[1].arguments, {
      'sessionId': 's1',
      'platform': 'host',
      'provider': 'Service',
      'method': 'listService',
      'inputJson': '{"service":"fs"}',
    });
    expect(seen[2].arguments, {
      'sessionId': 's1',
      'platform': 'host',
      'provider': 'Runtime',
      'method': 'getVersion',
    });
  });

  test('LSP query commands forward coordinates and clear results', () async {
    final seen = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      seen.add(call);
      return {'ok': true};
    });
    final bridge = DshBridge();
    await bridge.lspQuery(
      operation: 'hover',
      filePath: 'src/a.ts',
      workspaceRoot: '/work',
      line: 3,
      character: 7,
    );
    await bridge.clearLspResult();
    expect(seen.map((call) => call.method), ['lspQuery', 'clearLspResult']);
    expect(seen[0].arguments, {
      'operation': 'hover',
      'filePath': 'src/a.ts',
      'workspaceRoot': '/work',
      'line': 3,
      'character': 7,
    });
  });
}
