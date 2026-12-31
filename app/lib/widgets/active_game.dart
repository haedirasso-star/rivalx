import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/domino_entry.dart';
import '../screens/search_screen.dart';
import 'common.dart';
import 'look.dart';

/// A game or a search this player left behind (the app closed, the phone died, a call came):
/// asks once when it is found, then stays as a strip above the bottom bar until it is over.
class ActiveGameStrip extends StatefulWidget {
  const ActiveGameStrip({super.key});
  @override
  State<ActiveGameStrip> createState() => _ActiveGameStripState();
}

class _ActiveGameStripState extends State<ActiveGameStrip> with WidgetsBindingObserver {
  Timer? _t;
  int _ticks = 0;
  bool _opening = false;
  static final _asked = <String>{};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    Future.microtask(_check);
    // often while something is waiting, rarely otherwise
    _t = Timer.periodic(const Duration(seconds: 10), (_) {
      if (!mounted) return;
      final app = AppScope.read(context);
      if (app.activeMatch != null || app.activeSearch != null || ++_ticks % 9 == 0) _check();
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _check();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _t?.cancel();
    super.dispose();
  }

  bool get _here => mounted && !_opening && (ModalRoute.of(context)?.isCurrent ?? true);

  Future<void> _check() async {
    if (!_here) return; // at a table or searching right now
    final app = AppScope.read(context);
    await app.refreshActive();
    final m = app.activeMatch;
    if (m == null || !_here || !_asked.add('${m['matchId']}')) return;
    unawaited(HapticFeedback.heavyImpact());
    final s = context.s;
    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: RxColors.surface,
        title: Text(s.t('ag_title'), style: RxText.display(21)),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          Row(children: [
            GameGlyph('${m['game']}', size: 56),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(gameLabel(ctx, '${m['game']}'), style: RxText.body(17, weight: FontWeight.w800)),
                if ('${m['rival'] ?? ''}'.isNotEmpty) Text('${s.t('req_vs')} ${shownName(m['rival'])}', style: RxText.body(14, color: RxColors.muted)),
                if ((m['stake'] as num? ?? 0) > 0) CoinAmount((m['prize'] as num? ?? 0).toInt(), size: 16, color: RxColors.gold),
              ]),
            ),
          ]),
          const SizedBox(height: 12),
          Text(s.t('ag_body'), style: RxText.body(14)),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(s.t('ag_later'), style: RxText.body(15, color: RxColors.muted))),
          TextButton(key: const ValueKey('ag_go'), onPressed: () => Navigator.pop(ctx, true), child: Text(s.t('ag_go'), style: RxText.body(16, color: RxColors.flare2, weight: FontWeight.w800))),
        ],
      ),
    );
    if (go == true) await _open();
  }

  Future<void> _open() async {
    if (_opening) return;
    _opening = true;
    final app = AppScope.read(context);
    final m = app.activeMatch, q = app.activeSearch;
    try {
      if (m != null) {
        await openInAppMatch(context, '${m['game']}', '${m['matchId']}');
      } else if (q != null) {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => SearchScreen(id: '${q['id']}', game: '${q['game']}', stake: (q['stake'] as num? ?? 0).toInt())));
      }
    } finally {
      _opening = false;
    }
    if (mounted) await _check();
  }

  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    final m = app.activeMatch, q = app.activeSearch;
    final x = m ?? q;
    if (x == null) return const SizedBox.shrink();
    final s = context.s;
    return Tap(
      key: const ValueKey('active_strip'),
      label: s.t(m != null ? 'ag_go' : 'ag_search'),
      onTap: _open,
      child: Container(
        margin: const EdgeInsets.fromLTRB(10, 0, 10, 8),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
        decoration: BoxDecoration(color: m != null ? RxColors.flare : RxColors.surface2, borderRadius: BorderRadius.circular(16)),
        child: Row(children: [
          GameGlyph('${x['game']}', size: 38),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(s.t(m != null ? 'ag_strip' : 'ag_search'), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(15, color: m != null ? Colors.white : RxColors.bone, weight: FontWeight.w800)),
              Text(gameLabel(context, '${x['game']}'), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12.5, color: m != null ? Colors.white : RxColors.muted)),
            ]),
          ),
          Text(s.t(m != null ? 'ag_go' : 'ag_open'), style: RxText.body(14.5, color: m != null ? Colors.white : RxColors.flare2, weight: FontWeight.w800)),
        ]),
      ),
    );
  }
}
