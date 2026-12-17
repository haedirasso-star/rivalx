import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// "Arena Broadcast" design tokens. One signal colour on a calm dark base.
class RxColors {
  static const ink = Color(0xFF0E0F11);
  static const surface = Color(0xFF17191C);
  static const surface2 = Color(0xFF1F2226);
  static const line = Color(0xFF2A2E33);
  static const bone = Color(0xFFF2EEE6);
  static const muted = Color(0xFF8A8F98);
  static const flare = Color(0xFFFF4A1C); // the one signal colour: play, countdown, win moments
  static const win = Color(0xFF3DDC84);
  static const gold = Color(0xFFE8C468);

  // Ludo token colours by colour index: red, green, yellow, blue.
  static const ludo = [Color(0xFFFF4A1C), Color(0xFF3DDC84), Color(0xFFE8C468), Color(0xFF4A8DFF)];
}

Color fade(Color c, double opacity) => c.withAlpha((opacity.clamp(0, 1) * 255).round());

class RxSpace {
  static const xs = 4.0, s = 8.0, m = 12.0, l = 16.0, xl = 24.0, xxl = 32.0;
}

class RxText {
  /// Big condensed numbers and the wordmark (Latin digits and letters).
  static TextStyle score(double size, {Color color = RxColors.bone}) =>
      GoogleFonts.anton(fontSize: size, color: color, height: 1.0, letterSpacing: 0.5);

  /// Headlines in Arabic and English.
  static TextStyle display(double size, {Color color = RxColors.bone, FontWeight weight = FontWeight.w800}) =>
      GoogleFonts.alexandria(fontSize: size, color: color, fontWeight: weight, height: 1.15);

  static TextStyle body(double size, {Color color = RxColors.bone, FontWeight weight = FontWeight.w400}) =>
      GoogleFonts.ibmPlexSansArabic(fontSize: size, color: color, fontWeight: weight, height: 1.45);

  /// Tabular numbers that do not jump while counting down.
  static TextStyle mono(double size, {Color color = RxColors.bone, FontWeight weight = FontWeight.w600}) =>
      GoogleFonts.ibmPlexMono(fontSize: size, color: color, fontWeight: weight);

  static TextStyle label({Color color = RxColors.muted}) =>
      GoogleFonts.ibmPlexSansArabic(fontSize: 12, color: color, fontWeight: FontWeight.w600, letterSpacing: 0.6);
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
    textTheme: GoogleFonts.ibmPlexSansArabicTextTheme(base.textTheme).apply(bodyColor: RxColors.bone, displayColor: RxColors.bone),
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
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: RxColors.surface,
      hintStyle: RxText.body(15, color: RxColors.muted),
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(6), borderSide: const BorderSide(color: RxColors.line)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(6), borderSide: const BorderSide(color: RxColors.line)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(6), borderSide: const BorderSide(color: RxColors.bone, width: 1.2)),
    ),
    bottomSheetTheme: const BottomSheetThemeData(
      backgroundColor: RxColors.surface,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(12))),
    ),
  );
}
