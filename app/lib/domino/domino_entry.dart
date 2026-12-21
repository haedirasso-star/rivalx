import 'package:flutter/material.dart';

import '../core/app_state.dart';
import 'controller.dart';
import 'table_screen.dart';
import '../tawla/tawla_entry.dart';
import '../discs/discs_screen.dart' show openDiscsMatch;
import '../cards/cards_entry.dart';

/// Opens the table for a UT match the server is running for this challenge.
Future<void> openDominoMatch(BuildContext context, String matchId, {bool replace = false}) async {
  final app = AppScope.read(context);
  final ctrl = OnlineDomino(app: app, matchId: matchId);
  ctrl.connect();
  final route = MaterialPageRoute<void>(builder: (_) => DominoTableScreen(controller: ctrl));
  if (replace) {
    await Navigator.of(context).pushReplacement(route);
  } else {
    await Navigator.of(context).push(route);
  }
  // the table finishes its exit animation first, then the controller is released
  Future.delayed(const Duration(seconds: 2), ctrl.dispose);
  await app.refreshProfile();
}

/// A free game against the computer.
Future<void> openDominoPractice(BuildContext context, {required int level, required int target, int need = 1}) async {
  final app = AppScope.read(context);
  final ctrl = LocalDomino(level: level, target: target, need: need, myName: app.username, myAvatar: app.avatar);
  await Navigator.of(context).push(MaterialPageRoute<void>(
    builder: (_) => DominoTableScreen(controller: ctrl, onPlayAgain: ctrl.restart),
  ));
  Future.delayed(const Duration(seconds: 2), ctrl.dispose);
}

/// Opens the right table for a server match of an in-app game.
Future<void> openInAppMatch(BuildContext context, String game, String matchId, {bool replace = false}) {
  if (game == 'tawla') return openTawlaMatch(context, matchId, replace: replace);
  if (game == 'cards51') return openCardsMatch(context, matchId, replace: replace);
  if (game == 'discs3') return openDiscsMatch(context, matchId, replace: replace);
  return openDominoMatch(context, matchId, replace: replace);
}
