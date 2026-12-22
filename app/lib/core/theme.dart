import 'dart:ui' show FontFeature;

import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';

/// RivalX design tokens: a deep night base, warm flare for play and gold for UT.
class RxColors {
  static const ink = Color(0xFF0A1322);
  static const surface = Color(0xFF13223A);
  static const surface2 = Color(0xFF1B2E4D);
  static const line = Color(0xFF253C61);
  static const bone = Color(0xFFF6F1E6);
  static const muted = Color(0xFFA7B6CE);
  static const flare = Color(0xFFFF4A1C);
  static const flare2 = Color(0xFFFF8A3D);
  static const win = Color(0xFF34D17A);
  static const gold = Color(0xFFF5C451);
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

class RxText {
  /// Big condensed numbers and the wordmark (Latin digits and letters).
  static TextStyle score(double size, {Color color = RxColors.bone}) =>
      TextStyle(fontFamily: 'Anton', fontSize: size, color: color, height: 1.0, letterSpacing: 0.5);

  /// Headlines: Lalezar has the bold, hand-cut feel of game titles in Arabic and Latin.
  static TextStyle display(double size, {Color color = RxColors.bone, FontWeight weight = FontWeight.w800}) =>
      size >= 17 ? TextStyle(fontFamily: 'Lalezar', fontSize: size, color: color, height: 1.2) : _cairo(size, color, weight, 1.25);

  static TextStyle body(double size, {Color color = RxColors.bone, FontWeight weight = FontWeight.w400}) =>
      _cairo(size, color, weight == FontWeight.w400 ? FontWeight.w500 : weight, 1.45);

  /// Numbers that do not jump while counting.
  static TextStyle mono(double size, {Color color = RxColors.bone, FontWeight weight = FontWeight.w700}) =>
      _cairo(size, color, FontWeight.w800, 1.1).copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

  static TextStyle label({Color color = RxColors.muted}) => _cairo(12.5, color, FontWeight.w700, null);

  /// Cairo is bundled as one variable font: the weight is set on its "wght" axis.
  static TextStyle _cairo(double size, Color color, FontWeight weight, double? height) => TextStyle(
        fontFamily: 'Cairo',
        fontSize: size,
        color: color,
        height: height,
        fontWeight: weight,
        fontVariations: [FontVariation('wght', weight.value.toDouble())],
      );
}

ThemeData buildTheme() {
  final base = ThemeData(
    useMaterial3: true,
    brightness: Brightness.dark,
    scaffoldBackgroundColor: RxColors.ink,
    colorScheme: const ColorScheme.dark(
      primary: RxColors.flare,
      onPrimary: RxColors.ink,
      secondary: RxColors.win,
      surface: RxColors.surface,
      onSurface: RxColors.bone,
      error: RxColors.flare,
    ),
    splashFactory: InkRipple.splashFactory,
  );
  return base.copyWith(
    textTheme: base.textTheme.apply(fontFamily: 'Cairo', bodyColor: RxColors.bone, displayColor: RxColors.bone),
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
      titleTextStyle: RxText.display(20),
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
      dragHandleColor: Color(0x55F4F1EA),
    ),
  );
}
