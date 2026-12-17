import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/server_dialog.dart';
import 'referee_screen.dart';
import 'splash_screen.dart';
import 'treasury_screen.dart';

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});
  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  List<Map<String, dynamic>> _ledger = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    try {
      await app.refreshProfile();
      final res = await app.rpc('wallet_ledger');
      if (mounted) setState(() => _ledger = (res['items'] as List).cast<Map<String, dynamic>>());
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _rename() async {
    final s = context.s;
    final ctrl = TextEditingController(text: AppScope.read(context).username);
    final name = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: RxColors.surface,
        title: Text(s.t('edit_name'), style: RxText.display(18)),
        content: Directionality(
          textDirection: TextDirection.ltr,
          child: TextField(controller: ctrl, autofocus: true, maxLength: 20, style: RxText.mono(16)),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: Text(s.t('cancel'), style: RxText.body(14))),
          TextButton(onPressed: () => Navigator.pop(ctx, ctrl.text.trim()), child: Text(s.t('save'), style: RxText.body(14, color: RxColors.flare))),
        ],
      ),
    );
    if (name == null || name.isEmpty || !mounted) return;
    final app = AppScope.read(context);
    try {
      await app.rpc('profile_update', {'username': name});
      await app.refreshProfile();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final p = app.profile ?? {};
    final trust = (p['trust'] ?? 100) as int;
    final ratings = (p['ratings'] ?? {}) as Map;

    return SafeArea(
      child: RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, RxSpace.xxl), children: [
          Row(children: [
            Avatar(name: app.username, size: 64, ring: RxColors.flare),
            const SizedBox(width: RxSpace.l),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                GestureDetector(
                  onTap: _rename,
                  child: Row(children: [
                    Flexible(
                      child: Directionality(
                        textDirection: TextDirection.ltr,
                        child: Text(app.username, style: RxText.score(28), overflow: TextOverflow.ellipsis),
                      ),
                    ),
                    const SizedBox(width: 8),
                    const Icon(Icons.edit_outlined, size: 16, color: RxColors.muted),
                  ]),
                ),
                const SizedBox(height: 6),
                CoinAmount(app.coins, size: 17),
              ]),
            ),
          ]),
          const SizedBox(height: RxSpace.xl),
          Panel(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Text(s.t('trust'), style: RxText.label(color: RxColors.bone)),
                const Spacer(),
                Text('$trust / 100', style: RxText.mono(14)),
              ]),
              const SizedBox(height: 10),
              ClipRRect(
                borderRadius: BorderRadius.circular(2),
                child: LinearProgressIndicator(
                  value: trust / 100,
                  minHeight: 4,
                  backgroundColor: RxColors.line,
                  color: trust >= 70 ? RxColors.win : trust >= 40 ? RxColors.gold : RxColors.flare,
                ),
              ),
            ]),
          ),
          const SizedBox(height: RxSpace.xl),
          SectionLabel(s.t('ratings')),
          Panel(
            padding: EdgeInsets.zero,
            child: Column(children: [
              for (final g in const ['ludo', 'pubgm', 'efootball', 'freefire'])
                if (ratings[g] != null)
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: RxSpace.l, vertical: RxSpace.m),
                    child: Row(children: [
                      GameGlyph(g, size: 36),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(s.gameName(g), style: RxText.display(14)),
                          Text(
                            '${ratings[g]['games']} ${s.t('games')} · ${ratings[g]['wins']} ${s.t('wins')}',
                            style: RxText.body(12, color: RxColors.muted),
                          ),
                        ]),
                      ),
                      TierBadge(ratings[g]['tier'] as String),
                      const SizedBox(width: 10),
                      Text('${ratings[g]['rating']}', style: RxText.mono(16)),
                    ]),
                  ),
            ]),
          ),
          const SizedBox(height: RxSpace.xl),
          if (app.isTreasurer) ...[
            RxButton(
              label: s.t('treasury'),
              icon: Icons.account_balance_outlined,
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const TreasuryScreen())),
            ),
            const SizedBox(height: RxSpace.m),
          ],
          if (app.isReferee) ...[
            RxButton(
              label: s.t('referee_panel'),
              secondary: true,
              icon: Icons.gavel_rounded,
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const RefereeScreen())),
            ),
            const SizedBox(height: RxSpace.xl),
          ],
          SectionLabel(s.t('wallet')),
          Panel(
            padding: EdgeInsets.zero,
            child: Column(children: [
              for (var i = 0; i < _ledger.length; i++) ...[
                if (i > 0) const Divider(),
                _LedgerRow(item: _ledger[i]),
              ],
            ]),
          ),
          const SizedBox(height: RxSpace.xl),
          SectionLabel(s.t('account')),
          Panel(
            padding: EdgeInsets.zero,
            child: Column(children: [
              ListTile(
                title: Text(s.t('my_id'), style: RxText.body(14, weight: FontWeight.w600)),
                subtitle: Directionality(
                  textDirection: TextDirection.ltr,
                  child: Text(app.userId, style: RxText.mono(11, color: RxColors.muted)),
                ),
                trailing: const Icon(Icons.copy_rounded, size: 18, color: RxColors.muted),
                onTap: () {
                  Clipboard.setData(ClipboardData(text: app.userId));
                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('copied'))));
                },
              ),
              const Divider(),
              ListTile(
                title: Text(s.t('server_title'), style: RxText.body(14, weight: FontWeight.w600)),
                subtitle: Directionality(
                  textDirection: TextDirection.ltr,
                  child: Text(app.serverLabel, style: RxText.mono(11, color: RxColors.muted)),
                ),
                trailing: const Icon(Icons.dns_outlined, size: 18, color: RxColors.muted),
                onTap: () async {
                  if (await showServerDialog(context) && context.mounted) {
                    Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const SplashScreen()), (_) => false);
                  }
                },
              ),
            ]),
          ),
          const SizedBox(height: RxSpace.xl),
          SectionLabel(s.t('language')),
          Row(children: [
            for (final l in const [('ar', 'العربية'), ('en', 'English')])
              Padding(
                padding: const EdgeInsetsDirectional.only(end: 8),
                child: GestureDetector(
                  onTap: () => app.setLang(l.$1),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                    decoration: BoxDecoration(
                      color: app.lang == l.$1 ? RxColors.bone : RxColors.surface,
                      borderRadius: BorderRadius.circular(6),
                      border: Border.all(color: app.lang == l.$1 ? RxColors.bone : RxColors.line),
                    ),
                    child: Text(l.$2, style: RxText.body(14, color: app.lang == l.$1 ? RxColors.ink : RxColors.bone, weight: FontWeight.w600)),
                  ),
                ),
              ),
          ]),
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
    final at = DateTime.fromMillisecondsSinceEpoch(((item['at'] ?? 0) as int) * 1000).toLocal();
    final date = '${at.year}-${at.month.toString().padLeft(2, '0')}-${at.day.toString().padLeft(2, '0')}';
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: RxSpace.l, vertical: RxSpace.m),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(s.t('r_$reason'), style: RxText.body(14, weight: FontWeight.w600)),
            Text(game.isEmpty ? date : '${s.gameName(game)} · $date', style: RxText.body(12, color: RxColors.muted)),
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
