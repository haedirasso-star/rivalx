import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../widgets/dice_hand.dart';
import '../widgets/game_audio.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/controller.dart' show Emote, emoteIds, emoteGlyph;
import '../domino/sfx.dart';
import '../widgets/common.dart';
import '../widgets/media.dart' show LiveDot;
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
  static bool _autoRoll = false;
  bool _shaking = false; // my hand is shaking the dice before the throw

  /// The dice rattle in my hand for a moment, then the throw goes to the game.
  Future<void> _handRoll() async {
    if (_shaking) return;
    setState(() => _shaking = true);
    _sfx.play('tw_shake');
    await Future.delayed(const Duration(milliseconds: 900));
    if (!mounted) return;
    setState(() => _shaking = false);
    final now = c.view;
    if (now != null && now.myTurn && now.phase == 'roll') c.roll();
  }
  int _autoRolledFor = -1;

  TawlaController get c => widget.controller;

  @override
  void initState() {
    super.initState();
    c.addListener(_onChange);
    _emoteSub = c.emotes.listen(_onEmote);
    _clock = Timer.periodic(const Duration(milliseconds: 250), (_) => _tickClock());
    // the board is played sideways, full screen, like watching a film
    SystemChrome.setPreferredOrientations([DeviceOrientation.landscapeLeft, DeviceOrientation.landscapeRight]);
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
    WidgetsBinding.instance.addPostFrameCallback((_) => _maybeAutoRoll());
  }

  void _maybeAutoRoll() {
    final v = c.view;
    if (!_autoRoll || v == null || !v.myTurn || v.phase != 'roll' || _autoRolledFor == v.moveNo) return;
    _autoRolledFor = v.moveNo;
    Timer(const Duration(milliseconds: 550), () {
      final now = c.view;
      if (mounted && now != null && now.myTurn && now.phase == 'roll') _handRoll();
    });
  }

  @override
  void dispose() {
    c.removeListener(_onChange);
    _emoteSub?.cancel();
    _clock?.cancel();
    _bannerTimer?.cancel();
    _sfx.dispose();
    SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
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
        if (l.seat == v.seat) HapticFeedback.lightImpact();
        if (l.kind == 'blocked') _say(l.seat == v.seat ? s.t('tw_you_blocked') : '${c.names[l.seat]} ${s.t('tw_is_blocked')}');
        if (l.dice.length == 2 && l.dice[0] == l.dice[1]) _say('${s.t('tw_doubles')} ${l.dice[0]}×4');
      }
      if (l != null && l.kind == 'move' && l.hit) _say(s.t('tw_hit'));
      if (v.myTurn && !p.myTurn) HapticFeedback.selectionClick();
    }
    if (v != null && p != null && (p.phase == 'roll' || p.phase == 'move' || p.phase == 'confirm') && (v.phase == 'round_over' || v.phase == 'game_over')) {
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
    _maybeAutoRoll();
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
    if (c.result != null || !c.online || (c.view?.spectator ?? false)) return true;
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
        backgroundColor: const Color(0xFF0D1626),
        body: Stack(children: [
          // the owner's tawla scene behind the board, darkened so the board stays the focus
          Positioned.fill(child: Image.asset('assets/scenes/tawla_bg.jpg', fit: BoxFit.cover)),
          const Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: RadialGradient(center: Alignment(0, 0.1), radius: 1.0, colors: [Color(0x22000000), Color(0x73000000)]),
              ),
            ),
          ),
          SafeArea(
            child: v == null
                ? Center(child: Text(s.t('dom_waiting'), style: RxText.body(15, weight: FontWeight.w700)))
                : LayoutBuilder(builder: (context, box) {
                    final side = (box.maxWidth * 0.13).clamp(92.0, 136.0);
                    // like a real table: the opponent on the left, me on the right, in any language
                    return Directionality(textDirection: TextDirection.ltr, child: Row(children: [
                      SizedBox(width: side, child: _Side(c: c, seat: v.other, onBack: _back)),
                      Expanded(
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 6),
                          child: Center(
                            child: AspectRatio(
                              aspectRatio: 1.62,
                              child: Stack(children: [
                                Positioned.fill(child: TawlaBoard(view: v, onMove: c.move, onSound: (n) => _sfx.play(n))),
                                if (_shaking)
                                  Positioned.fill(
                                    child: LayoutBuilder(
                                      builder: (_, box) => Align(
                                        alignment: const Alignment(0.45, 0.85),
                                        child: SizedBox(
                                          width: box.maxHeight * 0.34,
                                          height: box.maxHeight * 0.44,
                                          child: TweenAnimationBuilder<double>(
                                            tween: Tween(begin: 0, end: 1),
                                            duration: const Duration(milliseconds: 900),
                                            builder: (_, t, __) => DiceHand(shake: t),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                if (v.myTurn && (v.phase == 'confirm' || v.canUndo))
                                  Positioned(
                                    right: 0,
                                    left: 0,
                                    top: 0,
                                    bottom: 0,
                                    child: Align(
                                      alignment: const Alignment(0.62, 0),
                                      child: Row(mainAxisSize: MainAxisSize.min, children: [
                                        if (v.canUndo) _PillButton(label: s.t('tw_undo'), icon: Icons.undo_rounded, gold: true, onTap: c.undo),
                                        if (v.phase == 'confirm') ...[
                                          const SizedBox(width: 8),
                                          _PillButton(label: s.t('tw_done'), icon: Icons.check_rounded, onTap: () {
                                            HapticFeedback.mediumImpact();
                                            c.done();
                                          }),
                                        ],
                                      ]),
                                    ),
                                  ),
                              ]),
                            ),
                          ),
                        ),
                      ),
                      SizedBox(
                        width: side,
                        child: _Side(
                          c: c,
                          seat: v.seat,
                          onEmote: _pickEmote,
                          onRoll: v.myTurn && v.phase == 'roll' ? () {
                            HapticFeedback.mediumImpact();
                            _handRoll();
                          } : null,
                          autoRoll: _autoRoll,
                          onAutoRoll: (on) {
                            setState(() => _autoRoll = on);
                            _maybeAutoRoll();
                          },
                        ),
                      ),
                    ]));
                  }),
          ),
          if (v != null && v.spectator)
            Positioned(top: MediaQuery.of(context).padding.top + 8, left: 0, right: 0, child: IgnorePointer(child: Center(child: Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: const Color(0xCC000000), borderRadius: BorderRadius.circular(14)), child: Row(mainAxisSize: MainAxisSize.min, children: [const LiveDot(size: 6), Text('${context.s.t('watching')} · ${v.watchers}', style: RxText.body(12, weight: FontWeight.w800))]))))),
          if (_banner != null) Positioned.fill(child: IgnorePointer(child: Center(child: _BannerBox(text: _banner!)))),
          for (final b in _bubbles)
            if (v != null)
              Positioned(
                key: ValueKey('b${b.$1}'),
                top: 70,
                left: b.$2 == v.seat ? null : 20,
                right: b.$2 == v.seat ? 20 : null,
                child: IgnorePointer(child: _Bubble(id: b.$3, up: false)),
              ),
          if (v != null && v.phase == 'round_over' && c.result == null) Positioned.fill(child: _GameSummary(c: c, v: v)),
          if (c.result != null) Positioned.fill(child: _Result(c: c, onPlayAgain: widget.onPlayAgain)),
          if (v != null && c.online && !c.opponentConnected && c.result == null)
            Positioned(left: 0, right: 0, top: 10, child: Center(child: _Pill(text: s.t('dom_opponent_left'), color: RxColors.gold))),
        ]),
      ),
    );
  }
}

class _PillButton extends StatelessWidget {
  const _PillButton({required this.label, required this.icon, required this.onTap, this.gold = false});
  final String label;
  final IconData icon;
  final VoidCallback onTap;
  final bool gold;
  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: TweenAnimationBuilder<double>(
          tween: Tween(begin: 0.7, end: 1),
          duration: const Duration(milliseconds: 260),
          curve: Curves.easeOutBack,
          builder: (_, t, ch) => Transform.scale(scale: t, child: ch),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
            decoration: BoxDecoration(
              gradient: LinearGradient(colors: gold ? const [Color(0xFFFFD66B), Color(0xFFC8901E)] : const [Color(0xFF5BE37A), Color(0xFF1E9A43)]),
              borderRadius: BorderRadius.circular(22),
              border: Border.all(color: Colors.white.withAlpha(140), width: 1.2),
              boxShadow: const [BoxShadow(color: Color(0x88000000), blurRadius: 10, offset: Offset(0, 4))],
            ),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(icon, size: 20, color: gold ? const Color(0xFF3A2400) : Colors.white),
              const SizedBox(width: 6),
              Text(label, style: RxText.body(15, color: gold ? const Color(0xFF3A2400) : Colors.white, weight: FontWeight.w900)),
            ]),
          ),
        ),
      );
}

/// One player's column beside the board: picture with the turn clock, name, pips, and for me
/// the dice button, auto-roll and reactions.
class _Side extends StatelessWidget {
  const _Side({required this.c, required this.seat, this.onBack, this.onEmote, this.onRoll, this.autoRoll = false, this.onAutoRoll});
  final TawlaController c;
  final int seat;
  final VoidCallback? onBack, onEmote, onRoll;
  final bool autoRoll;
  final ValueChanged<bool>? onAutoRoll;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final v = c.view!;
    final me = seat == v.seat;
    final idx = me ? 0 : 1;
    final active = v.turn == seat && (v.phase == 'roll' || v.phase == 'move' || v.phase == 'confirm');
    final d = c.deadline;
    final progress = active && d != null ? (d.difference(DateTime.now()).inMilliseconds / c.turnTotal.inMilliseconds).clamp(0.0, 1.0) : 0.0;
    final name = seat < c.names.length ? c.names[seat] : '';
    final avatar = seat < c.avatars.length ? c.avatars[seat] : '';
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      child: Column(children: [
        if (!me)
          Row(children: [
            _RoundIcon(icon: Icons.arrow_back_rounded, onTap: onBack),
            const Spacer(),
            _Pill(text: c.online ? '${s.t('prize')} ${c.prize}' : s.t('dom_practice'), color: c.online ? RxColors.gold : RxColors.win),
          ]),
        if (!me) ...[
          const SizedBox(height: 6),
          Align(alignment: AlignmentDirectional.centerStart, child: GameAudioBar(matchId: c is OnlineTawla ? (c as OnlineTawla).matchId : null)),
        ]
        else
          const SizedBox(height: 8),
        const Spacer(),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
          decoration: BoxDecoration(
            color: active ? const Color(0xFF1E8A3C) : const Color(0xFF1B3A6B),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: const Color(0x55FFFFFF)),
          ),
          child: Directionality(textDirection: TextDirection.ltr, child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(13, weight: FontWeight.w800))),
        ),
        const SizedBox(height: 6),
        SizedBox(
          width: 64,
          height: 64,
          child: Stack(alignment: Alignment.center, children: [
            Container(
              width: 60,
              height: 60,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                boxShadow: active ? [BoxShadow(color: const Color(0xFF55E06E).withAlpha(160), blurRadius: 18, spreadRadius: 2)] : null,
              ),
            ),
            if (active)
              SizedBox(
                width: 64,
                height: 64,
                child: d == null
                    ? DecoratedBox(decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: const Color(0xFF55E06E), width: 3)))
                    : CircularProgressIndicator(value: progress, strokeWidth: 4, backgroundColor: const Color(0x33FFFFFF), color: progress < 0.25 ? const Color(0xFFFF3B30) : const Color(0xFF55E06E)),
              ),
            Avatar(name: name, avatar: avatar, size: 52, ring: const Color(0xFF2B5296)),
          ]),
        ),
        const SizedBox(height: 6),
        _Stat(label: s.t('tw_pips'), value: '${v.pips[idx]}'),
        _Stat(label: s.t('tw_off'), value: '${v.off[idx]}/15'),
        if (v.target > 1) _Stat(label: s.t('tw_game'), value: '${v.scores[seat]}'),
        const Spacer(),
        if (me) ...[
          _DiceButton(v: v, onRoll: onRoll),
          const SizedBox(height: 6),
          GestureDetector(
            onTap: () => onAutoRoll?.call(!autoRoll),
            child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              Container(
                width: 20,
                height: 20,
                decoration: BoxDecoration(
                  color: autoRoll ? const Color(0xFF1E8A3C) : const Color(0x22FFFFFF),
                  borderRadius: BorderRadius.circular(5),
                  border: Border.all(color: const Color(0xAAFFFFFF)),
                ),
                child: autoRoll ? const Icon(Icons.check, size: 15, color: Colors.white) : null,
              ),
              const SizedBox(width: 6),
              Text(s.t('tw_auto_roll'), style: RxText.body(12, weight: FontWeight.w700)),
            ]),
          ),
          const SizedBox(height: 6),
          GestureDetector(
            onTap: onEmote,
            child: Container(
              width: 54,
              height: 36,
              decoration: BoxDecoration(
                gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFFD66B), Color(0xFFC8901E)]),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFF7A5516), width: 1.5),
              ),
              alignment: Alignment.center,
              child: const Icon(Icons.add_reaction_outlined, size: 21, color: Color(0xFF3A2400)),
            ),
          ),
        ] else
          const SizedBox(height: 8),
      ]),
    );
  }
}

class _RoundIcon extends StatelessWidget {
  const _RoundIcon({required this.icon, this.onTap});
  final IconData icon;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(color: const Color(0x33FFFFFF), borderRadius: BorderRadius.circular(10)),
          child: Icon(icon, size: 20, color: RxColors.bone),
        ),
      );
}

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value});
  final String label, value;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 3),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          Text('$label ', style: RxText.body(11, color: const Color(0xB3F4F1EA), weight: FontWeight.w700)),
          Text(value, style: RxText.score(14)),
        ]),
      );
}

/// The dice box under my picture: glows when it is time to roll; tap it to throw.
class _DiceButton extends StatefulWidget {
  const _DiceButton({required this.v, required this.onRoll});
  final TawlaView v;
  final VoidCallback? onRoll;
  @override
  State<_DiceButton> createState() => _DiceButtonState();
}

class _DiceButtonState extends State<_DiceButton> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 800))..repeat(reverse: true);
  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final on = widget.onRoll != null;
    final vals = widget.v.rolled.length == 2 && widget.v.turn == widget.v.seat ? widget.v.rolled : const [5, 6];
    return GestureDetector(
      onTap: widget.onRoll,
      child: AnimatedBuilder(
        animation: _a,
        builder: (_, ch) => Transform.scale(scale: on ? 1 + _a.value * 0.06 : 1, child: ch),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          decoration: BoxDecoration(
            color: const Color(0xFF16233A),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: on ? const Color(0xFFFFD66B) : const Color(0x55D9A35A), width: on ? 2 : 1.2),
            boxShadow: on ? [BoxShadow(color: const Color(0xFFFFD66B).withAlpha(120), blurRadius: 16)] : null,
          ),
          child: Opacity(
            opacity: on ? 1 : 0.55,
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              DieFace(value: vals[0], size: 30),
              const SizedBox(width: 6),
              DieFace(value: vals[1], size: 30),
            ]),
          ),
        ),
      ),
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
          child: Text(refunded ? s.t('dom_refunded') : ((c.view?.spectator ?? false) ? '${c.names[won ? (c.view?.seat ?? 0) : 1 - (c.view?.seat ?? 0)]} ${s.t('won_word')}' : (won ? s.t('dom_you_win') : s.t('dom_you_lose'))), style: RxText.display(44, color: won ? RxColors.flare : RxColors.bone)),
        ),
        if (reason.isNotEmpty) Text(reason, textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted)),
        const SizedBox(height: 12),
        Text('${r.scores[0]} — ${r.scores[1]}', style: RxText.score(26)),
        if (c.online && !refunded && !(c.view?.spectator ?? false)) ...[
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
