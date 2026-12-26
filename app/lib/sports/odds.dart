import 'dart:math' as math;

import 'live_odds.dart';
import 'sports_data.dart';

/// Indicative football prices before kick-off, worked out in the app (no betting company).
/// Players predict with free points only: RivalX takes no bets on football.
///
///   1. Each team's expected goals come from the league table (goals for and against per game)
///      or, without a table, from the usual home/away averages.
///   2. A Poisson model gives the chance of every score, half by half (45% of goals come in the
///      first half, 55% in the second).
///   3. Every market is the sum of the scores that settle it; price = 1 / (chance x (1 + margin)).
class MatchOdds {
  MatchOdds._(this.markets);
  final List<Market> markets;

  static const margin = 0.065;

  Market get result => markets.first;

  static double _pois(double l, int k) {
    var p = math.exp(-l);
    for (var i = 1; i <= k; i++) {
      p *= l / i;
    }
    return p;
  }

  /// Expected goals for both sides.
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

  static final _cache = <String, MatchOdds>{};

  static MatchOdds of(Match m, Map<String, dynamic>? std) {
    final real = LiveOdds.instance.strength(m.id);
    if (LiveOdds.instance.exact) {
      final (lh, la) = real ?? (1.4, 1.2); // only names the outcomes; every price is the bookmaker's
      return MatchOdds._([
        for (final k in buildMarkets(lh, la))
          Market(k.id, k.group, k.cols, [
            for (final p in k.picks)
              if (LiveOdds.instance.price(m.id, k.id, p.en) case final v?) Pick(p.ar, p.en, p.chance, v),
          ]),
      ]);
    }
    if (real != null) {
      return MatchOdds._([
        for (final k in buildMarkets(real.$1, real.$2))
          Market(k.id, k.group, k.cols, [
            for (final p in k.picks)
              if (LiveOdds.instance.price(m.id, k.id, p.en) ?? LiveOdds.instance.under(double.parse(p.text)) case final v when v > 1) Pick(p.ar, p.en, p.chance, v),
          ]),
      ]);
    }
    final (lh, la) = strength(m, std);
    final key = '${lh.toStringAsFixed(3)}/${la.toStringAsFixed(3)}';
    if (_cache.length > 200) _cache.clear();
    return _cache[key] ??= MatchOdds._(buildMarkets(lh, la));
  }

  static double price(double p) {
    if (p <= 0.004) return 101;
    return (1 / (p * (1 + margin))).clamp(1.01, 101.0).toDouble();
  }

  static String fmt(double v) => v >= 10 ? v.toStringAsFixed(1) : v.toStringAsFixed(v >= 3 ? 2 : 3);

  /// A price that is already final (the server's or the bookmaker's): not one digit is lost.
  static String exact(double v) => v == v.roundToDouble() ? '${v.toInt()}' : '$v'; // no zeros the bookmaker does not show

  static List<Market> buildMarkets(double lh, double la) {
    // every score by halves, with its chance
    const top = 5;
    final all = <_S>[];
    double sum = 0;
    for (var a = 0; a <= top; a++) {
      for (var b = 0; b <= top; b++) {
        final first = _pois(lh * .45, a) * _pois(la * .45, b);
        for (var c = 0; c <= top; c++) {
          for (var d = 0; d <= top; d++) {
            final p = first * _pois(lh * .55, c) * _pois(la * .55, d);
            sum += p;
            all.add(_S(a, b, c, d, p));
          }
        }
      }
    }
    double p(bool Function(_S) t) {
      var x = 0.0;
      for (final s in all) {
        if (t(s)) x += s.p;
      }
      return x / sum;
    }

    /// The chance once the refunded scores are left out.
    double net(bool Function(_S) win, bool Function(_S) back) => p(win) / (1 - p(back));

    final out = <Market>[];
    void add(String id, String group, int cols, List<(String, String, double)> picks) =>
        out.add(Market(id, group, cols, [for (final x in picks) if (x.$3 > 0.002 && x.$3 < 0.998) Pick(x.$1, x.$2, x.$3)]));

    bool w1(_S s) => s.h > s.a;
    bool wx(_S s) => s.h == s.a;
    bool w2(_S s) => s.h < s.a;
    bool both(_S s) => s.h > 0 && s.a > 0;
    const y = 'نعم', yn = 'Yes', n = 'لا', nn = 'No';
    const res = [('فوز 1', 'Home'), ('التعادل', 'Draw'), ('فوز 2', 'Away')];
    final wins = [w1, wx, w2];
    final dc = [(('1X', '1X'), (_S s) => s.h >= s.a), (('12', '12'), (_S s) => s.h != s.a), (('X2', 'X2'), (_S s) => s.h <= s.a)];
    List<(String, String, double)> yesNo(double v) => [(y, yn, v), (n, nn, 1 - v)];
    List<(String, String, double)> lines(int Function(_S) goals, List<double> ls) => [
          for (final l in ls) ...[
            ('أكثر $l', 'Over $l', p((s) => goals(s) > l)),
            ('أقل $l', 'Under $l', p((s) => goals(s) < l)),
          ],
        ];
    String sg(num v) => v > 0 ? '+$v' : '$v';

    add('1x2', 'result', 3, [for (var i = 0; i < 3; i++) (res[i].$1, res[i].$2, p(wins[i]))]);
    add('dc', 'result', 3, [for (final d in dc) (d.$1.$1, d.$1.$2, p(d.$2))]);
    add('dnb', 'result', 2, [('فوز 1', 'Home', net(w1, wx)), ('فوز 2', 'Away', net(w2, wx))]);
    add('btts', 'goals', 2, yesNo(p(both)));
    add('btts_1x2', 'result', 3, [
      for (var i = 0; i < 3; i++) ('${res[i].$1} + $y', '${res[i].$2} + $yn', p((s) => wins[i](s) && both(s))),
      for (var i = 0; i < 3; i++) ('${res[i].$1} + $n', '${res[i].$2} + $nn', p((s) => wins[i](s) && !both(s))),
    ]);
    add('dc_btts', 'result', 3, [
      for (final d in dc) ('${d.$1.$1} + $y', '${d.$1.$2} + $yn', p((s) => d.$2(s) && both(s))),
      for (final d in dc) ('${d.$1.$1} + $n', '${d.$1.$2} + $nn', p((s) => d.$2(s) && !both(s))),
    ]);
    add('total', 'goals', 2, lines((s) => s.h + s.a, const [0.5, 1.5, 2.5, 3.5, 4.5, 5.5]));
    add('hcp', 'handicap', 2, [
      for (final l in const [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5]) ...[
        ('1 (${sg(l)})', '1 (${sg(l)})', p((s) => s.h + l > s.a)),
        ('2 (${sg(-l)})', '2 (${sg(-l)})', p((s) => s.h + l < s.a)),
      ],
    ]);
    add('total1', 'goals', 2, lines((s) => s.h, const [0.5, 1.5, 2.5, 3.5]));
    add('total2', 'goals', 2, lines((s) => s.a, const [0.5, 1.5, 2.5, 3.5]));
    final none = p((s) => s.h + s.a == 0);
    add('first', 'goals', 3, [('الفريق 1', 'Home', (1 - none) * lh / (lh + la)), ('لا هدف', 'No goal', none), ('الفريق 2', 'Away', (1 - none) * la / (lh + la))]);
    add('htft', 'halves', 3, [
      for (var i = 0; i < 3; i++)
        for (var j = 0; j < 3; j++)
          ('${const ['1', 'X', '2'][i]} / ${const ['1', 'X', '2'][j]}', '${const ['1', 'X', '2'][i]} / ${const ['1', 'X', '2'][j]}', p((s) => s.half1 == i && wins[j](s))),
    ]);
    add('h1_1x2', 'halves', 3, [for (var i = 0; i < 3; i++) (res[i].$1, res[i].$2, p((s) => s.half1 == i))]);
    add('h2_1x2', 'halves', 3, [for (var i = 0; i < 3; i++) (res[i].$1, res[i].$2, p((s) => s.half2 == i))]);
    add('h1_total', 'halves', 2, lines((s) => s.h1 + s.a1, const [0.5, 1.5, 2.5]));
    add('h2_total', 'halves', 2, lines((s) => s.h2 + s.a2, const [0.5, 1.5, 2.5]));
    add('more_half', 'halves', 3, [
      ('الشوط الأول', '1st half', p((s) => s.h1 + s.a1 > s.h2 + s.a2)),
      ('متساويان', 'Equal', p((s) => s.h1 + s.a1 == s.h2 + s.a2)),
      ('الشوط الثاني', '2nd half', p((s) => s.h1 + s.a1 < s.h2 + s.a2)),
    ]);
    List<(String, String, double)> inHalves(bool Function(_S) f, bool Function(_S) g) => [
          ('الشوط الأول', '1st half', p(f)),
          ('الشوط الثاني', '2nd half', p(g)),
          ('الشوطان', 'Both halves', p((s) => f(s) && g(s))),
        ];
    add('t1_halves', 'halves', 3, inHalves((s) => s.h1 > 0, (s) => s.h2 > 0));
    add('t2_halves', 'halves', 3, inHalves((s) => s.a1 > 0, (s) => s.a2 > 0));
    add('goal_both_halves', 'halves', 2, yesNo(p((s) => s.h1 + s.a1 > 0 && s.h2 + s.a2 > 0)));
    add('t1_any_half', 'halves', 2, yesNo(p((s) => s.half1 == 0 || s.half2 == 0)));
    add('t2_any_half', 'halves', 2, yesNo(p((s) => s.half1 == 2 || s.half2 == 2)));
    add('draw_any_half', 'halves', 2, yesNo(p((s) => s.half1 == 1 || s.half2 == 1)));
    add('ehcp', 'handicap', 3, [
      for (final l in const [-2, -1, 1, 2]) ...[
        ('1 (${sg(l)})', '1 (${sg(l)})', p((s) => s.h + l > s.a)),
        ('X (${sg(l)})', 'X (${sg(l)})', p((s) => s.h + l == s.a)),
        ('2 (${sg(-l)})', '2 (${sg(-l)})', p((s) => s.h + l < s.a)),
      ],
    ]);
    add('ahcp', 'handicap', 2, [
      for (final l in const [-2, -1, 0, 1, 2]) ...[
        ('1 (${sg(l)})', '1 (${sg(l)})', net((s) => s.h + l > s.a, (s) => s.h + l == s.a)),
        ('2 (${sg(-l)})', '2 (${sg(-l)})', net((s) => s.h + l < s.a, (s) => s.h + l == s.a)),
      ],
    ]);
    List<(String, String, double)> asian(int Function(_S) g, List<int> ls) => [
          for (final l in ls) ...[
            ('أكثر $l', 'Over $l', net((s) => g(s) > l, (s) => g(s) == l)),
            ('أقل $l', 'Under $l', net((s) => g(s) < l, (s) => g(s) == l)),
          ],
        ];
    add('atotal', 'goals', 2, asian((s) => s.h + s.a, const [1, 2, 3, 4]));
    add('atotal1', 'goals', 2, asian((s) => s.h, const [1, 2]));
    add('atotal2', 'goals', 2, asian((s) => s.a, const [1, 2]));
    for (final (id, w, o) in [('res_total1', w1, res[0]), ('res_total2', w2, res[2])]) {
      add(id, 'result', 2, [
        for (final l in const [1.5, 2.5, 3.5, 4.5]) ...[
          ('${o.$1} + أكثر $l', '${o.$2} + Over $l', p((s) => w(s) && s.h + s.a > l)),
          ('${o.$1} + أقل $l', '${o.$2} + Under $l', p((s) => w(s) && s.h + s.a < l)),
        ],
      ]);
    }
    add('margin', 'result', 2, [
      for (final k in const [1, 2]) ...[
        ('1 بفارق $k', 'Home by $k', p((s) => s.h - s.a == k)),
        ('2 بفارق $k', 'Away by $k', p((s) => s.a - s.h == k)),
      ],
      ('1 بفارق 3 أو أكثر', 'Home by 3+', p((s) => s.h - s.a >= 3)),
      ('2 بفارق 3 أو أكثر', 'Away by 3+', p((s) => s.a - s.h >= 3)),
    ]);
    add('exact_goals', 'goals', 3, [
      for (var k = 0; k <= 5; k++) ('$k', '$k', p((s) => s.h + s.a == k)),
      ('6 أو أكثر', '6 or more', p((s) => s.h + s.a >= 6)),
    ]);
    add('odd_even', 'goals', 2, [('فردي', 'Odd', p((s) => (s.h + s.a).isOdd)), ('زوجي', 'Even', p((s) => (s.h + s.a).isEven))]);
    // who gets to N first: every order of the goals is equally weighted by each side's share
    final q = lh / (lh + la);
    List<(String, String, double)> race(int k) {
      double one = 0, two = 0;
      for (final s in all) {
        if (s.h < k && s.a < k) continue;
        final r = _raceShare(s.h, s.a, k, q);
        one += s.p * r;
        two += s.p * (1 - r);
      }
      return [
        ('الفريق 1 إلى $k', 'Home to $k', one / sum),
        ('لا أحد إلى $k', 'Neither to $k', 1 - (one + two) / sum),
        ('الفريق 2 إلى $k', 'Away to $k', two / sum),
      ];
    }

    add('race', 'goals', 3, [...race(2), ...race(3)]);
    add('clean1', 'goals', 2, yesNo(p((s) => s.a == 0)));
    add('clean2', 'goals', 2, yesNo(p((s) => s.h == 0)));
    add('nil', 'result', 2, [('فوز 1 بدون أهداف عليه', 'Home to nil', p((s) => w1(s) && s.a == 0)), ('فوز 2 بدون أهداف عليه', 'Away to nil', p((s) => w2(s) && s.h == 0))]);
    add('score', 'score', 3, [
      for (var t = 0; t <= 8; t++)
        for (var h = t; h >= 0; h--)
          if (h <= 5 && t - h <= 5) ('$h - ${t - h}', '$h - ${t - h}', p((s) => s.h == h && s.a == t - h)),
    ]);
    add('h1_score', 'score', 3, [
      for (var t = 0; t <= 4; t++)
        for (var h = t; h >= 0; h--)
          if (h <= 3 && t - h <= 3) ('$h - ${t - h}', '$h - ${t - h}', p((s) => s.h1 == h && s.a1 == t - h)),
    ]);
    return out;
  }

  /// Of all the orders in which a match can reach h-a, the share where the home side has k first.
  static double _raceShare(int h, int a, int k, double q) {
    if (a < k) return 1;
    if (h < k) return 0;
    double c(int n, int r) {
      var x = 1.0;
      for (var i = 1; i <= r; i++) {
        x = x * (n - r + i) / i;
      }
      return x;
    }

    // the home side's k-th goal comes while the away side has j < k
    var good = 0.0;
    for (var j = 0; j < k; j++) {
      good += c(k - 1 + j, j) * c(h - k + a - j, h - k);
    }
    return good / c(h + a, h);
  }
}

class _S {
  const _S(this.h1, this.a1, this.h2, this.a2, this.p);
  final int h1, a1, h2, a2;
  final double p;
  int get h => h1 + h2;
  int get a => a1 + a2;
  int get half1 => h1 > a1 ? 0 : (h1 == a1 ? 1 : 2);
  int get half2 => h2 > a2 ? 0 : (h2 == a2 ? 1 : 2);
}

/// One outcome of a market.
class Pick {
  const Pick(this.ar, this.en, this.chance, [this.real]);
  final String ar, en;
  final double chance;
  final double? real; // the bookmaker's own price, when the server has it
  double get price => real ?? MatchOdds.price(chance);
  String get text => real != null ? MatchOdds.exact(real!) : MatchOdds.fmt(price);
  String label(bool isAr) => isAr ? ar : en;
}

/// One market: its outcomes, and what decides it in plain words.
class Market {
  const Market(this.id, this.group, this.cols, this.picks);
  final String id, group;
  final int cols;
  final List<Pick> picks;

  String title(bool isAr) => isAr ? _names[id]!.$1 : _names[id]!.$2;
  String about(bool isAr) => isAr ? _names[id]!.$3 : _names[id]!.$4;

  static String nameOf(String id, bool isAr) => (isAr ? _names[id]?.$1 : _names[id]?.$2) ?? '';

  static const groups = ['result', 'goals', 'halves', 'handicap', 'score'];

  static const _names = <String, (String, String, String, String)>{
    '1x2': ('نتيجة المباراة', 'Match result', 'نتيجة الوقت الأصلي: فوز الأول أو التعادل أو فوز الثاني.', 'The result after 90 minutes.'),
    'dc': ('فرصة مزدوجة', 'Double chance', 'نتيجتان من ثلاث معاً.', 'Two of the three results together.'),
    'dnb': ('فوز بدون تعادل', 'Draw no bet', 'من يفوز، والتعادل لا يُحتسب.', 'Who wins; a draw does not count.'),
    'btts': ('كلا الفريقين يسجّل', 'Both teams to score', 'هل يسجّل كل فريق هدفاً واحداً على الأقل؟', 'Does each side score at least once?'),
    'btts_1x2': ('النتيجة + كلا الفريقين يسجّل', 'Result + both to score', 'نتيجة المباراة، وهل سجّل الفريقان.', 'The result, and whether both sides scored.'),
    'dc_btts': ('فرصة مزدوجة + كلا الفريقين يسجّل', 'Double chance + both to score', 'نتيجتان من ثلاث، وهل سجّل الفريقان.', 'Two results together, and whether both sides scored.'),
    'total': ('مجموع الأهداف', 'Total goals', 'عدد أهداف الفريقين معاً.', 'The goals of both sides together.'),
    'hcp': ('هانديكاب', 'Handicap', 'يُضاف الرقم إلى أهداف الفريق ثم تُقارن النتيجة.', 'The number is added to the side’s goals before comparing.'),
    'total1': ('أهداف الفريق 1', 'Home goals', 'أهداف الفريق الأول فقط.', 'The home side’s goals only.'),
    'total2': ('أهداف الفريق 2', 'Away goals', 'أهداف الفريق الثاني فقط.', 'The away side’s goals only.'),
    'first': ('الهدف الأول', 'First goal', 'من يسجّل أول هدف في المباراة.', 'Who scores the first goal.'),
    'htft': ('الشوط الأول / المباراة', 'Half time / full time', 'من يتقدّم عند الاستراحة، ثم من يفوز بالمباراة.', 'Who leads at half time, then who wins.'),
    'h1_1x2': ('نتيجة الشوط الأول', '1st half result', 'أهداف الشوط الأول فقط.', 'First-half goals only.'),
    'h2_1x2': ('نتيجة الشوط الثاني', '2nd half result', 'أهداف الشوط الثاني فقط.', 'Second-half goals only.'),
    'h1_total': ('مجموع أهداف الشوط الأول', '1st half goals', 'أهداف الفريقين في الشوط الأول.', 'Goals of both sides in the first half.'),
    'h2_total': ('مجموع أهداف الشوط الثاني', '2nd half goals', 'أهداف الفريقين في الشوط الثاني.', 'Goals of both sides in the second half.'),
    'more_half': ('الشوط الأكثر أهدافاً', 'Half with more goals', 'أي شوط يشهد أهدافاً أكثر.', 'Which half has more goals.'),
    't1_halves': ('الفريق 1 يسجّل في الأشواط', 'Home scores in halves', 'في أي شوط يسجّل الفريق الأول.', 'In which half the home side scores.'),
    't2_halves': ('الفريق 2 يسجّل في الأشواط', 'Away scores in halves', 'في أي شوط يسجّل الفريق الثاني.', 'In which half the away side scores.'),
    'goal_both_halves': ('هدف في كلا الشوطين', 'Goal in both halves', 'هدف واحد على الأقل في كل شوط.', 'At least one goal in each half.'),
    't1_any_half': ('الفريق 1 يفوز بأحد الشوطين', 'Home wins a half', 'يفوز الفريق الأول بشوط واحد على الأقل.', 'The home side wins at least one half.'),
    't2_any_half': ('الفريق 2 يفوز بأحد الشوطين', 'Away wins a half', 'يفوز الفريق الثاني بشوط واحد على الأقل.', 'The away side wins at least one half.'),
    'draw_any_half': ('تعادل في شوط واحد على الأقل', 'Draw in a half', 'ينتهي شوط واحد على الأقل بالتعادل.', 'At least one half ends level.'),
    'ehcp': ('هانديكاب أوروبي', 'European handicap', 'يُضاف الرقم إلى الفريق الأول، والتعادل نتيجة مستقلة.', 'The number is added to the home side; a draw is its own result.'),
    'ahcp': ('هانديكاب آسيوي', 'Asian handicap', 'يُضاف الرقم إلى الفريق، وإذا تعادلت النتيجة بعده لا تُحتسب.', 'The number is added; if it ends level it does not count.'),
    'atotal': ('المجموع الآسيوي', 'Asian total', 'إذا طابق عدد الأهداف الرقم تماماً لا يُحتسب.', 'Exactly the number does not count.'),
    'atotal1': ('المجموع الآسيوي للفريق 1', 'Asian total, home', 'أهداف الفريق الأول، والمطابق تماماً لا يُحتسب.', 'Home goals; exactly the number does not count.'),
    'atotal2': ('المجموع الآسيوي للفريق 2', 'Asian total, away', 'أهداف الفريق الثاني، والمطابق تماماً لا يُحتسب.', 'Away goals; exactly the number does not count.'),
    'res_total1': ('فوز 1 + مجموع الأهداف', 'Home win + total', 'فوز الفريق الأول مع عدد الأهداف.', 'A home win together with the goals.'),
    'res_total2': ('فوز 2 + مجموع الأهداف', 'Away win + total', 'فوز الفريق الثاني مع عدد الأهداف.', 'An away win together with the goals.'),
    'margin': ('فارق الفوز', 'Winning margin', 'بكم هدف يفوز الفريق.', 'By how many goals a side wins.'),
    'exact_goals': ('عدد الأهداف بالضبط', 'Exact goals', 'عدد أهداف المباراة بالضبط.', 'The exact number of goals.'),
    'odd_even': ('فردي / زوجي', 'Odd / even', 'مجموع الأهداف فردي أم زوجي (0 زوجي).', 'Whether the total is odd or even (0 is even).'),
    'race': ('السباق إلى عدد من الأهداف', 'Race to goals', 'من يصل أولاً إلى عدد الأهداف.', 'Who reaches the number of goals first.'),
    'clean1': ('شباك الفريق 1 نظيفة', 'Home clean sheet', 'لا يستقبل الفريق الأول أي هدف.', 'The home side concedes nothing.'),
    'clean2': ('شباك الفريق 2 نظيفة', 'Away clean sheet', 'لا يستقبل الفريق الثاني أي هدف.', 'The away side concedes nothing.'),
    'nil': ('الفوز بشباك نظيفة', 'Win to nil', 'يفوز الفريق ولا يستقبل أي هدف.', 'A side wins without conceding.'),
    'score': ('النتيجة الصحيحة', 'Correct score', 'نتيجة المباراة بالضبط، الفريق الأول أولاً.', 'The exact final score, home side first.'),
    'h1_score': ('نتيجة الشوط الأول الصحيحة', '1st half correct score', 'نتيجة الشوط الأول بالضبط.', 'The exact half-time score.'),
  };
}
