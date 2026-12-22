import 'package:flutter/material.dart';

import '../core/theme.dart';

/// Shared pieces of the free table games (roulette and blackjack): fun points only, never dinars.

const feltGreen = Color(0xFF0E5A2A);
const tableGold = Color(0xFFE9C43A);

/// A chip picture for 10, 100 or 500 (the art is printed with these values).
class CasinoChip extends StatelessWidget {
  const CasinoChip(this.value, {super.key, this.size = 44, this.selected = false});
  final int value;
  final double size;
  final bool selected;

  static String asset(int v) => v >= 500 ? 'assets/casino/chip_cyan.png' : (v >= 100 ? 'assets/casino/chip_black.png' : 'assets/casino/chip_blue.png');

  @override
  Widget build(BuildContext context) {
    return AnimatedContainer(
      duration: const Duration(milliseconds: 160),
      width: size,
      height: size,
      transform: Matrix4.translationValues(0, selected ? -6 : 0, 0),
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        boxShadow: [
          BoxShadow(color: selected ? tableGold.withValues(alpha: .8) : const Color(0x88000000), blurRadius: selected ? 14 : 6, offset: const Offset(0, 3)),
        ],
      ),
      child: Image.asset(asset(value), filterQuality: FilterQuality.medium),
    );
  }
}

/// A stack of chips for an amount (500s, 100s, 10s), with the amount under it.
class ChipStack extends StatelessWidget {
  const ChipStack(this.amount, {super.key, this.size = 30, this.showAmount = true});
  final int amount;
  final double size;
  final bool showAmount;
  @override
  Widget build(BuildContext context) {
    final chips = <int>[];
    var left = amount;
    for (final v in const [500, 100, 10]) {
      while (left >= v && chips.length < 6) {
        chips.add(v);
        left -= v;
      }
    }
    if (chips.isEmpty && amount > 0) chips.add(10);
    return Column(mainAxisSize: MainAxisSize.min, children: [
      SizedBox(
        width: size,
        height: size + (chips.length - 1) * 4.0,
        child: Stack(children: [
          for (var i = 0; i < chips.length; i++) Positioned(bottom: i * 4.0, left: 0, child: CasinoChip(chips[i], size: size)),
        ]),
      ),
      if (showAmount)
        Container(
          margin: const EdgeInsets.only(top: 2),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
          decoration: BoxDecoration(color: const Color(0xAA000000), borderRadius: BorderRadius.circular(8)),
          child: Text('$amount', style: RxText.mono(11, color: tableGold)),
        ),
    ]);
  }
}

/// A playing card: 'AS', '10H', 'KD' … or '??' for one lying face down.
class PlayingCard extends StatelessWidget {
  const PlayingCard(this.code, {super.key, this.width = 54});
  final String code;
  final double width;
  @override
  Widget build(BuildContext context) {
    final h = width * 1.46;
    final r = BorderRadius.circular(width * .08);
    return Container(
      width: width,
      height: h,
      decoration: BoxDecoration(borderRadius: r, boxShadow: const [BoxShadow(color: Color(0x77000000), blurRadius: 6, offset: Offset(1, 3))]),
      child: ClipRRect(
        borderRadius: r,
        child: code == '??' ? const _CardBack() : Image.asset('assets/cards/$code.png', fit: BoxFit.fill, filterQuality: FilterQuality.medium),
      ),
    );
  }
}

class _CardBack extends StatelessWidget {
  const _CardBack();
  @override
  Widget build(BuildContext context) {
    return Container(
      color: Colors.white,
      padding: const EdgeInsets.all(3),
      child: CustomPaint(painter: _BackPainter()),
    );
  }
}

class _BackPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final r = RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(3));
    canvas.drawRRect(r, Paint()..color = const Color(0xFFB0142B));
    canvas.save();
    canvas.clipRRect(r);
    final line = Paint()
      ..color = const Color(0x55FFFFFF)
      ..strokeWidth = 1;
    for (double x = -size.height; x < size.width + size.height; x += 6) {
      canvas.drawLine(Offset(x, 0), Offset(x + size.height, size.height), line);
      canvas.drawLine(Offset(x + size.height, 0), Offset(x, size.height), line);
    }
    canvas.restore();
    canvas.drawRRect(r.deflate(2), Paint()
      ..style = PaintingStyle.stroke
      ..color = Colors.white
      ..strokeWidth = 1.2);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

/// The fun points pill shown at the top of the free table games.
class FunPoints extends StatelessWidget {
  const FunPoints(this.points, {super.key, required this.isAr});
  final int points;
  final bool isAr;
  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(color: const Color(0xAA000000), borderRadius: BorderRadius.circular(999), border: Border.all(color: tableGold.withValues(alpha: .5))),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Text(isAr ? 'نقاطك' : 'Points', style: RxText.body(12, color: RxColors.muted)),
        const SizedBox(width: 8),
        Text('$points', style: RxText.mono(15, color: tableGold)),
      ]),
    );
  }
}
