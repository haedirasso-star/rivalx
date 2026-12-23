import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../widgets/dice3d.dart';
import 'engine.dart';

const _hl = Color(0xFF55E06E); // movable checkers and where they can go

/// Where everything sits on the board, from the player's side (landscape): a velvet tray at
/// each end, home (1-6) bottom right, 7-12 bottom left, 13-18 top left, 19-24 top right,
/// the bar in the middle. My borne-off checkers go to the right tray, theirs to the left.
class TwGeom {
  TwGeom(Size size)
      : w = size.width,
        h = size.height {
    frame = math.min(h * 0.045, w * 0.03);
    final inner = w - frame * 2;
    col = inner / 15.3; // tray 1.15 + 6 + bar 1.0 + 6 + tray 1.15
    trayW = col * 1.15;
    barW = col * 1.0;
    left = frame + trayW;
    top = frame;
    fieldH = h - frame * 2;
    halfH = (fieldH - col * 0.9) / 2;
    checker = math.min(col * 0.92, halfH / 5.05);
  }
  final double w, h;
  late final double frame, col, barW, trayW, left, top, fieldH, halfH, checker;

  double get barX => left + col * 6;
  double get rightX => barX + barW;
  double get trayRX => rightX + col * 6;
  double get midY => top + fieldH / 2;
  Rect get leftField => Rect.fromLTWH(left, top, col * 6, fieldH);
  Rect get rightField => Rect.fromLTWH(rightX, top, col * 6, fieldH);

  double colX(int p) {
    if (p >= 1 && p <= 6) return rightX + (6 - p) * col;
    if (p >= 7 && p <= 12) return left + (12 - p) * col;
    if (p >= 13 && p <= 18) return left + (p - 13) * col;
    return rightX + (p - 19) * col;
  }

  bool isTop(int p) => p >= 13;

  Offset checkerAt(int p, int i) {
    final cx = colX(p) + col / 2;
    final dy = math.min(i, 4) * checker + checker / 2;
    return isTop(p) ? Offset(cx, top + dy) : Offset(cx, top + fieldH - dy);
  }

  Offset barAt(bool mine, int i) {
    final cx = barX + barW / 2;
    final dy = checker * (0.85 + i * 0.85);
    return mine ? Offset(cx, midY - dy) : Offset(cx, midY + dy);
  }

  Rect trayRect(bool mine) => mine
      ? Rect.fromLTWH(trayRX + col * 0.12, midY + col * 0.35, trayW - col * 0.24, halfH - col * 0.1)
      : Rect.fromLTWH(frame + col * 0.12, top + col * 0.08, trayW - col * 0.24, halfH - col * 0.1);

  Rect trayColumn(bool right) => right ? Rect.fromLTWH(trayRX, top, trayW, fieldH) : Rect.fromLTWH(frame, top, trayW, fieldH);

  int hit(Offset o) {
    if (o.dx >= trayRX) return 0;
    if (o.dx < left) return -1;
    if (o.dx >= barX && o.dx < rightX) return 25;
    final topHalf = o.dy < midY;
    for (var p = 1; p <= 24; p++) {
      if (isTop(p) != topHalf) continue;
      final x = colX(p);
      if (o.dx >= x && o.dx < x + col) return p;
    }
    return -1;
  }

  Offset slot(int p, bool mine, int count) {
    if (p == 25) return barAt(mine, count);
    if (p <= 0) {
      final r = trayRect(mine);
      return Offset(r.center.dx, mine ? r.bottom - 6 - count * 6 : r.top + 6 + count * 6);
    }
    return checkerAt(p, math.min(count, 4));
  }

  /// Where a player's dice come to rest: on the thrower's half, on the middle line.
  Offset diceRest(bool mine, int i) {
    final f = mine ? rightField : leftField;
    return Offset(f.left + f.width * (0.36 + i * 0.26), midY + (i == 0 ? -col * 0.18 : col * 0.2));
  }
}

/// The interactive board. Tap a checker then its destination, or drag it there. The dice
/// are thrown onto the board and roll to a stop.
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
  late final AnimationController _slide = AnimationController(vsync: this, duration: const Duration(milliseconds: 360));
  late final AnimationController _pulse = AnimationController(vsync: this, duration: const Duration(milliseconds: 900));
  _Flight? _flight;
  int _lastMoveNo = -1;
  bool _throwMine = true;
  DiceThrowPlan? _plan;
  int _planFor = -1;
  Size _boardSize = Size.zero;
  final List<(int, int)> _trail = []; // the opponent's moves of their last turn
  final _rnd = math.Random();

  @override
  void initState() {
    super.initState();
    _lastMoveNo = widget.view.moveNo;
    _syncPulse();
  }

  /// The pieces that can move glow while it is my move; otherwise nothing is redrawn at all.
  void _syncPulse() {
    if (_canMove == _pulse.isAnimating) return;
    _canMove ? _pulse.repeat(reverse: true) : _pulse.value = 0;
  }

  @override
  void didUpdateWidget(TawlaBoard old) {
    super.didUpdateWidget(old);
    _syncPulse();
    final v = widget.view;
    if (v.moveNo != _lastMoveNo) {
      _lastMoveNo = v.moveNo;
      final l = v.last;
      if (l != null && l.kind == 'move' && l.seat != v.seat) _trail.add((l.from, l.to));
      if (l != null && l.kind == 'roll' && l.seat != v.seat) _trail.clear();
      if (l != null && l.kind == 'move' && l.seat == v.seat) _trail.clear();
      if (l != null && l.kind == 'move') {
        _flight = _Flight(l.from, l.to, l.seat == v.seat, l.hit);
        _slide.forward(from: 0);
        widget.onSound(l.to <= 0 ? 'tw_off' : (l.hit ? 'tw_hit' : 'tw_move'));
        if (l.hit) HapticFeedback.mediumImpact();
      }
      if (l != null && (l.kind == 'roll' || l.kind == 'blocked')) {
        _throwMine = l.seat == v.seat;
        _planFor = -1; // a new throw is simulated on the next build
      }
      if (l != null && l.kind == 'undo') widget.onSound('tw_move');
      _from = null;
    }
  }

  @override
  void dispose() {
    _slide.dispose();
    _pulse.dispose();
    super.dispose();
  }

  bool get _canMove => widget.view.myTurn && widget.view.phase == 'move';
  Set<int> get _sources => {for (final m in widget.view.legal) m.from};
  Set<int> _targetsFrom(int f) => {for (final m in widget.view.legal) if (m.from == f) m.to};

  void _tap(Offset o, TwGeom g) {
    if (!_canMove) return;
    final p = g.hit(o);
    if (_from != null && _targetsFrom(_from!).contains(p)) {
      widget.onMove(_from!, p);
      setState(() => _from = null);
      return;
    }
    if (_sources.contains(p)) {
      HapticFeedback.selectionClick();
      final targets = _targetsFrom(p);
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
            if (!_canMove) return;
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
          child: Stack(children: [
            RepaintBoundary(child: CustomPaint(size: size, painter: _StaticBoard(g))),
            RepaintBoundary(
              child: AnimatedBuilder(
              animation: Listenable.merge([_slide, _pulse]),
              builder: (_, __) => CustomPaint(
                size: size,
                painter: _PiecesPainter(
                  g: g,
                  v: widget.view,
                  from: _from,
                  targets: _from == null ? const {} : _targetsFrom(_from!),
                  sources: _canMove && _from == null ? _sources : const {},
                  pulse: _pulse.value,
                  drag: _drag,
                  flight: _slide.isAnimating ? _flight : null,
                  flightT: Curves.easeInOutCubic.transform(_slide.value),
                  trail: List.of(_trail),
                ),
              ),
              ),
            ),
            Positioned.fill(child: RepaintBoundary(child: _dice(g))),
          ]),
        );
      }),
    );
  }

  /// Both dice, thrown for real (physics) onto the thrower's half of the board.
  Widget _dice(TwGeom g) {
    final v = widget.view;
    if (v.rolled.length < 2) return const SizedBox.shrink();
    final blocked = v.last?.kind == 'blocked';
    if (v.phase != 'move' && v.phase != 'confirm' && !blocked) return const SizedBox.shrink();
    final size = Size(g.w, g.h);
    // one simulation per throw (and again only if the board changes size)
    if (_plan == null || _planFor == -1 || _boardSize != size) {
      if (v.last?.kind != 'roll' && v.last?.kind != 'blocked') _throwMine = v.turn == v.seat;
      final field = _throwMine ? g.rightField : g.leftField;
      _plan = DiceThrowPlan.simulate(
        area: field.deflate(g.col * 0.15),
        from: _throwMine ? AxisDirection.right : AxisDirection.left,
        values: List.of(v.rolled),
        size: g.col * 0.62,
        seed: _rnd.nextInt(1 << 30),
      );
      _boardSize = size;
      _planFor = 0;
    }
    final left = List.of(v.dice);
    final used = <bool>[];
    for (final d in v.rolled) {
      final i = left.indexOf(d);
      used.add(i < 0);
      if (i >= 0) left.removeAt(i);
    }
    final doubles = v.rolled[0] == v.rolled[1];
    return DiceThrowView(
      plan: _plan!,
      camera: g.h * 4,
      dim: doubles || v.phase == 'roll' ? const [false, false] : used,
      onImpact: () {
        // a clack for every hard landing, like real dice on wood
        widget.onSound('tw_clack');
        HapticFeedback.selectionClick();
      },
    );
  }
}

class _Flight {
  _Flight(this.from, this.to, this.mine, this.hit);
  final int from, to;
  final bool mine, hit;
}

/// The wooden case, the fields, points, bar and trays (drawn once).
class _StaticBoard extends CustomPainter {
  _StaticBoard(this.g);
  final TwGeom g;

  @override
  void paint(Canvas canvas, Size size) {
    final outer = RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(g.frame * 1.2));
    canvas.drawRRect(outer.shift(Offset(0, g.frame * 0.35)), Paint()
      ..color = const Color(0xAA000000)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, g.frame * 0.8));
    // the case: polished reddish wood with a light bevel
    canvas.drawRRect(
      outer,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF9A4E26), Color(0xFF6E3215), Color(0xFF4A1F0C)],
        ).createShader(Offset.zero & size),
    );
    _grain(canvas, Offset.zero & size, const Color(0x22000000), 70, 3);
    canvas.drawRRect(outer.deflate(1.2), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.4
      ..color = const Color(0x66FFC890));
    final innerEdge = RRect.fromRectAndRadius(Rect.fromLTRB(g.frame * 0.55, g.frame * 0.55, g.w - g.frame * 0.55, g.h - g.frame * 0.55), Radius.circular(g.frame * 0.5));
    canvas.drawRRect(innerEdge, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = g.frame * 0.3
      ..color = const Color(0x55000000));

    // velvet trays at both ends
    for (final right in [false, true]) {
      final r = g.trayColumn(right);
      final rr = RRect.fromRectAndRadius(r, Radius.circular(g.col * 0.12));
      canvas.drawRRect(
        rr,
        Paint()
          ..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF2B5296), Color(0xFF173365), Color(0xFF2B5296)]).createShader(r),
      );
      _innerShadow(canvas, rr, g.col * 0.25);
      // a wooden divider across the middle of the tray
      final div = Rect.fromLTWH(r.left, g.midY - g.col * 0.42, r.width, g.col * 0.84);
      canvas.drawRect(div, Paint()..shader = const LinearGradient(colors: [Color(0xFF5E2A12), Color(0xFF8A4421), Color(0xFF5E2A12)]).createShader(div));
      canvas.drawRRect(rr, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1
        ..color = const Color(0x88D9A35A));
    }

    // the two playing fields: honey-coloured planks
    for (final f in [g.leftField, g.rightField]) {
      canvas.drawRect(
        f,
        Paint()
          ..shader = const RadialGradient(center: Alignment(0, -0.1), radius: 0.9, colors: [Color(0xFFE9A35A), Color(0xFFD38440), Color(0xFFB3652A)]).createShader(f),
      );
      canvas.save();
      canvas.clipRect(f);
      _grain(canvas, f, const Color(0x1F7A3A0E), 46, 7);
      _ornament(canvas, f);
      canvas.restore();
      _innerShadow(canvas, RRect.fromRectAndRadius(f, Radius.zero), g.col * 0.3);
    }
    for (var p = 1; p <= 24; p++) {
      _point(canvas, p);
    }
    // the bar with brass hinges
    final bar = Rect.fromLTWH(g.barX, g.top - g.frame * 0.4, g.barW, g.fieldH + g.frame * 0.8);
    canvas.drawRect(bar, Paint()..shader = const LinearGradient(colors: [Color(0xFF3E1A0A), Color(0xFF7A3A1A), Color(0xFF3E1A0A)]).createShader(bar));
    _grain(canvas, bar, const Color(0x22000000), 8, 11);
    for (final y in [g.top + g.fieldH * 0.17, g.top + g.fieldH * 0.83]) {
      final r = Rect.fromCenter(center: Offset(bar.center.dx, y), width: g.barW * 0.5, height: g.col * 1.1);
      canvas.drawRRect(
        RRect.fromRectAndRadius(r, Radius.circular(g.col * 0.08)),
        Paint()..shader = const LinearGradient(colors: [Color(0xFFFFE6A3), Color(0xFFC28F34), Color(0xFF7A5516)]).createShader(r),
      );
      for (final dy in [-0.3, 0.0, 0.3]) {
        canvas.drawCircle(Offset(r.center.dx, r.center.dy + dy * r.height), g.col * 0.045, Paint()..color = const Color(0xFF5A3A0C));
      }
    }
    // brass corner caps and side latches
    final cap = Paint()..shader = const LinearGradient(colors: [Color(0xFFFFE6A3), Color(0xFFB8862C)]).createShader(Offset.zero & size);
    final cs = g.frame * 1.6;
    for (final c in [Offset.zero, Offset(g.w - cs, 0), Offset(0, g.h - cs), Offset(g.w - cs, g.h - cs)]) {
      canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(c.dx, c.dy, cs, cs), Radius.circular(cs * 0.35)), cap);
    }
    for (final x in [0.0, g.w - g.frame * 0.35]) {
      for (final y in [g.h * 0.3, g.h * 0.7]) {
        canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(x, y - g.frame * 0.6, g.frame * 0.35, g.frame * 1.2), const Radius.circular(2)), cap);
      }
    }
  }

  void _grain(Canvas canvas, Rect r, Color color, int lines, int seed) {
    final rnd = math.Random(seed);
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.8
      ..color = color;
    for (var i = 0; i < lines; i++) {
      final x0 = r.left + rnd.nextDouble() * r.width;
      final amp = 2 + rnd.nextDouble() * 4;
      final path = Path()..moveTo(x0, r.top);
      for (var y = r.top; y <= r.bottom; y += 14) {
        path.lineTo(x0 + math.sin(y / (30 + i % 7 * 6) + i) * amp, y);
      }
      canvas.drawPath(path, paint);
    }
  }

  void _innerShadow(Canvas canvas, RRect rr, double blur) {
    canvas.save();
    canvas.clipRRect(rr);
    canvas.drawRRect(rr.inflate(blur * 0.6), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = blur
      ..color = const Color(0x77000000)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, blur * 0.6));
    canvas.restore();
  }

  /// A carved lens-shaped ornament across the middle of each field (an original motif).
  void _ornament(Canvas canvas, Rect f) {
    final c = Offset(f.center.dx, g.midY);
    final w = f.width * 0.86, h = g.col * 0.95;
    final lens = Path()
      ..moveTo(c.dx - w / 2, c.dy)
      ..quadraticBezierTo(c.dx, c.dy - h, c.dx + w / 2, c.dy)
      ..quadraticBezierTo(c.dx, c.dy + h, c.dx - w / 2, c.dy)
      ..close();
    final dark = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = g.col * 0.05
      ..color = const Color(0x557A3A0E);
    final light = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = g.col * 0.03
      ..color = const Color(0x40FFE2B0);
    canvas.drawPath(lens.shift(const Offset(0, 1)), light);
    canvas.drawPath(lens, dark);
    final inner = Path()
      ..moveTo(c.dx - w * 0.3, c.dy)
      ..quadraticBezierTo(c.dx, c.dy - h * 0.55, c.dx + w * 0.3, c.dy)
      ..quadraticBezierTo(c.dx, c.dy + h * 0.55, c.dx - w * 0.3, c.dy)
      ..close();
    canvas.drawPath(inner, dark);
    canvas.drawCircle(c, h * 0.42, Paint()..color = const Color(0x22000000));
    canvas.drawCircle(c, h * 0.42, dark);
    canvas.drawCircle(c.translate(0, 1), h * 0.42, light);
    canvas.drawCircle(c, h * 0.2, dark);
  }

  void _point(Canvas canvas, int p) {
    final x = g.colX(p);
    final top = g.isTop(p);
    final baseY = top ? g.top : g.top + g.fieldH;
    final tipY = top ? g.top + g.halfH * 0.95 : g.top + g.fieldH - g.halfH * 0.95;
    final inset = g.col * 0.06;
    final path = Path()
      ..moveTo(x + inset, baseY)
      ..lineTo(x + g.col - inset, baseY)
      ..lineTo(x + g.col / 2, tipY)
      ..close();
    final light = p % 2 == 0;
    final rect = Rect.fromLTRB(x, math.min(baseY, tipY), x + g.col, math.max(baseY, tipY));
    canvas.drawPath(path.shift(const Offset(0.8, 1.2)), Paint()..color = const Color(0x40000000));
    canvas.drawPath(
      path,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.centerLeft,
          end: Alignment.centerRight,
          colors: light ? const [Color(0xFFE7B877), Color(0xFFF8DBA6), Color(0xFFE2AE68)] : const [Color(0xFF7E2A12), Color(0xFFA9431F), Color(0xFF762410)],
        ).createShader(rect),
    );
    // a centre line and an inlaid diamond near the base, like real inlay work
    final cx = x + g.col / 2;
    final line = Paint()
      ..strokeWidth = 0.8
      ..color = light ? const Color(0x33A0591F) : const Color(0x33FFD8A0);
    canvas.drawLine(Offset(cx, baseY), Offset(cx, tipY), line);
    final dy = top ? 1.0 : -1.0;
    final dc = Offset(cx, baseY + dy * g.col * 0.55);
    final d = g.col * 0.11;
    final diamond = Path()
      ..moveTo(dc.dx, dc.dy - d * 1.5)
      ..lineTo(dc.dx + d, dc.dy)
      ..lineTo(dc.dx, dc.dy + d * 1.5)
      ..lineTo(dc.dx - d, dc.dy)
      ..close();
    canvas.drawPath(diamond, Paint()..color = light ? const Color(0xFF8E3A17) : const Color(0xFFF4CF94));
    canvas.drawPath(path, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.7
      ..color = const Color(0x55401404));
  }

  @override
  bool shouldRepaint(_StaticBoard o) => o.g.w != g.w || o.g.h != g.h;
}

/// The checkers, highlights and the moving checker (drawn every frame while animating).
class _PiecesPainter extends CustomPainter {
  _PiecesPainter({
    required this.g,
    required this.v,
    required this.from,
    required this.targets,
    required this.sources,
    required this.pulse,
    required this.drag,
    required this.flight,
    required this.flightT,
    this.trail = const [],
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
  final List<(int, int)> trail;

  Offset _spot(int p, bool mine) {
    if (p == 25) return g.barAt(mine, 0);
    if (p <= 0) return g.trayRect(mine).center;
    return g.checkerAt(p, 0);
  }

  @override
  void paint(Canvas canvas, Size size) {
    // the opponent's last moves, as faint curved arrows
    for (final (from, to) in trail) {
      final a = _spot(from, false), b = _spot(to, false);
      final mid = Offset((a.dx + b.dx) / 2, (a.dy + b.dy) / 2) + Offset(0, (a.dy < g.midY ? 1 : -1) * g.col * 0.9);
      final path = Path()
        ..moveTo(a.dx, a.dy)
        ..quadraticBezierTo(mid.dx, mid.dy, b.dx, b.dy);
      canvas.drawPath(path, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = g.checker * 0.12
        ..strokeCap = StrokeCap.round
        ..color = const Color(0x8CFFFFFF));
      final dir = (b - mid);
      final len = dir.distance;
      if (len > 0) {
        final u = dir / len;
        final n = Offset(-u.dy, u.dx);
        final tip = b - u * g.checker * 0.45;
        final head = Path()
          ..moveTo(tip.dx + u.dx * g.checker * 0.3, tip.dy + u.dy * g.checker * 0.3)
          ..lineTo(tip.dx + n.dx * g.checker * 0.22, tip.dy + n.dy * g.checker * 0.22)
          ..lineTo(tip.dx - n.dx * g.checker * 0.22, tip.dy - n.dy * g.checker * 0.22)
          ..close();
        canvas.drawPath(head, Paint()..color = const Color(0xB3FFFFFF));
      }
    }
    // where the selected checker may go: the point lights up
    for (final t in targets) {
      _targetGlow(canvas, t);
    }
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
      final shown = math.min(n, 5);
      for (var i = 0; i < shown; i++) {
        final topOne = i == shown - 1;
        if (drag != null && from == p && isMine && topOne) continue;
        final lit = topOne && isMine && (sources.contains(p) || from == p);
        // while choosing a move, my pieces that cannot move fade back so the movable ones stand out
        final dim = isMine && !lit && (sources.isNotEmpty || from != null);
        _checker(canvas, g.checkerAt(p, i), isMine, lit: lit, selected: from == p && topOne, dim: dim);
      }
      if (n > 5) _count(canvas, g.checkerAt(p, 4), n, isMine);
    }
    for (var i = 0; i < v.bar[0]; i++) {
      if (drag != null && from == 25 && i == v.bar[0] - 1) continue;
      final top = i == v.bar[0] - 1;
      final lit = top && (sources.contains(25) || from == 25);
      _checker(canvas, g.barAt(true, i), true, lit: lit, selected: top && from == 25, dim: !lit && (sources.isNotEmpty || from != null));
    }
    for (var i = 0; i < v.bar[1]; i++) {
      _checker(canvas, g.barAt(false, i), false);
    }
    _offStack(canvas, true, v.off[0] - (flight != null && flight!.to <= 0 && flight!.mine ? 1 : 0));
    _offStack(canvas, false, v.off[1] - (flight != null && flight!.to <= 0 && !flight!.mine ? 1 : 0));
    for (final t in targets) {
      _targetMark(canvas, t);
    }
    final f = flight;
    if (f != null) {
      final a = f.from == 25 ? g.barAt(f.mine, 0) : g.slot(f.from, f.mine, math.max(0, (f.mine ? v.mine : v.theirs)[f.from.clamp(1, 24)]));
      final b = f.to <= 0 ? g.slot(0, f.mine, 0) : g.checkerAt(f.to, math.min(4, math.max(0, (f.mine ? v.mine[f.to] : v.theirs[f.to]) - 1)));
      final lift = math.sin(flightT * math.pi) * g.checker * 0.7;
      final pos = Offset.lerp(a, b, flightT)! - Offset(0, lift);
      _checker(canvas, pos, f.mine, scale: 1 + math.sin(flightT * math.pi) * 0.16, shadowLift: lift);
    }
    if (drag != null && from != null) _checker(canvas, drag! - Offset(0, g.checker * 0.7), true, scale: 1.18, selected: true, shadowLift: g.checker * 0.5);
  }

  void _targetGlow(Canvas canvas, int t) {
    if (t <= 0) {
      final r = g.trayRect(true);
      canvas.drawRRect(RRect.fromRectAndRadius(r.inflate(2), Radius.circular(g.col * 0.1)), Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 3
        ..color = _hl.withAlpha((150 + 100 * pulse).round()));
      return;
    }
    final x = g.colX(t);
    final top = g.isTop(t);
    final r = Rect.fromLTWH(x + 2, top ? g.top : g.top + g.fieldH - g.halfH, g.col - 4, g.halfH);
    canvas.drawRRect(
      RRect.fromRectAndRadius(r, Radius.circular(g.col * 0.2)),
      Paint()
        ..shader = LinearGradient(
          begin: top ? Alignment.topCenter : Alignment.bottomCenter,
          end: top ? Alignment.bottomCenter : Alignment.topCenter,
          colors: [_hl.withAlpha((70 + 50 * pulse).round()), _hl.withAlpha(0)],
        ).createShader(r),
    );
  }

  void _targetMark(Canvas canvas, int t) {
    if (t <= 0) return;
    final n = math.max(v.mine[t], v.theirs[t] == 1 ? 0 : v.theirs[t]);
    final c = g.checkerAt(t, math.min(n, 4));
    final r = g.checker / 2;
    // a ghost checker in green where it would land
    canvas.drawCircle(c, r * 0.94, Paint()..color = _hl.withAlpha((90 + 70 * pulse).round()));
    canvas.drawCircle(c, r * 0.94, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2
      ..color = Colors.white.withAlpha(200));
    if (v.theirs[t] == 1) {
      canvas.drawCircle(g.checkerAt(t, 0), r * 1.05, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.5
        ..color = const Color(0xFFFF3B30).withAlpha((160 + 90 * pulse).round()));
    }
  }

  /// A resting piece, painted once and kept as a picture: thirty of these on the board cost
  /// no more than thirty small images.
  static final Map<(int, bool, bool), ui.Image> _kept = {};
  static const _dpr = 3.0;

  ui.Image _picture(bool mine, bool dim) {
    final key = ((g.checker * 4).round(), mine, dim);
    final have = _kept[key];
    if (have != null) return have;
    if (_kept.length > 12) _kept.clear(); // the board changed size
    final box = g.checker * 1.5;
    final rec = ui.PictureRecorder();
    final canvas = Canvas(rec)..scale(_dpr);
    _checker(canvas, Offset(box / 2, box / 2), mine, dim: dim, fresh: true);
    final px = (box * _dpr).ceil();
    return _kept[key] = rec.endRecording().toImageSync(px, px);
  }

  void _checker(Canvas canvas, Offset c, bool mine, {bool lit = false, bool selected = false, bool dim = false, double scale = 1, double shadowLift = 0, bool fresh = false}) {
    if (!fresh && !lit && !selected && scale == 1 && shadowLift == 0) {
      final img = _picture(mine, dim);
      final box = g.checker * 1.5;
      canvas.drawImageRect(img, Rect.fromLTWH(0, 0, box * _dpr, box * _dpr), Rect.fromCenter(center: c, width: box, height: box), Paint()..filterQuality = FilterQuality.medium);
      return;
    }
    if (lit && !selected) scale *= 1.04 + pulse * 0.05;
    final r = g.checker / 2 * 0.97 * scale;
    if (lit) {
      // a bright pulsing halo: "this one can move"
      canvas.drawCircle(c, r * (1.22 + pulse * 0.12), Paint()
        ..color = _hl.withAlpha((90 + 110 * pulse).round())
        ..maskFilter = MaskFilter.blur(BlurStyle.normal, r * 0.3));
    }
    canvas.drawCircle(c + Offset(r * 0.06, r * 0.16 + shadowLift * 0.5), r, Paint()
      ..color = const Color(0x99000000)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, r * 0.22 + shadowLift * 0.2));
    if (selected) {
      canvas.drawCircle(c, r * 1.28, Paint()
        ..color = _hl.withAlpha(150)
        ..maskFilter = MaskFilter.blur(BlurStyle.normal, r * 0.35));
    }
    final rect = Rect.fromCircle(center: c, radius: r);
    // outer ring (the edge of the piece)
    canvas.drawCircle(
      c,
      r,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: mine ? const [Color(0xFFFFFFFF), Color(0xFFA9A9A9)] : const [Color(0xFFC9CED6), Color(0xFF4A4E57)],
        ).createShader(rect),
    );
    // the face
    final face = r * 0.84;
    canvas.drawCircle(
      c,
      face,
      Paint()
        ..shader = RadialGradient(
          center: const Alignment(-0.3, -0.35),
          colors: lit
              ? const [Color(0xFFB8FFC4), Color(0xFF63D97A), Color(0xFF2E9A48)]
              : (mine ? const [Color(0xFFFFFFFF), Color(0xFFF0F0F0), Color(0xFFCFCFCF)] : const [Color(0xFF55555E), Color(0xFF26262C), Color(0xFF0C0C0F)]),
          stops: const [0, .55, 1],
        ).createShader(Rect.fromCircle(center: c, radius: face)),
    );
    // turned rings on the face
    final ring = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = r * 0.05
      ..color = lit ? const Color(0x55FFFFFF) : (mine ? const Color(0x22000000) : const Color(0x33FFFFFF));
    canvas.drawCircle(c, face * 0.72, ring);
    canvas.drawCircle(c, face * 0.42, ring);
    // gloss
    final gloss = Path()..addOval(Rect.fromCenter(center: c + Offset(-r * 0.18, -r * 0.38), width: r * 1.1, height: r * 0.55));
    canvas.drawPath(gloss, Paint()..color = Colors.white.withAlpha(mine || lit ? 90 : 38));
    if (lit) {
      canvas.drawCircle(c, r * 1.04, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = math.max(2.5, r * 0.13)
        ..color = Colors.white.withAlpha((170 + 85 * pulse).round()));
    }
    if (dim) canvas.drawCircle(c, r * 1.01, Paint()..color = const Color(0x8C000000));
  }

  void _offStack(Canvas canvas, bool mine, int n) {
    final r = g.trayRect(mine);
    final slabH = math.min(g.col * 0.22, (r.height - 6) / 15);
    for (var i = 0; i < n; i++) {
      final y = mine ? r.bottom - 3 - (i + 1) * slabH : r.top + 3 + i * slabH;
      final s = Rect.fromLTWH(r.left + 2, y, r.width - 4, slabH - 1);
      canvas.drawRRect(
        RRect.fromRectAndRadius(s, Radius.circular(slabH * 0.4)),
        Paint()
          ..shader = LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: mine ? const [Color(0xFFFFFFFF), Color(0xFFBDBDBD)] : const [Color(0xFF55555E), Color(0xFF111114)],
          ).createShader(s),
      );
    }
  }

  void _count(Canvas canvas, Offset c, int n, bool mine) {
    final tp = TextPainter(
      text: TextSpan(text: '$n', style: TextStyle(fontSize: g.checker * 0.42, fontWeight: FontWeight.w900, color: mine ? const Color(0xFF3A3A3A) : const Color(0xFFF2F2F2))),
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, c - Offset(tp.width / 2, tp.height / 2));
  }

  @override
  bool shouldRepaint(_PiecesPainter o) => true;
}

/// One die, ivory with rounded corners and drilled pips.
class DieFace extends StatelessWidget {
  const DieFace({super.key, required this.value, required this.size, this.lift = 0});
  final int value;
  final double size;
  final double lift;
  static const _p = {
    1: [[.5, .5]],
    2: [[.27, .27], [.73, .73]],
    3: [[.25, .25], [.5, .5], [.75, .75]],
    4: [[.27, .27], [.73, .27], [.27, .73], [.73, .73]],
    5: [[.25, .25], [.75, .25], [.5, .5], [.25, .75], [.75, .75]],
    6: [[.28, .22], [.72, .22], [.28, .5], [.72, .5], [.28, .78], [.72, .78]],
  };
  @override
  Widget build(BuildContext context) {
    final v = value.clamp(1, 6);
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(size * 0.22),
        gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFFFFF), Color(0xFFF1EEE6), Color(0xFFD5D0C4)]),
        boxShadow: [BoxShadow(color: const Color(0x99000000), blurRadius: 4 + lift * 0.4, offset: Offset(lift * 0.15, 3 + lift * 0.6))],
      ),
      child: Stack(children: [
        for (final p in _p[v]!)
          Positioned(
            left: p[0] * size - size * 0.085,
            top: p[1] * size - size * 0.085,
            child: Container(
              width: size * 0.17,
              height: size * 0.17,
              decoration: const BoxDecoration(
                shape: BoxShape.circle,
                gradient: RadialGradient(center: Alignment(0.3, 0.3), colors: [Color(0xFF3A3A40), Color(0xFF0E0E12)]),
              ),
            ),
          ),
      ]),
    );
  }
}
