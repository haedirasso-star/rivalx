import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../core/theme.dart';
import 'ludo_geometry.dart';

/// Draws the static board: yards, track, safe stars, home columns and the centre.
class LudoBoardPainter extends CustomPainter {
  LudoBoardPainter({required this.activeColors});
  final List<int> activeColors;

  @override
  void paint(Canvas canvas, Size size) {
    final c = size.width / 15;
    final grid = Paint()
      ..color = RxColors.line
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1;

    canvas.drawRRect(RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(8)), Paint()..color = RxColors.surface);

    Rect cell(int r, int col) => Rect.fromLTWH(col * c, r * c, c, c);

    // Yards.
    for (var color = 0; color < 4; color++) {
      final o = LudoGeometry.yardOrigin[color];
      final active = activeColors.contains(color);
      final rect = Rect.fromLTWH(o.$2 * c, o.$1 * c, 6 * c, 6 * c).deflate(c * 0.35);
      final col = RxColors.ludo[color];
      canvas.drawRRect(RRect.fromRectAndRadius(rect, Radius.circular(c * 0.3)), Paint()..color = fade(col, active ? 0.16 : 0.05));
      canvas.drawRRect(
        RRect.fromRectAndRadius(rect, Radius.circular(c * 0.3)),
        Paint()
          ..color = fade(col, active ? 0.65 : 0.18)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.5,
      );
      for (var i = 0; i < 4; i++) {
        final p = LudoGeometry.tokenCenter(color, -1, i);
        canvas.drawCircle(Offset(p.dx * c, p.dy * c), c * 0.42, Paint()..color = fade(RxColors.ink, 0.7));
        canvas.drawCircle(
          Offset(p.dx * c, p.dy * c),
          c * 0.42,
          Paint()
            ..color = fade(col, active ? 0.4 : 0.12)
            ..style = PaintingStyle.stroke
            ..strokeWidth = 1,
        );
      }
    }

    // Shared track.
    for (var i = 0; i < 52; i++) {
      final (r, col) = LudoGeometry.track[i];
      final rect = cell(r, col);
      final startOf = i % 13 == 0 ? i ~/ 13 : -1;
      if (startOf >= 0) {
        canvas.drawRect(rect, Paint()..color = fade(RxColors.ludo[startOf], activeColors.contains(startOf) ? 0.55 : 0.18));
      } else {
        canvas.drawRect(rect, Paint()..color = RxColors.surface2);
      }
      canvas.drawRect(rect, grid);
      if (LudoGeometry.safeSquares.contains(i) && startOf < 0) {
        _star(canvas, rect.center, c * 0.28, Paint()..color = fade(RxColors.bone, 0.35));
      }
    }

    // Home columns.
    for (var color = 0; color < 4; color++) {
      final active = activeColors.contains(color);
      for (final (r, col) in LudoGeometry.homeColumn[color]) {
        final rect = cell(r, col);
        canvas.drawRect(rect, Paint()..color = fade(RxColors.ludo[color], active ? 0.32 : 0.08));
        canvas.drawRect(rect, grid);
      }
    }

    // Centre: four triangles pointing home.
    final center = Rect.fromLTWH(6 * c, 6 * c, 3 * c, 3 * c);
    final m = center.center;
    final corners = [center.topLeft, center.topRight, center.bottomRight, center.bottomLeft];
    // red enters from the left, green from the top, yellow from the right, blue from the bottom
    final sides = [
      [corners[3], corners[0]],
      [corners[0], corners[1]],
      [corners[1], corners[2]],
      [corners[2], corners[3]],
    ];
    for (var color = 0; color < 4; color++) {
      final path = Path()
        ..moveTo(sides[color][0].dx, sides[color][0].dy)
        ..lineTo(sides[color][1].dx, sides[color][1].dy)
        ..lineTo(m.dx, m.dy)
        ..close();
      canvas.drawPath(path, Paint()..color = fade(RxColors.ludo[color], activeColors.contains(color) ? 0.5 : 0.12));
    }
    canvas.drawRect(center, grid);
  }

  void _star(Canvas canvas, Offset c, double r, Paint p) {
    final path = Path();
    for (var i = 0; i < 10; i++) {
      final rad = i.isEven ? r : r * 0.45;
      final a = -math.pi / 2 + i * math.pi / 5;
      final pt = Offset(c.dx + rad * math.cos(a), c.dy + rad * math.sin(a));
      if (i == 0) {
        path.moveTo(pt.dx, pt.dy);
      } else {
        path.lineTo(pt.dx, pt.dy);
      }
    }
    path.close();
    canvas.drawPath(path, p);
  }

  @override
  bool shouldRepaint(covariant LudoBoardPainter old) => old.activeColors.join() != activeColors.join();
}

/// Dice face drawn with pips.
class DiceFace extends StatelessWidget {
  const DiceFace({super.key, required this.value, this.size = 64, this.active = false});
  final int value;
  final double size;
  final bool active;
  @override
  Widget build(BuildContext context) {
    return CustomPaint(size: Size.square(size), painter: _DicePainter(value, active));
  }
}

class _DicePainter extends CustomPainter {
  _DicePainter(this.value, this.active);
  final int value;
  final bool active;

  static const _pips = <int, List<Offset>>{
    1: [Offset(.5, .5)],
    2: [Offset(.28, .28), Offset(.72, .72)],
    3: [Offset(.28, .28), Offset(.5, .5), Offset(.72, .72)],
    4: [Offset(.28, .28), Offset(.72, .28), Offset(.28, .72), Offset(.72, .72)],
    5: [Offset(.28, .28), Offset(.72, .28), Offset(.5, .5), Offset(.28, .72), Offset(.72, .72)],
    6: [Offset(.28, .26), Offset(.72, .26), Offset(.28, .5), Offset(.72, .5), Offset(.28, .74), Offset(.72, .74)],
  };

  @override
  void paint(Canvas canvas, Size size) {
    final r = RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(size.width * 0.18));
    canvas.drawRRect(r, Paint()..color = active ? RxColors.flare : RxColors.bone);
    final pip = Paint()..color = RxColors.ink;
    for (final o in _pips[value.clamp(1, 6)]!) {
      canvas.drawCircle(Offset(o.dx * size.width, o.dy * size.height), size.width * 0.085, pip);
    }
  }

  @override
  bool shouldRepaint(covariant _DicePainter old) => old.value != value || old.active != active;
}
