import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:rivalx/discs/engine.dart';

void main() {
  test('throw values', () {
    expect(discsFor(3, 3), 2);
    expect(discsFor(5, 5), 2);
    expect(discsFor(6, 6), 2);
    expect(discsFor(6, 5), 1);
    expect(discsFor(1, 1), -2);
    expect(discsFor(2, 2), -2);
    expect(discsFor(4, 4), -2);
    expect(discsFor(2, 1), -2);
    expect(discsFor(3, 4), 0);
    expect(discsFor(1, 6), 0);
  });

  test('discs come from the middle first, three discs always, every match ends', () {
    for (var g = 0; g < 300; g++) {
      final e = DiscsEngine(g.isEven ? 1 : 2, Random(g));
      var guard = 0;
      while (e.phase != 'match_over' && guard++ < 5000) {
        if (e.phase == 'round_over') {
          e.nextRound();
          continue;
        }
        final before = e.owner.where((o) => o == -1).length;
        e.roll(e.turn);
        final after = e.owner.where((o) => o == -1).length;
        expect(after <= before, true);
        expect(e.held(0) + e.held(1) + after, 3);
      }
      expect(e.phase, 'match_over');
      expect(e.wins[e.winner], e.need);
    }
  });
}
