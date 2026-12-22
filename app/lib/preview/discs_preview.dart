import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../core/theme.dart';
import '../discs/engine.dart';
import '../discs/table_view.dart';
import '../domino/sfx.dart';
import '../widgets/dice3d.dart';

// Browser preview of the dice game's look (no server, no account): you against the computer on
// the same table the app draws (DiscsBoard). Built by .github/workflows/preview.yml and served at
// haedirasso-star.github.io/rivalx/preview/dice/ so the design can be checked without an APK.

void main() => runApp(const _PreviewApp());

class _PreviewApp extends StatelessWidget {
  const _PreviewApp();
  @override
  Widget build(BuildContext context) => MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: ThemeData.dark(),
        home: const Directionality(textDirection: TextDirection.rtl, child: _Game()),
      );
}

class _Game extends StatefulWidget {
  const _Game();
  @override
  State<_Game> createState() => _GameState();
}

class _GameState extends State<_Game> {
  final _rnd = math.Random();
  final _sfx = DominoSfx();
  late DiscsEngine _e = DiscsEngine(1, _rnd);
  List<int> _shown = [-1, -1, -1];
  DiceThrowPlan? _plan;
  double _side = 320;
  bool _busy = false;
  String? _result;
  int _resultSeat = 0;
  Color _resultColor = Colors.white;
  Timer? _bot;

  @override
  void initState() {
    super.initState();
    _scheduleBot();
  }

  @override
  void dispose() {
    _bot?.cancel();
    _sfx.dispose();
    super.dispose();
  }

  void _scheduleBot() {
    _bot?.cancel();
    if (_e.phase == 'roll' && _e.turn == 1) _bot = Timer(Duration(milliseconds: 900 + _rnd.nextInt(600)), () => _throw(1));
  }

  Future<void> _throw(int p) async {
    if (_busy || _e.phase != 'roll' || _e.turn != p) return;
    _busy = true;
    setState(() {
      _result = null;
      _plan = null;
    });
    _sfx.play('tw_shake');
    await Future.delayed(const Duration(milliseconds: 450));
    _e.roll(p);
    final g = DiscsGeom(_side);
    final plan = DiceThrowPlan.simulate(
      area: g.play,
      from: p == 0 ? AxisDirection.down : AxisDirection.up,
      values: List.of(_e.dice),
      size: _side * 0.085,
      seed: _rnd.nextInt(1 << 30),
      start: g.throwStart(p == 0),
      aim: g.throwAim(p == 0),
    );
    setState(() => _plan = plan);
    await Future.delayed(Duration(milliseconds: (plan.length / 120 * 1000).round() + 120));
    if (!mounted) return;
    final gain = _e.lastGain;
    setState(() {
      _resultSeat = p;
      _result = gain == 0 ? 'لا شيء' : '${gain > 0 ? '+' : '−'} ${gain.abs()}';
      _resultColor = gain == 0 ? const Color(0xE6FFFFFF) : (gain > 0 ? const Color(0xFF4ADE80) : const Color(0xFFFF6B5A));
    });
    await Future.delayed(const Duration(milliseconds: 650));
    if (_e.moved.isNotEmpty) {
      setState(() => _shown = List.of(_e.owner));
      _sfx.play('tw_move');
      await Future.delayed(const Duration(milliseconds: 800));
    }
    if (_e.phase == 'round_over' || _e.phase == 'match_over') {
      _sfx.play(_e.roundWinner == 0 ? 'win' : 'lose');
    } else if (_e.extra) {
      setState(() {
        _result = 'رمية مجانية! ارمِ مرة أخرى';
        _resultColor = const Color(0xFFF5C451);
      });
      await Future.delayed(const Duration(milliseconds: 700));
    }
    _busy = false;
    if (mounted) setState(() {});
    _scheduleBot();
  }

  void _again() {
    setState(() {
      _e = DiscsEngine(1, _rnd);
      _shown = [-1, -1, -1];
      _result = null;
      _plan = null;
    });
    _scheduleBot();
  }

  Widget _player(String name, bool active, int discs, {bool me = false}) => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
        child: Row(children: [
          Container(
            width: 42,
            height: 42,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: const Color(0xFF2A2118),
              border: Border.all(color: active ? RxColors.gold : const Color(0x33FFFFFF), width: 2),
              boxShadow: active ? [BoxShadow(color: RxColors.gold.withAlpha(150), blurRadius: 16)] : null,
            ),
            child: Icon(me ? Icons.person : Icons.smart_toy_outlined, color: RxColors.bone),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name, style: RxText.body(15, weight: FontWeight.w800)),
              Text(active ? (me ? 'دورك: ارمِ الزار' : 'يفكّر…') : 'يملك $discs/3', style: RxText.body(12, color: active ? RxColors.gold : const Color(0xB3F4F1EA), weight: FontWeight.w700)),
            ]),
          ),
          for (var i = 0; i < 3; i++)
            Container(
              width: 15,
              height: 15,
              margin: const EdgeInsets.only(left: 4),
              decoration: BoxDecoration(shape: BoxShape.circle, color: i < discs ? RxColors.gold : const Color(0x22FFFFFF), border: Border.all(color: const Color(0x55FFFFFF))),
            ),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final myTurn = _e.phase == 'roll' && _e.turn == 0 && !_busy;
    final over = !_busy && (_e.phase == 'round_over' || _e.phase == 'match_over');
    return Scaffold(
      backgroundColor: const Color(0xFF0B0806),
      body: Stack(children: [
        const Positioned.fill(
          child: DecoratedBox(decoration: BoxDecoration(gradient: RadialGradient(center: Alignment(0, -0.05), radius: 0.9, colors: [Color(0xFF3A2614), Color(0xFF120B06), Color(0xFF060403)]))),
        ),
        SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 520),
              child: Column(children: [
                Padding(padding: const EdgeInsets.fromLTRB(16, 10, 16, 0), child: Row(children: [Text('النرد', style: RxText.display(20)), const Spacer(), Text('معاينة التصميم', style: RxText.body(12, color: RxColors.muted))])),
                _player('Pro Bot', _e.phase == 'roll' && _e.turn == 1, _shown.where((o) => o == 1).length),
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    child: LayoutBuilder(builder: (context, box) {
                      _side = math.min(box.maxWidth, box.maxHeight);
                      return Center(
                        child: DiscsBoard(
                          side: _side,
                          owners: _shown,
                          plan: _plan,
                          onImpact: () => _sfx.play('tw_clack', volume: 0.9),
                          result: _result,
                          resultSeat: _resultSeat,
                          resultColor: _resultColor,
                          resultName: _resultSeat == 0 ? 'أنت' : 'Pro Bot',
                          resultKey: '$_result$_resultSeat${_e.moves}',
                        ),
                      );
                    }),
                  ),
                ),
                _player('أنت', myTurn, _shown.where((o) => o == 0).length, me: true),
                Padding(padding: const EdgeInsets.fromLTRB(24, 4, 24, 16), child: ThrowButton(label: 'ارمِ الزار', enabled: myTurn, onPressed: () => _throw(0))),
              ]),
            ),
          ),
        ),
        if (over)
          Positioned.fill(
            child: Container(
              color: const Color(0xB3000000),
              alignment: Alignment.center,
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Text(_e.roundWinner == 0 ? 'فزت!' : 'خسرت', style: RxText.display(40, color: _e.roundWinner == 0 ? RxColors.gold : RxColors.bone)),
                const SizedBox(height: 20),
                SizedBox(width: 220, child: ThrowButton(label: 'العب مرة ثانية', enabled: true, onPressed: _again)),
              ]),
            ),
          ),
      ]),
    );
  }
}
