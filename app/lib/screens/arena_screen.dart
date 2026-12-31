import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/firebase.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../sports/sports_screen.dart' show CallCard, Calls, HorseCall, NewCallScreen;
import '../widgets/challenge_form.dart';
import '../widgets/common.dart';
import '../widgets/look.dart';
import 'bets_screen.dart';
import 'challenge_screen.dart';
import 'search_screen.dart';

/// The arena: every challenge waiting for an opponent, mine, and putting up a new one.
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
    // the horse calls beside the games; one that fails does not hide the other
    final app = AppScope.read(context);
    final calls = _game == null || _game == 'race' ? Calls.instance.load(app).then((_) {}, onError: (_) {}) : Future<void>.value();
    if (_game == 'race') {
      await calls;
      if (mounted) setState(() => _loading = false);
      return;
    }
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

  Future<void> _newCall() async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NewCallScreen()));
    if (mounted) _load();
  }

  Future<void> _create({PickedPlayer? rival}) async {
    if (_game == 'race' && rival == null) return _newCall();
    await showNewChallenge(context, game: _game == 'race' ? null : _game, rival: rival);
    if (mounted) _load();
  }

  // find a rival by name or ID, then set up a private match with them
  Future<void> _findRival() async {
    final p = await pickPlayer(context);
    if (p != null && mounted) _create(rival: p);
  }

  void _set(VoidCallback change) {
    setState(change);
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final games = AppScope.of(context).games;
    final body = ListenableBuilder(listenable: Calls.instance, builder: (context, _) {
    final calls = _game == null || _game == 'race' ? [...?Calls.instance.open?.where((c) => c.waiting && (_filter == 'open' || c.mine))] : const <HorseCall>[];
    final items = _game == 'race' ? const <Map<String, dynamic>>[] : _items;
    return RefreshIndicator(
      color: RxColors.flare,
      backgroundColor: RxColors.surface,
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 190), children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (!widget.standalone) Text(s.t('arena_title'), style: RxText.display(34)),
              Text(s.t('arena_sub'), style: RxText.body(14, color: RxColors.muted, weight: FontWeight.w600)),
            ]),
          ),
          Tap(
            label: s.t('bets_title'),
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const BetsScreen())),
            child: Container(
              height: 46,
              padding: const EdgeInsets.symmetric(horizontal: 14),
              decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: RxColors.line)),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(Icons.receipt_long_rounded, size: 20, color: RxColors.gold),
                const SizedBox(width: 8),
                Text(s.t('bets_title'), style: RxText.body(13.5, weight: FontWeight.w800)),
              ]),
            ),
          ),
        ]),
        const SizedBox(height: 16),
        Tap(
          key: const ValueKey('arena_find'),
          onTap: _findRival,
          child: Container(
            height: 54,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), color: RxColors.surface, border: Border.all(color: RxColors.line)),
            child: Row(children: [
              Icon(Icons.person_search_rounded, color: RxColors.flare2),
              const SizedBox(width: 10),
              Expanded(child: Text(s.t('find_rival_hint'), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(14.5, color: RxColors.muted, weight: FontWeight.w600))),
            ]),
          ),
        ),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: PickChip(label: s.t('tab_open'), expand: true, active: _filter == 'open', onTap: () => _set(() => _filter = 'open'))),
          const SizedBox(width: 8),
          Expanded(child: PickChip(label: s.t('tab_mine'), expand: true, active: _filter == 'mine', onTap: () => _set(() => _filter = 'mine'))),
        ]),
        const SizedBox(height: 14),
        // filter by game: its own icon
        SizedBox(
          height: 62,
          child: ListView(scrollDirection: Axis.horizontal, children: [
            _GameFilter(id: null, active: _game == null, onTap: () => _set(() => _game = null)),
            _GameFilter(id: 'race', active: _game == 'race', onTap: () => _set(() => _game = _game == 'race' ? null : 'race')),
            for (final g in games) _GameFilter(id: g.id, active: _game == g.id, onTap: () => _set(() => _game = _game == g.id ? null : g.id)),
          ]),
        ),
        const SizedBox(height: 16),
        if (Calls.instance.push) const _AlertsCard(),
        if (_loading && items.isEmpty && calls.isEmpty)
          const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2)))
        else if (items.isEmpty && calls.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 36),
            child: Column(children: [
              Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                for (final id in const ['domino', 'discs3', 'cards51']) Padding(padding: const EdgeInsets.symmetric(horizontal: 5), child: GameGlyph(id, size: 58)),
              ]),
              const SizedBox(height: 16),
              Text(s.t(_filter == 'open' ? 'arena_empty_t' : 'arena_mine_empty'), style: RxText.display(23)),
              if (_filter == 'open') Text(s.t('arena_empty'), textAlign: TextAlign.center, style: RxText.body(14.5, color: RxColors.muted, weight: FontWeight.w600)),
            ]),
          )
        else
          // horse calls and games together, the newest first
          for (final x in <(num, Widget)>[
            for (final c in calls) (c.j['at'] as num? ?? 0, CallCard(key: ValueKey('call_${c.id}'), call: c, onChanged: _load)),
            for (final c in items)
              (
                c['createdAt'] as num? ?? 0,
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: ChallengeTile(
                    challenge: c,
                    onTap: () => _open(c),
                    onAccept: () async {
                      await acceptChallenge(context, c);
                      if (mounted) _load();
                    },
                  ),
                ),
              ),
          ]..sort((a, b) => b.$1.compareTo(a.$1)))
            x.$2,
      ]),
    );
    });
    return Scaffold(
      backgroundColor: RxColors.ink,
      appBar: widget.standalone ? AppBar(title: Text(s.t('arena_title'), style: RxText.display(24))) : null,
      body: widget.standalone ? body : SafeArea(bottom: false, child: body),
      floatingActionButtonLocation: FloatingActionButtonLocation.centerFloat,
      floatingActionButton: Padding(
        padding: EdgeInsets.fromLTRB(16, 0, 16, widget.standalone ? 8 : 76),
        child: SizedBox(width: double.infinity, child: SolidButton(label: s.t('new_challenge'), onTap: () => _create())),
      ),
    );
  }
}

/// In a browser the player has to allow the news once, with a touch.
class _AlertsCard extends StatefulWidget {
  const _AlertsCard();
  @override
  State<_AlertsCard> createState() => _AlertsCardState();
}

class _AlertsCardState extends State<_AlertsCard> {
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    if (!RxFirebase.canAsk || AppScope.of(context).isGuest) return const SizedBox.shrink();
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsetsDirectional.fromSTEB(14, 11, 11, 11),
      decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(18)),
      child: Row(children: [
        Icon(Icons.notifications_active_rounded, color: RxColors.gold),
        const SizedBox(width: 11),
        Expanded(child: Text(s.t('ar_allow'), style: RxText.body(13.5, weight: FontWeight.w600))),
        const SizedBox(width: 10),
        SizedBox(
          width: 88,
          child: SolidButton(
            label: s.t('ar_allow_go'),
            height: 42,
            fontSize: 14.5,
            onTap: () async {
              await AppScope.read(context).registerPush(ask: true);
              if (mounted) setState(() {});
            },
          ),
        ),
      ]),
    );
  }
}

class _GameFilter extends StatelessWidget {
  const _GameFilter({required this.id, required this.active, required this.onTap});
  final String? id;
  final bool active;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsetsDirectional.only(end: 10),
        child: Tap(
          label: id == null ? context.s.t('bets_all') : (id == 'race' ? context.s.t('rc_title') : gameLabel(context, id!)),
          onTap: onTap,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            width: 62,
            height: 62,
            padding: const EdgeInsets.all(4),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(20), border: Border.all(color: active ? RxColors.flare2 : Colors.transparent, width: 2.4)),
            child: id == null || id == 'race'
                ? Container(
                    alignment: Alignment.center,
                    decoration: BoxDecoration(color: id == null ? RxColors.surface2 : const Color(0xFF1B5A3A), borderRadius: BorderRadius.circular(15)),
                    child: Text(context.s.t(id == null ? 'bets_all' : 'cl_tab'), style: RxText.body(14, color: id == null ? null : Colors.white, weight: FontWeight.w900)),
                  )
                : Opacity(opacity: active ? 1 : 0.86, child: GameGlyph(id!, size: 50)),
          ),
        ),
      );
}

/// A challenge in a list, like a match ticket: the game, who put it up, the entry and the
/// prize; someone else's open challenge has its Accept button on it.
class ChallengeTile extends StatelessWidget {
  const ChallengeTile({super.key, required this.challenge, required this.onTap, this.onAccept});
  final Map<String, dynamic> challenge;
  final VoidCallback onTap;
  final VoidCallback? onAccept;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final c = challenge;
    final id = c['game'] as String;
    final look = GameLook.of(id);
    final creator = shownName((c['creator'] as Map)['username']);
    final game = AppScope.of(context).game(id);
    final modes = game?.modes.where((m) => m.id == c['mode']) ?? const [];
    final stake = (c['stake'] as num? ?? 0).toInt();
    final prize = (c['prize'] as num? ?? 0).toInt();
    final invited = (c['invite'] as Map?)?['userId'] == AppScope.of(context).userId && c['invite'] != null;
    final canAccept = onAccept != null && c['status'] == 'open' && c['isMine'] != true;
    return Tap(
      onTap: canAccept ? onAccept : onTap,
      child: Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(color: look.card, borderRadius: BorderRadius.circular(22), border: invited ? Border.all(color: RxColors.gold, width: 2) : null),
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
            child: Row(children: [
              GameGlyph(id, size: 58),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(gameLabel(context, id), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.display(20)),
                  if (modes.isNotEmpty) Text(modes.first.name(s.isAr), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(13, weight: FontWeight.w600)),
                ]),
              ),
              const SizedBox(width: 8),
              if (stake == 0)
                Text(s.t('bets_free'), style: RxText.display(20, color: look.accent == Colors.white ? RxColors.gold : look.accent))
              else
                Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  Text(s.t('entry'), style: RxText.body(12, weight: FontWeight.w700)),
                  CoinAmount(stake, size: 20),
                ]),
            ]),
          ),
          Container(
            padding: const EdgeInsets.fromLTRB(14, 9, 9, 9),
            color: RxColors.tint(0x0A),
            child: Row(children: [
              Avatar(name: creator, size: 30, ring: Colors.transparent),
              const SizedBox(width: 8),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(creator, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(13.5, weight: FontWeight.w800)),
                  if (invited)
                    Text(s.t('for_you'), style: RxText.body(12, color: RxColors.gold, weight: FontWeight.w800))
                  else if (stake > 0)
                    Text('${s.t('prize')} ${fmtIqd(prize)}', style: RxText.body(12, color: RxColors.gold, weight: FontWeight.w800)),
                ]),
              ),
              if (canAccept)
                Container(
                  height: 40,
                  padding: const EdgeInsets.symmetric(horizontal: 22),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(color: look.accent, borderRadius: BorderRadius.circular(13)),
                  child: Text(s.t('accept_word'), style: RxText.body(15, color: look.ink, weight: FontWeight.w900)),
                )
              else
                Padding(padding: const EdgeInsetsDirectional.only(end: 5), child: StatusChip(c['status'] as String)),
            ]),
          ),
        ]),
      ),
    );
  }
}

/// Opens the sheet that puts up a challenge: game, match type, opponent, entry.
Future<void> showNewChallenge(BuildContext context, {String? game, PickedPlayer? rival}) {
  final app = AppScope.read(context);
  final playable = app.games.where((x) => !x.practiceOnly).toList();
  final first = playable.any((x) => x.id == game) ? game! : (playable.isNotEmpty ? playable.first : app.games.first).id;
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: RxColors.ink,
    builder: (_) => _CreateSheet(initialGame: first, parentContext: context, rival: rival),
  );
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
  late PickedPlayer? _rival = widget.rival;
  int? _stake;
  String? _mode;

  Future<void> _submit() async {
    final g = AppScope.read(context).game(_game);
    if (g == null) return;
    final parent = widget.parentContext;
    final stake = _stake ?? g.minStake;
    if (!checkStake(context, g.minStake, stake)) return;
    final mode = _mode ?? (g.modes.isNotEmpty ? g.modes.first.id : null);
    final rival = _rival;
    Navigator.of(context).pop();
    try {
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
    final look = GameLook.of(g.id);
    final stake = _stake ?? g.minStake;
    final mode = _mode ?? (g.modes.isNotEmpty ? g.modes.first.id : null);
    return SafeArea(
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(18, 0, 18, 18 + MediaQuery.of(context).viewInsets.bottom),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(s.t('new_challenge'), style: RxText.display(28)),
          const SizedBox(height: 14),
          SizedBox(
            height: 104,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              if (_rival == null)
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 10),
                  child: Tap(
                    key: const ValueKey('new_race_call'),
                    onTap: () {
                      final parent = widget.parentContext;
                      Navigator.of(context).pop();
                      if (parent.mounted) Navigator.of(parent).push(MaterialPageRoute(builder: (_) => const NewCallScreen()));
                    },
                    child: SizedBox(
                      width: 78,
                      child: Column(children: [
                        Container(
                          width: 64,
                          height: 64,
                          margin: const EdgeInsets.all(6.6),
                          alignment: Alignment.center,
                          decoration: BoxDecoration(color: const Color(0xFF1B5A3A), borderRadius: BorderRadius.circular(19)),
                          child: Text(s.t('cl_tab'), style: RxText.body(17, color: Colors.white, weight: FontWeight.w900)),
                        ),
                        const SizedBox(height: 4),
                        Text(s.t('rc_title'), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12, weight: FontWeight.w600)),
                      ]),
                    ),
                  ),
                ),
              for (final x in playable)
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 10),
                  child: Tap(
                    onTap: () => setState(() {
                      _game = x.id;
                      _mode = null;
                      _stake = null;
                    }),
                    child: SizedBox(
                      width: 78,
                      child: Column(children: [
                        AnimatedContainer(
                          duration: const Duration(milliseconds: 160),
                          padding: const EdgeInsets.all(4),
                          decoration: BoxDecoration(borderRadius: BorderRadius.circular(24), border: Border.all(color: g.id == x.id ? RxColors.flare2 : Colors.transparent, width: 2.6)),
                          child: GameGlyph(x.id, size: 64),
                        ),
                        const SizedBox(height: 4),
                        Text(x.name(s.isAr), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12, weight: g.id == x.id ? FontWeight.w900 : FontWeight.w600)),
                      ]),
                    ),
                  ),
                ),
            ]),
          ),
          if (g.modes.isNotEmpty) ...[
            const SizedBox(height: 10),
            _Label(s.t('match_type')),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final m in g.modes) PickChip(label: m.name(s.isAr), active: mode == m.id, onTap: () => setState(() => _mode = m.id)),
            ]),
          ],
          const SizedBox(height: 16),
          _Label(s.t('who_rival')),
          RivalPicker(rival: _rival, onChanged: (p) => setState(() => _rival = p)),
          const SizedBox(height: 16),
          _Label(s.t('stake')),
          StakeField(value: stake, min: g.minStake, picks: g.stakes, onChanged: (v) => setState(() => _stake = v)),
          const SizedBox(height: 18),
          SolidButton(label: _rival != null ? s.t('invite_send') : s.t('find_match'), color: look.accent, ink: look.ink, height: 60, fontSize: 19, onTap: _submit),
        ]),
      ),
    );
  }
}

class _Label extends StatelessWidget {
  const _Label(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(text, style: RxText.body(14.5, weight: FontWeight.w800)));
}

/// Anyone waiting, or one player picked by name or ID.
class RivalPicker extends StatelessWidget {
  const RivalPicker({super.key, required this.rival, required this.onChanged});
  final PickedPlayer? rival;
  final ValueChanged<PickedPlayer?> onChanged;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final r = rival;
    return Row(children: [
      Expanded(child: PickChip(label: s.t('rival_any'), expand: true, active: r == null, onTap: () => onChanged(null))),
      const SizedBox(width: 8),
      Expanded(
        child: PickChip(
          label: r == null ? s.t('rival_by_id') : r.name,
          expand: true,
          active: r != null,
          onTap: () async {
            final p = await pickPlayer(context);
            if (p != null) onChanged(p);
          },
        ),
      ),
    ]);
  }
}
