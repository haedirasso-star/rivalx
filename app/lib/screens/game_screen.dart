import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/games.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/domino_entry.dart';
import '../tawla/tawla_entry.dart';
import '../cards/cards_entry.dart';
import '../discs/discs_entry.dart';
import '../widgets/common.dart';
import '../widgets/live.dart';
import '../widgets/media.dart';
import 'arena_screen.dart';
import 'challenge_screen.dart';
import 'search_screen.dart';

/// One game: its background, what it is, how to join a challenge, the match types and
/// entries, and the challenges open for it right now.
class GameScreen extends StatefulWidget {
  const GameScreen({super.key, required this.gameId});
  final String gameId;
  @override
  State<GameScreen> createState() => _GameScreenState();
}

class _GameScreenState extends State<GameScreen> {
  String? _mode;
  int? _stake;
  int _level = 1;
  bool _busy = false;
  List<Map<String, dynamic>> _open = [];
  List<Map<String, dynamic>> _live = [];
  List<Map<String, dynamic>> _top = [];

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
      final top = await loadTop(app, game: widget.gameId);
      if (!mounted) return;
      setState(() {
        _open = (res['challenges'] as List).cast<Map<String, dynamic>>().where((c) => c['isMine'] != true).toList();
        _live = live;
        _top = top;
      });
    } catch (_) {}
  }

  /// Any whole amount from 1 to 1000.
  Future<void> _askAmount() async {
    final s = context.s;
    final ctrl = TextEditingController(text: _stake?.toString() ?? '');
    final v = await showDialog<int>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: RxColors.surface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22)),
        title: Text(s.t('other_amount'), style: RxText.display(20)),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          TextField(
            controller: ctrl,
            autofocus: true,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
            textAlign: TextAlign.center,
            style: RxText.score(34),
            decoration: const InputDecoration(hintText: '1 – 1000'),
          ),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: Text(s.t('cancel'), style: RxText.body(14))),
          TextButton(
            onPressed: () {
              final n = int.tryParse(ctrl.text) ?? 0;
              if (n >= 1 && n <= 1000) Navigator.pop(ctx, n);
            },
            child: Text(s.t('save'), style: RxText.body(14, color: RxColors.flare, weight: FontWeight.w800)),
          ),
        ],
      ),
    );
    if (v != null) setState(() => _stake = v);
  }

  Future<void> _create(GameInfo g) async {
    final app = AppScope.read(context);
    final stake = _stake ?? g.stakes.first;
    if (app.coins < stake) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('not_enough'))));
      return;
    }
    HapticFeedback.mediumImpact();
    setState(() => _busy = true);
    try {
      final modes = g.modes;
      await startChallenge(context, game: g.id, stake: stake, mode: modes.isNotEmpty ? (_mode ?? modes.first.id) : null);
      _load();
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final ar = s.isAr;
    final app = AppScope.of(context);
    final g = app.game(widget.gameId);
    if (g == null) return Scaffold(appBar: AppBar(), body: const SizedBox());
    final modes = g.modes;
    final mode = _mode ?? (modes.isNotEmpty ? modes.first.id : null);
    final stake = _stake ?? g.stakes.first;
    final prize = stake * 2 - (stake * 2 * 10 ~/ 100);
    final steps = g.steps(ar);
    final practice = g.practiceOnly;
    final top = MediaQuery.of(context).padding.top;
    // a game with a video plays it behind the whole page
    final bgVideo = g.video.isNotEmpty;

    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(children: [
        if (bgVideo) ...[
          Positioned.fill(child: PromoVideo(url: g.video, fallback: g.background)),
          const Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  stops: [0, 0.35, 0.7, 1],
                  colors: [Color(0x26000000), Color(0x66000000), Color(0xC7000000), Color(0xE6000000)],
                ),
              ),
            ),
          ),
        ],
        RefreshIndicator(
          color: RxColors.flare,
          backgroundColor: RxColors.surface,
          onRefresh: _load,
          child: ListView(padding: EdgeInsets.zero, children: [
            // Header: game background fading into the page
            SizedBox(
              height: 300 + top,
              child: Stack(fit: StackFit.expand, children: [
                if (!bgVideo) DriftImage(url: g.background),
                if (!bgVideo)
                  const DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      stops: [0, 0.45, 1],
                      colors: [Color(0x660E0F11), Color(0x330E0F11), RxColors.ink],
                    ),
                  ),
                ),
                PositionedDirectional(
                  start: RxSpace.l,
                  end: RxSpace.l,
                  bottom: RxSpace.l,
                  child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    GameGlyph(g.id, size: 72),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(g.name(ar), style: RxText.display(28)),
                        if (modes.isNotEmpty) ...[
                          const SizedBox(height: 4),
                          Text(modes.map((m) => m.name(ar)).join('  ·  '),
                              maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12, color: RxColors.muted)),
                        ],
                      ]),
                    ),
                  ]),
                ),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.s, RxSpace.l, 140),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                if (g.description(ar).isNotEmpty) Text(g.description(ar), style: RxText.body(15, color: fade(RxColors.bone, 0.85))),
                const SizedBox(height: RxSpace.xl),
                if (g.gallery.isNotEmpty) ...[
                  SectionLabel(s.t('gallery')),
                  SizedBox(
                    height: 120,
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      itemCount: g.gallery.length,
                      separatorBuilder: (_, __) => const SizedBox(width: 10),
                      itemBuilder: (_, i) {
                        final p = g.gallery[i];
                        final cap = (ar ? p['caption_ar'] : p['caption_en'])?.isNotEmpty == true ? (ar ? p['caption_ar']! : p['caption_en']!) : (p['caption_ar'] ?? '');
                        return GestureDetector(
                          onTap: () => Navigator.of(context).push(MaterialPageRoute(
                            builder: (_) => GalleryViewer(start: i, items: [
                              for (final q in g.gallery) StoryItem(url: q['url']!, caption: (ar ? q['caption_ar'] : q['caption_en'])?.isNotEmpty == true ? (ar ? q['caption_ar']! : q['caption_en']!) : (q['caption_ar'] ?? '')),
                            ]),
                          )),
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(12),
                            child: SizedBox(
                              width: 180,
                              child: Stack(fit: StackFit.expand, children: [
                                NetImage(p['url']!),
                                if (cap.isNotEmpty)
                                  Align(
                                    alignment: Alignment.bottomCenter,
                                    child: Container(
                                      width: double.infinity,
                                      padding: const EdgeInsets.fromLTRB(10, 16, 10, 8),
                                      decoration: const BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0x00000000), Color(0xCC000000)])),
                                      child: Text(cap, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12, weight: FontWeight.w800)),
                                    ),
                                  ),
                              ]),
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                  const SizedBox(height: RxSpace.xl),
                ],
                if (_live.isNotEmpty) ...[
                  Row(children: [const LiveDot(size: 7), const SizedBox(width: 4), Text(s.t('live_now'), style: RxText.display(18))]),
                  const SizedBox(height: RxSpace.s),
                  SizedBox(
                    height: 160,
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      itemCount: _live.length,
                      separatorBuilder: (_, __) => const SizedBox(width: 10),
                      itemBuilder: (_, i) => LiveMatchCard(match: _live[i], width: 240),
                    ),
                  ),
                  const SizedBox(height: RxSpace.xl),
                ],
                if (!practice && _top.isNotEmpty) ...[
                  SectionLabel(s.t('top_week')),
                  TopPlayers(players: _top),
                  const SizedBox(height: RxSpace.xl),
                ],

                if (g.inApp) ...[
                  SectionLabel(s.t('dom_practice_title')),
                  Panel(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      Text(s.t('dom_practice_sub'), style: RxText.body(13, color: RxColors.muted)),
                      const SizedBox(height: RxSpace.m),
                      Wrap(spacing: 8, runSpacing: 8, children: [
                        for (final l in const [0, 1, 2])
                          _Pick(label: s.t('dom_level_$l'), active: _level == l, onTap: () => setState(() => _level = l)),
                      ]),
                      const SizedBox(height: RxSpace.m),
                      RxButton(
                        label: s.t('dom_play_free'),
                        secondary: true,
                        icon: Icons.smart_toy_outlined,
                        onPressed: () {
                          final m = modes.where((x) => x.id == mode);
                          if (g.id == 'tawla') {
                            openTawlaPractice(context, level: _level, target: m.isEmpty ? 1 : m.first.target);
                          } else if (g.id == 'discs3') {
                            openDiscsPractice(context, level: _level, need: (mode ?? '').contains('bo3') ? 2 : 1);
                          } else if (g.id == 'cards51') {
                            openCardsPractice(context, variant: (mode ?? '').startsWith('kon') ? 'kon' : 'c51', need: (mode ?? '').contains('bo3') ? 2 : 1, level: _level);
                          } else {
                            openDominoPractice(context, level: _level, target: m.isEmpty ? 1 : m.first.target, need: m.isEmpty ? 1 : m.first.need);
                          }
                        },
                      ),
                    ]),
                  ),
                  const SizedBox(height: RxSpace.xl),
                  if (!practice) SectionLabel(s.t('dom_challenge_title')),
                ],
                if (modes.isNotEmpty) ...[
                  SectionLabel(s.t('match_type')),
                  Wrap(spacing: 8, runSpacing: 8, children: [
                    for (final m in modes)
                      _Pick(
                        label: m.name(ar),
                        sub: '${m.players} ${s.t('players_n')}',
                        active: mode == m.id,
                        onTap: () => setState(() => _mode = m.id),
                      ),
                  ]),
                  const SizedBox(height: RxSpace.l),
                ],

                if (!practice) ...[
                SectionLabel(s.t('entry')),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final v in g.stakes) _Pick(label: '$v', active: stake == v, mono: true, onTap: () => setState(() => _stake = v)),
                  _Pick(
                    label: g.stakes.contains(stake) ? s.t('other_amount') : '$stake',
                    sub: g.stakes.contains(stake) ? '1 – 1000' : s.t('other_amount'),
                    active: !g.stakes.contains(stake),
                    mono: !g.stakes.contains(stake),
                    onTap: _askAmount,
                  ),
                ]),
                const SizedBox(height: 6),
                Text(s.t('near_stake_hint'), style: RxText.body(12, color: RxColors.muted)),
                const SizedBox(height: RxSpace.m),
                Row(children: [
                  Text('${s.t('prize')}  ', style: RxText.body(13, color: RxColors.muted)),
                  CoinAmount(prize, size: 15, color: RxColors.flare),
                  const Spacer(),
                  CoinAmount(app.coins, size: 13, color: RxColors.muted),
                ]),
                ],

                if (steps.isNotEmpty) ...[
                  const SizedBox(height: RxSpace.xl),
                  SectionLabel(s.t('how_to_join')),
                  Panel(
                    child: Column(children: [
                      for (var i = 0; i < steps.length; i++) ...[
                        if (i > 0) const Divider(height: 22),
                        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          SizedBox(width: 28, child: Text('${i + 1}', style: RxText.score(20, color: RxColors.flare))),
                          const SizedBox(width: 8),
                          Expanded(child: Text(steps[i], style: RxText.body(14))),
                        ]),
                      ],
                    ]),
                  ),
                ],

                if (!practice) ...[
                const SizedBox(height: RxSpace.xl),
                SectionLabel(s.t('open_for_game')),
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
                      ),
                    ),
                ],
              ]),
            ),
          ]),
        ),
        // Back button over the picture
        PositionedDirectional(
          top: top + 6,
          start: 8,
          child: Material(
            color: const Color(0x990E0F11),
            shape: const CircleBorder(),
            child: IconButton(
              icon: const BackButtonIcon(),
              color: RxColors.bone,
              onPressed: () => Navigator.of(context).maybePop(),
            ),
          ),
        ),
        // Start button, always in reach
        if (!practice)
        Positioned(
          left: 0,
          right: 0,
          bottom: 0,
          child: Container(
            padding: EdgeInsets.fromLTRB(RxSpace.l, RxSpace.m, RxSpace.l, RxSpace.m + MediaQuery.of(context).padding.bottom),
            decoration: const BoxDecoration(color: RxColors.ink, border: Border(top: BorderSide(color: RxColors.line))),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(s.t('warning_false'), maxLines: 2, overflow: TextOverflow.ellipsis, style: RxText.body(11, color: RxColors.muted)),
              const SizedBox(height: 8),
              RxButton(label: '${s.t('start_challenge')} · $stake', loading: _busy, onPressed: () => _create(g)),
            ]),
          ),
        ),
      ]),
    );
  }
}

class _Pick extends StatelessWidget {
  const _Pick({required this.label, required this.active, required this.onTap, this.sub, this.mono = false});
  final String label;
  final String? sub;
  final bool active;
  final bool mono;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final color = active ? RxColors.ink : RxColors.bone;
    return GestureDetector(
      onTap: () {
        HapticFeedback.selectionClick();
        onTap();
      },
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          color: active ? RxColors.bone : RxColors.surface,
          borderRadius: BorderRadius.circular(6),
          border: Border.all(color: active ? RxColors.bone : RxColors.line),
        ),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(label, style: mono ? RxText.mono(15, color: color) : RxText.body(14, color: color, weight: FontWeight.w700)),
          if (sub != null) Text(sub!, style: RxText.body(11, color: active ? fade(RxColors.ink, 0.6) : RxColors.muted)),
        ]),
      ),
    );
  }
}
