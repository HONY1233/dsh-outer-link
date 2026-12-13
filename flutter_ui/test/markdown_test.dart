import 'package:dsh_flutter_ui/markdown.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Widget _host(String data, {ValueChanged<String>? onOpenLink}) => MaterialApp(
  home: Scaffold(
    body: SingleChildScrollView(
      child: DshMarkdown(data, onOpenLink: onOpenLink),
    ),
  ),
);

void main() {
  testWidgets('renders headings, lists, tables, and fenced code', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host('''
## Heading

**bold** and `inline`

- [x] done
- [ ] todo

| A | B |
|---|---|
| 1 | 2 |

```dart
echo "hello"
```
'''),
    );

    expect(find.byType(Table), findsOneWidget);
    expect(find.byIcon(Icons.check_box), findsOneWidget);
    expect(find.byIcon(Icons.check_box_outline_blank), findsOneWidget);
    expect(find.textContaining('echo "hello"'), findsOneWidget);
    expect(find.text('dart'), findsOneWidget);
  });

  testWidgets('opens markdown links through the supplied callback', (
    tester,
  ) async {
    String? opened;
    await tester.pumpWidget(
      _host('[site](https://example.com)', onOpenLink: (url) => opened = url),
    );

    await tester.tap(find.text('site'));
    await tester.pump();
    expect(opened, 'https://example.com');
  });
}
