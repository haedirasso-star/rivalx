import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/look.dart';
import 'challenge_screen.dart';

/// "My bets": every game the player entered, what each one won or lost, and the honest total.
class BetsScreen extends StatefulWidget {
  const BetsScreen({super.key});
  @override
  State<BetsScreen> createState() => _BetsScreenState();
}

class _BetsScreenState extends State<BetsScreen> {
  List<Map<String, dynamic>>? _items;
  Map<String, dynamic> _sum = const {};
  String _filter = 'all';

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  Future<void> _load() async {
    if (!mounted) return;
    try {
      final r = await AppScope.read(context).rpc('my_bets');
      if (!mounted) return;
      setState(() {
        _items = ((r['items'] as List?) ?? const []).whereType<Map>().map((m) => m.cast<String, dynamic>()).toList();
        _sum = ((r['summary'] as Map?) ?? const {}).cast<String, dynamic>();
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _items ??= const []);
      showError(context, e);
    }
  }

  int _n(String k) => (_sum[k] as num?)?.toInt() ?? 0;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final all = _items;
    final list = (all ?? const []).where((x) => _filter == 'all' || x['result'] == _filter).toList();
    final net = _n('net');
    return Scaffold(
      appBar: AppBar(title: Text(s.t('bets_title'), style: RxText.display(24))),
      body: RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(24)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(s.t('bets_net'), style: RxText.body(14, color: RxColors.muted, weight: FontWeight.w700)),
              const SizedBox(height: 4),
              CoinAmount(net, size: 34, signed: true, color: net > 0 ? RxColors.win : net < 0 ? RxColors.flare2 : RxColors.bone),
              const SizedBox(height: 16),
              Row(children: [
                _Fact('${_n('won')}', s.t('bets_won'), RxColors.win),
                _Fact('${_n('lost')}', s.t('bets_lost'), RxColors.flare2),
                Expanded(
                  flex: 2,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    CoinAmount(_n('staked'), size: 18),
                    Text(s.t('bets_staked'), style: RxText.body(12.5, color: RxColors.muted, weight: FontWeight.w700)),
                  ]),
                ),
              ]),
            ]),
          ),
          const SizedBox(height: 16),
          Row(children: [
            for (final (i, f) in const ['all', 'won', 'lost', 'active'].indexed) ...[
              if (i > 0) const SizedBox(width: 8),
              Expanded(child: PickChip(label: s.t('bets_$f'), expand: true, active: _filter == f, onTap: () => setState(() => _filter = f))),
            ],
          ]),
          const SizedBox(height: 16),
          if (all == null)
            const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2)))
          else if (list.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 48),
              child: Column(children: [
                const Icon(Icons.receipt_long_rounded, size: 46, color: RxColors.muted),
                const SizedBox(height: 10),
                Text(s.t('bets_empty'), style: RxText.body(15, color: RxColors.muted, weight: FontWeight.w700)),
              ]),
            )
          else
            for (final b in list)
              _BetRow(
                bet: b,
                onTap: () async {
                  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallengeScreen(id: '${b['id']}')));
                  _load();
                },
              ),
        ]),
      ),
    );
  }
}

class _Fact extends StatelessWidget {
  const _Fact(this.value, this.label, this.color);
  final String value, label;
  final Color color;
  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(value, style: RxText.score(22, color: color)),
          const SizedBox(height: 3),
          Text(label, style: RxText.body(12.5, color: RxColors.muted, weight: FontWeight.w700)),
        ]),
      );
}

class _BetRow extends StatelessWidget {
  const _BetRow({required this.bet, required this.onTap});
  final Map<String, dynamic> bet;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final result = '${bet['result']}';
    final stake = (bet['stake'] as num? ?? 0).toInt();
    final net = (bet['net'] as num? ?? 0).toInt();
    final rival = '${bet['rival'] ?? ''}';
    final at = DateTime.fromMillisecondsSinceEpoch((bet['at'] as num? ?? 0).toInt()).toLocal();
    String two(int n) => n.toString().padLeft(2, '0');
    final when = '${at.year}/${two(at.month)}/${two(at.day)}  ${two(at.hour)}:${two(at.minute)}';
    final color = switch (result) { 'won' => RxColors.win, 'lost' => RxColors.flare2, 'active' => RxColors.gold, _ => RxColors.muted };
    final modes = AppScope.of(context).game('${bet['game']}')?.modes.where((m) => m.id == bet['mode']) ?? const [];
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Tap(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(20)),
          child: Row(children: [
            GameGlyph('${bet['game']}', size: 52),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(gameLabel(context, '${bet['game']}'), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(15.5, weight: FontWeight.w900)),
                Text(
                  rival.isNotEmpty ? '${s.t('req_vs')} $rival' : (modes.isNotEmpty ? modes.first.name(s.isAr) : s.t('bets_wait')),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: RxText.body(13, weight: FontWeight.w600),
                ),
                Directionality(textDirection: TextDirection.ltr, child: Text(when, style: RxText.body(12, color: RxColors.muted, weight: FontWeight.w600))),
              ]),
            ),
            const SizedBox(width: 8),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              if (stake == 0)
                Text(s.t('bets_free'), style: RxText.body(15, weight: FontWeight.w900))
              else
                CoinAmount(result == 'won' || result == 'lost' ? net : stake, size: 17, signed: result == 'won', color: result == 'refunded' ? RxColors.muted : color),
              const SizedBox(height: 4),
              Text(s.t('bets_$result'), style: RxText.body(12.5, color: color, weight: FontWeight.w800)),
            ]),
          ]),
        ),
      ),
    );
  }
}
