import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/media.dart' show LiveDot;
import 'sports_data.dart';

String _hhmm(DateTime t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
DateTime _day(DateTime t) => DateTime(t.year, t.month, t.day);

/// Goal alerts for the matches a player follows (the bell on a match). Checked every 30 seconds
/// while the app is open: a goal shows a banner with the new score.
class GoalAlerts {
  GoalAlerts._();
  static final followed = ValueNotifier<Set<String>>({});
  static final Map<String, String> _last = {};
  static Timer? _t;
  static GlobalKey<ScaffoldMessengerState>? messenger;

  static Future<void> init(GlobalKey<ScaffoldMessengerState> key) async {
    messenger = key;
    try {
      final p = await SharedPreferences.getInstance();
      followed.value = (p.getStringList('goal_follow') ?? const []).toSet();
    } catch (_) {}
    _t ??= Timer.periodic(const Duration(seconds: 30), (_) => _check());
  }

  static Future<void> toggle(Match m) async {
    final id = '${m.id}';
    final next = {...followed.value};
    if (!next.remove(id)) next.add(id);
    followed.value = next;
    try {
      final p = await SharedPreferences.getInstance();
      await p.setStringList('goal_follow', next.toList());
    } catch (_) {}
  }

  static Future<void> _check() async {
    if (followed.value.isEmpty) return;
    try {
      final d = await SportsData.matches();
      final live = await SportsData.live();
      for (final raw in (d['matches'] as List).cast<Map>()) {
        final m = Match(raw.cast<String, dynamic>());
        if (!followed.value.contains('${m.id}')) continue;
        m.liveRec = SportsData.liveOf(m, live);
        if (m.scoreH == null) continue;
        final now = '${m.scoreH}-${m.scoreA}';
        final was = _last['${m.id}'];
        _last['${m.id}'] = now;
        if (was != null && was != now) {
          HapticFeedback.heavyImpact();
          messenger?.currentState?.showSnackBar(SnackBar(
            duration: const Duration(seconds: 6),
            backgroundColor: const Color(0xFF0F5132),
            content: Row(children: [
              const Text('⚽  ', style: TextStyle(fontSize: 20)),
              Expanded(
                child: Text('${Match.team(m.home)}  ${m.scoreH} - ${m.scoreA}  ${Match.team(m.away)}',
                    style: const TextStyle(fontWeight: FontWeight.w800, color: Colors.white)),
              ),
            ]),
          ));
        }
        if (m.isDone) _last.remove('${m.id}');
      }
    } catch (_) {}
  }
}

/// Football: matches by day and league, live scores, line-ups, statistics and league tables.
class SportsScreen extends StatefulWidget {
  const SportsScreen({super.key});
  @override
  State<SportsScreen> createState() => _SportsScreenState();
}

class _SportsScreenState extends State<SportsScreen> {
  Map<String, dynamic>? _d;
  List<Map<String, dynamic>> _live = [];
  DateTime? _dayPick;
  bool _failed = false;
  Timer? _t;

  @override
  void initState() {
    super.initState();
    _load();
    _t = Timer.periodic(const Duration(seconds: 45), (_) => _load(quiet: true));
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  Future<void> _load({bool quiet = false, bool force = false}) async {
    try {
      final d = await SportsData.matches(force: force);
      final live = await SportsData.live();
      if (!mounted) return;
      setState(() {
        _d = d;
        _live = live;
        _failed = false;
      });
    } catch (_) {
      if (mounted && !quiet) setState(() => _failed = true);
    }
  }

  List<Match> get _all {
    final list = ((_d?['matches'] ?? const []) as List).cast<Map>().map((m) => Match(m.cast<String, dynamic>())).toList();
    for (final m in list) {
      m.liveRec = SportsData.liveOf(m, _live);
    }
    return list;
  }

  Map<String, dynamic> _league(dynamic id) => (((_d?['leagues'] ?? const {}) as Map)['$id'] as Map?)?.cast<String, dynamic>() ?? const {};

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    if (_d == null) {
      return Scaffold(
        backgroundColor: RxColors.ink,
        appBar: AppBar(backgroundColor: Colors.transparent, title: Text(s.t('sp_title'), style: RxText.display(20))),
        body: Center(
          child: _failed
              ? Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(s.t('sp_failed'), style: RxText.body(14, color: RxColors.muted)),
                  TextButton(onPressed: () => _load(force: true), child: Text(s.t('retry'))),
                ])
              : const CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2),
        ),
      );
    }
    final all = _all;
    final today = _day(DateTime.now());
    final days = {for (final m in all) _day(m.time)}.toList()..sort();
    final pick = _dayPick != null && days.contains(_dayPick)
        ? _dayPick!
        : (days.contains(today) ? today : days.firstWhere((x) => x.isAfter(today), orElse: () => days.isEmpty ? today : days.last));
    final list = all.where((m) => _day(m.time) == pick).toList()..sort((a, b) => a.ts.compareTo(b.ts));
    final liveNow = all.where((m) => m.isLive).toList();

    String dayLabel(DateTime x) {
      final diff = x.difference(today).inDays;
      if (diff == 0) return s.t('sp_today');
      if (diff == -1) return s.t('sp_yesterday');
      if (diff == 1) return s.t('sp_tomorrow');
      return '${x.day}/${x.month}';
    }

    final groups = <dynamic, List<Match>>{};
    for (final m in list) {
      (groups[m.league] ??= []).add(m);
    }
    final order = groups.keys.toList()..sort((a, b) => ((_league(a)['order'] ?? 999) as num).compareTo((_league(b)['order'] ?? 999) as num));

    return Scaffold(
      backgroundColor: RxColors.ink,
      appBar: AppBar(backgroundColor: Colors.transparent, centerTitle: true, title: Text(s.t('sp_title'), style: RxText.display(20))),
      body: RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: () => _load(force: true),
        child: ListView(padding: const EdgeInsets.only(bottom: 40), children: [
          SizedBox(
            height: 44,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
              itemCount: days.length,
              separatorBuilder: (_, __) => const SizedBox(width: 8),
              itemBuilder: (_, i) {
                final x = days[i];
                final on = x == pick;
                return GestureDetector(
                  onTap: () => setState(() => _dayPick = x),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 160),
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(22),
                      color: on ? RxColors.bone : RxColors.surface,
                      border: Border.all(color: on ? RxColors.bone : RxColors.line),
                    ),
                    child: Text(dayLabel(x), style: RxText.body(13.5, color: on ? RxColors.ink : RxColors.bone, weight: FontWeight.w800)),
                  ),
                );
              },
            ),
          ),
          const SizedBox(height: RxSpace.m),
          if (liveNow.isNotEmpty && pick != today) ...[
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
              child: Row(children: [const LiveDot(size: 7), const SizedBox(width: 6), Text(s.t('live_now'), style: RxText.display(17))]),
            ),
            for (final m in liveNow) MatchRow(m: m, league: _league(m.league), onTap: () => _open(m)),
            const SizedBox(height: RxSpace.l),
          ],
          if (list.isEmpty)
            Padding(padding: const EdgeInsets.all(30), child: Center(child: Text(s.t('sp_no_matches'), style: RxText.body(14, color: RxColors.muted)))),
          for (final lg in order) ...[
            _LeagueHead(league: _league(lg), onTable: () => _table(lg)),
            for (final m in groups[lg]!) MatchRow(m: m, league: _league(lg), onTap: () => _open(m)),
            const SizedBox(height: RxSpace.m),
          ],
        ]),
      ),
    );
  }

  void _open(Match m) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => MatchCenter(m: m, league: _league(m.league))));
  }

  void _table(dynamic lg) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => StandingsScreen(league: lg, info: _league(lg))));
  }
}

class _LeagueHead extends StatelessWidget {
  const _LeagueHead({required this.league, required this.onTable});
  final Map<String, dynamic> league;
  final VoidCallback onTable;
  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(RxSpace.l, 6, RxSpace.l, 6),
      child: Row(children: [
        if ('${league['logo'] ?? ''}'.isNotEmpty) Image.network(SportsData.url('${league['logo']}'), width: 22, height: 22, errorBuilder: (_, __, ___) => const SizedBox(width: 22)),
        const SizedBox(width: 8),
        Expanded(child: Text('${league['ar'] ?? ''}', style: RxText.display(16))),
        TextButton(onPressed: onTable, child: Text(context.s.t('sp_table'), style: RxText.body(13, color: RxColors.flare, weight: FontWeight.w800))),
      ]),
    );
  }
}

/// One match: both teams, the score or the time, live minute, and the goal bell.
class MatchRow extends StatelessWidget {
  const MatchRow({super.key, required this.m, required this.league, required this.onTap});
  final Match m;
  final Map<String, dynamic> league;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final live = m.isLive;
    final score = m.scoreH != null && (live || m.isDone) ? '${m.scoreH} - ${m.scoreA}' : _hhmm(m.time);
    final sub = live
        ? (m.halftime ? s.t('sp_ht') : (m.clock.isNotEmpty ? m.clock : s.t('live_now')))
        : (m.isDone ? s.t('sp_ft') : (m.state == 'PST' ? s.t('sp_postponed') : ''));
    Widget team(Map<String, dynamic> t, bool end) => Expanded(
          child: Row(mainAxisAlignment: end ? MainAxisAlignment.end : MainAxisAlignment.start, children: [
            if (!end) _Logo(t['logo']),
            if (!end) const SizedBox(width: 8),
            Flexible(child: Text(Match.team(t), maxLines: 2, overflow: TextOverflow.ellipsis, textAlign: end ? TextAlign.end : TextAlign.start, style: RxText.body(13.5, weight: FontWeight.w800))),
            if (end) const SizedBox(width: 8),
            if (end) _Logo(t['logo']),
          ]),
        );
    return GestureDetector(
      onTap: onTap,
      child: Container(
        margin: const EdgeInsets.fromLTRB(RxSpace.l, 0, RxSpace.l, 8),
        padding: const EdgeInsets.fromLTRB(12, 12, 6, 12),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(16),
          color: RxColors.surface,
          border: Border.all(color: live ? fade(RxColors.flare, 0.6) : RxColors.line),
        ),
        child: Row(children: [
          team(m.home, false),
          SizedBox(
            width: 86,
            child: Column(children: [
              Directionality(textDirection: TextDirection.ltr, child: Text(score, style: RxText.score(live || m.isDone ? 20 : 16, color: live ? RxColors.flare : RxColors.bone))),
              if (sub.isNotEmpty)
                Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                  if (live) ...[const LiveDot(size: 5), const SizedBox(width: 4)],
                  Flexible(child: Text(sub, overflow: TextOverflow.ellipsis, style: RxText.body(11, color: live ? RxColors.flare : RxColors.muted))),
                ]),
            ]),
          ),
          team(m.away, true),
          ValueListenableBuilder<Set<String>>(
            valueListenable: GoalAlerts.followed,
            builder: (_, f, __) {
              final on = f.contains('${m.id}');
              if (m.isDone) return const SizedBox(width: 8);
              return IconButton(
                visualDensity: VisualDensity.compact,
                tooltip: s.t('sp_goal_alerts'),
                onPressed: () {
                  HapticFeedback.selectionClick();
                  GoalAlerts.toggle(m);
                },
                icon: Icon(on ? Icons.notifications_active_rounded : Icons.notifications_none_rounded, size: 20, color: on ? RxColors.gold : RxColors.muted),
              );
            },
          ),
        ]),
      ),
    );
  }
}

class _Logo extends StatelessWidget {
  const _Logo(this.path, {this.size = 28});
  final dynamic path;
  final double size;
  @override
  Widget build(BuildContext context) {
    final u = SportsData.url('${path ?? ''}');
    if (u.isEmpty) return SizedBox(width: size, height: size);
    return Image.network(u, width: size, height: size, fit: BoxFit.contain, errorBuilder: (_, __, ___) => SizedBox(width: size, height: size));
  }
}

/// A match: the score, then events, line-ups (on the pitch), statistics, table and form.
class MatchCenter extends StatefulWidget {
  const MatchCenter({super.key, required this.m, required this.league});
  final Match m;
  final Map<String, dynamic> league;
  @override
  State<MatchCenter> createState() => _MatchCenterState();
}

class _MatchCenterState extends State<MatchCenter> {
  Map<String, dynamic>? _det;
  Map<String, dynamic>? _std;
  bool _loaded = false;
  int _tab = 0;
  Timer? _t;

  @override
  void initState() {
    super.initState();
    _load();
    if (!widget.m.isDone) _t = Timer.periodic(const Duration(seconds: 40), (_) => _load());
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final det = await SportsData.details(widget.m.id);
    final std = _std ?? await SportsData.standings(widget.m.league);
    final live = await SportsData.live();
    if (!mounted) return;
    setState(() {
      _det = det;
      _std = std;
      widget.m.liveRec = SportsData.liveOf(widget.m, live) ?? widget.m.liveRec;
      _loaded = true;
    });
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final m = widget.m;
    final det = _det;
    final lu = (det?['lu'] as Map?)?.cast<String, dynamic>();
    final ev = ((det?['ev'] ?? const []) as List).cast<Map>();
    final stats = ((det?['stats'] ?? const []) as List).cast<List>();
    final tabs = <(String, Widget Function())>[
      if (lu != null && ((lu['h'] as Map?)?['xi'] as List?)?.isNotEmpty == true) (lu['pred'] == true ? s.t('sp_lineup_pred') : s.t('sp_lineup'), () => _Lineups(m: m, lu: lu)),
      if (ev.isNotEmpty) (s.t('sp_events'), () => _Events(ev: ev)),
      if (stats.isNotEmpty) (s.t('sp_stats'), () => _Stats(stats: stats)),
      if (_std != null && ((_std!['groups'] ?? const []) as List).isNotEmpty) (s.t('sp_table'), () => StandingsTable(std: _std!, highlight: ['${m.home['id']}', '${m.away['id']}'])),
      if (det?['form'] is Map) (s.t('sp_form'), () => _Form(m: m, det: det!)),
    ];
    if (_tab >= tabs.length) _tab = 0;
    final live = m.isLive;
    final score = m.scoreH != null && (live || m.isDone) ? '${m.scoreH} - ${m.scoreA}' : _hhmm(m.time);
    return Scaffold(
      backgroundColor: RxColors.ink,
      appBar: AppBar(backgroundColor: Colors.transparent, centerTitle: true, title: Text('${widget.league['ar'] ?? ''}', style: RxText.body(15, weight: FontWeight.w800))),
      body: ListView(padding: const EdgeInsets.only(bottom: 40), children: [
        Container(
          margin: const EdgeInsets.symmetric(horizontal: RxSpace.l),
          padding: const EdgeInsets.symmetric(vertical: 20, horizontal: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(24),
            gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF1A1D24), Color(0xFF111318)]),
            border: Border.all(color: live ? fade(RxColors.flare, 0.6) : RxColors.line),
          ),
          child: Row(children: [
            Expanded(child: Column(children: [_Logo(m.home['logo'], size: 60), const SizedBox(height: 8), Text(Match.team(m.home), textAlign: TextAlign.center, style: RxText.body(14, weight: FontWeight.w800))])),
            Column(children: [
              Directionality(textDirection: TextDirection.ltr, child: Text(score, style: RxText.score(34, color: live ? RxColors.flare : RxColors.bone))),
              const SizedBox(height: 4),
              if (live)
                Row(children: [const LiveDot(size: 6), const SizedBox(width: 5), Text(m.halftime ? s.t('sp_ht') : (m.clock.isEmpty ? s.t('live_now') : m.clock), style: RxText.body(12.5, color: RxColors.flare, weight: FontWeight.w800))])
              else
                Text(m.isDone ? s.t('sp_ft') : '${m.time.day}/${m.time.month}', style: RxText.body(12.5, color: RxColors.muted)),
              if (m.venue.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(m.venue, style: RxText.body(11, color: RxColors.muted))),
            ]),
            Expanded(child: Column(children: [_Logo(m.away['logo'], size: 60), const SizedBox(height: 8), Text(Match.team(m.away), textAlign: TextAlign.center, style: RxText.body(14, weight: FontWeight.w800))])),
          ]),
        ),
        const SizedBox(height: RxSpace.m),
        if (!_loaded)
          const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2)))
        else if (tabs.isEmpty)
          Padding(padding: const EdgeInsets.all(30), child: Center(child: Text(s.t('sp_details_later'), textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted))))
        else ...[
          SizedBox(
            height: 40,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
              itemCount: tabs.length,
              separatorBuilder: (_, __) => const SizedBox(width: 6),
              itemBuilder: (_, i) => GestureDetector(
                onTap: () => setState(() => _tab = i),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(borderRadius: BorderRadius.circular(20), color: i == _tab ? RxColors.flare : RxColors.surface),
                  child: Text(tabs[i].$1, style: RxText.body(13, weight: FontWeight.w800, color: i == _tab ? Colors.white : RxColors.bone)),
                ),
              ),
            ),
          ),
          const SizedBox(height: RxSpace.m),
          Padding(padding: const EdgeInsets.symmetric(horizontal: RxSpace.l), child: tabs[_tab].$2()),
        ],
      ]),
    );
  }
}

/// Both line-ups on a pitch, by formation (goalkeeper at the back, then each line), then the
/// substitutes.
class _Lineups extends StatelessWidget {
  const _Lineups({required this.m, required this.lu});
  final Match m;
  final Map<String, dynamic> lu;

  static List<List<Map<String, dynamic>>> _lines(Map<String, dynamic> side) {
    final xi = ((side['xi'] ?? const []) as List).cast<Map>().map((p) => p.cast<String, dynamic>()).toList()
      ..sort((a, b) => ((a['at'] ?? 99) as num).compareTo((b['at'] ?? 99) as num));
    final f = '${side['f'] ?? ''}'.split('-').map((x) => int.tryParse(x.trim()) ?? 0).where((x) => x > 0).toList();
    if (xi.isEmpty) return [];
    if (f.isEmpty || f.fold<int>(0, (a, b) => a + b) != xi.length - 1) {
      // no usable formation: group by position letter
      List<Map<String, dynamic>> by(bool Function(String) t) => xi.where((p) => t('${p['pos'] ?? ''}'.toUpperCase())).toList();
      final g = by((p) => p == 'G' || p == 'GK');
      final d = by((p) => p.contains('B') || p == 'D' || p.startsWith('CD'));
      final mid = by((p) => p.contains('M') && !p.contains('B'));
      final used = {...g, ...d, ...mid};
      final fw = xi.where((p) => !used.contains(p)).toList();
      return [g, d, mid, fw].where((l) => l.isNotEmpty).toList();
    }
    final out = <List<Map<String, dynamic>>>[
      [xi.first],
    ];
    var i = 1;
    for (final n in f) {
      out.add(xi.sublist(i, i + n));
      i += n;
    }
    return out;
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final h = ((lu['h'] ?? const {}) as Map).cast<String, dynamic>();
    final a = ((lu['a'] ?? const {}) as Map).cast<String, dynamic>();
    final hl = _lines(h);
    final al = _lines(a);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (lu['pred'] == true) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(s.t('sp_pred_note'), style: RxText.body(12, color: RxColors.muted))),
      ClipRRect(
        borderRadius: BorderRadius.circular(20),
        child: AspectRatio(
          aspectRatio: 0.62,
          child: Container(
            decoration: const BoxDecoration(
              gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF1E7A3C), Color(0xFF17652F), Color(0xFF1E7A3C)]),
            ),
            child: CustomPaint(
              painter: _PitchPainter(),
              child: Column(children: [
                _TeamBar(team: m.away, f: '${a['f'] ?? ''}'),
                Expanded(child: _Half(lines: al, top: true)),
                Expanded(child: _Half(lines: hl, top: false)),
                _TeamBar(team: m.home, f: '${h['f'] ?? ''}'),
              ]),
            ),
          ),
        ),
      ),
      const SizedBox(height: RxSpace.l),
      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(child: _Subs(title: Match.team(m.home), list: ((h['subs'] ?? const []) as List).cast<Map>())),
        const SizedBox(width: 10),
        Expanded(child: _Subs(title: Match.team(m.away), list: ((a['subs'] ?? const []) as List).cast<Map>())),
      ]),
    ]);
  }
}

class _TeamBar extends StatelessWidget {
  const _TeamBar({required this.team, required this.f});
  final Map<String, dynamic> team;
  final String f;
  @override
  Widget build(BuildContext context) {
    return Container(
      color: const Color(0x33000000),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      child: Row(children: [
        _Logo(team['logo'], size: 20),
        const SizedBox(width: 6),
        Expanded(child: Text(Match.team(team), style: RxText.body(12.5, color: Colors.white, weight: FontWeight.w800))),
        Directionality(textDirection: TextDirection.ltr, child: Text(f, style: RxText.mono(12, color: Colors.white70))),
      ]),
    );
  }
}

class _Half extends StatelessWidget {
  const _Half({required this.lines, required this.top});
  final List<List<Map<String, dynamic>>> lines;
  final bool top;
  @override
  Widget build(BuildContext context) {
    // the away side plays downwards (goalkeeper at the top), the home side upwards
    final rows = top ? lines : lines.reversed.toList();
    return Column(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
      for (final r in rows)
        Directionality(
          textDirection: TextDirection.ltr,
          child: Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [for (final p in r) _Player(p: p)]),
        ),
    ]);
  }
}

class _Player extends StatelessWidget {
  const _Player({required this.p});
  final Map<String, dynamic> p;
  @override
  Widget build(BuildContext context) {
    final name = '${p['sn'] ?? p['n'] ?? ''}';
    final short = name.split(RegExp(r'\s+')).last;
    final pid = p['pid'];
    return SizedBox(
      width: 58,
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Stack(clipBehavior: Clip.none, children: [
          Container(
            width: 34,
            height: 34,
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white, border: Border.all(color: Colors.white, width: 1.5)),
            child: pid != null
                ? Image.network('${SportsData.cdn}/p/$pid.webp', fit: BoxFit.cover, errorBuilder: (_, __, ___) => _No(p['no']))
                : _No(p['no']),
          ),
          if (p['out'] == true) const Positioned(right: -4, top: -4, child: Icon(Icons.arrow_downward_rounded, size: 13, color: Color(0xFFFF6B6B))),
        ]),
        const SizedBox(height: 2),
        Text(short, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 10.5, color: Colors.white, fontWeight: FontWeight.w800, shadows: [Shadow(blurRadius: 3)])),
      ]),
    );
  }
}

class _No extends StatelessWidget {
  const _No(this.no);
  final dynamic no;
  @override
  Widget build(BuildContext context) => Center(child: Text('${no ?? ''}', style: const TextStyle(fontWeight: FontWeight.w900, color: Color(0xFF17652F))));
}

class _PitchPainter extends CustomPainter {
  @override
  void paint(Canvas c, Size s) {
    final p = Paint()
      ..color = const Color(0x55FFFFFF)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.4;
    final r = Rect.fromLTWH(10, 34, s.width - 20, s.height - 68);
    c.drawRect(r, p);
    c.drawLine(Offset(r.left, r.center.dy), Offset(r.right, r.center.dy), p);
    c.drawCircle(r.center, s.width * 0.13, p);
    final bw = r.width * 0.55, bh = r.height * 0.13;
    c.drawRect(Rect.fromLTWH(r.center.dx - bw / 2, r.top, bw, bh), p);
    c.drawRect(Rect.fromLTWH(r.center.dx - bw / 2, r.bottom - bh, bw, bh), p);
  }

  @override
  bool shouldRepaint(covariant CustomPainter old) => false;
}

class _Subs extends StatelessWidget {
  const _Subs({required this.title, required this.list});
  final String title;
  final List<Map> list;
  @override
  Widget build(BuildContext context) {
    return Panel(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${context.s.t('sp_subs')} · $title', style: RxText.body(12.5, color: RxColors.muted, weight: FontWeight.w800)),
        const SizedBox(height: 6),
        for (final p in list)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Row(children: [
              SizedBox(width: 24, child: Text('${p['no'] ?? ''}', style: RxText.mono(12, color: RxColors.muted))),
              Expanded(child: Text('${p['sn'] ?? p['n'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12.5))),
              if (p['in'] == true) const Icon(Icons.arrow_upward_rounded, size: 13, color: Color(0xFF10B981)),
            ]),
          ),
      ]),
    );
  }
}

class _Events extends StatelessWidget {
  const _Events({required this.ev});
  final List<Map> ev;
  static const _icon = {'goal': '⚽', 'pen': '⚽', 'og': '⚽', 'yellow': '🟨', 'red': '🟥', 'sub': '🔁'};
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Panel(
      child: Column(children: [
        for (final e in ev)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(children: [
              Expanded(child: e['s'] == 'h' ? _line(e, s) : const SizedBox()),
              Container(
                width: 46,
                alignment: Alignment.center,
                child: Text('${e['min'] ?? ''}', style: RxText.mono(12.5, color: RxColors.muted)),
              ),
              Expanded(child: e['s'] == 'a' ? _line(e, s, end: true) : const SizedBox()),
            ]),
          ),
      ]),
    );
  }

  Widget _line(Map e, Strings s, {bool end = false}) {
    final t = '${_icon[e['t']] ?? '•'} ${e['p'] ?? ''}${e['p2'] != null ? ' ⇄ ${e['p2']}' : ''}${e['t'] == 'og' ? ' (${s.t('sp_og')})' : ''}';
    return Text(t, textAlign: end ? TextAlign.end : TextAlign.start, style: RxText.body(13, weight: e['t'] == 'goal' || e['t'] == 'pen' ? FontWeight.w800 : FontWeight.w500));
  }
}

class _Stats extends StatelessWidget {
  const _Stats({required this.stats});
  final List<List> stats;
  @override
  Widget build(BuildContext context) {
    return Panel(
      child: Column(children: [
        for (final r in stats)
          if (r.length >= 3)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 7),
              child: Column(children: [
                Row(children: [
                  Text('${r[1]}', style: RxText.mono(13)),
                  Expanded(child: Text('${r[0]}', textAlign: TextAlign.center, style: RxText.body(12.5, color: RxColors.muted))),
                  Text('${r[2]}', style: RxText.mono(13)),
                ]),
                const SizedBox(height: 4),
                Builder(builder: (_) {
                  final x = double.tryParse('${r[1]}'.replaceAll('%', '')) ?? 0, y = double.tryParse('${r[2]}'.replaceAll('%', '')) ?? 0;
                  final t = (x + y) == 0 ? 1 : x + y;
                  return Row(children: [
                    Expanded(flex: ((x / t) * 1000).round().clamp(1, 1000), child: Container(height: 5, decoration: BoxDecoration(color: RxColors.flare, borderRadius: BorderRadius.circular(3)))),
                    const SizedBox(width: 4),
                    Expanded(flex: ((y / t) * 1000).round().clamp(1, 1000), child: Container(height: 5, decoration: BoxDecoration(color: const Color(0xFF3B82F6), borderRadius: BorderRadius.circular(3)))),
                  ]);
                }),
              ]),
            ),
      ]),
    );
  }
}

class _Form extends StatelessWidget {
  const _Form({required this.m, required this.det});
  final Match m;
  final Map<String, dynamic> det;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final form = (det['form'] as Map).cast<String, dynamic>();
    Widget side(String key, Map<String, dynamic> team) {
      final l = ((form[key] ?? const []) as List).cast<Map>();
      return Panel(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(Match.team(team), style: RxText.body(14, weight: FontWeight.w800)),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [
            for (final x in l)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(8),
                  color: x['r'] == 'W' ? const Color(0x3310B981) : (x['r'] == 'L' ? const Color(0x33EF4444) : const Color(0x22FFFFFF)),
                ),
                child: Text('${x['r'] == 'W' ? s.t('sp_w') : (x['r'] == 'L' ? s.t('sp_l') : s.t('sp_d'))} ${x['s'] ?? ''}', style: RxText.body(12)),
              ),
          ]),
        ]),
      );
    }

    return Column(children: [side('h', m.home), const SizedBox(height: 10), side('a', m.away)]);
  }
}

/// A league table (one or more groups).
class StandingsTable extends StatelessWidget {
  const StandingsTable({super.key, required this.std, this.highlight = const []});
  final Map<String, dynamic> std;
  final List<String> highlight;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final groups = ((std['groups'] ?? const []) as List).cast<Map>();
    Widget cell(String t, {double w = 28, bool bold = false}) => SizedBox(width: w, child: Text(t, textAlign: TextAlign.center, style: bold ? RxText.mono(13, color: RxColors.bone) : RxText.mono(12, color: RxColors.muted)));
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final g in groups) ...[
        if (groups.length > 1) Padding(padding: const EdgeInsets.only(top: 10, bottom: 6), child: Text('${g['name'] ?? ''}', style: RxText.display(15))),
        Panel(
          padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 8),
          child: Column(children: [
            Row(children: [
              cell('#', w: 22),
              Expanded(child: Text(s.t('sp_team'), style: RxText.body(11.5, color: RxColors.muted))),
              cell(s.t('sp_p')),
              cell('+/-', w: 34),
              cell(s.t('sp_pts'), w: 34, bold: true),
            ]),
            const Divider(height: 10),
            for (final r in ((g['rows'] ?? const []) as List).cast<Map>())
              Container(
                padding: const EdgeInsets.symmetric(vertical: 5),
                color: highlight.any((id) => id.isNotEmpty && id.endsWith('${r['id']}')) ? fade(RxColors.flare, 0.12) : null,
                child: Row(children: [
                  cell('${r['r'] ?? ''}', w: 22),
                  _Logo(r['logo'], size: 18),
                  const SizedBox(width: 6),
                  Expanded(child: Text('${r['ar'] ?? r['n'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12.5, weight: FontWeight.w700))),
                  cell('${r['p'] ?? ''}'),
                  cell('${r['gd'] ?? ''}', w: 34),
                  cell('${r['pts'] ?? ''}', w: 34, bold: true),
                ]),
              ),
          ]),
        ),
      ],
    ]);
  }
}

class StandingsScreen extends StatefulWidget {
  const StandingsScreen({super.key, required this.league, required this.info});
  final dynamic league;
  final Map<String, dynamic> info;
  @override
  State<StandingsScreen> createState() => _StandingsScreenState();
}

class _StandingsScreenState extends State<StandingsScreen> {
  Map<String, dynamic>? _std;
  bool _done = false;
  @override
  void initState() {
    super.initState();
    SportsData.standings(widget.league).then((v) {
      if (mounted) {
        setState(() {
          _std = v;
          _done = true;
        });
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Scaffold(
      backgroundColor: RxColors.ink,
      appBar: AppBar(backgroundColor: Colors.transparent, centerTitle: true, title: Text('${s.t('sp_table')} · ${widget.info['ar'] ?? ''}', style: RxText.body(15, weight: FontWeight.w800))),
      body: !_done
          ? const Center(child: CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2))
          : _std == null || ((_std!['groups'] ?? const []) as List).isEmpty
              ? Center(child: Text(s.t('sp_no_table'), style: RxText.body(14, color: RxColors.muted)))
              : ListView(padding: const EdgeInsets.all(RxSpace.l), children: [StandingsTable(std: _std!)]),
    );
  }
}

/// The home page strip: matches live now or today, with a link to the full section.
class SportsStrip extends StatefulWidget {
  const SportsStrip({super.key});
  @override
  State<SportsStrip> createState() => _SportsStripState();
}

class _SportsStripState extends State<SportsStrip> {
  List<Match> _list = [];
  Map<String, dynamic> _leagues = const {};
  Timer? _t;

  @override
  void initState() {
    super.initState();
    _load();
    _t = Timer.periodic(const Duration(seconds: 60), (_) => _load());
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final d = await SportsData.matches();
      final live = await SportsData.live();
      final today = _day(DateTime.now());
      final all = ((d['matches'] ?? const []) as List).cast<Map>().map((m) => Match(m.cast<String, dynamic>())).toList();
      for (final m in all) {
        m.liveRec = SportsData.liveOf(m, live);
      }
      final pick = all.where((m) => m.isLive || _day(m.time) == today).toList()
        ..sort((a, b) => (a.isLive == b.isLive) ? a.ts.compareTo(b.ts) : (a.isLive ? -1 : 1));
      if (!mounted) return;
      setState(() {
        _list = pick.take(12).toList();
        _leagues = ((d['leagues'] ?? const {}) as Map).cast<String, dynamic>();
      });
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Padding(
      padding: const EdgeInsets.only(bottom: RxSpace.xl),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
          child: Row(children: [
            const Text('⚽', style: TextStyle(fontSize: 18)),
            const SizedBox(width: 6),
            Expanded(child: Text(s.t('sp_title'), style: RxText.display(18))),
            TextButton(
              key: const ValueKey('sports_all'),
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SportsScreen())),
              child: Text(s.t('see_all'), style: RxText.body(13, color: RxColors.flare, weight: FontWeight.w800)),
            ),
          ]),
        ),
        if (_list.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
            child: GestureDetector(
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SportsScreen())),
              child: Panel(child: Text(s.t('sp_open_section'), style: RxText.body(13.5, color: RxColors.muted))),
            ),
          )
        else
          SizedBox(
            height: 112,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
              itemCount: _list.length,
              separatorBuilder: (_, __) => const SizedBox(width: 10),
              itemBuilder: (_, i) {
                final m = _list[i];
                final lg = (_leagues['${m.league}'] as Map?)?.cast<String, dynamic>() ?? const {};
                final live = m.isLive;
                return GestureDetector(
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => MatchCenter(m: m, league: lg))),
                  child: Container(
                    width: 210,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(18),
                      color: RxColors.surface,
                      border: Border.all(color: live ? fade(RxColors.flare, 0.6) : RxColors.line),
                    ),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      Row(children: [
                        if (live) ...[const LiveDot(size: 5), const SizedBox(width: 4)],
                        Expanded(child: Text('${lg['ar'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(11, color: live ? RxColors.flare : RxColors.muted))),
                        Text(live ? (m.clock.isEmpty ? s.t('live_now') : m.clock) : _hhmm(m.time), style: RxText.mono(11, color: live ? RxColors.flare : RxColors.muted)),
                      ]),
                      const Spacer(),
                      for (final t in [(m.home, m.scoreH), (m.away, m.scoreA)])
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 2),
                          child: Row(children: [
                            _Logo(t.$1['logo'], size: 20),
                            const SizedBox(width: 6),
                            Expanded(child: Text(Match.team(t.$1), maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12.5, weight: FontWeight.w700))),
                            if (t.$2 != null && (live || m.isDone)) Text('${t.$2}', style: RxText.score(15, color: live ? RxColors.flare : RxColors.bone)),
                          ]),
                        ),
                    ]),
                  ),
                );
              },
            ),
          ),
      ]),
    );
  }
}
