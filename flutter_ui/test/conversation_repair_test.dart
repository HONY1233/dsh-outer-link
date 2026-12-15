import 'package:dsh_flutter_ui/bridge.dart';
import 'package:dsh_flutter_ui/models.dart';
import 'package:dsh_flutter_ui/screens/conversation_screen.dart';
import 'package:dsh_flutter_ui/theme.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

DshAppState _state({
  required bool repairing,
  int from = 0,
  int to = 0,
}) => DshAppState.fromMap({
  'revision': 1,
  'conversation': {
    'sessionId': 's1',
    'title': 'test',
    'items': <Object>[],
    'outgoing': <Object>[],
    'pending': <Object>[],
    'connected': true,
    'repairing': repairing,
    'repairFromSeq': from,
    'repairTargetSeq': to,
  },
});

void main() {
  test('conversation parses the repair watermark', () {
    final conversation = _state(repairing: true, from: 10, to: 42).conversation!;
    expect(conversation.repairing, isTrue);
    expect(conversation.repairFromSeq, 10);
    expect(conversation.repairTargetSeq, 42);
  });

  testWidgets('a repairing conversation shows the gap range', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(
          bridge: DshBridge(),
          state: _state(repairing: true, from: 10, to: 42),
        ),
      ),
    );
    expect(find.text('补缺口中 10→42'), findsOneWidget);
    expect(find.textContaining('补缺口中'), findsOneWidget);
  });

  testWidgets('a settled conversation has no repairing bar', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildDshTheme(),
        home: ConversationScreen(
          bridge: DshBridge(),
          state: _state(repairing: false),
        ),
      ),
    );
    expect(find.textContaining('补缺口中'), findsNothing);
  });
}
