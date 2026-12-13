import 'package:material_ui/material_ui.dart';

/// Fixed dark tokens shared with the Compose design module. Dynamic color is
/// intentionally disabled so screenshots and goldens stay stable.
abstract final class DshColors {
  static const background = Color(0xFF0F1217);
  static const surface = Color(0xFF171C24);
  static const surfaceHigh = Color(0xFF202733);
  static const sunken = Color(0xFF0B0E13);
  static const outline = Color(0xFF334052);
  static const primary = Color(0xFF9CC4FF);
  static const onPrimary = Color(0xFF06284A);
  static const text = Color(0xFFE8EDF5);
  static const textMuted = Color(0xFF9AA7B8);
  static const danger = Color(0xFFFFB4AB);
  static const success = Color(0xFF8FD5A6);
  static const warning = Color(0xFFF0C674);
}

/// One spacing scale. Card inset and list gap are optical exceptions: with a
/// 1px border they land on the same 4pt rhythm as 16 and 12.
abstract final class DshSpace {
  static const xxs = 2.0;
  static const xs = 4.0;
  static const sm = 6.0;
  static const md = 8.0;
  static const lg = 12.0;
  static const xl = 16.0;
  static const xxl = 20.0;
  static const xxxl = 24.0;
  static const huge = 32.0;
  static const cardInset = 14.0;
  static const listGap = 10.0;
  static const screen = 16.0;
}

abstract final class DshRadius {
  static const card = 16.0;
  static const input = 12.0;
  static const inner = 8.0;
  static const pill = 99.0;
}

abstract final class DshMotion {
  static const turn = Duration(milliseconds: 80);
  static const fast = Duration(milliseconds: 120);
  static const base = Duration(milliseconds: 180);
  static const scroll = Duration(milliseconds: 160);
  static const caret = Duration(milliseconds: 900);
}

const dshGap = SizedBox(height: 12);
const dshGapSmall = SizedBox(height: 6);

ThemeData buildDshTheme() {
  final scheme = const ColorScheme.dark(
    primary: DshColors.primary,
    onPrimary: DshColors.onPrimary,
    surface: DshColors.surface,
    onSurface: DshColors.text,
    surfaceContainerHighest: DshColors.surfaceHigh,
    outline: DshColors.outline,
    error: DshColors.danger,
  );

  const textTheme = TextTheme(
    headlineMedium: TextStyle(
      fontSize: 28,
      height: 1.2,
      fontWeight: FontWeight.w700,
      letterSpacing: -0.4,
    ),
    headlineSmall: TextStyle(
      fontSize: 24,
      height: 1.25,
      fontWeight: FontWeight.w700,
    ),
    titleLarge: TextStyle(
      fontSize: 20,
      height: 1.3,
      fontWeight: FontWeight.w600,
    ),
    titleMedium: TextStyle(
      fontSize: 16,
      height: 1.35,
      fontWeight: FontWeight.w600,
    ),
    titleSmall: TextStyle(
      fontSize: 14,
      height: 1.4,
      fontWeight: FontWeight.w600,
    ),
    bodyLarge: TextStyle(fontSize: 15, height: 1.55),
    bodyMedium: TextStyle(fontSize: 13, height: 1.45),
    bodySmall: TextStyle(fontSize: 12, height: 1.4),
    labelLarge: TextStyle(
      fontSize: 14,
      height: 1.3,
      fontWeight: FontWeight.w600,
    ),
    labelMedium: TextStyle(
      fontSize: 12,
      height: 1.3,
      fontWeight: FontWeight.w500,
    ),
    labelSmall: TextStyle(fontSize: 11, height: 1.3),
  );

  return ThemeData(
    useMaterial3: true,
    brightness: Brightness.dark,
    colorScheme: scheme,
    textTheme: textTheme,
    scaffoldBackgroundColor: DshColors.background,
    focusColor: DshColors.primary.withValues(alpha: 0.12),
    hoverColor: DshColors.text.withValues(alpha: 0.04),
    highlightColor: DshColors.primary.withValues(alpha: 0.08),
    splashColor: DshColors.primary.withValues(alpha: 0.10),
    textSelectionTheme: TextSelectionThemeData(
      cursorColor: DshColors.primary,
      selectionColor: DshColors.primary.withValues(alpha: 0.26),
      selectionHandleColor: DshColors.primary,
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: DshColors.background,
      foregroundColor: DshColors.text,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      toolbarHeight: 56,
      titleTextStyle: TextStyle(
        color: DshColors.text,
        fontSize: 17,
        fontWeight: FontWeight.w600,
      ),
    ),
    cardTheme: CardThemeData(
      color: DshColors.surface,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DshRadius.card),
        side: const BorderSide(color: DshColors.outline),
      ),
    ),
    dividerTheme: const DividerThemeData(
      color: DshColors.outline,
      thickness: 1,
      space: 1,
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: DshColors.surface,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      hintStyle: const TextStyle(color: DshColors.textMuted, fontSize: 14),
      labelStyle: const TextStyle(color: DshColors.textMuted, fontSize: 13),
      errorStyle: const TextStyle(color: DshColors.danger, fontSize: 12),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(DshRadius.input),
        borderSide: const BorderSide(color: DshColors.outline),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(DshRadius.input),
        borderSide: const BorderSide(color: DshColors.outline),
      ),
      disabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(DshRadius.input),
        borderSide: BorderSide(color: DshColors.outline.withValues(alpha: 0.5)),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(DshRadius.input),
        borderSide: const BorderSide(color: DshColors.primary),
      ),
      errorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(DshRadius.input),
        borderSide: const BorderSide(color: DshColors.danger),
      ),
      focusedErrorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(DshRadius.input),
        borderSide: const BorderSide(color: DshColors.danger, width: 1.5),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 48),
        padding: const EdgeInsets.symmetric(horizontal: 20),
        foregroundColor: DshColors.onPrimary,
        disabledBackgroundColor: DshColors.surfaceHigh,
        disabledForegroundColor: DshColors.textMuted,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(0, 48),
        padding: const EdgeInsets.symmetric(horizontal: 20),
        foregroundColor: DshColors.primary,
        disabledForegroundColor: DshColors.textMuted,
        side: const BorderSide(color: DshColors.outline),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        minimumSize: const Size(0, 44),
        padding: const EdgeInsets.symmetric(horizontal: 12),
        foregroundColor: DshColors.primary,
        textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
      ),
    ),
    iconButtonTheme: IconButtonThemeData(
      style: IconButton.styleFrom(minimumSize: const Size(44, 44)),
    ),
    floatingActionButtonTheme: FloatingActionButtonThemeData(
      backgroundColor: DshColors.primary,
      foregroundColor: DshColors.onPrimary,
      elevation: 0,
      highlightElevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DshRadius.card),
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      backgroundColor: DshColors.surfaceHigh,
      contentTextStyle: const TextStyle(color: DshColors.text, fontSize: 13),
      actionTextColor: DshColors.primary,
      behavior: SnackBarBehavior.floating,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DshRadius.input),
      ),
      insetPadding: const EdgeInsets.all(DshSpace.screen),
    ),
    dialogTheme: DialogThemeData(
      // Real surface is drawn by showDshDialog's DshGlass wrapper; keeping the
      // dialog itself transparent avoids a solid rectangle over the blur.
      backgroundColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      insetPadding: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      titleTextStyle: const TextStyle(
        color: DshColors.text,
        fontSize: 17,
        fontWeight: FontWeight.w600,
      ),
      contentTextStyle: const TextStyle(
        color: DshColors.text,
        fontSize: 14,
        height: 1.5,
      ),
    ),
    expansionTileTheme: const ExpansionTileThemeData(
      backgroundColor: Colors.transparent,
      collapsedBackgroundColor: Colors.transparent,
      textColor: DshColors.text,
      collapsedTextColor: DshColors.text,
      iconColor: DshColors.textMuted,
      collapsedIconColor: DshColors.textMuted,
      shape: Border(),
      collapsedShape: Border(),
      tilePadding: EdgeInsets.symmetric(horizontal: DshSpace.cardInset),
      childrenPadding: EdgeInsets.fromLTRB(
        DshSpace.cardInset,
        0,
        DshSpace.cardInset,
        DshSpace.lg,
      ),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: Colors.transparent,
      selectedColor: DshColors.primary.withValues(alpha: 0.16),
      checkmarkColor: DshColors.primary,
      side: const BorderSide(color: DshColors.outline),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(DshRadius.inner),
      ),
      labelStyle: const TextStyle(color: DshColors.text, fontSize: 13),
      secondaryLabelStyle: const TextStyle(
        color: DshColors.primary,
        fontSize: 13,
        fontWeight: FontWeight.w600,
      ),
    ),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith((states) {
        if (states.contains(WidgetState.disabled)) {
          return DshColors.textMuted.withValues(alpha: 0.4);
        }
        if (states.contains(WidgetState.selected)) return DshColors.primary;
        return DshColors.textMuted;
      }),
      trackColor: WidgetStateProperty.resolveWith((states) {
        if (states.contains(WidgetState.disabled)) {
          return DshColors.outline.withValues(alpha: 0.45);
        }
        if (states.contains(WidgetState.selected)) {
          return DshColors.primary.withValues(alpha: 0.35);
        }
        return DshColors.outline;
      }),
    ),
    progressIndicatorTheme: const ProgressIndicatorThemeData(
      color: DshColors.primary,
    ),
  );
}
