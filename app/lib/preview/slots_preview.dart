import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../slots/machine_view.dart';

// Browser preview of the fruit slot's look and feel (no server, no account): the same machine
// the app shows (SlotMachine), with spins drawn here by the same paytable as the server
// (server/modules/src/36_slots.ts). Built by .github/workflows/preview.yml and served at
// haedirasso-star.github.io/rivalx/preview/slots/.

void main() => runApp(const _PreviewApp());

class _PreviewApp extends StatelessWidget {
  const _PreviewApp();
  @override
  Widget build(BuildContext context) => MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: ThemeData.dark(),
        home: Directionality(
          textDirection: TextDirection.rtl,
          child: Scaffold(
            backgroundColor: const Color(0xFF12031F),
            body: SlotMachine(points: 1000, bets: const [10, 20, 50, 100], onSpin: _draw),
          ),
        ),
      );
}

// symbol: weight, pays for 2 / 3 / 4 / 5 in a line (times the line bet); as on the server
const _table = {
  'cherry': [28, 4, 12, 40, 130],
  'lemon': [26, 0, 12, 40, 130],
  'orange': [22, 0, 16, 50, 160],
  'grapes': [16, 0, 25, 80, 250],
  'melon': [12, 0, 40, 130, 400],
  'bell': [8, 0, 65, 200, 650],
  'star': [5, 0, 100, 400, 1300],
  'gem': [3, 0, 200, 800, 2500],
  'seven': [2, 0, 400, 1500, 6000],
};
final _rnd = math.Random();
var _points = 1000;

Future<SlotSpin?> _draw(int bet) async {
  await Future.delayed(const Duration(milliseconds: 150));
  final total = _table.values.fold<int>(0, (a, v) => a + v[0]);
  String pick() {
    var x = _rnd.nextInt(total);
    for (final e in _table.entries) {
      if (x < e.value[0]) return e.key;
      x -= e.value[0];
    }
    return 'cherry';
  }

  final grid = [for (var r = 0; r < 5; r++) [for (var y = 0; y < 3; y++) pick()]];
  final lineBet = bet / slotLines.length;
  final wins = <Map<String, dynamic>>[];
  var win = 0;
  for (var l = 0; l < slotLines.length; l++) {
    final rows = slotLines[l];
    final first = grid[0][rows[0]];
    var count = 1;
    while (count < 5 && grid[count][rows[count]] == first) {
      count++;
    }
    if (count < 2) continue;
    final pay = (_table[first]![count - 1] * lineBet).floor();
    if (pay <= 0) continue;
    wins.add({'line': l, 'symbol': first, 'count': count, 'pay': pay});
    win += pay;
  }
  _points = _points - bet + win;
  if (_points < 10) _points = 1000; // the daily gift, at once in the preview
  return SlotSpin(grid: grid, wins: wins, win: win, points: _points);
}
