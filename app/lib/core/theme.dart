import 'dart:ui' show FontFeature;

import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';

/// The fixed dark set: for what is always dark (the game tables, words over pictures).
class RxDark {
  static const ink = Color(0xFF000000);
  static const surface = Color(0xFF141416);
  static const surface2 = Color(0xFF202024);
  static const line = Color(0xFF2B2B30);
  static const bone = Color(0xFFF5F5F7);
  static const muted = Color(0xFFA1A1AA);
  static const flare = RxColors.flare;
  static const flare2 = Color(0xFFFF8A3D);
  static const win = Color(0xFF34D17A);
  static const gold = Color(0xFFF5C451);
  static const sky = RxColors.sky;
  static const ludo = RxColors.ludo;
  static const playGradient = RxColors.playGradient;
  static const goldGradient = RxColors.goldGradient;
}

/// RivalX design tokens. The app is black; the player can switch to white in the account page,
/// and every colour here follows that choice.
class RxColors {
  static bool dark = true;

  static Color get ink => dark ? RxDark.ink : const Color(0xFFF2F3F6);
  static Color get surface => dark ? RxDark.surface : const Color(0xFFFFFFFF);
  static Color get surface2 => dark ? RxDark.surface2 : const Color(0xFFE8EAF0);
  static Color get line => dark ? RxDark.line : const Color(0xFFDADDE5);
  static Color get bone => dark ? RxDark.bone : const Color(0xFF14161B);
  static Color get muted => dark ? RxDark.muted : const Color(0xFF5C6370);
  static Color get flare2 => dark ? RxDark.flare2 : const Color(0xFFCC420B);
  static Color get win => dark ? RxDark.win : const Color(0xFF0E8A4B);
  static Color get gold => dark ? RxDark.gold : const Color(0xFF9A6700);

  /// A faint wash over the page: white on black, black on white.
  static Color tint(int alpha) => (dark ? const Color(0xFFFFFFFF) : const Color(0xFF000000)).withAlpha(alpha);

  static const flare = Color(0xFFFF4A1C);
  static const sky = Color(0xFF4CA6FF);

  // Ludo token colours by colour index: red, green, yellow, blue.
  static const ludo = [Color(0xFFFF4A1C), Color(0xFF3DDC84), Color(0xFFE8C468), Color(0xFF4A8DFF)];

  static const playGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFFFF6A2A), Color(0xFFFF3D17)],
  );
  static const goldGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFFFFE08A), Color(0xFFE9A92C)],
  );
}

Color fade(Color c, double opacity) => c.withAlpha((opacity.clamp(0, 1) * 255).round());

class RxSpace {
  static const xs = 4.0, s = 8.0, m = 12.0, l = 16.0, xl = 24.0, xxl = 32.0;
}

/// Soft depth for cards: a dark drop and a hairline of light on top.
const rxCardShadow = [BoxShadow(color: Color(0x66000000), blurRadius: 18, offset: Offset(0, 8))];

/// One typeface everywhere: Noto Sans Arabic (a variable font, the weight is set on its axis).
class RxText {
  /// The wordmark only.
  static TextStyle brand(double size, {Color? color}) =>
      TextStyle(fontFamily: 'Anton', fontSize: size, color: color ?? RxColors.bone, height: 1.0, letterSpacing: 0.5);

  /// Big numbers.
  static TextStyle score(double size, {Color? color}) =>
      _noto(size * 0.88, color ?? RxColors.bone, 700, 1.15).copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

  /// Headlines.
  static TextStyle display(double size, {Color? color, FontWeight weight = FontWeight.w800}) =>
      _noto(size >= 17 ? 12 + (size - 12) * 0.7 : size, color ?? RxColors.bone, 700, 1.35);

  static TextStyle body(double size, {Color? color, FontWeight weight = FontWeight.w400}) =>
      _noto(size, color ?? RxColors.bone, _w(weight), 1.5);

  /// Numbers that do not jump while counting.
  static TextStyle mono(double size, {Color? color, FontWeight weight = FontWeight.w700}) =>
      _noto(size, color ?? RxColors.bone, 700, 1.2).copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

  static TextStyle label({Color? color}) => _noto(12.5, color ?? RxColors.muted, 600, 1.4);

  static int _w(FontWeight w) => switch (w.value) { >= 900 => 700, 800 => 650, 700 => 600, 600 => 500, _ => 450 };

  static TextStyle _noto(double size, Color color, int weight, double height) => TextStyle(
        fontFamily: 'Noto Sans Arabic',
        fontSize: size,
        color: color,
        height: height,
        fontWeight: weight >= 650 ? FontWeight.w700 : (weight >= 550 ? FontWeight.w600 : FontWeight.w500),
        fontVariations: [FontVariation('wght', weight.toDouble())],
        leadingDistribution: TextLeadingDistribution.even,
      );
}

/// The same styles for what is always dark (the game tables).
class RxTextDark {
  static TextStyle score(double size, {Color color = RxDark.bone}) => RxText.score(size, color: color);
  static TextStyle display(double size, {Color color = RxDark.bone, FontWeight weight = FontWeight.w800}) => RxText.display(size, color: color, weight: weight);
  static TextStyle body(double size, {Color color = RxDark.bone, FontWeight weight = FontWeight.w400}) => RxText.body(size, color: color, weight: weight);
  static TextStyle mono(double size, {Color color = RxDark.bone, FontWeight weight = FontWeight.w700}) => RxText.mono(size, color: color, weight: weight);
  static TextStyle label({Color color = RxDark.muted}) => RxText.label(color: color);
}

ThemeData buildTheme() {
  final base = ThemeData(
    useMaterial3: true,
    brightness: RxColors.dark ? Brightness.dark : Brightness.light,
    scaffoldBackgroundColor: RxColors.ink,
    colorScheme: (RxColors.dark ? const ColorScheme.dark() : const ColorScheme.light()).copyWith(
      primary: RxColors.flare,
      onPrimary: Colors.white,
      secondary: RxColors.win,
      surface: RxColors.surface,
      onSurface: RxColors.bone,
      error: RxColors.flare,
    ),
    splashFactory: InkRipple.splashFactory,
  );
  return base.copyWith(
    textTheme: base.textTheme.apply(fontFamily: 'Noto Sans Arabic', bodyColor: RxColors.bone, displayColor: RxColors.bone),
    // swipe from the edge to go back, on Android as on iPhone
    pageTransitionsTheme: const PageTransitionsTheme(builders: {
      TargetPlatform.android: CupertinoPageTransitionsBuilder(),
      TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
    }),
    appBarTheme: AppBarTheme(
      backgroundColor: RxColors.ink,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: RxText.display(19),
      iconTheme: const IconThemeData(color: RxColors.bone),
    ),
    dividerTheme: const DividerThemeData(color: RxColors.line, thickness: 1, space: 1),
    snackBarTheme: SnackBarThemeData(
      backgroundColor: RxColors.surface2,
      contentTextStyle: RxText.body(14),
      behavior: SnackBarBehavior.floating,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: RxColors.surface,
      hintStyle: RxText.body(15, color: RxColors.muted),
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide.none),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide.none),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: const BorderSide(color: RxColors.flare, width: 1.4)),
    ),
    bottomSheetTheme: const BottomSheetThemeData(
      backgroundColor: RxColors.surface,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(26))),
      showDragHandle: true,
      dragHandleColor: RxColors.tint(0x55),
    ),
  );
}
