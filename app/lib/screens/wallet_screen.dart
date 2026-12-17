import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

/// Wallet: a card with the balance, what came in and went out, and every movement
/// grouped by day, straight from the server's ledger.
class WalletScreen extends StatefulWidget {
  const WalletScreen({super.key});
  @override
  State<WalletScreen> createState() => _WalletScreenState();
}

class _WalletScreenState extends State<WalletScreen> {
  List<Map<String, dynamic>> _items = [];
  bool _loading = true;
  String _filter = 'all'; // all | in | out

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (mounted) _load();
    });
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    try {
      final res = await app.rpc('wallet_ledger');
      await app.refreshProfile();
      if (mounted) setState(() => _items = (res['items'] as List).cast<Map<String, dynamic>>());
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _loading = false);
  }

  static DateTime _at(Map<String, dynamic> i) {
    final raw = i['at'];
    if (raw is String) return DateTime.tryParse(raw)?.toLocal() ?? DateTime.now();
    final n = (raw as num? ?? 0).toInt();
    return DateTime.fromMillisecondsSinceEpoch(n < 100000000000 ? n * 1000 : n).toLocal();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    var inSum = 0;
    var outSum = 0;
    for (final i in _items) {
      final a = (i['amount'] ?? 0) as int;
      if (a > 0) {
        inSum += a;
      } else {
        outSum -= a;
      }
    }
    final shown = _items.where((i) {
      final a = (i['amount'] ?? 0) as int;
      return _filter == 'all' || (_filter == 'in' ? a > 0 : a < 0);
    }).toList();

    // group by day
    final groups = <String, List<Map<String, dynamic>>>{};
    final now = DateTime.now();
    for (final i in shown) {
      final d = _at(i);
      final key = DateUtils.isSameDay(d, now)
          ? s.t('today')
          : DateUtils.isSameDay(d, now.subtract(const Duration(days: 1)))
              ? s.t('yesterday')
              : '${d.year}/${d.month.toString().padLeft(2, '0')}/${d.day.toString().padLeft(2, '0')}';
      groups.putIfAbsent(key, () => []).add(i);
    }

    return SafeArea(
      child: RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, 130), children: [
          Text(s.t('nav_wallet'), style: RxText.display(30)),
          const SizedBox(height: RxSpace.l),
          _BalanceCard(coins: app.coins, name: app.username),
          const SizedBox(height: RxSpace.m),
          Row(children: [
            Expanded(child: _Stat(icon: Icons.south_west_rounded, color: RxColors.win, label: s.t('w_in'), amount: inSum)),
            const SizedBox(width: RxSpace.m),
            Expanded(child: _Stat(icon: Icons.north_east_rounded, color: RxColors.flare, label: s.t('w_out'), amount: outSum)),
          ]),
          const SizedBox(height: RxSpace.xl),
          SectionLabel(s.t('wallet')),
          Row(children: [
            for (final f in const ['all', 'in', 'out'])
              Padding(
                padding: const EdgeInsetsDirectional.only(end: 8),
                child: GestureDetector(
                  onTap: () => setState(() => _filter = f),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 180),
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                    decoration: BoxDecoration(
                      color: _filter == f ? RxColors.bone : RxColors.surface2,
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Text(s.t('w_$f'), style: RxText.body(13, color: _filter == f ? RxColors.ink : RxColors.bone, weight: FontWeight.w700)),
                  ),
                ),
              ),
          ]),
          const SizedBox(height: RxSpace.m),
          if (_loading && _items.isEmpty)
            const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2)))
          else if (shown.isEmpty)
            Panel(
              child: Column(children: [
                const Icon(Icons.receipt_long_rounded, size: 40, color: RxColors.muted),
                const SizedBox(height: 8),
                Text(s.t('wallet_empty'), textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted)),
              ]),
            )
          else
            for (final g in groups.entries) ...[
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 8, 4, 8),
                child: Text(g.key, style: RxText.body(13, color: RxColors.muted, weight: FontWeight.w700)),
              ),
              Panel(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Column(children: [
                  for (var i = 0; i < g.value.length; i++) ...[
                    if (i > 0) const Divider(indent: 64),
                    _LedgerRow(item: g.value[i], at: _at(g.value[i])),
                  ],
                ]),
              ),
            ],
        ]),
      ),
    );
  }
}

/// The balance as a premium card: deep gradient, gold coin, the holder's name.
class _BalanceCard extends StatelessWidget {
  const _BalanceCard({required this.coins, required this.name});
  final int coins;
  final String name;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return AspectRatio(
      aspectRatio: 1.72,
      child: Container(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(24),
          gradient: const LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [Color(0xFF2A1A12), Color(0xFF16121A), Color(0xFF0E1320)],
          ),
          border: Border.all(color: const Color(0x22FFFFFF)),
          boxShadow: rxCardShadow,
        ),
        child: Stack(children: [
          // soft light and a large coin in the corner
          Positioned(
            right: -40,
            top: -50,
            child: Container(
              width: 200,
              height: 200,
              decoration: BoxDecoration(shape: BoxShape.circle, gradient: RadialGradient(colors: [RxColors.flare.withAlpha(90), Colors.transparent])),
            ),
          ),
          PositionedDirectional(end: 22, bottom: 20, child: Opacity(opacity: 0.9, child: CoinMark(size: 54))),
          Padding(
            padding: const EdgeInsets.all(22),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Text('RIVALX', style: RxText.score(16, color: const Color(0xCCF4F1EA))),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                  decoration: BoxDecoration(borderRadius: BorderRadius.circular(8), border: Border.all(color: RxColors.gold.withAlpha(120))),
                  child: Text(AppScope.of(context).currency, style: RxText.body(11, color: RxColors.gold, weight: FontWeight.w800)),
                ),
              ]),
              const Spacer(),
              Text(s.t('balance'), style: RxText.body(13, color: const Color(0xB3F4F1EA), weight: FontWeight.w700)),
              TweenAnimationBuilder<double>(
                tween: Tween(end: coins.toDouble()),
                duration: const Duration(milliseconds: 700),
                curve: Curves.easeOutCubic,
                builder: (_, v, __) => Directionality(
                  textDirection: TextDirection.ltr,
                  child: Text('${v.round()}', style: RxText.score(46)),
                ),
              ),
              const SizedBox(height: 6),
              Directionality(textDirection: TextDirection.ltr, child: Text(name.toUpperCase(), style: RxText.body(12, color: const Color(0x99F4F1EA), weight: FontWeight.w700))),
            ]),
          ),
        ]),
      ),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.icon, required this.color, required this.label, required this.amount});
  final IconData icon;
  final Color color;
  final String label;
  final int amount;
  @override
  Widget build(BuildContext context) {
    return Panel(
      padding: const EdgeInsets.all(14),
      child: Row(children: [
        Container(
          width: 36,
          height: 36,
          decoration: BoxDecoration(color: color.withAlpha(36), borderRadius: BorderRadius.circular(12)),
          child: Icon(icon, color: color, size: 20),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: RxText.body(12, color: RxColors.muted, weight: FontWeight.w700)),
            CoinAmount(amount, size: 15),
          ]),
        ),
      ]),
    );
  }
}

class _LedgerRow extends StatelessWidget {
  const _LedgerRow({required this.item, required this.at});
  final Map<String, dynamic> item;
  final DateTime at;

  static IconData _icon(String reason) {
    if (reason == 'escrow') return Icons.lock_clock_rounded;
    if (reason == 'prize') return Icons.emoji_events_rounded;
    if (reason.startsWith('refund') || reason == 'stake_adjust') return Icons.undo_rounded;
    if (reason == 'gift' || reason == 'award') return Icons.card_giftcard_rounded;
    if (reason == 'correction') return Icons.tune_rounded;
    return Icons.swap_horiz_rounded;
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final amount = (item['amount'] ?? 0) as int;
    final reason = (item['reason'] ?? '') as String;
    final game = (item['game'] ?? '') as String;
    final note = (item['note'] ?? '') as String;
    final time = '${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}';
    final sub = [if (game.isNotEmpty) gameLabel(context, game), if (note.isNotEmpty) note, time].join(' · ');
    final c = amount > 0 ? RxColors.win : RxColors.flare;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      child: Row(children: [
        Container(
          width: 38,
          height: 38,
          decoration: BoxDecoration(color: c.withAlpha(30), borderRadius: BorderRadius.circular(12)),
          child: Icon(_icon(reason), color: c, size: 20),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(s.t('r_$reason'), style: RxText.body(14, weight: FontWeight.w700)),
            Text(sub, style: RxText.body(12, color: RxColors.muted), maxLines: 1, overflow: TextOverflow.ellipsis),
          ]),
        ),
        CoinAmount(amount, size: 15, signed: true, color: amount > 0 ? RxColors.win : RxColors.bone),
      ]),
    );
  }
}
