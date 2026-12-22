import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/sfx.dart';
import '../widgets/common.dart';
import '../widgets/guest_gate.dart';
import 'casino_common.dart';

/// European roulette (one zero), free for fun points. The server picks the number; the wheel
/// turns to it. Wheel centre, felt and chips: react-casino-roulette (MIT).
class RouletteScreen extends StatefulWidget {
  const RouletteScreen({super.key});
  @override
  State<RouletteScreen> createState() => _RouletteScreenState();
}

const _order = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const _red = {1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36};
Color _numColor(int n) => n == 0 ? const Color(0xFF0B7A33) : (_red.contains(n) ? const Color(0xFFC0161E) : const Color(0xFF151515));

class _Bet {
  _Bet(this.type, this.value);
  final String type;
  final int value;
  String get key => '$type:$value';
}

class _RouletteScreenState extends State<RouletteScreen> with TickerProviderStateMixin {
  final _sfx = DominoSfx();
  late final AnimationController _spin = AnimationController(vsync: this, duration: const Duration(milliseconds: 5200));
  final Map<String, int> _bets = {};
  final Map<String, _Bet> _betDefs = {};
  List<Map<String, dynamic>> _lastBets = [];
  int _points = 0, _chip = 10, _lastBack = 0;
  int? _number;
  double _wheelFrom = 0, _wheelTo = 0, _ballFrom = 0, _ballTo = 0;
  bool _busy = false, _loading = true;
  final List<int> _history = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _spin.dispose();
    _sfx.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    if (app.isGuest) return setState(() => _loading = false);
    try {
      final r = await app.rpc('roulette_info');
      if (!mounted) return;
      setState(() {
        _points = (r['points'] as num).toInt();
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      showError(context, e);
    }
  }

  int get _total => _bets.values.fold(0, (a, b) => a + b);

  void _place(_Bet b) {
    if (_busy) return;
    if (_total + _chip > _points) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.isAr ? 'نقاطك ما تكفي' : 'Not enough points')));
      return;
    }
    if ((_bets[b.key] ?? 0) + _chip > 1000) return;
    HapticFeedback.selectionClick();
    _sfx.play('cd_place');
    setState(() {
      _bets[b.key] = (_bets[b.key] ?? 0) + _chip;
      _betDefs[b.key] = b;
      _number = null;
      _lastBack = 0;
    });
  }

  void _clear() => setState(() => _bets.clear());

  void _repeat() {
    if (_busy || _lastBets.isEmpty) return;
    var total = 0;
    for (final b in _lastBets) {
      total += (b['amount'] as int);
    }
    if (total > _points) return;
    setState(() {
      _bets.clear();
      for (final b in _lastBets) {
        final d = _Bet(b['type'] as String, b['value'] as int);
        _bets[d.key] = b['amount'] as int;
        _betDefs[d.key] = d;
      }
    });
  }

  Future<void> _go() async {
    if (_busy || _bets.isEmpty) return;
    final bets = [
      for (final e in _bets.entries) {'type': _betDefs[e.key]!.type, 'value': _betDefs[e.key]!.value, 'amount': e.value},
    ];
    setState(() {
      _busy = true;
      _points -= _total;
    });
    Map<String, dynamic> r;
    try {
      r = await AppScope.read(context).rpc('roulette_spin', {'bets': bets});
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _points += _total;
      });
      showError(context, e);
      return;
    }
    if (!mounted) return;
    final n = (r['number'] as num).toInt();
    // wheel turns forward a few times; the ball runs the other way and stops on the pocket
    final seg = 2 * math.pi / 37;
    final idx = _order.indexOf(n);
    _wheelFrom = _wheelTo % (2 * math.pi);
    _wheelTo = _wheelFrom + 2 * math.pi * 3 + seg * 0.0;
    _ballFrom = _ballTo % (2 * math.pi);
    // ball's final angle on screen = wheel angle + pocket angle
    final target = _wheelTo + idx * seg;
    var ballEnd = target - 2 * math.pi * 5;
    while (ballEnd > _ballFrom - 2 * math.pi * 4) {
      ballEnd -= 2 * math.pi;
    }
    _ballTo = ballEnd;
    _sfx.play('tw_roll');
    HapticFeedback.mediumImpact();
    _spin.value = 0;
    await _spin.forward();
    if (!mounted) return;
    final back = (r['back'] as num).toInt();
    setState(() {
      _number = n;
      _lastBack = back;
      _points = (r['points'] as num).toInt();
      _history.insert(0, n);
      if (_history.length > 12) _history.removeLast();
      _lastBets = bets;
      _bets.clear();
      _busy = false;
    });
    _sfx.play(back > 0 ? 'win' : 'tw_clack');
    if (back > 0) HapticFeedback.heavyImpact();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final title = s.isAr ? 'روليت' : 'Roulette';
    if (app.isGuest) return Scaffold(appBar: AppBar(title: Text(title)), body: GuestGate(title: title));
    return Scaffold(
      backgroundColor: const Color(0xFF06140B),
      appBar: AppBar(backgroundColor: Colors.transparent, title: Text(title), actions: [
        Padding(padding: const EdgeInsetsDirectional.only(end: 12), child: Center(child: FunPoints(_points, isAr: s.isAr))),
      ]),
      body: _loading
          ? const Center(child: CircularProgressIndicator(color: tableGold, strokeWidth: 2))
          : SafeArea(
              child: Column(children: [
                // the wheel
                Expanded(
                  flex: 5,
                  child: Center(
                    child: AspectRatio(
                      aspectRatio: 1,
                      child: Padding(
                        padding: const EdgeInsets.all(8),
                        child: AnimatedBuilder(
                          animation: _spin,
                          builder: (context, _) {
                            final t = Curves.easeOutCubic.transform(_spin.value);
                            final wheel = _wheelFrom + (_wheelTo - _wheelFrom) * t;
                            final ball = _ballFrom + (_ballTo - _ballFrom) * t;
                            // the ball drops from the outer track to the pockets near the end
                            final drop = Curves.easeIn.transform(((_spin.value - .55) / .45).clamp(0.0, 1.0));
                            return Stack(alignment: Alignment.center, children: [
                              CustomPaint(size: Size.infinite, painter: _WheelPainter(wheel)),
                              FractionallySizedBox(
                                widthFactor: .42,
                                heightFactor: .42,
                                child: Transform.rotate(angle: wheel, child: Image.asset('assets/casino/roulette_center.png', filterQuality: FilterQuality.medium)),
                              ),
                              LayoutBuilder(builder: (context, c) {
                                final rr = c.maxWidth / 2;
                                final radius = rr * (.9 - .17 * (_spin.isAnimating ? drop : 1));
                                return Transform.translate(
                                  offset: Offset(radius * math.sin(ball), -radius * math.cos(ball)),
                                  child: Container(
                                    width: rr * .065,
                                    height: rr * .065,
                                    decoration: const BoxDecoration(
                                      shape: BoxShape.circle,
                                      gradient: RadialGradient(colors: [Colors.white, Color(0xFFBDBDBD)], center: Alignment(-.3, -.3)),
                                      boxShadow: [BoxShadow(color: Color(0x99000000), blurRadius: 4, offset: Offset(1, 2))],
                                    ),
                                  ),
                                );
                              }),
                              if (_number != null && !_busy)
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                                  decoration: BoxDecoration(color: _numColor(_number!), borderRadius: BorderRadius.circular(14), border: Border.all(color: tableGold, width: 2)),
                                  child: Text('$_number', style: RxText.display(30, color: Colors.white)),
                                ),
                            ]);
                          },
                        ),
                      ),
                    ),
                  ),
                ),
                // last numbers and the result
                SizedBox(
                  height: 34,
                  child: Row(children: [
                    const SizedBox(width: 12),
                    Expanded(
                      child: ListView(scrollDirection: Axis.horizontal, children: [
                        for (final n in _history)
                          Container(
                            width: 28,
                            margin: const EdgeInsets.only(right: 4),
                            alignment: Alignment.center,
                            decoration: BoxDecoration(color: _numColor(n), borderRadius: BorderRadius.circular(6)),
                            child: Text('$n', style: RxText.mono(12, color: Colors.white)),
                          ),
                      ]),
                    ),
                    if (_lastBack > 0)
                      Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text('+$_lastBack', style: RxText.mono(18, color: RxColors.win)))
                    else if (_number != null)
                      Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text(s.isAr ? 'حظ أوفر' : 'No win', style: RxText.body(13, color: RxColors.muted))),
                  ]),
                ),
                const SizedBox(height: 6),
                // the betting board on felt
                Expanded(flex: 6, child: Padding(padding: const EdgeInsets.symmetric(horizontal: 8), child: _Board(bets: _bets, onBet: _place))),
                // chips and buttons
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
                  child: Row(children: [
                    for (final v in const [10, 100, 500])
                      GestureDetector(
                        onTap: () => setState(() => _chip = v),
                        child: Padding(padding: const EdgeInsets.only(right: 8), child: CasinoChip(v, size: 46, selected: _chip == v)),
                      ),
                    const Spacer(),
                    IconButton(onPressed: _busy || _bets.isEmpty ? null : _clear, icon: const Icon(Icons.delete_outline_rounded), color: RxColors.bone),
                    IconButton(onPressed: _busy || _lastBets.isEmpty ? null : _repeat, icon: const Icon(Icons.replay_rounded), color: RxColors.bone),
                    const SizedBox(width: 4),
                    DecoratedBox(
                      decoration: BoxDecoration(gradient: RxColors.goldGradient, borderRadius: BorderRadius.circular(16)),
                      child: TextButton(
                        key: const ValueKey('roulette_spin'),
                        onPressed: _busy || _bets.isEmpty ? null : _go,
                        style: TextButton.styleFrom(foregroundColor: Colors.black, padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12)),
                        child: Text(_busy ? '...' : (s.isAr ? 'لفّ  $_total' : 'SPIN  $_total'), style: RxText.display(17, color: Colors.black)),
                      ),
                    ),
                  ]),
                ),
              ]),
            ),
    );
  }
}

/// The wheel's numbered pockets, drawn turning by [angle].
class _WheelPainter extends CustomPainter {
  _WheelPainter(this.angle);
  final double angle;
  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final r = size.shortestSide / 2;
    // wood rim
    canvas.drawCircle(c, r, Paint()..shader = const RadialGradient(colors: [Color(0xFF6B3A1A), Color(0xFF3B1E0B)], stops: [.85, 1]).createShader(Rect.fromCircle(center: c, radius: r)));
    canvas.drawCircle(c, r * .965, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = r * .02
      ..color = tableGold);
    // ball track
    canvas.drawCircle(c, r * .93, Paint()..color = const Color(0xFF2A1408));
    canvas.save();
    canvas.translate(c.dx, c.dy);
    canvas.rotate(angle);
    final seg = 2 * math.pi / 37;
    final outer = Rect.fromCircle(center: Offset.zero, radius: r * .82);
    for (var i = 0; i < 37; i++) {
      final n = _order[i];
      final start = -math.pi / 2 + i * seg - seg / 2;
      canvas.drawArc(outer, start, seg, true, Paint()..color = _numColor(n));
      canvas.drawArc(outer, start, seg, true, Paint()
        ..style = PaintingStyle.stroke
        ..color = const Color(0xFFD9B44A)
        ..strokeWidth = 1);
      // number
      canvas.save();
      canvas.rotate(i * seg);
      final tp = TextPainter(
        text: TextSpan(text: '$n', style: TextStyle(color: Colors.white, fontSize: r * .075, fontWeight: FontWeight.w800, fontFamily: 'Anton')),
        textDirection: TextDirection.ltr,
      )..layout();
      tp.paint(canvas, Offset(-tp.width / 2, -r * .80));
      canvas.restore();
    }
    // pockets ring and the cone
    canvas.drawCircle(Offset.zero, r * .66, Paint()..color = const Color(0xFF3B1E0B));
    canvas.drawCircle(Offset.zero, r * .66, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = r * .012
      ..color = tableGold);
    for (var i = 0; i < 37; i++) {
      final a = -math.pi / 2 + i * seg - seg / 2;
      canvas.drawLine(Offset(math.cos(a) * r * .66, math.sin(a) * r * .66), Offset(math.cos(a) * r * .73, math.sin(a) * r * .73), Paint()
        ..color = const Color(0xFFD9B44A)
        ..strokeWidth = 1.4);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _WheelPainter old) => old.angle != angle;
}

/// The betting board: 0, the 36 numbers in 3 columns, dozens, columns and the even-money bets.
/// Laid out upright for a phone: numbers run down in 12 rows of 3.
class _Board extends StatelessWidget {
  const _Board({required this.bets, required this.onBet});
  final Map<String, int> bets;
  final void Function(_Bet) onBet;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        image: const DecorationImage(image: AssetImage('assets/casino/felt.jpg'), fit: BoxFit.cover),
        border: Border.all(color: tableGold.withValues(alpha: .6), width: 1.5),
      ),
      padding: const EdgeInsets.all(4),
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: Row(children: [
          // even-money bets
          SizedBox(
            width: 44,
            child: Column(children: [
              _cell(_Bet('low', 0), '1-18', flex: 1),
              _cell(_Bet('even', 0), s.isAr ? 'زوجي' : 'EVEN', flex: 1),
              _cell(_Bet('red', 0), '', flex: 1, fill: const Color(0xFFC0161E)),
              _cell(_Bet('black', 0), '', flex: 1, fill: const Color(0xFF151515)),
              _cell(_Bet('odd', 0), s.isAr ? 'فردي' : 'ODD', flex: 1),
              _cell(_Bet('high', 0), '19-36', flex: 1),
            ]),
          ),
          // dozens
          SizedBox(
            width: 34,
            child: Column(children: [
              for (var d = 1; d <= 3; d++) _cell(_Bet('dozen', d), d == 1 ? '1st 12' : (d == 2 ? '2nd 12' : '3rd 12'), flex: 1, vertical: true),
            ]),
          ),
          // 0 and numbers
          Expanded(
            child: Column(children: [
              _cell(_Bet('n', 0), '0', flex: 1, fill: _numColor(0)),
              Expanded(
                flex: 12,
                child: Column(children: [
                  for (var row = 0; row < 12; row++)
                    Expanded(
                      child: Row(children: [
                        for (var col = 1; col <= 3; col++) _cell(_Bet('n', row * 3 + col), '${row * 3 + col}', fill: _numColor(row * 3 + col)),
                      ]),
                    ),
                ]),
              ),
              // columns
              Row(children: [for (var col = 1; col <= 3; col++) Expanded(child: SizedBox(height: 26, child: Row(children: [_cell(_Bet('col', col), '2:1')])))]),
            ]),
          ),
        ]),
      ),
    );
  }

  Widget _cell(_Bet b, String label, {int flex = 1, Color? fill, bool vertical = false}) {
    final amount = bets[b.key] ?? 0;
    return Expanded(
      flex: flex,
      child: GestureDetector(
        onTap: () => onBet(b),
        child: Container(
          margin: const EdgeInsets.all(1),
          decoration: BoxDecoration(
            color: (fill ?? Colors.transparent).withValues(alpha: fill == null ? 0 : .9),
            border: Border.all(color: const Color(0xCCFFFFFF), width: .8),
            borderRadius: BorderRadius.circular(3),
          ),
          child: Stack(alignment: Alignment.center, children: [
            if (label.isNotEmpty)
              RotatedBox(
                quarterTurns: vertical ? 1 : 0,
                child: FittedBox(child: Padding(padding: const EdgeInsets.all(2), child: Text(label, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 13)))),
              ),
            if (amount > 0) FittedBox(child: Padding(padding: const EdgeInsets.all(1), child: ChipStack(amount, size: 22))),
          ]),
        ),
      ),
    );
  }
}
