import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../widgets/game_audio.dart';
import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/sfx.dart';
import '../tawla/board.dart' show DieFace;
import '../widgets/common.dart';
import '../widgets/dice3d.dart';
import 'engine.dart';

Future<void> openDiscsPractice(BuildContext context, {required int level, required int need}) async {
  final app = AppScope.read(context);
  await Navigator.of(context).push(MaterialPageRoute<void>(
    builder: (_) => DiscsScreen(need: need, myName: app.username, myAvatar: app.avatar, botName: const ['Rookie Bot', 'Pro Bot', 'Master Bot'][level.clamp(0, 2)]),
  ));
}

/// Where everything sits on the long table (portrait: the opponent at the top, me at the
/// bottom). The three discs ride in a channel along the left; each player's dice cup stands on
/// the right of their end.
class _TableGeom {
  _TableGeom(Size s)
      : w = s.width,
        h = s.height {
    frame = w * 0.06;
    surface = Rect.fromLTRB(frame, frame, w - frame, h - frame);
    channel = Rect.fromLTWH(surface.left + w * 0.035, surface.top + h * 0.06, w * 0.17, surface.height - h * 0.12);
    disc = channel.width * 0.78;
    play = Rect.fromLTRB(channel.right + w * 0.03, surface.top + w * 0.02, surface.right - w * 0.02, surface.bottom - w * 0.02);
  }
  final double w, h;
  late final double frame, disc;
  late final Rect surface, channel, play;

  /// A disc's place: in the middle of the channel, or at the owner's end.
  Offset discAt(int owner, int i, int n) {
    final cx = channel.center.dx;
    final step = disc * 1.08;
    if (owner == -1) return Offset(cx, channel.center.dy + (i - (n - 1) / 2) * step);
    if (owner == 0) return Offset(cx, channel.bottom - disc * 0.62 - i * step);
    return Offset(cx, channel.top + disc * 0.62 + i * step);
  }

  Offset cup(bool mine) => mine ? Offset(play.right - w * 0.13, play.bottom - w * 0.16) : Offset(play.right - w * 0.13, play.top + w * 0.16);
}

/// Marboot against the computer.
class DiscsScreen extends StatefulWidget {
  const DiscsScreen({super.key, required this.need, required this.myName, required this.myAvatar, required this.botName});
  final int need;
  final String myName, myAvatar, botName;
  @override
  State<DiscsScreen> createState() => _DiscsScreenState();
}

class _DiscsScreenState extends State<DiscsScreen> with TickerProviderStateMixin {
  final _sfx = DominoSfx();
  final _rnd = math.Random();
  late DiscsEngine _e;
  List<int> _shown = [-1, -1, -1]; // what the table shows (moves once the dice have settled)
  DiceThrowPlan? _plan;
  Size _size = const Size(300, 500);
  bool _busy = false;
  int _shaker = -1; // whose cup is shaking (-1 none)
  int _tipped = -1; // whose cup is tipped over (the dice just left it)
  String? _result;
  int _resultSeat = 0;
  Color _resultColor = RxColors.bone;
  Timer? _botTimer;
  late final AnimationController _shake = AnimationController(vsync: this, duration: const Duration(milliseconds: 1400));
  late final AnimationController _idle = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600))..repeat(reverse: true);

  @override
  void initState() {
    super.initState();
    _e = DiscsEngine(widget.need, _rnd);
    _scheduleBot();
  }

  @override
  void dispose() {
    _botTimer?.cancel();
    _shake.dispose();
    _idle.dispose();
    _sfx.dispose();
    super.dispose();
  }

  void _restart() {
    setState(() {
      _e = DiscsEngine(widget.need, _rnd);
      _shown = [-1, -1, -1];
      _result = null;
      _plan = null;
      _tipped = -1;
    });
    _scheduleBot();
  }

  void _scheduleBot() {
    _botTimer?.cancel();
    if (_e.phase == 'roll' && _e.turn == 1) {
      _botTimer = Timer(Duration(milliseconds: 800 + _rnd.nextInt(600)), () => _throw(1));
    }
  }

  /// Shake the cup, tip it, and the dice roll across the table.
  Future<void> _throw(int p) async {
    if (_busy || _e.phase != 'roll' || _e.turn != p) return;
    _busy = true;
    setState(() {
      _result = null;
      _plan = null;
      _tipped = -1;
      _shaker = p;
    });
    if (p == 0) HapticFeedback.mediumImpact();
    _sfx.play('tw_cup');
    await _shake.forward(from: 0);
    if (!mounted) return;
    _e.roll(p);
    final g = _TableGeom(_size);
    final cup = g.cup(p == 0);
    final aim = Offset(g.play.center.dx - g.w * 0.04, p == 0 ? g.play.top + g.play.height * 0.58 : g.play.top + g.play.height * 0.42);
    final plan = DiceThrowPlan.simulate(
      area: g.play,
      from: p == 0 ? AxisDirection.down : AxisDirection.up,
      values: List.of(_e.dice),
      size: g.w * 0.095,
      seed: _rnd.nextInt(1 << 30),
      start: cup + Offset(-g.w * 0.06, p == 0 ? -g.w * 0.05 : g.w * 0.05),
      aim: aim,
    );
    setState(() {
      _shaker = -1;
      _tipped = p;
      _plan = plan;
    });
    await Future.delayed(Duration(milliseconds: (plan.length / 120 * 1000).round() + 120));
    if (!mounted) return;
    // the result, written above the player who threw
    final s = context.s;
    final gain = _e.lastGain;
    setState(() {
      _tipped = -1;
      _resultSeat = p;
      if (gain == 0) {
        _result = s.t('ds_nothing');
        _resultColor = const Color(0xE6FFFFFF);
      } else {
        _result = '${gain > 0 ? s.t('mb_plus') : s.t('mb_minus')} ${gain.abs()}';
        _resultColor = gain > 0 ? const Color(0xFF4ADE80) : const Color(0xFFFF6B5A);
      }
    });
    if (gain != 0) HapticFeedback.lightImpact();
    await Future.delayed(const Duration(milliseconds: 650));
    if (!mounted) return;
    if (_e.moved.isNotEmpty) {
      setState(() => _shown = List.of(_e.owner));
      _sfx.play('tw_move');
      await Future.delayed(const Duration(milliseconds: 800));
      if (!mounted) return;
    }
    if (_e.phase == 'round_over' || _e.phase == 'match_over') {
      _sfx.play(_e.roundWinner == 0 ? 'win' : 'lose');
      HapticFeedback.heavyImpact();
    }
    _busy = false;
    setState(() {});
    _scheduleBot();
  }

  void _nextRound() {
    _e.nextRound();
    _sfx.play('tw_off');
    setState(() {
      _shown = [-1, -1, -1];
      _result = null;
      _plan = null;
    });
    _scheduleBot();
  }

  void _rules() {
    final s = context.s;
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: RxColors.surface,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(s.t('ds_rules_title'), style: RxText.display(20)),
            const SizedBox(height: 10),
            const _RuleRow(pairs: [[6, 6], [5, 5], [3, 3]], text: '+2', color: Color(0xFF4ADE80)),
            const _RuleRow(pairs: [[5, 6]], text: '+1', color: Color(0xFF4ADE80)),
            const _RuleRow(pairs: [[1, 1], [2, 2], [4, 4]], text: '−2', color: Color(0xFFFF6B5A)),
            const _RuleRow(pairs: [[1, 2]], text: '−1', color: Color(0xFFFF6B5A)),
            const SizedBox(height: 8),
            Text(s.t('ds_rule_win'), style: RxText.body(14, weight: FontWeight.w700)),
          ]),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final myTurn = _e.phase == 'roll' && _e.turn == 0 && !_busy;
    return Scaffold(
      backgroundColor: const Color(0xFF0B0806),
      body: Stack(children: [
        // a warm lamp over the table in a dark room
        const Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(gradient: RadialGradient(center: Alignment(0, -0.05), radius: 0.9, colors: [Color(0xFF3A2614), Color(0xFF120B06), Color(0xFF060403)])),
          ),
        ),
        SafeArea(
          child: Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 2, 12, 0),
              child: Row(children: [
                IconButton(onPressed: () => Navigator.of(context).pop(), icon: const BackButtonIcon(), color: RxColors.bone),
                Text(s.t('game_discs3'), style: RxText.display(20)),
                const Spacer(),
                const GameAudioBar(),
                const SizedBox(width: 8),
                if (widget.need > 1)
                  Directionality(textDirection: TextDirection.ltr, child: Text('${_e.wins[0]} - ${_e.wins[1]}', style: RxText.score(16))),
                const SizedBox(width: 10),
                GestureDetector(
                  onTap: _rules,
                  child: Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(color: const Color(0x26FFFFFF), borderRadius: BorderRadius.circular(10), border: Border.all(color: const Color(0x33FFFFFF))),
                    child: const Icon(Icons.info_outline_rounded, size: 19, color: RxColors.bone),
                  ),
                ),
              ]),
            ),
            _Player(name: widget.botName, avatar: 'robot', discs: _shown.where((o) => o == 1).length, active: _e.phase == 'roll' && _e.turn == 1 || _shaker == 1),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                child: LayoutBuilder(builder: (context, box) {
                  // a long table: about 1 : 1.7
                  var w = box.maxWidth, h = box.maxHeight;
                  if (h / w > 1.75) h = w * 1.75;
                  if (h / w < 1.35) w = h / 1.35;
                  _size = Size(w, h);
                  return Center(child: SizedBox(width: w, height: h, child: _table(myTurn)));
                }),
              ),
            ),
            _Player(name: widget.myName, avatar: widget.myAvatar, discs: _shown.where((o) => o == 0).length, active: myTurn || _shaker == 0, me: true),
            const SizedBox(height: 8),
          ]),
        ),
        if (!_busy && _e.phase == 'round_over')
          Positioned.fill(child: _Overlay(won: _e.roundWinner == 0, title: _e.roundWinner == 0 ? s.t('cd_round_won') : s.t('cd_round_lost'), wins: _e.wins, button: s.t('cd_next_round'), onTap: _nextRound)),
        if (!_busy && _e.phase == 'match_over')
          Positioned.fill(
            child: _Overlay(
              won: _e.winner == 0,
              title: _e.winner == 0 ? s.t('dom_you_win') : s.t('dom_you_lose'),
              wins: widget.need > 1 ? _e.wins : null,
              button: s.t('dom_play_again'),
              onTap: _restart,
              onBack: () => Navigator.of(context).pop(),
            ),
          ),
      ]),
    );
  }

  Widget _table(bool myTurn) {
    final g = _TableGeom(_size);
    final children = <Widget>[Positioned.fill(child: RepaintBoundary(child: CustomPaint(painter: _TablePainter(g))))];
    // the three discs in their channel
    for (var d = 0; d < 3; d++) {
      final o = _shown[d];
      final same = [for (var k = 0; k < 3; k++) if (_shown[k] == o) k];
      final c = g.discAt(o, same.indexOf(d), same.length);
      children.add(AnimatedPositioned(
        key: ValueKey('disc$d'),
        duration: const Duration(milliseconds: 750),
        curve: Curves.easeInOutCubic,
        left: c.dx - g.disc / 2,
        top: c.dy - g.disc / 2,
        child: _Disc(size: g.disc),
      ));
    }
    // the dice on the table
    if (_plan != null) {
      children.add(Positioned.fill(
        child: DiceThrowView(
          plan: _plan!,
          camera: g.h * 3,
          onImpact: () {
            _sfx.play('tw_clack', volume: 0.9);
            HapticFeedback.selectionClick();
          },
        ),
      ));
    }
    // the two dice cups
    for (final mine in [false, true]) {
      final seat = mine ? 0 : 1;
      final c = g.cup(mine);
      final cw = g.w * 0.2;
      children.add(Positioned(
        left: c.dx - cw / 2,
        top: c.dy - cw * 0.65,
        child: GestureDetector(
          key: mine ? const ValueKey('my_cup') : null,
          onTap: mine && myTurn ? () => _throw(0) : null,
          child: AnimatedBuilder(
            animation: Listenable.merge([_shake, _idle]),
            builder: (_, __) {
              final shaking = _shaker == seat && _shake.isAnimating;
              final t = _shake.value;
              final wob = shaking ? math.sin(t * math.pi * 2 * 11) * 0.32 * (0.6 + 0.4 * math.sin(t * math.pi)) : 0.0;
              final hop = shaking ? -math.sin(t * math.pi * 2 * 11).abs() * cw * 0.08 : 0.0;
              final tip = _tipped == seat ? (mine ? -1.25 : 1.25) : 0.0;
              final glow = mine && myTurn ? 0.35 + _idle.value * 0.65 : 0.0;
              return Transform.translate(
                offset: Offset(0, hop),
                child: Transform.rotate(
                  angle: wob + tip,
                  alignment: Alignment.bottomCenter,
                  child: SizedBox(
                    width: cw,
                    height: cw * 1.3,
                    child: CustomPaint(painter: _CupPainter(glow: glow, flip: !mine)),
                  ),
                ),
              );
            },
          ),
        ),
      ));
    }
    // the result, over the side of the player who threw
    if (_result != null) {
      final top = _resultSeat == 0 ? g.play.top + g.play.height * 0.62 : g.play.top + g.play.height * 0.24;
      children.add(Positioned(
        left: g.play.left,
        right: g.w - g.play.right,
        top: top,
        child: Center(
          child: TweenAnimationBuilder<double>(
            key: ValueKey('$_result$_resultSeat${_e.moves}'),
            tween: Tween(begin: 0, end: 1),
            duration: const Duration(milliseconds: 420),
            curve: Curves.easeOutBack,
            builder: (_, t, ch) => Opacity(opacity: t.clamp(0.0, 1.0), child: Transform.translate(offset: Offset(0, (1 - t) * 18), child: Transform.scale(scale: 0.7 + 0.3 * t, child: ch))),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
              decoration: BoxDecoration(
                color: const Color(0xCC0E0905),
                borderRadius: BorderRadius.circular(22),
                border: Border.all(color: _resultColor.withAlpha(170), width: 1.4),
                boxShadow: [BoxShadow(color: _resultColor.withAlpha(70), blurRadius: 18)],
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Text(_resultSeat == 0 ? context.s.t('ds_you') : widget.botName, style: RxText.body(14, color: const Color(0xCCFFFFFF), weight: FontWeight.w800)),
                const SizedBox(width: 8),
                Text(_result!, style: RxText.display(22, color: _resultColor)),
              ]),
            ),
          ),
        ),
      ));
    }
    return Stack(clipBehavior: Clip.none, children: children);
  }
}

/// The long wooden table: a walnut case with a mother-of-pearl inlay band, a lighter playing
/// surface with lengthwise grain, a carved channel for the discs on the left, and a star
/// inlaid in the middle.
class _TablePainter extends CustomPainter {
  _TablePainter(this.g);
  final _TableGeom g;

  @override
  void paint(Canvas canvas, Size size) {
    final w = g.w, h = g.h;
    final outer = RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(w * 0.05));
    canvas.drawRRect(outer.shift(Offset(0, w * 0.025)), Paint()
      ..color = const Color(0xCC000000)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, w * 0.04));
    canvas.drawRRect(
      outer,
      Paint()..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF6B3A1E), Color(0xFF4A2410), Color(0xFF2E1508)]).createShader(Offset.zero & size),
    );
    _grain(canvas, Offset.zero & size, 90, 2, 30);
    canvas.drawRRect(outer.deflate(1), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.2
      ..color = const Color(0x55FFC890));
    // inlay band: small diamonds of mother-of-pearl and pale wood
    final band = RRect.fromRectAndRadius(Rect.fromLTRB(g.frame * 0.28, g.frame * 0.28, w - g.frame * 0.28, h - g.frame * 0.28), Radius.circular(w * 0.035));
    final bw = g.frame * 0.38;
    canvas.drawRRect(band, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = bw
      ..color = const Color(0xFF2A1408));
    final dm = bw * 0.62;
    void diamonds(Offset a, Offset b) {
      final len = (b - a).distance;
      final n = (len / (dm * 1.7)).floor();
      if (n <= 0) return;
      final u = (b - a) / len;
      final nrm = Offset(-u.dy, u.dx);
      for (var i = 0; i < n; i++) {
        final c = a + u * (dm * 0.85 + i * len / n);
        final path = Path()
          ..moveTo((c + u * dm * 0.7).dx, (c + u * dm * 0.7).dy)
          ..lineTo((c + nrm * dm * 0.42).dx, (c + nrm * dm * 0.42).dy)
          ..lineTo((c - u * dm * 0.7).dx, (c - u * dm * 0.7).dy)
          ..lineTo((c - nrm * dm * 0.42).dx, (c - nrm * dm * 0.42).dy)
          ..close();
        canvas.drawPath(path, Paint()..color = i.isEven ? const Color(0xFFEDE4D3) : const Color(0xFFC9A46A));
      }
    }

    final r = band.outerRect;
    final cr = w * 0.05;
    diamonds(Offset(r.left + cr, r.top), Offset(r.right - cr, r.top));
    diamonds(Offset(r.left + cr, r.bottom), Offset(r.right - cr, r.bottom));
    diamonds(Offset(r.left, r.top + cr), Offset(r.left, r.bottom - cr));
    diamonds(Offset(r.right, r.top + cr), Offset(r.right, r.bottom - cr));
    // the playing surface
    final surf = RRect.fromRectAndRadius(g.surface, Radius.circular(w * 0.025));
    canvas.drawRRect(
      surf,
      Paint()..shader = const RadialGradient(center: Alignment(0, -0.05), radius: 0.85, colors: [Color(0xFFA86A3A), Color(0xFF8A5229), Color(0xFF5E3417)]).createShader(g.surface),
    );
    canvas.save();
    canvas.clipRRect(surf);
    _grain(canvas, g.surface, 70, 9, 36);
    for (var k = 1; k < 4; k++) {
      final x = g.surface.left + g.surface.width * k / 4;
      canvas.drawLine(Offset(x, g.surface.top), Offset(x, g.surface.bottom), Paint()
        ..strokeWidth = 1
        ..color = const Color(0x33240E02));
    }
    canvas.drawRRect(surf.inflate(w * 0.03), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.06
      ..color = const Color(0x88000000)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, w * 0.03));
    canvas.restore();
    // the middle line and an inlaid eight-pointed star
    final midY = g.surface.center.dy;
    canvas.drawLine(Offset(g.play.left, midY), Offset(g.surface.right - w * 0.03, midY), Paint()
      ..strokeWidth = w * 0.006
      ..color = const Color(0x66EDE4D3));
    final sc = Offset(g.play.center.dx, midY);
    for (final rot in [0.0, math.pi / 4]) {
      final sq = Path();
      for (var k = 0; k < 4; k++) {
        final a = rot + k * math.pi / 2;
        final p = sc + Offset(math.cos(a), math.sin(a)) * w * 0.055;
        if (k == 0) {
          sq.moveTo(p.dx, p.dy);
        } else {
          sq.lineTo(p.dx, p.dy);
        }
      }
      sq.close();
      canvas.drawPath(sq, Paint()..color = const Color(0xFFE9DFCB));
      canvas.drawPath(sq, Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1
        ..color = const Color(0xFF6B4320));
    }
    canvas.drawCircle(sc, w * 0.022, Paint()..color = const Color(0xFF7A4A22));
    // the disc channel, carved into the wood
    final ch = RRect.fromRectAndRadius(g.channel, Radius.circular(g.channel.width / 2));
    canvas.drawRRect(ch, Paint()..shader = const LinearGradient(colors: [Color(0xFF3A1D0B), Color(0xFF55301A), Color(0xFF3A1D0B)]).createShader(g.channel));
    canvas.save();
    canvas.clipRRect(ch);
    canvas.drawRRect(ch.inflate(6), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 14
      ..color = const Color(0xAA000000)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 6));
    canvas.restore();
    canvas.drawRRect(ch, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.2
      ..color = const Color(0x55E9C58A));
    // brass marks where each side of the channel begins
    for (final y in [g.channel.top + g.channel.height * 0.33, g.channel.top + g.channel.height * 0.67]) {
      final rr = Rect.fromCenter(center: Offset(g.channel.center.dx, y), width: g.channel.width * 0.9, height: w * 0.012);
      canvas.drawRRect(RRect.fromRectAndRadius(rr, const Radius.circular(2)), Paint()..shader = const LinearGradient(colors: [Color(0xFF9A6E1E), Color(0xFFFFE4A0), Color(0xFF9A6E1E)]).createShader(rr));
    }
    // brass corners
    final cs = g.frame * 1.5;
    final cap = Paint()..shader = const LinearGradient(colors: [Color(0xFFFFE6A3), Color(0xFFB8862C)]).createShader(Offset.zero & size);
    for (final p in [Offset.zero, Offset(w - cs, 0), Offset(0, h - cs), Offset(w - cs, h - cs)]) {
      canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(p.dx, p.dy, cs, cs), Radius.circular(cs * 0.35)), cap);
    }
  }

  void _grain(Canvas canvas, Rect r, int lines, int seed, int alpha) {
    final rnd = math.Random(seed);
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.8;
    for (var i = 0; i < lines; i++) {
      paint.color = Color.fromARGB((alpha * (0.5 + rnd.nextDouble())).round().clamp(0, 255), 40, 16, 4);
      final x0 = r.left + rnd.nextDouble() * r.width;
      final amp = 1.5 + rnd.nextDouble() * 4;
      final path = Path()..moveTo(x0, r.top);
      for (var y = r.top; y <= r.bottom; y += 12) {
        path.lineTo(x0 + math.sin(y / (28 + i % 6 * 8) + i) * amp, y);
      }
      canvas.drawPath(path, paint);
    }
  }

  @override
  bool shouldRepaint(_TablePainter old) => old.g.w != g.w || old.g.h != g.h;
}

/// A translucent plastic dice cup, seen from above and a little in front.
class _CupPainter extends CustomPainter {
  _CupPainter({required this.glow, required this.flip});
  final double glow;
  final bool flip;
  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width, h = size.height;
    if (flip) {
      canvas.translate(0, h);
      canvas.scale(1, -1);
    }
    final topY = h * 0.18, botY = h * 0.94;
    final topW = w * 0.98, botW = w * 0.74;
    final body = Path()
      ..moveTo((w - topW) / 2, topY)
      ..lineTo((w + topW) / 2, topY)
      ..lineTo((w + botW) / 2, botY)
      ..quadraticBezierTo(w / 2, botY + h * 0.07, (w - botW) / 2, botY)
      ..close();
    canvas.drawOval(Rect.fromCenter(center: Offset(w * 0.56, botY + h * 0.03), width: botW * 1.2, height: h * 0.14), Paint()
      ..color = const Color(0x88000000)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 6));
    if (glow > 0) {
      canvas.drawPath(body, Paint()
        ..color = RxColors.gold.withAlpha((glow * 150).round())
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 12));
    }
    canvas.drawPath(
      body,
      Paint()..shader = const LinearGradient(colors: [Color(0xE6A3121E), Color(0xF2D8323E), Color(0xE6A3121E), Color(0xF27E0B15)], stops: [0, 0.35, 0.7, 1]).createShader(Offset.zero & size),
    );
    for (var k = 1; k < 6; k++) {
      final t = k / 6;
      final x1 = (w - topW) / 2 + topW * t, x2 = (w - botW) / 2 + botW * t;
      canvas.drawLine(Offset(x1, topY + h * 0.06), Offset(x2, botY - h * 0.03), Paint()
        ..strokeWidth = 1
        ..color = const Color(0x33FFFFFF));
    }
    canvas.drawPath(
      Path()
        ..moveTo((w - topW) / 2 + topW * 0.16, topY + h * 0.05)
        ..lineTo((w - topW) / 2 + topW * 0.26, topY + h * 0.05)
        ..lineTo((w - botW) / 2 + botW * 0.26, botY - h * 0.06)
        ..lineTo((w - botW) / 2 + botW * 0.18, botY - h * 0.06)
        ..close(),
      Paint()..color = const Color(0x55FFFFFF),
    );
    final mouth = Rect.fromCenter(center: Offset(w / 2, topY), width: topW, height: h * 0.2);
    canvas.drawOval(mouth, Paint()..shader = const RadialGradient(colors: [Color(0xFF2A0306), Color(0xFF5A0A12)]).createShader(mouth));
    canvas.drawOval(mouth, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.035
      ..color = const Color(0xFFE0505C));
    canvas.drawArc(mouth.deflate(1), math.pi * 1.1, math.pi * 0.5, false, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.02
      ..color = const Color(0x99FFFFFF));
  }

  @override
  bool shouldRepaint(_CupPainter old) => old.glow != glow || old.flip != flip;
}

/// A disc like a tawla checker: ivory with turned rings and a gold rim.
class _Disc extends StatelessWidget {
  const _Disc({required this.size});
  final double size;
  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFE6A3), Color(0xFF9A6E1E)]),
          boxShadow: [BoxShadow(color: const Color(0xAA000000), blurRadius: size * 0.2, offset: Offset(0, size * 0.1))],
        ),
        padding: EdgeInsets.all(size * 0.07),
        child: Container(
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: const RadialGradient(center: Alignment(-0.3, -0.35), colors: [Color(0xFFFFFFFF), Color(0xFFF0EBDF), Color(0xFFCFC6B2)], stops: [0, .55, 1]),
            border: Border.all(color: const Color(0x22000000), width: size * 0.03),
          ),
          child: Center(
            child: Container(
              width: size * 0.5,
              height: size * 0.5,
              decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: const Color(0x30A8781E), width: size * 0.035)),
              child: Center(
                child: Container(width: size * 0.18, height: size * 0.18, decoration: const BoxDecoration(shape: BoxShape.circle, color: Color(0x22A8781E))),
              ),
            ),
          ),
        ),
      );
}

class _Player extends StatelessWidget {
  const _Player({required this.name, required this.avatar, required this.discs, required this.active, this.me = false});
  final String name, avatar;
  final int discs;
  final bool active, me;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      child: Row(children: [
        Container(
          decoration: BoxDecoration(shape: BoxShape.circle, boxShadow: active ? [BoxShadow(color: RxColors.gold.withAlpha(150), blurRadius: 16, spreadRadius: 1)] : null),
          child: Avatar(name: name, avatar: avatar, size: 42, ring: active ? RxColors.gold : Colors.transparent),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Directionality(textDirection: TextDirection.ltr, child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(15, weight: FontWeight.w800))),
            Text(active ? (me ? s.t('mb_tap_cup') : s.t('dom_thinking')) : '${s.t('ds_holds')} $discs/3',
                style: RxText.body(12, color: active ? RxColors.gold : const Color(0xB3F4F1EA), weight: FontWeight.w700)),
          ]),
        ),
        for (var i = 0; i < 3; i++)
          AnimatedContainer(
            duration: const Duration(milliseconds: 300),
            width: 15,
            height: 15,
            margin: const EdgeInsets.only(left: 4),
            decoration: BoxDecoration(shape: BoxShape.circle, color: i < discs ? RxColors.gold : const Color(0x22FFFFFF), border: Border.all(color: const Color(0x55FFFFFF))),
          ),
      ]),
    );
  }
}

class _RuleRow extends StatelessWidget {
  const _RuleRow({required this.pairs, required this.text, required this.color});
  final List<List<int>> pairs;
  final String text;
  final Color color;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(children: [
          Expanded(
            child: Wrap(spacing: 8, runSpacing: 6, children: [
              for (final p in pairs) Row(mainAxisSize: MainAxisSize.min, children: [DieFace(value: p[0], size: 24), const SizedBox(width: 3), DieFace(value: p[1], size: 24)]),
            ]),
          ),
          Text(text, style: RxText.display(22, color: color)),
        ]),
      );
}

class _Overlay extends StatelessWidget {
  const _Overlay({required this.won, required this.title, required this.button, required this.onTap, this.wins, this.onBack});
  final bool won;
  final String title, button;
  final VoidCallback onTap;
  final VoidCallback? onBack;
  final List<int>? wins;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Container(
      color: const Color(0xB3000000),
      alignment: Alignment.center,
      padding: const EdgeInsets.all(28),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        TweenAnimationBuilder<double>(
          tween: Tween(begin: 0.4, end: 1),
          duration: const Duration(milliseconds: 600),
          curve: Curves.elasticOut,
          builder: (_, t, ch) => Transform.scale(scale: t, child: ch),
          child: Text(title, textAlign: TextAlign.center, style: RxText.display(38, color: won ? RxColors.gold : RxColors.bone)),
        ),
        if (wins != null) ...[
          const SizedBox(height: 10),
          Directionality(textDirection: TextDirection.ltr, child: Text('${wins![0]} — ${wins![1]}', style: RxText.score(26))),
        ],
        const SizedBox(height: 24),
        RxButton(label: button, onPressed: onTap),
        if (onBack != null) ...[const SizedBox(height: 10), RxButton(label: s.t('dom_back'), secondary: true, onPressed: onBack)],
      ]),
    );
  }
}
