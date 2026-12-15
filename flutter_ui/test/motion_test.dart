import 'package:dsh_flutter_ui/theme.dart';
import 'package:dsh_flutter_ui/vector_motion.dart';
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

  testWidgets('vector check draws and settles', (tester) async {
    await tester.pumpWidget(
      _host(
        const DshVectorCheck(color: DshColors.success),
      ),
    );
    await tester.pump();
    expect(find.byType(DshVectorCheck), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 300));
    expect(tester.takeException(), isNull);
  });

  testWidgets('vector progress arc stops under reduced motion', (tester) async {
    await tester.pumpWidget(
      _host(
        const DshVectorProgressArc(color: DshColors.primary),
        disableAnimations: true,
      ),
    );
    await tester.pump();
    expect(find.byType(DshVectorProgressArc), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('reconnect sweep renders at a fixed two-pixel height', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host(
        const SizedBox(
          width: 200,
          child: DshReconnectSweep(color: DshColors.primary),
        ),
      ),
    );
    await tester.pump();
    expect(tester.getSize(find.byType(DshReconnectSweep)).height, 2);
    expect(tester.takeException(), isNull);
  });

  testWidgets('morph icon falls back to a plain Icon with reduced motion', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host(
        const DshMorphIcon(icon: Icons.close),
        disableAnimations: true,
      ),
    );
    expect(find.byType(Icon), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('morph icon renders with animations enabled', (tester) async {
    await tester.pumpWidget(
      _host(
        const DshMorphIcon(icon: Icons.menu),
      ),
    );
    await tester.pump();
    expect(find.byType(DshMorphIcon), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 400));
    expect(tester.takeException(), isNull);
  });
}
