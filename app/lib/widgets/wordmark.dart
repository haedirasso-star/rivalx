import 'package:flutter/material.dart';

import '../core/theme.dart';

/// RivalX wordmark: condensed letters with the X drawn as two crossing strokes.
/// Always left-to-right, in Arabic too.
class Wordmark extends StatelessWidget {
  const Wordmark({super.key, this.size = 28});
  final double size;

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.ltr,
      child: Row(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.center, children: [
        Text('RIVAL', style: RxText.brand(size)),
        SizedBox(width: size * 0.08),
        CustomPaint(size: Size(size * 0.78, size * 0.98), painter: _XPainter()),
      ]),
    );
  }
}

class _XPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height;
    final stroke = w * 0.24;
    final a = Paint()
      ..color = RxColors.bone
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.butt;
    final b = Paint()
      ..color = RxColors.flare
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.butt;
    canvas.drawLine(Offset(stroke * 0.4, h * 0.06), Offset(w - stroke * 0.4, h * 0.94), a);
    canvas.drawLine(Offset(w - stroke * 0.4, h * 0.06), Offset(stroke * 0.4, h * 0.94), b);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
