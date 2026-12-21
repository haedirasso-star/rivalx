import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/games.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../sports/sports_screen.dart';
import '../widgets/totv_live.dart';
import '../widgets/common.dart';
import '../widgets/guest_gate.dart';
import '../widgets/live.dart';
import '../widgets/media.dart';
import 'arena_screen.dart';
import 'challenge_screen.dart';
import 'game_screen.dart';
import 'search_screen.dart';

/// Home: a living feed. Game stories, a hero with video, matches being played right now (tap to
/// watch), quick play, my challenges, the week's best players and open challenges.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.onNavigate});
  final void Function(int tab) onNavigate;
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with SingleTickerProviderStateMixin {
  late final TabController _tabs = TabController(length: 5, vsync: this);
  bool _loading = true;
  List<Map<String, dynamic>> _mine = [];
  List<Map<String, dynamic>> _open = [];
  List<Map<String, dynamic>> _live = [];
  List<Map<String, dynamic>> _top = [];
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (mounted) _load();
    });
    // the live list stays fresh while the home is open
    _poll = Timer.periodic(const Duration(seconds: 15), (_) async {
      if (!mounted) return;
      final live = await loadLive(AppScope.read(context));
      if (mounted) setState(() => _live = live);
    });
  }

  @override
  void dispose() {
    _tabs.dispose();
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    try {
      await app.refreshProfile();
      final results = await Future.wait([
        app.rpc('challenge_list', {'filter': 'mine'}),
        app.rpc('challenge_list', {'filter': 'open'}),
      ]);
      final live = await loadLive(app);
      final top = await loadTop(app);
      if (!mounted) return;
      setState(() {
        _mine = (results[0]['challenges'] as List)
            .cast<Map<String, dynamic>>()
            .where((c) => c['status'] == 'open' || c['status'] == 'live' || c['status'] == 'disputed')
            .toList();
        _open = (results[1]['challenges'] as List).cast<Map<String, dynamic>>().where((c) => c['isMine'] != true).take(6).toList();
        _live = live;
        _top = top;
      });
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _loading = false);
  }

  void _openGame(String game) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => GameScreen(gameId: game)));
  }

  void _story(GameInfo g) {
    final ar = context.s.isAr;
    HapticFeedback.selectionClick();
    StoryViewer.open(
      context,
      StoryViewer(title: g.name(ar), icon: g.icon, items: storyItems(g, ar), actionLabel: context.s.t('play_now'), onAction: () => _openGame(g.id)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final games = app.games;
    final inApp = games.where((g) => g.inApp).toList();
    final external = games.where((g) => !g.inApp).toList();
    final tabs = [
      (Icons.auto_awesome_mosaic_rounded, s.t('tab_all')),
      (Icons.casino_rounded, s.t('tab_ours')),
      (Icons.emoji_events_outlined, s.t('tab_challenges')),
      (Icons.sensors_rounded, s.t('tab_live')),
      (Icons.military_tech_rounded, s.t('tab_champions')),
    ];
    return SafeArea(
      bottom: false,
      child: Column(children: [
        _Header(onWallet: () => widget.onNavigate(3), onProfile: () => widget.onNavigate(4), onSearch: () => _search(games)),
        _SectionTabs(controller: _tabs, tabs: tabs),
        Expanded(
          child: TabBarView(controller: _tabs, children: [
            _feed(context, games, inApp, external),
            _grid(inApp, s.t('play_in_app')),
            _challengesPage(external),
            _livePage(),
            _championsPage(games),
          ]),
        ),
      ]),
    );
  }

  Future<void> _search(List<GameInfo> games) async {
    final s = context.s;
    final picked = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: RxColors.surface,
      builder: (ctx) {
        var q = '';
        return StatefulBuilder(builder: (ctx, set) {
          final found = games.where((g) => q.isEmpty || g.name(true).contains(q) || g.name(false).toLowerCase().contains(q.toLowerCase())).toList();
          return Padding(
            padding: EdgeInsets.fromLTRB(16, 8, 16, 16 + MediaQuery.of(ctx).viewInsets.bottom),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              TextField(autofocus: true, onChanged: (v) => set(() => q = v.trim()), style: RxText.body(15), decoration: InputDecoration(hintText: s.t('search_games'), prefixIcon: const Icon(Icons.search_rounded))),
              const SizedBox(height: 10),
              ConstrainedBox(
                constraints: BoxConstraints(maxHeight: MediaQuery.of(ctx).size.height * 0.5),
                child: ListView(shrinkWrap: true, children: [
                  for (final g in found)
                    ListTile(
                      onTap: () => Navigator.pop(ctx, g.id),
                      leading: ClipRRect(borderRadius: BorderRadius.circular(10), child: SizedBox(width: 44, height: 44, child: NetImage(g.icon))),
                      title: Text(g.name(s.isAr), style: RxText.body(15, weight: FontWeight.w800)),
                    ),
                ]),
              ),
            ]),
          );
        });
      },
    );
    if (picked != null) _openGame(picked);
  }

  Widget _skeleton() => const _Skeleton();

  Widget _grid(List<GameInfo> list, String title) => _loading && list.isEmpty
      ? _skeleton()
      : ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.m, RxSpace.l, 130), children: [
          SectionLabel(title),
          GridView.count(
            crossAxisCount: 2,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: 12,
            crossAxisSpacing: 12,
            childAspectRatio: 0.82,
            children: [for (var i = 0; i < list.length; i++) Reveal(index: i, child: _GameTile(game: list[i], index: i, onTap: () => _openGame(list[i].id)))],
          ),
        ]);

  Widget _challengesPage(List<GameInfo> external) {
    final s = context.s;
    if (_loading) return _skeleton();
    return RefreshIndicator(
      color: RxColors.flare,
      backgroundColor: RxColors.surface,
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.m, RxSpace.l, 130), children: [
        SectionLabel(s.t('challenge_games')),
        GridView.count(
          crossAxisCount: 2,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          mainAxisSpacing: 12,
          crossAxisSpacing: 12,
          childAspectRatio: 0.82,
          children: [for (var i = 0; i < external.length; i++) Reveal(index: i, child: _GameTile(game: external[i], index: i, onTap: () => _openGame(external[i].id)))],
        ),
        const SizedBox(height: RxSpace.xl),
        SectionLabel(s.t('live_arena')),
        if (_open.isEmpty)
          Panel(child: Text(s.t('no_open'), style: RxText.body(14, color: RxColors.muted)))
        else
          for (final c in _open)
            Padding(
              padding: const EdgeInsets.only(bottom: RxSpace.s),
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
      ]),
    );
  }

  Widget _livePage() {
    if (_loading) return _skeleton();
    return RefreshIndicator(
      color: RxColors.flare,
      backgroundColor: RxColors.surface,
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.m, RxSpace.l, 130), children: [
        if (_live.isEmpty)
          _EmptyLive(onPlay: () => _tabs.animateTo(1))
        else
          for (var i = 0; i < _live.length; i++) Padding(padding: const EdgeInsets.only(bottom: 12), child: Reveal(index: i, child: SizedBox(height: 170, child: LiveMatchCard(match: _live[i], width: double.infinity)))),
      ]),
    );
  }

  Widget _championsPage(List<GameInfo> games) {
    final s = context.s;
    if (_loading) return _skeleton();
    return ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.m, RxSpace.l, 130), children: [
      SectionLabel(s.t('top_week')),
      TopPlayers(players: _top),
    ]);
  }

  Widget _feed(BuildContext context, List<GameInfo> games, List<GameInfo> inApp, List<GameInfo> external) {
    final s = context.s;
    final app = AppScope.of(context);
    var n = 0;
    if (_loading && _live.isEmpty && _open.isEmpty) return _skeleton();
    return RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(0, RxSpace.m, 0, 130), children: [

          // stories: one ring per game
          Reveal(
            index: n++,
            child: SizedBox(
              height: 98,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
                itemCount: games.length,
                separatorBuilder: (_, __) => const SizedBox(width: 14),
                itemBuilder: (_, i) => _StoryRing(game: games[i], fresh: games[i].video.isNotEmpty || games[i].gallery.isNotEmpty, onTap: () => _story(games[i])),
              ),
            ),
          ),
          const SizedBox(height: RxSpace.m),

          Reveal(index: n++, child: _Hero(banners: app.banners, games: games, onGame: _openGame)),
          const SizedBox(height: RxSpace.xl),

          // TOTV Live: appears and hides by itself (online settings + the channel's own switch)
          const TotvLiveCard(),

          // football: live and today's matches, line-ups, tables, goal alerts
          const SportsStrip(),

          // live now
          Reveal(
            index: n++,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
              child: Row(children: [
                const LiveDot(size: 8),
                const SizedBox(width: 4),
                Text(s.t('live_now'), style: RxText.display(20)),
                const Spacer(),
                if (_live.isNotEmpty) Text('${_live.length}', style: RxText.score(16, color: const Color(0xFFFF2D46))),
              ]),
            ),
          ),
          const SizedBox(height: RxSpace.s),
          Reveal(
            index: n++,
            child: _live.isEmpty
                ? Padding(
                    padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
                    child: _EmptyLive(onPlay: () => widget.onNavigate(2)),
                  )
                : AutoScrollRow(height: 170, children: [for (final m in _live) LiveMatchCard(match: m)]),
          ),
          const SizedBox(height: RxSpace.xl),

          // play inside RivalX
          if (inApp.isNotEmpty) ...[
            Reveal(index: n++, child: Padding(padding: const EdgeInsets.symmetric(horizontal: RxSpace.l), child: SectionLabel(s.t('play_in_app')))),
            Reveal(
              index: n++,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
                child: GridView.count(
                  crossAxisCount: 2,
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  mainAxisSpacing: 12,
                  crossAxisSpacing: 12,
                  childAspectRatio: 0.82,
                  children: [for (var i = 0; i < inApp.length; i++) _GameTile(game: inApp[i], index: i, onTap: () => _openGame(inApp[i].id))],
                ),
              ),
            ),
            const SizedBox(height: RxSpace.xl),
          ],

          if (_mine.isNotEmpty) ...[
            Reveal(index: n++, child: Padding(padding: const EdgeInsets.symmetric(horizontal: RxSpace.l), child: SectionLabel(s.t('my_active')))),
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

          // the big external games
          if (external.isNotEmpty) ...[
            Reveal(index: n++, child: Padding(padding: const EdgeInsets.symmetric(horizontal: RxSpace.l), child: SectionLabel(s.t('challenge_games')))),
            Reveal(
              index: n++,
              child: SizedBox(
                height: 210,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
                  itemCount: external.length,
                  separatorBuilder: (_, __) => const SizedBox(width: 12),
                  itemBuilder: (_, i) => SizedBox(width: 150, child: _GameTile(game: external[i], index: i, onTap: () => _openGame(external[i].id))),
                ),
              ),
            ),
            const SizedBox(height: RxSpace.xl),
          ],

          Reveal(index: n++, child: Padding(padding: const EdgeInsets.symmetric(horizontal: RxSpace.l), child: SectionLabel(s.t('top_week')))),
          Reveal(index: n++, child: Padding(padding: const EdgeInsets.symmetric(horizontal: RxSpace.l), child: TopPlayers(players: _top))),
          const SizedBox(height: RxSpace.xl),

          Reveal(
            index: n++,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
              child: SectionLabel(
                s.t('live_arena'),
                trailing: GestureDetector(onTap: () => widget.onNavigate(1), child: Text(s.t('see_all'), style: RxText.body(13, color: RxColors.muted))),
              ),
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
        ]),
      );
  }
}

/// The section tabs under the top bar: an icon and a word each, a light line under the
/// chosen one; swipe the page or tap a tab.
class _SectionTabs extends StatelessWidget {
  const _SectionTabs({required this.controller, required this.tabs});
  final TabController controller;
  final List<(IconData, String)> tabs;
  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(top: 6),
      decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0x14FFFFFF)))),
      child: TabBar(
        controller: controller,
        isScrollable: true,
        tabAlignment: TabAlignment.start,
        dividerColor: Colors.transparent,
        indicatorColor: RxColors.flare,
        indicatorWeight: 3,
        indicatorSize: TabBarIndicatorSize.label,
        labelColor: RxColors.bone,
        unselectedLabelColor: RxColors.muted,
        labelPadding: const EdgeInsets.symmetric(horizontal: 14),
        labelStyle: RxText.body(12.5, weight: FontWeight.w800),
        unselectedLabelStyle: RxText.body(12.5, weight: FontWeight.w700),
        tabs: [
          for (final t in tabs)
            Tab(
              height: 58,
              icon: Icon(t.$1, size: 22),
              iconMargin: const EdgeInsets.only(bottom: 4),
              text: t.$2,
            ),
        ],
      ),
    );
  }
}

/// Grey blocks that shimmer while the page loads.
class _Skeleton extends StatefulWidget {
  const _Skeleton();
  @override
  State<_Skeleton> createState() => _SkeletonState();
}

class _SkeletonState extends State<_Skeleton> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 1300))..repeat();
  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    Widget block(double h, {double? w}) => Container(
          height: h,
          width: w,
          margin: const EdgeInsets.only(bottom: 12),
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(16), color: const Color(0x14FFFFFF)),
        );
    return AnimatedBuilder(
      animation: _a,
      builder: (_, ch) => ShaderMask(
        blendMode: BlendMode.srcATop,
        shaderCallback: (r) => LinearGradient(
          begin: Alignment(-1.5 + _a.value * 3, 0),
          end: Alignment(-0.5 + _a.value * 3, 0),
          colors: const [Color(0x00FFFFFF), Color(0x22FFFFFF), Color(0x00FFFFFF)],
        ).createShader(r),
        child: ch,
      ),
      child: ListView(padding: const EdgeInsets.all(RxSpace.l), physics: const NeverScrollableScrollPhysics(), children: [
        block(180),
        Row(children: [Expanded(child: block(140)), const SizedBox(width: 12), Expanded(child: block(140))]),
        block(24, w: 140),
        Row(children: [Expanded(child: block(110)), const SizedBox(width: 12), Expanded(child: block(110)), const SizedBox(width: 12), Expanded(child: block(110))]),
        block(90),
        block(90),
      ]),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.onWallet, required this.onProfile, required this.onSearch});
  final VoidCallback onWallet, onProfile, onSearch;
  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(RxSpace.l, 6, RxSpace.l, 0),
      child: Row(children: [
        GestureDetector(onTap: onProfile, child: Avatar(name: app.username, avatar: app.avatar, size: 38, ring: RxColors.flare)),
        const SizedBox(width: 10),
        _IconPill(icon: Icons.search_rounded, onTap: onSearch),
        const Spacer(),
        // the wordmark in the middle, like a real platform
        Directionality(
          textDirection: TextDirection.ltr,
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Text('RIVAL', style: RxText.score(22, color: RxColors.bone)),
            ShaderMask(
              shaderCallback: (r) => RxColors.playGradient.createShader(r),
              child: Text('X', style: RxText.score(24, color: Colors.white)),
            ),
          ]),
        ),
        const Spacer(),
        if (app.isGuest)
          GestureDetector(
            onTap: () => askToSignIn(context),
            child: Container(
              padding: const EdgeInsets.fromLTRB(14, 7, 14, 7),
              decoration: BoxDecoration(color: RxColors.flare, borderRadius: BorderRadius.circular(20)),
              child: Text(context.s.t('sign_in'), style: RxText.body(13.5, color: Colors.white, weight: FontWeight.w800)),
            ),
          )
        else
        GestureDetector(
          onTap: onWallet,
          child: Container(
            padding: const EdgeInsets.fromLTRB(12, 6, 12, 6),
            decoration: BoxDecoration(
              gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xB31FAF74), Color(0x99064E3B)]),
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: const Color(0x66FFFFFF)),
              boxShadow: [BoxShadow(color: const Color(0xFF10B981).withAlpha(60), blurRadius: 14)],
            ),
            child: Directionality(textDirection: TextDirection.ltr, child: Text('${app.coins}', style: RxText.score(17, color: Colors.white))),
          ),
        ),
      ]),
    );
  }
}

class _IconPill extends StatelessWidget {
  const _IconPill({required this.icon, required this.onTap});
  final IconData icon;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          width: 38,
          height: 38,
          decoration: BoxDecoration(color: const Color(0x14FFFFFF), shape: BoxShape.circle, border: Border.all(color: const Color(0x1FFFFFFF))),
          child: Icon(icon, size: 20, color: RxColors.bone),
        ),
      );
}

/// A game's story ring: the ring turns slowly when there is something new to watch.
class _StoryRing extends StatefulWidget {
  const _StoryRing({required this.game, required this.fresh, required this.onTap});
  final GameInfo game;
  final bool fresh;
  final VoidCallback onTap;
  @override
  State<_StoryRing> createState() => _StoryRingState();
}

class _StoryRingState extends State<_StoryRing> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(seconds: 6))..repeat();
  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ar = context.s.isAr;
    return GestureDetector(
      onTap: widget.onTap,
      child: SizedBox(
        width: 70,
        child: Column(children: [
          AnimatedBuilder(
            animation: _a,
            builder: (_, ch) => Container(
              width: 68,
              height: 68,
              padding: const EdgeInsets.all(2.5),
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: SweepGradient(
                  transform: GradientRotation(_a.value * 2 * math.pi),
                  colors: widget.fresh
                      ? const [Color(0xFFFF4A1C), Color(0xFFF5C451), Color(0xFFFF2D88), Color(0xFFFF4A1C)]
                      : const [Color(0xFF3A3F4B), Color(0xFF5A6070), Color(0xFF3A3F4B)],
                ),
              ),
              child: ch,
            ),
            child: Container(
              padding: const EdgeInsets.all(2.5),
              decoration: const BoxDecoration(color: RxColors.ink, shape: BoxShape.circle),
              child: ClipOval(child: NetImage(widget.game.icon)),
            ),
          ),
          const SizedBox(height: 5),
          Text(widget.game.name(ar), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(11, weight: FontWeight.w700)),
        ]),
      ),
    );
  }
}

/// The hero: banners from the control panel (picture or video), each one drifting slowly,
/// moving on by itself every few seconds. Without banners, the games' own art is used.
class _Hero extends StatefulWidget {
  const _Hero({required this.banners, required this.games, required this.onGame});
  final List<Map<String, dynamic>> banners;
  final List<GameInfo> games;
  final void Function(String game) onGame;
  @override
  State<_Hero> createState() => _HeroState();
}

class _HeroState extends State<_Hero> {
  final _page = PageController(viewportFraction: 0.9);
  int _index = 0;
  Timer? _auto;

  List<Map<String, dynamic>> get _slides {
    if (widget.banners.isNotEmpty) return widget.banners;
    return [
      for (final g in widget.games.take(5))
        {'image': g.background, 'video': g.video, 'title_ar': g.name(true), 'title_en': g.name(false), 'link': 'game:${g.id}'}
    ];
  }

  @override
  void initState() {
    super.initState();
    _auto = Timer.periodic(const Duration(seconds: 6), (_) {
      if (!_page.hasClients || _slides.length < 2) return;
      _page.animateToPage((_index + 1) % _slides.length, duration: const Duration(milliseconds: 650), curve: Curves.easeInOutCubic);
    });
  }

  @override
  void dispose() {
    _auto?.cancel();
    _page.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final slides = _slides;
    if (slides.isEmpty) return const SizedBox.shrink();
    return Column(children: [
      SizedBox(
        height: 200,
        child: PageView.builder(
          controller: _page,
          itemCount: slides.length,
          onPageChanged: (i) => setState(() => _index = i),
          itemBuilder: (_, i) {
            final b = slides[i];
            final link = (b['link'] ?? '') as String;
            final title = ((s.isAr ? b['title_ar'] : b['title_en']) ?? '') as String;
            final video = (b['video'] ?? '') as String;
            return AnimatedBuilder(
              animation: _page,
              builder: (_, ch) {
                var d = 0.0;
                if (_page.hasClients && _page.position.haveDimensions) d = (_page.page! - i).abs();
                return Transform.scale(scale: 1 - (d * 0.06).clamp(0.0, 0.06), child: ch);
              },
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 5),
                child: GestureDetector(
                  onTap: link.startsWith('game:') ? () => widget.onGame(link.substring(5)) : null,
                  child: Container(
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), boxShadow: rxCardShadow),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(18),
                      child: Stack(fit: StackFit.expand, children: [
                        if (video.isNotEmpty && i == _index) PromoVideo(url: video, fallback: (b['image'] ?? '') as String) else DriftImage(url: (b['image'] ?? '') as String),
                        const DecoratedBox(
                          decoration: BoxDecoration(
                            gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, stops: [0.35, 1], colors: [Color(0x000E0F11), Color(0xEE0E0F11)]),
                          ),
                        ),
                        PositionedDirectional(
                          start: 16,
                          end: 16,
                          bottom: 14,
                          child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                            Expanded(child: Text(title, maxLines: 2, style: RxText.display(24))),
                            if (link.startsWith('game:'))
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                                decoration: BoxDecoration(gradient: RxColors.playGradient, borderRadius: BorderRadius.circular(20)),
                                child: Text(s.t('play_now'), style: RxText.body(13, color: Colors.white, weight: FontWeight.w900)),
                              ),
                          ]),
                        ),
                      ]),
                    ),
                  ),
                ),
              ),
            );
          },
        ),
      ),
      if (slides.length > 1) ...[
        const SizedBox(height: 10),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          for (var i = 0; i < slides.length; i++)
            AnimatedContainer(
              duration: const Duration(milliseconds: 250),
              margin: const EdgeInsets.symmetric(horizontal: 3),
              width: i == _index ? 20 : 6,
              height: 4,
              decoration: BoxDecoration(color: i == _index ? RxColors.flare : RxColors.line, borderRadius: BorderRadius.circular(2)),
            ),
        ]),
      ],
    ]);
  }
}

/// A big game tile with its poster drifting and a light sweep across it.
class _GameTile extends StatefulWidget {
  const _GameTile({required this.game, required this.index, required this.onTap});
  final GameInfo game;
  final int index;
  final VoidCallback onTap;
  @override
  State<_GameTile> createState() => _GameTileState();
}

class _GameTileState extends State<_GameTile> with SingleTickerProviderStateMixin {
  late final AnimationController _shine = AnimationController(vsync: this, duration: const Duration(milliseconds: 4200))..repeat();
  bool _down = false;
  @override
  void dispose() {
    _shine.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final g = widget.game;
    return GestureDetector(
      onTapDown: (_) => setState(() => _down = true),
      onTapCancel: () => setState(() => _down = false),
      onTapUp: (_) => setState(() => _down = false),
      onTap: widget.onTap,
      child: AnimatedScale(
        scale: _down ? 0.96 : 1,
        duration: const Duration(milliseconds: 120),
        child: Container(
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(16), boxShadow: rxCardShadow),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(16),
            child: Stack(fit: StackFit.expand, children: [
              DriftImage(url: g.poster.isNotEmpty ? g.poster : g.background, seconds: 12 + widget.index * 3),
              const DecoratedBox(
                decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, stops: [0.4, 1], colors: [Color(0x000E0F11), Color(0xF20E0F11)])),
              ),
              AnimatedBuilder(
                animation: _shine,
                builder: (_, __) {
                  final t = (_shine.value + widget.index * 0.27) % 1.0;
                  return t > 0.35
                      ? const SizedBox.shrink()
                      : Transform.translate(
                          offset: Offset((t / 0.35) * 420 - 160, 0),
                          child: Transform.rotate(
                            angle: 0.35,
                            child: Container(
                              width: 50,
                              decoration: const BoxDecoration(gradient: LinearGradient(colors: [Color(0x00FFFFFF), Color(0x26FFFFFF), Color(0x00FFFFFF)])),
                            ),
                          ),
                        );
                },
              ),
              DecoratedBox(decoration: BoxDecoration(borderRadius: BorderRadius.circular(16), border: Border.all(color: const Color(0x22FFFFFF)))),
              PositionedDirectional(
                start: 12,
                end: 12,
                bottom: 12,
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(g.name(s.isAr), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.display(18)),
                  const SizedBox(height: 4),
                  Row(children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(gradient: g.practiceOnly ? null : RxColors.playGradient, color: g.practiceOnly ? RxColors.win : null, borderRadius: BorderRadius.circular(10)),
                      child: Text(g.practiceOnly ? s.t('free_word') : (g.inApp ? s.t('play_now') : s.t('start_challenge')),
                          style: RxText.body(11, color: Colors.white, weight: FontWeight.w900)),
                    ),
                  ]),
                ]),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

class _EmptyLive extends StatelessWidget {
  const _EmptyLive({required this.onPlay});
  final VoidCallback onPlay;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        gradient: const LinearGradient(colors: [Color(0xFF2A1220), Color(0xFF16121E)]),
        border: Border.all(color: const Color(0x33FF2D46)),
      ),
      child: Row(children: [
        Container(
          width: 44,
          height: 44,
          decoration: BoxDecoration(shape: BoxShape.circle, color: const Color(0x22FF2D46), border: Border.all(color: const Color(0x44FF2D46))),
          child: const Icon(Icons.bolt_rounded, color: Color(0xFFFF6B7D), size: 24),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(s.t('live_empty_title'), style: RxText.body(15, weight: FontWeight.w800)),
            Text(s.t('live_empty_body'), style: RxText.body(12, color: RxColors.muted)),
          ]),
        ),
        GestureDetector(
          onTap: onPlay,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
            decoration: BoxDecoration(gradient: RxColors.playGradient, borderRadius: BorderRadius.circular(14)),
            child: Text(s.t('play_now'), style: RxText.body(13, color: Colors.white, weight: FontWeight.w900)),
          ),
        ),
      ]),
    );
  }
}
