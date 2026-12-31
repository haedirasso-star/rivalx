// My move shows at once: the table the phone draws ahead must be the very one the server answers with.
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:rivalx/tawla/engine.dart';

String look(TawlaView v) => [v.seat, v.mine, v.theirs, v.bar, v.off, v.turn, v.phase, v.dice, v.rolled, v.pips, v.moveNo, v.canUndo, v.legal.map((m) => '${m.from}>${m.to}/${m.die}').toList()].join('|');

void main() {
  test('the table drawn ahead equals the real one, for both seats', () {
    var seen = 0;
    for (var seed = 0; seed < 40; seed++) {
      final rnd = Random(seed), e = TawlaEngine(1, rnd);
      for (var guard = 0; guard < 2000 && e.phase != 'game_over'; guard++) {
        final p = e.turn, v = e.view(p);
        if (e.phase == 'roll') {
          e.roll(p);
        } else if (e.phase == 'confirm') {
          final next = v.passed()!;
          e.done(p);
          expect(look(next), look(e.view(p)));
        } else {
          final m = v.legal[rnd.nextInt(v.legal.length)], next = v.after(m.from, m.to);
          expect(e.move(p, m.from, m.to), '');
          if (next == null) {
            expect(v.off[0], greaterThanOrEqualTo(14));
            continue;
          }
          expect(look(next), look(e.view(p)));
          expect([next.last!.seat, next.last!.from, next.last!.to, next.last!.hit], [p, m.from, m.to, e.last!.hit]);
          seen++;
        }
      }
    }
    expect(seen, greaterThan(500));
  });
  test('nothing is drawn ahead when it is not my turn or the move is not allowed', () {
    final e = TawlaEngine(1, Random(3));
    final p = e.turn;
    expect(e.view(p).after(24, 23), null);
    e.roll(p);
    if (e.phase == 'move') {
      expect(e.view(1 - p).after(24, 23), null);
      expect(e.view(p).after(2, 1), null);
    }
  });
}
