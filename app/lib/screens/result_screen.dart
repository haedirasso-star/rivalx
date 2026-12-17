import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'match_flow_screen.dart';

class ResultScreen extends StatefulWidget {
  const ResultScreen({
    super.key,
    required this.game,
    required this.result,
    required this.stake,
    required this.ratingBefore,
    required this.opponentName,
  });
  final String game;
  final Map<String, dynamic> result;
  final int stake;
  final int ratingBefore;
  final String opponentName;

  @override
  State<ResultScreen> createState() => _ResultScreenState();
}

class _ResultScreenState extends State<ResultScreen> with SingleTickerProviderStateMixin {
  int? _ratingAfter;
  late final AnimationController _in = AnimationController(vsync: this, duration: const Duration(milliseconds: 700))..forward();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    try {
      await app.refreshProfile();
      final r = ((app.profile?['ratings'] ?? {}) as Map)[widget.game] as Map?;
      if (mounted) setState(() => _ratingAfter = (r?['rating'] ?? widget.ratingBefore) as int);
    } catch (_) {}
  }

  @override
  void dispose() {
    _in.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final won = widget.result['winner'] == AppScope.read(context).userId;
    final prize = (widget.result['prize'] ?? 0) as int;
    final coinDelta = won ? prize - widget.stake : -widget.stake;
    final ratingDelta = _ratingAfter == null ? null : _ratingAfter! - widget.ratingBefore;
    final reason = (widget.result['reason'] ?? 'won') as String;
    final accent = won ? RxColors.flare : RxColors.muted;
    final rise = CurvedAnimation(parent: _in, curve: Curves.easeOutCubic);

    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(RxSpace.xl),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const Spacer(),
            AnimatedBuilder(
              animation: rise,
              builder: (_, child) => Opacity(
                opacity: rise.value,
                child: Transform.translate(offset: Offset(0, 40 * (1 - rise.value)), child: child),
              ),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(s.gameName(widget.game), style: RxText.label()),
                const SizedBox(height: 8),
                Text(s.t(won ? 'victory' : 'defeat'), style: RxText.display(64, color: accent, weight: FontWeight.w900)),
                const SizedBox(height: 6),
                Text(
                  won && reason != 'won' ? s.t('reason_$reason') : '${s.t('vs')} ${widget.opponentName}',
                  style: RxText.body(15, color: RxColors.muted),
                ),
              ]),
            ),
            const SizedBox(height: RxSpace.xxl),
            Row(children: [
              Expanded(
                child: Panel(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(s.t('coins'), style: RxText.label()),
                    const SizedBox(height: 10),
                    CoinAmount(coinDelta, size: 28, signed: true, color: coinDelta > 0 ? RxColors.win : RxColors.bone),
                  ]),
                ),
              ),
              const SizedBox(width: RxSpace.m),
              Expanded(
                child: Panel(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(s.t('rating'), style: RxText.label()),
                    const SizedBox(height: 10),
                    Directionality(
                      textDirection: TextDirection.ltr,
                      child: Text(
                        ratingDelta == null ? '…' : '${ratingDelta >= 0 ? '+' : ''}$ratingDelta',
                        style: RxText.mono(28, color: (ratingDelta ?? 0) > 0 ? RxColors.win : RxColors.bone),
                      ),
                    ),
                    if (_ratingAfter != null) Text('$_ratingAfter', style: RxText.body(12, color: RxColors.muted)),
                  ]),
                ),
              ),
            ]),
            const Spacer(),
            RxButton(
              label: s.t('rematch'),
              onPressed: () => Navigator.of(context).pushReplacement(
                MaterialPageRoute(builder: (_) => MatchFlowScreen(game: widget.game, stake: widget.stake)),
              ),
            ),
            const SizedBox(height: RxSpace.m),
            RxButton(label: s.t('home'), secondary: true, onPressed: () => Navigator.of(context).pop()),
          ]),
        ),
      ),
    );
  }
}
