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
    expect(discsFor(2, 1), -1);
    expect(discsFor(3, 4), 0);
    expect(discsFor(1, 6), 0);
  });

  test('the discs follow one score pulled between the players', () {
    final e = DiscsEngine(1, Random(1));
    e.turn = 1;
    e.score = -1; // the opponent has one disc
    e.dice = [];
    // the opponent throws 1-1 (minus 2): his disc comes back and one comes to me
    final before = e.score;
    e.score = (before + 2).clamp(-3, 3);
    expect(e.held(0), 1);
    expect(e.held(1), 0);
  });

  test('every match ends with someone holding all three discs', () {
    for (var g = 0; g < 300; g++) {
      final e = DiscsEngine(g.isEven ? 1 : 2, Random(g));
      var guard = 0;
      while (e.phase != 'match_over' && guard++ < 5000) {
        if (e.phase == 'round_over') {
          e.nextRound();
          continue;
        }
        e.roll(e.turn);
        expect(e.held(0) + e.held(1) <= 3, true);
        expect(e.held(0) == 0 || e.held(1) == 0, true);
      }
      expect(e.phase, 'match_over');
      expect(e.wins[e.winner], e.need);
    }
  });
}
