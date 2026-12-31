import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/look.dart';
import '../domino/domino_entry.dart';
import 'challenge_screen.dart';

/// Starts a challenge: the server pairs the player with someone waiting on the same game,
/// match type and entry, or keeps the challenge open while this screen searches.
Future<void> startChallenge(BuildContext context, {required String game, String? mode, required int stake}) async {
  final app = AppScope.read(context);
  LastGame.save(game, mode ?? '', stake);
  final Map<String, dynamic> res;
  try {
    res = await app.rpc('challenge_quick', {'game': game, 'stake': stake, if (mode != null) 'mode': mode});
  } catch (_) {
    // the answer may have been lost on the way after the search had started: find it again
    unawaited(app.refreshActive());
    rethrow;
  }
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

/// The last game searched for, kept on the phone for the one-tap "play your last game".
class LastGame {
  LastGame(this.game, this.mode, this.stake);
  final String game, mode;
  final int stake;
  static const _key = 'last_game_v1';

  static Future<void> save(String game, String mode, int stake) async {
    try {
      final p = await SharedPreferences.getInstance();
      await p.setStringList(_key, [game, mode, '$stake']);
    } catch (_) {}
  }

  static Future<LastGame?> load() async {
    try {
      final v = (await SharedPreferences.getInstance()).getStringList(_key);
      if (v == null || v.length != 3) return null;
      return LastGame(v[0], v[1], int.parse(v[2]));
    } catch (_) {
      return null;
    }
  }
}

/// Is the amount enough for this game, and is it in the wallet? Says so when not.
bool checkStake(BuildContext context, int min, int stake) {
  final s = context.s;
  final String? why = stake < min
      ? '${s.t('min_stake')} ${fmtIqd(min)} ${s.t('iqd_short')}'
      : AppScope.read(context).coins < stake
          ? s.t('not_enough')
          : null;
  if (why == null) return true;
  HapticFeedback.heavyImpact();
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(why)));
  return false;
}

/// The challenge request: who, what and how much, before any money is held.
Future<bool> confirmChallenge(BuildContext context, Map<String, dynamic> c) async {
  final app = AppScope.read(context);
  final id = '${c['game']}';
  final look = GameLook.of(id);
  final g = app.game(id);
  final stake = (c['stake'] as num? ?? 0).toInt();
  final creator = shownName((c['creator'] as Map?)?['username']);
  final modes = g?.modes.where((m) => m.id == c['mode']) ?? const [];
  final ok = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    backgroundColor: look.ground,
    builder: (ctx) {
      final s = ctx.s;
      Widget row(String label, Widget value) => Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Row(children: [Expanded(child: Text(label, style: RxText.body(15, weight: FontWeight.w600))), value]),
          );
      Widget side(String name, String avatar) => Expanded(
            child: Column(children: [
              Avatar(name: name, avatar: avatar, size: 66, ring: look.accent),
              const SizedBox(height: 6),
              Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(15, weight: FontWeight.w900)),
            ]),
          );
      return SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 18),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(s.t('req_title'), textAlign: TextAlign.center, style: RxText.display(28)),
            const SizedBox(height: 16),
            Row(children: [
              side(creator, ''),
              GameGlyph(id, size: 76),
              side(shownName(app.username), app.avatar),
            ]),
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              decoration: BoxDecoration(color: look.card, borderRadius: BorderRadius.circular(22)),
              child: Column(children: [
                row(gameLabel(ctx, id), Text(modes.isEmpty ? '' : modes.first.name(s.isAr), style: RxText.body(15, weight: FontWeight.w800))),
                if (stake > 0) ...[
                  row(s.t('req_you_pay'), CoinAmount(stake, size: 18)),
                  row(s.t('prize'), CoinAmount((c['prize'] as num? ?? 0).toInt(), size: 20, color: RxColors.gold)),
                  row(s.t('req_after'), CoinAmount(app.coins - stake, size: 16)),
                ] else
                  row(s.t('entry'), Text(s.t('bets_free'), style: RxText.body(16, weight: FontWeight.w900))),
              ]),
            ),
            if (stake > 0) ...[
              const SizedBox(height: 12),
              Text(s.t('req_note'), style: RxText.body(13, weight: FontWeight.w600)),
            ],
            const SizedBox(height: 16),
            SolidButton(key: const ValueKey('req_ok'), label: s.t('req_ok'), color: look.accent, ink: look.ink, height: 60, fontSize: 19, onTap: () => Navigator.pop(ctx, true)),
            const SizedBox(height: 8),
            SolidButton(label: MaterialLocalizations.of(ctx).cancelButtonLabel, outlined: true, height: 50, onTap: () => Navigator.pop(ctx, false)),
          ]),
        ),
      );
    },
  );
  return ok == true;
}

/// Accepts someone's open challenge from a list (after showing the request) and goes straight
/// to the game.
Future<void> acceptChallenge(BuildContext context, Map<String, dynamic> c) async {
  final app = AppScope.read(context);
  final stake = (c['stake'] ?? 0) as int;
  if (app.coins < stake) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('not_enough'))));
    return;
  }
  if (!await confirmChallenge(context, c) || !context.mounted) return;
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

class _SearchScreenState extends State<SearchScreen> with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  late final AnimationController _radar = AnimationController(vsync: this, duration: const Duration(milliseconds: 1500))..repeat();
  Timer? _poll, _tick;
  StreamSubscription? _notes;
  int _misses = 0; // checks in a row without an answer

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _check();
  }
  final _since = DateTime.now();
  bool _busy = false;
  bool _done = false;
  Map<String, dynamic>? _offer; // may a platform player come (bot_offer)
  bool _askedBot = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // the server says at once when somebody joined; asking every few seconds is the spare way
    _notes = AppScope.read(context).notifications.listen((n) {
      if (n['code'] == 120) _check();
    });
    _poll = Timer.periodic(const Duration(seconds: 3), (_) => _check());
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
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
    WidgetsBinding.instance.removeObserver(this);
    _notes?.cancel();
    _poll?.cancel();
    _tick?.cancel();
    _radar.dispose();
    super.dispose();
  }

  Future<void> _check() async {
    if (_done) return;
    try {
      final c = await AppScope.read(context).rpc('challenge_get', {'id': widget.id});
      if (!mounted || _done) return;
      _misses = 0;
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
    } catch (_) {
      if (mounted) setState(() => _misses++);
    }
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
        backgroundColor: RxColors.ink,
        body: Stack(fit: StackFit.expand, children: [
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(RxSpace.xl),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                const Spacer(),
                Center(
                  child: SizedBox(
                    width: 236,
                    height: 236,
                    child: AnimatedBuilder(
                      animation: _radar,
                      builder: (_, __) => CustomPaint(
                        painter: _RadarPainter(_radar.value),
                        child: Center(
                          child: Column(mainAxisSize: MainAxisSize.min, children: [
                            Directionality(textDirection: TextDirection.ltr, child: Text('$mm:$ss', style: RxText.mono(56).copyWith(height: 1.1))),
                            Text(s.t('waiting_for'), style: RxText.body(13, color: RxColors.muted, weight: FontWeight.w700)),
                          ]),
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: RxSpace.xl),
                Text(s.t(_misses > 1 ? 'search_offline' : 'searching'), textAlign: TextAlign.center, style: RxText.display(26)),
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
                ]),
                const SizedBox(height: RxSpace.l),
                Text(s.t(_misses > 1 ? 'search_offline_sub' : 'searching_sub'), textAlign: TextAlign.center, style: RxText.body(13, color: RxColors.muted)),
                // nobody yet in a dinar game: offer the platform's player, clearly named
                if (widget.stake > 0 && _offer?['money'] == true && _gameHasBots && waited.inMilliseconds > _waitMs) ...[
                  const SizedBox(height: RxSpace.l),
                  Container(
                    padding: const EdgeInsets.all(RxSpace.m),
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), color: RxColors.tint(0x14), border: Border.all(color: fade(RxColors.flare, 0.4))),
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
    final r = size.width / 2 - 8;
    final line = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 6
      ..strokeCap = StrokeCap.round;
    canvas.drawCircle(c, r, line..color = RxColors.tint(0x17));
    canvas.drawArc(Rect.fromCircle(center: c, radius: r), t * 2 * math.pi, 1.15, false, line..color = RxColors.bone);
  }

  @override
  bool shouldRepaint(_RadarPainter old) => old.t != t;
}
