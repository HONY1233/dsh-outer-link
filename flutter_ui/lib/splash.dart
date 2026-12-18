import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'glass.dart';
import 'pixel_whale.dart';
import 'theme.dart';

/// Startup surface shown until the platform splash is gone and the pixel whale
/// has completed one full pass.
///
/// The desktop pixel whale fills the upper stage and plays once at 2× (about
/// 2.85s). [animationActive] holds playback until the platform splash is gone,
/// so the pass starts in full view; [onAnimationCompleted] fires at the end of
/// that pass (or immediately if the atlas cannot load or motion is reduced).
/// The wordmark and connection state sit low enough not to cover the artwork.
class SplashScreen extends StatelessWidget {
  const SplashScreen({
    super.key,
    this.error,
    required this.onRetry,
    this.animationActive = true,
    this.onAnimationCompleted,
  });

  final Object? error;
  final Future<void> Function() onRetry;

  /// Starts the whale's single pass once the platform splash is really gone.
  final bool animationActive;

  /// Reports that the whale pass has finished (or was skipped); the app should
  /// not leave the splash before this fires.
  final VoidCallback? onAnimationCompleted;

  @override
  Widget build(BuildContext context) {
    final height = MediaQuery.sizeOf(context).height;
    return DshBackdrop(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        body: SafeArea(
          child: Stack(
            fit: StackFit.expand,
            children: [
              // Startup animation: the same desktop pixel whale, bolder and
              // faster, played through once in full view before entering.
              Semantics(
                image: true,
                label: 'DeepSeek Harness 正在启动：像素鲸鱼',
                child: PixelWhale(
                  autoplay: animationActive,
                  onCompleted: onAnimationCompleted,
                  intensity: 3.2,
                  speed: 2,
                  color: DshColors.primary,
                ),
              ),
              Align(
                alignment: Alignment.bottomCenter,
                child: ConstrainedBox(
                  constraints: BoxConstraints(maxHeight: height * 0.42),
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(24, 12, 24, 32),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(
                            'DeepSeek Harness',
                            maxLines: 1,
                            style: TextStyle(
                              color: DshColors.text,
                              fontSize: 24,
                              fontWeight: FontWeight.w700,
                              letterSpacing: 0.6,
                            ),
                          ),
                        ),
                        const SizedBox(height: 6),
                        const Text(
                          '移动控制台',
                          style: TextStyle(
                            color: DshColors.textMuted,
                            fontSize: 12,
                            letterSpacing: 3,
                          ),
                        ),
                        const SizedBox(height: 24),
                        if (error == null) ...[
                          const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          ),
                          const SizedBox(height: 10),
                          const Text(
                            '正在连接电脑…',
                            style: TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 12,
                            ),
                          ),
                        ] else ...[
                          Text(
                            'Flutter 桥接失败',
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                          const SizedBox(height: 8),
                          SelectableText(
                            '$error',
                            textAlign: TextAlign.center,
                            style: const TextStyle(
                              color: DshColors.textMuted,
                              fontSize: 12,
                            ),
                          ),
                          const SizedBox(height: 16),
                          FilledButton(
                            onPressed: onRetry,
                            child: const Text('重试'),
                          ),
                          TextButton(
                            onPressed: () => SystemNavigator.pop(),
                            child: const Text('退出应用'),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
