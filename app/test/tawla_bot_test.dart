// The computer's levels must really differ: the stronger level wins most single games.
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:rivalx/tawla/engine.dart';

/// Plays one game between two levels; returns the winning seat.
int play(int levelA, int levelB, int seed) {
  final e = TawlaEngine(1, Random(seed));
  var guard = 0;
  while (e.phase != 'round_over' && e.phase != 'game_over' && guard++ < 3000) {
    final p = e.turn;
    if (e.phase == 'roll') {
      e.roll(p);
    } else if (e.phase == 'confirm') {
      e.done(p);
    } else if (e.phase == 'move') {
      final plan = e.botPlan(p, p == 0 ? levelA : levelB);
      if (plan.isEmpty) break;
      expect(e.move(p, plan.first.from, plan.first.to), '');
    }
  }
  expect(e.phase == 'round_over' || e.phase == 'game_over', true);
  return e.off[0] == 15 ? 0 : 1;
}

void main() {
  test('the Pro computer clearly beats the Rookie', () {
    var wins = 0;
    const games = 80;
    for (var g = 0; g < games; g++) {
      // swap seats every game so the starting side does not decide it
      final proSeat = g % 2;
      final w = proSeat == 0 ? play(1, 0, g) : play(0, 1, g);
      if (w == proSeat) wins++;
    }
    expect(wins / games > 0.62, true, reason: 'Pro won $wins of $games');
  });

  test('the Master computer finishes a game (with look-ahead)', () {
    final w = play(2, 1, 7);
    expect(w == 0 || w == 1, true);
  });
}
