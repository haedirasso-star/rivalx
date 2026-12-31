import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/gestures.dart' show DragStartBehavior;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../widgets/baked.dart';
import '../widgets/dice3d.dart';
import 'engine.dart';

const _hl = Color(0xFF55E06E); // movable checkers and where they can go

/// The set, modelled in 3D (tool/render_tawla.py): the open case and the two kinds of checkers.
class TawlaArt {
  TawlaArt._();
  static const board = AssetImage('assets/tawla/board.jpg');

  /// The board at the very pixels it covers, so drawing it is a plain copy.
  static ImageProvider boardAt(BuildContext context, double width) => ResizeImage(board, width: (width * MediaQuery.devicePixelRatioOf(context)).round().clamp(600, 2106));
  static ui.Image? ivory, ebony;
  static final ready = ValueNotifier(false);
  static bool _asked = false;

  static Future<ui.Image> _one(String file) {
    final got = Completer<ui.Image>();
    final stream = AssetImage('assets/tawla/$file').resolve(ImageConfiguration.empty);
    late final ImageStreamListener l;
    l = ImageStreamListener((i, _) {
      if (!got.isCompleted) got.complete(i.image.clone());
      i.dispose();
      stream.removeListener(l);
    }, onError: (Object e, StackTrace? t) {
      if (!got.isCompleted) got.completeError(e, t);
      stream.removeListener(l);
    });
    stream.addListener(l);
    return got.future;
  }

  static Future<void> load() async {
    if (_asked) return;
    _asked = true;
    try {
      final two = await Future.wait([_one('ivory.png'), _one('ebony.png')]);
      ivory = two[0];
      ebony = two[1];
      ready.value = true;
    } catch (_) {
      _asked = false; // the painted checkers stand in; asked again at the next table
    }
  }
}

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

  /// The one of [these] a finger at [o] means: its own column, else the nearest within a finger's width.
  int? near(Offset o, Set<int> these, {double reach = 0.85}) {
    final at = hit(o);
    if (these.contains(at)) return at;
    int? best;
    var gap = col * reach;
    for (final p in these) {
      final double d;
      if (p <= 0) {
        d = (trayRX - o.dx).clamp(0, double.infinity);
      } else if (p == 25) {
        d = (o.dx - (barX + barW / 2)).abs() - barW / 2;
      } else {
        if (isTop(p) != (o.dy < midY) && (o.dy - midY).abs() > col * 0.6) continue;
        d = (o.dx - (colX(p) + col / 2)).abs() - col / 2;
      }
      if (d < gap) {
        gap = d;
        best = p;
      }
    }
    return best;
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
  final _drag = ValueNotifier<Offset?>(null); // the finger; only the pieces are redrawn as it moves
  (int, int, Offset)? _dropped;
  late final AnimationController _slide = AnimationController(vsync: this, duration: const Duration(milliseconds: 230));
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
    TawlaArt.ready.addListener(_artIn);
    TawlaArt.load();
  }

  void _artIn() {
    if (mounted) setState(() {});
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
        // a checker let go over its place only settles; one that was tapped, or the rival's, travels
        final d = _dropped, mine = l.seat == v.seat;
        final held = mine && d != null && d.$1 == l.from && d.$2 == l.to;
        _dropped = null;
        _flight = _Flight(l.from, l.to, mine, l.hit, start: held ? d.$3 : null);
        _slide.duration = Duration(milliseconds: held ? 90 : (mine ? 230 : 320));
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
    TawlaArt.ready.removeListener(_artIn);
    _drag.dispose();
    _slide.dispose();
    _pulse.dispose();
    super.dispose();
  }

  bool get _canMove => widget.view.myTurn && widget.view.phase == 'move';
  Set<int> get _sources => {for (final m in widget.view.legal) m.from};
  Set<int> _targetsFrom(int f) => {for (final m in widget.view.legal) if (m.from == f) m.to};

  void _tap(Offset o, TwGeom g) {
    if (!_canMove) return;
    if (_from != null) {
      final to = g.near(o, _targetsFrom(_from!));
      if (to != null) {
        widget.onMove(_from!, to);
        setState(() => _from = null);
        return;
      }
    }
    final p = g.near(o, _sources, reach: 0.45);
    if (p != null) {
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
          dragStartBehavior: DragStartBehavior.down, // from where the finger landed, not where the drag was noticed
          onPanStart: (d) {
            if (!_canMove) return;
            final p = g.near(d.localPosition, _sources, reach: 0.45);
            if (p == null) return;
            HapticFeedback.selectionClick();
            _drag.value = d.localPosition;
            setState(() => _from = p);
          },
          onPanUpdate: (d) {
            if (_drag.value != null) _drag.value = d.localPosition;
          },
          onPanCancel: () => _drag.value = null,
          onPanEnd: (_) {
            final f = _from;
            final at = _drag.value;
            _drag.value = null;
            if (f == null || at == null) return;
            final to = g.near(at, _targetsFrom(f), reach: 1.1);
            if (to != null) {
              _dropped = (f, to, at - Offset(0, g.checker * _lift));
              widget.onMove(f, to);
              setState(() => _from = null);
            }
          },
          child: Stack(children: [
            RepaintBoundary(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: const Color(0xFF8A4E22), // wood, until the picture is there
                  borderRadius: BorderRadius.circular(size.width * _corner),
                  boxShadow: [BoxShadow(color: const Color(0xCC000000), blurRadius: g.col * 0.6, offset: Offset(g.col * 0.08, g.col * 0.22))],
                ),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(size.width * _corner),
                  child: Image(
                    image: TawlaArt.boardAt(context, size.width),
                    width: size.width,
                    height: size.height,
                    fit: BoxFit.fill,
                    filterQuality: FilterQuality.low,
                    gaplessPlayback: true,
                    errorBuilder: (_, __, ___) => const ColoredBox(color: Color(0xFFB87333)),
                  ),
                ),
              ),
            ),
            RepaintBoundary(
              child: AnimatedBuilder(
              animation: Listenable.merge([_slide, _pulse, _drag]),
              builder: (_, __) => CustomPaint(
                size: size,
                painter: _PiecesPainter(
                  g: g,
                  v: widget.view,
                  from: _from,
                  targets: _from == null ? const {} : _targetsFrom(_from!),
                  sources: _canMove && _from == null ? _sources : const {},
                  pulse: _pulse.value,
                  drag: _drag.value,
                  flight: _slide.isAnimating ? _flight : null,
                  flightT: Curves.easeOutCubic.transform(_slide.value),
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

const _lift = 0.55; // how far above the finger a held checker floats, in checkers
const _corner = 0.22 / 16.2;

class _Flight {
  _Flight(this.from, this.to, this.mine, this.hit, {this.start});
  final Offset? start;
  final int from, to;
  final bool mine, hit;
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
        ..strokeWidth = g.checker * 0.07
        ..strokeCap = StrokeCap.round
        ..color = const Color(0xB3FFE3A0));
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
        canvas.drawPath(head, Paint()..color = const Color(0xD9FFE3A0));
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
      final a = f.start ?? (f.from == 25 ? g.barAt(f.mine, 0) : g.slot(f.from, f.mine, math.max(0, (f.mine ? v.mine : v.theirs)[f.from.clamp(1, 24)])));
      final b = f.to <= 0 ? g.slot(0, f.mine, 0) : g.checkerAt(f.to, math.min(4, math.max(0, (f.mine ? v.mine[f.to] : v.theirs[f.to]) - 1)));
      final lift = f.start != null ? 0.0 : math.sin(flightT * math.pi) * g.checker * 0.45;
      final pos = Offset.lerp(a, b, flightT)! - Offset(0, lift);
      _checker(canvas, pos, f.mine, scale: f.start != null ? 1.16 - 0.16 * flightT : 1 + math.sin(flightT * math.pi) * 0.14);
    }
    if (drag != null && from != null) _checker(canvas, drag! - Offset(0, g.checker * _lift), true, scale: 1.16, selected: true);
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

  /// Every piece is painted once and kept as a picture; moving, lifting and glowing only
  /// place that picture differently, so a turn costs the phone almost nothing.
  void _checker(Canvas canvas, Offset c, bool mine, {bool lit = false, bool selected = false, bool dim = false, double scale = 1}) {
    final box = g.checker;
    void put(String kind, double k, {double alpha = 1, required void Function(Canvas canvas, Offset c) paint}) =>
        Baked.draw(canvas, ('tw', kind, mine, TawlaArt.ready.value), Size.square(box), 3, (cv, _) => paint(cv, Offset(box / 2, box / 2)), pad: box * 0.45, into: Rect.fromCenter(center: c, width: box * k, height: box * k), alpha: alpha);
    if (lit && !selected) {
      // a pulsing halo: "this one can move"
      scale *= 1.04 + pulse * 0.05;
      put('halo', scale, alpha: 0.45 + 0.55 * pulse, paint: (cv, o) => cv.drawCircle(o, box * 0.485 * 1.3, Paint()
        ..color = _hl.withAlpha(200)
        ..maskFilter = MaskFilter.blur(BlurStyle.normal, box * 0.145)));
    }
    put(selected ? 'selected${lit ? '_lit' : ''}' : (lit ? 'lit' : (dim ? 'dim' : 'plain')), scale, paint: (cv, o) => _paintChecker(cv, o, mine, lit: lit, selected: selected, dim: dim));
  }

  void _paintChecker(Canvas canvas, Offset c, bool mine, {bool lit = false, bool selected = false, bool dim = false}) {
    final r = g.checker / 2 * 0.97;
    // light from the top left: a soft wide shadow and a tight dark one where it touches the wood
    canvas.drawCircle(c + Offset(r * (selected ? 0.26 : 0.12), r * (selected ? 0.48 : 0.2)), r * (selected ? 1.02 : 1), Paint()
      ..color = Color(selected ? 0x80000000 : 0x8C000000)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, r * (selected ? 0.34 : 0.2)));
    if (!selected) {
      canvas.drawCircle(c + Offset(r * 0.03, r * 0.06), r * 1.01, Paint()
        ..color = const Color(0x80000000)
        ..maskFilter = MaskFilter.blur(BlurStyle.normal, r * 0.06));
    }
    final img = mine ? TawlaArt.ivory : TawlaArt.ebony;
    if (img != null) {
      // the piece fills 0.90 of its picture
      canvas.drawImageRect(img, Rect.fromLTWH(0, 0, img.width.toDouble(), img.height.toDouble()), Rect.fromCircle(center: c, radius: r / 0.90), Paint()..filterQuality = FilterQuality.medium);
    } else {
      canvas.drawCircle(c, r, Paint()..color = mine ? const Color(0xFFEDE6D8) : const Color(0xFF1C1817));
      canvas.drawCircle(c, r * 0.66, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = r * 0.05
        ..color = const Color(0xFFD9A441));
    }
    if (lit || selected) {
      canvas.drawCircle(c, r * 0.98, Paint()..color = _hl.withAlpha(selected ? 40 : 84));
      canvas.drawCircle(c, r * 1.0, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = math.max(2.2, r * 0.13)
        ..color = _hl);
    }
    if (dim) canvas.drawCircle(c, r, Paint()..color = const Color(0x2E000000));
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
            colors: mine ? const [Color(0xFFFFFAEE), Color(0xFFE6DCC8), Color(0xFFA99C84)] : const [Color(0xFF5A504B), Color(0xFF2A2321), Color(0xFF0E0B0A)],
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
