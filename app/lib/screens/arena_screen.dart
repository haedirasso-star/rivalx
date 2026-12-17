import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'challenge_screen.dart';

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

  Future<void> _create() async {
    final created = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _CreateSheet(initialGame: _game ?? AppScope.read(context).games.first.id),
    );
    if (created != null && mounted) {
      await AppScope.read(context).refreshProfile();
      _open(created);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final body = RefreshIndicator(
      color: RxColors.flare,
      backgroundColor: RxColors.surface,
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, 100), children: [
        if (!widget.standalone) ...[
          Text(s.t('arena_title'), style: RxText.display(30)),
          const SizedBox(height: RxSpace.l),
        ],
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
                  label: g == null ? '·' : gameLabel(context, g),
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
            Padding(padding: const EdgeInsets.only(bottom: RxSpace.s), child: ChallengeTile(challenge: c, onTap: () => _open(c))),
      ]),
    );
    return Scaffold(
      appBar: widget.standalone ? AppBar(title: Text(s.t('arena_title'))) : null,
      body: widget.standalone ? body : SafeArea(child: body),
      floatingActionButton: FloatingActionButton.extended(
        backgroundColor: RxColors.flare,
        foregroundColor: RxColors.ink,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)),
        onPressed: _create,
        icon: const Icon(Icons.add),
        label: Text(s.t('new_challenge'), style: RxText.display(14, color: RxColors.ink)),
      ),
    );
  }
}

class ChallengeTile extends StatelessWidget {
  const ChallengeTile({super.key, required this.challenge, required this.onTap});
  final Map<String, dynamic> challenge;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final c = challenge;
    final creator = (c['creator'] as Map)['username'] as String;
    return Panel(
      onTap: onTap,
      accent: c['status'] == 'live' && c['isMine'] == true ? RxColors.flare : null,
      child: Row(children: [
        GameGlyph(c['game'] as String),
        const SizedBox(width: 14),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(gameLabel(context, c['game'] as String), style: RxText.display(15)),
            const SizedBox(height: 3),
            Text('${s.t('by')} $creator', style: RxText.body(12, color: RxColors.muted), overflow: TextOverflow.ellipsis),
            const SizedBox(height: 6),
            StatusChip(c['status'] as String),
          ]),
        ),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text(s.t('prize'), style: RxText.label()),
          const SizedBox(height: 4),
          CoinAmount((c['prize'] ?? 0) as int, size: 17),
          const SizedBox(height: 4),
          Text('${s.t('entry')} ${c['stake']}', style: RxText.body(12, color: RxColors.muted)),
        ]),
      ]),
    );
  }
}

class _CreateSheet extends StatefulWidget {
  const _CreateSheet({required this.initialGame});
  final String initialGame;
  @override
  State<_CreateSheet> createState() => _CreateSheetState();
}

class _CreateSheetState extends State<_CreateSheet> {
  late String _game = widget.initialGame;
  int? _stake;
  String? _mode;
  bool _busy = false;

  Future<void> _submit() async {
    final g = AppScope.read(context).game(_game);
    if (g == null) return;
    setState(() => _busy = true);
    try {
      final res = await AppScope.read(context).rpc('challenge_create', {
        'game': _game,
        'stake': _stake ?? g.stakes.first,
        if (g.modes.isNotEmpty) 'mode': _mode ?? g.modes.first.id,
      });
      if (mounted) Navigator.of(context).pop(res);
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final g = app.game(_game) ?? app.games.first;
    final stake = _stake != null && g.stakes.contains(_stake) ? _stake! : g.stakes.first;
    final modes = g.modes;
    final mode = _mode != null && modes.any((m) => m.id == _mode) ? _mode : (modes.isNotEmpty ? modes.first.id : null);
    return Padding(
      padding: EdgeInsets.fromLTRB(RxSpace.xl, RxSpace.xl, RxSpace.xl, RxSpace.xl + MediaQuery.of(context).viewInsets.bottom),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(s.t('new_challenge'), style: RxText.display(22)),
        const SizedBox(height: RxSpace.l),
        SectionLabel(s.t('choose_game')),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final x in app.games)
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
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final v in g.stakes) _Chip(label: '$v', active: stake == v, onTap: () => setState(() => _stake = v)),
        ]),
        const SizedBox(height: RxSpace.m),
        Row(children: [
          Text('${s.t('prize')}  ', style: RxText.body(13, color: RxColors.muted)),
          CoinAmount(stake * 2 - (stake * 2 * 10 ~/ 100), size: 14),
        ]),
        const SizedBox(height: RxSpace.m),
        Text(s.t('warning_false'), style: RxText.body(12, color: RxColors.muted)),
        const SizedBox(height: RxSpace.xl),
        RxButton(label: s.t('create'), loading: _busy, onPressed: _submit),
      ]),
    );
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
