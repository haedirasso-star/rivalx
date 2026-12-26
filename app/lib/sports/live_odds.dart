import 'dart:async';

import 'package:flutter/foundation.dart';

import '../core/app_state.dart';

/// Real prices from the server (1xBet's, through a licensed data service), renewed while a
/// football page is open. Empty when the server has none: then the app's own model is shown.
class LiveOdds extends ChangeNotifier {
  LiveOdds._();
  static final instance = LiveOdds._();

  Map<String, Map<String, dynamic>> items = const {};
  DateTime? at;

  /// Only the bookmaker's own prices are played: what has none is not shown.
  bool exact = false;
  double cut = 0; // how many percent under the bookmaker the server sells

  /// A price the app works out itself, lowered like the server lowers it (0: closed).
  double under(double v) {
    if (cut <= 0 || v <= 1) return v;
    final a = (v * (100 - cut) + 1e-6).floor() / 100, b = (v * 100 - 1e-6).ceil() / 100 - 0.01;
    final r = ((a < b ? a : b).clamp(1.01, double.infinity) * 100).round() / 100;
    return r < v ? r : 0;
  }
  String? _match; // the match whose page is open: all its markets are asked for
  Map<String, dynamic> _more = const {};
  Timer? _t;
  int _open = 0;

  void watch(AppState app) {
    _open++;
    unawaited(load(app));
    _t ??= Timer.periodic(const Duration(seconds: 20), (_) => load(app));
  }

  void openMatch(AppState app, Object? id) {
    _match = '$id';
    _more = const {};
    unawaited(load(app));
  }

  void closeMatch(Object? id) {
    if (_match != '$id') return;
    _match = null;
    _more = const {};
  }

  void leave() {
    if (--_open > 0) return;
    _t?.cancel();
    _t = null;
  }

  Future<void> load(AppState app) async {
    if (app.session == null && AppState.fakeServer == null) return;
    try {
      final r = await app.rpc('odds_live');
      items = {
        for (final e in ((r['items'] as Map?) ?? const {}).entries) '${e.key}': (e.value as Map).cast<String, dynamic>(),
      };
      exact = r['exact'] == true;
      cut = (r['cut'] as num?)?.toDouble() ?? 0;
      final open = _match;
      if (open != null && r['on'] == true) {
        final more = await app.rpc('odds_match', {'match': open});
        if (_match == open) _more = ((more['x'] as Map?) ?? const {}).cast<String, dynamic>();
      }
      final ms = (r['at'] as num?)?.toInt() ?? 0;
      at = ms > 0 ? DateTime.fromMillisecondsSinceEpoch(ms) : null;
      notifyListeners();
    } catch (_) {
      // the last prices stay; the server checks the price again before a prediction
    }
  }

  (double, double)? strength(Object? id) {
    final s = items['$id']?['s'];
    return s is List && s.length == 2 ? ((s[0] as num).toDouble(), (s[1] as num).toDouble()) : null;
  }

  double? price(Object? id, String market, String pick) {
    final open = _match == '$id';
    num? of(Object? all) {
      final picks = all is Map ? all[market] : null;
      final v = picks is Map ? picks[pick] : null;
      return v is num ? v : null;
    }

    // the open match's own answer is the newest; what it leaves out is closed
    final v = open && exact && _more.isNotEmpty ? of(_more) : ((open ? of(_more) : null) ?? of(items['$id']?['x']));
    return v?.toDouble();
  }
}
