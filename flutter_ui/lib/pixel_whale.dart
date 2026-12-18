import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// The desktop app's pixel whale, drawn behind the blank conversation home
/// and on the startup splash.
///
/// Port of the official web decoration (`home-whale`): a 137-frame atlas of
/// 192×108 dot fields, played once over 5.7s at 24fps. The host page shows it
/// grayscale at 18% below the conversation content; on mobile the splash runs
/// it bolder and twice as fast for one complete pass before the app moves on.
/// Tapping blank space on the conversation replays it, matching the desktop's
/// blank-click trigger.
///
/// The web decoration alternates a dot fill and code-lettering fill. Mobile
/// keeps the dot fill: 7px code lettering is not readable on a phone and adds
/// a text mask pass that the dot field already represents.
/// Handle that lets a sibling overlay replay the decoration on blank taps.
///
/// The conversation list hit-tests above the canvas, so the blank-home tap
/// target lives in the page and forwards to the attached whale.
class PixelWhaleController {
  _PixelWhaleState? _state;

  /// Request one playback; ignored while already playing, loading, failed,
  /// or under reduced motion.
  void play() => _state?._play();

  bool get attached => _state != null;
}

class PixelWhale extends StatefulWidget {
  const PixelWhale({
    super.key,
    this.autoplay = true,
    this.intensity = 1,
    this.speed = 1,
    this.color = DshColors.textMuted,
    this.controller,
    this.onCompleted,
  });

  /// Play once when the atlas finishes loading, before any tap. The splash
  /// keeps this false until the platform splash is gone so the full pass is
  /// visible rather than running behind the system splash.
  final bool autoplay;

  /// Multiplies the authored ink level. The splash is bolder than the
  /// conversation background, which stays at 1.
  final double intensity;

  /// Playback rate. The splash runs at 2× so one full pass takes 2.85s; the
  /// conversation keeps the desktop timing.
  final double speed;

  final Color color;

  /// Optional external trigger for blank-space taps.
  final PixelWhaleController? controller;

  /// Called once after a complete pass, or as soon as playback is skipped
  /// (atlas load failure or reduced motion). The startup splash uses this to
  /// hold the screen for the whole animation before entering the app.
  final VoidCallback? onCompleted;

  @override
  State<PixelWhale> createState() => _PixelWhaleState();
}

class _PixelWhaleState extends State<PixelWhale>
    with SingleTickerProviderStateMixin {
  static const _atlasUrl = 'assets/branding/pixel_whale_atlas.webp';
  static const _columns = 12;
  static const _cellWidth = 192;
  static const _cellHeight = 108;
  static const _frames = 137;
  static const _duration = Duration(milliseconds: 5700);
  static const _layerOpacity = 0.30;
  static const _activeOpacity = 0.65;
  // The phone scene is ~2× smaller than the desktop's, so dots scale up to
  // stay visible; the artwork and timing are unchanged.
  static const _dotScale = 1.6;

  late final Ticker _ticker = createTicker(_tick);
  final Map<int, List<_DotBatch>> _frameCache = {};
  Uint8List? _rgba;
  int _atlasWidth = 0;
  int _atlasHeight = 0;
  ui.Image? _image;
  int? _index;
  double _fade = 0;
  bool _loading = false;
  bool _failed = false;
  bool _autoplayPending = false;
  bool _completedNotified = false;

  @override
  void initState() {
    super.initState();
    widget.controller?._state = this;
    _autoplayPending = widget.autoplay;
    if (widget.autoplay) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _play();
      });
    }
  }

  @override
  void didUpdateWidget(PixelWhale old) {
    super.didUpdateWidget(old);
    if (old.controller != widget.controller) {
      if (old.controller?._state == this) old.controller?._state = null;
      widget.controller?._state = this;
    }
    if (!old.autoplay && widget.autoplay) {
      _autoplayPending = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _play();
      });
    }
  }

  @override
  void dispose() {
    if (widget.controller?._state == this) widget.controller?._state = null;
    _ticker.dispose();
    _image?.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (_loading || _rgba != null || _failed) return;
    _loading = true;
    try {
      final data = await rootBundle.load(_atlasUrl);
      final codec = await ui.instantiateImageCodec(data.buffer.asUint8List());
      final frame = await codec.getNextFrame();
      final image = frame.image;
      final bytes = await image.toByteData(format: ui.ImageByteFormat.rawRgba);
      if (!mounted || bytes == null) {
        image.dispose();
        return;
      }
      _image = image;
      _atlasWidth = image.width;
      _atlasHeight = image.height;
      if (_atlasWidth != _cellWidth * _columns ||
          _atlasHeight !=
              _cellHeight * ((_frames + _columns - 1) ~/ _columns)) {
        _failed = true;
        return;
      }
      _rgba = bytes.buffer.asUint8List(
        bytes.offsetInBytes,
        bytes.lengthInBytes,
      );
      setState(() {});
      if (_autoplayPending) _play();
    } catch (_) {
      // Decoration only: a missing or undecodable atlas leaves the page alone,
      // but the splash must still be released rather than hang on it.
      _failed = true;
      if (_autoplayPending) _notifyCompleted();
    } finally {
      _loading = false;
    }
  }

  bool get _reducedMotion => MediaQuery.disableAnimationsOf(context);

  void _play() {
    if (!mounted) return;
    if (_failed) {
      _autoplayPending = false;
      _notifyCompleted();
      return;
    }
    if (_rgba == null) {
      _autoplayPending = true;
      _load();
      return;
    }
    _autoplayPending = false;
    if (_reducedMotion) {
      _notifyCompleted();
      return;
    }
    if (_ticker.isActive) return;
    _completedNotified = false;
    setState(() {
      _index = 0;
      _fade = 0;
    });
    _ticker.start();
  }

  void _notifyCompleted() {
    if (_completedNotified || widget.onCompleted == null) return;
    _completedNotified = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) widget.onCompleted?.call();
    });
  }

  void _tick(Duration elapsed) {
    final progress =
        elapsed.inMicroseconds * widget.speed / _duration.inMicroseconds;
    if (progress >= 1) {
      _ticker.stop();
      if (mounted) {
        setState(() {
          _index = null;
          _fade = 0;
        });
      }
      _notifyCompleted();
      return;
    }
    final next = math.min(_frames - 1, (progress * _frames).floor());
    final fade = math.min(1.0, math.min(progress * 15, (1 - progress) * 10));
    if (next != _index || fade != _fade) {
      setState(() {
        _index = next;
        _fade = fade;
      });
    }
  }

  List<_DotBatch> _batchOf(int index) {
    final cached = _frameCache[index];
    if (cached != null) return cached;
    final rgba = _rgba;
    if (rgba == null) return const [];
    final column = index % _columns;
    final row = index ~/ _columns;
    final originX = column * _cellWidth;
    final originY = row * _cellHeight;
    final buckets = <int, List<double>>{};
    for (var y = 0; y < _cellHeight; y++) {
      for (var x = 0; x < _cellWidth; x++) {
        final offset = ((originY + y) * _atlasWidth + originX + x) * 4;
        if (offset + 3 >= rgba.length) continue;
        final alpha = rgba[offset + 1];
        if (alpha < 4) continue;
        final radius = rgba[offset];
        final alphaBucket = alpha >> 5; // 0..7
        final radiusBucket = radius < 48
            ? 0
            : radius < 80
            ? 1
            : radius < 100
            ? 2
            : 3;
        final key = alphaBucket * 4 + radiusBucket;
        (buckets[key] ??= <double>[])
          ..add(x + 0.5)
          ..add(y + 0.5);
      }
    }
    final batches = <_DotBatch>[
      for (final entry in buckets.entries)
        _DotBatch(
          points: Float32List.fromList(entry.value),
          radius: switch (entry.key % 4) {
            0 => 0.11,
            1 => 0.24,
            2 => 0.35,
            _ => 0.41,
          },
          alpha: ((entry.key ~/ 4) + 0.5) / 8,
        ),
    ];
    _frameCache[index] = batches;
    return batches;
  }

  @override
  Widget build(BuildContext context) {
    final index = _index;
    return IgnorePointer(
      child: CustomPaint(
        painter: index == null || _rgba == null
            ? null
            : _WhalePainter(
                batches: _batchOf(index),
                fade: _fade,
                color: widget.color,
                intensity: widget.intensity,
              ),
        child: const SizedBox.expand(),
      ),
    );
  }
}

/// One quantized point batch: same radius and alpha share a draw call.
class _DotBatch {
  const _DotBatch({
    required this.points,
    required this.radius,
    required this.alpha,
  });

  /// Point centers in atlas cell units (192×108).
  final Float32List points;

  /// Dot radius as a fraction of one atlas cell.
  final double radius;

  /// Dot ink level 0..1 (the atlas green channel, quantized).
  final double alpha;
}

class _WhalePainter extends CustomPainter {
  _WhalePainter({
    required this.batches,
    required this.fade,
    required this.color,
    required this.intensity,
  });

  final List<_DotBatch> batches;
  final double fade;
  final Color color;
  final double intensity;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty || batches.isEmpty) return;
    // Mobile keeps the whole whale: the desktop formula grows the scene past
    // the phone width, which would cut the head and tail off.
    final sceneWidth = math.min(size.width * 0.96, 900.0);
    final sceneHeight =
        sceneWidth * _PixelWhaleState._cellHeight / _PixelWhaleState._cellWidth;
    final left = (size.width - sceneWidth) / 2;
    final top = size.height * 0.43 - sceneHeight / 2;
    final cell = sceneWidth / _PixelWhaleState._cellWidth;
    final ink =
        _PixelWhaleState._layerOpacity *
        _PixelWhaleState._activeOpacity *
        0.8 *
        fade *
        intensity;
    final paint = Paint()
      ..isAntiAlias = true
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round;
    canvas.save();
    canvas.translate(left, top);
    canvas.scale(cell);
    for (final batch in batches) {
      paint
        ..color = color.withValues(alpha: (ink * batch.alpha).clamp(0.0, 1.0))
        ..strokeWidth = batch.radius * 2 * _PixelWhaleState._dotScale;
      canvas.drawRawPoints(ui.PointMode.points, batch.points, paint);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_WhalePainter old) =>
      old.fade != fade ||
      old.batches != batches ||
      old.color != color ||
      old.intensity != intensity;
}
