import 'dart:math' as math;

import 'package:flutter/material.dart';

/// A hand holding two dice, seen from above: closed (the dice peek between the fingers) while
/// shaking, then open once the dice have been thrown. Replaces the dice cup.
class DiceHand extends StatelessWidget {
  const DiceHand({super.key, required this.shake, this.open = false, this.flip = false, this.glow = 0});

  /// 0..1 progress of the shake (0 = still).
  final double shake;
  final bool open;

  /// The opponent's hand comes from the top of the table.
  final bool flip;
  final double glow;

  @override
  Widget build(BuildContext context) {
    final wob = shake > 0 && shake < 1 ? math.sin(shake * math.pi * 2 * 7) * 0.22 * math.sin(shake * math.pi) : 0.0;
    final hop = shake > 0 && shake < 1 ? math.sin(shake * math.pi * 2 * 7).abs() * 6.0 : 0.0;
    return Transform.translate(
      offset: Offset(0, flip ? hop : -hop),
      child: Transform.rotate(
        angle: wob,
        alignment: flip ? Alignment.topCenter : Alignment.bottomCenter,
        child: CustomPaint(painter: _HandPainter(open: open, flip: flip, glow: glow)),
      ),
    );
  }
}

class _HandPainter extends CustomPainter {
  _HandPainter({required this.open, required this.flip, required this.glow});
  final bool open;
  final bool flip;
  final double glow;

  static const _skin = Color(0xFFE2A77F);
  static const _skinDark = Color(0xFFB97B57);
  static const _skinLight = Color(0xFFF4C6A2);

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height;
    if (flip) {
      canvas.translate(w, h);
      canvas.rotate(math.pi);
    }
    // the wrist comes from the player's side (bottom)
    final palmC = Offset(w * 0.5, h * 0.62);
    final palmR = Rect.fromCenter(center: palmC, width: w * 0.62, height: h * 0.44);

    if (glow > 0) {
      canvas.drawOval(palmR.inflate(w * 0.1), Paint()
        ..color = const Color(0xFFFF5A1F).withAlpha((glow * 90).round())
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 14));
    }
    // shadow on the table
    canvas.drawOval(palmR.shift(Offset(w * 0.04, h * 0.06)).inflate(w * 0.03), Paint()
      ..color = const Color(0x66000000)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 8));

    final skin = Paint()
      ..shader = RadialGradient(center: const Alignment(-0.3, -0.4), radius: 0.9, colors: const [_skinLight, _skin, _skinDark], stops: const [0, 0.6, 1])
          .createShader(Rect.fromLTWH(0, 0, w, h));
    final line = Paint()
      ..color = const Color(0x55703C22)
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.012
      ..strokeCap = StrokeCap.round;

    // wrist / forearm
    final wrist = RRect.fromRectAndRadius(Rect.fromLTWH(w * 0.32, h * 0.74, w * 0.36, h * 0.3), Radius.circular(w * 0.12));
    canvas.drawRRect(wrist, skin);

    if (!open) {
      // the dice, held in the fist: they peek between the fingers at the top
      _die(canvas, Offset(w * 0.42, h * 0.3), w * 0.17, -0.3, 5);
      _die(canvas, Offset(w * 0.6, h * 0.32), w * 0.17, 0.35, 3);
      // the fist: palm and four curled fingers over the dice
      canvas.drawOval(palmR, skin);
      for (var i = 0; i < 4; i++) {
        final x = w * (0.27 + i * 0.155);
        final r = RRect.fromRectAndRadius(Rect.fromCenter(center: Offset(x, h * 0.43), width: w * 0.16, height: h * 0.2), Radius.circular(w * 0.08));
        canvas.drawRRect(r, skin);
        canvas.drawLine(Offset(x - w * 0.05, h * 0.47), Offset(x + w * 0.05, h * 0.47), line);
      }
      // thumb across the front
      canvas.save();
      canvas.translate(w * 0.3, h * 0.6);
      canvas.rotate(-0.5);
      canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(0, -h * 0.07, w * 0.34, h * 0.14), Radius.circular(w * 0.07)), skin);
      canvas.restore();
    } else {
      // open hand: palm up, fingers spread, empty
      canvas.drawOval(palmR, skin);
      final angles = [-0.42, -0.14, 0.14, 0.4];
      final lens = [0.3, 0.36, 0.34, 0.27];
      for (var i = 0; i < 4; i++) {
        canvas.save();
        canvas.translate(w * (0.3 + i * 0.13), h * 0.46);
        canvas.rotate(angles[i]);
        canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(-w * 0.06, -h * lens[i], w * 0.12, h * lens[i] + h * 0.04), Radius.circular(w * 0.06)), skin);
        canvas.restore();
      }
      canvas.save();
      canvas.translate(w * 0.22, h * 0.66);
      canvas.rotate(-1.05);
      canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(-w * 0.06, -h * 0.28, w * 0.13, h * 0.3), Radius.circular(w * 0.065)), skin);
      canvas.restore();
      // palm lines
      canvas.drawArc(Rect.fromCenter(center: palmC.translate(0, -h * 0.02), width: w * 0.36, height: h * 0.18), 0.2, 2.6, false, line);
    }
  }

  void _die(Canvas c, Offset at, double s, double rot, int pips) {
    c.save();
    c.translate(at.dx, at.dy);
    c.rotate(rot);
    final r = RRect.fromRectAndRadius(Rect.fromCenter(center: Offset.zero, width: s, height: s), Radius.circular(s * 0.2));
    c.drawRRect(r.shift(const Offset(1.5, 2)), Paint()..color = const Color(0x55000000));
    c.drawRRect(r, Paint()..color = const Color(0xFFF7F3EA));
    c.drawRRect(r, Paint()
      ..color = const Color(0x33000000)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1);
    final d = s * 0.27, pr = s * 0.085;
    final dot = Paint()..color = const Color(0xFF1B1B1B);
    final spots = <Offset>[
      if (pips.isOdd) Offset.zero,
      if (pips >= 2) ...[Offset(-d, -d), Offset(d, d)],
      if (pips >= 4) ...[Offset(d, -d), Offset(-d, d)],
      if (pips == 6) ...[Offset(-d, 0), Offset(d, 0)],
    ];
    for (final p in spots) {
      c.drawCircle(p, pr, dot);
    }
    c.restore();
  }

  @override
  bool shouldRepaint(_HandPainter o) => o.open != open || o.glow != glow || o.flip != flip;
}
