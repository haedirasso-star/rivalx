import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/wordmark.dart';
import 'arena_screen.dart';
import 'challenge_screen.dart';
import 'game_screen.dart';
import 'play_screen.dart';

/// Home: balance, the main call to action, the games, my live challenges and open ones.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.onNavigate});
  final void Function(int tab) onNavigate;
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  List<Map<String, dynamic>> _mine = [];
  List<Map<String, dynamic>> _open = [];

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
      await app.refreshProfile();
      final mine = await app.rpc('challenge_list', {'filter': 'mine'});
      final open = await app.rpc('challenge_list', {'filter': 'open'});
      if (!mounted) return;
      setState(() {
        _mine = (mine['challenges'] as List)
            .cast<Map<String, dynamic>>()
            .where((c) => c['status'] == 'open' || c['status'] == 'live' || c['status'] == 'disputed')
            .toList();
        _open = (open['challenges'] as List).cast<Map<String, dynamic>>().where((c) => c['isMine'] != true).take(5).toList();
      });
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  void _openGame(String game) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => GameScreen(gameId: game)));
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
        child: ListView(padding: const EdgeInsets.fromLTRB(0, RxSpace.m, 0, RxSpace.xxl), children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
            child: Row(children: [
              ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.asset('assets/brand/icon.png', width: 34, height: 34)),
              const SizedBox(width: 10),
              const Wordmark(size: 22),
              const Spacer(),
              GestureDetector(
                onTap: () => widget.onNavigate(3),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(6), border: Border.all(color: RxColors.line)),
                  child: CoinAmount(app.coins),
                ),
              ),
            ]),
          ),
          const SizedBox(height: RxSpace.l),

          if (app.banners.isNotEmpty) ...[
            _Banners(banners: app.banners, onGame: _openGame),
            const SizedBox(height: RxSpace.l),
          ],

          // Hero
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
            child: Container(
              padding: const EdgeInsets.all(RxSpace.xl),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(12),
                gradient: const LinearGradient(
                  begin: AlignmentDirectional.topStart,
                  end: AlignmentDirectional.bottomEnd,
                  colors: [Color(0xFFFF4A1C), Color(0xFFB8300F)],
                ),
              ),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${s.t('hello')} ${app.username}', style: RxText.body(14, color: fade(RxColors.ink, 0.75))),
                const SizedBox(height: 6),
                Text(s.t('hero_title'), style: RxText.display(28, color: RxColors.ink, weight: FontWeight.w900)),
                const SizedBox(height: 6),
                Text(s.t('hero_body'), style: RxText.body(13, color: fade(RxColors.ink, 0.8))),
                const SizedBox(height: RxSpace.l),
                Material(
                  color: RxColors.ink,
                  borderRadius: BorderRadius.circular(6),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(6),
                    onTap: () => widget.onNavigate(2),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
                      child: Text(s.t('start_challenge'), style: RxText.display(14, color: RxColors.bone)),
                    ),
                  ),
                ),
              ]),
            ),
          ),
          const SizedBox(height: RxSpace.xl),

          // Games
          Padding(padding: const EdgeInsets.symmetric(horizontal: RxSpace.l), child: SectionLabel(s.t('games_title'))),
          SizedBox(
            height: 170,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
              itemCount: app.games.length,
              separatorBuilder: (_, __) => const SizedBox(width: RxSpace.m),
              itemBuilder: (_, i) => GamePoster(game: app.games[i], width: 136),
            ),
          ),
          const SizedBox(height: RxSpace.xl),

          if (_mine.isNotEmpty) ...[
            Padding(padding: const EdgeInsets.symmetric(horizontal: RxSpace.l), child: SectionLabel(s.t('my_active'))),
            for (final c in _mine)
              Padding(
                padding: const EdgeInsets.fromLTRB(RxSpace.l, 0, RxSpace.l, RxSpace.s),
                child: ChallengeTile(
                  challenge: c,
                  onTap: () async {
                    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallengeScreen(id: c['id'] as String)));
                    _load();
                  },
                ),
              ),
            const SizedBox(height: RxSpace.l),
          ],

          Padding(
            padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
            child: SectionLabel(
              s.t('live_arena'),
              trailing: GestureDetector(onTap: () => widget.onNavigate(1), child: Text(s.t('see_all'), style: RxText.body(13, color: RxColors.muted))),
            ),
          ),
          if (_open.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
              child: Panel(child: Text(s.t('no_open'), style: RxText.body(14, color: RxColors.muted))),
            )
          else
            for (final c in _open)
              Padding(
                padding: const EdgeInsets.fromLTRB(RxSpace.l, 0, RxSpace.l, RxSpace.s),
                child: ChallengeTile(
                  challenge: c,
                  onTap: () async {
                    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallengeScreen(id: c['id'] as String)));
                    _load();
                  },
                ),
              ),
          const SizedBox(height: RxSpace.xl),

          Padding(
            padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              SectionLabel(s.t('fair_title')),
              Panel(
                child: Column(children: [
                  _FairRow(n: '1', text: s.t('fair_3')),
                  const Divider(height: 24),
                  _FairRow(n: '2', text: s.t('fair_2')),
                  const Divider(height: 24),
                  _FairRow(n: '3', text: s.t('fair_1')),
                ]),
              ),
            ]),
          ),
        ]),
      ),
    );
  }
}

/// Home banners from the control panel; a banner can open a game.
class _Banners extends StatefulWidget {
  const _Banners({required this.banners, required this.onGame});
  final List<Map<String, dynamic>> banners;
  final void Function(String game) onGame;
  @override
  State<_Banners> createState() => _BannersState();
}

class _BannersState extends State<_Banners> {
  final _page = PageController(viewportFraction: 0.92);
  int _index = 0;

  @override
  void dispose() {
    _page.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ar = context.s.isAr;
    return Column(children: [
      SizedBox(
        height: 176,
        child: PageView.builder(
          controller: _page,
          itemCount: widget.banners.length,
          onPageChanged: (i) => setState(() => _index = i),
          itemBuilder: (_, i) {
            final b = widget.banners[i];
            final link = (b['link'] ?? '') as String;
            final title = ((ar ? b['title_ar'] : b['title_en']) ?? '') as String;
            return Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: GestureDetector(
                onTap: link.startsWith('game:') ? () => widget.onGame(link.substring(5)) : null,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: Stack(fit: StackFit.expand, children: [
                    NetImage(b['image'] as String),
                    const DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment.topCenter,
                          end: Alignment.bottomCenter,
                          stops: [0.3, 1],
                          colors: [Color(0x000E0F11), Color(0xE60E0F11)],
                        ),
                      ),
                    ),
                    if (title.isNotEmpty)
                      PositionedDirectional(
                        start: 16,
                        end: 16,
                        bottom: 14,
                        child: Text(title, maxLines: 2, style: RxText.display(22)),
                      ),
                  ]),
                ),
              ),
            );
          },
        ),
      ),
      if (widget.banners.length > 1) ...[
        const SizedBox(height: 10),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          for (var i = 0; i < widget.banners.length; i++)
            AnimatedContainer(
              duration: const Duration(milliseconds: 200),
              margin: const EdgeInsets.symmetric(horizontal: 3),
              width: i == _index ? 18 : 6,
              height: 4,
              decoration: BoxDecoration(color: i == _index ? RxColors.flare : RxColors.line, borderRadius: BorderRadius.circular(2)),
            ),
        ]),
      ],
    ]);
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
