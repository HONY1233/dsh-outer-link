import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/pair_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

DshAppState _unpaired() => DshAppState.fromMap({'revision': 1});

String _uriText(WidgetTester tester) =>
    tester.widget<TextField>(find.byType(TextField).first).controller!.text;

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  testWidgets('prefills a pairing link delivered by the host', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: PairScreen(
          bridge: DshBridge(),
          state: _unpaired(),
          initialUri: 'dshpair://v1?data=from-link',
        ),
      ),
    );

    expect(_uriText(tester), 'dshpair://v1?data=from-link');
  });

  testWidgets('scan button fills the field with the scanned URI', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'scanPairQr') {
        return {'ok': true, 'uri': 'dshpair://v1?data=scanned'};
      }
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: PairScreen(bridge: DshBridge(), state: _unpaired()),
      ),
    );

    await tester.tap(find.text('扫描二维码'));
    await tester.pump();
    await tester.pump();

    expect(_uriText(tester), 'dshpair://v1?data=scanned');
  });

  testWidgets('LAN discovery fills the base URL without auto-pairing', (
    tester,
  ) async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'startLanDiscovery') return {'ok': true};
      return {'ok': true};
    });

    final bridge = DshBridge();
    bridge.setDeepLinkHandler((_) {});
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: PairScreen(bridge: bridge, state: _unpaired()),
      ),
    );

    await tester.tap(find.text('发现局域网宿主'));
    await tester.pump();
    await tester.pump();

    await messenger.handlePlatformMessage(
      channel.name,
      const StandardMethodCodec().encodeMethodCall(
        const MethodCall('lanHosts', {
          'hosts': [
            {
              'serviceName': 'DSH (dev4001)',
              'name': 'Desk',
              'host': '192.168.1.20',
              'port': 51887,
              'instanceId': 'dev4001',
              'path': '/api/mobile/v2',
              'baseUrl': 'http://192.168.1.20:51887',
            },
          ],
        }),
      ),
      (_) {},
    );
    await tester.pump();
    await tester.pump();

    expect(find.text('Desk'), findsOneWidget);
    await tester.tap(find.text('Desk'));
    await tester.pump();

    final baseUrl = tester
        .widget<TextField>(find.byType(TextField).at(1))
        .controller!
        .text;
    expect(baseUrl, 'http://192.168.1.20:51887');
    expect(_uriText(tester), isEmpty);
    expect(find.textContaining('继续扫码或粘贴配对串'), findsOneWidget);
  });
}
