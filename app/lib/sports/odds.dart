import 'dart:math' as math;

import 'sports_data.dart';

/// Indicative football prices, worked out in the app (no betting company, no cost):
///
///   1. Each team's expected goals come from the league table (goals for and against per game)
///      or, without a table, from the usual home/away averages.
///   2. During the match the remaining expected goals shrink with the clock and are added to the
///      current score; a Poisson model gives the chance of every final score.
///   3. Prices = 1 / (chance x (1 + margin)), with a small drift every few seconds that is the
///      same on every phone (seeded by match and time), so the screen feels alive.
///
/// Betting itself is not open: tapping a price says it is coming soon.
class MatchOdds {
  MatchOdds._(this.markets);

  /// market id -> list of (label key, price)
  final Map<String, List<(String, double)>> markets;

  static const margin = 0.065;

  static double _pois(double l, int k) {
    var p = math.exp(-l);
    for (var i = 1; i <= k; i++) {
      p *= l / i;
    }
    return p;
  }

  /// Expected goals for both sides before kick-off.
  static (double, double) strength(Match m, Map<String, dynamic>? std) {
    double lh = 1.45, la = 1.15;
    final rows = <String, Map>{};
    for (final g in ((std?['groups'] ?? const []) as List).cast<Map>()) {
      for (final r in ((g['rows'] ?? const []) as List).cast<Map>()) {
        rows['${r['id']}'] = r;
      }
    }
    Map? find(Map<String, dynamic> t) {
      final id = '${t['id'] ?? ''}';
      for (final e in rows.entries) {
        if (id.isNotEmpty && (id.endsWith(e.key) || e.key.endsWith(id))) return e.value;
      }
      return null;
    }

    final h = find(m.home), a = find(m.away);
    double? n(dynamic v) => v is num ? v.toDouble() : double.tryParse('${v ?? ''}'.replaceAll('+', ''));
    // goals for / against per game; tables without them give goal difference and points
    double per(Map? r, String k, double d) {
      final p = n(r?['p']) ?? 0;
      if (p < 3) return d;
      final v = n(r?[k]);
      if (v != null) return v / p;
      final gd = (n(r?['gd']) ?? 0) / p, ppg = (n(r?['pts']) ?? p * 1.35) / p;
      final side = k == 'gf' ? 1 : -1;
      return (1.35 + side * gd * 0.45 + side * (ppg - 1.35) * 0.25).clamp(0.4, 3.2);
    }

    if (h != null || a != null) {
      final hAtt = per(h, 'gf', 1.35), hDef = per(h, 'ga', 1.35);
      final aAtt = per(a, 'gf', 1.35), aDef = per(a, 'ga', 1.35);
      lh = (math.sqrt(hAtt * aDef) * 1.12).clamp(0.35, 3.6);
      la = (math.sqrt(aAtt * hDef) * 0.9).clamp(0.3, 3.2);
    } else {
      // no table: a fixed tilt from the team ids so not every match shows the same prices
      final seed = '${m.id}'.codeUnits.fold<int>(7, (a, b) => (a * 31 + b) & 0x7fffffff);
      final tilt = ((seed % 100) / 100 - 0.5) * 0.8;
      lh = (1.4 + tilt).clamp(0.6, 2.4);
      la = (1.15 - tilt * 0.8).clamp(0.5, 2.2);
    }
    return (lh, la);
  }

  static int minuteOf(Match m) {
    final c = RegExp(r'(\d+)').firstMatch(m.clock);
    if (c != null) return int.parse(c.group(1)!).clamp(0, 95);
    if (m.halftime) return 45;
    return m.isLive ? 45 : 0;
  }

  static MatchOdds of(Match m, Map<String, dynamic>? std, {DateTime? now}) {
    var (lh, la) = strength(m, std);
    final gh = m.isLive || m.isDone ? (m.scoreH ?? 0) : 0;
    final ga = m.isLive || m.isDone ? (m.scoreA ?? 0) : 0;
    if (m.isLive) {
      final left = ((90 - minuteOf(m)) / 90).clamp(0.02, 1.0);
      lh *= left;
      la *= left;
    }
    // drift: the same on every phone for this match and this 8-second window
    final t = (now ?? DateTime.now()).millisecondsSinceEpoch ~/ (m.isLive ? 8000 : 60000);
    final r = math.Random('${m.id}:$t'.hashCode);
    lh *= 1 + (r.nextDouble() - 0.5) * 0.05;
    la *= 1 + (r.nextDouble() - 0.5) * 0.05;

    // chance of each final score
    double p1 = 0, px = 0, p2 = 0, over = 0, btts = 0;
    final nextH = lh / (lh + la + 1e-9);
    for (var i = 0; i <= 9; i++) {
      for (var j = 0; j <= 9; j++) {
        final p = _pois(lh, i) * _pois(la, j);
        final fh = gh + i, fa = ga + j;
        if (fh > fa) {
          p1 += p;
        } else if (fh == fa) {
          px += p;
        } else {
          p2 += p;
        }
        if (fh + fa > 2.5) over += p;
        if (fh > 0 && fa > 0) btts += p;
      }
    }
    final noMore = _pois(lh + la, 0);
    double price(double p) {
      if (p <= 0.004) return 101;
      final v = 1 / (p * (1 + margin));
      return v < 1.01 ? 1.01 : (v > 101 ? 101 : v);
    }

    return MatchOdds._({
      '1x2': [('odd_1', price(p1)), ('odd_x', price(px)), ('odd_2', price(p2))],
      'dc': [('odd_1x', price(p1 + px)), ('odd_12', price(p1 + p2)), ('odd_x2', price(px + p2))],
      'btts': [('odd_yes', price(btts)), ('odd_no', price(1 - btts))],
      'ou25': [('odd_over', price(over)), ('odd_under', price(1 - over))],
      'next': [('odd_1', price((1 - noMore) * nextH)), ('odd_none', price(noMore)), ('odd_2', price((1 - noMore) * (1 - nextH)))],
    });
  }

  static String fmt(double v) => v >= 10 ? v.toStringAsFixed(1) : v.toStringAsFixed(v >= 3 ? 2 : 3);
}
