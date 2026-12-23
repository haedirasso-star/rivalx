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
  Timer? _t;
  int _open = 0;

  void watch(AppState app) {
    _open++;
    unawaited(load(app));
    _t ??= Timer.periodic(const Duration(seconds: 20), (_) => load(app));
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
    final v = ((items['$id']?['x'] as Map?)?[market] as Map?)?[pick];
    return v is num ? v.toDouble() : null;
  }
}
