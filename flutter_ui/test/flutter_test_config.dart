import 'dart:async';

import 'package:dsh_flutter_ui/glass.dart';

/// Glass is production-only; goldens and widget tests render solid surfaces so
/// screenshots stay deterministic and don't depend on backdrop rasterization.
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  DshGlassPolicy.debugDisable = true;
  await testMain();
}
