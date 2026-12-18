import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, dynamic> _app() => {
  'revision': 1,
  'myScope': 'admin',
  'conversation': {
    'sessionId': 's1',
    'title': 'test',
    'items': <Object>[],
    'outgoing': <Object>[],
    'pending': <Object>[],
    'connected': true,
  },
  'permissionPresets': [
    {
      'value': 'workspace-write',
      'name': 'Workspace Write',
      'description': 'write inside workspace',
    },
    {
      'value': 'danger-full-access',
      'name': 'Full access',
      'description': 'unrestricted',
    },
  ],
  'permissionPresetsAvailable': true,
  'permissionPresetDefault': 'workspace-write',
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('dev.dsh.mobile/bridge');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  testWidgets('config bar summarizes the preset and switches danger with confirmation', (
    tester,
  ) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(
          bridge: DshBridge(),
          state: DshAppState.fromMap(_app()),
        ),
      ),
    );
    await tester.pump();
    expect(find.textContaining('权限：Workspace Write'), findsOneWidget);

    await tester.tap(find.byTooltip('切换权限预设'));
    await tester.pumpAndSettle();
    expect(find.text('权限预设'), findsOneWidget);
    expect(find.text('Workspace Write'), findsOneWidget);
    expect(find.text('Full access'), findsOneWidget);

    await tester.tap(find.text('Full access'));
    await tester.pumpAndSettle();
    expect(find.text('切换到完全访问？'), findsOneWidget);
    await tester.tap(find.text('确认切换'));
    await tester.pumpAndSettle();

    final set = calls.lastWhere((call) => call.method == 'setPermissionPreset');
    expect(set.arguments['value'], 'danger-full-access');
  });

  testWidgets('non-danger preset switches without extra confirmation', (
    tester,
  ) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return {'ok': true};
    });
    final state = DshAppState.fromMap({
      ..._app(),
      'permissionPresetCurrent': 'danger-full-access',
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(bridge: DshBridge(), state: state),
      ),
    );
    await tester.pump();
    await tester.tap(find.byTooltip('切换权限预设'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Workspace Write'));
    await tester.pumpAndSettle();

    expect(find.text('切换到完全访问？'), findsNothing);
    final set = calls.lastWhere((call) => call.method == 'setPermissionPreset');
    expect(set.arguments['value'], 'workspace-write');
  });
}
