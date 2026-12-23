import 'package:flutter/foundation.dart';

import '../core/app_state.dart';
import 'odds.dart';

/// Free points for football predictions: a present every day, for fun and for the weekly list.
/// They are never bought, sent or turned into dinars, and have nothing to do with the wallet.
class Points extends ChangeNotifier {
  Points._();
  static final instance = Points._();

  int? points;
  int daily = 1000, min = 10;
  List<Map<String, dynamic>>? items;
  List<Map<String, dynamic>> top = const [];

  static List<Map<String, dynamic>> _maps(dynamic l) => ((l as List?) ?? const []).whereType<Map>().map((m) => m.cast<String, dynamic>()).toList();

  /// Gives today's points and judges finished matches on the way. Returns what was given now.
  Future<int> load(AppState app) async {
    final r = await app.rpc('pred_home');
    points = (r['points'] as num?)?.toInt() ?? 0;
    daily = (r['daily'] as num?)?.toInt() ?? daily;
    min = (r['min'] as num?)?.toInt() ?? min;
    items = _maps(r['items']);
    top = _maps(r['top']);
    notifyListeners();
    return (r['gave'] as num?)?.toInt() ?? 0;
  }

  void set(int v) {
    points = v;
    notifyListeners();
  }

  void add(Map<String, dynamic> item) {
    items = [item, ...?items];
    notifyListeners();
  }

  void clear() {
    points = null;
    items = null;
    top = const [];
  }

  static final _ar = <String, String>{
    for (final m in MatchOdds.buildMarkets(1.5, 1.2))
      for (final p in m.picks) '${m.id}|${p.en}': p.ar,
  };

  static String pickLabel(String market, String pick, bool isAr) => isAr ? (_ar['$market|$pick'] ?? pick) : pick;
}
