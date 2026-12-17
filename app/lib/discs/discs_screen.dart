import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/sfx.dart';
import '../tawla/board.dart' show DieFace;
import '../widgets/common.dart';
import 'engine.dart';

Future<void> openDiscsPractice(BuildContext context, {required int level, required int need}) async {
  final app = AppScope.read(context);
  await Navigator.of(context).push(MaterialPageRoute<void>(
    builder: (_) => DiscsScreen(need: need, myName: app.username, myAvatar: app.avatar, botName: const ['Rookie Bot', 'Pro Bot', 'Master Bot'][level.clamp(0, 2)]),
  ));
}

/// 3 Discs against the computer: a square wooden table, the dice thrown across it, and three
/// discs sliding to whoever wins them.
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
  late final AnimationController _throw = AnimationController(vsync: this, duration: const Duration(milliseconds: 1100));
  List<int> _shown = [-1, -1, -1]; // what the table shows (changes once the dice have settled)
  int _thrower = 0;
  bool _busy = false;
  String? _result; // the text over the table after a throw
  Color _resultColor = RxColors.bone;
  Timer? _botTimer;
  List<double> _spin = [0, 0];

  @override
  void initState() {
    super.initState();
    _e = DiscsEngine(widget.need, _rnd);
    _throw.value = 1;
    _scheduleBot();
  }

  @override
  void dispose() {
    _botTimer?.cancel();
    _throw.dispose();
    _sfx.dispose();
    super.dispose();
  }

  void _restart() {
    setState(() {
      _e = DiscsEngine(widget.need, _rnd);
      _shown = [-1, -1, -1];
      _result = null;
      _throw.value = 1;
    });
    _scheduleBot();
  }

  void _scheduleBot() {
    _botTimer?.cancel();
    if (_e.phase == 'roll' && _e.turn == 1) {
      _botTimer = Timer(Duration(milliseconds: 900 + _rnd.nextInt(500)), () => _roll(1));
    }
  }

  Future<void> _roll(int p) async {
    if (_busy || _e.phase != 'roll' || _e.turn != p) return;
    _busy = true;
    if (p == 0) HapticFeedback.mediumImpact();
    _e.roll(p);
    _thrower = p;
    _spin = [(_rnd.nextDouble() - .5) * 0.9, (_rnd.nextDouble() - .5) * 0.9];
    setState(() => _result = null);
    _sfx.play('tw_roll');
    await _throw.forward(from: 0);
    if (!mounted) return;
    final s = context.s;
    final g = _e.lastGain;
    final d = _e.dice;
    final dbl = d[0] == d[1];
    final mine = (g > 0 && p == 0) || (g < 0 && p == 1);
    setState(() {
      if (g == 0) {
        _result = s.t('ds_nothing');
        _resultColor = const Color(0xCCFFFFFF);
      } else {
        final who = mine ? s.t('ds_you') : widget.botName;
        _result = '${dbl ? '${s.t('ds_double')} ${d[0]} · ' : ''}$who +${g.abs()}';
        _resultColor = mine ? RxColors.win : const Color(0xFFFF6B5A);
      }
    });
    if (g != 0) HapticFeedback.lightImpact();
    await Future.delayed(const Duration(milliseconds: 1100));
    if (!mounted) return;
    setState(() => _result = null);
    if (_e.moved.isNotEmpty) {
      setState(() => _shown = List.of(_e.owner));
      _sfx.play('tw_move');
      await Future.delayed(const Duration(milliseconds: 750));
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
            _RuleRow(pairs: const [[3, 3], [5, 5], [6, 6]], text: s.t('ds_rule_plus2'), color: RxColors.win),
            _RuleRow(pairs: const [[5, 6]], text: s.t('ds_rule_plus1'), color: RxColors.win),
            _RuleRow(pairs: const [[1, 1], [2, 2], [4, 4], [1, 2]], text: s.t('ds_rule_minus2'), color: const Color(0xFFFF6B5A)),
            const SizedBox(height: 8),
            Text(s.t('ds_rule_rest'), style: RxText.body(13, color: RxColors.muted)),
            const SizedBox(height: 6),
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
      backgroundColor: const Color(0xFF0A111E),
      body: Stack(children: [
        const Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(gradient: RadialGradient(center: Alignment(0, -0.1), radius: 1.1, colors: [Color(0xFF1E2C44), Color(0xFF070C16)])),
          ),
        ),
        SafeArea(
          child: Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 4, 12, 0),
              child: Row(children: [
                IconButton(onPressed: () => Navigator.of(context).pop(), icon: const BackButtonIcon(), color: RxColors.bone),
                Text(s.t('game_discs3'), style: RxText.display(20)),
                const Spacer(),
                if (widget.need > 1) _Wins(wins: _e.wins, need: widget.need),
                const SizedBox(width: 8),
                GestureDetector(
                  onTap: _rules,
                  child: Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(color: const Color(0x33FFFFFF), borderRadius: BorderRadius.circular(10)),
                    alignment: Alignment.center,
                    child: Text('؟', style: RxText.display(18)),
                  ),
                ),
              ]),
            ),
            _Player(name: widget.botName, avatar: 'robot', discs: _shown.where((o) => o == 1).length, active: _e.phase == 'roll' && _e.turn == 1),
            Expanded(
              child: Center(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  child: AspectRatio(
                    aspectRatio: 1,
                    child: LayoutBuilder(builder: (context, box) => _table(box.maxWidth)),
                  ),
                ),
              ),
            ),
            _Player(name: widget.myName, avatar: widget.myAvatar, discs: _shown.where((o) => o == 0).length, active: myTurn, me: true),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 14),
              child: GestureDetector(
                onTap: myTurn ? () => _roll(0) : null,
                child: _Glow(
                  on: myTurn,
                  child: Container(
                    height: 56,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: myTurn ? const [Color(0xFFE3B451), Color(0xFFA8781E), Color(0xFF7E5712)] : const [Color(0xFF4A3B1C), Color(0xFF33290F)],
                      ),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: myTurn ? const Color(0xFFFFE6A3) : const Color(0x33FFE6A3), width: 1.2),
                    ),
                    child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Opacity(opacity: myTurn ? 1 : 0.5, child: const DieFace(value: 5, size: 26)),
                      const SizedBox(width: 6),
                      Opacity(opacity: myTurn ? 1 : 0.5, child: const DieFace(value: 6, size: 26)),
                      const SizedBox(width: 12),
                      Text(myTurn ? s.t('ds_throw') : (_e.phase == 'roll' && _e.turn == 1 ? s.t('dom_thinking') : '…'),
                          style: RxText.display(20, color: myTurn ? Colors.white : const Color(0x88FFFFFF))),
                    ]),
                  ),
                ),
              ),
            ),
          ]),
        ),
        if (!_busy && _e.phase == 'round_over') Positioned.fill(child: _Overlay(won: _e.roundWinner == 0, title: _e.roundWinner == 0 ? s.t('cd_round_won') : s.t('cd_round_lost'), wins: _e.wins, button: s.t('cd_next_round'), onTap: _nextRound)),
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

  /// The square table: the middle pot, a place for each player's discs, and the dice.
  Widget _table(double size) {
    final disc = size * 0.14;
    Offset slot(int owner, int i, int n) {
      if (owner == -1) {
        // a little triangle in the middle
        final a = -math.pi / 2 + i * 2 * math.pi / 3;
        return Offset(size / 2 + math.cos(a) * disc * 0.6, size / 2 + math.sin(a) * disc * 0.6);
      }
      final y = owner == 0 ? size * 0.855 : size * 0.145;
      final x = size / 2 + (i - (n - 1) / 2) * disc * 1.08;
      return Offset(x, y);
    }

    final children = <Widget>[
      Positioned.fill(child: CustomPaint(painter: _TablePainter())),
    ];
    for (var d = 0; d < 3; d++) {
      final o = _shown[d];
      final same = [for (var k = 0; k < 3; k++) if (_shown[k] == o) k];
      final c = slot(o, same.indexOf(d), same.length);
      children.add(AnimatedPositioned(
        key: ValueKey('disc$d'),
        duration: const Duration(milliseconds: 700),
        curve: Curves.easeInOutCubic,
        left: c.dx - disc / 2,
        top: c.dy - disc / 2,
        child: _Disc(size: disc),
      ));
    }
    children.add(AnimatedBuilder(animation: _throw, builder: (_, __) => _dice(size)));
    if (_result != null) {
      children.add(Positioned(
        left: 0,
        right: 0,
        top: size * 0.5 - 22,
        child: Center(
          child: TweenAnimationBuilder<double>(
            key: ValueKey(_result),
            tween: Tween(begin: 0.5, end: 1),
            duration: const Duration(milliseconds: 320),
            curve: Curves.easeOutBack,
            builder: (_, t, ch) => Transform.scale(scale: t, child: ch),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 7),
              decoration: BoxDecoration(color: const Color(0xD9101826), borderRadius: BorderRadius.circular(20), border: Border.all(color: _resultColor.withAlpha(160))),
              child: Text(_result!, style: RxText.display(17, color: _resultColor)),
            ),
          ),
        ),
      ));
    }
    return Stack(clipBehavior: Clip.none, children: children);
  }

  Widget _dice(double size) {
    if (_e.dice.length < 2) return const SizedBox.shrink();
    final t = _throw.value;
    final ds = size * 0.13;
    final me = _thrower == 0;
    return Stack(children: [
      for (var i = 0; i < 2; i++)
        () {
          final start = Offset(size * (0.3 + i * 0.4), me ? size * 1.05 : -size * 0.05);
          // the dice come to rest on the thrower's side of the pot, clear of the discs
          final rest = Offset(size * (0.39 + i * 0.22), size * (me ? 0.7 : 0.3) + (i == 0 ? -ds * 0.15 : ds * 0.15));
          final e = Curves.easeOutCubic.transform(t);
          final p = Offset.lerp(start, rest, e)!;
          final bounce = (1 - t) * (1 - t) * math.sin(t * math.pi * 3.4).abs() * ds * 1.4;
          final angle = (1 - e) * (i == 0 ? 10.0 : -9.0) + _spin[i];
          final face = t < 0.84 ? 1 + ((t * 38).floor() + i * 2) % 6 : _e.dice[i];
          return Positioned(
            left: p.dx - ds / 2,
            top: p.dy - ds / 2 - bounce,
            child: Transform.rotate(angle: angle, child: DieFace(value: face, size: ds * (1 + bounce / (ds * 8)), lift: bounce)),
          );
        }(),
    ]);
  }
}

class _TablePainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final outer = RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(w * 0.05));
    canvas.drawRRect(outer.shift(Offset(0, w * 0.015)), Paint()
      ..color = const Color(0xAA000000)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, w * 0.03));
    canvas.drawRRect(
      outer,
      Paint()..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF9A4E26), Color(0xFF6E3215), Color(0xFF4A1F0C)]).createShader(Offset.zero & size),
    );
    final frame = w * 0.055;
    final field = RRect.fromRectAndRadius(Rect.fromLTWH(frame, frame, w - frame * 2, w - frame * 2), Radius.circular(w * 0.02));
    canvas.drawRRect(
      field,
      Paint()..shader = const RadialGradient(center: Alignment(0, -0.1), radius: 0.8, colors: [Color(0xFFE9A35A), Color(0xFFD38440), Color(0xFFB3652A)]).createShader(field.outerRect),
    );
    // planks and grain
    canvas.save();
    canvas.clipRRect(field);
    final rnd = math.Random(5);
    final grain = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.8;
    for (var i = 0; i < 50; i++) {
      grain.color = Color.fromARGB(20 + rnd.nextInt(22), 122, 58, 14);
      final x0 = field.left + rnd.nextDouble() * field.width;
      final path = Path()..moveTo(x0, field.top);
      for (var y = field.top; y <= field.bottom; y += 12) {
        path.lineTo(x0 + math.sin(y / (26 + i % 5 * 7) + i) * 3, y);
      }
      canvas.drawPath(path, grain);
    }
    for (var k = 1; k < 5; k++) {
      final x = field.left + field.width * k / 5;
      canvas.drawLine(Offset(x, field.top), Offset(x, field.bottom), Paint()
        ..strokeWidth = 1
        ..color = const Color(0x2A5A2A08));
    }
    canvas.drawRRect(field.inflate(w * 0.02), Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.05
      ..color = const Color(0x66000000)
      ..maskFilter = MaskFilter.blur(BlurStyle.normal, w * 0.02));
    canvas.restore();
    // the carved pot in the middle and a line for each player's discs
    final c = Offset(w / 2, w / 2);
    final dark = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.006
      ..color = const Color(0x667A3A0E);
    final light = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = w * 0.004
      ..color = const Color(0x50FFE2B0);
    canvas.drawCircle(c, w * 0.17, Paint()..color = const Color(0x1A000000));
    canvas.drawCircle(c.translate(0, 1), w * 0.17, light);
    canvas.drawCircle(c, w * 0.17, dark);
    canvas.drawCircle(c, w * 0.2, dark);
    for (var k = 0; k < 8; k++) {
      final a = k * math.pi / 4;
      canvas.drawLine(c + Offset(math.cos(a), math.sin(a)) * w * 0.2, c + Offset(math.cos(a), math.sin(a)) * w * 0.24, dark);
    }
    for (final y in [w * 0.16, w * 0.84]) {
      final r = RRect.fromRectAndRadius(Rect.fromCenter(center: Offset(w / 2, y), width: w * 0.56, height: w * 0.19), Radius.circular(w * 0.095));
      canvas.drawRRect(r, Paint()..color = const Color(0x22000000));
      canvas.drawRRect(r.shift(const Offset(0, 1)), light);
      canvas.drawRRect(r, dark);
    }
    // brass corners
    final cap = Paint()..shader = const LinearGradient(colors: [Color(0xFFFFE6A3), Color(0xFFB8862C)]).createShader(Offset.zero & size);
    final cs = frame * 1.4;
    for (final p in [Offset.zero, Offset(w - cs, 0), Offset(0, w - cs), Offset(w - cs, w - cs)]) {
      canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(p.dx, p.dy, cs, cs), Radius.circular(cs * 0.35)), cap);
    }
  }

  @override
  bool shouldRepaint(_TablePainter old) => false;
}

/// A disc like a tawla checker: ivory with a gold rim.
class _Disc extends StatelessWidget {
  const _Disc({required this.size});
  final double size;
  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFE6A3), Color(0xFFA8781E)]),
          boxShadow: [BoxShadow(color: const Color(0x99000000), blurRadius: size * 0.18, offset: Offset(0, size * 0.1))],
        ),
        padding: EdgeInsets.all(size * 0.08),
        child: Container(
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: const RadialGradient(center: Alignment(-0.3, -0.35), colors: [Color(0xFFFFFFFF), Color(0xFFF0EBDF), Color(0xFFCFC6B2)], stops: [0, .55, 1]),
            border: Border.all(color: const Color(0x22000000), width: size * 0.03),
          ),
          child: Center(
            child: Container(
              width: size * 0.42,
              height: size * 0.42,
              decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: const Color(0x33A8781E), width: size * 0.035)),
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
      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 6),
      child: Row(children: [
        Container(
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            boxShadow: active ? [BoxShadow(color: RxColors.gold.withAlpha(150), blurRadius: 16, spreadRadius: 1)] : null,
          ),
          child: Avatar(name: name, avatar: avatar, size: 44, ring: active ? RxColors.gold : Colors.transparent),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Directionality(textDirection: TextDirection.ltr, child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(15, weight: FontWeight.w800))),
            Text(active ? (me ? s.t('ds_your_turn') : s.t('dom_thinking')) : '${s.t('ds_holds')} $discs/3',
                style: RxText.body(12, color: active ? RxColors.gold : const Color(0xB3F4F1EA), weight: FontWeight.w700)),
          ]),
        ),
        for (var i = 0; i < 3; i++)
          Container(
            width: 14,
            height: 14,
            margin: const EdgeInsets.only(left: 4),
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: i < discs ? RxColors.gold : const Color(0x22FFFFFF),
              border: Border.all(color: const Color(0x55FFFFFF)),
            ),
          ),
      ]),
    );
  }
}

class _Wins extends StatelessWidget {
  const _Wins({required this.wins, required this.need});
  final List<int> wins;
  final int need;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(color: const Color(0x66000000), borderRadius: BorderRadius.circular(20), border: Border.all(color: const Color(0x55FFFFFF))),
        child: Directionality(textDirection: TextDirection.ltr, child: Text('${wins[0]} - ${wins[1]}', style: RxText.score(14))),
      );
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
              for (final p in pairs)
                Row(mainAxisSize: MainAxisSize.min, children: [DieFace(value: p[0], size: 22), const SizedBox(width: 3), DieFace(value: p[1], size: 22)]),
            ]),
          ),
          Text(text, style: RxText.body(14, color: color, weight: FontWeight.w900)),
        ]),
      );
}

class _Glow extends StatefulWidget {
  const _Glow({required this.child, required this.on});
  final Widget child;
  final bool on;
  @override
  State<_Glow> createState() => _GlowState();
}

class _GlowState extends State<_Glow> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 850))..repeat(reverse: true);
  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.on) return widget.child;
    return AnimatedBuilder(
      animation: _a,
      builder: (_, ch) => DecoratedBox(
        decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), boxShadow: [BoxShadow(color: RxColors.gold.withAlpha((60 + 90 * _a.value).round()), blurRadius: 20)]),
        child: ch,
      ),
      child: widget.child,
    );
  }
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
