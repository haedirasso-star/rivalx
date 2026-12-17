// The phone's card rules must play exactly like the server's (server/modules/test/run.js).
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:rivalx/cards/engine.dart';

int c(String s, [int deck = 0]) {
  if (s == 'JK') return 104 + deck;
  const su = {'S': 0, 'H': 1, 'D': 2, 'C': 3};
  const rk = {'A': 1, 'J': 11, 'Q': 12, 'K': 13};
  final r = rk[s.substring(0, s.length - 1)] ?? int.parse(s.substring(0, s.length - 1));
  return deck * 52 + su[s[s.length - 1]]! * 13 + r - 1;
}

List<int> ids(String s) => [for (final x in s.split(' ')) c(x)];

int count(CardsEngine e) =>
    e.stock.length + e.discard.length + e.hands[0].length + e.hands[1].length + e.melds.fold<int>(0, (n, m) => n + m.cards.length);

void main() {
  test('melds', () {
    expect(cdCheck(ids('7H 7S 7D'))!.kind, 'set');
    expect(cdCheck(ids('7H 7S')), isNull);
    expect(cdCheck(ids('AH 2H 3H'))!.pts, 6);
    expect(cdCheck(ids('QH KH AH'))!.pts, 31);
    expect(cdCheck(ids('KH AH 2H')), isNull);
    final r = cdCheck([c('5S'), c('JK'), c('7S')])!;
    expect(r.cards[1], 104);
    expect(r.pts, 18);
  });

  test('51 opening and scoring', () {
    final e = CardsEngine('c51', 2, Random(6));
    e
      ..turn = 0
      ..phase = 'play'
      ..taken = -1
      ..turnNo = 7;
    e.hands[0] = ids('10H JH QH KH 9S 9D 9C 2D');
    e.hands[1] = ids('KS 5D');
    expect(e.open(0, [ids('10H JH QH'), ids('4S 4D 4C')]), 'bad_meld');
    expect(e.open(0, [ids('10H JH QH KH'), ids('9S 9D 9C')]), '');
    expect(e.discardCard(0, c('2D')), '');
    expect(e.roundPts[1], 200);
    expect(e.phase, 'game_over');
  });

  test('konkan declare', () {
    final e = CardsEngine('kon', 1, Random(8));
    e
      ..turn = 1
      ..phase = 'play';
    e.hands[1] = ids('2H 3H 4H 5H 7S 7D 7C JC QC KC 9D 9S 9H AD 4S');
    e.hands[0] = ids('KS 5D 6C');
    expect(e.declare(1, c('4S')), 'not_complete');
    e.hands[1] = [...ids('2H 3H 4H 5H 7S 7D 7C JC QC KC 9D 9S 9H'), 104, c('8D')];
    expect(e.declare(1, c('8D')), '');
    expect(e.roundPts[0], 21);
  });

  test('computer matches finish and never lose a card', () {
    for (var g = 0; g < 30; g++) {
      final e = CardsEngine(g.isOdd ? 'kon' : 'c51', g % 3 == 0 ? 2 : 1, Random(g));
      var guard = 0;
      while (e.phase != 'match_over' && guard++ < 20000) {
        if (e.phase == 'round_over' || e.phase == 'game_over') {
          e.nextRound();
          continue;
        }
        final before = e.moves;
        if (e.phase == 'draw') {
          e.botDraw(e.turn, 1 + guard % 3);
        } else {
          e.botPlay(e.turn, 1 + guard % 3);
        }
        expect(e.moves > before, true);
        expect(count(e), 108);
      }
      expect(e.phase, 'match_over');
      final v = e.view(0);
      expect(v.hand.length, e.hands[0].length);
    }
  });
}
