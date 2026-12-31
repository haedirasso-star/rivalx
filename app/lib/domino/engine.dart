import 'dart:math';

/// One domino tile.
class Tile {
  const Tile(this.a, this.b);
  final int a;
  final int b;
  bool get isDouble => a == b;
  int get pips => a + b;
  bool has(int v) => a == v || b == v;
  bool same(int x, int y) => (a == x && b == y) || (a == y && b == x);
  @override
  bool operator ==(Object other) => other is Tile && same(other.a, other.b);
  @override
  int get hashCode => min(a, b) * 7 + max(a, b);
  String get id => '${min(a, b)}${max(a, b)}';
  static Tile fromJson(dynamic l) => Tile(((l as List)[0] as num).toInt(), (l[1] as num).toInt());
}

/// A tile placed on the line: [m] touches the tile before it, [o] is the new open end.
class Placed {
  const Placed(this.m, this.o);
  final int m;
  final int o;
}

class Move {
  const Move(this.tile, this.side);
  final Tile tile;
  final String side; // L | R | C
  Map<String, dynamic> toJson() => {'a': tile.a, 'b': tile.b, 'side': side};
}

class LastAction {
  const LastAction(this.seat, this.kind, this.tile, this.side);
  final int seat;
  final String kind; // play | draw | pass
  final Tile? tile;
  final String side;
}

/// What the table draws. Built by the local engine or decoded from the server.
class DominoView {
  DominoView({
    required this.seat,
    required this.hand,
    required this.otherCount,
    required this.otherHand,
    required this.boneyard,
    required this.first,
    required this.armL,
    required this.armR,
    required this.ends,
    required this.turn,
    required this.scores,
    required this.target,
    required this.round,
    required this.phase,
    required this.roundWinner,
    required this.roundPoints,
    required this.blocked,
    required this.winner,
    required this.wins,
    required this.need,
    required this.gameNo,
    required this.gameEnded,
    required this.last,
    required this.legal,
    required this.canDraw,
    required this.canPass,
    required this.moveNo,
    this.spectator = false,
    this.watchers = 0,
  });

  final int seat;
  final List<Tile> hand;
  final int otherCount;
  final List<Tile>? otherHand;
  final int boneyard;
  final Tile? first;
  final List<Placed> armL;
  final List<Placed> armR;
  final List<int> ends;
  final int turn;
  final List<int> scores;
  final int target;
  final int round;
  final String phase; // play | round_over | game_over
  final int roundWinner;
  final int roundPoints;
  final bool blocked;
  final int winner;
  final List<int> wins; // games won in the match
  final int need; // games needed (2 = best of three)
  final int gameNo;
  final bool gameEnded;
  final LastAction? last;
  final List<Move> legal;
  final bool canDraw;
  final bool canPass;
  final int moveNo;
  /// Watching someone else's match: nothing can be played.
  final bool spectator;
  final int watchers;

  bool get myTurn => !spectator && phase == 'play' && turn == seat;
  int get other => 1 - seat;

  /// The same table after a tile of mine the server has not confirmed yet: null when it is not mine
  /// to play, or when it is my last one (the end of a round is the server's to say).
  DominoView? after(Move m) {
    if (!myTurn || hand.length < 2 || !legal.any((x) => x.tile == m.tile && x.side == m.side)) return null;
    final t = hand.firstWhere((x) => x == m.tile);
    var start = first, left = armL, right = armR, open = ends;
    if (m.side == 'C') {
      start = t;
      open = [t.a, t.b];
    } else {
      final end = m.side == 'L' ? ends[0] : ends[1], outer = t.a == end ? t.b : t.a;
      if (m.side == 'L') {
        left = [...armL, Placed(end, outer)];
        open = [outer, ends[1]];
      } else {
        right = [...armR, Placed(end, outer)];
        open = [ends[0], outer];
      }
    }
    return DominoView(
      seat: seat, hand: [for (final x in hand) if (x != t) x], otherCount: otherCount, otherHand: otherHand, boneyard: boneyard, first: start, armL: left, armR: right, ends: open, turn: other,
      scores: scores, target: target, round: round, phase: phase, roundWinner: roundWinner, roundPoints: roundPoints, blocked: blocked, winner: winner, wins: wins, need: need, gameNo: gameNo,
      gameEnded: gameEnded, last: LastAction(seat, 'play', t, m.side), legal: const [], canDraw: false, canPass: false, moveNo: moveNo + 1, watchers: watchers,
    );
  }

  static DominoView fromJson(Map<String, dynamic> j) {
    List<Placed> arm(dynamic l) => [for (final p in (l as List? ?? const [])) Placed(((p as List)[0] as num).toInt(), (p[1] as num).toInt())];
    List<Tile> tiles(dynamic l) => [for (final t in (l as List? ?? const [])) Tile.fromJson(t)];
    final last = j['last'] as Map?;
    return DominoView(
      seat: (j['seat'] as num?)?.toInt() ?? 0,
      hand: tiles(j['hand']),
      otherCount: (j['otherCount'] as num?)?.toInt() ?? 0,
      otherHand: j['otherHand'] == null ? null : tiles(j['otherHand']),
      boneyard: (j['boneyard'] as num?)?.toInt() ?? 0,
      first: j['first'] == null ? null : Tile.fromJson(j['first']),
      armL: arm(j['armL']),
      armR: arm(j['armR']),
      ends: [for (final e in (j['ends'] as List? ?? const [-1, -1])) (e as num).toInt()],
      turn: (j['turn'] as num?)?.toInt() ?? 0,
      scores: [for (final e in (j['scores'] as List? ?? const [0, 0])) (e as num).toInt()],
      target: (j['target'] as num?)?.toInt() ?? 1,
      round: (j['round'] as num?)?.toInt() ?? 1,
      phase: (j['phase'] as String?) ?? 'play',
      roundWinner: (j['roundWinner'] as num?)?.toInt() ?? -1,
      roundPoints: (j['roundPoints'] as num?)?.toInt() ?? 0,
      blocked: j['blocked'] == true,
      winner: (j['winner'] as num?)?.toInt() ?? -1,
      wins: [for (final e in (j['wins'] as List? ?? const [0, 0])) (e as num).toInt()],
      need: (j['need'] as num?)?.toInt() ?? 1,
      gameNo: (j['gameNo'] as num?)?.toInt() ?? 1,
      gameEnded: j['gameEnded'] == true,
      last: last == null
          ? null
          : LastAction(
              (last['seat'] as num).toInt(),
              last['kind'] as String,
              (last['a'] as num).toInt() >= 0 ? Tile((last['a'] as num).toInt(), (last['b'] as num).toInt()) : null,
              (last['side'] ?? '') as String,
            ),
      legal: [
        for (final m in (j['legal'] as List? ?? const []))
          Move(Tile(((m as Map)['a'] as num).toInt(), (m['b'] as num).toInt()), m['side'] as String),
      ],
      canDraw: j['canDraw'] == true,
      canPass: j['canPass'] == true,
      moveNo: (j['moveNo'] as num?)?.toInt() ?? 0,
      spectator: j['spectator'] == true,
      watchers: (j['watchers'] as num?)?.toInt() ?? 0,
    );
  }
}

int pipsOf(List<Tile> hand) => hand.fold(0, (s, t) => s + t.pips);

/// The local game (against the computer). Same rules as the server
/// (server/modules/src/31_domino_rules.ts), so practice feels exactly like a challenge.
class DominoEngine {
  DominoEngine(this.target, this._rnd, {this.need = 1}) {
    _deal(-1);
  }

  final int target;
  final int need;
  List<int> wins = [0, 0];
  int gameNo = 1;
  bool gameEnded = false;
  final Random _rnd;
  List<List<Tile>> hands = [[], []];
  List<Tile> boneyard = [];
  Tile? first;
  List<Placed> armL = [];
  List<Placed> armR = [];
  int turn = 0;
  int starter = 0;
  int passes = 0;
  List<int> scores = [0, 0];
  int round = 0;
  String phase = 'play';
  int roundWinner = -1;
  int roundPoints = 0;
  bool blocked = false;
  int winner = -1;
  LastAction? last;
  int moves = 0;

  void _deal(int start) {
    final tiles = <Tile>[
      for (var a = 0; a <= 6; a++)
        for (var b = a; b <= 6; b++) Tile(a, b),
    ]..shuffle(_rnd);
    hands = [tiles.sublist(0, 7), tiles.sublist(7, 14)];
    boneyard = tiles.sublist(14);
    first = null;
    armL = [];
    armR = [];
    passes = 0;
    phase = 'play';
    roundWinner = -1;
    roundPoints = 0;
    blocked = false;
    last = null;
    round++;
    if (start < 0) {
      var best = -1;
      for (var s = 0; s < 2; s++) {
        for (final t in hands[s]) {
          final v = t.isDouble ? 100 + t.a : t.pips;
          if (v > best) {
            best = v;
            start = s;
          }
        }
      }
    }
    starter = start;
    turn = start;
  }

  List<int> get ends {
    final f = first;
    if (f == null) return const [-1, -1];
    return [armL.isNotEmpty ? armL.last.o : f.a, armR.isNotEmpty ? armR.last.o : f.b];
  }

  List<Move> legal(int seat) {
    if (phase != 'play' || turn != seat) return const [];
    final hand = hands[seat];
    if (first == null) return [for (final t in hand) Move(t, 'C')];
    final e = ends;
    return [
      for (final t in hand) ...[
        if (t.has(e[0])) Move(t, 'L'),
        if (t.has(e[1])) Move(t, 'R'),
      ],
    ];
  }

  bool canDraw(int seat) => phase == 'play' && turn == seat && boneyard.isNotEmpty && legal(seat).isEmpty;
  bool canPass(int seat) => phase == 'play' && turn == seat && boneyard.isEmpty && legal(seat).isEmpty;

  String play(int seat, Move m) {
    if (phase != 'play') return 'round_over';
    if (turn != seat) return 'not_your_turn';
    final hand = hands[seat];
    final idx = hand.indexWhere((t) => t == m.tile);
    if (idx < 0) return 'not_in_hand';
    final t = hand[idx];
    var side = m.side;
    if (first == null) {
      first = t;
      side = 'C';
    } else {
      final e = ends;
      if (side != 'L' && side != 'R') return 'bad_side';
      final end = side == 'L' ? e[0] : e[1];
      if (!t.has(end)) return 'does_not_fit';
      final outer = t.a == end ? t.b : t.a;
      (side == 'L' ? armL : armR).add(Placed(end, outer));
    }
    hand.removeAt(idx);
    passes = 0;
    moves++;
    last = LastAction(seat, 'play', t, side);
    if (hand.isEmpty) {
      _endRound(seat, false);
    } else {
      turn = 1 - seat;
    }
    return '';
  }

  String draw(int seat) {
    if (!canDraw(seat)) return 'cannot_draw';
    hands[seat].add(boneyard.removeLast());
    moves++;
    last = LastAction(seat, 'draw', null, '');
    return '';
  }

  String pass(int seat) {
    if (!canPass(seat)) return 'cannot_pass';
    passes++;
    moves++;
    last = LastAction(seat, 'pass', null, '');
    if (passes >= 2) {
      final p0 = pipsOf(hands[0]);
      final p1 = pipsOf(hands[1]);
      _endRound(p0 == p1 ? -1 : (p0 < p1 ? 0 : 1), true);
    } else {
      turn = 1 - seat;
    }
    return '';
  }

  void _endRound(int w, bool wasBlocked) {
    phase = 'round_over';
    blocked = wasBlocked;
    roundWinner = w;
    roundPoints = w < 0 ? 0 : pipsOf(hands[1 - w]);
    if (w >= 0) scores[w] += max(1, roundPoints);
    if (w >= 0 && scores[w] >= target) {
      wins[w]++;
      gameEnded = true;
      if (wins[w] >= need) {
        phase = 'game_over';
        winner = w;
      }
    }
  }

  void nextRound() {
    if (phase != 'round_over') return;
    if (gameEnded) {
      scores = [0, 0];
      gameNo++;
      gameEnded = false;
    }
    _deal(roundWinner >= 0 ? roundWinner : starter);
  }

  DominoView view(int seat) => DominoView(
        seat: seat,
        hand: List.of(hands[seat]),
        otherCount: hands[1 - seat].length,
        otherHand: phase == 'play' ? null : List.of(hands[1 - seat]),
        boneyard: boneyard.length,
        first: first,
        armL: List.of(armL),
        armR: List.of(armR),
        ends: ends,
        turn: turn,
        scores: List.of(scores),
        target: target,
        round: round,
        phase: phase,
        roundWinner: roundWinner,
        roundPoints: roundPoints,
        blocked: blocked,
        winner: winner,
        wins: List.of(wins),
        need: need,
        gameNo: gameNo,
        gameEnded: gameEnded,
        last: last,
        legal: legal(seat),
        canDraw: canDraw(seat),
        canPass: canPass(seat),
        moveNo: moves,
      );
}

/// The computer opponent. Easy plays at random; normal sheds heavy tiles; hard also keeps
/// its hand flexible and blocks numbers it has seen the player is missing.
class DominoBot {
  DominoBot(this.level, this._rnd);
  final int level; // 0 easy, 1 normal, 2 hard
  final Random _rnd;
  final Set<int> playerMissing = {};

  /// Called when the player had to draw or pass: they hold neither open end.
  void notePlayerStuck(List<int> ends) {
    for (final e in ends) {
      if (e >= 0) playerMissing.add(e);
    }
  }

  void newRound() => playerMissing.clear();

  Move choose(DominoEngine e, int seat) {
    final legal = e.legal(seat);
    if (level == 0) return legal[_rnd.nextInt(legal.length)];
    Move best = legal.first;
    var bestScore = -1e9;
    final hand = e.hands[seat];
    for (final m in legal) {
      var score = m.tile.pips.toDouble();
      if (m.tile.isDouble) score += 4;
      if (level >= 2) {
        // the number this move leaves open
        final end = m.side == 'C' ? m.tile.b : (m.side == 'L' ? e.ends[0] : e.ends[1]);
        final open = m.side == 'C' ? m.tile.a : (m.tile.a == end ? m.tile.b : m.tile.a);
        final otherEnd = m.side == 'C' ? m.tile.b : (m.side == 'L' ? e.ends[1] : e.ends[0]);
        if (playerMissing.contains(open)) score += 10;
        if (playerMissing.contains(otherEnd)) score += 4;
        // keep numbers we can follow
        final rest = hand.where((t) => t != m.tile).toList();
        final follow = rest.where((t) => t.has(open) || t.has(otherEnd)).length;
        score += follow * 2.5;
        final variety = <int>{for (final t in rest) ...[t.a, t.b]}.length;
        score += variety * 0.8;
      }
      score += _rnd.nextDouble() * (level == 1 ? 3 : 0.5);
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }
    return best;
  }
}
