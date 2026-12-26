import 'package:flutter/foundation.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../widgets/common.dart' show fmtIqd;
import 'odds.dart';

/// Free points for football predictions: a present every day, for fun and for the weekly list.
/// They are never bought, sent or turned into dinars, and have nothing to do with the wallet.
class Points extends ChangeNotifier {
  Points._();
  static final instance = Points._();

  int? points;
  int daily = 1000, min = 10;
  final _open = <String, bool>{};
  List<Map<String, dynamic>>? items;
  List<Map<String, dynamic>> top = const [];

  static List<Map<String, dynamic>> _maps(dynamic l) => ((l as List?) ?? const []).whereType<Map>().map((m) => m.cast<String, dynamic>()).toList();

  /// Gives today's points and judges finished matches on the way. Returns what was given now.
  Future<int> load(AppState app) async {
    final r = await app.rpc('pred_home');
    points = (r['points'] as num?)?.toInt() ?? 0;
    daily = (r['daily'] as num?)?.toInt() ?? daily;
    min = (r['min'] as num?)?.toInt() ?? min;
    for (final MapEntry(:key, :value) in ((r['open'] as Map?) ?? const {}).entries) {
      _open['$key'] = value != false;
    }
    items = _maps(r['items']);
    top = _maps(r['top']);
    notifyListeners();
    return (r['gave'] as num?)?.toInt() ?? 0;
  }

  /// The dashboard can stop the predictions of one sport: 'football' or 'race'.
  bool closed(String sport) => _open[sport] == false;
  void setOpen(String sport, bool on) {
    if (closed(sport) == !on) return;
    _open[sport] = on;
    notifyListeners();
  }

  /// The server's answer when a sport is stopped or its limit is reached; null for others.
  String? refused(Strings s, String why, String sport) {
    if (why.contains('closed for now')) {
      setOpen(sport, false);
      return s.t('pd_closed');
    }
    if (why.contains('not fresh')) return s.t('pd_stale');
    if (why.contains('no price from')) return s.t('odds_none');
    final m = RegExp(r'over the limit, at most (\d+)').firstMatch(why);
    if (m == null) return null;
    final most = int.parse(m[1]!);
    return most < min ? s.t('pd_full') : '${s.t('pd_most_now')} ${fmtIqd(most)} ${s.t('pd_point')}';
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
