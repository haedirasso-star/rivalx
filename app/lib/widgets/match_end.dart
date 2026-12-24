import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/controller.dart' show DominoResult;
import 'common.dart';
import 'rematch.dart';

/// How every game ends: the last move is seen, then the winner is announced, the prize is
/// counted up and confirmed once the server says the money has moved, and the next game is one
/// tap away.
class MatchEnd extends StatefulWidget {
  const MatchEnd({
    super.key,
    required this.result,
    required this.me,
    required this.names,
    required this.avatars,
    required this.game,
    this.matchId,
    this.scores = const [],
    this.spectator = false,
    this.detail,
    this.onPlayAgain,
    this.onShown,
  });

  final DominoResult result;
  final int me; // my seat: names and avatars are by seat
  final List<String> names, avatars;
  final String game;
  final String? matchId; // null against the computer
  final List<int> scores; // mine, theirs
  final bool spectator;
  final Widget? detail;
  final VoidCallback? onPlayAgain;
  final ValueChanged<bool>? onShown;

  @override
  State<MatchEnd> createState() => _MatchEndState();
}

class _MatchEndState extends State<MatchEnd> {
  bool _shown = false, _settled = false;
  Timer? _t;

  bool get _money => widget.matchId != null && !widget.spectator && widget.result.stake > 0;

  @override
  void initState() {
    super.initState();
    // the last move is watched to its end; an ending without a move is told at once
    final wait = widget.result.reason == 'finished' ? 1300 : 250;
    _t = Timer(Duration(milliseconds: wait), () {
      if (!mounted) return;
      HapticFeedback.heavyImpact();
      setState(() => _shown = true);
      widget.onShown?.call(widget.result.won == true);
    });
    if (_money) WidgetsBinding.instance.addPostFrameCallback((_) => _confirm());
  }

  /// Asks the server until the result is written, then reads the wallet: only then is the prize
  /// called delivered.
  Future<void> _confirm() async {
    final app = AppScope.read(context);
    for (var i = 0; i < 60 && mounted; i++) {
      try {
        final r = await app.rpc('match_result', {'matchId': widget.matchId});
        if (r['over'] == true) {
          await app.refreshProfile();
          if (mounted) setState(() => _settled = true);
          return;
        }
      } catch (_) {}
      await Future.delayed(Duration(seconds: i < 5 ? 1 : 4));
    }
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  String _at(List<String> l, int seat) => seat >= 0 && seat < l.length ? l[seat] : '';

  @override
  Widget build(BuildContext context) {
    if (!_shown) return const AbsorbPointer(child: SizedBox.expand());
    final s = context.s;
    final r = widget.result;
    final won = r.won == true, nobody = r.won == null;
    final me = widget.me, other = 1 - me;
    final reason = r.reason == 'finished' || r.reason.isEmpty ? '' : s.t('dom_reason_${r.reason}');
    final title = nobody
        ? s.t('dom_refunded')
        : widget.spectator
            ? '${s.t('end_winner')}: ${_at(widget.names, won ? me : other)}'
            : (won ? s.t('dom_you_win') : s.t('dom_you_lose'));
    final scores = widget.scores.length == 2 ? widget.scores : null;
    final panel = widget.matchId != null && !widget.spectator ? RematchPanel(game: widget.game, matchId: widget.matchId!, stake: r.stake) : null;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 280),
      builder: (_, t, child) => Opacity(opacity: t, child: child),
      child: Container(
        color: const Color(0xDB000000),
        child: Stack(children: [
          if (won && !widget.spectator) const Positioned.fill(child: IgnorePointer(child: Confetti())),
          ResultLayout(
            panel: panel,
            info: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 340),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                TweenAnimationBuilder<double>(
                  tween: Tween(begin: 0.4, end: 1),
                  duration: const Duration(milliseconds: 600),
                  curve: Curves.elasticOut,
                  builder: (_, t, ch) => Transform.scale(scale: t, child: ch),
                  child: FittedBox(child: Text(title, maxLines: 1, style: RxTextDark.display(40, color: won ? RxDark.gold : RxDark.bone, weight: FontWeight.w900))),
                ),
                if (reason.isNotEmpty) Text(reason, textAlign: TextAlign.center, style: RxTextDark.body(13.5, color: RxDark.muted)),
                const SizedBox(height: 12),
                Row(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
                  _Side(name: _at(widget.names, me), avatar: _at(widget.avatars, me), score: scores?[0], winner: won, tag: s.t('end_winner')),
                  const SizedBox(width: 26),
                  _Side(name: _at(widget.names, other), avatar: _at(widget.avatars, other), score: scores?[1], winner: r.won == false, tag: s.t('end_winner')),
                ]),
                if (widget.detail != null) ...[const SizedBox(height: 12), widget.detail!],
                if (_money) ...[const SizedBox(height: 14), _Prize(result: r, settled: _settled, balance: AppScope.of(context).coins)],
                if (panel == null) ...[
                  const SizedBox(height: 20),
                  if (widget.onPlayAgain != null) ...[RxButton(label: s.t('dom_play_again'), onPressed: widget.onPlayAgain), const SizedBox(height: 10)],
                  RxButton(label: s.t('dom_back'), secondary: true, onPressed: () => Navigator.of(context).pop()),
                ],
              ]),
            ),
          ),
        ]),
      ),
    );
  }
}

/// One player: the winner under a cup with a gold ring, the other one quieter.
class _Side extends StatelessWidget {
  const _Side({required this.name, required this.avatar, required this.score, required this.winner, required this.tag});
  final String name, avatar, tag;
  final int? score;
  final bool winner;
  @override
  Widget build(BuildContext context) => SizedBox(
        width: 112,
        child: Column(children: [
          SizedBox(
            height: 24,
            child: winner
                ? Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    const Icon(Icons.emoji_events_rounded, size: 19, color: RxDark.gold),
                    const SizedBox(width: 4),
                    Text(tag, style: RxTextDark.body(13, color: RxDark.gold, weight: FontWeight.w800)),
                  ])
                : null,
          ),
          const SizedBox(height: 4),
          Opacity(opacity: winner ? 1 : .6, child: Avatar(name: name, avatar: avatar, size: 60, ring: winner ? RxDark.gold : null)),
          const SizedBox(height: 5),
          Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, textDirection: TextDirection.ltr, style: RxTextDark.body(14, color: winner ? RxDark.bone : RxDark.muted, weight: FontWeight.w800)),
          if (score != null) Text('$score', style: RxTextDark.score(24, color: winner ? RxDark.gold : RxDark.bone)),
        ]),
      );
}

/// What happened to the money, in one place.
class _Prize extends StatelessWidget {
  const _Prize({required this.result, required this.settled, required this.balance});
  final DominoResult result;
  final bool settled;
  final int balance;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final won = result.won == true, nobody = result.won == null;
    final amount = nobody ? result.stake : (won ? result.prize : result.stake);
    final color = won ? RxDark.win : (nobody ? RxDark.bone : RxDark.flare);
    final gets = won || nobody;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
      decoration: BoxDecoration(color: const Color(0xFF15161A), borderRadius: BorderRadius.circular(18), border: Border.all(color: color.withAlpha(110))),
      child: Column(children: [
        Text(s.t(won ? 'end_prize' : (nobody ? 'end_back' : 'end_entry')), style: RxTextDark.body(13, color: RxDark.muted, weight: FontWeight.w700)),
        TweenAnimationBuilder<double>(
          tween: Tween(begin: 0, end: amount.toDouble()),
          duration: const Duration(milliseconds: 1100),
          curve: Curves.easeOutCubic,
          builder: (_, v, __) => CoinAmount(gets ? v.round() : -v.round(), size: 30, signed: true, color: color),
        ),
        const SizedBox(height: 4),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          if (!settled)
            const SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2, color: RxDark.gold))
          else if (gets)
            const Icon(Icons.check_circle_rounded, size: 17, color: RxDark.win),
          const SizedBox(width: 6),
          Flexible(
            child: Text(
              !settled ? s.t('end_paying') : '${gets ? '${s.t('end_paid')} · ' : ''}${s.t('end_balance')} ${fmtIqd(balance)}',
              textAlign: TextAlign.center,
              style: RxTextDark.body(13, color: settled && gets ? RxDark.bone : RxDark.muted, weight: FontWeight.w700),
            ),
          ),
        ]),
      ]),
    );
  }
}

/// Counts down to the round the server starts by itself.
class NextRoundIn extends StatefulWidget {
  const NextRoundIn(this.at, {super.key});
  final DateTime? at;
  @override
  State<NextRoundIn> createState() => _NextRoundInState();
}

class _NextRoundInState extends State<NextRoundIn> {
  late final Timer _t = Timer.periodic(const Duration(milliseconds: 250), (_) => setState(() {}));

  @override
  void initState() {
    super.initState();
    _t;
  }

  @override
  void dispose() {
    _t.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final at = widget.at;
    final left = at == null ? 0 : (at.difference(DateTime.now()).inMilliseconds / 1000).ceil();
    final s = context.s;
    return Text(left > 0 ? '${s.t('end_next_in')} $left' : s.t('dom_next_soon'), style: RxTextDark.body(14, color: RxDark.muted, weight: FontWeight.w700));
  }
}

class Confetti extends StatefulWidget {
  const Confetti({super.key});
  @override
  State<Confetti> createState() => _ConfettiState();
}

class _ConfettiState extends State<Confetti> with SingleTickerProviderStateMixin {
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
  static const _colors = [RxDark.flare, Color(0xFFF2EEE6), Color(0xFFE8C468), Color(0xFF3DDC84)];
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
