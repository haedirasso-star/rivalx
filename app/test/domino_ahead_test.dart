// My tile lies down at once: the table drawn ahead must be the one the rules give.
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:rivalx/domino/engine.dart';

String look(DominoView v) => [v.hand.map((t) => t.id), v.otherCount, v.boneyard, v.first?.id, v.armL.map((p) => '${p.m}${p.o}'), v.armR.map((p) => '${p.m}${p.o}'), v.ends, v.turn, v.phase, v.moveNo, v.legal.length, v.canDraw, v.canPass, v.last?.seat, v.last?.tile?.id, v.last?.side].join('|');

void main() {
  test('the table drawn ahead equals the real one', () {
    var seen = 0;
    for (var seed = 0; seed < 60; seed++) {
      final rnd = Random(seed), e = DominoEngine(1, rnd);
      while (e.phase == 'play') {
        final p = e.turn, v = e.view(p);
        if (v.canDraw) {
          e.draw(p);
        } else if (v.canPass) {
          e.pass(p);
        } else {
          final m = v.legal[rnd.nextInt(v.legal.length)], next = v.after(m);
          expect(e.view(1 - p).after(m), null, reason: 'not their turn');
          expect(e.play(p, m), '');
          if (v.hand.length == 1) {
            expect(next, null);
          } else {
            expect(look(next!), look(e.view(p)));
            seen++;
          }
        }
      }
    }
    expect(seen, greaterThan(200));
  });
}
