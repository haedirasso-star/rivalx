import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'engine.dart';

const _red = Color(0xFFC8102E);
const _black = Color(0xFF17171C);
const _gold = Color(0xFFD4A64A);

Color cardInk(int id) => cdIsJoker(id) ? _red : (cdSuit(id) == 1 || cdSuit(id) == 2 ? _red : _black);

/// The four suit shapes in a unit square (0 spades, 1 hearts, 2 diamonds, 3 clubs).
Path suitPath(int suit, Rect r) {
  final p = Path();
  double x(double v) => r.left + v * r.width;
  double y(double v) => r.top + v * r.height;
  switch (suit) {
    case 1:
      p
        ..moveTo(x(.5), y(.96))
        ..cubicTo(x(.16), y(.68), x(0), y(.48), x(0), y(.29))
        ..cubicTo(x(0), y(.1), x(.14), y(0), x(.28), y(0))
        ..cubicTo(x(.4), y(0), x(.48), y(.08), x(.5), y(.19))
        ..cubicTo(x(.52), y(.08), x(.6), y(0), x(.72), y(0))
        ..cubicTo(x(.86), y(0), x(1), y(.1), x(1), y(.29))
        ..cubicTo(x(1), y(.48), x(.84), y(.68), x(.5), y(.96))
        ..close();
    case 2:
      p
        ..moveTo(x(.5), y(0))
        ..quadraticBezierTo(x(.7), y(.28), x(.92), y(.5))
        ..quadraticBezierTo(x(.7), y(.72), x(.5), y(1))
        ..quadraticBezierTo(x(.3), y(.72), x(.08), y(.5))
        ..quadraticBezierTo(x(.3), y(.28), x(.5), y(0))
        ..close();
    case 0:
      p
        ..moveTo(x(.5), y(0))
        ..cubicTo(x(.62), y(.16), x(1), y(.36), x(1), y(.58))
        ..cubicTo(x(1), y(.74), x(.88), y(.83), x(.75), y(.83))
        ..cubicTo(x(.65), y(.83), x(.57), y(.78), x(.53), y(.7))
        ..cubicTo(x(.55), y(.84), x(.61), y(.94), x(.7), y(1))
        ..lineTo(x(.3), y(1))
        ..cubicTo(x(.39), y(.94), x(.45), y(.84), x(.47), y(.7))
        ..cubicTo(x(.43), y(.78), x(.35), y(.83), x(.25), y(.83))
        ..cubicTo(x(.12), y(.83), x(0), y(.74), x(0), y(.58))
        ..cubicTo(x(0), y(.36), x(.38), y(.16), x(.5), y(0))
        ..close();
    default:
      final rr = r.width * .235;
      p
        ..addOval(Rect.fromCircle(center: Offset(x(.5), y(.25)), radius: rr))
        ..addOval(Rect.fromCircle(center: Offset(x(.24), y(.58)), radius: rr))
        ..addOval(Rect.fromCircle(center: Offset(x(.76), y(.58)), radius: rr))
        ..moveTo(x(.45), y(.5))
        ..cubicTo(x(.46), y(.78), x(.41), y(.92), x(.3), y(1))
        ..lineTo(x(.7), y(1))
        ..cubicTo(x(.59), y(.92), x(.54), y(.78), x(.55), y(.5))
        ..close();
  }
  return p;
}

String rankLabel(int r) => const ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'][r];

/// One playing card. Height is 1.4 × width.
class PlayingCard extends StatelessWidget {
  const PlayingCard({super.key, required this.id, required this.width, this.faceDown = false, this.selected = false, this.dim = false, this.glow});
  final int id;
  final double width;
  final bool faceDown;
  final bool selected;
  final bool dim;
  final Color? glow;

  @override
  Widget build(BuildContext context) {
    final h = width * 1.4;
    return Container(
      width: width,
      height: h,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(width * .09),
        boxShadow: [
          BoxShadow(color: const Color(0x73000000), blurRadius: width * .12, offset: Offset(0, width * .05)),
          if (selected) BoxShadow(color: _gold.withAlpha(200), blurRadius: width * .22, spreadRadius: 1),
          if (glow != null) BoxShadow(color: glow!, blurRadius: width * .3, spreadRadius: 1),
        ],
      ),
      child: CustomPaint(painter: faceDown ? _BackPainter() : _FacePainter(id, dim, selected)),
    );
  }
}

class _FacePainter extends CustomPainter {
  _FacePainter(this.id, this.dim, this.selected);
  final int id;
  final bool dim, selected;

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height;
    final rr = RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(w * .09));
    canvas.drawRRect(
      rr,
      Paint()
        ..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFFEFA), Color(0xFFF1ECDF)]).createShader(Offset.zero & size),
    );
    canvas.drawRRect(rr.deflate(.5), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = selected ? 1.6 : .8
      ..color = selected ? _gold : const Color(0x33000000));
    if (cdIsJoker(id)) {
      _joker(canvas, size);
    } else {
      final suit = cdSuit(id), rank = cdRank(id);
      final ink = cardInk(id);
      _corner(canvas, size, rankLabel(rank), suit, ink);
      canvas.save();
      canvas.translate(w, h);
      canvas.rotate(math.pi);
      if (w >= 46) _corner(canvas, size, rankLabel(rank), suit, ink);
      canvas.restore();
      if (rank >= 11) {
        _court(canvas, size, rank, suit, ink);
      } else if (rank == 1) {
        final s = w * (suit == 0 ? .5 : .4);
        canvas.drawPath(suitPath(suit, Rect.fromCenter(center: Offset(w * .55, h * .55), width: s, height: s)), Paint()..color = ink);
      } else if (w >= 50) {
        _pips(canvas, size, rank, suit, ink);
      } else {
        final s = w * .42;
        canvas.drawPath(suitPath(suit, Rect.fromCenter(center: Offset(w * .58, h * .6), width: s, height: s)), Paint()..color = ink);
      }
    }
    if (dim) canvas.drawRRect(rr, Paint()..color = const Color(0x8C000000));
  }

  void _corner(Canvas canvas, Size size, String label, int suit, Color ink) {
    final w = size.width;
    final fs = w * (label == '10' ? .27 : .3);
    final tp = TextPainter(
      text: TextSpan(text: label, style: TextStyle(fontFamily: 'Anton', fontSize: fs, color: ink, height: 1, letterSpacing: label == '10' ? -1 : 0)),
      textDirection: TextDirection.ltr,
    )..layout();
    final cx = w * .17;
    tp.paint(canvas, Offset(cx - tp.width / 2, w * .07));
    final s = w * .19;
    canvas.drawPath(suitPath(suit, Rect.fromCenter(center: Offset(cx, w * .07 + tp.height + s * .62), width: s, height: s)), Paint()..color = ink);
  }

  // classic pip layouts on a 3 × 7 grid inside the corner indexes
  static const _layout = {
    2: [(1, 0), (1, 6)],
    3: [(1, 0), (1, 3), (1, 6)],
    4: [(0, 0), (2, 0), (0, 6), (2, 6)],
    5: [(0, 0), (2, 0), (1, 3), (0, 6), (2, 6)],
    6: [(0, 0), (2, 0), (0, 3), (2, 3), (0, 6), (2, 6)],
    7: [(0, 0), (2, 0), (1, 1.5), (0, 3), (2, 3), (0, 6), (2, 6)],
    8: [(0, 0), (2, 0), (1, 1.5), (0, 3), (2, 3), (1, 4.5), (0, 6), (2, 6)],
    9: [(0, 0), (2, 0), (0, 2), (2, 2), (1, 3), (0, 4), (2, 4), (0, 6), (2, 6)],
    10: [(0, 0), (2, 0), (1, 1), (0, 2), (2, 2), (0, 4), (2, 4), (1, 5), (0, 6), (2, 6)],
  };

  void _pips(Canvas canvas, Size size, int rank, int suit, Color ink) {
    final w = size.width, h = size.height;
    final left = w * .33, right = w * .79, top = h * .16, bottom = h * .84;
    final s = w * .2;
    final paint = Paint()..color = ink;
    for (final (col, row) in _layout[rank]!) {
      final cx = left + (right - left) * col / 2;
      final cy = top + (bottom - top) * row / 6;
      final rect = Rect.fromCenter(center: Offset(cx, cy), width: s, height: s);
      if (row > 3) {
        canvas.save();
        canvas.translate(cx, cy);
        canvas.rotate(math.pi);
        canvas.translate(-cx, -cy);
        canvas.drawPath(suitPath(suit, rect), paint);
        canvas.restore();
      } else {
        canvas.drawPath(suitPath(suit, rect), paint);
      }
    }
  }

  // J Q K: a framed panel with the letter, a small crown and the suit (original design)
  void _court(Canvas canvas, Size size, int rank, int suit, Color ink) {
    final w = size.width, h = size.height;
    final panel = Rect.fromLTRB(w * .3, h * .1, w * .9, h * .9);
    final red = ink == _red;
    final pr = RRect.fromRectAndRadius(panel, Radius.circular(w * .06));
    canvas.drawRRect(
      pr,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: red ? const [Color(0xFFF7E3D6), Color(0xFFEBC9B5)] : const [Color(0xFFDDE4F0), Color(0xFFC2CCDD)],
        ).createShader(panel),
    );
    canvas.drawRRect(pr, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * .022
      ..color = _gold);
    canvas.drawRRect(pr.deflate(w * .035), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * .008
      ..color = ink.withAlpha(120));
    final cx = panel.center.dx;
    // crown (K), tiara (Q) or feathered cap (J)
    final crown = Path();
    final cy = panel.top + panel.height * .2;
    final cw = panel.width * .5, ch = panel.height * .1;
    if (rank == 13) {
      crown
        ..moveTo(cx - cw / 2, cy + ch)
        ..lineTo(cx - cw / 2, cy)
        ..lineTo(cx - cw / 4, cy + ch * .55)
        ..lineTo(cx, cy - ch * .25)
        ..lineTo(cx + cw / 4, cy + ch * .55)
        ..lineTo(cx + cw / 2, cy)
        ..lineTo(cx + cw / 2, cy + ch)
        ..close();
    } else if (rank == 12) {
      crown
        ..moveTo(cx - cw / 2, cy + ch)
        ..quadraticBezierTo(cx - cw / 2, cy - ch * .1, cx, cy - ch * .3)
        ..quadraticBezierTo(cx + cw / 2, cy - ch * .1, cx + cw / 2, cy + ch)
        ..close();
    } else {
      crown
        ..moveTo(cx - cw / 2, cy + ch)
        ..quadraticBezierTo(cx - cw * .4, cy, cx + cw * .1, cy - ch * .1)
        ..quadraticBezierTo(cx + cw * .55, cy - ch * .6, cx + cw / 2, cy + ch)
        ..close();
    }
    canvas.drawPath(crown, Paint()..color = _gold);
    canvas.drawPath(crown, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * .01
      ..color = const Color(0xFF8A6420));
    final tp = TextPainter(
      text: TextSpan(text: rankLabel(rank), style: TextStyle(fontFamily: 'Anton', fontSize: panel.height * .38, color: ink, height: 1)),
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, Offset(cx - tp.width / 2, panel.top + panel.height * .34));
    final s = panel.width * .32;
    canvas.drawPath(suitPath(suit, Rect.fromCenter(center: Offset(cx, panel.bottom - panel.height * .16), width: s, height: s)), Paint()..color = ink);
  }

  void _joker(Canvas canvas, Size size) {
    final w = size.width, h = size.height;
    final tp = TextPainter(
      text: TextSpan(
        text: 'J\nO\nK\nE\nR',
        style: TextStyle(fontFamily: 'Anton', fontSize: w * .15, color: _red, height: .95),
      ),
      textAlign: TextAlign.center,
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, Offset(w * .15 - tp.width / 2, w * .07));
    // a gold star burst
    final c = Offset(w * .58, h * .55);
    final star = Path();
    final outer = w * .3, inner = w * .13;
    for (var i = 0; i < 10; i++) {
      final a = -math.pi / 2 + i * math.pi / 5;
      final rad = i.isEven ? outer : inner;
      final p = c + Offset(math.cos(a) * rad, math.sin(a) * rad);
      if (i == 0) {
        star.moveTo(p.dx, p.dy);
      } else {
        star.lineTo(p.dx, p.dy);
      }
    }
    star.close();
    canvas.drawCircle(c, outer * 1.05, Paint()..color = const Color(0x22D4A64A));
    canvas.drawPath(
      star,
      Paint()..shader = const RadialGradient(colors: [Color(0xFFFFE9A8), Color(0xFFD4A64A), Color(0xFF9A6E1E)]).createShader(Rect.fromCircle(center: c, radius: outer)),
    );
    canvas.drawPath(star, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * .012
      ..color = _red);
  }

  @override
  bool shouldRepaint(_FacePainter old) => old.id != id || old.dim != dim || old.selected != selected;
}

class _BackPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height;
    final rr = RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(w * .09));
    canvas.drawRRect(rr, Paint()..color = const Color(0xFFFBF8F0));
    final inner = RRect.fromRectAndRadius(Rect.fromLTRB(w * .07, w * .07, w * .93, h - w * .07), Radius.circular(w * .05));
    canvas.drawRRect(
      inner,
      Paint()
        ..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFA3172A), Color(0xFF6D0D1B)]).createShader(inner.outerRect),
    );
    canvas.save();
    canvas.clipRRect(inner);
    final lat = Paint()
      ..color = const Color(0x40FFD9A0)
      ..strokeWidth = math.max(.6, w * .012);
    final step = w * .14;
    for (var d = -h; d < w + h; d += step) {
      canvas.drawLine(Offset(d, 0), Offset(d + h, h), lat);
      canvas.drawLine(Offset(d + h, 0), Offset(d, h), lat);
    }
    canvas.restore();
    canvas.drawRRect(inner, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = math.max(.8, w * .02)
      ..color = _gold);
    // centre medallion
    final c = Offset(w / 2, h / 2);
    canvas.drawOval(Rect.fromCenter(center: c, width: w * .46, height: w * .6), Paint()..color = const Color(0xFF6D0D1B));
    canvas.drawOval(Rect.fromCenter(center: c, width: w * .46, height: w * .6), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = math.max(.8, w * .02)
      ..color = _gold);
    final s = w * .2;
    canvas.drawPath(suitPath(0, Rect.fromCenter(center: c, width: s, height: s)), Paint()..color = _gold);
    canvas.drawRRect(rr.deflate(.4), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = .8
      ..color = const Color(0x33000000));
  }

  @override
  bool shouldRepaint(_BackPainter old) => false;
}
