import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../core/theme.dart';
import '../widgets/baked.dart';

/// Pip positions for a half of a vertical tile (x, y in 0..1). Horizontal tiles swap x/y.
const _pips = <int, List<List<double>>>{
  0: [],
  1: [
    [.5, .5]
  ],
  2: [
    [.27, .27],
    [.73, .73]
  ],
  3: [
    [.27, .27],
    [.5, .5],
    [.73, .73]
  ],
  4: [
    [.27, .27],
    [.73, .27],
    [.27, .73],
    [.73, .73]
  ],
  5: [
    [.27, .27],
    [.73, .27],
    [.5, .5],
    [.27, .73],
    [.73, .73]
  ],
  6: [
    [.28, .22],
    [.72, .22],
    [.28, .5],
    [.72, .5],
    [.28, .78],
    [.72, .78]
  ],
};

/// A domino drawn like a real ivory tile: soft shadow, bevelled edge, engraved centre line,
/// brass pin and drilled pips. Face down it shows the RivalX back.
class DominoFace extends StatelessWidget {
  const DominoFace({
    super.key,
    required this.v1,
    required this.v2,
    this.vertical = true,
    this.faceDown = false,
    this.glow = false,
    this.dim = false,
    this.shadow = true,
  });
  final int v1;
  final int v2;
  final bool vertical;
  final bool faceDown;
  final bool glow;
  final bool dim;
  final bool shadow;

  @override
  Widget build(BuildContext context) {
    return RepaintBoundary(
      child: BakedPaint(
        id: ('tile', faceDown ? -1 : v1, faceDown ? -1 : v2, vertical, glow, dim, shadow),
        painter: _TilePainter(v1, v2, vertical, faceDown, glow, dim, shadow),
        padOf: (short) => short * 0.45,
        small: true,
      ),
    );
  }
}

class _TilePainter extends CustomPainter {
  _TilePainter(this.v1, this.v2, this.vertical, this.faceDown, this.glow, this.dim, this.shadow);
  final int v1, v2;
  final bool vertical, faceDown, glow, dim, shadow;

  @override
  void paint(Canvas canvas, Size size) {
    final short = math.min(size.width, size.height);
    final r = Radius.circular(short * 0.14);
    final body = RRect.fromRectAndRadius(Offset.zero & size, r);

    if (glow) {
      canvas.drawRRect(
        body.inflate(short * 0.06),
        Paint()
          ..color = RxDark.flare.withAlpha(170)
          ..maskFilter = MaskFilter.blur(BlurStyle.normal, short * 0.12),
      );
    }
    if (shadow) {
      canvas.drawRRect(
        body.shift(Offset(short * 0.03, short * 0.07)),
        Paint()
          ..color = const Color(0x8C000000)
          ..maskFilter = MaskFilter.blur(BlurStyle.normal, short * 0.08),
      );
    }

    if (faceDown) {
      _back(canvas, size, body, short);
    } else {
      _front(canvas, size, body, short);
    }

    if (dim) canvas.drawRRect(body, Paint()..color = const Color(0x800E0F11));
    if (glow) {
      canvas.drawRRect(
        body.deflate(0.5),
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = math.max(1.5, short * 0.05)
          ..color = RxDark.flare,
      );
    }
  }

  void _front(Canvas canvas, Size size, RRect body, double short) {
    final rect = Offset.zero & size;
    // ivory body with light from the top left
    canvas.drawRRect(
      body,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFFFFFDF7), Color(0xFFF3EDDF), Color(0xFFDCD1BA)],
          stops: [0, .55, 1],
        ).createShader(rect),
    );
    // bevel: bright top-left rim, darker bottom-right rim
    canvas.drawRRect(
      body.deflate(short * 0.03),
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = short * 0.045
        ..shader = const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xCCFFFFFF), Color(0x00FFFFFF), Color(0x33000000)],
          stops: [0, .5, 1],
        ).createShader(rect),
    );
    canvas.drawRRect(
      body,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 0.8
        ..color = const Color(0x40000000),
    );

    // engraved centre line
    final inset = short * 0.13;
    final c = rect.center;
    final a = vertical ? Offset(inset, c.dy) : Offset(c.dx, inset);
    final b = vertical ? Offset(size.width - inset, c.dy) : Offset(c.dx, size.height - inset);
    final lw = math.max(1.0, short * 0.04);
    canvas.drawLine(a, b, Paint()
      ..color = const Color(0x8C3A332A)
      ..strokeWidth = lw
      ..strokeCap = StrokeCap.round);
    final hi = vertical ? const Offset(0, 1) : const Offset(1, 0);
    canvas.drawLine(a + hi * lw, b + hi * lw, Paint()
      ..color = const Color(0x99FFFFFF)
      ..strokeWidth = lw * 0.6
      ..strokeCap = StrokeCap.round);

    // halves
    final h1 = vertical ? Rect.fromLTWH(0, 0, size.width, size.height / 2) : Rect.fromLTWH(0, 0, size.width / 2, size.height);
    final h2 = vertical ? Rect.fromLTWH(0, size.height / 2, size.width, size.height / 2) : Rect.fromLTWH(size.width / 2, 0, size.width / 2, size.height);
    _half(canvas, h1, v1, short);
    _half(canvas, h2, v2, short);

    // brass pin
    final pr = short * 0.075;
    canvas.drawCircle(
      c,
      pr,
      Paint()
        ..shader = const RadialGradient(
          center: Alignment(-0.4, -0.4),
          colors: [Color(0xFFFFF0C2), Color(0xFFC9973A), Color(0xFF6E4E17)],
          stops: [0, .55, 1],
        ).createShader(Rect.fromCircle(center: c, radius: pr)),
    );
  }

  void _half(Canvas canvas, Rect half, int v, double short) {
    final pts = _pips[v.clamp(0, 6)]!;
    final pr = short * 0.085;
    final pad = short * 0.06;
    final area = half.deflate(pad);
    for (final p in pts) {
      final px = vertical ? p[0] : p[1];
      final py = vertical ? p[1] : p[0];
      final o = Offset(area.left + area.width * px, area.top + area.height * py);
      // drilled pip: dark well, soft inner gradient, a lit lower rim
      canvas.drawCircle(o, pr, Paint()..color = const Color(0xFF15110D));
      canvas.drawCircle(
        o,
        pr * 0.92,
        Paint()
          ..shader = RadialGradient(
            center: const Alignment(-0.35, -0.35),
            colors: const [Color(0xFF4A423A), Color(0xFF0E0B08)],
          ).createShader(Rect.fromCircle(center: o, radius: pr)),
      );
      canvas.drawArc(
        Rect.fromCircle(center: o, radius: pr * 0.98),
        0.2,
        1.8,
        false,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = math.max(0.6, pr * 0.22)
          ..color = const Color(0x66FFFFFF),
      );
    }
  }

  void _back(Canvas canvas, Size size, RRect body, double short) {
    final rect = Offset.zero & size;
    canvas.drawRRect(
      body,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF2B2F36), Color(0xFF15171B)],
        ).createShader(rect),
    );
    canvas.drawRRect(
      body.deflate(short * 0.12),
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = math.max(0.8, short * 0.03)
        ..color = RxDark.flare.withAlpha(120),
    );
    // the RivalX slash
    final c = rect.center;
    final s = short * 0.32;
    canvas.drawLine(
      c + Offset(-s * 0.7, s),
      c + Offset(s * 0.7, -s),
      Paint()
        ..strokeWidth = math.max(1.2, short * 0.08)
        ..strokeCap = StrokeCap.round
        ..color = RxDark.flare,
    );
    canvas.drawRRect(
      body,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 0.8
        ..color = const Color(0x33FFFFFF),
    );
  }

  @override
  bool shouldRepaint(_TilePainter o) =>
      o.v1 != v1 || o.v2 != v2 || o.vertical != vertical || o.faceDown != faceDown || o.glow != glow || o.dim != dim || o.shadow != shadow;
}
