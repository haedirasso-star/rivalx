import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

/// Balance and every coin movement on this account, straight from the server's ledger.
class WalletScreen extends StatefulWidget {
  const WalletScreen({super.key});
  @override
  State<WalletScreen> createState() => _WalletScreenState();
}

class _WalletScreenState extends State<WalletScreen> {
  List<Map<String, dynamic>> _items = [];
  bool _loading = true;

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

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    return SafeArea(
      child: RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, RxSpace.xxl), children: [
          Text(s.t('nav_wallet'), style: RxText.display(30)),
          const SizedBox(height: RxSpace.l),
          Container(
            padding: const EdgeInsets.all(RxSpace.xl),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: RxColors.line),
              gradient: LinearGradient(
                begin: AlignmentDirectional.topStart,
                end: AlignmentDirectional.bottomEnd,
                colors: [fade(RxColors.flare, 0.20), RxColors.surface],
              ),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(s.t('balance'), style: RxText.label(color: RxColors.bone)),
              const SizedBox(height: 10),
              CoinAmount(app.coins, size: 40),
              const SizedBox(height: RxSpace.m),
              Text(s.t('wallet_hint'), style: RxText.body(12, color: RxColors.muted)),
            ]),
          ),
          const SizedBox(height: RxSpace.xl),
          SectionLabel(s.t('wallet')),
          if (_loading && _items.isEmpty)
            const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2)))
          else if (_items.isEmpty)
            Panel(child: Text(s.t('wallet_empty'), style: RxText.body(14, color: RxColors.muted)))
          else
            Panel(
              padding: EdgeInsets.zero,
              child: Column(children: [
                for (var i = 0; i < _items.length; i++) ...[
                  if (i > 0) const Divider(),
                  _LedgerRow(item: _items[i]),
                ],
              ]),
            ),
        ]),
      ),
    );
  }
}

class _LedgerRow extends StatelessWidget {
  const _LedgerRow({required this.item});
  final Map<String, dynamic> item;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final amount = (item['amount'] ?? 0) as int;
    final reason = (item['reason'] ?? '') as String;
    final game = (item['game'] ?? '') as String;
    final note = (item['note'] ?? '') as String;
    final at = DateTime.fromMillisecondsSinceEpoch(((item['at'] ?? 0) as int) * 1000).toLocal();
    final date = '${at.year}-${at.month.toString().padLeft(2, '0')}-${at.day.toString().padLeft(2, '0')}';
    final sub = [if (game.isNotEmpty) gameLabel(context, game), if (note.isNotEmpty) note, date].join(' · ');
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: RxSpace.l, vertical: RxSpace.m),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(s.t('r_$reason'), style: RxText.body(14, weight: FontWeight.w600)),
            Text(sub, style: RxText.body(12, color: RxColors.muted), maxLines: 2, overflow: TextOverflow.ellipsis),
          ]),
        ),
        Directionality(
          textDirection: TextDirection.ltr,
          child: CoinAmount(amount, size: 15, signed: true, color: amount > 0 ? RxColors.win : RxColors.bone),
        ),
      ]),
    );
  }
}
