import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:rivalx/sports/odds.dart';
import 'package:rivalx/sports/sports_data.dart';

/// The server prices predictions itself; the app must show the very same number.
void main() {
  test('the app and the server agree on every price', () {
    final cases = jsonDecode(File('test/odds_fixture.json').readAsStringSync()) as List;
    var compared = 0;
    for (final c in cases.cast<Map>()) {
      final m = Match({
        'id': c['id'],
        'h': {'id': c['h']},
        'a': {'id': c['a']},
      });
      final std = (c['std'] as Map?)?.cast<String, dynamic>();
      final (lh, la) = MatchOdds.strength(m, std);
      expect(lh, closeTo((c['lh'] as num).toDouble(), 1e-9));
      expect(la, closeTo((c['la'] as num).toDouble(), 1e-9));
      final prices = (c['prices'] as Map).cast<String, dynamic>();
      for (final market in MatchOdds.of(m, std).markets) {
        final theirs = (prices[market.id] as Map).cast<String, dynamic>();
        expect(market.picks.map((p) => p.en).toSet(), theirs.keys.toSet(), reason: market.id);
        for (final p in market.picks) {
          expect(double.parse(MatchOdds.fmt(p.price)), closeTo((theirs[p.en] as num).toDouble(), 0.0011), reason: '${market.id} ${p.en}');
          compared++;
        }
      }
    }
    expect(compared, greaterThan(500));
  });
}
