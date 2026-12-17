import 'package:flutter/material.dart';

import '../core/app_state.dart';
import 'controller.dart';
import 'table_screen.dart';

Future<void> openCardsMatch(BuildContext context, String matchId, {bool replace = false}) async {
  final app = AppScope.read(context);
  final ctrl = OnlineCards(app: app, matchId: matchId);
  ctrl.connect();
  final route = MaterialPageRoute<void>(builder: (_) => CardsTableScreen(controller: ctrl));
  if (replace) {
    await Navigator.of(context).pushReplacement(route);
  } else {
    await Navigator.of(context).push(route);
  }
  Future.delayed(const Duration(seconds: 2), ctrl.dispose);
  await app.refreshProfile();
}

/// variant 'c51' or 'kon'; need 2 = best of three.
Future<void> openCardsPractice(BuildContext context, {required String variant, required int need, required int level}) async {
  final app = AppScope.read(context);
  final ctrl = LocalCards(variant: variant, need: need, level: level, myName: app.username, myAvatar: app.avatar);
  await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => CardsTableScreen(controller: ctrl, onPlayAgain: ctrl.restart)));
  Future.delayed(const Duration(seconds: 2), ctrl.dispose);
}
