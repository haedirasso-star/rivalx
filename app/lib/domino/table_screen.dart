import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'controller.dart';
import 'engine.dart';
import 'layout.dart';
import 'sfx.dart';
import 'tile.dart';

/// The domino table: felt, the line of tiles, the boneyard, both players and the hand.
/// Works the same for the local game and a UT match; the controller decides who moves.
class DominoTableScreen extends StatefulWidget {
  const DominoTableScreen({super.key, required this.controller, this.onPlayAgain});
  final DominoController controller;
  final VoidCallback? onPlayAgain;
  @override
  State<DominoTableScreen> createState() => _DominoTableScreenState();
}

class _DominoTableScreenState extends State<DominoTableScreen> {
  final _sfx = DominoSfx();
  DominoView? _prev;
  Tile? _selected;
  String? _banner;
  Timer? _bannerTimer;
  Timer? _clock;
  int _lastTickSecond = -1;
  bool _shuffled = false;
  String _shake = '';

  DominoController get c => widget.controller;

  @override
  void initState() {
    super.initState();
    c.addListener(_onChange);
    _clock = Timer.periodic(const Duration(milliseconds: 200), (_) => _tick());
    WidgetsBinding.instance.addPostFrameCallback((_) => _onChange());
  }

  @override
  void dispose() {
    c.removeListener(_onChange);
    _clock?.cancel();
    _bannerTimer?.cancel();
    _sfx.dispose();
    super.dispose();
  }

  void _say(String text, {int ms = 1600}) {
    _bannerTimer?.cancel();
    setState(() => _banner = text);
    _bannerTimer = Timer(Duration(milliseconds: ms), () {
      if (mounted) setState(() => _banner = null);
    });
  }

  /// Sounds, haptics and banners for whatever just changed.
  void _onChange() {
    if (!mounted) return;
    final s = context.s;
    final v = c.view;
    final p = _prev;
    if (v != null && (!_shuffled || (p != null && v.round != p.round))) {
      _shuffled = true;
      _sfx.play('shuffle', volume: 0.8);
      if (p != null) _say('${s.t('dom_round')} ${v.round}');
    }
    if (v != null && p != null && v.moveNo != p.moveNo && v.round == p.round) {
      final last = v.last;
      if (last != null) {
        final mine = last.seat == v.seat;
        if (last.kind == 'play') {
          _sfx.play(last.tile?.isDouble == true ? 'double' : 'place');
          if (mine) HapticFeedback.lightImpact();
        } else if (last.kind == 'draw') {
          _sfx.play('draw', volume: 0.8);
        } else if (last.kind == 'pass') {
          _sfx.play('pass');
          _say(mine ? s.t('dom_you_pass') : '${c.names[last.seat]} ${s.t('dom_passes')}');
        }
      }
      if (v.myTurn && !(p.myTurn)) {
        HapticFeedback.selectionClick();
      }
    }
    if (v != null && p != null && p.phase == 'play' && v.phase != 'play') {
      _sfx.play('round');
    }
    if (c.result != null && (p == null || p.phase != 'game_over' || _prevResult == null)) {
      if (_prevResult == null) {
        _sfx.play(c.result!.won == true ? 'win' : 'lose');
        HapticFeedback.heavyImpact();
      }
    }
    _prevResult = c.result;
    if (c.error != null && c.error != _lastError && c.error != 'connection') {
      HapticFeedback.mediumImpact();
    }
    _lastError = c.error;
    if (v != null && _selected != null && !v.hand.contains(_selected)) _selected = null;
    _prev = v;
    setState(() {});
  }

  DominoResult? _prevResult;
  String? _lastError;

  void _tick() {
    final d = c.deadline;
    final v = c.view;
    if (d == null || v == null || v.phase != 'play') return;
    final left = d.difference(DateTime.now()).inMilliseconds;
    final sec = (left / 1000).ceil();
    if (v.myTurn && sec <= 5 && sec >= 1 && sec != _lastTickSecond) {
      _lastTickSecond = sec;
      _sfx.play('tick', volume: 0.6);
    }
    if (mounted) setState(() {});
  }

  void _tapTile(Tile t) {
    final v = c.view;
    if (v == null) return;
    if (!v.myTurn) {
      _bump(t);
      return;
    }
    final moves = v.legal.where((m) => m.tile == t).toList();
    if (moves.isEmpty) {
      _bump(t);
      return;
    }
    final sides = moves.map((m) => m.side).toSet();
    if (sides.length == 1 || v.ends[0] == v.ends[1]) {
      // one place only (or both ends show the same number): play the shorter arm
      final pick = sides.length == 1 ? moves.first : (v.armL.length <= v.armR.length ? moves.firstWhere((m) => m.side == 'L') : moves.firstWhere((m) => m.side == 'R'));
      _selected = null;
      c.play(pick);
      return;
    }
    HapticFeedback.selectionClick();
    setState(() => _selected = _selected == t ? null : t);
  }

  void _bump(Tile t) {
    HapticFeedback.lightImpact();
    setState(() => _shake = '${t.id}${DateTime.now().millisecondsSinceEpoch}');
  }

  void _playSide(String side) {
    final t = _selected;
    final v = c.view;
    if (t == null || v == null) return;
    final m = v.legal.where((x) => x.tile == t && x.side == side);
    if (m.isEmpty) return;
    setState(() => _selected = null);
    c.play(m.first);
  }

  Future<bool> _confirmLeave() async {
    if (c.result != null || !c.online) return true;
    final s = context.s;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: RxColors.surface,
        title: Text(s.t('dom_leave_title'), style: RxText.display(18)),
        content: Text(s.t('dom_leave_body'), style: RxText.body(14)),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(s.t('cancel'), style: RxText.body(14))),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: Text(s.t('dom_leave'), style: RxText.body(14, color: RxColors.flare))),
        ],
      ),
    );
    return ok == true;
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = c.view;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        if (await _confirmLeave()) {
          await c.leave();
          if (context.mounted) Navigator.of(context).pop();
        }
      },
      child: Scaffold(
        backgroundColor: const Color(0xFF07231A),
        body: Stack(children: [
          const Positioned.fill(child: _Felt()),
          SafeArea(
            child: Column(children: [
              _TopBar(c: c, onBack: () async {
                if (await _confirmLeave()) {
                  await c.leave();
                  if (context.mounted) Navigator.of(context).pop();
                }
              }),
              if (v != null) _PlayerStrip(c: c, seat: v.other, top: true),
              Expanded(
                child: v == null
                    ? Center(child: _Waiting(text: c.error == 'connection' ? s.t('dom_reconnecting') : s.t('dom_waiting')))
                    : _Board(view: v, selected: _selected, onSide: _playSide, onDraw: c.draw),
              ),
              if (v != null) _PlayerStrip(c: c, seat: v.seat, top: false),
              if (v != null) _Hand(view: v, selected: _selected, shake: _shake, onTap: _tapTile, onDraw: c.draw),
            ]),
          ),
          if (_banner != null) Positioned.fill(child: IgnorePointer(child: Center(child: _Banner(text: _banner!)))),
          if (v != null && v.phase == 'round_over' && c.result == null) Positioned.fill(child: _RoundSummary(c: c, view: v)),
          if (c.result != null) Positioned.fill(child: _ResultView(c: c, onPlayAgain: widget.onPlayAgain)),
          if (v != null && c.online && !c.opponentConnected && c.result == null)
            Positioned(left: 0, right: 0, top: 90, child: Center(child: _Pill(text: s.t('dom_opponent_left'), color: RxColors.gold))),
        ]),
      ),
    );
  }
}

/// Deep green felt with a soft spotlight, fine fibres, a wooden rail and the RivalX mark.
class _Felt extends StatelessWidget {
  const _Felt();
  @override
  Widget build(BuildContext context) => const RepaintBoundary(child: CustomPaint(painter: _FeltPainter()));
}

class _FeltPainter extends CustomPainter {
  const _FeltPainter();
  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    canvas.drawRect(
      rect,
      Paint()
        ..shader = const RadialGradient(
          center: Alignment(0, -0.1),
          radius: 1.05,
          colors: [Color(0xFF1A6B4C), Color(0xFF0F4A34), Color(0xFF06261A)],
          stops: [0, .55, 1],
        ).createShader(rect),
    );
    // fibres
    final rnd = math.Random(7);
    final fibre = Paint()..strokeWidth = 0.6;
    for (var i = 0; i < 2600; i++) {
      final x = rnd.nextDouble() * size.width;
      final y = rnd.nextDouble() * size.height;
      final a = rnd.nextDouble() * math.pi;
      final l = 1.5 + rnd.nextDouble() * 2.5;
      fibre.color = (rnd.nextBool() ? Colors.white : Colors.black).withAlpha(rnd.nextInt(14) + 4);
      canvas.drawLine(Offset(x, y), Offset(x + math.cos(a) * l, y + math.sin(a) * l), fibre);
    }
    // stitched inner border
    final inner = RRect.fromRectAndRadius(rect.deflate(14), const Radius.circular(22));
    final dash = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.2
      ..color = const Color(0x33E8D9A8);
    final path = Path()..addRRect(inner);
    for (final m in path.computeMetrics()) {
      for (var d = 0.0; d < m.length; d += 10) {
        canvas.drawPath(m.extractPath(d, d + 5), dash);
      }
    }
    // watermark
    final tp = TextPainter(
      text: TextSpan(text: 'RIVALX', style: TextStyle(fontFamily: 'Anton', fontSize: size.width * 0.16, letterSpacing: 6, color: const Color(0x10FFFFFF))),
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, Offset((size.width - tp.width) / 2, size.height * 0.48 - tp.height / 2));
    // vignette
    canvas.drawRect(
      rect,
      Paint()
        ..shader = const RadialGradient(
          radius: 0.95,
          colors: [Color(0x00000000), Color(0x8C000000)],
          stops: [0.6, 1],
        ).createShader(rect),
    );
  }

  @override
  bool shouldRepaint(_FeltPainter old) => false;
}

class _TopBar extends StatelessWidget {
  const _TopBar({required this.c, required this.onBack});
  final DominoController c;
  final VoidCallback onBack;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = c.view;
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 4, 12, 0),
      child: Row(children: [
        IconButton(onPressed: onBack, icon: const BackButtonIcon(), color: RxColors.bone),
        Text(s.t('game_domino'), style: RxText.display(18)),
        const Spacer(),
        if (v != null) _Pill(text: v.target <= 1 ? s.t('dom_one_round') : '${s.t('dom_to')} ${v.target}', color: RxColors.bone),
        if (c.online) ...[
          const SizedBox(width: 6),
          _Pill(text: '${s.t('prize')} ${c.prize}', color: RxColors.flare),
        ] else ...[
          const SizedBox(width: 6),
          _Pill(text: s.t('dom_practice'), color: RxColors.win),
        ],
      ]),
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill({required this.text, required this.color});
  final String text;
  final Color color;
  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: const Color(0x66000000),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: color.withAlpha(110)),
      ),
      child: Text(text, style: RxText.body(12, color: color, weight: FontWeight.w700)),
    );
  }
}

/// Avatar with the turn clock around it, name, score and (for the opponent) the tiles in hand.
class _PlayerStrip extends StatelessWidget {
  const _PlayerStrip({required this.c, required this.seat, required this.top});
  final DominoController c;
  final int seat;
  final bool top;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = c.view!;
    final active = v.phase == 'play' && v.turn == seat;
    double progress = 0;
    final d = c.deadline;
    if (active && d != null) {
      progress = (d.difference(DateTime.now()).inMilliseconds / c.turnTotal.inMilliseconds).clamp(0.0, 1.0);
    }
    final urgent = active && d != null && progress < 0.25;
    final name = seat < c.names.length ? c.names[seat] : '';
    final avatar = seat < c.avatars.length ? c.avatars[seat] : '';
    final count = seat == v.seat ? v.hand.length : v.otherCount;

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
      child: Row(children: [
        SizedBox(
          width: 52,
          height: 52,
          child: Stack(alignment: Alignment.center, children: [
            if (active)
              SizedBox(
                width: 52,
                height: 52,
                child: d == null
                    ? const CircularProgressIndicator(strokeWidth: 2.5, color: RxColors.flare)
                    : CircularProgressIndicator(
                        value: progress,
                        strokeWidth: 3,
                        backgroundColor: const Color(0x33FFFFFF),
                        color: urgent ? const Color(0xFFFF3B30) : RxColors.flare,
                      ),
              ),
            Avatar(name: name, avatar: avatar, size: 42, ring: active ? Colors.transparent : const Color(0x55FFFFFF)),
          ]),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Directionality(
              textDirection: TextDirection.ltr,
              child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(15, weight: FontWeight.w700)),
            ),
            const SizedBox(height: 2),
            AnimatedSwitcher(
              duration: const Duration(milliseconds: 200),
              child: Text(
                active ? (seat == v.seat ? s.t('dom_your_turn') : s.t('dom_thinking')) : '$count ${s.t('dom_tiles')}',
                key: ValueKey('$active$count'),
                style: RxText.body(12, color: active ? RxColors.flare : const Color(0xB3F2EEE6), weight: FontWeight.w600),
              ),
            ),
          ]),
        ),
        if (top && seat != v.seat) _BackFan(count: v.otherCount),
        const SizedBox(width: 10),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          decoration: BoxDecoration(color: const Color(0x55000000), borderRadius: BorderRadius.circular(8)),
          child: Column(children: [
            Text(s.t('dom_points'), style: RxText.body(10, color: const Color(0x99F2EEE6))),
            TweenAnimationBuilder<double>(
              tween: Tween(end: v.scores[seat].toDouble()),
              duration: const Duration(milliseconds: 700),
              builder: (_, x, __) => Text('${x.round()}', style: RxText.score(20)),
            ),
          ]),
        ),
      ]),
    );
  }
}

/// The opponent's tiles, face down, as a small fan.
class _BackFan extends StatelessWidget {
  const _BackFan({required this.count});
  final int count;
  @override
  Widget build(BuildContext context) {
    final n = count.clamp(0, 12);
    return SizedBox(
      width: 14.0 + n * 8,
      height: 36,
      child: Stack(children: [
        for (var i = 0; i < n; i++)
          Positioned(
            left: i * 8.0,
            top: 0,
            child: Transform.rotate(
              angle: (i - n / 2) * 0.04,
              child: const SizedBox(width: 18, height: 34, child: DominoFace(v1: 0, v2: 0, faceDown: true, shadow: true)),
            ),
          ),
      ]),
    );
  }
}

/// The line of tiles, the drop targets and the boneyard.
class _Board extends StatelessWidget {
  const _Board({required this.view, required this.selected, required this.onSide, required this.onDraw});
  final DominoView view;
  final Tile? selected;
  final void Function(String side) onSide;
  final VoidCallback onDraw;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, box) {
      final w = box.maxWidth;
      final h = box.maxHeight;
      final half = (w / h > 0.9) ? 7.0 : 5.0;
      final lay = layoutChain(view.first, view.armL, view.armR, halfWidth: half);
      final b = lay.bounds.inflate(0.6);
      final unit = math.min(math.min((w - 24) / b.width, (h - 24) / b.height), math.min(40.0, w / 9));
      final origin = Offset(w / 2 - b.center.dx * unit, h / 2 - b.center.dy * unit);
      Rect toScreen(Rect r) => Rect.fromLTWH(origin.dx + r.left * unit, origin.dy + r.top * unit, r.width * unit, r.height * unit);
      final gap = unit * 0.035;
      final last = view.last;
      final fromBottom = last != null && last.seat == view.seat;

      final legalSides = selected == null ? const <String>{} : view.legal.where((m) => m.tile == selected).map((m) => m.side).toSet();

      return Stack(clipBehavior: Clip.none, children: [
        for (final t in lay.tiles)
          AnimatedPositioned(
            key: ValueKey('${view.round}-${t.key}'),
            duration: const Duration(milliseconds: 380),
            curve: Curves.easeOutCubic,
            left: toScreen(t.rect).left + gap,
            top: toScreen(t.rect).top + gap,
            width: toScreen(t.rect).width - gap * 2,
            height: toScreen(t.rect).height - gap * 2,
            child: _Arrive(
              fromBottom: fromBottom,
              distance: h * 0.55,
              child: DominoFace(v1: t.v1, v2: t.v2, vertical: t.vertical),
            ),
          ),
        if (view.first == null)
          Center(
            child: Text(
              view.myTurn ? context.s.t('dom_start_hint') : '',
              style: RxText.body(14, color: const Color(0xB3F2EEE6), weight: FontWeight.w600),
            ),
          ),
        for (final side in ['L', 'R'])
          if (legalSides.contains(side) && (side == 'L' ? lay.leftTarget : lay.rightTarget) != null)
            Positioned.fromRect(
              rect: toScreen((side == 'L' ? lay.leftTarget : lay.rightTarget)!).inflate(unit * 0.15),
              child: _DropTarget(onTap: () => onSide(side), label: side == 'L' ? view.ends[0] : view.ends[1]),
            ),
        PositionedDirectional(
          start: 14,
          bottom: 10,
          child: _Boneyard(count: view.boneyard, active: view.canDraw, onTap: onDraw),
        ),
      ]);
    });
  }
}

/// A tile slides in from the player who laid it, lands a touch big and settles.
class _Arrive extends StatelessWidget {
  const _Arrive({required this.child, required this.fromBottom, required this.distance});
  final Widget child;
  final bool fromBottom;
  final double distance;
  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 420),
      curve: Curves.easeOutCubic,
      child: child,
      builder: (_, t, ch) {
        final dy = (1 - t) * distance * (fromBottom ? 1 : -1);
        final scale = 1 + (1 - t) * 0.35 + math.sin(t * math.pi) * 0.06;
        return Opacity(
          opacity: (t * 3).clamp(0.0, 1.0),
          child: Transform.translate(offset: Offset(0, dy), child: Transform.scale(scale: scale, child: ch)),
        );
      },
    );
  }
}

class _DropTarget extends StatefulWidget {
  const _DropTarget({required this.onTap, required this.label});
  final VoidCallback onTap;
  final int label;
  @override
  State<_DropTarget> createState() => _DropTargetState();
}

class _DropTargetState extends State<_DropTarget> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 900))..repeat(reverse: true);
  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: widget.onTap,
      child: AnimatedBuilder(
        animation: _a,
        builder: (_, __) => Container(
          decoration: BoxDecoration(
            color: RxColors.flare.withAlpha((40 + 50 * _a.value).round()),
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: RxColors.flare, width: 2),
            boxShadow: [BoxShadow(color: RxColors.flare.withAlpha((90 * _a.value).round()), blurRadius: 16)],
          ),
          child: const Center(child: Icon(Icons.add_rounded, color: RxColors.bone, size: 22)),
        ),
      ),
    );
  }
}

class _Boneyard extends StatefulWidget {
  const _Boneyard({required this.count, required this.active, required this.onTap});
  final int count;
  final bool active;
  final VoidCallback onTap;
  @override
  State<_Boneyard> createState() => _BoneyardState();
}

class _BoneyardState extends State<_Boneyard> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 800))..repeat(reverse: true);
  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final n = widget.count.clamp(0, 4);
    return GestureDetector(
      onTap: widget.active ? widget.onTap : null,
      child: AnimatedBuilder(
        animation: _a,
        builder: (_, __) => Opacity(
          opacity: widget.count == 0 ? 0.35 : 1,
          child: SizedBox(
            width: 64,
            height: 64,
            child: Stack(clipBehavior: Clip.none, children: [
              for (var i = 0; i < n; i++)
                Positioned(
                  left: 6.0 + i * 3,
                  top: 10.0 - i * 3,
                  child: Transform.rotate(
                    angle: -0.18 + i * 0.07,
                    child: SizedBox(width: 26, height: 48, child: DominoFace(v1: 0, v2: 0, faceDown: true, glow: widget.active && i == n - 1 && _a.value > 0.5)),
                  ),
                ),
              Positioned(
                right: 0,
                bottom: 0,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                  decoration: BoxDecoration(color: widget.active ? RxColors.flare : const Color(0xCC0E0F11), borderRadius: BorderRadius.circular(10)),
                  child: Text('${widget.count}', style: RxText.mono(12, color: widget.active ? RxColors.ink : RxColors.bone)),
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

/// The player's hand: playable tiles stand up bright, others sink and dim.
class _Hand extends StatelessWidget {
  const _Hand({required this.view, required this.selected, required this.shake, required this.onTap, required this.onDraw});
  final DominoView view;
  final Tile? selected;
  final String shake;
  final void Function(Tile) onTap;
  final VoidCallback onDraw;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final playable = view.myTurn ? view.legal.map((m) => m.tile).toSet() : <Tile>{};
    return Container(
      padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
      decoration: const BoxDecoration(
        gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0x00000000), Color(0x99000000)]),
      ),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        if (view.myTurn && view.canDraw)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: GestureDetector(
              onTap: onDraw,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                decoration: BoxDecoration(color: RxColors.flare, borderRadius: BorderRadius.circular(20)),
                child: Text(s.t('dom_draw'), style: RxText.body(13, color: RxColors.ink, weight: FontWeight.w800)),
              ),
            ),
          ),
        SizedBox(
          height: 96,
          child: LayoutBuilder(builder: (context, box) {
            final n = view.hand.length;
            final tileW = math.min(44.0, (box.maxWidth - 8) / math.max(n, 7) - 6);
            return SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                for (final t in view.hand)
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 3),
                    child: _HandTile(
                      key: ValueKey('${view.round}-${t.id}'),
                      tile: t,
                      width: tileW,
                      playable: playable.contains(t),
                      myTurn: view.myTurn,
                      selected: selected == t,
                      shake: shake.startsWith(t.id) ? shake : '',
                      onTap: () => onTap(t),
                    ),
                  ),
              ]),
            );
          }),
        ),
      ]),
    );
  }
}

class _HandTile extends StatelessWidget {
  const _HandTile({super.key, required this.tile, required this.width, required this.playable, required this.myTurn, required this.selected, required this.shake, required this.onTap});
  final Tile tile;
  final double width;
  final bool playable;
  final bool myTurn;
  final bool selected;
  final String shake;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final lift = selected ? -18.0 : (playable ? -8.0 : 0.0);
    final face = AnimatedContainer(
      duration: const Duration(milliseconds: 180),
      curve: Curves.easeOut,
      transform: Matrix4.translationValues(0, lift + 10, 0),
      width: width,
      height: width * 2,
      child: DominoFace(v1: tile.a, v2: tile.b, glow: selected || (playable && myTurn), dim: myTurn && !playable),
    );
    return GestureDetector(
      onTap: onTap,
      child: TweenAnimationBuilder<double>(
        // newly drawn tiles slide up into the hand
        tween: Tween(begin: 0, end: 1),
        duration: const Duration(milliseconds: 360),
        curve: Curves.easeOutBack,
        builder: (_, t, ch) => Transform.translate(offset: Offset(0, (1 - t) * 60), child: Opacity(opacity: t.clamp(0.0, 1.0), child: ch)),
        child: TweenAnimationBuilder<double>(
          // a tile that cannot be played gives a little shake
          key: ValueKey(shake),
          tween: Tween(begin: shake.isEmpty ? 1 : 0, end: 1),
          duration: const Duration(milliseconds: 380),
          builder: (_, t, ch) => Transform.translate(offset: Offset(math.sin(t * math.pi * 6) * (1 - t) * 8, 0), child: ch),
          child: face,
        ),
      ),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({required this.text});
  final String text;
  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0.6, end: 1),
      duration: const Duration(milliseconds: 260),
      curve: Curves.easeOutBack,
      builder: (_, t, ch) => Transform.scale(scale: t, child: ch),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 12),
        decoration: BoxDecoration(
          color: const Color(0xE60E0F11),
          borderRadius: BorderRadius.circular(30),
          border: Border.all(color: RxColors.flare.withAlpha(150)),
          boxShadow: const [BoxShadow(color: Color(0x99000000), blurRadius: 24)],
        ),
        child: Text(text, style: RxText.display(18)),
      ),
    );
  }
}

class _Waiting extends StatelessWidget {
  const _Waiting({required this.text});
  final String text;
  @override
  Widget build(BuildContext context) {
    return Column(mainAxisSize: MainAxisSize.min, children: [
      const SizedBox(width: 30, height: 30, child: CircularProgressIndicator(strokeWidth: 2.5, color: RxColors.flare)),
      const SizedBox(height: 14),
      Text(text, style: RxText.body(15, weight: FontWeight.w600)),
    ]);
  }
}

/// End of a round: the other hand is turned over and its pips are counted up.
class _RoundSummary extends StatelessWidget {
  const _RoundSummary({required this.c, required this.view});
  final DominoController c;
  final DominoView view;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final w = view.roundWinner;
    final iWon = w == view.seat;
    final title = w < 0 ? s.t('dom_round_tie') : (iWon ? s.t('dom_round_won') : s.t('dom_round_lost'));
    final loserHand = w < 0 ? (view.otherHand ?? const <Tile>[]) : (iWon ? (view.otherHand ?? const <Tile>[]) : view.hand);
    return Container(
      color: const Color(0x99000000),
      alignment: Alignment.center,
      padding: const EdgeInsets.all(24),
      child: TweenAnimationBuilder<double>(
        tween: Tween(begin: 0.85, end: 1),
        duration: const Duration(milliseconds: 320),
        curve: Curves.easeOutBack,
        builder: (_, t, ch) => Transform.scale(scale: t, child: ch),
        child: Container(
          padding: const EdgeInsets.all(22),
          decoration: BoxDecoration(
            color: const Color(0xF2121418),
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: (iWon ? RxColors.win : RxColors.flare).withAlpha(120)),
          ),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(title, style: RxText.display(24, color: iWon ? RxColors.win : RxColors.bone)),
            if (view.blocked) ...[
              const SizedBox(height: 4),
              Text(s.t('dom_blocked'), style: RxText.body(13, color: RxColors.muted)),
            ],
            const SizedBox(height: 16),
            Wrap(spacing: 6, runSpacing: 6, alignment: WrapAlignment.center, children: [
              for (final t in loserHand) SizedBox(width: 26, height: 52, child: DominoFace(v1: t.a, v2: t.b)),
            ]),
            const SizedBox(height: 14),
            TweenAnimationBuilder<double>(
              tween: Tween(begin: 0, end: view.roundPoints.toDouble()),
              duration: const Duration(milliseconds: 1100),
              curve: Curves.easeOutCubic,
              builder: (_, x, __) => Text('+${x.round()}', style: RxText.score(40, color: RxColors.flare)),
            ),
            Text(w < 0 ? s.t('dom_no_points') : '${c.names[w]} ${s.t('dom_scores')}', style: RxText.body(13, color: RxColors.muted)),
            const SizedBox(height: 18),
            if (!c.online)
              RxButton(label: s.t('dom_next_round'), onPressed: c.nextRound)
            else
              Text(s.t('dom_next_soon'), style: RxText.body(13, color: RxColors.muted)),
          ]),
        ),
      ),
    );
  }
}

/// Match over: win with confetti and the prize, or a loss.
class _ResultView extends StatelessWidget {
  const _ResultView({required this.c, this.onPlayAgain});
  final DominoController c;
  final VoidCallback? onPlayAgain;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final r = c.result!;
    final won = r.won == true;
    final refunded = r.won == null;
    final reason = r.reason == 'finished' || r.reason.isEmpty ? '' : s.t('dom_reason_${r.reason}');
    return Container(
      color: const Color(0xCC000000),
      child: Stack(children: [
        if (won) const Positioned.fill(child: IgnorePointer(child: _Confetti())),
        Center(
          child: Padding(
            padding: const EdgeInsets.all(28),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              TweenAnimationBuilder<double>(
                tween: Tween(begin: 0.4, end: 1),
                duration: const Duration(milliseconds: 600),
                curve: Curves.elasticOut,
                builder: (_, t, ch) => Transform.scale(scale: t, child: ch),
                child: Text(
                  refunded ? s.t('dom_refunded') : (won ? s.t('dom_you_win') : s.t('dom_you_lose')),
                  textAlign: TextAlign.center,
                  style: RxText.display(44, color: won ? RxColors.flare : RxColors.bone, weight: FontWeight.w900),
                ),
              ),
              if (reason.isNotEmpty) ...[
                const SizedBox(height: 6),
                Text(reason, textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted)),
              ],
              const SizedBox(height: 14),
              Text('${r.scores[0]} — ${r.scores[1]}', style: RxText.score(26)),
              if (c.online && !refunded) ...[
                const SizedBox(height: 18),
                CoinAmount(won ? r.prize : -r.stake, size: 30, signed: true, color: won ? RxColors.win : RxColors.flare),
              ],
              const SizedBox(height: 28),
              if (!c.online && onPlayAgain != null) ...[
                RxButton(label: s.t('dom_play_again'), onPressed: onPlayAgain),
                const SizedBox(height: 10),
              ],
              RxButton(label: s.t('dom_back'), secondary: true, onPressed: () => Navigator.of(context).pop()),
            ]),
          ),
        ),
      ]),
    );
  }
}

class _Confetti extends StatefulWidget {
  const _Confetti();
  @override
  State<_Confetti> createState() => _ConfettiState();
}

class _ConfettiState extends State<_Confetti> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(seconds: 4))..forward();
  final _rnd = math.Random();
  late final List<List<double>> _bits = List.generate(90, (_) => [_rnd.nextDouble(), _rnd.nextDouble() * 0.4, 0.4 + _rnd.nextDouble() * 0.8, _rnd.nextDouble() * 6, _rnd.nextInt(4).toDouble()]);
  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(animation: _a, builder: (_, __) => CustomPaint(painter: _ConfettiPainter(_a.value, _bits)));
}

class _ConfettiPainter extends CustomPainter {
  _ConfettiPainter(this.t, this.bits);
  final double t;
  final List<List<double>> bits;
  static const _colors = [RxColors.flare, Color(0xFFF2EEE6), Color(0xFFE8C468), Color(0xFF3DDC84)];
  @override
  void paint(Canvas canvas, Size size) {
    for (final b in bits) {
      final y = (-0.1 - b[1] + t * b[2] * 1.6) * size.height;
      if (y < -20 || y > size.height + 20) continue;
      final x = b[0] * size.width + math.sin(t * 8 + b[3]) * 18;
      canvas.save();
      canvas.translate(x, y);
      canvas.rotate(t * 10 + b[3]);
      canvas.drawRect(const Rect.fromLTWH(-4, -2, 8, 4), Paint()..color = _colors[b[4].toInt()].withAlpha(((1 - t * 0.6) * 255).round()));
      canvas.restore();
    }
  }

  @override
  bool shouldRepaint(_ConfettiPainter o) => o.t != t;
}
