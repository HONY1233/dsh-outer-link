import 'package:dsh_flutter_ui/streaming_markdown.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Widget _host(String data, {required bool streaming}) => MaterialApp(
  home: Scaffold(
    body: SingleChildScrollView(
      child: DshStreamingMarkdown(data, streaming: streaming),
    ),
  ),
);

void main() {
  testWidgets('streaming updates are throttled and then applied', (
    tester,
  ) async {
    await tester.pumpWidget(_host('alpha', streaming: true));
    expect(find.textContaining('alpha'), findsOneWidget);

    await tester.pumpWidget(_host('alpha beta', streaming: true));
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.textContaining('alpha beta'), findsNothing);

    await tester.pump(const Duration(milliseconds: 60));
    expect(find.textContaining('alpha beta'), findsOneWidget);
  });

  testWidgets('an open fence keeps the prefix as Markdown and streams code', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host('Intro\n\n```dart\nvoid main() {\n  run();', streaming: true),
    );

    expect(find.textContaining('Intro'), findsOneWidget);
    expect(find.text('dart'), findsOneWidget);
    expect(find.textContaining('void main()'), findsOneWidget);
    // The partial block has no copy action until the fence closes.
    expect(find.byIcon(Icons.copy_all_outlined), findsNothing);
  });

  testWidgets('a closed fence ends with the full Markdown renderer', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host('Intro\n\n```dart\nvoid main() {}\n```\n', streaming: false),
    );

    expect(find.textContaining('Intro'), findsOneWidget);
    expect(find.textContaining('void main()'), findsOneWidget);
    expect(find.byIcon(Icons.copy_all_outlined), findsOneWidget);
  });

  testWidgets('ending the stream parses the final document immediately', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host('Intro\n\n```dart\nvoid main() {', streaming: true),
    );
    expect(find.byIcon(Icons.copy_all_outlined), findsNothing);

    await tester.pumpWidget(
      _host('Intro\n\n```dart\nvoid main() {}\n```', streaming: false),
    );
    await tester.pump();

    expect(find.byIcon(Icons.copy_all_outlined), findsOneWidget);
    expect(find.textContaining('void main()'), findsOneWidget);
  });
}
