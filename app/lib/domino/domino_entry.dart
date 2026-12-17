import 'package:flutter/material.dart';

import '../core/app_state.dart';
import 'controller.dart';
import 'table_screen.dart';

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
  ctrl.dispose();
  await app.refreshProfile();
}

/// A free game against the computer.
Future<void> openDominoPractice(BuildContext context, {required int level, required int target}) async {
  final app = AppScope.read(context);
  final ctrl = LocalDomino(level: level, target: target, myName: app.username, myAvatar: app.avatar);
  await Navigator.of(context).push(MaterialPageRoute<void>(
    builder: (_) => DominoTableScreen(controller: ctrl, onPlayAgain: ctrl.restart),
  ));
  ctrl.dispose();
}
