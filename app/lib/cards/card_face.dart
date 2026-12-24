import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../widgets/baked.dart';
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
    return SizedBox(
      width: width,
      height: width * 1.4,
      child: BakedPaint(
        id: ('card', faceDown ? -1 : id, dim && !faceDown, selected, glow?.toARGB32()),
        painter: _CardPainter(faceDown ? _BackPainter() : _FacePainter(id, dim, selected), selected, glow),
        padOf: (w) => w * .7,
      ),
    );
  }
}

/// A card straight onto a canvas (the moving hand), from the same kept pictures. A negative id
/// shows its back.
void paintCard(Canvas canvas, int id, Rect r, double dpr, {double alpha = 1}) {
  final p = _CardPainter(id < 0 ? _BackPainter() : _FacePainter(id, false, false), false, null);
  Baked.draw(canvas, ('card', id < 0 ? -1 : id, false, false, null), r.size, dpr, p.paint, pad: r.width * .3, into: r, alpha: alpha);
}

/// The card with its shadow and the light around it.
class _CardPainter extends CustomPainter {
  _CardPainter(this.face, this.selected, this.glow);
  final CustomPainter face;
  final bool selected;
  final Color? glow;

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final card = RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(w * .09));
    for (final s in [
      BoxShadow(color: const Color(0x73000000), blurRadius: w * .12, offset: Offset(0, w * .05)),
      if (selected) BoxShadow(color: _gold.withAlpha(200), blurRadius: w * .22, spreadRadius: 1),
      if (glow != null) BoxShadow(color: glow!, blurRadius: w * .3, spreadRadius: 1),
    ]) {
      canvas.drawRRect(card.shift(s.offset).inflate(s.spreadRadius), s.toPaint());
    }
    face.paint(canvas, size);
  }

  @override
  bool shouldRepaint(_CardPainter old) => true;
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
      // big, readable index (it stays visible when cards overlap) and a large suit
      final suit = cdSuit(id), rank = cdRank(id);
      final ink = cardInk(id);
      final label = rankLabel(rank);
      final tp = TextPainter(
        text: TextSpan(text: label, style: TextStyle(fontFamily: 'Anton', fontSize: w * (label == '10' ? .34 : .38), color: ink, height: 1, letterSpacing: label == '10' ? -1.5 : 0)),
        textDirection: TextDirection.ltr,
      )..layout();
      final cx = w * .2;
      tp.paint(canvas, Offset(math.max(w * .05, cx - tp.width / 2), w * .06));
      final s1 = w * .22;
      canvas.drawPath(suitPath(suit, Rect.fromCenter(center: Offset(cx, w * .06 + tp.height + s1 * .62), width: s1, height: s1)), Paint()..color = ink);
      final big = w * .5;
      final bc = Offset(w * .66, h * .7);
      if (rank >= 11) {
        // court cards: a small gold crown over the big suit
        final cw = big * .62, chh = big * .26, cy = bc.dy - big * .78;
        final crown = Path()
          ..moveTo(bc.dx - cw / 2, cy + chh)
          ..lineTo(bc.dx - cw / 2, cy)
          ..lineTo(bc.dx - cw / 4, cy + chh * .55)
          ..lineTo(bc.dx, cy - chh * .2)
          ..lineTo(bc.dx + cw / 4, cy + chh * .55)
          ..lineTo(bc.dx + cw / 2, cy)
          ..lineTo(bc.dx + cw / 2, cy + chh)
          ..close();
        canvas.drawPath(crown, Paint()..color = _gold);
      }
      canvas.drawPath(suitPath(suit, Rect.fromCenter(center: bc, width: big, height: big)), Paint()..color = ink);
    }
    if (dim) canvas.drawRRect(rr, Paint()..color = const Color(0x8C000000));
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
