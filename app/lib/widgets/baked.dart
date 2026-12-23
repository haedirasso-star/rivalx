import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

/// Pictures drawn once and kept. A felt with thousands of fibres or a card with its shadow costs
/// a phone the same work on every single frame; as a kept picture it costs one copy.
class Baked {
  Baked._();

  static final Map<Object, ui.Image> _kept = {}; // oldest use first
  static int _bytes = 0;
  static const _room = 72 << 20;

  /// Draws [paint] (made for [size], reaching [pad] around it) with [canvas]'s origin at the
  /// picture's own corner. [key] names everything that changes how it looks.
  static void draw(Canvas canvas, Object key, Size size, double dpr, void Function(Canvas canvas, Size size) paint, {double pad = 0, Rect? into, double alpha = 1}) {
    final w = ((size.width + pad * 2) * dpr).ceil(), h = ((size.height + pad * 2) * dpr).ceil();
    if (w <= 0 || h <= 0) return;
    final k = (key, w, h);
    var img = _kept.remove(k);
    if (img == null) {
      final rec = ui.PictureRecorder();
      final c = Canvas(rec)
        ..scale(dpr)
        ..translate(pad, pad);
      paint(c, size);
      final pic = rec.endRecording();
      img = pic.toImageSync(w, h);
      pic.dispose();
      _bytes += w * h * 4;
      while (_bytes > _room && _kept.isNotEmpty) {
        final old = _kept.remove(_kept.keys.first)!;
        _bytes -= old.width * old.height * 4;
        old.dispose();
      }
    }
    _kept[k] = img; // now the latest used
    final to = into ?? (Offset.zero & size);
    final kx = to.width / size.width, ky = to.height / size.height;
    canvas.drawImageRect(
      img,
      Rect.fromLTWH(0, 0, (size.width + pad * 2) * dpr, (size.height + pad * 2) * dpr),
      Rect.fromLTRB(to.left - pad * kx, to.top - pad * ky, to.right + pad * kx, to.bottom + pad * ky),
      Paint()
        ..filterQuality = FilterQuality.medium
        ..color = Color.fromRGBO(0, 0, 0, alpha),
    );
  }
}

/// A [CustomPaint] whose picture is baked. [small] true: small pieces that change size while they
/// move are baked at a few sizes only and stretched the last bit.
class BakedPaint extends StatelessWidget {
  const BakedPaint({super.key, required this.id, required this.painter, this.padOf, this.sharp = 3, this.small = false});
  final Object id;
  final CustomPainter painter;
  final double Function(double shortSide)? padOf; // how far shadows reach outside
  final double sharp; // the most pixels per point worth keeping
  final bool small;

  @override
  Widget build(BuildContext context) => CustomPaint(
        painter: _BakedPainter(id, painter, padOf, math.min(MediaQuery.devicePixelRatioOf(context), sharp), small),
      );
}

class _BakedPainter extends CustomPainter {
  _BakedPainter(this.id, this.painter, this.padOf, this.dpr, this.small);
  final Object id;
  final CustomPainter painter;
  final double Function(double)? padOf;
  final double dpr;
  final bool small;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    var at = size;
    if (small) {
      final short = size.shortestSide;
      at = size * ((short / 6).ceil() * 6 / short);
      // every piece of one kind shares one picture: no last-digit differences
      at = Size(at.width.roundToDouble(), at.height.roundToDouble());
    }
    Baked.draw(canvas, id, at, dpr, painter.paint, pad: padOf?.call(at.shortestSide) ?? 0, into: Offset.zero & size);
  }

  @override
  bool shouldRepaint(_BakedPainter o) => o.id != id || o.dpr != dpr;
}
