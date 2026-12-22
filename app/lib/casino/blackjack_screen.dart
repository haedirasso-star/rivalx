import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/nakama.dart';
import '../core/theme.dart';
import '../domino/sfx.dart';
import '../widgets/common.dart';
import '../widgets/guest_gate.dart';
import 'casino_common.dart';

/// A blackjack table with 5 seats, free for fun points. The server deals, keeps the clock and
/// plays the dealer; anyone can watch, sit in a free seat and stand up. Table layout after
/// Steellgold/blackjack (MIT); cards: Vector Playing Cards (public domain).
class BlackjackScreen extends StatefulWidget {
  const BlackjackScreen({super.key});
  @override
  State<BlackjackScreen> createState() => _BlackjackScreenState();
}

class _BlackjackScreenState extends State<BlackjackScreen> {
  final _sfx = DominoSfx();
  NakamaSocket? _sock;
  StreamSubscription? _sub, _closed;
  String? _matchId;
  Map<String, dynamic>? _v;
  bool _loading = true, _disposed = false;
  Timer? _tick;
  int _lastRound = -1;
  String _lastPhase = '';

  @override
  void initState() {
    super.initState();
    _open();
    _tick = Timer.periodic(const Duration(milliseconds: 500), (_) {
      if (mounted && (_v?['msLeft'] ?? 0) > 0) setState(() => _v!['msLeft'] = ((_v!['msLeft'] as num) - 500).clamp(0, 1 << 30));
    });
  }

  @override
  void dispose() {
    _disposed = true;
    _tick?.cancel();
    _sub?.cancel();
    _closed?.cancel();
    if (_matchId != null) _sock?.leaveMatch(_matchId!);
    _sfx.dispose();
    super.dispose();
  }

  Future<void> _open() async {
    final app = AppScope.read(context);
    if (app.isGuest) return setState(() => _loading = false);
    try {
      _matchId ??= (await app.rpc('blackjack_table'))['matchId'] as String;
      await _connect();
    } catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      showError(context, e);
    }
  }

  Future<void> _connect() async {
    final app = AppScope.read(context);
    final s = await app.socket();
    _sock = s;
    await _sub?.cancel();
    await _closed?.cancel();
    _sub = s.onMatchData.listen((d) {
      if (d.matchId != _matchId) return;
      if (d.opCode == 70) _onView(d.data);
      if (d.opCode == 71 && mounted) {
        final code = '${d.data['code']}';
        final s = context.s;
        final text = code.contains('fun points')
            ? (s.isAr ? 'نقاطك ما تكفي' : 'Not enough points')
            : code == 'seat taken'
                ? (s.isAr ? 'الكرسي مأخوذ' : 'Seat taken')
                : code;
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
      }
    });
    _closed = s.onClosed.listen((_) {
      if (!_disposed) Future.delayed(const Duration(seconds: 2), _connect);
    });
    await s.joinMatch(_matchId!);
  }

  void _onView(Map<String, dynamic> v) {
    if (!mounted) return;
    final phase = '${v['phase']}';
    if (phase == 'playing' && _lastPhase != 'playing') _sfx.play('cd_shuffle');
    if (phase == 'result' && _lastPhase != 'result') {
      final me = _mySeat(v);
      final seat = me >= 0 ? v['seats'][me] as Map : null;
      if (seat != null && ((seat['payout'] as num?) ?? 0) > 0) {
        _sfx.play('win');
        HapticFeedback.heavyImpact();
      }
    }
    if ((v['round'] as num?)?.toInt() != _lastRound) _sfx.play('cd_draw');
    _lastRound = (v['round'] as num?)?.toInt() ?? -1;
    _lastPhase = phase;
    setState(() {
      _v = v;
      _loading = false;
    });
  }

  int _mySeat(Map<String, dynamic>? v) {
    final seats = (v?['seats'] as List?) ?? const [];
    for (var i = 0; i < seats.length; i++) {
      final s = seats[i];
      if (s is Map && s['userId'] == v!['me'] && s['away'] != true) return i;
    }
    return -1;
  }

  void _send(int op, [Map<String, dynamic> body = const {}]) {
    if (_matchId == null) return;
    HapticFeedback.selectionClick();
    _sock?.sendMatchData(_matchId!, op, body);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final title = s.isAr ? 'بلاك جاك' : 'Blackjack';
    if (app.isGuest) return Scaffold(appBar: AppBar(title: Text(title)), body: GuestGate(title: title));
    final v = _v;
    final me = _mySeat(v);
    final phase = '${v?['phase'] ?? ''}';
    final myTurn = v != null && phase == 'playing' && v['turn'] == me && me >= 0;
    final mine = me >= 0 ? v!['seats'][me] as Map : null;
    final canBet = me >= 0 && (phase == 'waiting' || phase == 'betting');
    return Scaffold(
      backgroundColor: const Color(0xFF041009),
      appBar: AppBar(backgroundColor: Colors.transparent, title: Text(title), actions: [
        Padding(padding: const EdgeInsetsDirectional.only(end: 12), child: Center(child: FunPoints(((v?['points'] as num?) ?? 0).toInt(), isAr: s.isAr))),
      ]),
      body: _loading || v == null
          ? const Center(child: CircularProgressIndicator(color: tableGold, strokeWidth: 2))
          : SafeArea(
              child: Column(children: [
                Expanded(child: _Table(v: v, me: me, onSit: (i) => _send(61, {'seat': i}))),
                // status
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                  child: Text(_status(s.isAr, v, me, myTurn), textAlign: TextAlign.center, style: RxText.body(14, color: myTurn ? tableGold : RxColors.bone, weight: FontWeight.w700)),
                ),
                // my controls
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 12),
                  child: me < 0
                      ? Text(s.isAr ? 'اضغط «اجلس» على كرسي فاضي حتى تلعب' : 'Tap "Sit" on a free seat to play', style: RxText.body(13, color: RxColors.muted))
                      : myTurn
                          ? Row(children: [
                              _Action(s.isAr ? 'سحب' : 'Hit', () => _send(64), primary: true),
                              const SizedBox(width: 8),
                              _Action(s.isAr ? 'وقوف' : 'Stand', () => _send(65)),
                              const SizedBox(width: 8),
                              if ((mine?['cards'] as List?)?.length == 2) _Action(s.isAr ? 'دبل' : 'Double', () => _send(66)),
                            ])
                          : Row(children: [
                              if (canBet) ...[
                                for (final b in ((v['bets'] as List?) ?? const [10, 100, 500]))
                                  GestureDetector(
                                    onTap: () {
                                      _sfx.play('cd_place');
                                      _send(63, {'amount': b});
                                    },
                                    child: Padding(padding: const EdgeInsets.only(right: 8), child: CasinoChip((b as num).toInt(), size: 46)),
                                  ),
                                if (((mine?['bet'] as num?) ?? 0) > 0) IconButton(onPressed: () => _send(67), icon: const Icon(Icons.delete_outline_rounded), color: RxColors.bone),
                              ],
                              const Spacer(),
                              TextButton.icon(
                                onPressed: () => _send(62),
                                icon: const Icon(Icons.event_seat_outlined, size: 18),
                                label: Text(s.isAr ? 'انسحب' : 'Stand up'),
                                style: TextButton.styleFrom(foregroundColor: RxColors.muted),
                              ),
                            ]),
                ),
              ]),
            ),
    );
  }

  String _status(bool ar, Map<String, dynamic> v, int me, bool myTurn) {
    final phase = '${v['phase']}';
    final secs = (((v['msLeft'] as num?) ?? 0) / 1000).ceil();
    switch (phase) {
      case 'waiting':
        return ar ? 'حط رهانك حتى تبدي الجولة' : 'Place a bet to start the round';
      case 'betting':
        return ar ? 'الرهانات… التوزيع بعد $secs ث' : 'Bets… dealing in ${secs}s';
      case 'playing':
        if (myTurn) return ar ? 'دورك! $secs ث' : 'Your turn! ${secs}s';
        final t = (v['turn'] as num?)?.toInt() ?? -1;
        final seat = t >= 0 ? v['seats'][t] as Map? : null;
        return ar ? 'دور ${seat?['name'] ?? ''}' : "${seat?['name'] ?? ''}'s turn";
      case 'result':
        if (me >= 0) {
          final seat = v['seats'][me] as Map;
          final r = '${seat['result']}';
          final names = ar
              ? {'win': 'ربحت!', 'blackjack': 'بلاك جاك!', 'push': 'تعادل', 'lose': 'خسرت', 'bust': 'تجاوزت 21'}
              : {'win': 'You win!', 'blackjack': 'Blackjack!', 'push': 'Push', 'lose': 'You lose', 'bust': 'Bust'};
          if (names[r] != null) return '${names[r]}${((seat['payout'] as num?) ?? 0) > 0 ? '  +${seat['payout']}' : ''}';
        }
        return ar ? 'نهاية الجولة' : 'Round over';
    }
    return '';
  }
}

class _Action extends StatelessWidget {
  const _Action(this.label, this.onTap, {this.primary = false});
  final String label;
  final VoidCallback onTap;
  final bool primary;
  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: SizedBox(
        height: 52,
        child: DecoratedBox(
          decoration: BoxDecoration(
            gradient: primary ? RxColors.goldGradient : null,
            color: primary ? null : RxColors.surface2,
            borderRadius: BorderRadius.circular(14),
          ),
          child: TextButton(
            onPressed: onTap,
            style: TextButton.styleFrom(foregroundColor: primary ? Colors.black : RxColors.bone),
            child: Text(label, style: RxText.display(17, color: primary ? Colors.black : RxColors.bone)),
          ),
        ),
      ),
    );
  }
}

/// The felt: dealer on top, five seats around the arc below.
class _Table extends StatelessWidget {
  const _Table({required this.v, required this.me, required this.onSit});
  final Map<String, dynamic> v;
  final int me;
  final void Function(int) onSit;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final seats = (v['seats'] as List?) ?? const [];
    final dealer = [for (final c in ((v['dealer'] as List?) ?? const [])) '$c'];
    final turn = (v['turn'] as num?)?.toInt() ?? -1;
    return LayoutBuilder(builder: (context, c) {
      final w = c.maxWidth, h = c.maxHeight;
      final cardW = (w / 7.2).clamp(38.0, 64.0);
      // seats along an arc
      final pos = const [
        Offset(.10, .50),
        Offset(.28, .70),
        Offset(.50, .78),
        Offset(.72, .70),
        Offset(.90, .50),
      ];
      return Container(
        margin: const EdgeInsets.fromLTRB(6, 0, 6, 0),
        decoration: BoxDecoration(
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24), bottom: Radius.elliptical(400, 220)),
          gradient: const RadialGradient(colors: [Color(0xFF167A3A), feltGreen, Color(0xFF07361A)], stops: [0, .6, 1], center: Alignment(0, -.3), radius: 1.1),
          border: Border.all(color: const Color(0xFF5A3214), width: 10),
          boxShadow: const [BoxShadow(color: Color(0xAA000000), blurRadius: 24, offset: Offset(0, 10))],
        ),
        child: Stack(children: [
          // table writing
          Positioned(
            top: h * .30,
            left: 0,
            right: 0,
            child: Column(children: [
              Text('BLACKJACK PAYS 3 TO 2', style: TextStyle(fontFamily: 'Anton', color: tableGold.withValues(alpha: .55), fontSize: 15, letterSpacing: 2)),
              Text(s.isAr ? 'الموزّع يقف على 17' : 'DEALER STANDS ON ALL 17s', style: TextStyle(color: Colors.white.withValues(alpha: .35), fontSize: 10.5, letterSpacing: 1.5)),
            ]),
          ),
          // dealer
          Positioned(
            top: 12,
            left: 0,
            right: 0,
            child: Column(children: [
              _Hand(cards: dealer, cardW: cardW),
              if (dealer.isNotEmpty)
                Padding(padding: const EdgeInsets.only(top: 4), child: _Badge('${v['dealerTotal']}${dealer.contains('??') ? '+' : ''}')),
            ]),
          ),
          // seats
          for (var i = 0; i < 5; i++)
            Positioned(
              left: pos[i].dx * w - cardW * 1.1,
              top: pos[i].dy * h - cardW * 1.2,
              width: cardW * 2.2,
              child: i < seats.length && seats[i] is Map
                  ? _SeatView(seat: Map<String, dynamic>.from(seats[i] as Map), cardW: cardW * .82, mine: i == me, turn: i == turn && v['phase'] == 'playing')
                  : Center(
                      child: GestureDetector(
                        onTap: me >= 0 ? null : () => onSit(i),
                        child: Container(
                          width: cardW * 1.3,
                          height: cardW * 1.3,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Colors.white.withValues(alpha: .45), width: 2)),
                          child: Text(me >= 0 ? '' : (s.isAr ? 'اجلس' : 'Sit'), style: RxText.body(12, color: Colors.white, weight: FontWeight.w800)),
                        ),
                      ),
                    ),
            ),
        ]),
      );
    });
  }
}

class _SeatView extends StatelessWidget {
  const _SeatView({required this.seat, required this.cardW, required this.mine, required this.turn});
  final Map<String, dynamic> seat;
  final double cardW;
  final bool mine, turn;
  @override
  Widget build(BuildContext context) {
    final cards = [for (final c in ((seat['cards'] as List?) ?? const [])) '$c'];
    final bet = ((seat['bet'] as num?) ?? 0).toInt();
    final result = '${seat['result'] ?? ''}';
    final color = result == 'win' || result == 'blackjack' ? RxColors.win : (result == 'push' ? tableGold : (result.isEmpty ? Colors.white : const Color(0xFFFF6B6B)));
    return Column(mainAxisSize: MainAxisSize.min, children: [
      if (cards.isNotEmpty) _Hand(cards: cards, cardW: cardW, step: .32),
      if (cards.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 2), child: _Badge('${seat['total']}', color: color)),
      const SizedBox(height: 3),
      if (bet > 0) ChipStack(bet, size: cardW * .55),
      Container(
        margin: const EdgeInsets.only(top: 3),
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        decoration: BoxDecoration(
          color: turn ? tableGold : const Color(0xAA000000),
          borderRadius: BorderRadius.circular(8),
          border: mine ? Border.all(color: tableGold) : null,
        ),
        child: Text('${seat['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(10.5, color: turn ? Colors.black : Colors.white, weight: FontWeight.w700)),
      ),
    ]);
  }
}

/// Cards fanned to the right; each new card slides in.
class _Hand extends StatelessWidget {
  const _Hand({required this.cards, required this.cardW, this.step = .45});
  final List<String> cards;
  final double cardW, step;
  @override
  Widget build(BuildContext context) {
    if (cards.isEmpty) return SizedBox(height: cardW * 1.46);
    final width = cardW + (cards.length - 1) * cardW * step;
    return SizedBox(
      width: width,
      height: cardW * 1.46,
      child: Stack(children: [
        for (var i = 0; i < cards.length; i++)
          Positioned(
            left: i * cardW * step,
            child: TweenAnimationBuilder<double>(
              key: ValueKey('$i${cards[i]}'),
              tween: Tween(begin: 0, end: 1),
              duration: const Duration(milliseconds: 320),
              curve: Curves.easeOutCubic,
              builder: (context, t, child) => Opacity(opacity: t, child: Transform.translate(offset: Offset(0, -30 * (1 - t)), child: child)),
              child: PlayingCard(cards[i], width: cardW),
            ),
          ),
      ]),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge(this.text, {this.color = Colors.white});
  final String text;
  final Color color;
  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(color: const Color(0xCC000000), borderRadius: BorderRadius.circular(10), border: Border.all(color: color.withValues(alpha: .6))),
      child: Text(text, style: RxText.mono(12, color: color)),
    );
  }
}
