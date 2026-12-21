// The dice game (لعبة النرد, once called Marboot): a dice game for two across a long wooden table. Three discs start in the
// middle; they show a single score pulled between the two players. Turns alternate, one throw
// of two dice each:
//   3-3, 5-5, 6-6   the thrower wins 2 discs
//   5-6             the thrower wins 1 disc
//   1-1, 2-2, 4-4   the thrower loses 2 (the opponent wins 2)
//   1-2             the thrower loses 1 (the opponent wins 1)
//   anything else   nothing happens
// A throw that wins discs (3-3, 5-5, 6-6, 5-6) earns a free throw: the same player throws
// again. Any other throw passes the turn to the opponent.
// Whoever pulls all three discs to their side wins the round. A match is one round or best of
// three.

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

/// The match: one tug-of-war score from -3 to 3 (positive: discs on seat 0's side). A throw
/// moves it; each disc stands for one point, so with 1 point on my side and my opponent
/// throwing -2, the point leaves him and one comes to me.
class DiscsEngine {
  DiscsEngine(this.need, this._rnd) {
    turn = _rnd.nextInt(2);
  }

  final int need; // rounds needed to win the match (1 or 2)
  final Random _rnd;
  int score = 0; // -3..3 from seat 0's side
  int turn = 0;
  String phase = 'roll'; // roll | round_over | match_over
  List<int> dice = [];
  int lastSeat = -1;
  int lastGain = 0; // points the last throw gave its thrower (negative: taken from them)
  List<int> moved = []; // discs that moved on the last throw
  List<int> wins = [0, 0];
  int roundNo = 1;
  int roundWinner = -1;
  int winner = -1;
  int moves = 0;
  bool extra = false; // the last throw won discs: the same player throws again

  /// Where each disc is: -1 the middle, 0 or 1 a player's side. Discs 0.. go to seat 0 first,
  /// discs ..2 to seat 1 first, so each disc slides the short way.
  List<int> get owner {
    final o = [-1, -1, -1];
    for (var k = 0; k < score; k++) {
      o[k] = 0;
    }
    for (var k = 0; k < -score; k++) {
      o[2 - k] = 1;
    }
    return o;
  }

  int held(int p) => owner.where((o) => o == p).length;

  String roll(int p) {
    if (phase != 'roll') return 'not_now';
    if (turn != p) return 'not_your_turn';
    extra = false;
    final a = _rnd.nextInt(6) + 1, b = _rnd.nextInt(6) + 1;
    dice = [a, b];
    lastSeat = p;
    final g = discsFor(a, b);
    lastGain = g;
    final before = owner;
    final dir = p == 0 ? 1 : -1;
    score = (score + g * dir).clamp(-3, 3);
    final after = owner;
    moved = [for (var k = 0; k < 3; k++) if (before[k] != after[k]) k];
    moves++;
    if (score.abs() == 3) {
      final w = score > 0 ? 0 : 1;
      roundWinner = w;
      wins[w]++;
      if (wins[w] >= need) {
        winner = w;
        phase = 'match_over';
      } else {
        phase = 'round_over';
      }
    } else {
      extra = g > 0;
      turn = extra ? p : 1 - p;
    }
    return '';
  }

  void nextRound() {
    if (phase != 'round_over') return;
    score = 0;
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
