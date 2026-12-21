import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../domino/domino_entry.dart';
import 'challenge_screen.dart';

/// Starts a challenge: the server pairs the player with someone waiting on the same game,
/// match type and entry, or keeps the challenge open while this screen searches.
Future<void> startChallenge(BuildContext context, {required String game, String? mode, required int stake}) async {
  final app = AppScope.read(context);
  final res = await app.rpc('challenge_quick', {'game': game, 'stake': stake, if (mode != null) 'mode': mode});
  await app.refreshProfile();
  if (!context.mounted) return;
  final ch = (res['challenge'] as Map).cast<String, dynamic>();
  final id = ch['id'] as String;
  if (res['adjusted'] == true) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${context.s.t('stake_adjusted')} ${res['stake']}')));
  }
  if (res['matched'] == true) {
    HapticFeedback.heavyImpact();
    final matchId = (ch['matchId'] ?? '') as String;
    if (matchId.isNotEmpty) {
      await openInAppMatch(context, game, matchId);
      return;
    }
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallengeScreen(id: id)));
  } else {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => SearchScreen(id: id, game: game, stake: stake)));
  }
}

/// Accepts someone's open challenge from a list and goes straight to the game.
Future<void> acceptChallenge(BuildContext context, Map<String, dynamic> c) async {
  final app = AppScope.read(context);
  final stake = (c['stake'] ?? 0) as int;
  if (app.coins < stake) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('not_enough'))));
    return;
  }
  try {
    HapticFeedback.mediumImpact();
    final res = await app.rpc('challenge_accept', {'id': c['id']});
    await app.refreshProfile();
    if (!context.mounted) return;
    final matchId = (res['matchId'] ?? '') as String;
    if (matchId.isNotEmpty) {
      await openInAppMatch(context, (c['game'] ?? '') as String, matchId);
    } else {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallengeScreen(id: c['id'] as String)));
    }
  } catch (e) {
    if (context.mounted) showError(context, e);
  }
}

class SearchScreen extends StatefulWidget {
  const SearchScreen({super.key, required this.id, required this.game, required this.stake});
  final String id;
  final String game;
  final int stake;
  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> with SingleTickerProviderStateMixin {
  late final AnimationController _radar = AnimationController(vsync: this, duration: const Duration(milliseconds: 2400))..repeat();
  Timer? _poll;
  final _since = DateTime.now();
  bool _busy = false;
  bool _done = false;
  Map<String, dynamic>? _offer; // may a platform player come (bot_offer)
  bool _askedBot = false;

  @override
  void initState() {
    super.initState();
    _poll = Timer.periodic(const Duration(seconds: 3), (_) => _check());
    AppScope.read(context).rpc('bot_offer', {}).then((o) {
      if (mounted) setState(() => _offer = o);
    }).catchError((_) => null);
  }

  int get _waitMs => ((_offer?['waitMs'] ?? 15000) as num).toInt();
  // dinar games: only the games the platform's players play for dinars (never the dice game)
  bool get _gameHasBots {
    final list = (widget.stake > 0 ? (_offer?['moneyGames'] ?? _offer?['games']) : _offer?['games']) as List? ?? const [];
    return list.contains(widget.game);
  }

  /// Free game: after the wait, a platform player comes by itself. Dinar game: only when the
  /// player taps "play the platform".
  Future<void> _bot({bool platform = false}) async {
    if (_askedBot || _done) return;
    _askedBot = true;
    try {
      final app = AppScope.read(context);
      final r = await app.rpc('quick_bot', {'id': widget.id, if (platform) 'platform': true});
      if (r['matched'] == true) {
        await app.refreshProfile();
        _check();
        return;
      }
    } catch (e) {
      if (platform && mounted) showError(context, e);
    }
    _askedBot = false;
  }

  @override
  void dispose() {
    _poll?.cancel();
    _radar.dispose();
    super.dispose();
  }

  Future<void> _check() async {
    if (_done) return;
    try {
      final c = await AppScope.read(context).rpc('challenge_get', {'id': widget.id});
      if (!mounted) return;
      final status = c['status'];
      if (status == 'open') {
        setState(() {}); // refresh the timer
        final waited = DateTime.now().difference(_since).inMilliseconds;
        if (widget.stake == 0 && _offer?['free'] == true && _gameHasBots && waited > _waitMs + 500) _bot();
        return;
      }
      _done = true;
      _poll?.cancel();
      if (status == 'live') HapticFeedback.heavyImpact();
      final matchId = (c['matchId'] ?? '') as String;
      if (status == 'live' && matchId.isNotEmpty) {
        await openInAppMatch(context, widget.game, matchId, replace: true);
        return;
      }
      if (!mounted) return;
      Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => ChallengeScreen(id: widget.id)));
    } catch (_) {}
  }

  Future<void> _cancel() async {
    setState(() => _busy = true);
    try {
      final app = AppScope.read(context);
      await app.rpc('challenge_cancel', {'id': widget.id});
      await app.refreshProfile();
      _done = true;
      if (mounted) Navigator.of(context).pop();
    } catch (e) {
      // the opponent may have joined at this very moment
      if (mounted) {
        setState(() => _busy = false);
        _check();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final g = app.game(widget.game);
    final waited = DateTime.now().difference(_since);
    final mm = waited.inMinutes.toString().padLeft(2, '0');
    final ss = (waited.inSeconds % 60).toString().padLeft(2, '0');
    final prize = widget.stake * 2 - (widget.stake * 2 * 5 ~/ 100);
    final free = widget.stake == 0;

    return PopScope(
      canPop: false,
      child: Scaffold(
        body: Stack(fit: StackFit.expand, children: [
          if (g != null) Opacity(opacity: 0.35, child: NetImage(g.background)),
          const DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xCC0E0F11), RxColors.ink]),
            ),
          ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(RxSpace.xl),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                const Spacer(),
                Center(
                  child: SizedBox(
                    width: 240,
                    height: 240,
                    child: AnimatedBuilder(
                      animation: _radar,
                      builder: (_, __) => CustomPaint(
                        painter: _RadarPainter(_radar.value),
                        child: Center(child: GameGlyph(widget.game, size: 84)),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: RxSpace.xl),
                Text(s.t('searching'), textAlign: TextAlign.center, style: RxText.display(26)),
                const SizedBox(height: 8),
                Text(g?.name(s.isAr) ?? '', textAlign: TextAlign.center, style: RxText.body(15, color: RxColors.muted)),
                const SizedBox(height: RxSpace.l),
                Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                  if (free)
                    _Stat(label: s.t('entry'), child: Text(s.t('free_game'), style: RxText.mono(16, color: RxColors.flare)))
                  else ...[
                    _Stat(label: s.t('entry'), child: CoinAmount(widget.stake, size: 16)),
                    const SizedBox(width: RxSpace.l),
                    _Stat(label: s.t('prize'), child: CoinAmount(prize, size: 16, color: RxColors.flare)),
                  ],
                  const SizedBox(width: RxSpace.l),
                  _Stat(label: s.t('waiting_for'), child: Text('$mm:$ss', style: RxText.mono(16))),
                ]),
                const SizedBox(height: RxSpace.l),
                Text(s.t('searching_sub'), textAlign: TextAlign.center, style: RxText.body(13, color: RxColors.muted)),
                // nobody yet in a dinar game: offer the platform's player, clearly named
                if (widget.stake > 0 && _offer?['money'] == true && _gameHasBots && waited.inMilliseconds > _waitMs) ...[
                  const SizedBox(height: RxSpace.l),
                  Container(
                    padding: const EdgeInsets.all(RxSpace.m),
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), color: const Color(0x14FFFFFF), border: Border.all(color: fade(RxColors.flare, 0.4))),
                    child: Column(children: [
                      Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                        const Icon(Icons.smart_toy_rounded, color: RxColors.flare, size: 20),
                        const SizedBox(width: 6),
                        Text(s.t('bot_title'), style: RxText.display(16)),
                      ]),
                      const SizedBox(height: 6),
                      Text(
                        widget.stake > ((_offer?['maxStake'] ?? 0) as num) ? '${s.t('bot_max')} ${fmtIqd(((_offer?['maxStake'] ?? 0) as num).toInt())}' : s.t('bot_sub'),
                        textAlign: TextAlign.center,
                        style: RxText.body(12.5, color: RxColors.muted),
                      ),
                      if (widget.stake <= ((_offer?['maxStake'] ?? 0) as num)) ...[
                        const SizedBox(height: 10),
                        RxButton(key: const ValueKey('play_platform'), label: s.t('bot_play'), icon: Icons.smart_toy_rounded, loading: _askedBot, onPressed: () => _bot(platform: true)),
                      ],
                    ]),
                  ),
                ],
                const Spacer(),
                RxButton(label: s.t('cancel_search'), secondary: true, loading: _busy, onPressed: _cancel),
              ]),
            ),
          ),
        ]),
      ),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.child});
  final String label;
  final Widget child;
  @override
  Widget build(BuildContext context) {
    return Column(children: [Text(label, style: RxText.label()), const SizedBox(height: 4), child]);
  }
}

class _RadarPainter extends CustomPainter {
  _RadarPainter(this.t);
  final double t;
  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final r = size.width / 2;
    final ring = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1
      ..color = RxColors.line;
    for (final f in [0.45, 0.7, 0.95]) {
      canvas.drawCircle(c, r * f, ring);
    }
    // three expanding pulses
    for (var i = 0; i < 3; i++) {
      final p = (t + i / 3) % 1.0;
      canvas.drawCircle(
        c,
        r * (0.35 + 0.65 * p),
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..color = RxColors.flare.withAlpha(((1 - p) * 160).round()),
      );
    }
    // sweeping beam
    final sweep = Paint()
      ..shader = SweepGradient(
        startAngle: 0,
        endAngle: math.pi / 2,
        colors: [RxColors.flare.withAlpha(0), RxColors.flare.withAlpha(90)],
        transform: GradientRotation(t * 2 * math.pi),
      ).createShader(Rect.fromCircle(center: c, radius: r));
    canvas.drawCircle(c, r * 0.95, sweep);
  }

  @override
  bool shouldRepaint(_RadarPainter old) => old.t != t;
}
