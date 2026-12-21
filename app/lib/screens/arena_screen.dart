import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/challenge_form.dart';
import '../widgets/common.dart';
import 'challenge_screen.dart';
import 'search_screen.dart';

/// Challenges for games played outside RivalX, judged by reports, evidence and referees.
class ArenaScreen extends StatefulWidget {
  const ArenaScreen({super.key, this.initialGame, this.standalone = false});
  final String? initialGame;
  final bool standalone;
  @override
  State<ArenaScreen> createState() => _ArenaScreenState();
}

class _ArenaScreenState extends State<ArenaScreen> {
  String _filter = 'open';
  String? _game;
  List<Map<String, dynamic>> _items = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _game = widget.initialGame;
    Future.microtask(() {
      if (mounted) _load();
    });
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await AppScope.read(context).rpc('challenge_list', {'filter': _filter, if (_game != null) 'game': _game});
      if (!mounted) return;
      setState(() => _items = (res['challenges'] as List).cast<Map<String, dynamic>>());
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _open(Map<String, dynamic> c) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallengeScreen(id: c['id'] as String)));
    _load();
  }

  // practice-only games (the dice game) are never played for money: a challenge starts on another game
  String? _playable(String? id) {
    if (id == null) return null;
    final g = AppScope.read(context).game(id);
    return g == null || g.practiceOnly ? null : id;
  }

  Future<void> _create({PickedPlayer? rival}) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _CreateSheet(
        initialGame: _playable(_game) ?? AppScope.read(context).games.firstWhere((x) => !x.practiceOnly, orElse: () => AppScope.read(context).games.first).id,
        parentContext: context,
        rival: rival,
      ),
    );
    if (mounted) _load();
  }

  // find a rival by name or ID, then set up a private match with them
  Future<void> _findRival() async {
    final p = await pickPlayer(context);
    if (p != null && mounted) _create(rival: p);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final body = RefreshIndicator(
      color: RxColors.flare,
      backgroundColor: RxColors.surface,
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, 200), children: [
        if (!widget.standalone) ...[
          Text(s.t('arena_title'), style: RxText.display(30)),
          const SizedBox(height: RxSpace.l),
        ],
        // search a rival by name or ID
        GestureDetector(
          key: const ValueKey('arena_find'),
          onTap: _findRival,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(16), color: RxColors.surface, border: Border.all(color: RxColors.line)),
            child: Row(children: [
              const Icon(Icons.person_search_rounded, color: RxColors.flare),
              const SizedBox(width: 10),
              Expanded(child: Text(s.t('find_rival_hint'), style: RxText.body(14, color: RxColors.muted))),
            ]),
          ),
        ),
        const SizedBox(height: RxSpace.m),
        Row(children: [
          _Seg(label: s.t('tab_open'), active: _filter == 'open', onTap: () {
            setState(() => _filter = 'open');
            _load();
          }),
          const SizedBox(width: 8),
          _Seg(label: s.t('tab_mine'), active: _filter == 'mine', onTap: () {
            setState(() => _filter = 'mine');
            _load();
          }),
        ]),
        const SizedBox(height: RxSpace.m),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(children: [
            for (final g in [null, ...AppScope.of(context).games.map((x) => x.id)])
              Padding(
                padding: const EdgeInsetsDirectional.only(end: 8),
                child: _Chip(
                  label: g == null ? (s.isAr ? 'الكل' : 'All') : gameLabel(context, g),
                  active: _game == g,
                  onTap: () {
                    setState(() => _game = g);
                    _load();
                  },
                ),
              ),
          ]),
        ),
        const SizedBox(height: RxSpace.l),
        if (_loading && _items.isEmpty)
          const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2)))
        else if (_items.isEmpty)
          Panel(child: Text(s.t('no_open'), style: RxText.body(14, color: RxColors.muted)))
        else
          for (final c in _items)
            Padding(
              padding: const EdgeInsets.only(bottom: RxSpace.s),
              child: ChallengeTile(
                challenge: c,
                onTap: () => _open(c),
                onAccept: () async {
                  await acceptChallenge(context, c);
                  _load();
                },
              ),
            ),
      ]),
    );
    return Scaffold(
      backgroundColor: widget.standalone ? null : Colors.transparent,
      appBar: widget.standalone ? AppBar(title: Text(s.t('arena_title'))) : null,
      body: widget.standalone ? body : SafeArea(child: body),
      floatingActionButton: Padding(
        padding: EdgeInsets.only(bottom: widget.standalone ? 0 : 92),
        child: FloatingActionButton.extended(
          backgroundColor: RxColors.flare,
          foregroundColor: Colors.white,
          elevation: 6,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
          onPressed: _create,
          icon: const Icon(Icons.add_rounded),
          label: Text(s.t('new_challenge'), style: RxText.body(14, color: Colors.white, weight: FontWeight.w800)),
        ),
      ),
    );
  }
}

/// A challenge in a list: game, who put it up, the entry and the prize. Open challenges
/// from other players get an Accept button right on the card.
class ChallengeTile extends StatelessWidget {
  const ChallengeTile({super.key, required this.challenge, required this.onTap, this.onAccept});
  final Map<String, dynamic> challenge;
  final VoidCallback onTap;
  final VoidCallback? onAccept;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final c = challenge;
    final creator = (c['creator'] as Map)['username'] as String;
    final game = AppScope.of(context).game(c['game'] as String);
    final modeId = (c['mode'] ?? '') as String;
    final modes = game?.modes.where((m) => m.id == modeId) ?? const [];
    final mode = modes.isEmpty ? '' : modes.first.name(s.isAr);
    final canAccept = onAccept != null && c['status'] == 'open' && c['isMine'] != true;
    return Panel(
      onTap: onTap,
      padding: const EdgeInsets.all(14),
      accent: c['status'] == 'live' && c['isMine'] == true ? RxColors.flare : null,
      child: Row(children: [
        GameGlyph(c['game'] as String, size: 54),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(gameLabel(context, c['game'] as String), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(15, weight: FontWeight.w800)),
            if (mode.isNotEmpty) Text(mode, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12, color: RxColors.muted)),
            const SizedBox(height: 6),
            Row(children: [
              Avatar(name: creator, size: 20, ring: Colors.transparent),
              const SizedBox(width: 6),
              Flexible(child: Directionality(textDirection: TextDirection.ltr, child: Text(creator, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12, color: const Color(0xCCF4F1EA), weight: FontWeight.w700)))),
              if (!canAccept) ...[const SizedBox(width: 8), StatusChip(c['status'] as String)],
            ]),
          ]),
        ),
        const SizedBox(width: 8),
        Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
          CoinAmount((c['stake'] ?? 0) as int, size: 18),
          const SizedBox(height: 2),
          Text('${s.t('prize')} ${c['prize']}', style: RxText.body(11, color: RxColors.muted, weight: FontWeight.w700)),
          if (canAccept) ...[
            const SizedBox(height: 8),
            GestureDetector(
              onTap: onAccept,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 7),
                decoration: BoxDecoration(gradient: RxColors.playGradient, borderRadius: BorderRadius.circular(12)),
                child: Text(s.t('accept'), style: RxText.body(13, color: Colors.white, weight: FontWeight.w800)),
              ),
            ),
          ],
        ]),
      ]),
    );
  }
}

class _CreateSheet extends StatefulWidget {
  const _CreateSheet({required this.initialGame, required this.parentContext, this.rival});
  final String initialGame;
  final BuildContext parentContext;
  final PickedPlayer? rival;
  @override
  State<_CreateSheet> createState() => _CreateSheetState();
}

class _CreateSheetState extends State<_CreateSheet> {
  late String _game = widget.initialGame;
  int? _stake;
  String? _mode;
  Future<void> _submit() async {
    final g = AppScope.read(context).game(_game);
    if (g == null) return;
    final parent = widget.parentContext;
    final stake = _stake ?? 1000;
    if (stake < 1) return;
    Navigator.of(context).pop();
    final mode = g.modes.isNotEmpty ? (_mode ?? g.modes.first.id) : null;
    try {
      final rival = widget.rival;
      if (rival != null) {
        final ch = await createPrivateChallenge(parent, game: g.id, mode: mode, stake: stake, rival: rival);
        if (parent.mounted && ch != null) {
          ScaffoldMessenger.of(parent).showSnackBar(SnackBar(content: Text('${parent.s.t('invite_sent')} @${rival.username}')));
          await Navigator.of(parent).push(MaterialPageRoute(builder: (_) => ChallengeScreen(id: '${ch['id']}')));
        }
      } else {
        await startChallenge(parent, game: g.id, stake: stake, mode: mode);
      }
    } catch (e) {
      if (parent.mounted) showError(parent, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final playable = app.games.where((x) => !x.practiceOnly).toList();
    final g = playable.firstWhere((x) => x.id == _game, orElse: () => playable.isNotEmpty ? playable.first : app.games.first);
    final stake = _stake ?? 1000;
    final modes = g.modes;
    final mode = _mode != null && modes.any((m) => m.id == _mode) ? _mode : (modes.isNotEmpty ? modes.first.id : null);
    return SingleChildScrollView(child: Padding(
      padding: EdgeInsets.fromLTRB(RxSpace.xl, RxSpace.xl, RxSpace.xl, RxSpace.xl + MediaQuery.of(context).viewInsets.bottom),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(widget.rival != null ? '${s.t('challenge_him')} @${widget.rival!.username}' : s.t('new_challenge'), style: RxText.display(22)),
        const SizedBox(height: RxSpace.l),
        SectionLabel(s.t('choose_game')),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final x in playable)
            _Chip(
              label: x.name(s.isAr),
              active: g.id == x.id,
              onTap: () => setState(() {
                _game = x.id;
                _mode = null;
              }),
            ),
        ]),
        if (modes.isNotEmpty) ...[
          const SizedBox(height: RxSpace.l),
          SectionLabel(s.t('match_type')),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final m in modes) _Chip(label: m.name(s.isAr), active: mode == m.id, onTap: () => setState(() => _mode = m.id)),
          ]),
        ],
        const SizedBox(height: RxSpace.l),
        SectionLabel(s.t('stake')),
        StakeField(value: stake, onChanged: (v) => setState(() => _stake = v)),
        const SizedBox(height: RxSpace.m),
        Text(s.t('warning_false'), style: RxText.body(12, color: RxColors.muted)),
        const SizedBox(height: RxSpace.xl),
        RxButton(label: widget.rival != null ? s.t('invite_send') : s.t('start_challenge'), onPressed: _submit),
      ]),
    ));
  }
}

class _Seg extends StatelessWidget {
  const _Seg({required this.label, required this.active, required this.onTap});
  final String label;
  final bool active;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: () {
        HapticFeedback.selectionClick();
        onTap();
      },
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
        decoration: BoxDecoration(
          color: active ? RxColors.bone : Colors.transparent,
          borderRadius: BorderRadius.circular(6),
          border: Border.all(color: active ? RxColors.bone : RxColors.line),
        ),
        child: Text(label, style: RxText.display(14, color: active ? RxColors.ink : RxColors.bone, weight: FontWeight.w700)),
      ),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({required this.label, required this.active, required this.onTap});
  final String label;
  final bool active;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
        decoration: BoxDecoration(
          color: active ? fade(RxColors.flare, 0.14) : RxColors.surface,
          borderRadius: BorderRadius.circular(6),
          border: Border.all(color: active ? RxColors.flare : RxColors.line),
        ),
        child: Text(label, style: RxText.body(13, color: active ? RxColors.flare : RxColors.bone, weight: FontWeight.w600)),
      ),
    );
  }
}
