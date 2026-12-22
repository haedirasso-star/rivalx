import 'dart:math' as math;
import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../domino/sfx.dart';

// The fruit slot machine as drawn: a chrome-and-gold cabinet on a purple casino background, a
// lit marquee, five white rounded reels of three symbols (rendered in Blender:
// tool/render_slot_symbols.py), a gold payline, a metal control panel and a big green SPIN.
// It only shows a spin: the result comes from [onSpin] (the server in the app, a local draw in
// the browser preview). No app/network imports, so lib/preview/slots_preview.dart can use it.

const slotSymbols = ['cherry', 'lemon', 'orange', 'grapes', 'melon', 'bell', 'star', 'gem', 'seven'];
const slotLines = [
  [1, 1, 1, 1, 1],
  [0, 0, 0, 0, 0],
  [2, 2, 2, 2, 2],
  [0, 1, 2, 1, 0],
  [2, 1, 0, 1, 2],
];

class SlotSpin {
  SlotSpin({required this.grid, required this.wins, required this.win, required this.points});
  final List<List<String>> grid; // [reel][row]
  final List<Map<String, dynamic>> wins; // {line, symbol, count, pay}
  final int win, points;
}

class SlotMachine extends StatefulWidget {
  const SlotMachine({super.key, required this.points, required this.bets, required this.onSpin, this.isAr = true, this.title = 'RIVALX SLOTS'});
  final int points;
  final List<int> bets;
  final Future<SlotSpin?> Function(int bet) onSpin; // null: the spin failed (the caller says why)
  final bool isAr;
  final String title;
  @override
  State<SlotMachine> createState() => _SlotMachineState();
}

const _reels = 5, _rows = 3;

class _SlotMachineState extends State<SlotMachine> with TickerProviderStateMixin {
  final _rnd = math.Random();
  final _sfx = DominoSfx();
  late final List<AnimationController> _spin = List.generate(_reels, (i) => AnimationController(vsync: this, duration: Duration(milliseconds: 1100 + i * 280)));
  late final AnimationController _lights = AnimationController(vsync: this, duration: const Duration(milliseconds: 1200))..repeat();
  late final AnimationController _count = AnimationController(vsync: this, duration: const Duration(milliseconds: 1200));
  late List<List<String>> _strips = List.generate(_reels, (_) => List.generate(_rows, (_) => slotSymbols[_rnd.nextInt(6)]));
  List<Map<String, dynamic>> _wins = [];
  late int _points = widget.points;
  int _betIx = 0, _win = 0;
  bool _busy = false;

  @override
  void didUpdateWidget(SlotMachine old) {
    super.didUpdateWidget(old);
    if (!_busy && old.points != widget.points) _points = widget.points;
  }

  @override
  void dispose() {
    for (final c in _spin) {
      c.dispose();
    }
    _lights.dispose();
    _count.dispose();
    _sfx.dispose();
    super.dispose();
  }

  int get _bet => widget.bets[_betIx.clamp(0, widget.bets.length - 1)];

  Future<void> _go() async {
    if (_busy) return;
    if (_points < _bet) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(widget.isAr ? 'نقاطك ما تكفي. ارجع باچر تاخذ هدية اليوم' : 'Not enough points')));
      return;
    }
    HapticFeedback.mediumImpact();
    setState(() {
      _busy = true;
      _wins = [];
      _win = 0;
      _points -= _bet;
    });
    final r = await widget.onSpin(_bet);
    if (!mounted) return;
    if (r == null) {
      setState(() {
        _busy = false;
        _points += _bet;
      });
      return;
    }
    // long strips: what is on screen, blurred symbols, then the result
    setState(() {
      for (var i = 0; i < _reels; i++) {
        final now = _strips[i].sublist(_strips[i].length - _rows);
        _strips[i] = [...now, for (var k = 0; k < 18 + i * 5; k++) slotSymbols[_rnd.nextInt(slotSymbols.length)], ...r.grid[i]];
      }
    });
    _sfx.play('tw_roll', volume: 0.7);
    await Future.wait([
      for (var i = 0; i < _reels; i++)
        _spin[i].forward(from: 0).then((_) {
          _sfx.play('tw_clack', volume: 0.8);
          HapticFeedback.selectionClick();
        }),
    ]);
    if (!mounted) return;
    setState(() {
      for (var i = 0; i < _reels; i++) {
        _strips[i] = r.grid[i];
        _spin[i].value = 0;
      }
      _wins = r.wins;
      _win = r.win;
      _busy = false;
    });
    if (r.win > 0) {
      _sfx.play(r.win >= _bet * 10 ? 'win' : 'round');
      HapticFeedback.heavyImpact();
      _count.forward(from: 0).then((_) {
        if (mounted) setState(() => _points = r.points);
      });
    } else {
      setState(() => _points = r.points);
    }
  }

  Set<int> get _lit {
    final out = <int>{};
    for (final w in _wins) {
      final rows = slotLines[(w['line'] as num).toInt()];
      for (var reel = 0; reel < (w['count'] as num).toInt(); reel++) {
        out.add(reel * 10 + rows[reel]);
      }
    }
    return out;
  }

  @override
  Widget build(BuildContext context) {
    final ar = widget.isAr;
    return Stack(children: [
      // purple casino room with soft neon bokeh
      const Positioned.fill(child: _Room()),
      SafeArea(
        child: Column(children: [
          const SizedBox(height: 6),
          _Marquee(title: widget.title, lights: _lights),
          const SizedBox(height: 10),
          Expanded(child: Padding(padding: const EdgeInsets.symmetric(horizontal: 10), child: Center(child: _cabinet()))),
          const SizedBox(height: 10),
          _panel(ar),
        ]),
      ),
    ]);
  }

  Widget _cabinet() {
    final lit = _lit;
    return AspectRatio(
      aspectRatio: 5 / 3.6,
      child: Container(
        padding: const EdgeInsets.all(9),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(22),
          gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFF4F4F6), Color(0xFF9EA2AB), Color(0xFFE7E8EC), Color(0xFF6F737C)], stops: [0, .35, .6, 1]),
          boxShadow: const [BoxShadow(color: Color(0xCC000000), blurRadius: 30, offset: Offset(0, 14)), BoxShadow(color: Color(0x55FF4FD8), blurRadius: 40)],
        ),
        child: Container(
          padding: const EdgeInsets.all(5),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(15),
            gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFE9A6), Color(0xFFC08A26), Color(0xFFFFD873), Color(0xFF8A5A12)]),
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(11),
            child: Container(
              color: const Color(0xFF1A1020),
              padding: const EdgeInsets.all(3),
              child: LayoutBuilder(builder: (context, c) {
                final w = c.maxWidth / _reels, h = c.maxHeight / _rows;
                return Stack(children: [
                  Row(children: [
                    for (var i = 0; i < _reels; i++)
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 1.5),
                        child: SizedBox(width: w - 3, height: c.maxHeight, child: _reel(i, w - 3, h, lit)),
                      ),
                  ]),
                  // the payline and the winning lines
                  Positioned.fill(
                    child: IgnorePointer(
                      child: AnimatedBuilder(animation: _lights, builder: (context, _) => CustomPaint(painter: _Lines(_busy ? const [] : _wins, w, h, _lights.value))),
                    ),
                  ),
                  // glass: a soft reflection across the reels
                  Positioned.fill(
                    child: IgnorePointer(
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Colors.white.withValues(alpha: .16), Colors.white.withValues(alpha: 0), Colors.white.withValues(alpha: .05)], stops: const [0, .45, 1]),
                        ),
                      ),
                    ),
                  ),
                ]);
              }),
            ),
          ),
        ),
      ),
    );
  }

  Widget _reel(int i, double w, double h, Set<int> lit) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(6),
      child: AnimatedBuilder(
        animation: _spin[i],
        builder: (context, _) {
          final strip = _strips[i];
          final travel = (strip.length - _rows) * h;
          final v = _spin[i].value;
          // speeds up, runs, then settles with a small bounce
          final t = Curves.easeOutBack.transform(v.clamp(0.0, 1.0));
          final dy = -travel * t;
          final fast = _spin[i].isAnimating && v > 0.05 && v < 0.82;
          final reelH = h * _rows;
          return Stack(children: [
            // the white drum
            const Positioned.fill(child: DecoratedBox(decoration: BoxDecoration(color: Color(0xFFF7F5F0)))),
            for (var k = 0; k < strip.length; k++)
              if (k * h + dy > -h && k * h + dy < reelH)
                Positioned(
                  top: k * h + dy,
                  left: 0,
                  width: w,
                  height: h,
                  child: _cell(strip[k], fast, !_busy && k >= strip.length - _rows && lit.contains(i * 10 + (k - (strip.length - _rows)))),
                ),
            // round drum shading: darker at the top and bottom
            const Positioned.fill(
              child: IgnorePointer(
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: [Color(0xCC1A1020), Color(0x00000000), Color(0x00000000), Color(0xCC1A1020)],
                      stops: [0, .22, .78, 1],
                    ),
                  ),
                ),
              ),
            ),
          ]);
        },
      ),
    );
  }

  Widget _cell(String id, bool fast, bool lit) {
    Widget img = Image.asset('assets/slots/$id.png', fit: BoxFit.contain, filterQuality: FilterQuality.medium, gaplessPlayback: true);
    if (fast) {
      // motion blur while the reel runs
      img = ImageFiltered(imageFilter: ImageFilter.blur(sigmaX: 0, sigmaY: 4), child: img);
    }
    return AnimatedBuilder(
      animation: _lights,
      builder: (context, child) => Container(
        margin: const EdgeInsets.all(2),
        decoration: lit
            ? BoxDecoration(
                borderRadius: BorderRadius.circular(8),
                color: const Color(0x33FFD54A),
                border: Border.all(color: const Color(0xFFFFD54A), width: 2.5),
                boxShadow: [BoxShadow(color: const Color(0xFFFFD54A).withValues(alpha: .35 + .4 * (math.sin(_lights.value * 2 * math.pi) * .5 + .5)), blurRadius: 14)],
              )
            : null,
        padding: const EdgeInsets.all(5),
        child: Transform.scale(scale: lit ? 1.06 + .04 * math.sin(_lights.value * 2 * math.pi) : 1, child: child),
      ),
      child: fast ? Transform.scale(scaleY: 1.2, child: img) : img,
    );
  }

  Widget _panel(bool ar) {
    return Container(
      margin: const EdgeInsets.fromLTRB(10, 0, 10, 10),
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(20),
        gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFDADCE2), Color(0xFF8D919B), Color(0xFF5B5F68)]),
        border: Border.all(color: const Color(0xFFF2F3F6), width: 1),
        boxShadow: const [BoxShadow(color: Color(0xAA000000), blurRadius: 18, offset: Offset(0, 8))],
      ),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Row(children: [
          Expanded(child: _Lcd(label: ar ? 'نقاطك' : 'CREDIT', value: '$_points')),
          const SizedBox(width: 8),
          Expanded(child: _Lcd(label: ar ? 'الرهان' : 'BET', value: '$_bet')),
          const SizedBox(width: 8),
          Expanded(
            child: AnimatedBuilder(
              animation: _count,
              builder: (context, _) => _Lcd(label: ar ? 'الربح' : 'WIN', value: '${(_win * Curves.easeOut.transform(_count.value)).round()}', hot: _win > 0),
            ),
          ),
        ]),
        const SizedBox(height: 12),
        Directionality(
          textDirection: TextDirection.ltr,
          child: Row(children: [
            _Key(label: 'BET −', onTap: _busy || _betIx == 0 ? null : () => setState(() => _betIx--)),
            const SizedBox(width: 8),
            _Key(label: 'BET +', onTap: _busy || _betIx >= widget.bets.length - 1 ? null : () => setState(() => _betIx++)),
            const SizedBox(width: 8),
            _Key(label: 'MAX', onTap: _busy ? null : () => setState(() => _betIx = widget.bets.length - 1)),
            const Spacer(),
            _SpinButton(busy: _busy, onTap: _go),
          ]),
        ),
      ]),
    );
  }
}

class _Room extends StatelessWidget {
  const _Room();
  @override
  Widget build(BuildContext context) => const DecoratedBox(
        decoration: BoxDecoration(gradient: RadialGradient(center: Alignment(0, -0.25), radius: 1.1, colors: [Color(0xFF7A1FA2), Color(0xFF3A0B5C), Color(0xFF12031F)], stops: [0, .5, 1])),
        child: CustomPaint(painter: _Bokeh(), size: Size.infinite),
      );
}

class _Bokeh extends CustomPainter {
  const _Bokeh();
  @override
  void paint(Canvas canvas, Size size) {
    final rnd = math.Random(11);
    for (var i = 0; i < 34; i++) {
      final c = Offset(rnd.nextDouble() * size.width, rnd.nextDouble() * size.height);
      final r = 6 + rnd.nextDouble() * 26;
      final col = [const Color(0xFFFF4FD8), const Color(0xFF7FD0FF), const Color(0xFFFFD27A)][i % 3];
      canvas.drawCircle(c, r, Paint()
        ..color = col.withValues(alpha: .05 + rnd.nextDouble() * .1)
        ..maskFilter = MaskFilter.blur(BlurStyle.normal, r * .6));
    }
    for (var i = 0; i < 60; i++) {
      final c = Offset(rnd.nextDouble() * size.width, rnd.nextDouble() * size.height);
      canvas.drawCircle(c, rnd.nextDouble() * 1.4, Paint()..color = Colors.white.withValues(alpha: .25 + rnd.nextDouble() * .5));
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

/// The lit sign above the machine, with chasing bulbs.
class _Marquee extends StatelessWidget {
  const _Marquee({required this.title, required this.lights});
  final String title;
  final Animation<double> lights;
  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: lights,
      builder: (context, _) => Container(
        margin: const EdgeInsets.symmetric(horizontal: 22),
        padding: const EdgeInsets.fromLTRB(10, 6, 10, 6),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(18),
          gradient: const LinearGradient(colors: [Color(0xFFFFE9A6), Color(0xFFC08A26), Color(0xFFFFD873)]),
          boxShadow: const [BoxShadow(color: Color(0x88FFB347), blurRadius: 22)],
        ),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 8),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFB3121E), Color(0xFF5E050C)]),
          ),
          child: Column(children: [
            _bulbs(),
            ShaderMask(
              shaderCallback: (r) => const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFF6CF), Color(0xFFFFC53D), Color(0xFFB87A10)]).createShader(r),
              child: Text(title, style: const TextStyle(fontFamily: 'Anton', fontSize: 30, height: 1.15, color: Colors.white, letterSpacing: 2, shadows: [Shadow(color: Color(0xAA000000), offset: Offset(0, 2), blurRadius: 4)])),
            ),
            _bulbs(),
          ]),
        ),
      ),
    );
  }

  Widget _bulbs() => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 6),
        child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
          for (var i = 0; i < 14; i++)
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: ((i + (lights.value * 14).floor()) % 3 == 0) ? const Color(0xFFFFF3B0) : const Color(0x66FFC53D),
                boxShadow: ((i + (lights.value * 14).floor()) % 3 == 0) ? const [BoxShadow(color: Color(0xFFFFE27A), blurRadius: 6)] : null,
              ),
            ),
        ]),
      );
}

class _Lines extends CustomPainter {
  _Lines(this.wins, this.w, this.h, this.t);
  final List<Map<String, dynamic>> wins;
  final double w, h, t;
  @override
  void paint(Canvas canvas, Size size) {
    // the gold payline across the middle row
    final y = h * 1.5;
    canvas.drawLine(Offset(0, y), Offset(size.width, y), Paint()
      ..color = const Color(0x66FFD54A)
      ..strokeWidth = 2);
    for (final win in wins) {
      final rows = slotLines[(win['line'] as num).toInt()];
      final path = Path();
      path.moveTo(0, h * (rows[0] + .5));
      for (var r = 0; r < 5; r++) {
        path.lineTo(w * (r + .5), h * (rows[r] + .5));
      }
      path.lineTo(size.width, h * (rows[4] + .5));
      canvas.drawPath(path, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 5
        ..color = const Color(0xFFFFD54A).withValues(alpha: .45 + .4 * (math.sin(t * 2 * math.pi) * .5 + .5))
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 3));
      canvas.drawPath(path, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.2
        ..color = const Color(0xFFFFF3B0));
    }
  }

  @override
  bool shouldRepaint(covariant _Lines old) => true;
}

class _Lcd extends StatelessWidget {
  const _Lcd({required this.label, required this.value, this.hot = false});
  final String label, value;
  final bool hot;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        decoration: BoxDecoration(
          color: const Color(0xFF0B0B10),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: const Color(0xFF2A2A33), width: 2),
          boxShadow: const [BoxShadow(color: Color(0x66FFFFFF), offset: Offset(0, 1))],
        ),
        child: Column(children: [
          Text(label, style: const TextStyle(color: Color(0xFF9EA2AB), fontSize: 10.5, fontWeight: FontWeight.w700)),
          FittedBox(
            child: Text(value,
                style: TextStyle(fontFamily: 'Anton', fontSize: 20, color: hot ? const Color(0xFF7CFF6B) : const Color(0xFFFFC53D), shadows: [Shadow(color: (hot ? const Color(0xFF7CFF6B) : const Color(0xFFFFC53D)).withValues(alpha: .6), blurRadius: 8)])),
          ),
        ]),
      );
}

class _Key extends StatelessWidget {
  const _Key({required this.label, required this.onTap});
  final String label;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap == null
            ? null
            : () {
                HapticFeedback.selectionClick();
                onTap!();
              },
        child: Opacity(
          opacity: onTap == null ? .5 : 1,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 10),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(10),
              gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFFFFF), Color(0xFFC9CCD3), Color(0xFF9DA1AA)]),
              border: Border.all(color: const Color(0xFF6F737C)),
              boxShadow: const [BoxShadow(color: Color(0x88000000), blurRadius: 4, offset: Offset(0, 3))],
            ),
            child: Text(label, style: const TextStyle(color: Color(0xFF2B2E35), fontWeight: FontWeight.w900, fontSize: 12.5)),
          ),
        ),
      );
}

class _SpinButton extends StatefulWidget {
  const _SpinButton({required this.busy, required this.onTap});
  final bool busy;
  final VoidCallback onTap;
  @override
  State<_SpinButton> createState() => _SpinButtonState();
}

class _SpinButtonState extends State<_SpinButton> {
  bool _down = false;
  @override
  Widget build(BuildContext context) => GestureDetector(
        key: const ValueKey('slots_spin'),
        onTapDown: widget.busy ? null : (_) => setState(() => _down = true),
        onTapCancel: () => setState(() => _down = false),
        onTapUp: widget.busy
            ? null
            : (_) {
                setState(() => _down = false);
                widget.onTap();
              },
        child: AnimatedScale(
          scale: _down ? .92 : 1,
          duration: const Duration(milliseconds: 90),
          child: Container(
            width: 92,
            height: 92,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              gradient: RadialGradient(
                center: const Alignment(-.25, -.35),
                colors: widget.busy ? const [Color(0xFF9DB39A), Color(0xFF4E6A4A)] : const [Color(0xFFD9FF8A), Color(0xFF5BD12A), Color(0xFF2A7A10)],
              ),
              border: Border.all(color: const Color(0xFFEFFFD6), width: 3),
              boxShadow: [
                BoxShadow(color: const Color(0xCC000000), blurRadius: _down ? 4 : 12, offset: Offset(0, _down ? 2 : 7)),
                if (!widget.busy) const BoxShadow(color: Color(0x887CFF6B), blurRadius: 22),
              ],
            ),
            alignment: Alignment.center,
            child: const Text('SPIN', style: TextStyle(fontFamily: 'Anton', fontSize: 26, color: Colors.white, letterSpacing: 1, shadows: [Shadow(color: Color(0xAA1A4A08), offset: Offset(0, 2), blurRadius: 3)])),
          ),
        ),
      );
}
