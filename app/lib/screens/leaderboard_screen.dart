import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

class LeaderboardScreen extends StatefulWidget {
  const LeaderboardScreen({super.key});
  @override
  State<LeaderboardScreen> createState() => _LeaderboardScreenState();
}

class _LeaderboardScreenState extends State<LeaderboardScreen> {
  static const _games = ['ludo', 'pubgm', 'efootball', 'freefire'];
  String _game = 'ludo';
  List<Map<String, dynamic>> _top = [];
  Map<String, dynamic>? _me;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (mounted) _load();
    });
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await AppScope.read(context).rpc('leaderboard', {'game': _game});
      if (!mounted) return;
      setState(() {
        _top = (res['top'] as List).cast<Map<String, dynamic>>();
        _me = res['me'] as Map<String, dynamic>?;
      });
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final myId = AppScope.of(context).userId;
    return SafeArea(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, RxSpace.m),
          child: Text(s.t('ranks_title'), style: RxText.display(30)),
        ),
        SizedBox(
          height: 40,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
            children: [
              for (final g in _games)
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 8),
                  child: GestureDetector(
                    onTap: () {
                      setState(() => _game = g);
                      _load();
                    },
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: _game == g ? RxColors.bone : RxColors.surface,
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: _game == g ? RxColors.bone : RxColors.line),
                      ),
                      child: Text(s.gameName(g), style: RxText.body(13, color: _game == g ? RxColors.ink : RxColors.bone, weight: FontWeight.w600)),
                    ),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: RxSpace.m),
        Expanded(
          child: RefreshIndicator(
            color: RxColors.flare,
            backgroundColor: RxColors.surface,
            onRefresh: _load,
            child: _loading && _top.isEmpty
                ? ListView(children: const [SizedBox(height: 120), Center(child: CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2))])
                : _top.isEmpty
                    ? ListView(padding: const EdgeInsets.all(RxSpace.l), children: [
                        Panel(child: Text(s.t('no_ranks'), style: RxText.body(14, color: RxColors.muted))),
                      ])
                    : ListView.separated(
                        padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
                        itemCount: _top.length,
                        separatorBuilder: (_, __) => const Divider(),
                        itemBuilder: (_, i) => _Row(r: _top[i], isMe: _top[i]['userId'] == myId),
                      ),
          ),
        ),
        if (_me != null)
          Container(
            decoration: const BoxDecoration(color: RxColors.surface, border: Border(top: BorderSide(color: RxColors.line))),
            padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
            child: _Row(r: _me!, isMe: true, label: s.t('you')),
          ),
      ]),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.r, required this.isMe, this.label});
  final Map<String, dynamic> r;
  final bool isMe;
  final String? label;
  @override
  Widget build(BuildContext context) {
    final rank = (r['rank'] ?? 0) as int;
    final rankColor = rank == 1 ? RxColors.gold : rank <= 3 ? RxColors.bone : RxColors.muted;
    return SizedBox(
      height: 64,
      child: Row(children: [
        SizedBox(width: 44, child: Text('$rank', style: RxText.score(rank <= 3 ? 26 : 20, color: rankColor))),
        Avatar(name: r['username'] as String, size: 36, ring: isMe ? RxColors.flare : RxColors.line),
        const SizedBox(width: 12),
        Expanded(
          child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Directionality(
              textDirection: TextDirection.ltr,
              child: Text(label ?? r['username'] as String, style: RxText.display(15, color: isMe ? RxColors.flare : RxColors.bone)),
            ),
            const SizedBox(height: 3),
            TierBadge((r['tier'] ?? 'bronze') as String),
          ]),
        ),
        Text('${r['rating']}', style: RxText.mono(17)),
      ]),
    );
  }
}
