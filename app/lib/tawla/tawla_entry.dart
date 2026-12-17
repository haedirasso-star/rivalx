import 'package:flutter/material.dart';

import '../core/app_state.dart';
import 'controller.dart';
import 'table_screen.dart';

Future<void> openTawlaMatch(BuildContext context, String matchId, {bool replace = false}) async {
  final app = AppScope.read(context);
  final ctrl = OnlineTawla(app: app, matchId: matchId);
  ctrl.connect();
  final route = MaterialPageRoute<void>(builder: (_) => TawlaTableScreen(controller: ctrl));
  if (replace) {
    await Navigator.of(context).pushReplacement(route);
  } else {
    await Navigator.of(context).push(route);
  }
  Future.delayed(const Duration(seconds: 2), ctrl.dispose);
  await app.refreshProfile();
}

Future<void> openTawlaPractice(BuildContext context, {required int level, required int target}) async {
  final app = AppScope.read(context);
  final ctrl = LocalTawla(level: level, target: target, myName: app.username, myAvatar: app.avatar);
  await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => TawlaTableScreen(controller: ctrl, onPlayAgain: ctrl.restart)));
  Future.delayed(const Duration(seconds: 2), ctrl.dispose);
}
