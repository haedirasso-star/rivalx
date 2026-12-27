part of 'sports_screen.dart';

// The results of the last days: football scores, the order of arrival of the races, and who
// won, each with the number of the slip. Free points only.

class ResultsScreen extends StatefulWidget {
  const ResultsScreen({super.key, this.tab = 0});
  final int tab;
  @override
  State<ResultsScreen> createState() => _ResultsScreenState();
}

class _ResultsScreenState extends State<ResultsScreen> {
  late int _tab = widget.tab;
  Map<String, dynamic>? _r;
  List<Match> _done = const [];
  Map _leagues = const {};
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  Future<void> _load() async {
    if (!mounted) return;
    final app = AppScope.read(context);
    try {
      final d = await SportsData.matches();
      _leagues = (d['leagues'] as Map?) ?? const {};
      _done = [for (final m in ((d['matches'] as List?) ?? const []).whereType<Map>()) Match(m.cast<String, dynamic>())].where((m) => m.done && m.gh != null && m.ga != null).toList();
    } catch (_) {}
    try {
      final r = await app.rpc('results_home');
      if (mounted) setState(() {
        _r = r;
        _failed = false;
      });
    } catch (_) {
      if (mounted) setState(() => _failed = _r == null);
    }
  }

  List<Map<String, dynamic>> _list(String k) => [for (final x in ((_r?[k] as List?) ?? const []).whereType<Map>()) x.cast<String, dynamic>()];

  /// Every finished match, with the winners of those somebody predicted.
  List<Map<String, dynamic>> get _football {
    final mine = {for (final g in _list('football')) '${g['id']}': g};
    for (final m in _done) {
      final g = mine['${m.id}'] ??= {'id': m.id, 'ts': m.ts, 'h': Match.team(m.home), 'a': Match.team(m.away), 'slips': 0, 'won': 0, 'top': const []};
      g['score'] = '${m.gh} - ${m.ga}';
      g['league'] = '${(_leagues['${m.league}'] as Map?)?['ar'] ?? ''}';
    }
    return mine.values.where((g) => '${g['score'] ?? ''}'.isNotEmpty).toList()..sort((a, b) => (b['ts'] as num).compareTo(a['ts'] as num));
  }

  Widget _box(List<Widget> c) => Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(18)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: c),
      );

  String _when(Map<String, dynamic> g) {
    final t = DateTime.fromMillisecondsSinceEpoch((g['ts'] as num? ?? 0).toInt() * 1000);
    return '${t.day}/${t.month}  ${_hhmm(t)}';
  }

  List<Widget> _winners(Strings s, Map<String, dynamic> g) {
    final top = [for (final w in ((g['top'] as List?) ?? const []).whereType<Map>()) w.cast<String, dynamic>()];
    if ((g['slips'] as num? ?? 0) == 0) return const [];
    final more = (g['won'] as num? ?? 0).toInt() - top.length;
    return [
      const SizedBox(height: 12),
      Divider(height: 1, color: _line),
      const SizedBox(height: 10),
      if (top.isEmpty)
        Text(s.t('rs_nobody'), style: _b(13.5, color: _muted))
      else ...[
        Text('${s.t('rs_winners')} · ${g['won']}', style: _b(13.5, color: _muted, weight: FontWeight.w700)),
        for (final w in top) WinnerRow(w: w, slim: true),
        if (more > 0) Padding(padding: const EdgeInsets.only(top: 8), child: Text('+$more', style: _m(13, color: _muted))),
      ],
    ];
  }

  Widget _match(Strings s, Map<String, dynamic> g) {
    final sc = '${g['score']}'.split(' - ');
    return _box([
      Text(['${g['league'] ?? ''}', _when(g)].where((x) => x.isNotEmpty).join('  ·  '), style: _b(12.5, color: _muted)),
      const SizedBox(height: 8),
      Row(children: [
        Expanded(child: Text('${g['h']}', textAlign: TextAlign.center, style: _b(15.5, weight: FontWeight.w800))),
        Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text(sc.length == 2 ? '${sc[0]} : ${sc[1]}' : '×', style: _m(23))),
        Expanded(child: Text('${g['a']}', textAlign: TextAlign.center, style: _b(15.5, weight: FontWeight.w800))),
      ]),
      ..._winners(s, g),
    ]);
  }

  Widget _raceBox(Strings s, Map<String, dynamic> g) => _box([
        Text('${g['track']}  ·  ${_when(g)}', style: _b(12.5, color: _muted)),
        const SizedBox(height: 2),
        Text('${g['name']}', style: _disp(17)),
        const SizedBox(height: 8),
        for (final (i, x) in ((g['arr'] as List?) ?? const []).whereType<Map>().take(3).indexed)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Row(children: [
              SizedBox(width: 25, child: Text('${i + 1}', style: _m(15, color: RxColors.gold))),
              _Cloth((x['n'] as num).toInt(), size: 27),
              const SizedBox(width: 10),
              Expanded(child: Text('${x['h']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(14.5, weight: FontWeight.w700))),
              const SizedBox(width: 8),
              Flexible(child: Text('${x['j'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(12.5, color: _muted))),
            ]),
          ),
        ..._winners(s, g),
      ]);

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final rows = switch (_tab) {
      0 => [for (final g in _football) _match(s, g)],
      1 => [for (final g in _list('races')) _raceBox(s, g)],
      _ => [for (final w in _list('winners')) Container(margin: const EdgeInsets.only(bottom: 10), padding: const EdgeInsets.fromLTRB(14, 6, 14, 14), decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(18)), child: WinnerRow(w: w))],
    };
    return Scaffold(
      backgroundColor: _bg,
      appBar: AppBar(backgroundColor: _bg, surfaceTintColor: Colors.transparent, title: Text(s.t('rs_title'), style: _disp(21))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
          child: Row(children: [
            for (final (i, k) in const ['football', 'rc_title', 'rs_winners'].indexed) ...[
              if (i > 0) const SizedBox(width: 8),
              Expanded(child: PickChip(key: ValueKey('rs_tab_$i'), label: s.t(k), expand: true, active: _tab == i, onTap: () => setState(() => _tab = i))),
            ],
          ]),
        ),
        Expanded(
          child: RefreshIndicator(
            color: _blue,
            backgroundColor: _card,
            onRefresh: _load,
            child: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 40), children: [
              if (_r == null && rows.isEmpty)
                Padding(padding: const EdgeInsets.all(40), child: Center(child: _failed ? TextButton(onPressed: _load, child: Text(s.t('retry'))) : const CircularProgressIndicator(color: _blue, strokeWidth: 2)))
              else if (rows.isEmpty)
                Padding(padding: const EdgeInsets.all(34), child: Text(s.t('rs_none'), textAlign: TextAlign.center, style: _b(14.5, color: _muted))),
              ...rows,
            ]),
          ),
        ),
      ]),
    );
  }
}

/// One winner: the name, the number of the slip and what it brought.
class WinnerRow extends StatelessWidget {
  const WinnerRow({super.key, required this.w, this.slim = false});
  final Map<String, dynamic> w;
  final bool slim;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final me = w['me'] == true;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Row(children: [
        Avatar(name: '${w['name']}', size: slim ? 32 : 40),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(me ? '${w['name']} · ${s.t('rs_me')}' : '${w['name']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(14.5, color: me ? _blue : _text, weight: FontWeight.w800)),
            if (!slim) Text('${w['what']}'.replaceAll('\n', ' '), maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(12.5, color: _muted)),
            Directionality(textDirection: TextDirection.ltr, child: Text('No. ${w['no']}', style: _m(11.5, color: _muted))),
          ]),
        ),
        const SizedBox(width: 10),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text(fmtIqd((w['pays'] as num? ?? 0).toInt()), style: _m(16.5, color: RxColors.win)),
          Text(s.t('pd_point'), style: _b(11.5, color: _muted)),
        ]),
      ]),
    );
  }
}
