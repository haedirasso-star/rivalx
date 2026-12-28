import 'dart:convert';

import 'package:flutter/material.dart';

import '../domino/domino_entry.dart' show openInAppMatch;
import 'app_state.dart';
import 'browser.dart';
import 'nakama.dart';

/// The dashboard opens the app in a window of its own page to look at a match: the same table
/// the players see, read only. There is no sign-in and no line to the server here; the
/// dashboard passes on each view it is given ({op, data}). Null in the normal app.
Widget? watchTable(AppState app) {
  final game = browserWatch((text) {
    try {
      final m = (jsonDecode(text) as Map).cast<String, dynamic>();
      app.show(MatchData(WatchHome.id, (m['op'] as num).toInt(), (m['data'] as Map).cast<String, dynamic>(), null));
    } catch (_) {
      // not a view: nothing to show
    }
  });
  if (game.isEmpty) return null;
  app.watching = true;
  AppState.fakeServer = (id, _) async => {};
  return WatchHome(game: game);
}

class WatchHome extends StatefulWidget {
  const WatchHome({super.key, required this.game});
  final String game;

  /// One window shows one match, so it needs no real number.
  static const id = 'watched';
  @override
  State<WatchHome> createState() => _WatchHomeState();
}

class _WatchHomeState extends State<WatchHome> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      await openInAppMatch(context, widget.game, WatchHome.id);
      browserUnwatch();
    });
  }

  @override
  Widget build(BuildContext context) => const ColoredBox(color: Color(0xFF0B0806));
}
