import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/theme.dart';

/// The RivalX intro: a flare slash, the R lands, I-V-A-L slide out of it one by one,
/// then the X hits with sparks. Same timeline as assets/audio/intro.m4a and
/// site/intro/index.html (all in seconds).
class _T {
  static const r = 0.38, slide = 0.74, x = 1.45, sweep = 1.6, bar = 1.72, tag = 1.92;
  static const letters = [0.9, 1.02, 1.14, 1.26];
  static const total = 2.9;
}

class RivalXIntro extends StatefulWidget {
  const RivalXIntro({super.key, this.onDone, this.sound = true});
  final VoidCallback? onDone;
  final bool sound;
  @override
  State<RivalXIntro> createState() => _RivalXIntroState();
}

class _RivalXIntroState extends State<RivalXIntro> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 2900));
  final AudioPlayer _player = AudioPlayer();
  final List<Timer> _haptics = [];

  @override
  void initState() {
    super.initState();
    if (widget.sound) {
      unawaited(_player.play(AssetSource('audio/intro.m4a')).catchError((_) {}));
    }
    // light taps on the two impacts
    _haptics.add(Timer(const Duration(milliseconds: 380), HapticFeedback.mediumImpact));
    _haptics.add(Timer(const Duration(milliseconds: 1450), HapticFeedback.heavyImpact));
    _c.forward().whenComplete(() => widget.onDone?.call());
  }

  @override
  void dispose() {
    for (final t in _haptics) {
      t.cancel();
    }
    _c.dispose();
    unawaited(_player.dispose().catchError((_) {}));
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _c,
      builder: (_, __) => CustomPaint(painter: _IntroPainter(_c.value * _T.total), size: Size.infinite),
    );
  }
}

double _clamp(double v) => v < 0 ? 0 : (v > 1 ? 1 : v);
double _seg(double t, double a, double d) => _clamp((t - a) / d);
double _outCubic(double p) => 1 - math.pow(1 - p, 3).toDouble();
double _outExpo(double p) => p >= 1 ? 1 : 1 - math.pow(2, -10 * p).toDouble();
double _outBack(double p) {
  const c = 1.9;
  return (1 + (c + 1) * math.pow(p - 1, 3) + c * math.pow(p - 1, 2)).toDouble();
}

Color _a(Color c, double o) => c.withAlpha((_clamp(o) * c.alpha).round());

class _IntroPainter extends CustomPainter {
  _IntroPainter(this.t);
  final double t;

  static const _word = 'RIVALX';

  TextPainter _letter(String ch, double fs, Color color, {Paint? foreground}) {
    final style = foreground != null
        ? TextStyle(fontFamily: 'Anton', fontSize: fs, height: 1, foreground: foreground)
        : TextStyle(fontFamily: 'Anton', fontSize: fs, height: 1, color: color);
    return TextPainter(text: TextSpan(text: ch, style: style), textDirection: TextDirection.ltr)..layout();
  }

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height;
    final center = Offset(w / 2, h / 2);
    final fs = math.min(w * 0.30, h * 0.22);

    // measure the word
    final letters = [for (var i = 0; i < _word.length; i++) _letter(_word[i], fs, i == 5 ? RxColors.flare : RxColors.bone)];
    final gap = fs * 0.01;
    final total = letters.fold<double>(0, (s, p) => s + p.width) + gap * (letters.length - 1);
    final lh = letters.first.height;
    final left = (w - total) / 2;
    final top = h / 2 - lh / 2;
    final xs = <double>[];
    var x = left;
    for (final p in letters) {
      xs.add(x);
      x += p.width + gap;
    }

    // glow behind
    final hitR = t >= _T.r ? math.exp(-(t - _T.r) * 9) : 0.0;
    final hitX = t >= _T.x ? math.exp(-(t - _T.x) * 10) : 0.0;
    final glow = math.min(1.0, hitR * 0.9 + hitX + (t > _T.x ? 0.55 : (t > _T.r ? 0.3 : 0)));
    if (glow > 0) {
      final r = math.max(w, h) * 0.7;
      canvas.drawCircle(
        center,
        r,
        Paint()
          ..shader = ui.Gradient.radial(center, r, [_a(const Color(0x38FF4A1C), glow), const Color(0x00FF4A1C)], [0, 0.7]),
      );
    }

    // slash across the screen
    final sIn = _outExpo(_seg(t, 0, 0.32)), sOut = _seg(t, 0.36, 0.3);
    if (sIn > 0 && sOut < 1) {
      final len = math.max(w, h) * 1.6;
      canvas.save();
      canvas.translate(center.dx, center.dy);
      canvas.rotate(-28 * math.pi / 180);
      final a = Offset(-len / 2, 0), b = Offset(-len / 2 + len * sIn, 0);
      final shader = ui.Gradient.linear(Offset(-len / 2, 0), Offset(len / 2, 0),
          const [Color(0x00FF4A1C), RxColors.flare, Color(0xFFFFD2C2), RxColors.flare, Color(0x00FF4A1C)], const [0, 0.3, 0.5, 0.7, 1]);
      final o = 1 - sOut;
      canvas.drawLine(a, b, Paint()
        ..shader = shader
        ..strokeWidth = 10 * o + 1
        ..color = _a(Colors.white, 0.35 * o)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 8));
      canvas.drawLine(a, b, Paint()
        ..shader = shader
        ..strokeWidth = 3 * o + 0.5);
      canvas.restore();
    }

    // camera shake on impacts
    final amp = (hitR * 1.0 + hitX * 0.7) * fs * 0.05;
    canvas.save();
    canvas.translate(math.sin(t * 97) * amp, math.cos(t * 83) * amp);

    void blurred(double sigma, Rect bounds, void Function() draw) {
      if (sigma > 0.4) {
        canvas.saveLayer(bounds.inflate(sigma * 3), Paint()..imageFilter = ui.ImageFilter.blur(sigmaX: sigma, sigmaY: sigma));
        draw();
        canvas.restore();
      } else {
        draw();
      }
    }

    // R: lands in the middle, then slides to its place
    final rp = _seg(t, _T.r, 0.16);
    if (rp > 0) {
      final slide = _outCubic(_seg(t, _T.slide, 0.24));
      final rCenter = xs[0] + letters[0].width / 2;
      final dx = (w / 2 - rCenter) * (1 - slide);
      final scale = 1 + (1 - _outCubic(rp)) * 0.9;
      final c = Offset(rCenter + dx, top + lh / 2);
      canvas.save();
      canvas.translate(c.dx, c.dy);
      canvas.scale(scale);
      canvas.translate(-letters[0].width / 2, -lh / 2);
      blurred((1 - rp) * 7, Rect.fromLTWH(0, 0, letters[0].width, lh), () => letters[0].paint(canvas, Offset.zero));
      canvas.restore();
    }

    // I V A L: slide out from behind the R, one by one
    for (var i = 0; i < 4; i++) {
      final p = _outCubic(_seg(t, _T.letters[i], 0.18));
      if (p <= 0) continue;
      final li = letters[i + 1];
      final cell = Rect.fromLTWH(xs[i + 1], top - lh * 0.1, li.width + gap, lh * 1.2);
      canvas.save();
      canvas.clipRect(cell);
      final o = 0.35 + 0.65 * p;
      final faded = _letter(_word[i + 1], fs, _a(RxColors.bone, o));
      faded.paint(canvas, Offset(xs[i + 1] + (-1.1 + 1.1 * p) * li.width, top));
      canvas.restore();
    }

    // X: slams in, sparks fly
    final xp = _seg(t, _T.x, 0.2);
    final lx = letters[5];
    final xc = Offset(xs[5] + lx.width / 2, top + lh / 2);
    if (xp > 0) {
      final scale = 1 + (1 - _outBack(xp)) * 1.3;
      final rot = (1 - _outCubic(xp)) * -14 * math.pi / 180;
      final xl = _letter('X', fs, _a(RxColors.flare, math.min(1, xp * 3)));
      canvas.save();
      canvas.translate(xc.dx, xc.dy);
      canvas.rotate(rot);
      canvas.scale(scale);
      canvas.translate(-lx.width / 2, -lh / 2);
      blurred((1 - xp) * 4, Rect.fromLTWH(0, 0, lx.width, lh), () => xl.paint(canvas, Offset.zero));
      canvas.restore();
    }
    final sp = _seg(t, _T.x + 0.04, 0.5);
    if (sp > 0 && sp < 1) {
      final spark = Paint()
        ..color = _a(RxColors.flare, 1 - sp)
        ..strokeWidth = 3
        ..strokeCap = StrokeCap.round;
      for (var i = 0; i < 10; i++) {
        final ang = ((i / 10) * 360 + (i.isOdd ? 12 : -8)) * math.pi / 180;
        final d = _outCubic(sp) * lh * 0.75;
        final len = lh * (0.16 + (i % 3) * 0.05) * (1 - sp);
        final dir = Offset(math.sin(ang), -math.cos(ang));
        canvas.drawLine(xc + dir * d, xc + dir * (d + len), spark);
      }
    }

    // light sweep across the word
    final sw = _seg(t, _T.sweep, 0.55);
    if (sw > 0 && sw < 1) {
      final bandX = left - total * 0.3 + sw * total * 1.6;
      final shader = ui.Gradient.linear(Offset(bandX - fs * 0.5, 0), Offset(bandX + fs * 0.5, 0),
          const [Color(0x00FFFFFF), Color(0xEEFFFFFF), Color(0x00FFFFFF)], const [0, 0.5, 1]);
      for (var i = 0; i < 6; i++) {
        _letter(_word[i], fs, Colors.white, foreground: Paint()..shader = shader).paint(canvas, Offset(xs[i], top));
      }
    }

    // bar and tagline
    final bw = _outCubic(_seg(t, _T.bar, 0.4));
    if (bw > 0) {
      final barW = total * 0.38 * bw;
      canvas.drawRect(Rect.fromCenter(center: Offset(w / 2, top + lh + fs * 0.1 + 2), width: barW, height: 4), Paint()..color = RxColors.flare);
    }
    final tg = _outCubic(_seg(t, _T.tag, 0.45));
    if (tg > 0) {
      final tfs = fs * 0.113;
      final tp = TextPainter(
        text: TextSpan(
          text: 'THE ARENA IS YOURS',
          style: TextStyle(fontSize: tfs, fontWeight: FontWeight.w600, letterSpacing: tfs * (0.9 - 0.35 * tg), color: _a(RxColors.muted, tg), height: 1),
        ),
        textDirection: TextDirection.ltr,
      )..layout();
      tp.paint(canvas, Offset(w / 2 - tp.width / 2 + tfs * 0.25, top + lh + fs * 0.217));
    }
    canvas.restore();

    // flash on impacts
    final flash = (t >= _T.r ? math.exp(-(t - _T.r) * 16) * 0.22 : 0.0) + (t >= _T.x ? math.exp(-(t - _T.x) * 14) * 0.16 : 0.0);
    if (flash > 0.005) canvas.drawRect(Offset.zero & size, Paint()..color = _a(Colors.white, flash));
  }

  @override
  bool shouldRepaint(_IntroPainter old) => old.t != t;
}
