import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/games.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/domino_entry.dart';
import 'common.dart';
import 'media.dart';

/// Live matches from the server ("live now").
Future<List<Map<String, dynamic>>> loadLive(AppState app, {String game = ''}) async {
  try {
    final r = await app.rpc('matches_live', {if (game.isNotEmpty) 'game': game});
    return ((r['matches'] as List?) ?? const []).whereType<Map>().map((m) => m.cast<String, dynamic>()).toList();
  } catch (_) {
    return const [];
  }
}

Future<List<Map<String, dynamic>>> loadTop(AppState app, {String game = ''}) async {
  try {
    final r = await app.rpc('top_players', {if (game.isNotEmpty) 'game': game});
    return ((r['players'] as List?) ?? const []).whereType<Map>().map((m) => m.cast<String, dynamic>()).toList();
  } catch (_) {
    return const [];
  }
}

/// A match being played right now: tap to watch it.
class LiveMatchCard extends StatelessWidget {
  const LiveMatchCard({super.key, required this.match, this.width = 250});
  final Map<String, dynamic> match;
  final double width;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final game = app.game('${match['game']}');
    final names = [for (final n in (match['names'] as List? ?? const ['', ''])) '$n'];
    final avatars = [for (final n in (match['avatars'] as List? ?? const ['', ''])) '$n'];
    return GestureDetector(
      onTap: () => openInAppMatch(context, '${match['game']}', '${match['matchId']}'),
      child: Container(
        width: width,
        decoration: BoxDecoration(borderRadius: BorderRadius.circular(16), boxShadow: rxCardShadow),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(16),
          child: Stack(fit: StackFit.expand, children: [
            if (game != null) DriftImage(url: game.background, seconds: 18),
            const DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0x660A0C12), Color(0xEE0A0C12)]))),
            Padding(
              padding: const EdgeInsets.all(12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  LiveBadge(watchers: (match['watchers'] as num?)?.toInt()),
                  const Spacer(),
                  if (game != null) Text(game.name(s.isAr), style: RxTextDark.body(12, color: const Color(0xCCFFFFFF), weight: FontWeight.w700)),
                ]),
                const Spacer(),
                Row(children: [
                  Expanded(child: _Who(name: names.isNotEmpty ? names[0] : '', avatar: avatars.isNotEmpty ? avatars[0] : '')),
                  Text('VS', style: RxTextDark.score(18, color: RxDark.flare)),
                  Expanded(child: _Who(name: names.length > 1 ? names[1] : '', avatar: avatars.length > 1 ? avatars[1] : '')),
                ]),
                const SizedBox(height: 8),
                Row(children: [
                  Text('${s.t('prize')} ', style: RxTextDark.body(12, color: RxDark.muted)),
                  CoinAmount((match['prize'] as num?)?.toInt() ?? 0, size: 13, color: RxDark.gold),
                  const Spacer(),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(color: const Color(0x33FFFFFF), borderRadius: BorderRadius.circular(10)),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      const Icon(Icons.play_arrow_rounded, size: 16, color: Colors.white),
                      Text(s.t('watch'), style: RxTextDark.body(12, weight: FontWeight.w800)),
                    ]),
                  ),
                ]),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

class _Who extends StatelessWidget {
  const _Who({required this.name, required this.avatar});
  final String name, avatar;
  @override
  Widget build(BuildContext context) => Column(children: [
        Avatar(name: name, avatar: avatar, size: 42, ring: const Color(0x66FFFFFF)),
        const SizedBox(height: 4),
        Directionality(textDirection: TextDirection.ltr, child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxTextDark.body(12, weight: FontWeight.w800))),
      ]);
}

/// The week's best players: a podium for the top three, then the rest.
class TopPlayers extends StatelessWidget {
  const TopPlayers({super.key, required this.players});
  final List<Map<String, dynamic>> players;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    if (players.isEmpty) {
      return Panel(child: Text(s.t('top_empty'), style: RxTextDark.body(14, color: RxDark.muted)));
    }
    Map<String, dynamic>? at(int i) => i < players.length ? players[i] : null;
    Widget step(Map<String, dynamic>? p, int place, double h) {
      const colors = [Color(0xFFF5C451), Color(0xFFC9CFD8), Color(0xFFD08A4E)];
      final c = colors[place - 1];
      return Expanded(
        child: Column(mainAxisAlignment: MainAxisAlignment.end, children: [
          if (p != null) ...[
            if (place == 1) const Text('👑', style: TextStyle(fontSize: 22)),
            Avatar(name: '${p['username']}', avatar: '${p['avatar'] ?? ''}', size: place == 1 ? 60 : 50, ring: c),
            const SizedBox(height: 4),
            Directionality(textDirection: TextDirection.ltr, child: Text('${p['username']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: RxTextDark.body(13, weight: FontWeight.w800))),
            Text('${p['wins']} ${s.t('wins_word')}', style: RxTextDark.body(11, color: RxDark.muted)),
            const SizedBox(height: 6),
          ],
          TweenAnimationBuilder<double>(
            tween: Tween(begin: 0, end: h),
            duration: Duration(milliseconds: 700 + place * 120),
            curve: Curves.easeOutCubic,
            builder: (_, v, __) => Container(
              height: v,
              margin: const EdgeInsets.symmetric(horizontal: 4),
              decoration: BoxDecoration(
                gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [c.withAlpha(200), c.withAlpha(60)]),
                borderRadius: const BorderRadius.vertical(top: Radius.circular(10)),
              ),
              alignment: Alignment.topCenter,
              padding: const EdgeInsets.only(top: 6),
              child: Text('$place', style: RxTextDark.score(22, color: RxDark.ink)),
            ),
          ),
        ]),
      );
    }

    return Panel(
      child: Column(children: [
        SizedBox(
          height: 244,
          child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [step(at(1), 2, 60), step(at(0), 1, 84), step(at(2), 3, 44)]),
        ),
        for (var i = 3; i < players.length; i++) ...[
          const Divider(height: 18),
          Row(children: [
            SizedBox(width: 26, child: Text('${i + 1}', style: RxTextDark.score(15, color: RxDark.muted))),
            Avatar(name: '${players[i]['username']}', avatar: '${players[i]['avatar'] ?? ''}', size: 32),
            const SizedBox(width: 10),
            Expanded(child: Directionality(textDirection: TextDirection.ltr, child: Text('${players[i]['username']}', style: RxTextDark.body(14, weight: FontWeight.w700)))),
            Text('${players[i]['wins']} ${s.t('wins_word')}', style: RxTextDark.body(12, color: RxDark.muted)),
          ]),
        ],
      ]),
    );
  }
}

/// The stories of one game: its promo video, its gallery, then its art.
List<StoryItem> storyItems(GameInfo g, bool ar) => [
      if (g.video.isNotEmpty) StoryItem(url: g.video, video: true, caption: g.name(ar)),
      for (final p in g.gallery) StoryItem(url: p['url']!, caption: (ar ? p['caption_ar'] : p['caption_en'])?.isNotEmpty == true ? (ar ? p['caption_ar']! : p['caption_en']!) : (p['caption_ar'] ?? '')),
      if (g.poster.isNotEmpty) StoryItem(url: g.poster, caption: g.name(ar)),
      if (g.background.isNotEmpty) StoryItem(url: g.background),
    ];
