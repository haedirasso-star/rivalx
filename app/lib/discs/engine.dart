// Marboot (مربوط): a dice game for two across a long wooden table. Three discs start in the
// middle. The players take turns, one throw of two dice each:
//   3-3, 5-5, 6-6   the thrower wins 2 discs
//   5-6             the thrower wins 1 disc
//   1-1, 2-2, 4-4   the thrower loses 2 (the opponent wins 2)
//   1-2             the thrower loses 1 (the opponent wins 1)
//   anything else   nothing happens
// A disc that is won comes from the middle first, then from the other player. Whoever holds
// all three discs wins the round. A match is one round or best of three.

import 'dart:math';

/// Discs gained by the thrower for a throw (negative: the opponent gains them).
int discsFor(int a, int b) {
  final lo = min(a, b), hi = max(a, b);
  if (lo == hi && (lo == 3 || lo == 5 || lo == 6)) return 2;
  if (lo == 5 && hi == 6) return 1;
  if (lo == hi && (lo == 1 || lo == 2 || lo == 4)) return -2;
  if (lo == 1 && hi == 2) return -1;
  return 0;
}

class DiscsEngine {
  DiscsEngine(this.need, this._rnd) {
    turn = _rnd.nextInt(2);
  }

  final int need; // rounds needed to win the match (1 or 2)
  final Random _rnd;
  List<int> owner = [-1, -1, -1]; // each disc: -1 middle, 0 or 1 a player
  int turn = 0;
  String phase = 'roll'; // roll | round_over | match_over
  List<int> dice = [];
  int lastSeat = -1;
  int lastGain = 0; // discs the last throw gave its thrower (negative: to the other)
  List<int> moved = []; // discs that moved on the last throw
  List<int> wins = [0, 0];
  int roundNo = 1;
  int roundWinner = -1;
  int winner = -1;
  int moves = 0;

  int held(int p) => owner.where((o) => o == p).length;

  String roll(int p) {
    if (phase != 'roll') return 'not_now';
    if (turn != p) return 'not_your_turn';
    final a = _rnd.nextInt(6) + 1, b = _rnd.nextInt(6) + 1;
    dice = [a, b];
    lastSeat = p;
    final g = discsFor(a, b);
    lastGain = g;
    moved = [];
    final gainer = g >= 0 ? p : 1 - p;
    for (var k = 0; k < g.abs(); k++) {
      var i = owner.indexOf(-1);
      if (i < 0) i = owner.indexOf(1 - gainer);
      if (i < 0) break;
      owner[i] = gainer;
      moved.add(i);
    }
    moves++;
    if (held(gainer) == 3) {
      roundWinner = gainer;
      wins[gainer]++;
      if (wins[gainer] >= need) {
        winner = gainer;
        phase = 'match_over';
      } else {
        phase = 'round_over';
      }
    } else {
      turn = 1 - p;
    }
    return '';
  }

  void nextRound() {
    if (phase != 'round_over') return;
    owner = [-1, -1, -1];
    turn = 1 - roundWinner; // the loser throws first
    roundNo++;
    roundWinner = -1;
    dice = [];
    lastSeat = -1;
    lastGain = 0;
    moved = [];
    phase = 'roll';
    moves++;
  }
}
