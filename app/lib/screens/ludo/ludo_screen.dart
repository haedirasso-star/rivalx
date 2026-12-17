import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/app_state.dart';
import '../../core/config.dart';
import '../../core/i18n.dart';
import '../../core/nakama.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../result_screen.dart';
import 'ludo_board.dart';
import 'ludo_geometry.dart';

/// The live Ludo match. This screen only draws what the server sends and sends
/// two kinds of request: "roll" and "move token N". The server decides everything.
class LudoScreen extends StatefulWidget {
  const LudoScreen({
    super.key,
    required this.socket,
    required this.matchId,
    required this.initialState,
    required this.stake,
    required this.ratingBefore,
  });
  final NakamaSocket socket;
  final String matchId;
  final Map<String, dynamic> initialState;
  final int stake;
  final int ratingBefore;

  @override
  State<LudoScreen> createState() => _LudoScreenState();
}

class _LudoScreenState extends State<LudoScreen> with TickerProviderStateMixin {
  late Map<String, dynamic> _st = widget.initialState;
  late NakamaSocket _socket = widget.socket;
  StreamSubscription? _dataSub;
  StreamSubscription? _closedSub;
  Timer? _clock;
  int _clockSkewMs = 0;
  bool _offline = false;
  bool _sent = false; // waiting for the server to answer our last action
  bool _finished = false;
  String? _toast;
  Timer? _toastTimer;
  late final AnimationController _diceShake = AnimationController(vsync: this, duration: const Duration(milliseconds: 380));
  late final AnimationController _pulse = AnimationController(vsync: this, duration: const Duration(milliseconds: 900))..repeat(reverse: true);

  String get _me => AppScope.read(context).userId;
  List<Map> get _seats => (_st['seats'] as List).cast<Map>();
  int get _mySeat => _seats.indexWhere((s) => s['userId'] == _me);
  bool get _myTurn => (_st['turn'] as int) == _mySeat && _st['phase'] != 'over';

  @override
  void initState() {
    super.initState();
    _apply(widget.initialState);
    _listen();
    _clock = Timer.periodic(const Duration(milliseconds: 200), (_) {
      if (mounted) setState(() {});
    });
  }

  void _listen() {
    _dataSub?.cancel();
    _closedSub?.cancel();
    _dataSub = _socket.onMatchData.listen(_onData);
    _closedSub = _socket.onClosed.listen((_) => _reconnect());
  }

  void _apply(Map<String, dynamic> st) {
    final serverNow = (st['serverNow'] ?? 0) as int;
    if (serverNow > 0) _clockSkewMs = DateTime.now().millisecondsSinceEpoch - serverNow;
    _st = st;
    _sent = false;
  }

  void _onData(MatchData d) {
    if (d.matchId != widget.matchId || !mounted) return;
    if (d.opCode == RxConfig.opState) {
      final prevDice = _st['dice'];
      final prevTurn = _st['turn'];
      setState(() => _apply(d.data));
      final ev = d.data['event'] as String?;
      if (ev == 'rolled' || ev == 'no_moves' || ev == 'three_sixes' || d.data['dice'] != prevDice) _diceShake.forward(from: 0);
      if (ev == 'captured') HapticFeedback.heavyImpact();
      if (_myTurn && prevTurn != d.data['turn']) HapticFeedback.mediumImpact();
      const shown = {'captured', 'home', 'bonus', 'three_sixes', 'no_moves', 'auto'};
      if (ev != null && shown.contains(ev)) _showToast(context.s.t('ev_$ev'));
    } else if (d.opCode == RxConfig.opGameOver) {
      _finish(d.data);
    } else if (d.opCode == RxConfig.opError) {
      setState(() => _sent = false);
    }
  }

  void _showToast(String text) {
    _toastTimer?.cancel();
    setState(() => _toast = text);
    _toastTimer = Timer(const Duration(milliseconds: 1600), () {
      if (mounted) setState(() => _toast = null);
    });
  }

  Future<void> _reconnect() async {
    if (_finished || !mounted) return;
    setState(() => _offline = true);
    final app = AppScope.read(context);
    for (var attempt = 0; attempt < 6 && mounted && !_finished; attempt++) {
      await Future.delayed(Duration(seconds: 1 + attempt * 2));
      try {
        _socket = await app.socket();
        _listen();
        await _socket.joinMatch(widget.matchId);
        if (mounted) setState(() => _offline = false);
        return;
      } catch (_) {}
    }
  }

  void _roll() {
    if (!_myTurn || _st['phase'] != 'roll' || _sent) return;
    HapticFeedback.lightImpact();
    setState(() => _sent = true);
    _socket.sendMatchData(widget.matchId, RxConfig.opRoll, {});
  }

  void _move(int token) {
    final legal = (_st['legal'] as List).cast<int>();
    if (!_myTurn || _st['phase'] != 'move' || _sent || !legal.contains(token)) return;
    HapticFeedback.selectionClick();
    setState(() => _sent = true);
    _socket.sendMatchData(widget.matchId, RxConfig.opMove, {'token': token});
  }

  void _finish(Map<String, dynamic> result) {
    if (_finished) return;
    _finished = true;
    HapticFeedback.heavyImpact();
    Future.delayed(const Duration(milliseconds: 900), () {
      if (!mounted) return;
      Navigator.of(context).pushReplacement(PageRouteBuilder(
        transitionDuration: const Duration(milliseconds: 260),
        pageBuilder: (_, __, ___) => ResultScreen(
          game: 'ludo',
          result: result,
          stake: widget.stake,
          ratingBefore: widget.ratingBefore,
          opponentName: (_seats.firstWhere((s) => s['userId'] != _me, orElse: () => _seats.first)['username'] ?? '') as String,
        ),
        transitionsBuilder: (_, a, __, child) => FadeTransition(opacity: a, child: child),
      ));
    });
  }

  Future<bool> _confirmLeave() async {
    final s = context.s;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: RxColors.surface,
        title: Text(s.t('leave_title'), style: RxText.display(18)),
        content: Text(s.t('leave_body'), style: RxText.body(14, color: RxColors.muted)),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(s.t('stay'), style: RxText.body(14))),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: Text(s.t('leave'), style: RxText.body(14, color: RxColors.flare))),
        ],
      ),
    );
    return ok == true;
  }

  @override
  void dispose() {
    _dataSub?.cancel();
    _closedSub?.cancel();
    _clock?.cancel();
    _toastTimer?.cancel();
    _diceShake.dispose();
    _pulse.dispose();
    super.dispose();
  }

  double _turnProgress() {
    final deadline = (_st['deadline'] ?? 0) as int;
    final left = deadline + _clockSkewMs - DateTime.now().millisecondsSinceEpoch;
    return (left / 15000).clamp(0.0, 1.0);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final seats = _seats;
    final mySeat = _mySeat < 0 ? 0 : _mySeat;
    final me = seats[mySeat];
    final opp = seats.firstWhere((x) => x['userId'] != _me, orElse: () => seats.last);
    final turnSeat = _st['turn'] as int;
    final myColor = me['color'] as int;
    final progress = _turnProgress();

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        if (_finished || await _confirmLeave()) {
          await _socket.leaveMatch(widget.matchId);
          if (mounted) Navigator.of(this.context).pop();
        }
      },
      child: Scaffold(
        body: SafeArea(
          child: Column(children: [
            if (_offline)
              Container(
                width: double.infinity,
                color: RxColors.flare,
                padding: const EdgeInsets.symmetric(vertical: 6),
                alignment: Alignment.center,
                child: Text(s.t('offline'), style: RxText.body(13, color: RxColors.ink, weight: FontWeight.w700)),
              ),
            Padding(
              padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.m, RxSpace.l, 0),
              child: _PlayerBar(
                seat: opp,
                active: seats.indexOf(opp) == turnSeat,
                progress: progress,
                label: s.t('their_turn'),
              ),
            ),
            Expanded(
              child: Center(
                child: Padding(
                  padding: const EdgeInsets.all(RxSpace.m),
                  child: AspectRatio(
                    aspectRatio: 1,
                    child: Stack(children: [
                      Positioned.fill(child: _board(seats, myColor)),
                      if (_toast != null)
                        Align(
                          alignment: Alignment.topCenter,
                          child: Container(
                            margin: const EdgeInsets.only(top: 8),
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                            decoration: BoxDecoration(color: RxColors.ink, borderRadius: BorderRadius.circular(4), border: Border.all(color: RxColors.line)),
                            child: Text(_toast!, style: RxText.body(13, weight: FontWeight.w600)),
                          ),
                        ),
                    ]),
                  ),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(RxSpace.l, 0, RxSpace.l, RxSpace.l),
              child: Row(children: [
                Expanded(
                  child: _PlayerBar(
                    seat: me,
                    active: mySeat == turnSeat,
                    progress: progress,
                    label: _myTurn ? (_st['phase'] == 'roll' ? s.t('tap_roll') : s.t('pick_token')) : s.t('your_turn'),
                    showLabel: _myTurn,
                  ),
                ),
                const SizedBox(width: RxSpace.m),
                GestureDetector(
                  onTap: _roll,
                  child: AnimatedBuilder(
                    animation: Listenable.merge([_diceShake, _pulse]),
                    builder: (_, __) {
                      final canRoll = _myTurn && _st['phase'] == 'roll' && !_sent;
                      final shake = (1 - _diceShake.value) * (_diceShake.isAnimating ? 0.35 : 0);
                      return Transform.rotate(
                        angle: shake * (_diceShake.value * 20).floor().isEven.toSign(),
                        child: Transform.scale(
                          scale: canRoll ? 1 + _pulse.value * 0.06 : 1,
                          child: DiceFace(value: (_st['dice'] as int) == 0 ? 6 : _st['dice'] as int, size: 72, active: canRoll),
                        ),
                      );
                    },
                  ),
                ),
              ]),
            ),
          ]),
        ),
      ),
    );
  }

  Widget _board(List<Map> seats, int myColor) {
    final quarterTurns = (2 - myColor) % 4; // my yard sits at the bottom
    final activeColors = seats.map((x) => x['color'] as int).toList();
    final legal = (_st['legal'] as List).cast<int>();
    return RotatedBox(
      quarterTurns: quarterTurns,
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: LayoutBuilder(builder: (_, box) {
          final c = box.maxWidth / 15;
          final tokens = <Widget>[];
          // Group tokens that share a cell so they sit side by side.
          final groups = <String, List<(int, int, Offset)>>{};
          for (var si = 0; si < seats.length; si++) {
            final color = seats[si]['color'] as int;
            final toks = (seats[si]['tokens'] as List).cast<int>();
            for (var t = 0; t < 4; t++) {
              final p = LudoGeometry.tokenCenter(color, toks[t], t);
              final key = '${p.dx.toStringAsFixed(2)}:${p.dy.toStringAsFixed(2)}';
              groups.putIfAbsent(key, () => []).add((si, t, p));
            }
          }
          for (final g in groups.values) {
            for (var k = 0; k < g.length; k++) {
              final (si, t, p) = g[k];
              final shift = g.length > 1 ? (k - (g.length - 1) / 2) * 0.28 : 0.0;
              final mine = si == _mySeat;
              final tappable = mine && _myTurn && _st['phase'] == 'move' && legal.contains(t) && !_sent;
              final size = c * (g.length > 1 ? 0.62 : 0.78);
              tokens.add(AnimatedPositioned(
                key: ValueKey('tok-$si-$t'),
                duration: const Duration(milliseconds: 280),
                curve: Curves.easeOutCubic,
                left: (p.dx + shift) * c - size / 2,
                top: p.dy * c - size / 2,
                width: size,
                height: size,
                child: GestureDetector(
                  onTap: () => _move(t),
                  child: _Token(color: RxColors.ludo[seats[si]['color'] as int], highlight: tappable, pulse: _pulse),
                ),
              ));
            }
          }
          return Stack(children: [
            Positioned.fill(child: CustomPaint(painter: LudoBoardPainter(activeColors: activeColors))),
            ...tokens,
          ]);
        }),
      ),
    );
  }
}

extension on bool {
  double toSign() => this ? 1.0 : -1.0;
}

class _Token extends StatelessWidget {
  const _Token({required this.color, required this.highlight, required this.pulse});
  final Color color;
  final bool highlight;
  final Animation<double> pulse;
  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: pulse,
      builder: (_, __) => Container(
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: color,
          border: Border.all(color: highlight ? RxColors.bone : RxColors.ink, width: highlight ? 2 + pulse.value * 1.5 : 2),
        ),
        child: Center(
          child: FractionallySizedBox(
            widthFactor: 0.36,
            heightFactor: 0.36,
            child: Container(decoration: BoxDecoration(shape: BoxShape.circle, color: fade(RxColors.ink, 0.35))),
          ),
        ),
      ),
    );
  }
}

class _PlayerBar extends StatelessWidget {
  const _PlayerBar({required this.seat, required this.active, required this.progress, required this.label, this.showLabel = true});
  final Map seat;
  final bool active;
  final double progress;
  final String label;
  final bool showLabel;

  @override
  Widget build(BuildContext context) {
    final color = RxColors.ludo[seat['color'] as int];
    final connected = seat['connected'] == true;
    final home = (seat['tokens'] as List).where((t) => t == 56).length;
    return Container(
      padding: const EdgeInsets.all(RxSpace.m),
      decoration: BoxDecoration(
        color: RxColors.surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: active ? color : RxColors.line, width: active ? 1.5 : 1),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
        Row(children: [
          Avatar(name: seat['username'] as String, size: 36, ring: color),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Directionality(
                textDirection: TextDirection.ltr,
                child: Text(seat['username'] as String, style: RxText.display(15), overflow: TextOverflow.ellipsis),
              ),
              if (!connected)
                Text(context.s.t('offline'), style: RxText.label(color: RxColors.flare))
              else if (active && showLabel)
                Text(label, style: RxText.label(color: color)),
            ]),
          ),
          Text('$home/4', style: RxText.mono(15, color: RxColors.muted)),
        ]),
        const SizedBox(height: 10),
        ClipRRect(
          borderRadius: BorderRadius.circular(2),
          child: SizedBox(
            height: 3,
            child: LinearProgressIndicator(
              value: active ? progress : 0,
              backgroundColor: RxColors.line,
              color: progress < 0.3 ? RxColors.flare : color,
            ),
          ),
        ),
      ]),
    );
  }
}
