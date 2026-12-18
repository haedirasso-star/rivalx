// Renders the game screens at real phone sizes, with the app's real fonts, and saves pictures
// (run with --update-goldens). Any error thrown while building or animating fails the test.
// The pictures go to the "screens" branch so the design can be checked without a phone.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:rivalx/cards/controller.dart';
import 'package:rivalx/cards/table_screen.dart';
import 'package:rivalx/core/app_state.dart';
import 'package:rivalx/core/i18n.dart';
import 'package:rivalx/core/theme.dart';
import 'package:rivalx/discs/discs_screen.dart';
import 'package:rivalx/tawla/controller.dart';
import 'package:rivalx/tawla/table_screen.dart';

Future<void> _font(String family, String path) async {
  final f = File(path);
  if (!f.existsSync()) return;
  final loader = FontLoader(family)..addFont(Future.value(ByteData.view(f.readAsBytesSync().buffer)));
  await loader.load();
}

Future<void> loadFonts() async {
  GoogleFonts.config.allowRuntimeFetching = false;
  await _font('Anton', 'assets/fonts/Anton-Regular.ttf');
  // google_fonts asks for families named like "Cairo_700"
  for (final v in ['regular', '100', '200', '300', '500', '600', '700', '800', '900']) {
    await _font('Cairo_$v', 'test/fonts/Cairo.ttf');
  }
  await _font('Lalezar_regular', 'test/fonts/Lalezar.ttf');
  await _font('Anton_regular', 'assets/fonts/Anton-Regular.ttf');
  await _font('Roboto', 'test/fonts/Cairo.ttf');
  await _font('MaterialIcons', 'test/fonts/MaterialIcons.otf');
}

Widget host(Widget child) => AppScope(
      state: AppState(),
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: buildTheme(),
        locale: const Locale('ar'),
        supportedLocales: const [Locale('ar'), Locale('en')],
        localizationsDelegates: const [StringsDelegate(), GlobalMaterialLocalizations.delegate, GlobalWidgetsLocalizations.delegate, GlobalCupertinoLocalizations.delegate],
        home: child,
      ),
    );

Future<void> shoot(WidgetTester t, String name) async {
  await expectLater(find.byType(MaterialApp), matchesGoldenFile('goldens/$name.png'));
}

/// Runs the clock forward in small steps so animations and timers play out.
Future<void> run(WidgetTester t, int ms) async {
  for (var i = 0; i < ms ~/ 16; i++) {
    await t.pump(const Duration(milliseconds: 16));
  }
}

void main() {
  setUpAll(loadFonts);

  testWidgets('tawla: landscape table, a real dice throw, the computer answers', (t) async {
    t.view.physicalSize = const Size(2532, 1170);
    t.view.devicePixelRatio = 3;
    final c = LocalTawla(level: 1, target: 1, myName: 'Haedir', myAvatar: '');
    await t.pumpWidget(host(TawlaTableScreen(controller: c)));
    await run(t, 600);
    await shoot(t, 'tawla_start');
    // play a few turns: I roll and play the first legal moves, the computer answers
    for (var turn = 0; turn < 3; turn++) {
      final v = c.view!;
      if (v.myTurn && v.phase == 'roll') {
        c.roll();
        await run(t, 1500);
        if (turn == 0) await shoot(t, 'tawla_dice');
        var guard = 0;
        while (c.view!.myTurn && c.view!.phase == 'move' && c.view!.legal.isNotEmpty && guard++ < 6) {
          final m = c.view!.legal.first;
          c.move(m.from, m.to);
          await run(t, 500);
        }
        if (c.view!.phase == 'confirm') c.done();
      }
      // the computer's turn (it thinks in the background)
      for (var w = 0; w < 30 && !(c.view!.myTurn) && c.result == null; w++) {
        await t.runAsync(() => Future.delayed(const Duration(milliseconds: 120)));
        await run(t, 1200);
      }
      expect(c.view!.myTurn || c.result != null, true, reason: 'the computer must finish its turn');
    }
    await shoot(t, 'tawla_after');
    await t.pumpWidget(const SizedBox());
    await run(t, 2500);
    c.dispose();
  });

  testWidgets('marboot: the table, a throw from the cup, discs move', (t) async {
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    await t.pumpWidget(host(const DiscsScreen(need: 1, myName: 'Haedir', myAvatar: '', botName: 'Pro Bot')));
    await run(t, 300);
    await shoot(t, 'marboot_start');
    // let both sides throw a few times
    for (var i = 0; i < 6; i++) {
      final cup = find.byKey(const ValueKey('my_cup'));
      expect(cup, findsOneWidget);
      await t.tap(cup, warnIfMissed: false);
      await run(t, 300);
      if (i == 0) await shoot(t, 'marboot_shake');
      await run(t, 4500);
      if (i == 0) await shoot(t, 'marboot_result');
    }
    await shoot(t, 'marboot_after');
    await t.pumpWidget(const SizedBox());
    await run(t, 2000);
  });

  testWidgets('cards: the table and the hand', (t) async {
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    final c = LocalCards(variant: 'kon', need: 1, level: 1, myName: 'Haedir', myAvatar: '');
    await t.pumpWidget(host(CardsTableScreen(controller: c)));
    await run(t, 3000);
    await shoot(t, 'cards_konkan');
    await t.pumpWidget(const SizedBox());
    await run(t, 2000);
    c.dispose();
  });
}
