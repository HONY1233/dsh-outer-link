import 'dart:ui';

import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// Three glass tiers from the beautification spec.
///
/// G1 samples the backdrop; G2/G3 are pure paint so long lists never pay for a
/// blur per card. Only the top layer of a screen should be G1.
enum DshGlassLevel { g1, g2, g3 }

/// User-facing intensity. `full` enables all tiers, `overlays` keeps only G1,
/// and `off` renders every surface solid.
enum DshGlassStrength {
  full('full', '全玻璃'),
  overlays('overlays', '仅悬浮层'),
  off('off', '关闭');

  const DshGlassStrength(this.value, this.label);

  final String value;
  final String label;

  static DshGlassStrength parse(Object? raw) {
    final value = raw?.toString();
    for (final strength in values) {
      if (strength.value == value) return strength;
    }
    return DshGlassStrength.full;
  }
}

/// Persisted by the Kotlin host (`UiPrefs.glassStrength`) and read during
/// `bridge.ready()`, so the choice survives process restarts without adding a
/// Flutter preferences plugin.
final ValueNotifier<DshGlassStrength> dshGlassStrength =
    ValueNotifier<DshGlassStrength>(DshGlassStrength.full);

abstract final class DshGlassPolicy {
  /// Goldens and widget tests flip this so glass renders as solid paint.
  static bool debugDisable = false;

  static DshGlassStrength get strength => dshGlassStrength.value;

  static bool get solid =>
      debugDisable || dshGlassStrength.value == DshGlassStrength.off;

  static bool allows(DshGlassLevel level) {
    if (debugDisable) return false;
    switch (dshGlassStrength.value) {
      case DshGlassStrength.full:
        return true;
      case DshGlassStrength.overlays:
        return level == DshGlassLevel.g1;
      case DshGlassStrength.off:
        return false;
    }
  }
}

/// The page backdrop: near-black base plus static ambient light. G1/G2 need
/// something behind them to read as glass; on a flat #0F1217 they would look
/// like grey blocks.
class DshBackdrop extends StatelessWidget {
  const DshBackdrop({super.key, required this.child});

  final Widget child;

  static const _top = LinearGradient(
    begin: Alignment.topCenter,
    end: Alignment.bottomCenter,
    colors: [Color(0x0D9CC4FF), Color(0x000F1217)],
  );

  static const _bottom = LinearGradient(
    begin: Alignment.bottomCenter,
    end: Alignment.topCenter,
    colors: [Color(0x098FD5A6), Color(0x000F1217)],
  );

  @override
  Widget build(BuildContext context) {
    final blur = !DshGlassPolicy.debugDisable;
    return Stack(
      fit: StackFit.expand,
      children: [
        const ColoredBox(color: DshColors.background),
        const DecoratedBox(
          decoration: BoxDecoration(gradient: _top),
          child: SizedBox.expand(),
        ),
        const DecoratedBox(
          decoration: BoxDecoration(gradient: _bottom),
          child: SizedBox.expand(),
        ),
        if (blur) ...[
          Positioned(
            top: -180,
            left: -120,
            right: -80,
            height: 540,
            child: IgnorePointer(
              child: RepaintBoundary(
                child: ImageFiltered(
                  imageFilter: ImageFilter.blur(sigmaX: 70, sigmaY: 70),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: RadialGradient(
                        radius: 0.8,
                        colors: [
                          DshColors.primary.withValues(alpha: 0.055),
                          DshColors.primary.withValues(alpha: 0),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
          Positioned(
            bottom: -200,
            right: -140,
            width: 460,
            height: 460,
            child: IgnorePointer(
              child: RepaintBoundary(
                child: ImageFiltered(
                  imageFilter: ImageFilter.blur(sigmaX: 70, sigmaY: 70),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: RadialGradient(
                        radius: 0.8,
                        colors: [
                          DshColors.success.withValues(alpha: 0.035),
                          DshColors.success.withValues(alpha: 0),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
        child,
      ],
    );
  }
}

/// A single glass surface.
///
/// [color] overrides the tint (for user bubbles, running cards, warning
/// banners). [borderColor] replaces the gradient hairline when a component has
/// its own semantic border, e.g. running = success.
class DshGlass extends StatelessWidget {
  const DshGlass({
    super.key,
    required this.child,
    this.level = DshGlassLevel.g2,
    this.radius = DshRadius.card,
    this.borderRadius,
    this.padding,
    this.color,
    this.borderColor,
    this.blurSigma = 16,
  });

  final Widget child;
  final DshGlassLevel level;
  final double radius;
  final BorderRadius? borderRadius;
  final EdgeInsetsGeometry? padding;
  final Color? color;
  final Color? borderColor;
  final double blurSigma;

  static const _border = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0x1AFFFFFF), Color(0x599CC4FF), DshColors.outline],
    stops: [0, 0.18, 1],
  );

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<DshGlassStrength>(
      valueListenable: dshGlassStrength,
      builder: (context, strength, _) => _build(context, strength),
    );
  }

  Widget _build(BuildContext context, DshGlassStrength strength) {
    final highContrast = MediaQuery.maybeOf(context)?.highContrast ?? false;
    final shape = borderRadius ?? BorderRadius.circular(radius);
    final opaque =
        highContrast ||
        DshGlassPolicy.solid ||
        (strength == DshGlassStrength.overlays && level != DshGlassLevel.g1);

    final base =
        color ??
        switch (level) {
          DshGlassLevel.g1 => DshColors.surface.withValues(alpha: 0.78),
          DshGlassLevel.g2 => DshColors.surface.withValues(alpha: 0.84),
          DshGlassLevel.g3 => DshColors.surface.withValues(alpha: 0.94),
        };
    final tint = opaque ? Color.alphaBlend(base, DshColors.surface) : base;
    final border = borderColor ?? (opaque ? DshColors.outline : null);

    final content = Container(
      decoration: BoxDecoration(
        color: tint,
        borderRadius: shape,
        border: border == null ? null : Border.all(color: border),
      ),
      child: Material(
        type: MaterialType.transparency,
        child: padding == null
            ? child
            : Padding(padding: padding!, child: child),
      ),
    );

    Widget surface;
    if (border != null) {
      surface = content;
    } else {
      surface = Container(
        padding: const EdgeInsets.all(1),
        decoration: BoxDecoration(borderRadius: shape, gradient: _border),
        child: content,
      );
    }

    if (!opaque && level == DshGlassLevel.g1) {
      surface = ClipRRect(
        borderRadius: shape,
        child: BackdropFilter(
          filter: ImageFilter.blur(
            sigmaX: blurSigma,
            sigmaY: blurSigma,
            tileMode: TileMode.clamp,
          ),
          child: surface,
        ),
      );
    }
    // Keep InkWell splashes and ExpansionTile backgrounds inside the shape.
    return ClipRRect(borderRadius: shape, child: surface);
  }
}

/// A standard AppBar with the G1 treatment. In solid/off mode it falls back to
/// the exact old opaque bar so goldens and layout stay unchanged.
class DshGlassAppBar extends StatelessWidget implements PreferredSizeWidget {
  const DshGlassAppBar({
    super.key,
    this.leading,
    this.title,
    this.actions,
    this.bottom,
    this.titleSpacing,
    this.centerTitle,
  });

  final Widget? leading;
  final Widget? title;
  final List<Widget>? actions;
  final PreferredSizeWidget? bottom;
  final double? titleSpacing;
  final bool? centerTitle;

  @override
  Size get preferredSize =>
      Size.fromHeight(kToolbarHeight + (bottom?.preferredSize.height ?? 0));

  @override
  Widget build(BuildContext context) {
    final bar = AppBar(
      leading: leading,
      title: title,
      actions: actions,
      bottom: bottom,
      titleSpacing: titleSpacing,
      centerTitle: centerTitle,
      backgroundColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
    );
    final highContrast = MediaQuery.maybeOf(context)?.highContrast ?? false;
    if (highContrast || !DshGlassPolicy.allows(DshGlassLevel.g1)) {
      return AppBar(
        leading: leading,
        title: title,
        actions: actions,
        bottom: bottom,
        titleSpacing: titleSpacing,
        centerTitle: centerTitle,
        backgroundColor: DshColors.background,
      );
    }
    return ClipRect(
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 16, sigmaY: 16),
        child: ColoredBox(
          color: DshColors.surface.withValues(alpha: 0.78),
          child: bar,
        ),
      ),
    );
  }
}

const _sheetHandle = SizedBox(
  width: 32,
  height: 4,
  child: DecoratedBox(
    decoration: BoxDecoration(
      color: Color(0x669AA7B8),
      borderRadius: BorderRadius.all(Radius.circular(2)),
    ),
  ),
);

/// Glass bottom sheet. Replaces `showModalBottomSheet` so the sheet body and
/// its drag handle share one G1 surface.
Future<T?> showDshSheet<T>({
  required BuildContext context,
  required WidgetBuilder builder,
  bool isScrollControlled = false,
  bool showDragHandle = false,
}) {
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: isScrollControlled,
    backgroundColor: Colors.transparent,
    barrierColor: Colors.black54,
    elevation: 0,
    builder: (sheetContext) => DshGlass(
      level: DshGlassLevel.g1,
      borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (showDragHandle)
            const Padding(
              padding: EdgeInsets.only(top: 10, bottom: 4),
              child: _sheetHandle,
            ),
          builder(sheetContext),
        ],
      ),
    ),
  );
}

/// Glass dialog. All app dialogs go through this so the transparent
/// `DialogTheme` used by [buildDshTheme] never leaves an unbacked surface.
Future<T?> showDshDialog<T>({
  required BuildContext context,
  required WidgetBuilder builder,
}) {
  return showDialog<T>(
    context: context,
    barrierColor: Colors.black54,
    builder: (dialogContext) => Dialog(
      backgroundColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      insetPadding: const EdgeInsets.symmetric(horizontal: 28, vertical: 24),
      child: DshGlass(
        level: DshGlassLevel.g1,
        radius: 20,
        child: Theme(
          data: Theme.of(dialogContext).copyWith(
            dialogTheme: Theme.of(dialogContext).dialogTheme.copyWith(
              backgroundColor: Colors.transparent,
              surfaceTintColor: Colors.transparent,
              elevation: 0,
              insetPadding: EdgeInsets.zero,
            ),
          ),
          child: builder(dialogContext),
        ),
      ),
    ),
  );
}
