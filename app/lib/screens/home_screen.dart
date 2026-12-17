import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/wordmark.dart';
import 'arena_screen.dart';
import 'challenge_screen.dart';
import 'match_flow_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.onNavigate});
  final void Function(int tab) onNavigate;
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  List<dynamic> _open = [];
  bool _claiming = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    try {
      await app.refreshProfile();
      final res = await app.rpc('challenge_list', {'filter': 'open'});
      if (!mounted) return;
      setState(() => _open = (res['challenges'] as List).where((c) => c['isMine'] != true).take(3).toList());
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _claim() async {
    setState(() => _claiming = true);
    final app = AppScope.read(context);
    try {
      await app.rpc('daily_claim');
      await app.refreshProfile();
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _claiming = false);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final daily = (app.profile?['daily'] ?? {}) as Map;
    final dailyAvailable = daily['available'] == true;
    final ludo = ((app.profile?['ratings'] ?? {}) as Map)['ludo'] as Map?;

    return SafeArea(
      child: RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.m, RxSpace.l, RxSpace.xxl), children: [
          Row(children: [
            const Wordmark(size: 24),
            const Spacer(),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(6), border: Border.all(color: RxColors.line)),
              child: CoinAmount(app.coins),
            ),
          ]),
          const SizedBox(height: RxSpace.xl),
          Text('${s.t('hello')} ${app.username}', style: RxText.body(15, color: RxColors.muted)),
          const SizedBox(height: 4),
          Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Text('${ludo?['rating'] ?? 1000}', style: RxText.score(56)),
            const SizedBox(width: 10),
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: TierBadge((ludo?['tier'] ?? 'bronze') as String),
            ),
          ]),
          Text('${s.t('rating')} · ${s.gameName('ludo')}', style: RxText.label()),
          const SizedBox(height: RxSpace.xl),

          // Hero: the one thing to do now.
          Container(
            decoration: BoxDecoration(color: RxColors.flare, borderRadius: BorderRadius.circular(8)),
            padding: const EdgeInsets.all(RxSpace.xl),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(s.t('quick_match'), style: RxText.display(26, color: RxColors.ink, weight: FontWeight.w900)),
              const SizedBox(height: 4),
              Text(s.t('quick_match_sub'), style: RxText.body(14, color: fade(RxColors.ink, 0.75))),
              const SizedBox(height: RxSpace.l),
              Row(children: [
                Text('${s.t('entry')} ', style: RxText.body(13, color: fade(RxColors.ink, 0.7))),
                Text('50', style: RxText.mono(15, color: RxColors.ink)),
                const SizedBox(width: 16),
                Text('${s.t('prize')} ', style: RxText.body(13, color: fade(RxColors.ink, 0.7))),
                Text('90', style: RxText.mono(15, color: RxColors.ink)),
                const Spacer(),
                Material(
                  color: RxColors.ink,
                  borderRadius: BorderRadius.circular(6),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(6),
                    onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MatchFlowScreen(game: 'ludo', stake: 50))),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
                      child: Text(s.t('play_now'), style: RxText.display(14, color: RxColors.bone)),
                    ),
                  ),
                ),
              ]),
            ]),
          ),
          const SizedBox(height: RxSpace.m),

          Panel(
            child: Row(children: [
              const CoinMark(size: 22),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.t('daily_title'), style: RxText.display(15)),
                  const SizedBox(height: 2),
                  Text(dailyAvailable ? '+${daily['amount'] ?? 100} ${s.t('coins')}' : s.t('daily_done'), style: RxText.body(13, color: RxColors.muted)),
                ]),
              ),
              if (dailyAvailable)
                SizedBox(width: 96, child: RxButton(label: s.t('daily_claim'), loading: _claiming, onPressed: _claim)),
            ]),
          ),
          const SizedBox(height: RxSpace.xl),

          SectionLabel(s.t('live_arena'),
              trailing: GestureDetector(
                onTap: () => widget.onNavigate(1),
                child: Text(s.t('see_all'), style: RxText.body(13, color: RxColors.muted)),
              )),
          if (_open.isEmpty)
            Panel(child: Text(s.t('no_open'), style: RxText.body(14, color: RxColors.muted)))
          else
            ..._open.map((c) => Padding(
                  padding: const EdgeInsets.only(bottom: RxSpace.s),
                  child: ChallengeTile(
                    challenge: c as Map<String, dynamic>,
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallengeScreen(id: c['id'] as String)));
                      _load();
                    },
                  ),
                )),
          const SizedBox(height: RxSpace.xl),

          SectionLabel(s.t('fair_title')),
          Panel(
            child: Column(children: [
              _FairRow(n: '1', text: s.t('fair_1')),
              const Divider(height: 24),
              _FairRow(n: '2', text: s.t('fair_2')),
              const Divider(height: 24),
              _FairRow(n: '3', text: s.t('fair_3')),
            ]),
          ),
        ]),
      ),
    );
  }
}

class _FairRow extends StatelessWidget {
  const _FairRow({required this.n, required this.text});
  final String n;
  final String text;
  @override
  Widget build(BuildContext context) {
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(n, style: RxText.score(22, color: RxColors.flare)),
      const SizedBox(width: 14),
      Expanded(child: Text(text, style: RxText.body(14))),
    ]);
  }
}
