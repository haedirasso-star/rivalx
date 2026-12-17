import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'arena_screen.dart';
import 'challenge_screen.dart';
import 'game_screen.dart';
import 'play_screen.dart';
import 'search_screen.dart';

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
        _open = (open['challenges'] as List).cast<Map<String, dynamic>>().where((c) => c['isMine'] != true).take(8).toList();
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
        child: ListView(padding: const EdgeInsets.fromLTRB(0, RxSpace.m, 0, 130), children: [
          // Header: who I am, and my UT (tap for the wallet)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
            child: Row(children: [
              GestureDetector(
                onTap: () => widget.onNavigate(4),
                child: Avatar(name: app.username, avatar: app.avatar, size: 46, ring: RxColors.flare),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.t('hello'), style: RxText.body(13, color: RxColors.muted)),
                  Directionality(
                    textDirection: TextDirection.ltr,
                    child: Text(app.username, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.display(20)),
                  ),
                ]),
              ),
              GestureDetector(
                onTap: () => widget.onNavigate(3),
                child: Container(
                  padding: const EdgeInsets.fromLTRB(12, 8, 14, 8),
                  decoration: BoxDecoration(
                    color: RxColors.surface2,
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(color: RxColors.gold.withAlpha(70)),
                  ),
                  child: CoinAmount(app.coins, size: 16),
                ),
              ),
            ]),
          ),
          const SizedBox(height: RxSpace.l),

          if (app.banners.isNotEmpty) ...[
            _Banners(banners: app.banners, onGame: _openGame),
            const SizedBox(height: RxSpace.xl),
          ] else ...[
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
              child: Container(
                padding: const EdgeInsets.all(RxSpace.xl),
                decoration: BoxDecoration(borderRadius: BorderRadius.circular(22), gradient: RxColors.playGradient, boxShadow: rxCardShadow),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.t('hero_title'), style: RxText.display(30, color: Colors.white)),
                  const SizedBox(height: 4),
                  Text(s.t('hero_body'), style: RxText.body(13, color: const Color(0xE6FFFFFF))),
                  const SizedBox(height: RxSpace.l),
                  GestureDetector(
                    onTap: () => widget.onNavigate(2),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
                      decoration: BoxDecoration(color: RxColors.ink, borderRadius: BorderRadius.circular(14)),
                      child: Text(s.t('start_challenge'), style: RxText.body(14, weight: FontWeight.w800)),
                    ),
                  ),
                ]),
              ),
            ),
            const SizedBox(height: RxSpace.xl),
          ],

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
                  onAccept: () async {
                    await acceptChallenge(context, c);
                    _load();
                  },
                ),
              ),
          const SizedBox(height: RxSpace.xl),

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
