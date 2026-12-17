// Card games for two: 51 and Konkan (Iraqi, 14 cards). Mirrors the server rules
// (server/modules/src/33_cards_rules.ts) so a game against the computer plays exactly like a
// UT match. Cards: 0..103 two decks (key = id % 52, suit = key ~/ 13: 0 spades, 1 hearts,
// 2 diamonds, 3 clubs; rank = key % 13 + 1, 1 = ace), 104..107 jokers.

import 'dart:math';

const cdLimit = 101;
const cdOpenMin = 51;
const cdHandSize = 14;

bool cdIsJoker(int id) => id >= 104;
int cdKey(int id) => id % 52;
int cdSuit(int id) => (id % 52) ~/ 13;
int cdRank(int id) => (id % 52) % 13 + 1;

int cdRankValue(int r, bool inSet) {
  if (r == 14) return 11;
  if (r == 1) return inSet ? 11 : 1;
  if (r >= 11) return 10;
  return r;
}

int cdHandValue(int id) => cdIsJoker(id) ? 25 : cdRankValue(cdRank(id), true);

int cdSum(List<int> ids) => ids.fold(0, (s, id) => s + cdHandValue(id));

class CdChecked {
  CdChecked(this.kind, this.cards, this.reps, this.pts);
  final String kind;
  final List<int> cards;
  final List<int> reps; // suit * 100 + rank (14 = high ace)
  final int pts;
}

/// A group of real cards as a meld, in display order, or null.
CdChecked? cdCheck(List<int> ids) {
  final nat = <int>[], jok = <int>[];
  for (final id in ids) {
    (cdIsJoker(id) ? jok : nat).add(id);
  }
  if (ids.length < 3 || jok.length > 1 || nat.length < 2) return null;
  var sameRank = true, distinct = true;
  final suits = <int>{};
  for (final n in nat) {
    if (cdRank(n) != cdRank(nat[0])) sameRank = false;
    if (!suits.add(cdSuit(n))) distinct = false;
  }
  if (sameRank && distinct && ids.length <= 4) {
    final r0 = cdRank(nat[0]);
    final sorted = [...nat]..sort((a, b) => cdSuit(a) - cdSuit(b));
    final reps = [for (final s in sorted) cdSuit(s) * 100 + r0];
    if (jok.isNotEmpty) {
      var miss = 0;
      while (suits.contains(miss)) {
        miss++;
      }
      sorted.add(jok[0]);
      reps.add(miss * 100 + r0);
    }
    return CdChecked('set', sorted, reps, ids.length * cdRankValue(r0, true));
  }
  for (final n in nat) {
    if (cdSuit(n) != cdSuit(nat[0])) return null;
  }
  final suit = cdSuit(nat[0]);
  for (final high in [false, true]) {
    int rr(int id) => cdRank(id) == 1 && high ? 14 : cdRank(id);
    final order = [...nat]..sort((a, b) => rr(a) - rr(b));
    final rs = [for (final o in order) rr(o)];
    var dup = false;
    for (var e = 1; e < rs.length; e++) {
      if (rs[e] == rs[e - 1]) dup = true;
    }
    if (dup) continue;
    var lo = rs.first, hi = rs.last;
    final gaps = hi - lo + 1 - rs.length;
    if (gaps > jok.length) continue;
    var start = lo;
    if (gaps == 0 && jok.length == 1) {
      if (hi < 14) {
        hi++;
      } else if (lo > 1) {
        start = --lo;
      } else {
        continue;
      }
    }
    final cards = <int>[], rp = <int>[];
    var pts = 0, ni = 0;
    for (var p = start; p <= hi; p++) {
      if (ni < order.length && rs[ni] == p) {
        cards.add(order[ni]);
        ni++;
      } else {
        cards.add(jok[0]);
      }
      rp.add(suit * 100 + p);
      pts += cdRankValue(p, false);
    }
    if (cards.length != ids.length) continue;
    return CdChecked('run', cards, rp, pts);
  }
  return null;
}

class _Cand {
  _Cand(this.keys, this.j, this.pts, this.hv, this.min);
  final List<int> keys;
  final int j, pts, hv, min;
}

class CdBest {
  CdBest(this.pts, this.melds);
  final int pts;
  final List<_Cand> melds;
}

List<_Cand> _cands(List<int> c, int jokers) {
  final out = <_Cand>[];
  final jl = jokers > 0 ? 1 : 0;
  for (var s = 0; s < 4; s++) {
    for (var st = 1; st <= 12; st++) {
      final keys = <int>[];
      var miss = 0, pts = 0;
      for (var en = st; en <= 14; en++) {
        if (st == 1 && en == 14) break;
        final key = s * 13 + (en == 14 ? 0 : en - 1);
        if (c[key] > 0) {
          keys.add(key);
        } else {
          miss++;
        }
        if (miss > jl) break;
        pts += cdRankValue(en, false);
        final len = en - st + 1;
        if (len >= 3 && keys.length >= 2 && keys.length + miss == len) {
          var hv = miss * 25;
          for (final k in keys) {
            hv += cdRankValue(k % 13 + 1, true);
          }
          out.add(_Cand([...keys], miss, pts, hv, keys.reduce(min)));
        }
      }
    }
  }
  for (var r = 1; r <= 13; r++) {
    final av = [for (var su = 0; su < 4; su++) if (c[su * 13 + r - 1] > 0) su * 13 + r - 1];
    final n = av.length;
    for (var mask = 1; mask < 1 << n; mask++) {
      final sub = [for (var b = 0; b < n; b++) if (mask & (1 << b) != 0) av[b]];
      if (sub.length < 2) continue;
      final v = cdRankValue(r, true);
      if (sub.length >= 3) out.add(_Cand(sub, 0, sub.length * v, sub.length * v, sub[0]));
      if (jl == 1 && sub.length <= 3) out.add(_Cand(sub, 1, (sub.length + 1) * v, sub.length * v + 25, sub[0]));
    }
  }
  return out;
}

/// The melds covering the most points. mustKey: a key (52 = joker) that has to be used, -1 none.
CdBest cdBest(List<int> hand, int mustKey, {bool byHand = false}) {
  final c = List.filled(52, 0);
  var jokers = 0;
  for (final id in hand) {
    if (cdIsJoker(id)) {
      jokers++;
    } else {
      c[cdKey(id)]++;
    }
  }
  final cands = _cands(c, jokers);
  final byMin = List.generate(52, (_) => <_Cand>[]);
  for (final cd in cands) {
    byMin[cd.min].add(cd);
  }
  final memo = <String, CdBest>{};
  CdBest go(int from, int j, bool done) {
    var at = from;
    while (at < 52 && c[at] == 0) {
      at++;
    }
    if (at >= 52) return CdBest(done || mustKey < 0 || (mustKey == 52 && j < jokers) ? 0 : -1, const []);
    final mk = '${c.join()}|$j|${done ? 1 : 0}|$at';
    final hit0 = memo[mk];
    if (hit0 != null) return hit0;
    c[at]--;
    var best = go(at, j, done);
    c[at]++;
    for (final cd in byMin[at]) {
      if (cd.j > j) continue;
      if (cd.keys.any((k) => c[k] <= 0)) continue;
      var hit = done;
      for (final k in cd.keys) {
        c[k]--;
        if (k == mustKey) hit = true;
      }
      final sub = go(at, j - cd.j, hit);
      for (final k in cd.keys) {
        c[k]++;
      }
      final gain = byHand ? cd.hv : cd.pts;
      if (sub.pts >= 0 && sub.pts + gain > best.pts) best = CdBest(sub.pts + gain, [cd, ...sub.melds]);
    }
    memo[mk] = best;
    return best;
  }

  return go(0, jokers, false);
}

/// Meld patterns to real card ids from the hand.
List<List<int>> cdPick(List<int> hand, List<_Cand> melds) {
  final left = [...hand];
  final out = <List<int>>[];
  for (final m in melds) {
    final g = <int>[];
    for (final k in m.keys) {
      final i = left.indexWhere((id) => !cdIsJoker(id) && cdKey(id) == k);
      if (i >= 0) g.add(left.removeAt(i));
    }
    for (var jj = 0; jj < m.j; jj++) {
      final i = left.indexWhere(cdIsJoker);
      if (i >= 0) g.add(left.removeAt(i));
    }
    out.add(g);
  }
  return out;
}

/// The hand arranged in its best melds (used by the hand sorter and the open helper).
List<List<int>> cdBestGroups(List<int> hand, {bool byHand = true}) => cdPick(hand, cdBest(hand, -1, byHand: byHand).melds);

int cdDeadwood(List<int> hand) => cdSum(hand) - cdBest(hand, -1, byHand: true).pts;

class CdMeld {
  CdMeld(this.owner, this.kind, this.cards, this.reps);
  final int owner;
  String kind;
  List<int> cards;
  List<int> reps;
}

class CdLast {
  CdLast(this.seat, this.kind, this.card, this.meld);
  final int seat, card, meld;
  final String kind;
  factory CdLast.fromJson(Map j) => CdLast((j['seat'] as num).toInt(), '${j['kind']}', (j['card'] as num?)?.toInt() ?? -1, (j['meld'] as num?)?.toInt() ?? -1);
}

class CdTableMeld {
  CdTableMeld(this.mine, this.kind, this.cards, this.reps);
  final bool mine;
  final String kind;
  final List<int> cards, reps;
}

List<int> _ints(dynamic v) => [for (final x in (v as List? ?? const [])) (x as num).toInt()];

/// What one player sees (same shape as the server's view).
class CardView {
  CardView.fromJson(Map j)
      : seat = (j['seat'] as num?)?.toInt() ?? 0,
        variant = '${j['variant'] ?? 'c51'}',
        hand = _ints(j['hand']),
        oppCount = (j['oppCount'] as num?)?.toInt() ?? 0,
        oppHand = _ints(j['oppHand']),
        stock = (j['stock'] as num?)?.toInt() ?? 0,
        discard = _ints(j['discard']),
        discardCount = (j['discardCount'] as num?)?.toInt() ?? 0,
        melds = [
          for (final m in (j['melds'] as List? ?? const []))
            CdTableMeld((m as Map)['mine'] == true, '${m['kind']}', _ints(m['cards']), _ints(m['reps']))
        ],
        opened = [for (final o in (j['opened'] as List? ?? const [false, false])) o == true],
        turn = (j['turn'] as num?)?.toInt() ?? 0,
        phase = '${j['phase'] ?? 'draw'}',
        taken = (j['taken'] as num?)?.toInt() ?? -1,
        scores = _ints(j['scores'] ?? const [0, 0]),
        wins = _ints(j['wins'] ?? const [0, 0]),
        need = (j['need'] as num?)?.toInt() ?? 1,
        gameNo = (j['gameNo'] as num?)?.toInt() ?? 1,
        roundNo = (j['roundNo'] as num?)?.toInt() ?? 1,
        roundWinner = (j['roundWinner'] as num?)?.toInt() ?? -1,
        roundPts = _ints(j['roundPts'] ?? const [0, 0]),
        roundDouble = j['roundDouble'] == true,
        winner = (j['winner'] as num?)?.toInt() ?? -1,
        last = j['last'] is Map ? CdLast.fromJson(j['last'] as Map) : null,
        moveNo = (j['moveNo'] as num?)?.toInt() ?? 0,
        spectator = j['spectator'] == true,
        watchers = (j['watchers'] as num?)?.toInt() ?? 0,
        handCounts = _ints(j['handCounts'] ?? const []);

  final int seat;
  final String variant;
  final List<int> hand;
  final int oppCount;
  final List<int> oppHand;
  final int stock;
  final List<int> discard;
  final int discardCount;
  final List<CdTableMeld> melds;
  final List<bool> opened; // [me, them]
  final int turn;
  final String phase;
  final int taken;
  final List<int> scores, wins; // [me, them]
  final int need, gameNo, roundNo, roundWinner;
  final List<int> roundPts;
  final bool roundDouble;
  final int winner;
  final CdLast? last;
  final int moveNo;
  final bool spectator;
  final int watchers;
  final List<int> handCounts;

  int get other => 1 - seat;
  bool get myTurn => !spectator && turn == seat && (phase == 'draw' || phase == 'play');
  bool get isKonkan => variant == 'kon';
  bool get roundEnded => phase == 'round_over' || phase == 'game_over' || phase == 'match_over';
  int? get topDiscard => discard.isEmpty ? null : discard.last;
}

/// The full game, for playing the computer on the phone.
class CardsEngine {
  CardsEngine(String variant, int need, this._rnd)
      : variant = variant == 'kon' ? 'kon' : 'c51',
        need = need == 2 ? 2 : 1 {
    starter = _rnd.nextInt(2);
    _deal();
  }

  final Random _rnd;
  final String variant;
  final int need;
  List<int> stock = [], discard = [];
  List<List<int>> hands = [[], []];
  List<bool> opened = [false, false];
  List<int> openedTurn = [-1, -1];
  List<CdMeld> melds = [];
  int turn = 0, turnNo = 0;
  String phase = 'draw';
  int taken = -1;
  List<int> scores = [0, 0], wins = [0, 0];
  int gameNo = 1, roundNo = 0, starter = 0, roundWinner = -1;
  List<int> roundPts = [0, 0];
  bool roundDouble = false;
  List<List<int>> reveal = [[], []];
  int winner = -1;
  CdLast? last;
  int moves = 0, reshuffles = 0;

  void _deal() {
    final deck = List.generate(108, (i) => i)..shuffle(_rnd);
    hands = [deck.sublist(0, cdHandSize), deck.sublist(cdHandSize, cdHandSize * 2)];
    hands[starter].add(deck[cdHandSize * 2]);
    stock = deck.sublist(cdHandSize * 2 + 1);
    discard = [];
    opened = [false, false];
    openedTurn = [-1, -1];
    melds = [];
    turn = starter;
    turnNo = 0;
    phase = 'play';
    taken = -1;
    roundNo++;
    roundWinner = -1;
    roundPts = [0, 0];
    roundDouble = false;
    reveal = [[], []];
    reshuffles = 0;
    last = null;
    moves++;
  }

  bool usable(int seat, int card) {
    final hand = [...hands[seat], card];
    final must = cdIsJoker(card) ? 52 : cdKey(card);
    if (variant == 'kon') return true;
    if (!opened[seat]) return cdBest(hand, must).pts >= cdOpenMin;
    if (cdBest(hand, must).pts > 0) return true;
    return melds.any((m) => cdCheck([...m.cards, card]) != null);
  }

  static bool _take(List<int> hand, List<int> ids) {
    final copy = [...hand];
    for (final id in ids) {
      if (!copy.remove(id)) return false;
    }
    hand
      ..clear()
      ..addAll(copy);
    return true;
  }

  static bool _unique(List<int> ids) => ids.toSet().length == ids.length;

  String draw(int seat) {
    if (phase != 'draw') return 'not_now';
    if (turn != seat) return 'not_your_turn';
    if (stock.isEmpty) {
      if (discard.length <= 1 || reshuffles >= 2) {
        _endRound(-1);
        return '';
      }
      final top = discard.removeLast();
      stock = [...discard]..shuffle(_rnd);
      discard = [top];
      reshuffles++;
    }
    hands[seat].add(stock.removeLast());
    phase = 'play';
    last = CdLast(seat, 'draw', -1, -1);
    moves++;
    return '';
  }

  String takeDiscard(int seat) {
    if (phase != 'draw') return 'not_now';
    if (turn != seat) return 'not_your_turn';
    if (discard.isEmpty) return 'empty';
    final card = discard.last;
    if (!usable(seat, card)) return opened[seat] || variant == 'kon' ? 'cannot_use' : 'need_51';
    discard.removeLast();
    hands[seat].add(card);
    taken = variant == 'kon' ? -1 : card;
    phase = 'play';
    last = CdLast(seat, 'take', card, -1);
    moves++;
    return '';
  }

  String open(int seat, List<List<int>> groups) {
    if (variant != 'c51') return 'not_allowed';
    if (phase != 'play' || turn != seat) return 'not_your_turn';
    if (opened[seat]) return 'already_open';
    if (groups.isEmpty || groups.length > 6) return 'bad_melds';
    final all = <int>[];
    final checked = <CdChecked>[];
    var total = 0;
    for (final g in groups) {
      final ok = cdCheck(g);
      if (ok == null) return 'bad_meld';
      checked.add(ok);
      total += ok.pts;
      all.addAll(g);
    }
    if (!_unique(all)) return 'bad_melds';
    if (total < cdOpenMin) return 'need_51';
    if (taken >= 0 && !all.contains(taken)) return 'must_use_taken';
    final hand = [...hands[seat]];
    if (!_take(hand, all)) return 'not_in_hand';
    hands[seat] = hand;
    for (final m in checked) {
      melds.add(CdMeld(seat, m.kind, m.cards, m.reps));
    }
    opened[seat] = true;
    openedTurn[seat] = turnNo;
    taken = -1;
    last = CdLast(seat, 'open', -1, melds.length - 1);
    moves++;
    _checkOut(seat);
    return '';
  }

  String meld(int seat, List<int> ids) {
    if (variant != 'c51') return 'not_allowed';
    if (phase != 'play' || turn != seat) return 'not_your_turn';
    if (!opened[seat]) return 'open_first';
    if (!_unique(ids)) return 'bad_meld';
    final ok = cdCheck(ids);
    if (ok == null) return 'bad_meld';
    final hand = [...hands[seat]];
    if (!_take(hand, ids)) return 'not_in_hand';
    hands[seat] = hand;
    melds.add(CdMeld(seat, ok.kind, ok.cards, ok.reps));
    if (ids.contains(taken)) taken = -1;
    last = CdLast(seat, 'meld', -1, melds.length - 1);
    moves++;
    _checkOut(seat);
    return '';
  }

  String add(int seat, int meldIdx, List<int> ids) {
    if (variant != 'c51') return 'not_allowed';
    if (phase != 'play' || turn != seat) return 'not_your_turn';
    if (!opened[seat]) return 'open_first';
    if (meldIdx < 0 || meldIdx >= melds.length || ids.isEmpty || !_unique(ids)) return 'bad_meld';
    final m = melds[meldIdx];
    final ok = cdCheck([...m.cards, ...ids]);
    if (ok == null) return 'does_not_fit';
    final hand = [...hands[seat]];
    if (!_take(hand, ids)) return 'not_in_hand';
    hands[seat] = hand;
    m
      ..kind = ok.kind
      ..cards = ok.cards
      ..reps = ok.reps;
    if (ids.contains(taken)) taken = -1;
    last = CdLast(seat, 'add', ids[0], meldIdx);
    moves++;
    _checkOut(seat);
    return '';
  }

  String swap(int seat, int meldIdx, int card) {
    if (variant != 'c51') return 'not_allowed';
    if (phase != 'play' || turn != seat) return 'not_your_turn';
    if (!opened[seat]) return 'open_first';
    if (meldIdx < 0 || meldIdx >= melds.length || cdIsJoker(card)) return 'bad_meld';
    final m = melds[meldIdx];
    final at = m.cards.indexWhere(cdIsJoker);
    if (at < 0) return 'no_joker';
    final rr = m.reps[at] % 100;
    final want = (m.reps[at] ~/ 100) * 13 + (rr == 14 ? 0 : rr - 1);
    if (cdKey(card) != want) return 'does_not_fit';
    if (!hands[seat].contains(card)) return 'not_in_hand';
    final joker = m.cards[at];
    final next = [...m.cards]..[at] = card;
    final ok = cdCheck(next);
    if (ok == null) return 'does_not_fit';
    hands[seat]
      ..remove(card)
      ..add(joker);
    m
      ..kind = ok.kind
      ..cards = ok.cards
      ..reps = ok.reps;
    if (taken == card) taken = -1;
    last = CdLast(seat, 'swap', card, meldIdx);
    moves++;
    return '';
  }

  String discardCard(int seat, int card) {
    if (phase != 'play' || turn != seat) return 'not_your_turn';
    if (taken >= 0) return 'must_use_taken';
    if (!hands[seat].remove(card)) return 'not_in_hand';
    discard.add(card);
    last = CdLast(seat, 'discard', card, -1);
    moves++;
    if (hands[seat].isEmpty) {
      _endRound(seat);
      return '';
    }
    turn = 1 - turn;
    turnNo++;
    phase = 'draw';
    taken = -1;
    return '';
  }

  String declare(int seat, int card) {
    if (variant != 'kon') return 'not_allowed';
    if (phase != 'play' || turn != seat) return 'not_your_turn';
    final hand = [...hands[seat]];
    if (!hand.remove(card)) return 'not_in_hand';
    final groups = cdBestGroups(hand);
    final used = groups.fold<int>(0, (s, g) => s + g.length);
    if (used != hand.length) return 'not_complete';
    for (final g in groups) {
      final ok = cdCheck(g);
      if (ok != null) melds.add(CdMeld(seat, ok.kind, ok.cards, ok.reps));
    }
    hands[seat] = [];
    discard.add(card);
    last = CdLast(seat, 'declare', card, -1);
    moves++;
    _endRound(seat);
    return '';
  }

  void _checkOut(int seat) {
    if (hands[seat].isEmpty && phase == 'play') _endRound(seat);
  }

  void _endRound(int w) {
    roundWinner = w;
    reveal = [[...hands[0]], [...hands[1]]];
    roundPts = [0, 0];
    roundDouble = false;
    if (w >= 0) {
      final loser = 1 - w;
      var pts = 0;
      if (variant == 'kon') {
        pts = cdDeadwood(hands[loser]);
      } else {
        pts = opened[loser] ? cdSum(hands[loser]) : 100;
        if (openedTurn[w] == turnNo) {
          roundDouble = true;
          pts *= 2;
        }
      }
      roundPts[loser] = pts;
      scores[loser] += pts;
    }
    phase = 'round_over';
    if (scores[0] >= cdLimit || scores[1] >= cdLimit) {
      final gw = scores[0] == scores[1] ? (w >= 0 ? w : 0) : (scores[0] < scores[1] ? 0 : 1);
      wins[gw]++;
      if (wins[gw] >= need) {
        winner = gw;
        phase = 'match_over';
      } else {
        phase = 'game_over';
      }
    }
    moves++;
  }

  void nextRound() {
    if (phase == 'game_over') {
      scores = [0, 0];
      gameNo++;
    } else if (phase != 'round_over') {
      return;
    }
    starter = 1 - starter;
    _deal();
  }

  // ------------------------------------------------------------ the computer

  /// Draw step of the computer.
  void botDraw(int seat, int level) {
    if (turn != seat || phase != 'draw') return;
    final hand = hands[seat];
    final top = discard.isEmpty ? -1 : discard.last;
    var take = false;
    if (top >= 0 && level >= 2) {
      if (variant == 'kon') {
        take = _bestAfter([...hand, top], top) < cdDeadwood(hand) - 2;
      } else {
        take = usable(seat, top) && (opened[seat] || cdBest(hand, -1).pts < cdOpenMin);
      }
    }
    if (!take || takeDiscard(seat).isNotEmpty) draw(seat);
  }

  /// Play step of the computer: lay down what it can, then discard (or declare).
  void botPlay(int seat, int level) {
    if (turn != seat || phase != 'play') return;
    final hand = hands[seat];
    if (variant == 'kon') {
      for (var i = 0; i < hand.length; i++) {
        final rest = [...hand]..removeAt(i);
        if (cdDeadwood(rest) == 0 && declare(seat, hand[i]).isEmpty) return;
      }
      discardCard(seat, pickDiscard(hand, level));
      return;
    }
    final must = taken >= 0 ? (cdIsJoker(taken) ? 52 : cdKey(taken)) : -1;
    if (!opened[seat]) {
      final b = cdBest(hand, must);
      if (b.pts >= cdOpenMin) open(seat, cdPick(hand, b.melds));
    }
    if (opened[seat] && phase == 'play') {
      final b2 = cdBest(hands[seat], must);
      if (b2.pts > 0) {
        for (final g in cdPick(hands[seat], b2.melds)) {
          if (phase != 'play') break;
          meld(seat, g);
        }
      }
      var again = true, guard = 0;
      while (again && phase == 'play' && guard++ < 40) {
        again = false;
        final h = [...hands[seat]];
        outer:
        for (final card in h) {
          for (var m = 0; m < melds.length; m++) {
            if (cdIsJoker(card) && level < 3) continue;
            if (add(seat, m, [card]).isEmpty) {
              again = true;
              break outer;
            }
            if (level >= 2 && swap(seat, m, card).isEmpty) {
              again = true;
              break outer;
            }
          }
        }
      }
    }
    if (phase != 'play') return;
    if (taken >= 0) {
      final t = taken;
      taken = -1;
      discardCard(seat, t);
      return;
    }
    discardCard(seat, pickDiscard(hands[seat], level));
  }

  int _bestAfter(List<int> hand, int keep) {
    var best = 1 << 30;
    for (var i = 0; i < hand.length; i++) {
      if (hand[i] == keep) continue;
      final d = cdDeadwood([...hand]..removeAt(i));
      if (d < best) best = d;
    }
    return best;
  }

  int pickDiscard(List<int> hand, int level) {
    if (level <= 1) {
      final plain = hand.where((id) => !cdIsJoker(id)).toList();
      if (plain.isEmpty) return hand.first;
      final inMeld = cdBestGroups(hand).expand((g) => g).toSet();
      final loose = plain.where((id) => !inMeld.contains(id)).toList();
      final from = loose.isNotEmpty ? loose : plain;
      return from[_rnd.nextInt(from.length)];
    }
    var bestCard = hand.first;
    var bestScore = 1 << 30;
    for (var i = 0; i < hand.length; i++) {
      if (cdIsJoker(hand[i])) continue;
      final score = cdDeadwood([...hand]..removeAt(i)) * 10 - cdHandValue(hand[i]);
      if (score < bestScore) {
        bestScore = score;
        bestCard = hand[i];
      }
    }
    return bestCard;
  }

  Map<String, dynamic> viewJson(int seat) {
    final o = 1 - seat;
    final ended = phase == 'round_over' || phase == 'game_over' || phase == 'match_over';
    return {
      'seat': seat,
      'variant': variant,
      'hand': [...hands[seat]],
      'oppCount': hands[o].length,
      'oppHand': ended ? reveal[o] : <int>[],
      'stock': stock.length,
      'discard': discard.length > 6 ? discard.sublist(discard.length - 6) : [...discard],
      'discardCount': discard.length,
      'melds': [
        for (final m in melds) {'mine': m.owner == seat, 'kind': m.kind, 'cards': m.cards, 'reps': m.reps}
      ],
      'opened': [opened[seat], opened[o]],
      'turn': turn,
      'phase': phase,
      'taken': turn == seat ? taken : -1,
      'scores': [scores[seat], scores[o]],
      'wins': [wins[seat], wins[o]],
      'need': need,
      'gameNo': gameNo,
      'roundNo': roundNo,
      'roundWinner': roundWinner,
      'roundPts': [roundPts[seat], roundPts[o]],
      'roundDouble': roundDouble,
      'winner': winner,
      'last': last == null ? null : {'seat': last!.seat, 'kind': last!.kind, 'card': last!.card, 'meld': last!.meld},
      'moveNo': moves,
    };
  }

  CardView view(int seat) => CardView.fromJson(viewJson(seat));
}
