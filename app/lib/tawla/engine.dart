import 'dart:math';

/// One checker move, in the mover's own point numbers (24 -> 1; 25 = bar, 0 = off).
class TwMove {
  const TwMove(this.from, this.to, this.die);
  final int from;
  final int to;
  final int die;
  @override
  bool operator ==(Object o) => o is TwMove && o.from == from && o.to == to && o.die == die;
  @override
  int get hashCode => from * 1000 + to * 10 + die;
}

class TwLast {
  const TwLast(this.seat, this.kind, this.from, this.to, this.hit, this.dice);
  final int seat;
  final String kind; // roll | move | blocked
  final int from;
  final int to;
  final bool hit;
  final List<int> dice;
}

/// What the board draws, always from this player's side: [mine] and [theirs] are counts per
/// point 1..24 in MY numbering; my checkers move 24 -> 1, theirs 1 -> 24.
class TawlaView {
  TawlaView({
    required this.seat,
    required this.mine,
    required this.theirs,
    required this.bar,
    required this.off,
    required this.turn,
    required this.phase,
    required this.dice,
    required this.rolled,
    required this.scores,
    required this.target,
    required this.gameNo,
    required this.roundWinner,
    required this.roundPoints,
    required this.winner,
    required this.pips,
    required this.last,
    required this.legal,
    required this.moveNo,
    this.spectator = false,
    this.watchers = 0,
    this.canUndo = false,
  });
  final int seat;
  final List<int> mine;
  final List<int> theirs;
  final List<int> bar; // [me, them]
  final List<int> off;
  final int turn;
  final String phase; // roll | move | round_over | game_over
  final List<int> dice;
  final List<int> rolled;
  final List<int> scores;
  final int target;
  final int gameNo;
  final int roundWinner;
  final int roundPoints;
  final int winner;
  final List<int> pips;
  final TwLast? last;
  final List<TwMove> legal;
  final int moveNo;
  /// Watching someone else's match: nothing can be played.
  final bool spectator;
  final int watchers;
  final bool canUndo;

  bool get myTurn => !spectator && turn == seat && (phase == 'roll' || phase == 'move' || phase == 'confirm');
  int get other => 1 - seat;

  static List<int> _ints(dynamic l, [List<int> d = const []]) => l is List ? [for (final e in l) (e as num).toInt()] : List.of(d);

  static TawlaView fromJson(Map<String, dynamic> j) {
    final last = j['last'] as Map?;
    return TawlaView(
      seat: (j['seat'] as num?)?.toInt() ?? 0,
      mine: _ints(j['mine'], List.filled(25, 0)),
      theirs: _ints(j['theirs'], List.filled(25, 0)),
      bar: _ints(j['bar'], const [0, 0]),
      off: _ints(j['off'], const [0, 0]),
      turn: (j['turn'] as num?)?.toInt() ?? 0,
      phase: (j['phase'] ?? 'roll') as String,
      dice: _ints(j['dice']),
      rolled: _ints(j['rolled']),
      scores: _ints(j['scores'], const [0, 0]),
      target: (j['target'] as num?)?.toInt() ?? 1,
      gameNo: (j['gameNo'] as num?)?.toInt() ?? 1,
      roundWinner: (j['roundWinner'] as num?)?.toInt() ?? -1,
      roundPoints: (j['roundPoints'] as num?)?.toInt() ?? 0,
      winner: (j['winner'] as num?)?.toInt() ?? -1,
      pips: _ints(j['pips'], const [0, 0]),
      last: last == null
          ? null
          : TwLast((last['seat'] as num).toInt(), last['kind'] as String, (last['from'] as num).toInt(), (last['to'] as num).toInt(), last['hit'] == true, _ints(last['dice'])),
      legal: [
        for (final m in (j['legal'] as List? ?? const []))
          TwMove(((m as Map)['from'] as num).toInt(), (m['to'] as num).toInt(), (m['die'] as num).toInt()),
      ],
      moveNo: (j['moveNo'] as num?)?.toInt() ?? 0,
      spectator: j['spectator'] == true,
      watchers: (j['watchers'] as num?)?.toInt() ?? 0,
      canUndo: j['canUndo'] == true,
    );
  }
}

/// Local tawla against the computer. Same rules as the server (server/modules/src/32_tawla_rules.ts).
class TawlaEngine {
  TawlaEngine(this.target, this._rnd) {
    _reset();
    turn = _rnd.nextInt(2);
  }

  final int target;
  final Random _rnd;
  late List<int> board; // absolute from seat 0: > 0 seat 0, < 0 seat 1
  List<int> bar = [0, 0];
  List<int> off = [0, 0];
  int turn = 0;
  String phase = 'roll';
  List<int> dice = [];
  List<int> rolled = [];
  List<int> scores = [0, 0];
  int gameNo = 1;
  int roundWinner = -1;
  int roundPoints = 0;
  int winner = -1;
  TwLast? last;
  int moves = 0;

  void _reset() {
    board = List.filled(26, 0);
    board[24] = 2;
    board[13] = 5;
    board[8] = 3;
    board[6] = 5;
    board[1] = -2;
    board[12] = -5;
    board[17] = -3;
    board[19] = -5;
    bar = [0, 0];
    off = [0, 0];
    phase = 'roll';
    dice = [];
    rolled = [];
  }

  static int abs(int p, int r) => p == 0 ? r : 25 - r;
  int own(int p, int r) => p == 0 ? max(board[abs(p, r)], 0) : max(-board[abs(p, r)], 0);
  int opp(int p, int r) => p == 0 ? max(-board[abs(p, r)], 0) : max(board[abs(p, r)], 0);

  bool allHome(int p) {
    if (bar[p] > 0) return false;
    for (var r = 7; r <= 24; r++) {
      if (own(p, r) > 0) return false;
    }
    return true;
  }

  List<TwMove> steps(int p, int d) {
    final out = <TwMove>[];
    if (bar[p] > 0) {
      final e = 25 - d;
      if (opp(p, e) < 2) out.add(TwMove(25, e, d));
      return out;
    }
    final home = allHome(p);
    for (var r = 24; r >= 1; r--) {
      if (own(p, r) == 0) continue;
      final t = r - d;
      if (t >= 1) {
        if (opp(p, t) < 2) out.add(TwMove(r, t, d));
      } else if (home) {
        var higher = false;
        for (var h = r + 1; h <= 6; h++) {
          if (own(p, h) > 0) higher = true;
        }
        if (t == 0 || !higher) out.add(TwMove(r, 0, d));
      }
    }
    return out;
  }

  TawlaEngine _copy() {
    final c = TawlaEngine._raw(target, _rnd);
    c.board = List.of(board);
    c.bar = List.of(bar);
    c.off = List.of(off);
    c.turn = turn;
    c.phase = phase;
    c.dice = List.of(dice);
    return c;
  }

  TawlaEngine._raw(this.target, this._rnd);

  bool apply(int p, TwMove m) {
    final sign = p == 0 ? 1 : -1;
    if (m.from == 25) {
      bar[p]--;
    } else {
      board[abs(p, m.from)] -= sign;
    }
    var hit = false;
    if (m.to <= 0) {
      off[p]++;
    } else {
      final a = abs(p, m.to);
      if (opp(p, m.to) == 1) {
        board[a] = 0;
        bar[1 - p]++;
        hit = true;
      }
      board[a] += sign;
    }
    dice.remove(m.die);
    return hit;
  }

  String _key() => '${board.join(',')}|${bar.join(',')}|${off.join(',')}|${(List.of(dice)..sort()).join()}';

  int _depth(int p, Map<String, int> memo) {
    if (dice.isEmpty || off[p] == 15) return 0;
    final k = _key();
    final hitMemo = memo[k];
    if (hitMemo != null) return hitMemo;
    var best = 0;
    for (final d in dice.toSet()) {
      for (final s in steps(p, d)) {
        final n = _copy()..apply(p, s);
        final v = 1 + n._depth(p, memo);
        if (v > best) best = v;
        if (best == dice.length) break;
      }
      if (best == dice.length) break;
    }
    memo[k] = best;
    return best;
  }

  List<TwMove> legal(int p) {
    if (phase != 'move' || turn != p || dice.isEmpty) return const [];
    final memo = <String, int>{};
    final cands = <(TwMove, int)>[];
    var best = 0;
    for (final d in dice.toSet()) {
      for (final s in steps(p, d)) {
        final n = _copy()..apply(p, s);
        final depth = 1 + n._depth(p, memo);
        cands.add((s, depth));
        if (depth > best) best = depth;
      }
    }
    var out = [for (final c in cands) if (c.$2 == best) c.$1];
    if (best == 1 && dice.length == 2 && dice[0] != dice[1]) {
      final big = max(dice[0], dice[1]);
      final withBig = out.where((m) => m.die == big).toList();
      if (withBig.isNotEmpty) out = withBig;
    }
    return out;
  }

  String roll(int p) {
    if (phase != 'roll') return 'not_roll_time';
    if (turn != p) return 'not_your_turn';
    final a = _rnd.nextInt(6) + 1;
    final b = _rnd.nextInt(6) + 1;
    rolled = [a, b];
    dice = a == b ? [a, a, a, a] : [a, b];
    phase = 'move';
    moves++;
    _turnMoves = 0;
    _start = (List.of(board), List.of(bar), List.of(off), List.of(dice));
    last = TwLast(p, 'roll', 0, 0, false, [a, b]);
    if (legal(p).isEmpty) {
      last = TwLast(p, 'blocked', 0, 0, false, [a, b]);
      _endTurn();
    }
    return '';
  }

  String move(int p, int from, int to) {
    if (phase != 'move') return 'not_move_time';
    if (turn != p) return 'not_your_turn';
    TwMove? pick;
    for (final m in legal(p)) {
      if (m.from == from && m.to == to && (pick == null || m.die < pick.die)) pick = m;
    }
    if (pick == null) return 'illegal_move';
    final hit = apply(p, pick);
    moves++;
    _turnMoves++;
    last = TwLast(p, 'move', from, to, hit, rolled);
    if (off[p] == 15) {
      _endGame(p);
      return '';
    }
    if (dice.isEmpty || legal(p).isEmpty) phase = 'confirm';
    return '';
  }

  int _turnMoves = 0;
  (List<int>, List<int>, List<int>, List<int>)? _start;

  /// Ends the turn after the last move.
  String done(int p) {
    if (turn != p) return 'not_your_turn';
    if (phase != 'confirm') return 'not_done_yet';
    moves++;
    _endTurn();
    return '';
  }

  /// Takes back every move of this turn.
  String undo(int p) {
    final s0 = _start;
    if (turn != p || (phase != 'move' && phase != 'confirm') || s0 == null || _turnMoves == 0) return 'nothing_to_undo';
    board = List.of(s0.$1);
    bar = List.of(s0.$2);
    off = List.of(s0.$3);
    dice = List.of(s0.$4);
    _turnMoves = 0;
    phase = 'move';
    moves++;
    last = TwLast(p, 'undo', 0, 0, false, rolled);
    return '';
  }

  void _endTurn() {
    _turnMoves = 0;
    _start = null;
    turn = 1 - turn;
    phase = 'roll';
    dice = [];
  }

  void _endGame(int w) {
    final l = 1 - w;
    var pts = 1;
    if (off[l] == 0) {
      pts = 2;
      var inHome = bar[l] > 0;
      for (var r = 19; r <= 24; r++) {
        if (own(l, r) > 0) inHome = true;
      }
      if (inHome) pts = 3;
    }
    roundWinner = w;
    roundPoints = pts;
    scores[w] += pts;
    dice = [];
    if (scores[w] >= target) {
      phase = 'game_over';
      winner = w;
    } else {
      phase = 'round_over';
    }
  }

  void nextGame() {
    if (phase != 'round_over') return;
    final starter = 1 - roundWinner;
    _reset();
    turn = starter;
    gameNo++;
    roundWinner = -1;
    roundPoints = 0;
    last = null;
  }

  int pips(int p) {
    var s = bar[p] * 25;
    for (var r = 1; r <= 24; r++) {
      s += own(p, r) * r;
    }
    return s;
  }

  TawlaView view(int seat) {
    final mine = [0, for (var r = 1; r <= 24; r++) own(seat, r)];
    final theirs = [0, for (var r = 1; r <= 24; r++) opp(seat, r)];
    TwLast? l = last;
    if (l != null && l.seat != seat) {
      int flip(int x) => x == 25 ? 25 : (x <= 0 ? 0 : 25 - x);
      l = TwLast(l.seat, l.kind, flip(l.from), flip(l.to), l.hit, l.dice);
    }
    return TawlaView(
      seat: seat,
      mine: mine,
      theirs: theirs,
      bar: [bar[seat], bar[1 - seat]],
      off: [off[seat], off[1 - seat]],
      turn: turn,
      phase: phase,
      dice: List.of(dice),
      rolled: List.of(rolled),
      scores: List.of(scores),
      target: target,
      gameNo: gameNo,
      roundWinner: roundWinner,
      roundPoints: roundPoints,
      winner: winner,
      pips: [pips(seat), pips(1 - seat)],
      last: l,
      legal: legal(seat),
      moveNo: moves,
      canUndo: turn == seat && (phase == 'move' || phase == 'confirm') && _turnMoves > 0,
    );
  }

  // ---------- the computer opponent ----------

  /// Every distinct end position reachable this turn, with the moves that reach it.
  void _finals(int p, List<TwMove> path, Map<String, (List<TwMove>, TawlaEngine)> out) {
    final legalNow = legal(p);
    if (legalNow.isEmpty) {
      out.putIfAbsent(_key(), () => (List.of(path), this));
      return;
    }
    for (final m in legalNow) {
      final n = _copy()..apply(p, m);
      n.phase = 'move';
      n.turn = p;
      if (n.dice.isEmpty || n.off[p] == 15) {
        out.putIfAbsent(n._key(), () => ([...path, m], n));
      } else {
        n._finals(p, [...path, m], out);
      }
      if (out.length > 600) return;
    }
  }

  /// How good a position is for p (higher is better).
  double _eval(int p, int level) {
    final q = 1 - p;
    var score = (pips(q) - pips(p)) * 1.0 + off[p] * 6.0 + bar[q] * 14.0 - bar[p] * 14.0;
    if (level == 0) return score;
    // blots the opponent can hit, weighted by how far into my side they are
    for (var r = 1; r <= 24; r++) {
      final n = own(p, r);
      if (n == 1) {
        var shots = 0;
        for (var d = 1; d <= 12; d++) {
          final from = 25 - r + d; // the opponent point (their numbering) a d away from my blot
          if (from >= 1 && from <= 24 && own(q, from) > 0) shots++;
        }
        if (bar[q] > 0 && r >= 19) shots += 2;
        score -= shots * (level == 2 ? 2.2 : 1.2) * (r <= 12 ? 1.4 : 1.0);
      } else if (n >= 2) {
        score += r <= 6 ? 5.0 : (r <= 9 ? 3.0 : 1.5); // made points, home board most of all
      }
    }
    // a prime in front of the opponent
    var run = 0, bestRun = 0;
    for (var r = 1; r <= 12; r++) {
      run = own(p, r) >= 2 ? run + 1 : 0;
      bestRun = max(bestRun, run);
    }
    score += bestRun * bestRun * 1.5;
    return score;
  }

  /// The computer's whole turn, as a list of moves.
  List<TwMove> botPlan(int p, int level) {
    final finals = <String, (List<TwMove>, TawlaEngine)>{};
    final start = _copy();
    start.phase = 'move';
    start.turn = p;
    start._finals(p, [], finals);
    if (finals.isEmpty) return const [];
    if (level == 0) {
      final all = finals.values.toList();
      return all[_rnd.nextInt(all.length)].$1;
    }
    var best = finals.values.first;
    var bestScore = -1e9;
    for (final f in finals.values) {
      final s = f.$2._eval(p, level) + _rnd.nextDouble() * (level == 1 ? 2 : 0.2);
      if (s > bestScore) {
        bestScore = s;
        best = f;
      }
    }
    return best.$1;
  }
}
