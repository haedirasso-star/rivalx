import 'dart:async';

import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/games.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../sports/sports_screen.dart';
import '../widgets/common.dart';
import '../widgets/guest_gate.dart';
import '../widgets/live.dart';
import '../widgets/look.dart';
import '../widgets/media.dart';
import '../widgets/totv_live.dart';
import 'arena_screen.dart';
import 'challenge_screen.dart';
import 'game_screen.dart';
import 'search_screen.dart';

const ballIcon = 'assets/home/football_icon.jpg';
const ballArt = 'assets/home/football_background.jpg';

/// Home: football and our own games first (stories, the big picture, one-tap replay, a card
/// per game with its video or art), then matches being played, open challenges and the
/// challenges held in other games.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.onNavigate});
  final void Function(int tab) onNavigate;
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  List<Map<String, dynamic>> _mine = [];
  List<Map<String, dynamic>> _open = [];
  List<Map<String, dynamic>> _live = [];
  LastGame? _last;
  bool _replaying = false;
  Timer? _poll;
  final _matches = HomeMatches();

  @override
  void initState() {
    super.initState();
    _matches.start();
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
    _poll?.cancel();
    _matches.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    LastGame.load().then((l) {
      if (mounted) setState(() => _last = l);
    });
    try {
      await app.refreshProfile();
      final results = await Future.wait([
        app.rpc('challenge_list', {'filter': 'mine'}),
        app.rpc('challenge_list', {'filter': 'open'}),
      ]);
      final live = await loadLive(app);
      if (!mounted) return;
      setState(() {
        _mine = (results[0]['challenges'] as List)
            .cast<Map<String, dynamic>>()
            .where((c) => c['status'] == 'open' || c['status'] == 'live' || c['status'] == 'disputed')
            .toList()
          ..sort((a, b) => (a['status'] == 'live' ? 0 : 1).compareTo(b['status'] == 'live' ? 0 : 1));
        _open = (results[1]['challenges'] as List).cast<Map<String, dynamic>>().where((c) => c['isMine'] != true).take(4).toList();
        _live = live;
      });
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _push(Widget page) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => page));
    if (mounted) _load();
  }

  void _story(GameInfo g) {
    final ar = context.s.isAr;
    StoryViewer.open(
      context,
      StoryViewer(title: g.name(ar), icon: g.icon, items: storyItems(g, ar), actionLabel: context.s.t('play_now'), onAction: () => _push(GameScreen(gameId: g.id))),
    );
  }

  Future<void> _replay(LastGame l) async {
    final g = AppScope.read(context).game(l.game);
    if (g == null || _replaying) return;
    if (l.stake > 0 && !checkStake(context, g.minStake, l.stake)) return;
    setState(() => _replaying = true);
    try {
      await startChallenge(context, game: l.game, mode: l.mode.isEmpty ? null : l.mode, stake: l.stake);
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) {
      setState(() => _replaying = false);
      _load();
    }
  }

  static const _order = ['domino', 'discs3', 'tawla', 'cards51'];

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final ar = s.isAr;
    final app = AppScope.of(context);
    final own = app.games.where((g) => g.inApp).toList()..sort((a, b) => _order.indexOf(a.id).compareTo(_order.indexOf(b.id)));
    final external = app.games.where((g) => !g.inApp).toList();
    final last = _last;
    final lastGame = last == null ? null : app.game(last.game);
    final pad = const EdgeInsets.symmetric(horizontal: 16);
    var n = 0;

    return SafeArea(
      bottom: false,
      child: Column(children: [
        _Header(onWallet: () => widget.onNavigate(4), onProfile: () => widget.onNavigate(5)),
        Expanded(
          child: RefreshIndicator(
            color: RxColors.flare,
            backgroundColor: RxColors.surface,
            onRefresh: () => Future.wait([_load(), _matches.load()]),
            child: ListView(padding: const EdgeInsets.fromLTRB(0, 14, 0, 120), children: [
              // football and our games, a story each
              Padding(
                padding: pad,
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(child: Reveal(index: 0, child: _Story(label: s.t('nav_sport'), image: Image.asset(ballIcon, fit: BoxFit.cover), onTap: () => widget.onNavigate(2)))),
                  for (final (i, g) in own.indexed) Expanded(child: Reveal(index: i + 1, child: _Story(label: g.name(ar), image: NetImage(g.icon), onTap: () => _story(g)))),
                ]),
              ),
              const SizedBox(height: 16),
              Reveal(index: n++, child: _Hero(matches: _matches, banners: app.banners, onGame: (id) => _push(GameScreen(gameId: id)), onSports: () => widget.onNavigate(2))),
              const SizedBox(height: 14),

              // a match of mine being played comes before everything else
              for (final c in _mine.where((c) => c['status'] == 'live').take(2))
                Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 12), child: ChallengeTile(challenge: c, onTap: () => _push(ChallengeScreen(id: c['id'] as String)))),

              // football: live and coming matches, then the channel
              SportsStrip(matches: _matches, onAll: () => widget.onNavigate(2)),
              const TotvLiveCard(),

              for (final c in _mine.where((c) => c['status'] != 'live').take(2))
                Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 12), child: ChallengeTile(challenge: c, onTap: () => _push(ChallengeScreen(id: c['id'] as String)))),

              if (_mine.isEmpty && last != null && lastGame != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                  child: Tap(
                    onTap: () => _replay(last),
                    child: Container(
                      padding: const EdgeInsets.all(9),
                      decoration: BoxDecoration(color: RxColors.bone, borderRadius: BorderRadius.circular(20)),
                      child: Row(children: [
                        GameGlyph(last.game, size: 48),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(s.t('last_game'), style: RxText.body(15.5, color: RxColors.ink, weight: FontWeight.w900)),
                            Text(
                              '${lastGame.name(ar)}، ${last.stake == 0 ? s.t('bets_free') : '${fmtIqd(last.stake)} ${s.t('iqd_short')}'}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: RxText.body(13, color: fade(RxColors.ink, 0.72), weight: FontWeight.w700),
                            ),
                          ]),
                        ),
                        Container(
                          width: 48,
                          height: 48,
                          decoration: BoxDecoration(color: RxColors.ink, borderRadius: BorderRadius.circular(14)),
                          child: _replaying
                              ? Padding(padding: EdgeInsets.all(14), child: CircularProgressIndicator(strokeWidth: 2.4, color: RxColors.gold))
                              : Icon(Icons.play_arrow_rounded, color: RxColors.gold, size: 30),
                        ),
                      ]),
                    ),
                  ),
                ),

              // the arena and my bets, one tap away
              Padding(
                padding: pad,
                child: Row(children: [
                  Expanded(child: _Shortcut(icon: Icons.local_fire_department_rounded, color: RxColors.flare2, title: s.t('arena_title'), sub: s.t('arena_sub'), onTap: () => widget.onNavigate(1))),
                  const SizedBox(width: 10),
                  Expanded(child: _Shortcut(icon: Icons.receipt_long_rounded, color: RxColors.gold, title: s.t('bets_title'), sub: s.t('bets_sub'), onTap: () => app.isGuest ? askToSignIn(context) : widget.onNavigate(3))),
                ]),
              ),
              const SizedBox(height: 24),

              Padding(padding: pad, child: SectionLabel(s.t('home_our_games'))),
              for (final g in own) Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 14), child: _GameCard(game: g, onTap: () => _push(GameScreen(gameId: g.id)))),
              const SizedBox(height: 10),


              if (_live.isNotEmpty) ...[
                Padding(
                  padding: pad,
                  child: Row(children: [const LiveDot(size: 8), const SizedBox(width: 6), Text(s.t('live_now'), style: RxText.display(22))]),
                ),
                const SizedBox(height: 10),
                AutoScrollRow(height: 170, children: [for (final m in _live) LiveMatchCard(match: m)]),
                const SizedBox(height: 24),
              ],

              if (_open.isNotEmpty) ...[
                Padding(
                  padding: pad,
                  child: SectionLabel(
                    s.t('live_arena'),
                    trailing: Tap(onTap: () => widget.onNavigate(1), child: Padding(padding: const EdgeInsets.all(10), child: Text(s.t('see_all'), style: RxText.body(14, color: RxColors.flare2, weight: FontWeight.w800)))),
                  ),
                ),
                for (final c in _open)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                    child: ChallengeTile(
                      challenge: c,
                      onTap: () => _push(ChallengeScreen(id: c['id'] as String)),
                      onAccept: () async {
                        await acceptChallenge(context, c);
                        if (mounted) _load();
                      },
                    ),
                  ),
                const SizedBox(height: 12),
              ],

              if (external.isNotEmpty) ...[
                Padding(padding: pad, child: SectionLabel(s.t('home_ext'))),
                SizedBox(
                  height: 140,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    padding: pad,
                    itemCount: external.length,
                    separatorBuilder: (_, __) => const SizedBox(width: 12),
                    itemBuilder: (_, i) => Tap(
                      onTap: () => _push(GameScreen(gameId: external[i].id)),
                      child: SizedBox(
                        width: 108,
                        child: Column(children: [
                          GameGlyph(external[i].id, size: 108),
                          const SizedBox(height: 6),
                          Text(external[i].name(ar), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(13, weight: FontWeight.w800)),
                        ]),
                      ),
                    ),
                  ),
                ),
              ],
            ]),
          ),
        ),
      ]),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.onWallet, required this.onProfile});
  final VoidCallback onWallet, onProfile;
  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final s = context.s;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
      child: Row(children: [
        Directionality(
          textDirection: TextDirection.ltr,
          child: Transform(
            transform: Matrix4.skewX(-0.1),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Text('RIVAL', style: RxText.brand(25)),
              Text('X', style: RxText.brand(25, color: const Color(0xFFFF5A26))),
            ]),
          ),
        ),
        const Spacer(),
        if (app.isGuest)
          Tap(
            onTap: () => askToSignIn(context),
            child: Container(
              height: 44,
              padding: const EdgeInsets.symmetric(horizontal: 18),
              alignment: Alignment.center,
              decoration: BoxDecoration(color: RxColors.flare, borderRadius: BorderRadius.circular(22)),
              child: Text(s.t('sign_in'), style: RxText.body(14, color: Colors.white, weight: FontWeight.w900)),
            ),
          )
        else
          Tap(
            label: s.t('nav_wallet'),
            onTap: onWallet,
            child: Container(
              height: 44,
              padding: const EdgeInsetsDirectional.fromSTEB(14, 0, 4, 0),
              decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(22), border: Border.all(color: RxColors.line)),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                // the balance counts to its new value
                TweenAnimationBuilder<double>(
                  tween: Tween(end: app.coins.toDouble()),
                  duration: const Duration(milliseconds: 800),
                  curve: Curves.easeOutCubic,
                  builder: (_, v, __) => CoinAmount(v.round(), size: 16, color: RxColors.gold),
                ),
                const SizedBox(width: 10),
                Container(
                  width: 36,
                  height: 36,
                  decoration: const BoxDecoration(color: RxColors.flare, shape: BoxShape.circle),
                  child: const Icon(Icons.add_rounded, color: Colors.white, size: 24),
                ),
              ]),
            ),
          ),
        const SizedBox(width: 10),
        Tap(label: s.t('nav_me'), onTap: onProfile, child: Avatar(name: app.username, avatar: app.avatar, size: 44, ring: RxColors.line)),
      ]),
    );
  }
}

class _Story extends StatelessWidget {
  const _Story({required this.label, required this.image, required this.onTap});
  final String label;
  final Widget image;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Tap(
        label: label,
        onTap: onTap,
        child: Column(children: [
          Container(
            width: 64,
            height: 64,
            padding: const EdgeInsets.all(3),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(22),
              gradient: const LinearGradient(begin: Alignment.topRight, end: Alignment.bottomLeft, colors: [Color(0xFFFFC24A), Color(0xFFF4511E)]),
            ),
            child: Container(
              padding: const EdgeInsets.all(3),
              decoration: BoxDecoration(color: RxColors.ink, borderRadius: BorderRadius.circular(19)),
              child: ClipRRect(borderRadius: BorderRadius.circular(16), child: SizedBox.expand(child: image)),
            ),
          ),
          const SizedBox(height: 5),
          Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12.5, weight: FontWeight.w700)),
        ]),
      );
}

class _Shortcut extends StatelessWidget {
  const _Shortcut({required this.icon, required this.color, required this.title, required this.sub, required this.onTap});
  final IconData icon;
  final Color color;
  final String title, sub;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Tap(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
          decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(20)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Icon(icon, color: color, size: 24),
              const SizedBox(width: 8),
              Expanded(child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.display(19))),
            ]),
            const SizedBox(height: 2),
            Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12, color: RxColors.muted, weight: FontWeight.w600)),
          ]),
        ),
      );
}

/// The big picture: real matches (live, then the next ones), our games, then the banners from the dashboard; it moves on by
/// itself and can be swiped.
class _Hero extends StatefulWidget {
  const _Hero({required this.matches, required this.banners, required this.onGame, required this.onSports});
  final HomeMatches matches;
  final List<Map<String, dynamic>> banners;
  final void Function(String game) onGame;
  final VoidCallback onSports;
  @override
  State<_Hero> createState() => _HeroState();
}

class _HeroState extends State<_Hero> {
  final _page = PageController();
  int _index = 0;
  int _count = 1;
  Timer? _auto;

  @override
  void initState() {
    super.initState();
    _auto = Timer.periodic(const Duration(seconds: 5), (_) {
      if (!_page.hasClients || _count < 2) return;
      _page.animateToPage((_index + 1) % _count, duration: const Duration(milliseconds: 600), curve: Curves.easeInOutCubic);
    });
  }

  @override
  void dispose() {
    _auto?.cancel();
    _page.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(listenable: widget.matches, builder: (context, _) => _slides(context));

  Widget _slides(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final games = widget.matches.banner;
    final slides = <({Widget art, String title, String sub, String cta, VoidCallback? go})>[
      if (games.isEmpty) (art: Image.asset(ballArt, fit: BoxFit.cover, alignment: const Alignment(-1, 0.3)), title: s.t('slide_ball'), sub: s.t('slide_ball_sub'), cta: s.t('watch_word'), go: widget.onSports),
      for (final id in const ['discs3', 'domino'])
        if (app.game(id)?.enabled ?? false)
          (art: DriftImage(url: app.game(id)!.background), title: s.t('slide_$id'), sub: s.t('slide_${id}_sub'), cta: s.t('play_word'), go: () => widget.onGame(id)),
      for (final b in widget.banners)
        (
          art: '${b['video'] ?? ''}'.isNotEmpty ? PromoVideo(url: '${b['video']}', fallback: '${b['image'] ?? ''}') : DriftImage(url: '${b['image'] ?? ''}'),
          title: '${(s.isAr ? b['title_ar'] : b['title_en']) ?? ''}',
          sub: '',
          cta: s.t('play_word'),
          go: '${b['link'] ?? ''}'.startsWith('game:') ? () => widget.onGame('${b['link']}'.substring(5)) : null,
        ),
    ];
    _count = games.length + slides.length;
    if (_index >= _count) _index = 0;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(26),
        child: SizedBox(
          height: 232,
          child: Stack(children: [
            PageView.builder(
              controller: _page,
              itemCount: _count,
              onPageChanged: (i) => setState(() => _index = i),
              itemBuilder: (_, i) {
                if (i < games.length) return MatchSlide(key: ValueKey('slide_${games[i].$1.id}'), m: games[i].$1, league: games[i].$2, active: i == _index);
                final h = slides[i - games.length];
                return GestureDetector(
                  onTap: h.go,
                  child: Stack(fit: StackFit.expand, children: [
                    h.art,
                    const DecoratedBox(
                      decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, stops: [0.35, 0.88], colors: [Color(0x00000000), Color(0xEE000000)])),
                    ),
                    PositionedDirectional(
                      start: 18,
                      end: 18,
                      bottom: 32,
                      child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                            Text(h.title, maxLines: 2, overflow: TextOverflow.ellipsis, style: RxText.display(27, color: Colors.white)),
                            if (h.sub.isNotEmpty) Text(h.sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(13.5, color: Colors.white, weight: FontWeight.w600)),
                          ]),
                        ),
                        if (h.go != null) ...[const SizedBox(width: 12), SolidButton(label: h.cta, height: 46, fontSize: 16, onTap: h.go)],
                      ]),
                    ),
                  ]),
                );
              },
            ),
            PositionedDirectional(
              start: 18,
              bottom: 14,
              child: IgnorePointer(
                child: Row(children: [
                  for (var i = 0; i < _count; i++)
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 250),
                      margin: const EdgeInsetsDirectional.only(end: 6),
                      width: i == _index ? 22 : 7,
                      height: 5,
                      decoration: BoxDecoration(color: i == _index ? Colors.white : const Color(0x80FFFFFF), borderRadius: BorderRadius.circular(3)),
                    ),
                ]),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

/// One of our games: its video (or art) in a wide frame, the icon over the frame's edge, the
/// rules and the play button.
class _GameCard extends StatelessWidget {
  const _GameCard({required this.game, required this.onTap});
  final GameInfo game;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final g = game;
    final look = GameLook.of(g.id);
    return Tap(
      onTap: onTap,
      child: Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(color: look.card, borderRadius: BorderRadius.circular(24)),
        child: Stack(children: [
          Column(children: [
            SizedBox(height: 176, width: double.infinity, child: g.video.isNotEmpty ? PromoVideo(url: g.video, fallback: g.background) : DriftImage(url: g.background)),
            Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(100, 10, 12, 12),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(g.name(s.isAr), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.display(22)),
                    if (g.modes.isNotEmpty) Text(g.modes.first.name(s.isAr), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12.5, weight: FontWeight.w600)),
                  ]),
                ),
                Tap(
                  label: s.t('how_word'),
                  onTap: () => showRules(context, g),
                  child: Container(
                    width: 46,
                    height: 46,
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(15), border: Border.all(color: RxColors.tint(0x40), width: 1.4)),
                    child: Icon(Icons.info_outline_rounded, color: RxColors.bone, size: 23),
                  ),
                ),
                const SizedBox(width: 8),
                SolidButton(label: s.t('play_word'), color: look.accent, ink: look.ink, height: 46, fontSize: 16, onTap: onTap),
              ]),
            ),
          ]),
          PositionedDirectional(
            start: 14,
            top: 146,
            child: Container(
              padding: const EdgeInsets.all(4),
              decoration: BoxDecoration(color: look.card, borderRadius: BorderRadius.circular(24)),
              child: GameGlyph(g.id, size: 74),
            ),
          ),
        ]),
      ),
    );
  }
}
