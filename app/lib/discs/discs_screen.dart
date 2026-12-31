import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../widgets/game_audio.dart';
import '../widgets/table_kit.dart';
import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/controller.dart' show DominoResult;
import '../domino/sfx.dart';
import '../tawla/board.dart' show DieFace;
import '../widgets/common.dart';
import '../widgets/dice3d.dart';
import '../widgets/match_end.dart';
import 'engine.dart';
import 'table_view.dart';
import 'online.dart';

/// A dice game against a person (or the platform's player), played on the server.
Future<void> openDiscsMatch(BuildContext context, String matchId, {bool replace = false}) async {
  final app = AppScope.read(context);
  final link = OnlineDiscs(app: app, matchId: matchId);
  link.connect();
  final route = MaterialPageRoute<void>(builder: (_) => DiscsScreen(need: 1, myName: app.username, myAvatar: app.avatar, botName: '', online: link));
  if (replace) {
    await Navigator.of(context).pushReplacement(route);
  } else {
    await Navigator.of(context).push(route);
  }
  Future.delayed(const Duration(seconds: 2), link.dispose);
  await app.refreshProfile();
}

Future<void> openDiscsPractice(BuildContext context, {required int level, required int need}) async {
  final app = AppScope.read(context);
  await Navigator.of(context).push(MaterialPageRoute<void>(
    builder: (_) => DiscsScreen(need: need, myName: app.username, myAvatar: app.avatar, botName: const ['Rookie Bot', 'Pro Bot', 'Master Bot'][level.clamp(0, 2)]),
  ));
}

/// The dice game against the computer.
class DiscsScreen extends StatefulWidget {
  const DiscsScreen({super.key, required this.need, required this.myName, required this.myAvatar, required this.botName, this.online});
  final int need;
  final String myName, myAvatar, botName;

  /// Set for a game on the server: throws come from the server, the other seat is a person.
  final OnlineDiscs? online;
  @override
  State<DiscsScreen> createState() => _DiscsScreenState();
}

class _DiscsScreenState extends State<DiscsScreen> with TickerProviderStateMixin {
  final _sfx = DominoSfx();
  final _rnd = math.Random();
  late DiscsEngine _e;
  List<int> _shown = [-1, -1, -1]; // what the table shows (moves once the dice have settled)
  DiceThrowPlan? _plan;
  double _side = 320;
  bool _busy = false;
  int _shaker = -1; // whose cup is shaking (-1 none)
  String? _result;
  int _resultSeat = 0;
  Color _resultColor = RxDark.bone;
  Timer? _botTimer;
  late final AnimationController _shake = AnimationController(vsync: this, duration: const Duration(milliseconds: 450));

  // online: the server's views, played one after another so every throw is seen
  final List<Map<String, dynamic>> _queue = [];
  StreamSubscription? _vSub, _oSub;
  int _seat = 0; // my seat on the server (the table always shows me at the bottom, as seat 0)
  int _need = 1;
  int _seenMoves = -1;
  String _rivalName = '';
  bool _spectator = false; // looking on: seat 0 is a player, not me
  String _seatName = '', _seatAvatar = '';
  String _rivalAvatar = '';
  bool _started = false;
  Map<String, dynamic>? _over;
  bool _waitingThrow = false;

  bool get _online => widget.online != null;
  String get _myName => _spectator ? _seatName : widget.myName;
  String get _myAvatar => _spectator ? _seatAvatar : widget.myAvatar;

  @override
  void initState() {
    super.initState();
    _need = widget.need;
    _e = DiscsEngine(widget.need, _rnd);
    GameOrientation.enter(portrait: true);
    if (_online) {
      _vSub = widget.online!.views.stream.listen((v) {
        _queue.add(v);
        _pump();
      });
      _oSub = widget.online!.over.stream.listen((o) {
        _over = o;
        if (mounted) setState(() {});
      });
    } else {
      _scheduleBot();
    }
  }

  int _stake = 0, _prize = 0;

  /// A server view in the table's own terms (me = seat 0).
  int _flip(int s) => s < 0 ? s : (_seat == 0 ? s : 1 - s);

  void _apply(Map<String, dynamic> v) {
    _seat = (v['seat'] as num?)?.toInt() ?? 0;
    _need = (v['need'] as num?)?.toInt() ?? 1;
    final names = (v['names'] as List?) ?? const ['', ''];
    final avatars = (v['avatars'] as List?) ?? const ['', ''];
    _rivalName = shownName(names.length > 1 ? names[1 - _seat] : '');
    _spectator = v['spectator'] == true;
    _stake = (v['stake'] as num?)?.toInt() ?? 0;
    _prize = (v['prize'] as num?)?.toInt() ?? 0;
    _seatName = shownName(names.length > 1 ? names[_seat] : '');
    _seatAvatar = '${avatars.length > 1 ? avatars[_seat] : ''}';
    // dinar games: the platform's players are marked as such
    final bots = (v['bots'] as List?) ?? const [];
    if (bots.length > 1) {
      if (bots[1 - _seat] == true) _rivalName = '🤖 $_rivalName';
      if (bots[_seat] == true) _seatName = '🤖 $_seatName';
    }
    _rivalAvatar = '${avatars.length > 1 ? avatars[1 - _seat] : ''}';
    _started = v['started'] == true;
    if (!_started) return;
    final sign = _seat == 0 ? 1 : -1;
    final w = [for (final x in (v['wins'] as List? ?? const [0, 0])) (x as num).toInt()];
    _e
      ..score = ((v['score'] as num?)?.toInt() ?? 0) * sign
      ..turn = _flip((v['turn'] as num?)?.toInt() ?? 0)
      ..phase = (v['phase'] ?? 'roll') as String
      ..dice = [for (final x in (v['dice'] as List? ?? const [])) (x as num).toInt()]
      ..lastSeat = _flip((v['lastSeat'] as num?)?.toInt() ?? -1)
      ..lastGain = (v['lastGain'] as num?)?.toInt() ?? 0
      ..wins = _seat == 0 ? w : [w[1], w[0]]
      ..roundNo = (v['roundNo'] as num?)?.toInt() ?? 1
      ..roundWinner = _flip((v['roundWinner'] as num?)?.toInt() ?? -1)
      ..winner = _flip((v['winner'] as num?)?.toInt() ?? -1)
      ..moves = (v['moves'] as num?)?.toInt() ?? 0
      ..extra = v['extra'] == true;
    _e.moved = [for (var k = 0; k < 3; k++) if (_shown[k] != _e.owner[k]) k];
  }

  Future<void> _pump() async {
    if (_busy || _queue.isEmpty || !mounted) return;
    final v = _queue.removeAt(0);
    final moves = (v['moves'] as num?)?.toInt() ?? 0;
    final threw = v['started'] == true && moves > _seenMoves && _seenMoves >= 0 && ((v['lastSeat'] as num?)?.toInt() ?? -1) >= 0 && (v['dice'] as List? ?? const []).isNotEmpty;
    final first = _seenMoves < 0;
    if (moves >= _seenMoves) _seenMoves = moves;
    if (threw && !first) {
      await _throw(_flip((v['lastSeat'] as num).toInt()), server: v);
    } else {
      _apply(v);
      setState(() => _shown = List.of(_e.owner));
    }
    _pump();
  }

  @override
  void dispose() {
    _vSub?.cancel();
    _oSub?.cancel();
    widget.online?.leave();
    GameOrientation.leave();
    _botTimer?.cancel();
    _shake.dispose();
    _sfx.dispose();
    super.dispose();
  }

  void _restart() {
    setState(() {
      _e = DiscsEngine(widget.need, _rnd);
      _shown = [-1, -1, -1];
      _result = null;
      _plan = null;
    });
    _scheduleBot();
  }

  /// My throw online: the cup shakes while the server throws.
  Future<void> _tapThrow() async {
    if (!_online) return _throw(0);
    if (_busy || _waitingThrow || _e.phase != 'roll' || _e.turn != 0) return;
    _waitingThrow = true;
    HapticFeedback.mediumImpact();
    setState(() => _shaker = 0);
    widget.online!.roll();
    await _shake.forward(from: 0);
    // the result arrives as a view and is played by _pump
    if (_waitingThrow && mounted) {
      Future.delayed(const Duration(seconds: 4), () {
        if (_waitingThrow && mounted) setState(() => _waitingThrow = false);
      });
    }
  }

  void _scheduleBot() {
    if (_online) return;
    _botTimer?.cancel();
    if (_e.phase == 'roll' && _e.turn == 1) {
      _botTimer = Timer(Duration(milliseconds: 800 + _rnd.nextInt(600)), () => _throw(1));
    }
  }

  /// Shake the cup, tip it, and the dice roll across the table.
  Future<void> _throw(int p, {Map<String, dynamic>? server}) async {
    if (server == null && (_busy || _e.phase != 'roll' || _e.turn != p)) return;
    _busy = true;
    setState(() {
      _result = null;
      _plan = null;
      _shaker = p;
    });
    if (p == 0 && !_waitingThrow) HapticFeedback.mediumImpact();
    if (!_waitingThrow) {
        await _shake.forward(from: 0);
    }
    _waitingThrow = false;
    if (!mounted) return;
    if (server != null) {
      _apply(server); // the server threw these dice
    } else {
      _e.roll(p);
    }
    final g = DiscsGeom(_side);
    final plan = DiceThrowPlan.simulate(
      area: g.play,
      from: p == 0 ? AxisDirection.down : AxisDirection.up,
      values: List.of(_e.dice),
      size: g.die,
      seed: _rnd.nextInt(1 << 30),
      start: g.throwStart(p == 0),
      aim: g.throwAim(p == 0),
    );
    setState(() {
      _shaker = -1;
      _plan = plan;
    });
    await Future.delayed(Duration(milliseconds: (plan.length / 120 * 1000).round() + 120));
    if (!mounted) return;
    // the result, written above the player who threw
    final s = context.s;
    final gain = _e.lastGain;
    setState(() {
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
    } else if (_e.extra) {
      // a winning throw: the same player throws again
      setState(() {
        _resultSeat = p;
        _result = s.t('mb_free_throw');
        _resultColor = const Color(0xFFF5C451);
      });
      HapticFeedback.mediumImpact();
      await Future.delayed(const Duration(milliseconds: 700));
      if (!mounted) return;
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

  /// A game on the server is never left by a stray tap.
  Future<void> _back() async {
    final link = widget.online?.link;
    if (link != null && _over == null && !_spectator && !await askToLeave(context, link)) return;
    if (mounted) Navigator.of(context).pop();
  }

  void _rules() {
    final s = context.s;
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: RxDark.surface,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(s.t('ds_rules_title'), style: RxTextDark.display(20)),
            const SizedBox(height: 10),
            const _RuleRow(pairs: [[6, 6], [5, 5], [3, 3]], text: '+2', color: Color(0xFF4ADE80)),
            const _RuleRow(pairs: [[5, 6]], text: '+1', color: Color(0xFF4ADE80)),
            const _RuleRow(pairs: [[1, 1], [2, 2], [4, 4]], text: '−2', color: Color(0xFFFF6B5A)),
            const _RuleRow(pairs: [[1, 2]], text: '−1', color: Color(0xFFFF6B5A)),
            const SizedBox(height: 8),
            Text(s.t('ds_rule_free'), style: RxTextDark.body(13.5, color: const Color(0xFFF5C451), weight: FontWeight.w800)),
            const SizedBox(height: 6),
            Text(s.t('ds_rule_win'), style: RxTextDark.body(14, weight: FontWeight.w700)),
          ]),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final myTurn = !_spectator && _e.phase == 'roll' && _e.turn == 0 && !_busy && !_waitingThrow && (!_online || _started);
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (did, _) {
        if (!did) _back();
      },
      child: Scaffold(
      backgroundColor: const Color(0xFF0B0806),
      body: Stack(children: [
        // a warm lamp over the table in a dark room
        const Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(gradient: RadialGradient(center: Alignment(0, -0.05), radius: 0.9, colors: [Color(0xFF3A2614), Color(0xFF120B06), Color(0xFF060403)])),
          ),
        ),
        SafeArea(
          child: LayoutBuilder(builder: (context, outer) {
            final top = Row(children: [
              IconButton(onPressed: _back, icon: const BackButtonIcon(), color: RxDark.bone),
              Expanded(child: Text(s.t('game_discs3'), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxTextDark.display(18))),
              GameAudioBar(link: widget.online?.link),
              if (_online && !_spectator) ...[const SizedBox(width: 6), MicButton(link: widget.online!.link, size: 38)],
              const SizedBox(width: 8),
              if (_need > 1) Directionality(textDirection: TextDirection.ltr, child: Text('${_e.wins[0]} - ${_e.wins[1]}', style: RxTextDark.score(16))),
              const SizedBox(width: 10),
              GestureDetector(
                onTap: _rules,
                child: Container(
                  width: 34,
                  height: 34,
                  decoration: BoxDecoration(color: const Color(0x26FFFFFF), borderRadius: BorderRadius.circular(10), border: Border.all(color: const Color(0x33FFFFFF))),
                  child: const Icon(Icons.info_outline_rounded, size: 19, color: RxDark.bone),
                ),
              ),
            ]);
            final plate = _online && _started ? Padding(padding: const EdgeInsets.fromLTRB(12, 4, 12, 4), child: StakePlate(stake: _stake, prize: _prize, wide: true)) : const SizedBox.shrink();
            final bot = _Player(name: _online ? _rivalName : widget.botName, avatar: _online ? _rivalAvatar : 'robot', discs: _shown.where((o) => o == 1).length, active: _e.phase == 'roll' && _e.turn == 1 || _shaker == 1);
            final me = _Player(name: _myName, avatar: _myAvatar, discs: _shown.where((o) => o == 0).length, active: (_spectator ? _e.phase == 'roll' && _e.turn == 0 : myTurn) || _shaker == 0, me: !_spectator);
            final table = LayoutBuilder(builder: (context, box) {
              // a tall table, 1 : 1.4
              _side = box.maxWidth < box.maxHeight / DiscsGeom.aspect ? box.maxWidth : box.maxHeight / DiscsGeom.aspect;
              return Center(child: _table());
            });
            final Widget throwButton = _spectator ? const SizedBox.shrink() : ThrowButton(
              label: s.t('ds_throw'),
              enabled: myTurn,
              busy: _waitingThrow,
              onPressed: _tapThrow,
            );
            if (outer.maxWidth > outer.maxHeight) {
              // sideways: the players and buttons on the side, the table in the middle
              final side = (outer.maxWidth * 0.3).clamp(240.0, 320.0);
              return Row(children: [
                SizedBox(width: side, child: Column(children: [top, plate, bot, const Spacer(), me, Padding(padding: const EdgeInsets.fromLTRB(16, 4, 16, 12), child: throwButton)])),
                Expanded(child: Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: table)),
                SizedBox(width: side * 0.35),
              ]);
            }
            return Column(children: [
              Padding(padding: const EdgeInsets.fromLTRB(8, 2, 12, 0), child: top),
              plate,
              bot,
              Expanded(child: Padding(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4), child: table)),
              me,
              Padding(padding: const EdgeInsets.fromLTRB(24, 4, 24, 12), child: throwButton),
            ]);
          }),
        ),
        if (_online && !_started)
          Positioned.fill(
            child: IgnorePointer(
              child: Center(
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 14),
                  decoration: BoxDecoration(color: const Color(0xCC000000), borderRadius: BorderRadius.circular(16)),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2.4, color: RxDark.gold)),
                    const SizedBox(width: 12),
                    Text(s.t('dom_waiting'), style: RxTextDark.body(15, weight: FontWeight.w700)),
                  ]),
                ),
              ),
            ),
          ),
        // online the server starts the next round by itself after a few seconds
        if (!_busy && _e.phase == 'round_over')
          Positioned.fill(child: _Overlay(won: _e.roundWinner == 0, title: _spectator ? '${s.t('end_winner')}: ${_e.roundWinner == 0 ? _seatName : _rivalName}' : (_e.roundWinner == 0 ? s.t('cd_round_won') : s.t('cd_round_lost')), wins: _e.wins, button: _online ? null : s.t('cd_next_round'), onTap: _online ? null : _nextRound)),
        if (_online && _over == null) Positioned.fill(child: TableWatch(link: widget.online!.link)),
        if (_online ? !_busy && _queue.isEmpty && _over != null : !_busy && _e.phase == 'match_over') Positioned.fill(child: _end()),
      ]),
      ),
    );
  }

  Widget _end() {
    final o = _over;
    final w = o == null ? (_e.winner == 0 ? _seat : 1 - _seat) : (o['winnerSeat'] as num? ?? -1).toInt();
    int n(String k) => (o?[k] as num? ?? 0).toInt();
    return MatchEnd(
      result: DominoResult(won: w < 0 ? null : w == _seat, reason: '${o?['reason'] ?? 'finished'}', scores: const [], prize: n('prize'), stake: n('stake')),
      me: 0,
      spectator: _spectator,
      names: [_myName, _online ? _rivalName : widget.botName],
      avatars: [_myAvatar, _online ? _rivalAvatar : 'robot'],
      scores: (_online ? _need : widget.need) > 1 ? _e.wins : const [],
      game: 'discs3',
      matchId: widget.online?.matchId,
      onPlayAgain: _online ? null : _restart,
      // the winning throw has its own sound; an ending without one is heard here
      onShown: (won) => o != null && o['reason'] != 'finished' ? _sfx.play(won ? 'win' : 'lose') : null,
    );
  }

  Widget _table() {
    return DiscsBoard(
      side: _side,
      owners: _shown,
      plan: _plan,
      onImpact: () {
        _sfx.play('ds_felt');
        HapticFeedback.selectionClick();
      },
      result: _result,
      resultSeat: _resultSeat,
      resultColor: _resultColor,
      resultName: _resultSeat == 0 ? (_spectator ? _seatName : context.s.t('ds_you')) : (_online ? _rivalName : widget.botName),
      resultKey: '$_result$_resultSeat${_e.moves}',
    );
  }}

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
          decoration: BoxDecoration(shape: BoxShape.circle, boxShadow: active ? [BoxShadow(color: RxDark.gold.withAlpha(150), blurRadius: 16, spreadRadius: 1)] : null),
          child: Avatar(name: name, avatar: avatar, size: 42, ring: active ? RxDark.gold : Colors.transparent),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Directionality(textDirection: TextDirection.ltr, child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxTextDark.body(17, weight: FontWeight.w800))),
            Text(active ? (me ? s.t('ds_your_turn') : s.t('dom_thinking')) : '${s.t('ds_holds')} $discs/3',
                style: RxTextDark.body(12, color: active ? RxDark.gold : const Color(0xB3F4F1EA), weight: FontWeight.w700)),
          ]),
        ),
        for (var i = 0; i < 3; i++)
          AnimatedContainer(
            duration: const Duration(milliseconds: 300),
            width: 15,
            height: 15,
            margin: const EdgeInsets.only(left: 4),
            decoration: BoxDecoration(shape: BoxShape.circle, color: i < discs ? RxDark.gold : const Color(0x22FFFFFF), border: Border.all(color: const Color(0x55FFFFFF))),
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
          Text(text, style: RxTextDark.display(22, color: color)),
        ]),
      );
}

class _Overlay extends StatelessWidget {
  const _Overlay({required this.won, required this.title, required this.button, required this.onTap, this.wins});
  final bool won;
  final String title;
  final String? button; // none online: the server starts the next round
  final VoidCallback? onTap;
  final List<int>? wins;
  @override
  Widget build(BuildContext context) {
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
          child: Text(title, textAlign: TextAlign.center, style: RxTextDark.display(38, color: won ? RxDark.gold : RxDark.bone)),
        ),
        if (wins != null) ...[
          const SizedBox(height: 10),
          Directionality(textDirection: TextDirection.ltr, child: Text('${wins![0]} — ${wins![1]}', style: RxTextDark.score(26))),
        ],
        if (button != null) ...[const SizedBox(height: 24), RxButton(label: button!, onPressed: onTap)],
      ]),
    );
  }
}
