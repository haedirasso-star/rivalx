import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../core/i18n.dart';
import '../core/match_link.dart';
import '../core/theme.dart';
import 'common.dart' show fmtIqd;
import 'look.dart';

/// The ring around the picture of the player in turn. It counts down by itself and repaints
/// only itself, so the table under it is left alone.
class TurnRing extends StatefulWidget {
  const TurnRing({super.key, required this.deadline, required this.total, required this.size, this.stroke = 3, this.color = RxDark.gold, this.frozen = false});
  final DateTime? deadline;
  final Duration total;
  final double size, stroke;
  final Color color;

  /// The table waits for someone: the clock stands still.
  final bool frozen;
  @override
  State<TurnRing> createState() => _TurnRingState();
}

class _TurnRingState extends State<TurnRing> {
  final _left = ValueNotifier<double>(1);
  Timer? _t;

  @override
  void initState() {
    super.initState();
    _tick();
    _t = Timer.periodic(const Duration(milliseconds: 200), (_) => _tick());
  }

  void _tick() {
    final d = widget.deadline;
    if (widget.frozen) return;
    _left.value = d == null || widget.total.inMilliseconds <= 0 ? 1 : (d.difference(DateTime.now()).inMilliseconds / widget.total.inMilliseconds).clamp(0.0, 1.0);
  }

  @override
  void dispose() {
    _t?.cancel();
    _left.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => RepaintBoundary(child: CustomPaint(size: Size.square(widget.size), painter: _RingPainter(_left, widget.stroke, widget.color)));
}

class _RingPainter extends CustomPainter {
  _RingPainter(this.left, this.stroke, this.color) : super(repaint: left);
  final ValueNotifier<double> left;
  final double stroke;
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final r = Rect.fromLTWH(stroke / 2, stroke / 2, size.width - stroke, size.height - stroke);
    final p = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(r, 0, math.pi * 2, false, p..color = const Color(0x33FFFFFF));
    canvas.drawArc(r, -math.pi / 2, math.pi * 2 * left.value, false, p..color = left.value < 0.25 ? const Color(0xFFFF3B30) : color);
  }

  @override
  bool shouldRepaint(_RingPainter o) => o.color != color || o.stroke != stroke;
}

/// What the game is played for, on every table in the same words: the prize large, and under it what
/// each player put in. [wide]: on one line, where there is no height to spare.
class StakePlate extends StatelessWidget {
  const StakePlate({super.key, required this.stake, required this.prize, this.wide = false});
  final int stake, prize;
  final bool wide;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    const ink = Color(0xFF2B1A00);
    final free = stake <= 0 && prize <= 0;
    final big = free ? Text(s.t('stake_free'), style: RxTextDark.body(16, color: ink, weight: FontWeight.w900)) : Text('${fmtIqd(prize)} ${s.t('iqd_short')}', style: RxTextDark.body(wide ? 19 : 20, color: ink, weight: FontWeight.w900));
    final small = [
      if (!free) Text(s.t('prize'), style: RxTextDark.body(12.5, color: ink, weight: FontWeight.w800)),
    ];
    final entry = stake > 0 ? Text('${s.t('entry')} ${fmtIqd(stake)} ${s.t('each_player')}', style: RxTextDark.body(12.5, color: ink, weight: FontWeight.w700)) : null;
    return Semantics(
      label: free ? s.t('stake_free') : '${s.t('prize')} ${fmtIqd(prize)}، ${s.t('entry')} ${fmtIqd(stake)}',
      excludeSemantics: true,
      child: Container(
        padding: EdgeInsets.symmetric(horizontal: wide ? 14 : 8, vertical: wide ? 5 : 6),
        decoration: BoxDecoration(
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFFFFE9A8), Color(0xFFF2C04C), Color(0xFFD59A26)]),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: const Color(0xFFFFF3CC), width: 1),
          boxShadow: const [BoxShadow(color: Color(0x80000000), blurRadius: 8, offset: Offset(0, 3))],
        ),
        child: Directionality(
          textDirection: s.isAr ? TextDirection.rtl : TextDirection.ltr,
          child: wide
              ? FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    const Icon(Icons.emoji_events_rounded, size: 21, color: ink),
                    const SizedBox(width: 6),
                    for (final x in small) ...[x, const SizedBox(width: 6)],
                    big,
                    if (entry != null) ...[Container(width: 1.5, height: 18, margin: const EdgeInsets.symmetric(horizontal: 10), color: const Color(0x552B1A00)), entry],
                  ]),
                )
              : Column(mainAxisSize: MainAxisSize.min, children: [
                  // each line as large as the plate allows, the prize the largest
                  for (final x in small) FittedBox(fit: BoxFit.scaleDown, child: x),
                  FittedBox(fit: BoxFit.scaleDown, child: big),
                  if (stake > 0) ...[
                    Container(height: 1, margin: const EdgeInsets.symmetric(vertical: 3), color: const Color(0x552B1A00)),
                    FittedBox(fit: BoxFit.scaleDown, child: Text('${s.t('entry')} ${fmtIqd(stake)}', style: RxTextDark.body(14, color: ink, weight: FontWeight.w800))),
                  ],
                ]),
        ),
      ),
    );
  }
}

String _mmss(Duration d) => '${d.inMinutes}:${(d.inSeconds % 60).toString().padLeft(2, '0')}';

/// What the player sees when a line drops: mine (the game is safe, coming back) or the
/// rival's (how long the table still waits). Goes on top of every table.
class TableWatch extends StatefulWidget {
  const TableWatch({super.key, required this.link});
  final MatchLink? link;
  @override
  State<TableWatch> createState() => _TableWatchState();
}

class _TableWatchState extends State<TableWatch> {
  Timer? _t;

  @override
  void initState() {
    super.initState();
    widget.link?.addListener(_changed);
    _changed();
  }

  bool get _busy {
    final l = widget.link;
    return l != null && !l.done && (l.rivalAway || (!l.online && l.everOnline));
  }

  void _changed() {
    // the countdown only runs while it is on screen
    if (_busy) {
      _t ??= Timer.periodic(const Duration(seconds: 1), (_) => mounted ? setState(() {}) : null);
    } else {
      _t?.cancel();
      _t = null;
    }
    if (mounted) WidgetsBinding.instance.addPostFrameCallback((_) => mounted ? setState(() {}) : null);
  }

  @override
  void dispose() {
    widget.link?.removeListener(_changed);
    _t?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.link;
    if (l == null || !_busy) return const SizedBox.shrink();
    final s = context.s;
    if (!l.online) {
      return ColoredBox(
        color: const Color(0xB3000000),
        child: Center(
          child: Container(
            constraints: const BoxConstraints(maxWidth: 340),
            margin: const EdgeInsets.all(24),
            padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 20),
            decoration: BoxDecoration(color: const Color(0xFF161618), borderRadius: BorderRadius.circular(20)),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              const SizedBox(width: 30, height: 30, child: CircularProgressIndicator(strokeWidth: 3, color: RxDark.gold)),
              const SizedBox(height: 14),
              Text(s.t('ln_me_title'), textAlign: TextAlign.center, style: RxTextDark.body(18, weight: FontWeight.w800)),
              const SizedBox(height: 4),
              Text(s.t('ln_me_sub'), textAlign: TextAlign.center, style: RxTextDark.body(14, color: RxDark.muted)),
            ]),
          ),
        ),
      );
    }
    final until = l.waits[1 - l.seat]!;
    final left = until.difference(DateTime.now());
    return IgnorePointer(
      child: SafeArea(
        child: Align(
          alignment: const Alignment(0, -0.55),
          child: Container(
            margin: const EdgeInsets.symmetric(horizontal: 24),
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
            decoration: BoxDecoration(color: const Color(0xF2161618), borderRadius: BorderRadius.circular(18), border: Border.all(color: const Color(0x80F5C451))),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              const Icon(Icons.wifi_off_rounded, color: RxDark.gold, size: 24),
              const SizedBox(width: 12),
              Flexible(
                child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.t('ln_rival_title'), style: RxTextDark.body(15, weight: FontWeight.w800)),
                  Text(s.t('ln_rival_sub'), style: RxTextDark.body(12.5, color: RxDark.muted)),
                ]),
              ),
              const SizedBox(width: 14),
              Directionality(textDirection: TextDirection.ltr, child: Text(_mmss(left.isNegative ? Duration.zero : left), style: RxTextDark.mono(20, color: RxDark.gold))),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Leaving a game that is still on: stay, step out for a moment, or give up. Returns true
/// when the table should close.
Future<bool> askToLeave(BuildContext context, MatchLink link) async {
  final s = context.s;
  final what = await showModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    backgroundColor: RxDark.surface,
    builder: (ctx) => SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 18),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(s.t('lv_title'), textAlign: TextAlign.center, style: RxTextDark.display(22)),
              const SizedBox(height: 6),
              Text(s.t('lv_sub'), textAlign: TextAlign.center, style: RxTextDark.body(14, color: RxDark.muted)),
              const SizedBox(height: 16),
              SolidButton(label: s.t('lv_stay'), color: RxDark.flare, ink: Colors.white, onTap: () => Navigator.pop(ctx, 'stay')),
              const SizedBox(height: 8),
              SolidButton(label: s.t('lv_later'), color: RxDark.surface2, ink: Colors.white, onTap: () => Navigator.pop(ctx, 'later')),
              const SizedBox(height: 4),
              TextButton(key: const ValueKey('resign'), onPressed: () => Navigator.pop(ctx, 'resign'), child: Text(s.t('lv_resign'), style: RxTextDark.body(15, color: RxDark.flare2, weight: FontWeight.w700))),
            ]),
          ),
        ),
      ),
    ),
  );
  if (what == 'resign') {
    link.resign(); // the result comes back like any other end of the game
    return false;
  }
  return what == 'later';
}
