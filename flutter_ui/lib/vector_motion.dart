import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:morphnext/morphnext.dart';


/// Tier 0 motion primitives: zero-dependency vector animations drawn with
/// CustomPainter/PathMetric. Every widget settles to a static frame when the
/// system disables animations and stops its ticker once inactive.
class DshVectorCheck extends StatefulWidget {
  const DshVectorCheck({
    super.key,
    required this.color,
    this.size = 16,
    this.strokeWidth = 1.8,
  });

  final Color color;
  final double size;
  final double strokeWidth;

  @override
  State<DshVectorCheck> createState() => _DshVectorCheckState();
}

class _DshVectorCheckState extends State<DshVectorCheck>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 260),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _controller.value = 1;
    } else if (_controller.value == 0) {
      _controller.forward();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: widget.size,
      height: widget.size,
      child: AnimatedBuilder(
        animation: _controller,
        builder: (_, _) => CustomPaint(
          painter: _CheckPainter(
            color: widget.color,
            progress: Curves.easeOutCubic.transform(_controller.value),
            strokeWidth: widget.strokeWidth,
          ),
        ),
      ),
    );
  }
}

class _CheckPainter extends CustomPainter {
  const _CheckPainter({
    required this.color,
    required this.progress,
    required this.strokeWidth,
  });

  final Color color;
  final double progress;
  final double strokeWidth;

  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()
      ..moveTo(size.width * 0.18, size.height * 0.52)
      ..lineTo(size.width * 0.42, size.height * 0.74)
      ..lineTo(size.width * 0.84, size.height * 0.28);
    final metrics = path.computeMetrics().toList();
    final draw = Path();
    for (final metric in metrics) {
      draw.addPath(
        metric.extractPath(0, metric.length * progress.clamp(0.0, 1.0)),
        Offset.zero,
      );
    }
    canvas.drawPath(
      draw,
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = strokeWidth
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );
  }

  @override
  bool shouldRepaint(covariant _CheckPainter oldDelegate) =>
      oldDelegate.color != color ||
      oldDelegate.progress != progress ||
      oldDelegate.strokeWidth != strokeWidth;
}

/// Small indeterminate arc for a running tool/status. Respects reduced motion
/// and paints one static arc when animations are disabled.
class DshVectorProgressArc extends StatefulWidget {
  const DshVectorProgressArc({
    super.key,
    required this.color,
    this.size = 14,
    this.strokeWidth = 1.8,
  });

  final Color color;
  final double size;
  final double strokeWidth;

  @override
  State<DshVectorProgressArc> createState() => _DshVectorProgressArcState();
}

class _DshVectorProgressArcState extends State<DshVectorProgressArc>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _controller.stop();
      _controller.value = 0;
    } else if (!_controller.isAnimating) {
      _controller.repeat();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: widget.size,
      height: widget.size,
      child: AnimatedBuilder(
        animation: _controller,
        builder: (_, _) => CustomPaint(
          painter: _ArcPainter(
            color: widget.color,
            progress: _controller.value,
            strokeWidth: widget.strokeWidth,
            staticPaint: MediaQuery.disableAnimationsOf(context),
          ),
        ),
      ),
    );
  }
}

class _ArcPainter extends CustomPainter {
  const _ArcPainter({
    required this.color,
    required this.progress,
    required this.strokeWidth,
    required this.staticPaint,
  });

  final Color color;
  final double progress;
  final double strokeWidth;
  final bool staticPaint;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.round;
    if (staticPaint) {
      canvas.drawArc(
        rect.deflate(strokeWidth / 2),
        -math.pi / 2,
        math.pi * 0.55,
        false,
        paint,
      );
      return;
    }
    final start = progress * math.pi * 2;
    canvas.drawArc(
      rect.deflate(strokeWidth / 2),
      start,
      math.pi * 0.72,
      false,
      paint,
    );
  }

  @override
  bool shouldRepaint(covariant _ArcPainter oldDelegate) =>
      oldDelegate.color != color ||
      oldDelegate.progress != progress ||
      oldDelegate.strokeWidth != strokeWidth ||
      oldDelegate.staticPaint != staticPaint;
}

/// Thin trim-path sweep used by the reconnect/repair bar. It keeps the same
/// height as the bar, so connection changes do not cause layout jumps.
class DshReconnectSweep extends StatefulWidget {
  const DshReconnectSweep({
    super.key,
    required this.color,
    this.height = 2,
  });

  final Color color;
  final double height;

  @override
  State<DshReconnectSweep> createState() => _DshReconnectSweepState();
}

class _DshReconnectSweepState extends State<DshReconnectSweep>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1200),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _controller.stop();
      _controller.value = 0.65;
    } else if (!_controller.isAnimating) {
      _controller.repeat();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final staticPaint = MediaQuery.disableAnimationsOf(context);
    return SizedBox(
      height: widget.height,
      width: double.infinity,
      child: AnimatedBuilder(
        animation: _controller,
        builder: (_, _) => CustomPaint(
          painter: _SweepPainter(
            color: widget.color,
            progress: _controller.value,
            staticPaint: staticPaint,
          ),
        ),
      ),
    );
  }
}

class _SweepPainter extends CustomPainter {
  const _SweepPainter({
    required this.color,
    required this.progress,
    required this.staticPaint,
  });

  final Color color;
  final double progress;
  final bool staticPaint;

  @override
  void paint(Canvas canvas, Size size) {
    final track = Paint()
      ..color = color.withValues(alpha: 0.18)
      ..strokeWidth = size.height
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(
      Offset(0, size.height / 2),
      Offset(size.width, size.height / 2),
      track,
    );
    final paint = Paint()
      ..color = color
      ..strokeWidth = size.height
      ..strokeCap = StrokeCap.round;
    if (staticPaint) {
      canvas.drawLine(
        Offset(0, size.height / 2),
        Offset(size.width * 0.45, size.height / 2),
        paint,
      );
      return;
    }
    final segment = size.width * 0.32;
    final start = (size.width + segment) * progress - segment;
    final left = start.clamp(0.0, size.width);
    final right = (start + segment).clamp(0.0, size.width);
    if (right > left) {
      canvas.drawLine(
        Offset(left, size.height / 2),
        Offset(right, size.height / 2),
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _SweepPainter oldDelegate) =>
      oldDelegate.color != color ||
      oldDelegate.progress != progress ||
      oldDelegate.staticPaint != staticPaint;
}

/// Tier 1 icon morph. Uses morphnext's contour engine (no shader) and falls
/// back to a plain Icon when animations are disabled.
class DshMorphIcon extends StatelessWidget {
  const DshMorphIcon({
    super.key,
    required this.icon,
    this.size = 22,
    this.color,
    this.semanticLabel,
  });

  final IconData icon;
  final double size;
  final Color? color;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.disableAnimationsOf(context)) {
      return Icon(icon, size: size, color: color, semanticLabel: semanticLabel);
    }
    return AnimatedMorphIcon(
      icon: icon,
      engine: MorphEngine.contour,
      size: size,
      color: color,
      semanticLabel: semanticLabel,
    );
  }
}
