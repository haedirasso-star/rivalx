import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../sports/sports_screen.dart' show ResultsScreen;
import '../widgets/common.dart';
import '../widgets/look.dart' show Tap;
import 'bets_screen.dart';

/// The player's notices: what each slip and game brought, dinars that arrived, requests.
class News {
  News._();
  static final unread = ValueNotifier<int>(0);

  static Future<List<Map<String, dynamic>>> load(AppState app, {bool seen = false}) async {
    final r = await app.rpc('my_news');
    unread.value = (r['unread'] as num? ?? 0).toInt();
    if (seen && unread.value > 0) {
      await app.rpc('my_news', {'seen': true});
      unread.value = 0;
    }
    return [for (final x in ((r['items'] as List?) ?? const []).whereType<Map>()) x.cast<String, dynamic>()];
  }
}

/// The bell with the number of new notices.
class NewsBell extends StatefulWidget {
  const NewsBell({super.key, this.size = 44});
  final double size;
  @override
  State<NewsBell> createState() => _NewsBellState();
}

class _NewsBellState extends State<NewsBell> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() async {
      if (!mounted) return;
      final app = AppScope.read(context);
      if (app.isGuest) return;
      try {
        await News.load(app);
      } catch (_) {}
    });
  }

  @override
  Widget build(BuildContext context) => Tap(
        key: const ValueKey('news_bell'),
        label: context.s.t('nw_title'),
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NewsScreen())),
        child: SizedBox(
          width: widget.size,
          height: widget.size,
          child: ValueListenableBuilder(
            valueListenable: News.unread,
            builder: (_, n, __) => Stack(alignment: Alignment.center, children: [
              Container(
                decoration: BoxDecoration(color: RxColors.surface, shape: BoxShape.circle, border: Border.all(color: RxColors.line)),
                alignment: Alignment.center,
                child: Icon(n > 0 ? Icons.notifications_rounded : Icons.notifications_none_rounded, size: widget.size * 0.52, color: RxColors.bone),
              ),
              if (n > 0)
                PositionedDirectional(
                  top: 0,
                  end: 0,
                  child: Container(
                    constraints: const BoxConstraints(minWidth: 18),
                    height: 18,
                    padding: const EdgeInsets.symmetric(horizontal: 4),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(color: RxColors.flare, borderRadius: BorderRadius.circular(9)),
                    child: Text(n > 99 ? '99+' : '$n', style: RxText.mono(11, color: Colors.white)),
                  ),
                ),
            ]),
          ),
        ),
      );
}

class NewsScreen extends StatefulWidget {
  const NewsScreen({super.key});
  @override
  State<NewsScreen> createState() => _NewsScreenState();
}

class _NewsScreenState extends State<NewsScreen> {
  List<Map<String, dynamic>>? _items;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  Future<void> _load() async {
    if (!mounted) return;
    try {
      final l = await News.load(AppScope.read(context), seen: true);
      if (mounted) setState(() => _items = l);
    } catch (_) {
      if (mounted) setState(() => _failed = _items == null);
    }
  }

  static (IconData, Color) _look(Map<String, dynamic> x) => switch ('${x['kind']}/${x['status']}') {
        'slip/won' || 'prize/won' => (Icons.emoji_events_rounded, RxColors.win),
        'slip/lost' => (Icons.close_rounded, RxColors.flare2),
        'slip/back' || 'prize/back' => (Icons.replay_rounded, RxColors.muted),
        'slip/open' => (Icons.check_rounded, RxColors.sky),
        final k when k.startsWith('coins') => (Icons.account_balance_wallet_rounded, RxColors.gold),
        final k when k.startsWith('withdraw') || k.startsWith('order') => (Icons.receipt_long_rounded, RxColors.gold),
        final k when k.startsWith('verify') => (Icons.verified_rounded, RxColors.sky),
        _ => (Icons.sports_esports_rounded, RxColors.flare),
      };

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final list = _items;
    return Scaffold(
      appBar: AppBar(
        title: Text(s.t('nw_title'), style: RxText.display(22)),
        actions: [
          IconButton(tooltip: s.t('rs_title'), icon: const Icon(Icons.emoji_events_outlined), onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ResultsScreen(tab: 2)))),
        ],
      ),
      body: RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
          if (list == null)
            Padding(padding: const EdgeInsets.all(40), child: Center(child: _failed ? TextButton(onPressed: _load, child: Text(s.t('retry'))) : const CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2)))
          else if (list.isEmpty)
            Padding(padding: const EdgeInsets.all(40), child: Text(s.t('nw_none'), textAlign: TextAlign.center, style: RxText.body(15, color: RxColors.muted))),
          for (final x in list ?? const <Map<String, dynamic>>[])
            Builder(builder: (context) {
              final (icon, tint) = _look(x);
              final at = DateTime.fromMillisecondsSinceEpoch((x['at'] as num? ?? 0).toInt());
              final slip = x['kind'] == 'slip';
              return Tap(
                label: '${x['title']}',
                onTap: slip ? () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const BetsScreen(kind: 'sport'))) : null,
                child: Container(
                  margin: const EdgeInsets.only(bottom: 10),
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(18), border: Border.all(color: x['fresh'] == true ? fade(tint, 0.6) : Colors.transparent)),
                  child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Container(width: 42, height: 42, decoration: BoxDecoration(color: fade(tint, 0.16), shape: BoxShape.circle), child: Icon(icon, color: tint, size: 23)),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text('${x['title']}', style: RxText.body(15.5, weight: FontWeight.w800)),
                        const SizedBox(height: 2),
                        Text('${x['body']}', style: RxText.body(13.5, color: RxColors.muted)),
                        const SizedBox(height: 5),
                        Text('${at.day}/${at.month}  ${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}', style: RxText.mono(12, color: RxColors.muted)),
                      ]),
                    ),
                  ]),
                ),
              );
            }),
        ]),
      ),
    );
  }
}
