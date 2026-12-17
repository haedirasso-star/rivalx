import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/controller.dart' show Emote, emoteIds, emoteGlyph;
import '../domino/sfx.dart';
import '../widgets/common.dart';
import 'board.dart';
import 'controller.dart';
import 'engine.dart';

/// The tawla table: both players, the board, the dice and the reactions.
class TawlaTableScreen extends StatefulWidget {
  const TawlaTableScreen({super.key, required this.controller, this.onPlayAgain});
  final TawlaController controller;
  final VoidCallback? onPlayAgain;
  @override
  State<TawlaTableScreen> createState() => _TawlaTableScreenState();
}

class _TawlaTableScreenState extends State<TawlaTableScreen> {
  final _sfx = DominoSfx();
  TawlaView? _prev;
  String? _banner;
  Timer? _bannerTimer;
  Timer? _clock;
  StreamSubscription<Emote>? _emoteSub;
  final List<(int, int, String)> _bubbles = []; // (n, seat, id)
  int _bubbleSeq = 0;
  DateTime _lastEmote = DateTime(2000);
  bool _resultSounded = false;
  int _lastTick = -1;

  TawlaController get c => widget.controller;

  @override
  void initState() {
    super.initState();
    c.addListener(_onChange);
    _emoteSub = c.emotes.listen(_onEmote);
    _clock = Timer.periodic(const Duration(milliseconds: 250), (_) => _tickClock());
  }

  @override
  void dispose() {
    c.removeListener(_onChange);
    _emoteSub?.cancel();
    _clock?.cancel();
    _bannerTimer?.cancel();
    _sfx.dispose();
    super.dispose();
  }

  void _say(String text) {
    _bannerTimer?.cancel();
    setState(() => _banner = text);
    _bannerTimer = Timer(const Duration(milliseconds: 1500), () {
      if (mounted) setState(() => _banner = null);
    });
  }

  void _onChange() {
    if (!mounted) return;
    final s = context.s;
    final v = c.view;
    final p = _prev;
    if (v != null && p != null && v.moveNo != p.moveNo) {
      final l = v.last;
      if (l != null && (l.kind == 'roll' || l.kind == 'blocked')) {
        _sfx.play('tw_roll');
        if (l.seat == v.seat) HapticFeedback.lightImpact();
        if (l.kind == 'blocked') _say(l.seat == v.seat ? s.t('tw_you_blocked') : '${c.names[l.seat]} ${s.t('tw_is_blocked')}');
        if (l.dice.length == 2 && l.dice[0] == l.dice[1]) _say('${s.t('tw_doubles')} ${l.dice[0]}×4');
      }
      if (l != null && l.kind == 'move' && l.hit) _say(s.t('tw_hit'));
      if (v.myTurn && !p.myTurn) HapticFeedback.selectionClick();
    }
    if (v != null && p != null && (p.phase == 'roll' || p.phase == 'move') && (v.phase == 'round_over' || v.phase == 'game_over')) {
      _sfx.play('round');
    }
    if (v != null && p != null && v.gameNo != p.gameNo) _say('${s.t('tw_game')} ${v.gameNo}');
    if (c.result != null && !_resultSounded) {
      _resultSounded = true;
      _sfx.play(c.result!.won == true ? 'win' : 'lose');
      HapticFeedback.heavyImpact();
    }
    _prev = v;
    setState(() {});
  }

  void _tickClock() {
    final d = c.deadline;
    final v = c.view;
    if (d == null || v == null || !v.myTurn) return;
    final sec = (d.difference(DateTime.now()).inMilliseconds / 1000).ceil();
    if (sec <= 5 && sec >= 1 && sec != _lastTick) {
      _lastTick = sec;
      _sfx.play('tick', volume: 0.6);
    }
    if (mounted) setState(() {});
  }

  void _onEmote(Emote e) {
    if (!mounted) return;
    final b = (++_bubbleSeq, e.seat, e.id);
    setState(() => _bubbles.add(b));
    Timer(const Duration(milliseconds: 2600), () {
      if (mounted) setState(() => _bubbles.remove(b));
    });
  }

  Future<void> _pickEmote() async {
    final id = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: RxColors.surface,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: GridView.count(
            crossAxisCount: 6,
            shrinkWrap: true,
            mainAxisSpacing: 10,
            crossAxisSpacing: 10,
            children: [
              for (final id in emoteIds)
                GestureDetector(
                  onTap: () => Navigator.pop(ctx, id),
                  child: Container(
                    decoration: BoxDecoration(color: RxColors.surface2, borderRadius: BorderRadius.circular(16)),
                    alignment: Alignment.center,
                    child: Text(emoteGlyph[id]!, style: const TextStyle(fontSize: 30)),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
    if (id == null || DateTime.now().difference(_lastEmote).inMilliseconds < 2000) return;
    _lastEmote = DateTime.now();
    c.sendEmote(id);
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

  Future<void> _back() async {
    if (await _confirmLeave()) {
      await c.leave();
      if (mounted) Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = c.view;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _back();
      },
      child: Scaffold(
        backgroundColor: const Color(0xFF120B07),
        body: Stack(children: [
          const Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: RadialGradient(center: Alignment(0, -0.2), radius: 1.1, colors: [Color(0xFF3A2416), Color(0xFF120B07)]),
              ),
            ),
          ),
          SafeArea(
            child: Column(children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 4, 12, 0),
                child: Row(children: [
                  IconButton(onPressed: _back, icon: const BackButtonIcon(), color: RxColors.bone),
                  Text(s.t('game_tawla'), style: RxText.display(20)),
                  const Spacer(),
                  if (v != null) _Pill(text: v.target > 1 ? '${s.t('tw_game')} ${v.gameNo} · ${v.scores[v.seat]}-${v.scores[v.other]}' : s.t('tw_one_game'), color: RxColors.bone),
                  const SizedBox(width: 6),
                  _Pill(text: c.online ? '${s.t('prize')} ${c.prize}' : s.t('dom_practice'), color: c.online ? RxColors.flare : RxColors.win),
                ]),
              ),
              if (v != null) _Strip(c: c, seat: v.other),
              Expanded(
                child: v == null
                    ? Center(child: Text(s.t('dom_waiting'), style: RxText.body(15, weight: FontWeight.w700)))
                    : Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                        child: Stack(children: [
                          Positioned.fill(child: TawlaBoard(view: v, onMove: c.move, onSound: (n) => _sfx.play(n))),
                          // dice and the roll button sit in the middle strip
                          Positioned.fill(
                            child: IgnorePointer(
                              ignoring: !(v.myTurn && v.phase == 'roll'),
                              child: Center(child: _Middle(v: v, onRoll: c.roll)),
                            ),
                          ),
                        ]),
                      ),
              ),
              if (v != null) _Strip(c: c, seat: v.seat, onEmote: _pickEmote),
              const SizedBox(height: 6),
            ]),
          ),
          if (_banner != null) Positioned.fill(child: IgnorePointer(child: Center(child: _BannerBox(text: _banner!)))),
          for (final b in _bubbles)
            if (v != null)
              Positioned(
                key: ValueKey('b${b.$1}'),
                left: 0,
                right: 0,
                top: b.$2 == v.seat ? null : 120,
                bottom: b.$2 == v.seat ? 110 : null,
                child: IgnorePointer(child: Center(child: _Bubble(id: b.$3, up: b.$2 == v.seat))),
              ),
          if (v != null && v.phase == 'round_over' && c.result == null) Positioned.fill(child: _GameSummary(c: c, v: v)),
          if (c.result != null) Positioned.fill(child: _Result(c: c, onPlayAgain: widget.onPlayAgain)),
          if (v != null && c.online && !c.opponentConnected && c.result == null)
            Positioned(left: 0, right: 0, top: 90, child: Center(child: _Pill(text: s.t('dom_opponent_left'), color: RxColors.gold))),
        ]),
      ),
    );
  }
}

class _Middle extends StatelessWidget {
  const _Middle({required this.v, required this.onRoll});
  final TawlaView v;
  final VoidCallback onRoll;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    if (v.myTurn && v.phase == 'roll') {
      return GestureDetector(
        onTap: () {
          HapticFeedback.mediumImpact();
          onRoll();
        },
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 26, vertical: 14),
          decoration: BoxDecoration(
            gradient: RxColors.playGradient,
            borderRadius: BorderRadius.circular(30),
            boxShadow: [BoxShadow(color: RxColors.flare.withAlpha(120), blurRadius: 24)],
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            const Text('🎲', style: TextStyle(fontSize: 22)),
            const SizedBox(width: 8),
            Text(s.t('tw_roll'), style: RxText.body(17, color: Colors.white, weight: FontWeight.w900)),
          ]),
        ),
      );
    }
    if (v.rolled.length == 2 && (v.phase == 'move' || (v.last?.kind == 'blocked'))) {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(color: const Color(0x66000000), borderRadius: BorderRadius.circular(18)),
        child: TwDice(rolled: v.rolled, remaining: v.dice, rollKey: v.last?.kind == 'roll' || v.last?.kind == 'blocked' ? v.moveNo : -1, size: 38),
      );
    }
    return const SizedBox.shrink();
  }
}

class _Strip extends StatelessWidget {
  const _Strip({required this.c, required this.seat, this.onEmote});
  final TawlaController c;
  final int seat;
  final VoidCallback? onEmote;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = c.view!;
    final active = v.turn == seat && (v.phase == 'roll' || v.phase == 'move');
    final d = c.deadline;
    final progress = active && d != null ? (d.difference(DateTime.now()).inMilliseconds / c.turnTotal.inMilliseconds).clamp(0.0, 1.0) : 0.0;
    final me = seat == v.seat;
    final name = seat < c.names.length ? c.names[seat] : '';
    final avatar = seat < c.avatars.length ? c.avatars[seat] : '';
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
      child: Row(children: [
        SizedBox(
          width: 50,
          height: 50,
          child: Stack(alignment: Alignment.center, children: [
            if (active)
              SizedBox(
                width: 50,
                height: 50,
                child: d == null
                    ? const CircularProgressIndicator(strokeWidth: 2.5, color: RxColors.flare)
                    : CircularProgressIndicator(value: progress, strokeWidth: 3, backgroundColor: const Color(0x33FFFFFF), color: progress < 0.25 ? const Color(0xFFFF3B30) : RxColors.flare),
              ),
            Avatar(name: name, avatar: avatar, size: 40, ring: Colors.transparent),
          ]),
        ),
        const SizedBox(width: 10),
        Container(
          width: 14,
          height: 14,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: RadialGradient(colors: me ? const [Colors.white, Color(0xFFB3AA98)] : const [Color(0xFF5A5A62), Color(0xFF060608)]),
            border: Border.all(color: const Color(0xCCD4A64A), width: 1.5),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Directionality(textDirection: TextDirection.ltr, child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(15, weight: FontWeight.w800))),
            Text(
              active ? (me ? (v.phase == 'roll' ? s.t('tw_your_roll') : s.t('tw_your_move')) : s.t('dom_thinking')) : '${s.t('tw_pips')} ${v.pips[me ? 0 : 1]} · ${s.t('tw_off')} ${v.off[me ? 0 : 1]}/15',
              style: RxText.body(12, color: active ? RxColors.flare : const Color(0xB3F4F1EA), weight: FontWeight.w700),
            ),
          ]),
        ),
        if (onEmote != null)
          GestureDetector(
            onTap: onEmote,
            child: Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(color: const Color(0x55000000), shape: BoxShape.circle, border: Border.all(color: const Color(0x22FFFFFF))),
              alignment: Alignment.center,
              child: const Text('😀', style: TextStyle(fontSize: 21)),
            ),
          ),
        const SizedBox(width: 8),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
          decoration: BoxDecoration(color: const Color(0x55000000), borderRadius: BorderRadius.circular(10)),
          child: Column(children: [
            Text(s.t('dom_points'), style: RxText.body(10, color: const Color(0x99F4F1EA))),
            Text('${v.scores[seat]}', style: RxText.score(20)),
          ]),
        ),
      ]),
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill({required this.text, required this.color});
  final String text;
  final Color color;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(color: const Color(0x66000000), borderRadius: BorderRadius.circular(20), border: Border.all(color: color.withAlpha(110))),
        child: Text(text, style: RxText.body(12, color: color, weight: FontWeight.w700)),
      );
}

class _BannerBox extends StatelessWidget {
  const _BannerBox({required this.text});
  final String text;
  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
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
          ),
          child: Text(text, style: RxText.display(18)),
        ),
      );
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.id, required this.up});
  final String id;
  final bool up;
  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 2500),
      builder: (_, t, __) {
        final pop = t < 0.15 ? Curves.easeOutBack.transform(t / 0.15) : 1.0;
        final fade = t > 0.75 ? 1 - (t - 0.75) / 0.25 : 1.0;
        return Opacity(
          opacity: fade.clamp(0.0, 1.0),
          child: Transform.translate(
            offset: Offset(0, (up ? -1 : 1) * 60 * Curves.easeOut.transform(t)),
            child: Transform.rotate(
              angle: math.sin(t * math.pi * 6) * 0.12 * (1 - t),
              child: Transform.scale(
                scale: 0.3 + 0.9 * pop,
                child: Container(
                  padding: const EdgeInsets.all(14),
                  decoration: const BoxDecoration(shape: BoxShape.circle, color: Color(0xCC0E0F11)),
                  child: Text(emoteGlyph[id] ?? '🙂', style: const TextStyle(fontSize: 46)),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _GameSummary extends StatelessWidget {
  const _GameSummary({required this.c, required this.v});
  final TawlaController c;
  final TawlaView v;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final iWon = v.roundWinner == v.seat;
    final kind = v.roundPoints >= 3 ? s.t('tw_double_mars') : (v.roundPoints == 2 ? s.t('tw_mars') : s.t('tw_plain_win'));
    return Container(
      color: const Color(0x99000000),
      alignment: Alignment.center,
      padding: const EdgeInsets.all(24),
      child: Container(
        padding: const EdgeInsets.all(22),
        decoration: BoxDecoration(color: const Color(0xF2121418), borderRadius: BorderRadius.circular(20), border: Border.all(color: (iWon ? RxColors.win : RxColors.flare).withAlpha(120))),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(iWon ? s.t('dom_game_won') : s.t('dom_game_lost'), style: RxText.display(24, color: iWon ? RxColors.win : RxColors.bone)),
          const SizedBox(height: 8),
          Text(kind, style: RxText.body(15, color: RxColors.gold, weight: FontWeight.w800)),
          const SizedBox(height: 10),
          Text('+${v.roundPoints}', style: RxText.score(42, color: RxColors.flare)),
          Text('${v.scores[v.seat]} — ${v.scores[v.other]}', style: RxText.score(22)),
          const SizedBox(height: 16),
          if (!c.online) RxButton(label: s.t('tw_next_game'), onPressed: c.nextGame) else Text(s.t('dom_next_soon'), style: RxText.body(13, color: RxColors.muted)),
        ]),
      ),
    );
  }
}

class _Result extends StatelessWidget {
  const _Result({required this.c, this.onPlayAgain});
  final TawlaController c;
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
      alignment: Alignment.center,
      padding: const EdgeInsets.all(28),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        TweenAnimationBuilder<double>(
          tween: Tween(begin: 0.4, end: 1),
          duration: const Duration(milliseconds: 600),
          curve: Curves.elasticOut,
          builder: (_, t, ch) => Transform.scale(scale: t, child: ch),
          child: Text(refunded ? s.t('dom_refunded') : (won ? s.t('dom_you_win') : s.t('dom_you_lose')), style: RxText.display(44, color: won ? RxColors.flare : RxColors.bone)),
        ),
        if (reason.isNotEmpty) Text(reason, textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted)),
        const SizedBox(height: 12),
        Text('${r.scores[0]} — ${r.scores[1]}', style: RxText.score(26)),
        if (c.online && !refunded) ...[
          const SizedBox(height: 16),
          CoinAmount(won ? r.prize : -r.stake, size: 30, signed: true, color: won ? RxColors.win : RxColors.flare),
        ],
        const SizedBox(height: 26),
        if (!c.online && onPlayAgain != null) ...[RxButton(label: s.t('dom_play_again'), onPressed: onPlayAgain), const SizedBox(height: 10)],
        RxButton(label: s.t('dom_back'), secondary: true, onPressed: () => Navigator.of(context).pop()),
      ]),
    );
  }
}
