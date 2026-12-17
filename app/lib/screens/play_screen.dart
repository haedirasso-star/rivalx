import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/games.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'game_screen.dart';

/// Play tab: every game the control panel has switched on, as a large poster.
class PlayScreen extends StatelessWidget {
  const PlayScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final games = app.games;
    return SafeArea(
      child: RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: app.refreshContent,
        child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, RxSpace.xxl), children: [
          Text(s.t('games_title_all'), style: RxText.display(30)),
          const SizedBox(height: 6),
          Text(s.t('games_sub'), style: RxText.body(13, color: RxColors.muted)),
          const SizedBox(height: RxSpace.l),
          GridView.count(
            crossAxisCount: 2,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: RxSpace.m,
            crossAxisSpacing: RxSpace.m,
            childAspectRatio: 0.8,
            children: [for (final g in games) GamePoster(game: g)],
          ),
        ]),
      ),
    );
  }
}

/// Poster card (4:5) that opens the game page.
class GamePoster extends StatelessWidget {
  const GamePoster({super.key, required this.game, this.width});
  final GameInfo game;
  final double? width;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return GestureDetector(
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => GameScreen(gameId: game.id))),
      child: SizedBox(
        width: width,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(10),
          child: Stack(fit: StackFit.expand, children: [
            NetImage(game.poster),
            const DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  stops: [0.35, 1],
                  colors: [Color(0x000E0F11), Color(0xF20E0F11)],
                ),
              ),
            ),
            DecoratedBox(
              decoration: BoxDecoration(borderRadius: BorderRadius.circular(10), border: Border.all(color: const Color(0x22FFFFFF))),
            ),
            PositionedDirectional(
              start: 12,
              end: 12,
              bottom: 12,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                GameGlyph(game.id, size: 34),
                const SizedBox(height: 8),
                Text(game.name(s.isAr), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.display(16)),
                const SizedBox(height: 2),
                Text(s.t('start_challenge'), style: RxText.body(11, color: RxColors.flare, weight: FontWeight.w700)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}
