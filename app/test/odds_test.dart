import 'package:flutter_test/flutter_test.dart';
import 'package:rivalx/sports/odds.dart';

void main() {
  final markets = {for (final m in MatchOdds.buildMarkets(1.6, 1.1)) m.id: m};
  double sum(String id) => markets[id]!.picks.fold(0.0, (a, p) => a + p.chance);

  test('every market has a name, an explanation and sane chances', () {
    expect(markets.length, greaterThan(35));
    for (final m in markets.values) {
      expect(m.title(true), isNotEmpty);
      expect(m.about(false), isNotEmpty);
      expect(Market.groups, contains(m.group));
      for (final p in m.picks) {
        expect(p.chance, inInclusiveRange(0, 1), reason: '${m.id} ${p.en}');
        expect(p.price, inInclusiveRange(1.01, 101));
      }
    }
  });

  test('outcomes that cover everything add up to one', () {
    for (final id in ['1x2', 'dnb', 'btts', 'btts_1x2', 'htft', 'h1_1x2', 'h2_1x2', 'more_half', 'odd_even', 'exact_goals', 'first', 'clean1']) {
      expect(sum(id), closeTo(1, 0.01), reason: id);
    }
    expect(sum('dc'), closeTo(2, 0.001));
  });

  test('race to two goals matches the simulated value', () {
    expect(markets['race']!.picks.first.chance, closeTo(0.4085, 0.004));
  });
}
