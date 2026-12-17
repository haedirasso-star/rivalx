import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/theme.dart';
import 'engine.dart';

/// Where everything sits on the board, from the player's side: home (1-6) bottom right,
/// 7-12 bottom left, 13-18 top left, 19-24 top right; the bar in the middle and the
/// bear-off tray on the right edge.
class TwGeom {
  TwGeom(Size size)
      : w = size.width,
        h = size.height {
    frame = w * 0.025;
    final inner = w - frame * 2;
    col = inner / 14.1; // 12 points + bar (0.9) + tray (1.2)
    barW = col * 0.9;
    trayW = col * 1.2;
    left = frame;
    top = frame;
    fieldH = h - frame * 2;
    halfH = (fieldH - col * 1.3) / 2;
    checker = math.min(col * 0.94, halfH / 5.2);
  }
  final double w, h;
  late final double frame, col, barW, trayW, left, top, fieldH, halfH, checker;

  double get barX => left + col * 6;
  double get trayX => left + col * 12 + barW;
  double get midY => top + fieldH / 2;

  /// Left edge of a point's column.
  double colX(int p) {
    if (p >= 1 && p <= 6) return barX + barW + (6 - p) * col;
    if (p >= 7 && p <= 12) return left + (12 - p) * col;
    if (p >= 13 && p <= 18) return left + (p - 13) * col;
    return barX + barW + (p - 19) * col;
  }

  bool isTop(int p) => p >= 13;

  /// Centre of the i-th checker (from the edge) on a point; a stack shows five, then a number.
  Offset checkerAt(int p, int i) {
    final cx = colX(p) + col / 2;
    final dy = math.min(i, 4) * checker + checker / 2;
    return isTop(p) ? Offset(cx, top + dy) : Offset(cx, top + fieldH - dy);
  }

  /// Where my (true) or their (false) checkers wait on the bar.
  Offset barAt(bool mine, int i) {
    final cx = barX + barW / 2;
    final dy = checker * (0.8 + i * 0.85);
    return mine ? Offset(cx, midY - dy) : Offset(cx, midY + dy);
  }

  Rect trayRect(bool mine) => mine
      ? Rect.fromLTWH(trayX + 4, midY + col * 0.4, trayW - 8, halfH)
      : Rect.fromLTWH(trayX + 4, top + col * 0.05, trayW - 8, halfH);

  /// Which point (1-24), 25 = bar, 0 = tray, or -1, is under a finger.
  int hit(Offset o) {
    if (o.dx >= trayX) return 0;
    if (o.dx >= barX && o.dx < barX + barW) return 25;
    final topHalf = o.dy < midY;
    for (var p = 1; p <= 24; p++) {
      if (isTop(p) != topHalf) continue;
      final x = colX(p);
      if (o.dx >= x && o.dx < x + col) return p;
    }
    return -1;
  }

  /// Where a checker leaving or arriving at a place is drawn (for the slide animation).
  Offset slot(int p, bool mine, int count) {
    if (p == 25) return barAt(mine, count);
    if (p <= 0) {
      final r = trayRect(mine);
      return Offset(r.center.dx, mine ? r.bottom - 6 - count * 6 : r.top + 6 + count * 6);
    }
    return checkerAt(p, math.min(count, 4));
  }
}

/// The interactive board. Tap a checker then its destination, or drag it there.
class TawlaBoard extends StatefulWidget {
  const TawlaBoard({super.key, required this.view, required this.onMove, required this.onSound});
  final TawlaView view;
  final void Function(int from, int to) onMove;
  final void Function(String name) onSound;
  @override
  State<TawlaBoard> createState() => _TawlaBoardState();
}

class _TawlaBoardState extends State<TawlaBoard> with TickerProviderStateMixin {
  int? _from;
  Offset? _drag;
  late final AnimationController _slide = AnimationController(vsync: this, duration: const Duration(milliseconds: 380));
  late final AnimationController _pulse = AnimationController(vsync: this, duration: const Duration(milliseconds: 900))..repeat(reverse: true);
  _Flight? _flight;
  int _lastMoveNo = -1;

  @override
  void initState() {
    super.initState();
    _lastMoveNo = widget.view.moveNo;
  }

  @override
  void didUpdateWidget(TawlaBoard old) {
    super.didUpdateWidget(old);
    final v = widget.view;
    if (v.moveNo != _lastMoveNo) {
      _lastMoveNo = v.moveNo;
      final l = v.last;
      if (l != null && l.kind == 'move') {
        _flight = _Flight(l.from, l.to, l.seat == v.seat, l.hit);
        _slide.forward(from: 0);
        widget.onSound(l.to <= 0 ? 'tw_off' : (l.hit ? 'tw_hit' : 'tw_move'));
        if (l.hit) HapticFeedback.mediumImpact();
      }
      _from = null;
    }
  }

  @override
  void dispose() {
    _slide.dispose();
    _pulse.dispose();
    super.dispose();
  }

  Set<int> get _sources => {for (final m in widget.view.legal) m.from};
  Set<int> _targetsFrom(int f) => {for (final m in widget.view.legal) if (m.from == f) m.to};

  void _tap(Offset o, TwGeom g) {
    final v = widget.view;
    if (!v.myTurn || v.phase != 'move') return;
    final p = g.hit(o);
    if (_from != null && _targetsFrom(_from!).contains(p)) {
      widget.onMove(_from!, p);
      setState(() => _from = null);
      return;
    }
    if (_sources.contains(p)) {
      HapticFeedback.selectionClick();
      final targets = _targetsFrom(p);
      // only one place to go: move straight away
      if (targets.length == 1) {
        widget.onMove(p, targets.first);
        setState(() => _from = null);
        return;
      }
      setState(() => _from = _from == p ? null : p);
    } else {
      setState(() => _from = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.ltr,
      child: LayoutBuilder(builder: (context, box) {
        final size = Size(box.maxWidth, box.maxHeight);
        final g = TwGeom(size);
        return GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTapUp: (d) => _tap(d.localPosition, g),
          onPanStart: (d) {
            final v = widget.view;
            if (!v.myTurn || v.phase != 'move') return;
            final p = g.hit(d.localPosition);
            if (_sources.contains(p)) {
              HapticFeedback.selectionClick();
              setState(() {
                _from = p;
                _drag = d.localPosition;
              });
            }
          },
          onPanUpdate: (d) {
            if (_drag != null) setState(() => _drag = d.localPosition);
          },
          onPanEnd: (_) {
            final f = _from;
            final at = _drag;
            setState(() => _drag = null);
            if (f == null || at == null) return;
            final p = g.hit(at);
            if (_targetsFrom(f).contains(p)) {
              widget.onMove(f, p);
              setState(() => _from = null);
            }
          },
          child: AnimatedBuilder(
            animation: Listenable.merge([_slide, _pulse]),
            builder: (_, __) => CustomPaint(
              size: size,
              painter: _BoardPainter(
                g: g,
                v: widget.view,
                from: _from,
                targets: _from == null ? const {} : _targetsFrom(_from!),
                sources: widget.view.myTurn && widget.view.phase == 'move' && _from == null ? _sources : const {},
                pulse: _pulse.value,
                drag: _drag,
                flight: _slide.isAnimating ? _flight : null,
                flightT: Curves.easeInOutCubic.transform(_slide.value),
              ),
            ),
          ),
        );
      }),
    );
  }
}

class _Flight {
  _Flight(this.from, this.to, this.mine, this.hit);
  final int from, to;
  final bool mine, hit;
}

class _BoardPainter extends CustomPainter {
  _BoardPainter({
    required this.g,
    required this.v,
    required this.from,
    required this.targets,
    required this.sources,
    required this.pulse,
    required this.drag,
    required this.flight,
    required this.flightT,
  });
  final TwGeom g;
  final TawlaView v;
  final int? from;
  final Set<int> targets;
  final Set<int> sources;
  final double pulse;
  final Offset? drag;
  final _Flight? flight;
  final double flightT;

  @override
  void paint(Canvas canvas, Size size) {
    _frame(canvas, size);
    for (var p = 1; p <= 24; p++) {
      _point(canvas, p);
    }
    _bar(canvas);
    _trays(canvas);

    // checkers on points
    for (var p = 1; p <= 24; p++) {
      var mine = v.mine[p];
      var theirs = v.theirs[p];
      final f = flight;
      if (f != null && f.to == p) {
        if (f.mine) {
          mine--;
        } else {
          theirs--;
        }
      }
      final n = math.max(mine, theirs);
      final isMine = mine > 0;
      for (var i = 0; i < math.min(n, 5); i++) {
        final dragging = drag != null && from == p && isMine && i == math.min(n, 5) - 1;
        if (dragging) continue;
        _checker(canvas, g.checkerAt(p, i), isMine, glow: i == math.min(n, 5) - 1 && (sources.contains(p) || from == p) && isMine);
      }
      if (n > 5) _count(canvas, g.checkerAt(p, 4), n, isMine);
    }
    // the bar
    for (var i = 0; i < v.bar[0]; i++) {
      if (drag != null && from == 25 && i == v.bar[0] - 1) continue;
      _checker(canvas, g.barAt(true, i), true, glow: i == v.bar[0] - 1 && (sources.contains(25) || from == 25));
    }
    for (var i = 0; i < v.bar[1]; i++) {
      _checker(canvas, g.barAt(false, i), false);
    }
    // borne off, as edge-on slabs
    _offStack(canvas, true, v.off[0] - (flight != null && flight!.to <= 0 && flight!.mine ? 1 : 0));
    _offStack(canvas, false, v.off[1] - (flight != null && flight!.to <= 0 && !flight!.mine ? 1 : 0));

    // where the selected checker may go
    for (final t in targets) {
      _target(canvas, t);
    }

    // the checker in flight
    final f = flight;
    if (f != null) {
      final a = f.from == 25 ? g.barAt(f.mine, 0) : g.slot(f.from, f.mine, math.max(0, (f.mine ? v.mine : v.theirs)[f.from.clamp(1, 24)]));
      final b = f.to <= 0 ? g.slot(0, f.mine, 0) : g.checkerAt(f.to, math.min(4, math.max(0, (f.mine ? v.mine[f.to] : v.theirs[f.to]) - 1)));
      final lift = math.sin(flightT * math.pi) * g.checker * 0.6;
      final pos = Offset.lerp(a, b, flightT)! - Offset(0, lift);
      _checker(canvas, pos, f.mine, scale: 1 + math.sin(flightT * math.pi) * 0.18, shadowLift: lift);
    }
    // dragged checker follows the finger
    if (drag != null && from != null) _checker(canvas, drag! - Offset(0, g.checker * 0.6), true, scale: 1.2, glow: true, shadowLift: g.checker * 0.5);
  }

  void _frame(Canvas canvas, Size size) {
    final r = RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(g.frame * 1.6));
    canvas.drawRRect(r.shift(const Offset(0, 6)), Paint()
      ..color = const Color(0x99000000)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 12));
    canvas.drawRRect(
      r,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF6B4226), Color(0xFF3E2414), Color(0xFF2A170C)],
        ).createShader(Offset.zero & size),
    );
    // wood grain
    final rnd = math.Random(3);
    final grain = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.7;
    for (var i = 0; i < 60; i++) {
      final y = rnd.nextDouble() * size.height;
      grain.color = Colors.black.withAlpha(18 + rnd.nextInt(20));
      final path = Path()..moveTo(0, y);
      for (var x = 0.0; x <= size.width; x += 20) {
        path.lineTo(x, y + math.sin(x / 40 + i) * 2.5);
      }
      canvas.drawPath(path, grain);
    }
    // the two playing fields: dark leather
    for (final rect in [
      Rect.fromLTWH(g.left, g.top, g.col * 6, g.fieldH),
      Rect.fromLTWH(g.barX + g.barW, g.top, g.col * 6, g.fieldH),
    ]) {
      canvas.drawRect(
        rect,
        Paint()
          ..shader = const LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Color(0xFF233127), Color(0xFF1A251D), Color(0xFF233127)],
          ).createShader(rect),
      );
      canvas.drawRect(rect, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.2
        ..color = const Color(0x66D9B36A));
    }
  }

  void _point(Canvas canvas, int p) {
    final x = g.colX(p);
    final top = g.isTop(p);
    final baseY = top ? g.top : g.top + g.fieldH;
    final tipY = top ? g.top + g.halfH * 0.92 : g.top + g.fieldH - g.halfH * 0.92;
    final path = Path()
      ..moveTo(x + 1, baseY)
      ..lineTo(x + g.col - 1, baseY)
      ..lineTo(x + g.col / 2, tipY)
      ..close();
    final light = p % 2 == 0;
    final rect = Rect.fromLTRB(x, math.min(baseY, tipY), x + g.col, math.max(baseY, tipY));
    canvas.drawPath(
      path,
      Paint()
        ..shader = LinearGradient(
          begin: top ? Alignment.topCenter : Alignment.bottomCenter,
          end: top ? Alignment.bottomCenter : Alignment.topCenter,
          colors: light ? const [Color(0xFFF1E4C6), Color(0xFFCDB689)] : const [Color(0xFFA8322C), Color(0xFF6A1A17)],
        ).createShader(rect),
    );
    canvas.drawPath(path, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.8
      ..color = const Color(0x55000000));
  }

  void _bar(Canvas canvas) {
    final rect = Rect.fromLTWH(g.barX, g.top - g.frame * 0.3, g.barW, g.fieldH + g.frame * 0.6);
    canvas.drawRect(
      rect,
      Paint()
        ..shader = const LinearGradient(colors: [Color(0xFF2A170C), Color(0xFF5A3720), Color(0xFF2A170C)]).createShader(rect),
    );
    // brass hinges
    for (final y in [g.top + g.fieldH * 0.18, g.top + g.fieldH * 0.82]) {
      final r = Rect.fromCenter(center: Offset(rect.center.dx, y), width: g.barW * 0.55, height: g.col * 0.9);
      canvas.drawRRect(
        RRect.fromRectAndRadius(r, const Radius.circular(3)),
        Paint()..shader = const LinearGradient(colors: [Color(0xFFFFE39A), Color(0xFFB8862C), Color(0xFF7A5516)]).createShader(r),
      );
    }
  }

  void _trays(Canvas canvas) {
    for (final mine in [true, false]) {
      final r = g.trayRect(mine);
      final rr = RRect.fromRectAndRadius(r, const Radius.circular(6));
      canvas.drawRRect(rr, Paint()..color = const Color(0xFF1B100A));
      canvas.drawRRect(rr, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1
        ..color = const Color(0x55D9B36A));
      if (mine && targets.contains(0)) {
        canvas.drawRRect(rr.inflate(2), Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 3
          ..color = RxColors.flare.withAlpha((140 + 110 * pulse).round()));
      }
    }
  }

  void _offStack(Canvas canvas, bool mine, int n) {
    final r = g.trayRect(mine);
    final slabH = math.min(6.0, (r.height - 8) / 15);
    for (var i = 0; i < n; i++) {
      final y = mine ? r.bottom - 4 - (i + 1) * slabH : r.top + 4 + i * slabH;
      final s = Rect.fromLTWH(r.left + 3, y, r.width - 6, slabH - 1);
      canvas.drawRRect(
        RRect.fromRectAndRadius(s, const Radius.circular(2)),
        Paint()..color = mine ? const Color(0xFFEDE6D8) : const Color(0xFF26262C),
      );
      canvas.drawLine(s.topLeft, s.topRight, Paint()
        ..strokeWidth = 0.6
        ..color = mine ? const Color(0xFFFFFFFF) : const Color(0xFF55555E));
    }
  }

  void _target(Canvas canvas, int t) {
    if (t <= 0) return; // tray glow is drawn with the tray
    final n = math.max(v.mine[t], v.theirs[t] == 1 ? 0 : v.theirs[t]);
    final c = g.checkerAt(t, math.min(n, 4));
    final p = Paint()
      ..color = RxColors.flare.withAlpha((90 + 120 * pulse).round())
      ..style = PaintingStyle.stroke
      ..strokeWidth = 3;
    canvas.drawCircle(c, g.checker * 0.46, p);
    canvas.drawCircle(c, g.checker * 0.18, Paint()..color = RxColors.flare.withAlpha((120 + 100 * pulse).round()));
    if (v.theirs[t] == 1) {
      // landing here hits a blot
      canvas.drawCircle(g.checkerAt(t, 0), g.checker * 0.52, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..color = const Color(0xFFFF3B30).withAlpha((150 + 100 * pulse).round()));
    }
  }

  void _checker(Canvas canvas, Offset c, bool mine, {bool glow = false, double scale = 1, double shadowLift = 0}) {
    final r = g.checker / 2 * scale;
    canvas.drawCircle(c + Offset(0, r * 0.18 + shadowLift * 0.5), r, Paint()
      ..color = const Color(0x8C000000)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, r * 0.25 + shadowLift * 0.2));
    if (glow) {
      canvas.drawCircle(c, r * 1.2, Paint()
        ..color = RxColors.flare.withAlpha((90 + 90 * pulse).round())
        ..maskFilter = MaskFilter.blur(BlurStyle.normal, r * 0.4));
    }
    final rect = Rect.fromCircle(center: c, radius: r);
    canvas.drawCircle(
      c,
      r,
      Paint()
        ..shader = RadialGradient(
          center: const Alignment(-0.35, -0.4),
          colors: mine ? const [Color(0xFFFFFFFF), Color(0xFFEDE6D8), Color(0xFFB3AA98)] : const [Color(0xFF5A5A62), Color(0xFF1D1D22), Color(0xFF060608)],
          stops: const [0, .55, 1],
        ).createShader(rect),
    );
    // gold rim and an engraved inner ring
    canvas.drawCircle(c, r * 0.93, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = r * 0.09
      ..color = const Color(0xCCD4A64A));
    canvas.drawCircle(c, r * 0.58, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = r * 0.07
      ..color = mine ? const Color(0x33000000) : const Color(0x33FFFFFF));
    canvas.drawCircle(c + Offset(-r * 0.3, -r * 0.35), r * 0.16, Paint()..color = Colors.white.withAlpha(mine ? 140 : 60));
  }

  void _count(Canvas canvas, Offset c, int n, bool mine) {
    final tp = TextPainter(
      text: TextSpan(text: '$n', style: TextStyle(fontSize: g.checker * 0.42, fontWeight: FontWeight.w900, color: mine ? const Color(0xFF6A4A12) : const Color(0xFFE8C468))),
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, c - Offset(tp.width / 2, tp.height / 2));
  }

  @override
  bool shouldRepaint(_BoardPainter o) => true;
}

/// Two dice with pips; they tumble for a moment when rolled. Used dice fade.
class TwDice extends StatefulWidget {
  const TwDice({super.key, required this.rolled, required this.remaining, required this.rollKey, this.size = 44});
  final List<int> rolled;
  final List<int> remaining;
  final int rollKey;
  final double size;
  @override
  State<TwDice> createState() => _TwDiceState();
}

class _TwDiceState extends State<TwDice> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 650));
  final _rnd = math.Random();

  @override
  void initState() {
    super.initState();
    _a.forward(from: 0);
  }

  @override
  void didUpdateWidget(TwDice old) {
    super.didUpdateWidget(old);
    if (old.rollKey != widget.rollKey) _a.forward(from: 0);
  }

  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.rolled.length < 2) return const SizedBox.shrink();
    final doubles = widget.rolled[0] == widget.rolled[1];
    // which dice are still to be used (a double shows 4 small marks)
    final left = List.of(widget.remaining);
    final used = <bool>[];
    for (final d in widget.rolled) {
      final i = left.indexOf(d);
      used.add(i < 0);
      if (i >= 0) left.removeAt(i);
    }
    return AnimatedBuilder(
      animation: _a,
      builder: (_, __) {
        final t = _a.value;
        final rolling = t < 0.75;
        return Row(mainAxisSize: MainAxisSize.min, children: [
          for (var i = 0; i < 2; i++)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 5),
              child: Transform.translate(
                offset: Offset(0, rolling ? -math.sin(t * math.pi * 3).abs() * 10 : 0),
                child: Transform.rotate(
                  angle: rolling ? (1 - t) * (i == 0 ? 6 : -5) : 0,
                  child: Opacity(
                    opacity: !rolling && used[i] && !doubles ? 0.35 : 1,
                    child: _Die(value: rolling ? 1 + _rnd.nextInt(6) : widget.rolled[i], size: widget.size),
                  ),
                ),
              ),
            ),
          if (doubles && !rolling)
            Padding(
              padding: const EdgeInsets.only(left: 6),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                for (var k = 0; k < 4; k++)
                  Container(
                    width: 7,
                    height: 7,
                    margin: const EdgeInsets.symmetric(vertical: 1.5),
                    decoration: BoxDecoration(shape: BoxShape.circle, color: k < widget.remaining.length ? RxColors.gold : const Color(0x33FFFFFF)),
                  ),
              ]),
            ),
        ]);
      },
    );
  }
}

class _Die extends StatelessWidget {
  const _Die({required this.value, required this.size});
  final int value;
  final double size;
  static const _p = {
    1: [[.5, .5]],
    2: [[.25, .25], [.75, .75]],
    3: [[.25, .25], [.5, .5], [.75, .75]],
    4: [[.25, .25], [.75, .25], [.25, .75], [.75, .75]],
    5: [[.25, .25], [.75, .25], [.5, .5], [.25, .75], [.75, .75]],
    6: [[.27, .22], [.73, .22], [.27, .5], [.73, .5], [.27, .78], [.73, .78]],
  };
  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(size * 0.2),
        gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFFFFF), Color(0xFFE6E0D4)]),
        boxShadow: const [BoxShadow(color: Color(0x99000000), blurRadius: 8, offset: Offset(0, 4))],
      ),
      child: Stack(children: [
        for (final p in _p[value]!)
          Positioned(
            left: p[0] * size - size * 0.09,
            top: p[1] * size - size * 0.09,
            child: Container(
              width: size * 0.18,
              height: size * 0.18,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: value == 1 ? const Color(0xFFB3261E) : const Color(0xFF1A1A1E),
                boxShadow: const [BoxShadow(color: Color(0x55FFFFFF), offset: Offset(0.5, 0.8))],
              ),
            ),
          ),
      ]),
    );
  }
}
