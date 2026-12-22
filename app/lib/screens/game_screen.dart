import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/games.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/domino_entry.dart';
import '../sports/sports_screen.dart';
import '../tawla/tawla_entry.dart';
import '../cards/cards_entry.dart';
import '../discs/discs_entry.dart';
import '../widgets/challenge_form.dart';
import '../widgets/common.dart';
import '../widgets/live.dart';
import '../widgets/look.dart';
import '../widgets/media.dart';
import 'arena_screen.dart';
import 'challenge_screen.dart';
import 'search_screen.dart';

/// One game in its own colours: art or video, match types, opponent, entry, and the
/// challenges open for it right now.
class GameScreen extends StatefulWidget {
  const GameScreen({super.key, required this.gameId});
  final String gameId;
  @override
  State<GameScreen> createState() => _GameScreenState();
}

class _GameScreenState extends State<GameScreen> {
  String? _mode;
  int? _stake;
  PickedPlayer? _rival; // a specific rival picked by name or ID (private match)
  int _level = 1;
  bool _busy = false;
  List<Map<String, dynamic>> _open = [];
  List<Map<String, dynamic>> _live = [];

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (mounted) _load();
    });
  }

  Future<void> _load() async {
    try {
      final app = AppScope.read(context);
      final res = await app.rpc('challenge_list', {'filter': 'open', 'game': widget.gameId});
      final live = await loadLive(app, game: widget.gameId);
      if (!mounted) return;
      setState(() {
        _open = (res['challenges'] as List).cast<Map<String, dynamic>>().where((c) => c['isMine'] != true).toList();
        _live = live;
      });
    } catch (_) {}
  }

  Future<void> _create(GameInfo g, {bool free = false}) async {
    final stake = free ? 0 : (_stake ?? g.minStake);
    if (!free && !checkStake(context, g.minStake, stake)) return;
    HapticFeedback.mediumImpact();
    setState(() => _busy = true);
    try {
      final modes = g.modes;
      final mode = modes.isNotEmpty ? (_mode ?? modes.first.id) : null;
      final rival = _rival;
      if (rival != null && !free) {
        // a private match: only this player sees it and can accept, on the amount agreed
        final ch = await createPrivateChallenge(context, game: g.id, mode: mode, stake: stake, rival: rival);
        if (mounted && ch != null) {
          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${context.s.t('invite_sent')} @${rival.username}')));
          await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallengeScreen(id: '${ch['id']}')));
        }
      } else {
        await startChallenge(context, game: g.id, stake: stake, mode: mode);
      }
      _load();
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _busy = false);
  }

  void _practice(GameInfo g, String? mode) {
    final m = g.modes.where((x) => x.id == mode);
    final target = m.isEmpty ? 1 : m.first.target;
    if (g.id == 'tawla') {
      openTawlaPractice(context, level: _level, target: target);
    } else if (g.id == 'discs3') {
      openDiscsPractice(context, level: _level, need: (mode ?? '').contains('bo3') ? 2 : 1);
    } else if (g.id == 'cards51') {
      openCardsPractice(context, variant: (mode ?? '').startsWith('kon') ? 'kon' : 'c51', need: (mode ?? '').contains('bo3') ? 2 : 1, level: _level);
    } else {
      openDominoPractice(context, level: _level, target: target, need: m.isEmpty ? 1 : m.first.need);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final ar = s.isAr;
    final app = AppScope.of(context);
    final g = app.game(widget.gameId);
    if (g == null) return Scaffold(appBar: AppBar(), body: const SizedBox());
    final look = GameLook.of(g.id);
    final modes = g.modes;
    final mode = _mode ?? (modes.isNotEmpty ? modes.first.id : null);
    final stake = _stake ?? g.minStake;
    final top = MediaQuery.of(context).padding.top;
    final others = app.games.where((x) => x.inApp && x.id != g.id).toList();
    const gap = SizedBox(height: 20);

    return Scaffold(
      backgroundColor: look.ground,
      body: Stack(children: [
        RefreshIndicator(
          color: RxColors.flare,
          backgroundColor: RxColors.surface,
          onRefresh: _load,
          child: ListView(padding: EdgeInsets.zero, children: [
            // the game's own video or art, melting into its colour
            SizedBox(
              height: 300 + top,
              child: Stack(fit: StackFit.expand, children: [
                Padding(
                  padding: const EdgeInsets.only(bottom: 30),
                  child: g.video.isNotEmpty ? PromoVideo(url: g.video, fallback: g.background) : DriftImage(url: g.background),
                ),
                DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      stops: const [0, 0.25, 0.45, 0.88],
                      colors: [const Color(0x66000000), look.ground.withAlpha(0), look.ground.withAlpha(0), look.ground],
                    ),
                  ),
                ),
                PositionedDirectional(
                  start: 18,
                  end: 18,
                  bottom: 0,
                  child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    GameGlyph(g.id, size: 92),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                        FittedBox(fit: BoxFit.scaleDown, alignment: AlignmentDirectional.centerStart, child: Text(g.name(ar), maxLines: 1, style: RxText.display(32).copyWith(height: 1.15))),
                        Text('${s.t('min_stake')} ${fmtIqd(g.minStake)}', maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(13.5, weight: FontWeight.w600)),
                      ]),
                    ),
                    Tap(
                      key: const ValueKey('rules'),
                      onTap: () => showRules(context, g),
                      child: Container(
                        width: 60,
                        height: 60,
                        decoration: BoxDecoration(color: const Color(0x59081020), borderRadius: BorderRadius.circular(19), border: Border.all(color: const Color(0x66FFFFFF), width: 1.4)),
                        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                          const Icon(Icons.info_rounded, size: 23, color: RxColors.bone),
                          Text(s.t('how_word'), style: RxText.body(12, weight: FontWeight.w800)),
                        ]),
                      ),
                    ),
                  ]),
                ),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 22, 18, 170),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                if (modes.isNotEmpty) ...[
                  _Label(s.t('match_type')),
                  Wrap(spacing: 8, runSpacing: 8, children: [
                    for (final m in modes) PickChip(label: m.name(ar), active: mode == m.id, onTap: () => setState(() => _mode = m.id)),
                  ]),
                  gap,
                ],
                if (!g.practiceOnly) ...[
                  _Label(s.t('who_rival')),
                  RivalPicker(rival: _rival, onChanged: (p) => setState(() => _rival = p)),
                  if (_rival != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(s.t('private_hint'), style: RxText.body(13, weight: FontWeight.w600))),
                  gap,
                  _Label(s.t('entry')),
                  StakeField(value: stake, min: g.minStake, picks: g.stakes, onChanged: (v) => setState(() => _stake = v)),
                  if (_rival == null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(s.t('near_stake_hint'), style: RxText.body(12.5, weight: FontWeight.w500))),
                  if (!g.inApp) Padding(padding: const EdgeInsets.only(top: 8), child: Text(s.t('warning_false'), style: RxText.body(12.5, weight: FontWeight.w500))),
                  gap,
                ],
                if (_open.isNotEmpty) ...[
                  _Label(s.t('open_for_game')),
                  for (final c in _open)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: ChallengeTile(
                        challenge: c,
                        onTap: () async {
                          await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallengeScreen(id: c['id'] as String)));
                          _load();
                        },
                        onAccept: () async {
                          await acceptChallenge(context, c);
                          if (mounted) _load();
                        },
                      ),
                    ),
                  gap,
                ],
                if (g.inApp) ...[
                  _Label(s.t('dom_practice_title')),
                  Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(color: look.card, borderRadius: BorderRadius.circular(22)),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      Row(children: [
                        for (final l in const [0, 1, 2]) ...[
                          if (l > 0) const SizedBox(width: 8),
                          Expanded(child: PickChip(label: s.t('dom_level_$l'), expand: true, active: _level == l, onTap: () => setState(() => _level = l))),
                        ],
                      ]),
                      const SizedBox(height: 10),
                      SolidButton(label: s.t('dom_play_free'), outlined: true, height: 50, fontSize: 15.5, onTap: () => _practice(g, mode)),
                    ]),
                  ),
                  gap,
                ],
                if (_live.isNotEmpty) ...[
                  Row(children: [const LiveDot(size: 7), const SizedBox(width: 6), Text(s.t('live_now'), style: RxText.display(20))]),
                  const SizedBox(height: 10),
                  SizedBox(
                    height: 160,
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      itemCount: _live.length,
                      separatorBuilder: (_, __) => const SizedBox(width: 10),
                      itemBuilder: (_, i) => LiveMatchCard(match: _live[i], width: 240),
                    ),
                  ),
                  gap,
                ],
                if (g.gallery.isNotEmpty) ...[
                  _Label(s.t('gallery')),
                  SizedBox(
                    height: 120,
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      itemCount: g.gallery.length,
                      separatorBuilder: (_, __) => const SizedBox(width: 10),
                      itemBuilder: (_, i) => Tap(
                        onTap: () => Navigator.of(context).push(MaterialPageRoute(
                          builder: (_) => GalleryViewer(start: i, items: [
                            for (final q in g.gallery) StoryItem(url: q['url']!, caption: (ar ? q['caption_ar'] : q['caption_en'])?.isNotEmpty == true ? (ar ? q['caption_ar']! : q['caption_en']!) : (q['caption_ar'] ?? '')),
                          ]),
                        )),
                        child: ClipRRect(borderRadius: BorderRadius.circular(18), child: SizedBox(width: 180, child: NetImage(g.gallery[i]['url']!))),
                      ),
                    ),
                  ),
                  gap,
                ],
                // our other games and football, one tap away
                _Label(s.t('other_games')),
                Row(children: [
                  _Other(
                    label: s.t('football'),
                    child: ClipRRect(borderRadius: BorderRadius.circular(17), child: Image.asset('assets/home/football_icon.jpg', width: 60, height: 60)),
                    onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SportsScreen())),
                  ),
                  for (final o in others)
                    _Other(label: o.name(ar), child: GameGlyph(o.id, size: 60), onTap: () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => GameScreen(gameId: o.id)))),
                ]),
              ]),
            ),
          ]),
        ),
        // Back button over the picture
        PositionedDirectional(
          top: top + 6,
          start: 12,
          child: Tap(
            label: MaterialLocalizations.of(context).backButtonTooltip,
            onTap: () => Navigator.of(context).maybePop(),
            child: Container(
              width: 46,
              height: 46,
              decoration: BoxDecoration(color: const Color(0x99081020), shape: BoxShape.circle, border: Border.all(color: const Color(0x4DFFFFFF))),
              child: const IconTheme(data: IconThemeData(color: RxColors.bone, size: 22), child: BackButtonIcon()),
            ),
          ),
        ),
        // Start, always in reach
        Positioned(
          left: 0,
          right: 0,
          bottom: 0,
          child: Container(
            padding: EdgeInsets.fromLTRB(18, 26, 18, 16 + MediaQuery.of(context).padding.bottom),
            decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, stops: const [0, 0.32], colors: [look.ground.withAlpha(0), look.ground])),
            child: Row(children: [
              // free games: no dinars, a person or (after a short wait) a platform player
              if (g.inApp) ...[
                SizedBox(width: 112, child: SolidButton(key: const ValueKey('play_free'), label: s.t('play_free'), outlined: true, height: 60, onTap: _busy ? null : () => _create(g, free: true))),
                const SizedBox(width: 10),
              ],
              if (!g.practiceOnly)
                Expanded(
                  child: SolidButton(
                    label: '${_rival != null ? s.t('invite_send') : s.t(g.inApp ? 'find_match' : 'start_challenge')}  ${fmtIqd(stake)}',
                    color: look.accent,
                    ink: look.ink,
                    height: 60,
                    fontSize: 18,
                    loading: _busy,
                    onTap: () => _create(g),
                  ),
                ),
            ]),
          ),
        ),
      ]),
    );
  }
}

/// How the game is played: its description and numbered steps, on a paper-like sheet.
Future<void> showRules(BuildContext context, GameInfo g) {
  const ink = Color(0xFF22190F);
  final s = context.s;
  final steps = g.steps(s.isAr);
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: const Color(0xFFF7F0E0),
    builder: (ctx) => SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(ctx).size.height * 0.8),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              GameGlyph(g.id, size: 54),
              const SizedBox(width: 12),
              Expanded(child: Text('${s.t('how_play')} ${g.name(s.isAr)}', style: RxText.display(26, color: ink))),
            ]),
            const SizedBox(height: 14),
            if (g.description(s.isAr).isNotEmpty) Text(g.description(s.isAr), style: RxText.body(14.5, color: ink, weight: FontWeight.w600)),
            for (final (i, t) in steps.indexed)
              Padding(
                padding: const EdgeInsets.only(top: 14),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  SizedBox(width: 32, child: Text('${i + 1}', style: RxText.display(25, color: const Color(0xFFB83A10)).copyWith(height: 1.1))),
                  Expanded(child: Text(t, style: RxText.body(15, color: ink, weight: FontWeight.w600))),
                ]),
              ),
          ]),
        ),
      ),
    ),
  );
}

class _Label extends StatelessWidget {
  const _Label(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(text, style: RxText.body(15, weight: FontWeight.w800)));
}

class _Other extends StatelessWidget {
  const _Other({required this.label, required this.child, required this.onTap});
  final String label;
  final Widget child;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Expanded(
        child: Tap(
          onTap: onTap,
          child: Column(children: [
            child,
            const SizedBox(height: 5),
            Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12.5, weight: FontWeight.w700)),
          ]),
        ),
      );
}
