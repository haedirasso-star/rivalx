import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/config.dart';
import '../core/i18n.dart';
import '../core/nakama.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'ludo/ludo_screen.dart';

/// Searching for an opponent, then the VS moment, then the match.
class MatchFlowScreen extends StatefulWidget {
  const MatchFlowScreen({super.key, required this.game, required this.stake});
  final String game;
  final int stake;
  @override
  State<MatchFlowScreen> createState() => _MatchFlowScreenState();
}

enum _Phase { searching, versus }

class _MatchFlowScreenState extends State<MatchFlowScreen> with SingleTickerProviderStateMixin {
  _Phase _phase = _Phase.searching;
  NakamaSocket? _socket;
  String? _ticket;
  String? _matchId;
  StreamSubscription? _matchedSub;
  StreamSubscription? _dataSub;
  final _clock = Stopwatch();
  Timer? _tick;
  Map<String, dynamic>? _firstState;
  int _ratingBefore = 1000;
  late final AnimationController _vs = AnimationController(vsync: this, duration: const Duration(milliseconds: 650));

  @override
  void initState() {
    super.initState();
    _start();
  }

  Future<void> _start() async {
    final app = AppScope.read(context);
    final ratings = (app.profile?['ratings'] ?? {}) as Map;
    _ratingBefore = ((ratings[widget.game] ?? {})['rating'] ?? 1000) as int;
    try {
      final socket = await app.socket();
      _socket = socket;
      _matchedSub = socket.onMatchmakerMatched.listen(_onMatched);
      _dataSub = socket.onMatchData.listen(_onData);
      _ticket = await socket.addMatchmaker(widget.game, widget.stake);
      _clock.start();
      _tick = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
    } catch (e) {
      if (!mounted) return;
      showError(context, e);
      Navigator.of(context).pop();
    }
  }

  Future<void> _onMatched(Map<String, dynamic> m) async {
    final id = m['match_id'] as String?;
    if (id == null || _matchId != null) return;
    _matchId = id;
    _ticket = null;
    HapticFeedback.heavyImpact();
    try {
      await _socket!.joinMatch(id);
    } catch (e) {
      if (!mounted) return;
      showError(context, e);
      Navigator.of(context).pop();
    }
  }

  void _onData(MatchData d) {
    if (!mounted || d.matchId != _matchId) return;
    if (d.opCode == RxConfig.opError && d.data['code'] == 'insufficient_coins') {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('not_enough'))));
      Navigator.of(context).pop();
    } else if (d.opCode == RxConfig.opAborted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('opponent_no_show'))));
      AppScope.read(context).refreshProfile();
      Navigator.of(context).pop();
    } else if (d.opCode == RxConfig.opState && _firstState == null) {
      _firstState = d.data;
      _tick?.cancel();
      setState(() => _phase = _Phase.versus);
      _vs.forward();
      HapticFeedback.mediumImpact();
      Future.delayed(const Duration(milliseconds: 1800), _enterMatch);
    }
  }

  void _enterMatch() {
    if (!mounted) return;
    Navigator.of(context).pushReplacement(PageRouteBuilder(
      transitionDuration: const Duration(milliseconds: 220),
      pageBuilder: (_, __, ___) => LudoScreen(
        socket: _socket!,
        matchId: _matchId!,
        initialState: _firstState!,
        stake: widget.stake,
        ratingBefore: _ratingBefore,
      ),
      transitionsBuilder: (_, a, __, child) => FadeTransition(opacity: a, child: child),
    ));
  }

  Future<void> _cancel() async {
    final t = _ticket;
    if (t != null) {
      try {
        await _socket?.removeMatchmaker(t);
      } catch (_) {}
    }
    if (mounted) Navigator.of(context).pop();
  }

  @override
  void dispose() {
    _tick?.cancel();
    _matchedSub?.cancel();
    _dataSub?.cancel();
    _vs.dispose();
    final t = _ticket;
    if (t != null) _socket?.removeMatchmaker(t).catchError((_) {});
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: _phase == _Phase.searching,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) {
          final t = _ticket;
          _ticket = null;
          if (t != null) _socket?.removeMatchmaker(t).catchError((_) {});
        }
      },
      child: Scaffold(body: SafeArea(child: _phase == _Phase.searching ? _searching() : _versus())),
    );
  }

  Widget _searching() {
    final s = context.s;
    final secs = _clock.elapsed.inSeconds;
    final mmss = '${(secs ~/ 60).toString().padLeft(2, '0')}:${(secs % 60).toString().padLeft(2, '0')}';
    return Padding(
      padding: const EdgeInsets.all(RxSpace.xl),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Spacer(),
        Text(s.gameName(widget.game), style: RxText.label()),
        const SizedBox(height: 8),
        Text(s.t('searching'), style: RxText.display(30)),
        const SizedBox(height: RxSpace.xl),
        Directionality(textDirection: TextDirection.ltr, child: Text(mmss, style: RxText.score(96))),
        const SizedBox(height: RxSpace.l),
        const _ScanBar(),
        const SizedBox(height: RxSpace.xl),
        Row(children: [
          Text('${s.t('entry')}  ', style: RxText.body(14, color: RxColors.muted)),
          CoinAmount(widget.stake),
          const SizedBox(width: 20),
          Text('${s.t('prize')}  ', style: RxText.body(14, color: RxColors.muted)),
          CoinAmount(widget.stake * 2 - (widget.stake * 2 * 10 ~/ 100)),
        ]),
        const Spacer(),
        RxButton(label: s.t('cancel'), secondary: true, onPressed: _cancel),
      ]),
    );
  }

  Widget _versus() {
    final s = context.s;
    final seats = (_firstState!['seats'] as List).cast<Map>();
    final me = AppScope.read(context).userId;
    final mine = seats.firstWhere((x) => x['userId'] == me, orElse: () => seats.first);
    final other = seats.firstWhere((x) => x['userId'] != me, orElse: () => seats.last);
    final slide = CurvedAnimation(parent: _vs, curve: Curves.easeOutCubic);
    return Stack(children: [
      Column(children: [
        Expanded(
          child: AnimatedBuilder(
            animation: slide,
            builder: (_, child) => Transform.translate(offset: Offset(-300 * (1 - slide.value), 0), child: child),
            child: _VsHalf(name: other['username'] as String, color: RxColors.ludo[other['color'] as int], top: true),
          ),
        ),
        Expanded(
          child: AnimatedBuilder(
            animation: slide,
            builder: (_, child) => Transform.translate(offset: Offset(300 * (1 - slide.value), 0), child: child),
            child: _VsHalf(name: mine['username'] as String, color: RxColors.ludo[mine['color'] as int], top: false),
          ),
        ),
      ]),
      Center(
        child: ScaleTransition(
          scale: Tween(begin: 2.4, end: 1.0).animate(CurvedAnimation(parent: _vs, curve: const Interval(0.4, 1, curve: Curves.easeOutBack))),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
            color: RxColors.flare,
            child: Text(s.t('vs'), style: RxText.score(44, color: RxColors.ink)),
          ),
        ),
      ),
    ]);
  }
}

class _VsHalf extends StatelessWidget {
  const _VsHalf({required this.name, required this.color, required this.top});
  final String name;
  final Color color;
  final bool top;
  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      decoration: BoxDecoration(border: Border(bottom: top ? const BorderSide(color: RxColors.line) : BorderSide.none)),
      padding: const EdgeInsets.all(RxSpace.xl),
      child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
        Avatar(name: name, size: 88, ring: color),
        const SizedBox(height: 14),
        Directionality(textDirection: TextDirection.ltr, child: Text(name, style: RxText.score(30))),
      ]),
    );
  }
}

/// A thin bar that sweeps while searching, like a broadcast loading strip.
class _ScanBar extends StatefulWidget {
  const _ScanBar();
  @override
  State<_ScanBar> createState() => _ScanBarState();
}

class _ScanBarState extends State<_ScanBar> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1400))..repeat();
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 3,
      child: LayoutBuilder(builder: (_, box) {
        return AnimatedBuilder(
          animation: _c,
          builder: (_, __) => Stack(children: [
            Container(color: RxColors.line),
            Positioned(
              left: (box.maxWidth + 80) * _c.value - 80,
              child: Container(width: 80, height: 3, color: RxColors.flare),
            ),
          ]),
        );
      }),
    );
  }
}
