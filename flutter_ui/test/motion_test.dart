import 'package:dsh_flutter_ui/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Widget _host(Widget child, {bool disableAnimations = false}) => MaterialApp(
  home: MediaQuery(
    data: MediaQueryData(disableAnimations: disableAnimations),
    child: Center(child: child),
  ),
);

void main() {
  testWidgets('entries fade in once and settle fully opaque', (tester) async {
    await tester.pumpWidget(_host(const DshEnterMotion(child: Text('entry'))));
    await tester.pump();

    final fading = find.descendant(
      of: find.byType(DshEnterMotion),
      matching: find.byType(Opacity),
    );
    expect(tester.widget<Opacity>(fading).opacity, lessThan(1));

    await tester.pump(const Duration(milliseconds: 140));
    expect(tester.widget<Opacity>(fading).opacity, 1);
  });

  testWidgets('system reduced-motion skips the animation wrapper', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host(
        const DshEnterMotion(child: Text('entry')),
        disableAnimations: true,
      ),
    );

    expect(
      find.descendant(
        of: find.byType(DshEnterMotion),
        matching: find.byType(Opacity),
      ),
      findsNothing,
    );
    expect(find.text('entry'), findsOneWidget);
  });
}
