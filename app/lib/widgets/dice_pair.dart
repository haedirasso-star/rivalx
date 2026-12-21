import 'dart:math' as math;

import 'package:flutter/material.dart';

/// Two dice, no hand and no cup: they wobble while being shaken and glow when it is your turn.
class DicePair extends StatelessWidget {
  const DicePair({super.key, this.shake = 0, this.glow = 0, this.faces = const (5, 3)});

  /// 0..1 progress of the shake.
  final double shake;

  /// 0..1 strength of the "your turn" glow.
  final double glow;
  final (int, int) faces;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (_, box) {
      final s = math.min(box.maxWidth / 2.3, box.maxHeight / 1.4);
      final wob = shake > 0 && shake < 1 ? math.sin(shake * math.pi * 10) : 0.0;
      Widget die(int n, double turn, double dy) => Transform.translate(
            offset: Offset(0, dy + wob * s * 0.12),
            child: Transform.rotate(angle: turn + wob * 0.5, child: _Die(n: n, size: s)),
          );
      return Container(
        decoration: glow > 0
            ? BoxDecoration(
                shape: BoxShape.circle,
                boxShadow: [BoxShadow(color: const Color(0xFFF6C453).withAlpha((glow * 120).round()), blurRadius: s * 0.8, spreadRadius: s * 0.05)],
              )
            : null,
        alignment: Alignment.center,
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          die(faces.$1, -0.18, -s * 0.06),
          SizedBox(width: s * 0.18),
          die(faces.$2, 0.22, s * 0.08),
        ]),
      );
    });
  }
}

class _Die extends StatelessWidget {
  const _Die({required this.n, required this.size});
  final int n;
  final double size;
  @override
  Widget build(BuildContext context) => SizedBox(width: size, height: size, child: CustomPaint(painter: _DiePainter(n)));
}

class _DiePainter extends CustomPainter {
  _DiePainter(this.n);
  final int n;
  @override
  void paint(Canvas c, Size z) {
    final r = RRect.fromRectAndRadius(Offset.zero & z, Radius.circular(z.width * 0.2));
    c.drawRRect(r.shift(Offset(0, z.width * 0.06)), Paint()..color = const Color(0x55000000));
    c.drawRRect(
      r,
      Paint()
        ..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFFFFF), Color(0xFFE4E0D6)]).createShader(Offset.zero & z),
    );
    c.drawRRect(r, Paint()..color = const Color(0x22000000)..style = PaintingStyle.stroke..strokeWidth = z.width * 0.02);
    final pip = Paint()..color = n == 1 ? const Color(0xFFC62828) : const Color(0xFF1B1B1B);
    final q = z.width / 4, rr = z.width * (n == 1 ? 0.12 : 0.085);
    final spots = <int, List<List<int>>>{
      1: [[2, 2]],
      2: [[1, 1], [3, 3]],
      3: [[1, 1], [2, 2], [3, 3]],
      4: [[1, 1], [3, 1], [1, 3], [3, 3]],
      5: [[1, 1], [3, 1], [2, 2], [1, 3], [3, 3]],
      6: [[1, 1], [3, 1], [1, 2], [3, 2], [1, 3], [3, 3]],
    }[n.clamp(1, 6)]!;
    for (final p in spots) {
      c.drawCircle(Offset(p[0] * q, p[1] * q), rr, pip);
    }
  }

  @override
  bool shouldRepaint(_DiePainter old) => old.n != n;
}
