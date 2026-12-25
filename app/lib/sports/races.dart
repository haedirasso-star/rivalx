part of 'sports_screen.dart';

// Horse races: the runners, win and place prices in free points, and the order of arrival.

const _raceInk = Color(0xFF10261B);
const _raceGold = Color(0xFFE8C468);

/// The number cloths, a colour per number so a horse is found at a glance.
const _cloths = [Color(0xFFD7263D), Color(0xFFF4F4F4), Color(0xFF1F6FEB), Color(0xFFF2C230), Color(0xFF1E8E4E), Color(0xFF22262B), Color(0xFFF07F23), Color(0xFFE98BB4), Color(0xFF2FB6C4), Color(0xFF7A3FB5)];

class Race {
  Race(this.j);
  final Map<String, dynamic> j;
  String get id => '${j['id']}';
  String get name => '${j['name']}';
  String get track => '${j['track'] ?? ''}';
  int get places => (j['places'] as num? ?? 0).toInt();
  String get st => '${j['st']}';
  DateTime get at => DateTime.fromMillisecondsSinceEpoch((j['ts'] as num? ?? 0).toInt() * 1000);
  bool get open => st == 'open' && at.isAfter(DateTime.now());
  List<int> get order => [for (final n in (j['order'] as List? ?? const [])) (n as num).toInt()];
  List<Map<String, dynamic>> get runners => [for (final r in (j['runners'] as List? ?? const [])) (r as Map).cast<String, dynamic>()];
  Map<String, dynamic>? runner(int n) => runners.where((r) => r['n'] == n).firstOrNull;
  int get running => runners.where((r) => r['out'] != true).length;

  String about(Strings s) => [
        if (track.isNotEmpty) track,
        s.t('rc_${j['kind'] ?? 'flat'}'),
        if (dist > 0) '${fmtIqd(dist)} ${s.t('rc_m')}',
      ].join('  ·  ');

  int get dist => (j['dist'] as num? ?? 0).toInt();
  int get purse => (j['purse'] as num? ?? 0).toInt();

  /// What a player looks at before choosing: the ground, the way round, the distance, the prize.
  List<(IconData, String, String)> facts(Strings s) => [
        if ('${j['surf'] ?? ''}'.isNotEmpty) (Icons.landscape_rounded, s.t('rc_ground'), s.t('rc_s_${j['surf']}')),
        (Icons.flag_rounded, s.t('rc_type'), s.t('rc_${j['kind'] ?? 'flat'}')),
        if (dist > 0) (Icons.straighten_rounded, s.t('rc_dist'), '${fmtIqd(dist)} ${s.t('rc_m')}'),
        if ('${j['rope'] ?? ''}'.isNotEmpty) (j['rope'] == 'left' ? Icons.turn_left_rounded : Icons.turn_right_rounded, s.t('rc_turn'), s.t('rc_${j['rope']}')),
        if (purse > 0) (Icons.emoji_events_rounded, s.t('rc_purse'), '${fmtIqd(purse)} €'),
        (Icons.format_list_numbered_rounded, s.t('rc_count'), '$running'),
      ];
}

Future<List<Race>> _loadRaces(AppState app) async => [for (final r in ((await app.rpc('races_home'))['races'] as List? ?? const [])) Race((r as Map).cast<String, dynamic>())];

String _raceDay(Strings s, DateTime x) {
  final d = _day(x).difference(_day(DateTime.now())).inDays;
  return d == 0 ? s.t('sp_today') : (d == 1 ? s.t('sp_tomorrow') : (d == -1 ? s.t('sp_yesterday') : '${x.day}/${x.month}'));
}

String _rp(double v) => v >= 20 ? v.toStringAsFixed(1) : v.toStringAsFixed(2);

/// The last results of a horse, newest first: green for a win, gold for the next two places.
class _FormRow extends StatelessWidget {
  const _FormRow(this.form);
  final String form;
  @override
  Widget build(BuildContext context) {
    final marks = [for (final m in RegExp(r'(\d+|[A-Z])[a-z]').allMatches(form.replaceAll(RegExp(r'\(\d+\)'), ' ')).take(5)) m.group(1)!];
    return Row(mainAxisSize: MainAxisSize.min, children: [
      for (final m in marks)
        Container(
          width: 19,
          height: 19,
          margin: const EdgeInsetsDirectional.only(end: 3),
          alignment: Alignment.center,
          decoration: BoxDecoration(color: m == '1' ? const Color(0xFF1E8E4E) : (m == '2' || m == '3' ? const Color(0xFFB98A1E) : _tile), borderRadius: BorderRadius.circular(5)),
          child: Text(int.tryParse(m) == null ? '×' : (m == '0' || m.length > 1 ? '+' : m), style: _m(11, color: m == '1' || m == '2' || m == '3' ? Colors.white : _muted)),
        ),
    ]);
  }
}

/// How to play, in three steps.
class _HowTo extends StatelessWidget {
  const _HowTo();
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Container(
      margin: const EdgeInsets.only(top: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(18)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(s.t('rc_howto'), style: _disp(17)),
        for (var i = 1; i <= 4; i++)
          Padding(
            padding: const EdgeInsets.only(top: 9),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SizedBox(width: 24, child: Text('$i', style: _m(15, color: _blue))),
              Expanded(child: Text(s.t('rc_step$i'), style: _b(14))),
            ]),
          ),
      ]),
    );
  }
}

class _Cloth extends StatelessWidget {
  const _Cloth(this.n, {this.size = 38});
  final int n;
  final double size;
  @override
  Widget build(BuildContext context) {
    final c = _cloths[(n - 1) % _cloths.length];
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: c, borderRadius: BorderRadius.circular(size * .26), border: Border.all(color: const Color(0x33888888))),
      child: Text('$n', style: _m(size * .45, color: c.computeLuminance() > .45 ? const Color(0xFF15181B) : Colors.white)),
    );
  }
}

/// The track: the turf, its rails and the finishing line.
class _TrackPainter extends CustomPainter {
  const _TrackPainter();
  @override
  void paint(Canvas canvas, Size size) {
    final r = Offset.zero & size;
    canvas.drawRect(r, Paint()..shader = const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFF1B5A3A), _raceInk]).createShader(r));
    final band = Paint()..color = const Color(0x12FFFFFF);
    for (var x = -size.height; x < size.width; x += 56) {
      canvas.drawPath(Path()..addPolygon([Offset(x, size.height), Offset(x + 28, size.height), Offset(x + 28 + size.height * .6, 0), Offset(x + size.height * .6, 0)], true), band);
    }
    final rail = Paint()
      ..color = const Color(0x80FFFFFF)
      ..strokeWidth = 2;
    canvas.drawLine(const Offset(0, 9), Offset(size.width, 9), rail);
    for (var x = 14.0; x < size.width; x += 44) {
      canvas.drawLine(Offset(x, 9), Offset(x, 17), rail);
    }
    const q = 7.0;
    for (var i = 0; i * q < size.height; i++) {
      for (var k = 0; k < 2; k++) {
        canvas.drawRect(Rect.fromLTWH(18 + k * q, i * q, q, q), Paint()..color = (i + k).isEven ? const Color(0xD9FFFFFF) : const Color(0xD9111111));
      }
    }
  }

  @override
  bool shouldRepaint(_TrackPainter o) => false;
}

/// The way in, at the top of the football page: the next race and its clock.
class RacesEntry extends StatefulWidget {
  const RacesEntry({super.key});
  @override
  State<RacesEntry> createState() => _RacesEntryState();
}

class _RacesEntryState extends State<RacesEntry> {
  List<Race> _list = const [];

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  Future<void> _load() async {
    if (!mounted) return;
    try {
      final l = await _loadRaces(AppScope.read(context));
      if (mounted) setState(() => _list = l);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final next = _list.where((r) => r.open).firstOrNull;
    return Padding(
      padding: const EdgeInsets.fromLTRB(RxSpace.l, 0, RxSpace.l, RxSpace.m),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(18),
        child: Material(
          color: _raceInk,
          child: InkWell(
            key: const ValueKey('races_entry'),
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const RacesScreen())).then((_) => _load()),
            child: CustomPaint(
              painter: const _TrackPainter(),
              child: Padding(
                padding: const EdgeInsetsDirectional.fromSTEB(16, 22, 46, 14),
                child: Row(children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(s.t('rc_title'), style: _disp(19, color: Colors.white)),
                      Text(next == null ? s.t('rc_free') : '${next.name}  ·  ${next.track}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(13, color: const Color(0xD9FFFFFF))),
                    ]),
                  ),
                  if (next != null) _Countdown(next.at, color: _raceGold),
                  const Icon(Icons.chevron_right_rounded, color: Colors.white),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class RacesScreen extends StatefulWidget {
  const RacesScreen({super.key});
  @override
  State<RacesScreen> createState() => _RacesScreenState();
}

class _RacesScreenState extends State<RacesScreen> {
  List<Race>? _list;
  bool _failed = false;
  DateTime? _pick;
  Timer? _t;

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
    _t = Timer.periodic(const Duration(seconds: 45), (_) => _load());
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    if (!mounted) return;
    try {
      final l = await _loadRaces(AppScope.read(context));
      if (mounted) {
        setState(() {
          _list = l;
          _failed = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _failed = _list == null);
    }
  }

  Widget _card(BuildContext context, Race r) {
    final s = context.s;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: RxColors.surface,
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          borderRadius: BorderRadius.circular(18),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => RaceScreen(race: r))).then((_) => _load()),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(r.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(16, weight: FontWeight.w800)),
                  const SizedBox(height: 2),
                  Text(r.about(s), maxLines: 2, overflow: TextOverflow.ellipsis, style: _b(12.5, color: _muted)),
                  if (r.st == 'done') ...[
                    const SizedBox(height: 8),
                    Row(children: [for (final n in r.order.take(3)) Padding(padding: const EdgeInsetsDirectional.only(end: 6), child: _Cloth(n, size: 28))]),
                  ],
                ]),
              ),
              const SizedBox(width: 10),
              Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                Text('${_raceDay(s, r.at)} ${_hhmm(r.at)}', style: _b(13, weight: FontWeight.w700)),
                const SizedBox(height: 4),
                r.open
                    ? _Countdown(r.at)
                    : Text(s.t(r.st == 'done' ? 'rc_done' : (r.st == 'void' ? 'rc_void' : 'rc_running')), style: _b(12.5, color: r.st == 'open' ? _live : _muted, weight: FontWeight.w700)),
              ]),
            ]),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final list = _list;
    final days = {for (final r in list ?? const <Race>[]) _day(r.at)}.toList()..sort();
    final today = _day(DateTime.now());
    final next = list?.where((r) => r.open).firstOrNull;
    final day = _pick != null && days.contains(_pick) ? _pick! : (next != null ? _day(next.at) : (days.isEmpty ? today : days.last));
    final shown = [...?list?.where((r) => _day(r.at) == day)];
    final coming = shown.where((r) => r.st == 'open').toList();
    final past = shown.where((r) => r.st != 'open').toList();
    return Scaffold(
      backgroundColor: _bg,
      appBar: AppBar(backgroundColor: _bg, surfaceTintColor: Colors.transparent, title: Text(s.t('rc_title'), style: _disp(21)), actions: const [PointsPill(), SizedBox(width: 14)]),
      body: RefreshIndicator(
        color: _blue,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
          if (list == null)
            Padding(
              padding: const EdgeInsets.all(40),
              child: Center(
                child: _failed
                    ? TextButton(onPressed: _load, child: Text(s.t('retry')))
                    : const CircularProgressIndicator(color: _blue, strokeWidth: 2),
              ),
            )
          else ...[
            if (days.length > 1)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Wrap(spacing: 8, children: [for (final d in days) PickChip(label: _raceDay(s, d), active: d == day, onTap: () => setState(() => _pick = d))]),
              )
            else if (days.isNotEmpty)
              Padding(padding: const EdgeInsets.fromLTRB(2, 0, 2, 10), child: Text(s.t('rc_races_of').replaceAll('%', _raceDay(s, day)), style: _disp(17))),
            if (shown.isEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 34), child: Text(s.t('rc_none'), textAlign: TextAlign.center, style: _b(14.5, color: _muted))),
            for (final r in coming) _card(context, r),
            if (past.isNotEmpty) ...[
              Padding(padding: const EdgeInsets.fromLTRB(2, 12, 2, 8), child: Text(s.t('rc_results'), style: _disp(17))),
              for (final r in past) _card(context, r),
            ],
          ],
          const _HowTo(),
          const SizedBox(height: 10),
          Text(s.t('pd_note'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
        ]),
      ),
    );
  }
}

/// One race: every runner with its two prices, or the order of arrival.
class RaceScreen extends StatelessWidget {
  const RaceScreen({super.key, required this.race});
  final Race race;

  void _pick(BuildContext context, Map<String, dynamic> r, String market) {
    HapticFeedback.selectionClick();
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: RxColors.surface,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(26))),
      builder: (_) => RaceSheet(race: race, runner: r, market: market),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final open = race.open;
    final order = race.order;
    final list = race.runners;
    if (order.isNotEmpty) {
      int place(Map<String, dynamic> r) => order.contains(r['n']) ? order.indexOf((r['n'] as num).toInt()) : 100 + (r['n'] as num).toInt();
      list.sort((a, b) => place(a).compareTo(place(b)));
    }
    Widget price(Map<String, dynamic> r, String market, String key) {
      final v = (r[key] as num? ?? 0).toDouble();
      return SizedBox(
        width: 62,
        height: 44,
        child: v == 0
            ? null
            : Material(
                color: open ? _tile : Colors.transparent,
                borderRadius: BorderRadius.circular(12),
                child: InkWell(
                  key: ValueKey('rc_${key}_${r['n']}'),
                  borderRadius: BorderRadius.circular(12),
                  onTap: open ? () => _pick(context, r, market) : null,
                  child: Center(child: Text(_rp(v), style: _m(15, color: open ? _blue : _muted))),
                ),
              ),
      );
    }

    return Scaffold(
      backgroundColor: _bg,
      appBar: AppBar(backgroundColor: _bg, surfaceTintColor: Colors.transparent, title: Text(race.name, style: _disp(20)), actions: const [PointsPill(), SizedBox(width: 14)]),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(18),
          child: CustomPaint(
            painter: const _TrackPainter(),
            child: Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(16, 24, 46, 16),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(race.track, style: _b(14.5, color: Colors.white, weight: FontWeight.w700)),
                    const SizedBox(height: 4),
                    Text('${_raceDay(s, race.at)}  ${_hhmm(race.at)}', style: _disp(20, color: Colors.white)),
                  ]),
                ),
                if (open)
                  _Countdown(race.at, color: _raceGold)
                else
                  Text(s.t(race.st == 'done' ? 'rc_done' : (race.st == 'void' ? 'rc_void' : 'rc_running')), style: _b(14, color: _raceGold, weight: FontWeight.w800)),
              ]),
            ),
          ),
        ),
        const SizedBox(height: 10),
        LayoutBuilder(
          builder: (context, box) => Wrap(spacing: 8, runSpacing: 8, children: [
            for (final (icon, k, v) in race.facts(s))
              Container(
                width: (box.maxWidth - 16) / 3,
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 9),
                decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(14)),
                child: Column(children: [
                  Icon(icon, size: 19, color: _raceGold),
                  const SizedBox(height: 3),
                  Text(k, maxLines: 1, style: _b(11.5, color: _muted)),
                  FittedBox(child: Text(v, maxLines: 1, style: _b(13.5, weight: FontWeight.w800))),
                ]),
              ),
          ]),
        ),
        const SizedBox(height: 16),
        Row(children: [
          Expanded(child: Text(s.t('rc_horse'), style: _b(12.5, color: _muted))),
          SizedBox(width: 62, child: Text(s.t('rc_win'), textAlign: TextAlign.center, style: _b(12.5, color: _muted, weight: FontWeight.w700))),
          const SizedBox(width: 6),
          SizedBox(width: 62, child: race.places == 0 ? null : Text('${s.t('rc_top')} ${race.places}', textAlign: TextAlign.center, style: _b(12.5, color: _muted, weight: FontWeight.w700))),
        ]),
        const SizedBox(height: 6),
        for (final r in list)
          Container(
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsetsDirectional.fromSTEB(10, 8, 8, 8),
            decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(16), border: order.isNotEmpty && order.first == r['n'] ? Border.all(color: _raceGold, width: 1.5) : null),
            child: Opacity(
              opacity: r['out'] == true ? .45 : 1,
              child: Row(children: [
                if (order.contains(r['n'])) SizedBox(width: 26, child: Text('${order.indexOf((r['n'] as num).toInt()) + 1}', style: _s(19, color: _raceGold))),
                _Cloth((r['n'] as num).toInt()),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${r['h']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(15.5, weight: FontWeight.w800)),
                    if (r['out'] == true || '${r['j'] ?? ''}'.isNotEmpty) Text(r['out'] == true ? s.t('rc_out') : '${r['j']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(12.5, color: _muted)),
                    if (r['out'] != true && '${r['f'] ?? ''}'.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: _FormRow('${r['f']}')),
                  ]),
                ),
                price(r, 'race_win', 'win'),
                const SizedBox(width: 6),
                price(r, 'race_place', 'place'),
              ]),
            ),
          ),
        const SizedBox(height: 8),
        Text(s.t('rc_form_key'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
        const SizedBox(height: 4),
        Text(s.t('rc_how'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
        const SizedBox(height: 4),
        Text(s.t('pd_note'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
      ]),
    );
  }
}

/// How many free points on this horse.
class RaceSheet extends StatefulWidget {
  const RaceSheet({super.key, required this.race, required this.runner, required this.market});
  final Race race;
  final Map<String, dynamic> runner;
  final String market;
  @override
  State<RaceSheet> createState() => _RaceSheetState();
}

class _RaceSheetState extends State<RaceSheet> {
  int _n = 100;
  bool _busy = false, _changed = false;
  String? _error;
  late double _price = (widget.runner[widget.market == 'race_win' ? 'win' : 'place'] as num).toDouble();

  Points get _pts => Points.instance;

  void _set(int v) {
    HapticFeedback.selectionClick();
    final most = _pts.points ?? 1000000;
    setState(() {
      _error = null;
      _n = v.clamp(_pts.min, most < _pts.min ? _pts.min : most);
    });
  }

  Future<void> _go() async {
    final s = context.s;
    final app = AppScope.read(context);
    if (app.isGuest) {
      Navigator.of(context).pop();
      await askToSignIn(context);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await app.rpc('race_place', {'race': widget.race.id, 'horse': widget.runner['n'], 'market': widget.market, 'points': _n, 'price': _price});
      if (!mounted) return;
      if (r['changed'] == true) {
        return setState(() {
          _busy = false;
          _changed = true;
          _price = (r['price'] as num).toDouble();
        });
      }
      _pts
        ..set((r['points'] as num?)?.toInt() ?? 0)
        ..add((r['item'] as Map).cast<String, dynamic>());
      unawaited(HapticFeedback.heavyImpact());
      final bar = ScaffoldMessenger.of(context);
      Navigator.of(context).pop();
      bar.showSnackBar(SnackBar(content: Text(s.t('pd_done'))));
    } catch (e) {
      if (!mounted) return;
      final why = e is NakamaException ? e.message : '';
      setState(() {
        _busy = false;
        _error = s.t(why.contains('has started') ? 'rc_started' : (why.contains('not enough points') ? 'pd_not_enough' : (why.contains('too many') ? 'pd_too_many' : 'pd_failed')));
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final r = widget.runner;
    Widget step(IconData i, int by) => IconButton(onPressed: () => _set(_n + by), icon: Icon(i, color: _blue, size: 26));
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 18, 16, 14),
        child: ListenableBuilder(
          listenable: _pts,
          builder: (context, _) => Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              _Cloth((r['n'] as num).toInt(), size: 46),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${r['h']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _disp(19)),
                  Text(widget.market == 'race_win' ? s.t('rc_win_long') : '${s.t('rc_place_long')} ${widget.race.places}', style: _b(13.5, color: _muted)),
                ]),
              ),
              Text(_rp(_price), key: const ValueKey('rc_price'), style: _m(24, color: _changed ? const Color(0xFFD99A2B) : _blue)),
            ]),
            const SizedBox(height: 16),
            Container(
              height: 62,
              decoration: BoxDecoration(color: _tile, borderRadius: BorderRadius.circular(15)),
              child: Row(children: [step(Icons.remove_rounded, -100), Expanded(child: Text(fmtIqd(_n), textAlign: TextAlign.center, style: _m(23))), step(Icons.add_rounded, 100)]),
            ),
            const SizedBox(height: 10),
            Row(children: [
              for (final (i, v) in [100, 500, 1000].indexed) ...[
                if (i > 0) const SizedBox(width: 8),
                Expanded(child: PickChip(label: fmtIqd(v), expand: true, active: _n == v, onTap: () => _set(v))),
              ],
            ]),
            const SizedBox(height: 12),
            Text(
              _error ?? (_changed ? s.t('pd_changed') : '${s.t('pd_could')} ${fmtIqd((_n * _price + 1e-6).floor())} ${s.t('pd_point')}'),
              textAlign: TextAlign.center,
              style: _b(14.5, color: _error != null ? _live : (_changed ? const Color(0xFFD99A2B) : _green), weight: FontWeight.w700),
            ),
            const SizedBox(height: 12),
            Material(
              color: _green,
              borderRadius: BorderRadius.circular(14),
              child: InkWell(
                key: const ValueKey('rc_go'),
                borderRadius: BorderRadius.circular(14),
                onTap: _busy ? null : _go,
                child: SizedBox(
                  height: 54,
                  child: Center(
                    child: _busy
                        ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.6, color: Colors.white))
                        : Text(s.t(_changed ? 'pd_go_new' : 'pd_go'), style: _b(17.5, color: Colors.white, weight: FontWeight.w700)),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 10),
            Text(s.t('pd_note'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
          ]),
        ),
      ),
    );
  }
}
