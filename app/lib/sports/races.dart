part of 'sports_screen.dart';

// Horse races: the runners, win and place prices in free points, and the order of arrival.

const _raceInk = Color(0xFF10261B);
const _raceGold = Color(0xFFE8C468);

/// The number cloths, a colour per number so a horse is found at a glance.
const _cloths = [
  Color(0xFFD7261E), Color(0xFFF4F4F4), Color(0xFF1450D8), Color(0xFFF7D417), Color(0xFF12853F), Color(0xFF22262B), //
  Color(0xFFF26A12), Color(0xFFF08BBE), Color(0xFF1FC3D3), Color(0xFF6A22C4), Color(0xFF7D838A), Color(0xFF93DB1F), //
  Color(0xFF7E1216), Color(0xFF0E2C78), Color(0xFF8E7B4F), Color(0xFFD62FC4), Color(0xFF7A7420), Color(0xFFF08A63), //
];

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
  List<String> get markets => [for (final m in (j['markets'] as List? ?? const [])) '$m'];
  Map<String, dynamic>? runner(int n) => runners.where((r) => r['n'] == n).firstOrNull;
  int get no => (j['no'] as num? ?? 0).toInt();
  String get px => '${j['px'] ?? ''}';

  /// "France, Vincennes"
  String place(Strings s) => [if ('${j['land'] ?? ''}'.isNotEmpty) s.t('land_${j['land']}'), if (track.isNotEmpty) track].join(s.isAr ? '، ' : ', ');

  /// The horses from the shortest price to the longest.
  List<Map<String, dynamic>> get byPrice => [...runners.where((r) => r['out'] != true)]..sort((a, b) {
      final d = (a['win'] as num? ?? 0).compareTo(b['win'] as num? ?? 0);
      return d != 0 ? d : (a['n'] as num).compareTo(b['n'] as num);
    });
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

Future<List<Race>> _loadRaces(AppState app) async {
  final d = await app.rpc('races_home');
  Points.instance.setOpen('race', d['open'] != false);
  return [for (final r in (d['races'] as List? ?? const [])) Race((r as Map).cast<String, dynamic>())];
}

String _raceDay(Strings s, DateTime x) {
  final d = _day(x).difference(_day(DateTime.now())).inDays;
  return d == 0 ? s.t('sp_today') : (d == 1 ? s.t('sp_tomorrow') : (d == -1 ? s.t('sp_yesterday') : '${x.day}/${x.month}'));
}

String _rp(double v) => v >= 100 ? v.toStringAsFixed(0) : (v >= 20 ? v.toStringAsFixed(1) : v.toStringAsFixed(2));

/// The racecourse bets: how many horses to choose and whether their order counts.
class RaceBet {
  const RaceBet(this.id, this.horses, {this.order = false});
  final String id;
  final int horses;
  final bool order;
  static const all = [
    RaceBet('race_exacta', 2, order: true),
    RaceBet('race_quinella', 2),
    RaceBet('race_couplace', 2),
    RaceBet('race_2of4', 2),
    RaceBet('race_tierce', 3, order: true),
    RaceBet('race_trio', 3),
    RaceBet('race_superfecta', 4, order: true),
    RaceBet('race_quarte', 4),
    RaceBet('race_quinte', 5),
    RaceBet('race_duel', 2, order: true),
    RaceBet('race_parity', 0),
  ];

  /// What a prediction says, for its row and its window.
  static String label(Strings s, String market) => market.startsWith('race_place') || market.startsWith('race_top')
      ? '${s.t('rc_place_long')} ${market.replaceAll(RegExp('race_(place|top)'), '')}'
      : (market == 'race_win' ? s.t('rc_win_long') : s.t('rc_b_${market.replaceAll('race_', '')}'));
}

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

/// The jockey in the horse's colours (drawn in Canva), the number on the chest.
class Jockey extends StatelessWidget {
  const Jockey(this.n, {super.key, this.size = 62});
  final int n;
  final double size;
  @override
  Widget build(BuildContext context) {
    final i = (n - 1) % _cloths.length;
    return Semantics(
      label: '$n',
      child: Container(
        width: size,
        height: size * 1.06,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(color: Color.alphaBlend(_cloths[i].withAlpha(RxColors.dark ? 60 : 38), RxColors.surface2), borderRadius: BorderRadius.circular(size * .24)),
        child: Stack(children: [
          Positioned(left: size * .02, right: size * .02, bottom: 0, child: Image.asset('assets/jockeys/${i + 1}.webp', fit: BoxFit.fitWidth, filterQuality: FilterQuality.medium)),
          Positioned(
            left: 0,
            right: 0,
            bottom: size * .05,
            child: Center(
              child: Container(
                constraints: BoxConstraints(minWidth: size * .33),
                height: size * .31,
                padding: EdgeInsets.symmetric(horizontal: size * .06),
                decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(size * .08), border: Border.all(color: const Color(0xFF15181B), width: size * .018)),
                child: Center(widthFactor: 1, child: Text('$n', style: _m(size * .25, color: const Color(0xFF15181B), weight: FontWeight.w900).copyWith(height: 1.05))),
              ),
            ),
          ),
        ]),
      ),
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

/// The home page's card for a race that starts within ten minutes: which race, how long is
/// left and its three favourites. Nothing shows the rest of the time.
class RacesSoon extends StatefulWidget {
  const RacesSoon({super.key});
  @override
  State<RacesSoon> createState() => _RacesSoonState();
}

class _RacesSoonState extends State<RacesSoon> {
  List<Race> _list = const [];
  Timer? _t;
  int _n = 0;

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
    // looks at the clock often and at the server once a minute (prices, horses taken out)
    _t = Timer.periodic(const Duration(seconds: 5), (_) {
      if (++_n % 12 == 0) {
        _load();
      } else if (mounted) {
        setState(() {});
      }
    });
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
      if (mounted) setState(() => _list = l);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final till = DateTime.now().add(const Duration(minutes: 10));
    final soon = [..._list.where((r) => r.open && r.at.isBefore(till))]..sort((a, b) => a.at.compareTo(b.at));
    return Column(children: [
      for (final r in soon.take(3))
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
          child: Material(
            color: RxColors.surface,
            borderRadius: BorderRadius.circular(22),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              key: ValueKey('race_soon_${r.id}'),
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => RaceScreen(race: r))).then((_) => _load()),
              child: Column(children: [
                CustomPaint(
                  painter: const _TrackPainter(),
                  child: Padding(
                    padding: const EdgeInsetsDirectional.fromSTEB(16, 23, 46, 14),
                    child: Row(children: [
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(s.t('rc_of_${r.j['land']}'), maxLines: 1, overflow: TextOverflow.ellipsis, style: _disp(20, color: Colors.white)),
                          Text([s.t('rc_soon'), if (r.no > 0) '${s.t('rc_race_no')} ${r.no}'].join('  ·  '), maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(14.5, color: Colors.white, weight: FontWeight.w700)),
                        ]),
                      ),
                      const SizedBox(width: 10),
                      _Countdown(r.at, color: _raceGold),
                    ]),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Text('${r.track}  ·  ${r.name}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(14, color: _muted, weight: FontWeight.w600)),
                    const SizedBox(height: 10),
                    Row(children: [
                      for (final (i, h) in r.byPrice.take(3).indexed) ...[
                        if (i > 0) const SizedBox(width: 7),
                        Expanded(
                          child: Column(children: [
                            Jockey((h['n'] as num).toInt(), size: 66),
                            const SizedBox(height: 4),
                            Text('${h['h']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(12.5, weight: FontWeight.w700)),
                            Text(_rp((h['win'] as num? ?? 0).toDouble()), style: _m(16, color: _blue)),
                          ]),
                        ),
                      ],
                    ]),
                    const SizedBox(height: 11),
                    Container(
                      height: 46,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(color: _green, borderRadius: BorderRadius.circular(14)),
                      child: Text(s.t('rc_enter'), style: _b(15.5, color: Colors.white, weight: FontWeight.w800)),
                    ),
                  ]),
                ),
              ]),
            ),
          ),
        ),
    ]);
  }
}

/// Horse racing: the channel's screen, then the day's races by course.
class RacesBody extends StatefulWidget {
  const RacesBody({super.key});
  @override
  State<RacesBody> createState() => _RacesBodyState();
}

class _RacesBodyState extends State<RacesBody> {
  List<Race>? _list;
  bool _failed = false;
  DateTime? _pick;
  String _track = '';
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
    final best = r.open || r.st == 'open' ? r.byPrice.take(3).toList() : const <Map<String, dynamic>>[];
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: RxColors.surface,
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          borderRadius: BorderRadius.circular(18),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => RaceScreen(race: r))).then((_) => _load()),
          child: Padding(
            padding: const EdgeInsets.all(13),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                if (r.no > 0)
                  Container(
                    width: 44,
                    height: 44,
                    margin: const EdgeInsetsDirectional.only(end: 11),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(color: const Color(0xFF1B5A3A), borderRadius: BorderRadius.circular(13)),
                    child: Text('${r.no}', style: _m(20, color: Colors.white)),
                  ),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(r.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(16, weight: FontWeight.w800)),
                    Text([s.t('rc_${r.j['kind'] ?? 'flat'}'), if (r.dist > 0) '${fmtIqd(r.dist)} ${s.t('rc_m')}', '${r.running} ${s.t('rc_horses')}'].join('  ·  '), maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(12.5, color: _muted)),
                  ]),
                ),
                const SizedBox(width: 10),
                Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  Text(_hhmm(r.at), style: _m(16)),
                  const SizedBox(height: 3),
                  r.open
                      ? _Countdown(r.at)
                      : Text(s.t(r.st == 'done' ? 'rc_done' : (r.st == 'void' ? 'rc_void' : 'rc_running')), style: _b(12.5, color: r.st == 'open' ? _live : _muted, weight: FontWeight.w700)),
                ]),
              ]),
              if (r.st == 'done') ...[
                const SizedBox(height: 10),
                Row(children: [for (final (i, n) in r.order.take(5).indexed) Padding(padding: const EdgeInsetsDirectional.only(end: 10), child: Row(children: [Text('${i + 1}', style: _m(13, color: i < 3 ? RxColors.gold : _muted)), const SizedBox(width: 4), _Cloth(n, size: 27)]))]),
              ],
              // the three the market likes most, with their price to win
              if (best.isNotEmpty) ...[
                const SizedBox(height: 11),
                Row(children: [
                  for (final (i, h) in best.indexed) ...[
                    if (i > 0) const SizedBox(width: 7),
                    Expanded(
                      child: Container(
                        padding: const EdgeInsets.all(5),
                        decoration: BoxDecoration(color: _tile, borderRadius: BorderRadius.circular(14)),
                        child: Row(children: [
                          Jockey((h['n'] as num).toInt(), size: 44),
                          const Spacer(),
                          if (!r.open) Icon(Icons.lock_rounded, size: 13, color: _muted),
                          const SizedBox(width: 3),
                          Text(_rp((h['win'] as num? ?? 0).toDouble()), style: _m(14.5, color: r.open ? _blue : _muted)),
                          const SizedBox(width: 3),
                        ]),
                      ),
                    ),
                  ],
                ]),
              ],
            ]),
          ),
        ),
      ),
    );
  }

  /// A racecourse and its races of the day, in their order.
  List<Widget> _meeting(BuildContext context, List<Race> races) => [
        Padding(
          padding: const EdgeInsets.fromLTRB(2, 10, 2, 9),
          child: Row(children: [
            HorseMark(size: 27, color: RxColors.gold),
            const SizedBox(width: 9),
            Expanded(child: Text(races.first.place(context.s), maxLines: 1, overflow: TextOverflow.ellipsis, style: _disp(18))),
            Text('${context.s.t('rc_races_n')}: ${races.length}', style: _b(13, color: _muted)),
          ]),
        ),
        for (final r in races) _card(context, r),
      ];

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final list = _list;
    final days = {for (final r in list ?? const <Race>[]) _day(r.at)}.toList()..sort();
    final today = _day(DateTime.now());
    final next = list?.where((r) => r.open).firstOrNull;
    final day = _pick != null && days.contains(_pick) ? _pick! : (next != null ? _day(next.at) : (days.isEmpty ? today : days.last));
    final ofDay = [...?list?.where((r) => _day(r.at) == day)];
    final tracks = <String, List<Race>>{};
    for (final r in ofDay) {
      (tracks[r.track] ??= []).add(r);
    }
    final track = tracks.containsKey(_track) ? _track : '';
    // the course that runs next comes first; one that is over goes last
    int turn(List<Race> l) => l.where((r) => r.open).firstOrNull?.at.millisecondsSinceEpoch ?? 1 << 52;
    final shown = [for (final e in tracks.entries) if (track.isEmpty || e.key == track) e.value]..sort((x, y) => turn(x).compareTo(turn(y)));
    return RefreshIndicator(
        color: _blue,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
          const TotvLiveCard(screen: true),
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
            if (tracks.length > 1)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Wrap(spacing: 8, runSpacing: 8, children: [
                  PickChip(label: s.t('bets_all'), active: track.isEmpty, onTap: () => setState(() => _track = '')),
                  for (final t in tracks.keys) PickChip(label: t, active: t == track, onTap: () => setState(() => _track = t)),
                ]),
              ),
            if (shown.isEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 34), child: Text(s.t('rc_none'), textAlign: TextAlign.center, style: _b(14.5, color: _muted))),
            for (final m in shown) ..._meeting(context, m),
          ],
          const _HowTo(),
          const SizedBox(height: 10),
          Text(s.t('pd_note'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
        ]),
    );
  }
}

/// One race: every runner with its two prices, the combined bets, or the order of arrival.
class RaceScreen extends StatefulWidget {
  const RaceScreen({super.key, required this.race});
  final Race race;
  @override
  State<RaceScreen> createState() => _RaceScreenState();
}

class _RaceScreenState extends State<RaceScreen> {
  RaceBet? _bet; // null: win and place, a price on every horse
  final List<int> _sel = [];
  String _side = ''; // odd | even
  double? _price;
  int _asked = 0;
  bool _failed = false;
  bool _byPrice = true;

  Race get race => widget.race;

  void _choose(RaceBet? b) {
    HapticFeedback.selectionClick();
    setState(() {
      _bet = b;
      _sel.clear();
      _side = '';
      _price = null;
      _failed = false;
    });
  }

  String get _pick => _bet?.horses == 0 ? _side : _sel.join('-');
  bool get _full => _bet != null && (_bet!.horses == 0 ? _side.isNotEmpty : _sel.length == _bet!.horses);

  void _tap(int n) {
    final b = _bet!;
    if (!_sel.contains(n) && _sel.length >= b.horses) {
      HapticFeedback.heavyImpact();
      return;
    }
    HapticFeedback.selectionClick();
    setState(() {
      if (!_sel.remove(n)) _sel.add(n);
      _price = null;
      _failed = false;
    });
    if (_full) _quote();
  }

  Future<void> _quote() async {
    final mine = ++_asked;
    try {
      final r = await AppScope.read(context).rpc('race_quote', {'race': race.id, 'market': _bet!.id, 'pick': _pick});
      if (mounted && mine == _asked && _full) setState(() => _price = (r['price'] as num).toDouble());
    } catch (_) {
      if (mounted && mine == _asked) setState(() => _failed = true);
    }
  }

  void _sheet(String market, String pick, double price) {
    HapticFeedback.selectionClick();
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: RxColors.surface,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(26))),
      builder: (_) => RaceSheet(race: race, market: market, pick: pick, price: price),
    );
  }

  Widget _bar(BuildContext context) {
    final s = context.s;
    final b = _bet!;
    return Container(
      decoration: BoxDecoration(color: RxColors.surface, borderRadius: const BorderRadius.vertical(top: Radius.circular(20)), border: Border(top: BorderSide(color: _line))),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
          child: Row(children: [
            Expanded(
              child: b.horses == 0
                  ? Text(_side.isEmpty ? s.t('rc_choose_side') : s.t('rc_$_side'), style: _b(15, weight: FontWeight.w700))
                  : Wrap(spacing: 6, runSpacing: 6, children: [
                      for (var i = 0; i < b.horses; i++)
                        i < _sel.length
                            ? _Cloth(_sel[i], size: 32)
                            : Container(
                                width: 32,
                                height: 32,
                                alignment: Alignment.center,
                                decoration: BoxDecoration(borderRadius: BorderRadius.circular(8), border: Border.all(color: _muted.withAlpha(110))),
                                child: b.order ? Text('${i + 1}', style: _m(13, color: _muted)) : null,
                              ),
                    ]),
            ),
            const SizedBox(width: 10),
            if (_full && _price == null && !_failed) const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2.2, color: _blue)),
            if (_failed) IconButton(onPressed: () {
                  setState(() => _failed = false);
                  _quote();
                }, icon: const Icon(Icons.refresh_rounded, color: _live)),
            if (_price != null) Text(_rp(_price!), key: const ValueKey('rc_combo_price'), style: _m(20, color: _blue)),
            const SizedBox(width: 12),
            Material(
              color: _price == null ? _tile : _green,
              borderRadius: BorderRadius.circular(13),
              child: InkWell(
                key: const ValueKey('rc_combo_go'),
                borderRadius: BorderRadius.circular(13),
                onTap: _price == null ? null : () => _sheet(b.id, _pick, _price!),
                child: Padding(padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 13), child: Text(s.t('pd_go'), style: _b(15.5, color: _price == null ? _muted : Colors.white, weight: FontWeight.w700))),
              ),
            ),
          ]),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final open = race.open;
    final order = race.order;
    final list = race.runners;
    final bets = open ? RaceBet.all.where((b) => race.markets.contains(b.id)).toList() : const <RaceBet>[];
    final bet = open ? _bet : null;
    if (order.isEmpty && bet == null && _byPrice) {
      final rank = [for (final r in race.byPrice) r['n']];
      int at(Map<String, dynamic> r) => rank.contains(r['n']) ? rank.indexOf(r['n']) : 100 + (r['n'] as num).toInt();
      list.sort((a, b) => at(a).compareTo(at(b)));
    }
    if (order.isNotEmpty) {
      int place(Map<String, dynamic> r) => order.contains(r['n']) ? order.indexOf((r['n'] as num).toInt()) : 100 + (r['n'] as num).toInt();
      list.sort((a, b) => place(a).compareTo(place(b)));
    }
    // under each horse: first, among the first two, among the first three
    final top = list.any((r) => (r['top3'] as num? ?? 0) > 0);
    Widget price(Map<String, dynamic> r, String market, String key, String label) {
      final v = (r[key] as num? ?? 0).toDouble();
      return Expanded(
        child: Material(
          color: open ? _tile : Colors.transparent,
          borderRadius: BorderRadius.circular(11),
          child: InkWell(
            key: ValueKey('rc_${key}_${r['n']}'),
            borderRadius: BorderRadius.circular(11),
            onTap: open ? () => _sheet(market, '${r['n']}', v) : null,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Column(children: [
                Text(label, maxLines: 1, style: _b(11.5, color: _muted, weight: FontWeight.w600)),
                Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                  if (!open) Padding(padding: const EdgeInsetsDirectional.only(end: 4), child: Icon(Icons.lock_rounded, size: 13, color: _muted)),
                  Text(_rp(v), style: _m(16, color: open ? _blue : _muted)),
                ]),
              ]),
            ),
          ),
        ),
      );
    }

    Widget prices(Map<String, dynamic> r) => Row(children: [
          price(r, 'race_win', 'win', s.t('rc_win')),
          if (top) ...[
            const SizedBox(width: 7),
            price(r, 'race_top2', 'top2', '${s.t('rc_top')} 2'),
            const SizedBox(width: 7),
            price(r, 'race_top3', 'top3', '${s.t('rc_top')} 3'),
          ] else if (race.places > 0) ...[
            const SizedBox(width: 7),
            price(r, 'race_place', 'place', '${s.t('rc_top')} ${race.places}'),
          ],
        ]);

    // the mark of a chosen horse: its place in the order, or a tick
    Widget mark(int n) {
      final i = _sel.indexOf(n);
      return Container(
        width: 34,
        height: 34,
        alignment: Alignment.center,
        decoration: BoxDecoration(shape: BoxShape.circle, color: i < 0 ? Colors.transparent : _blue, border: Border.all(color: i < 0 ? _muted.withAlpha(120) : _blue, width: 1.6)),
        child: i < 0 ? null : (bet!.order ? Text('${i + 1}', style: _m(15, color: Colors.white)) : const Icon(Icons.check_rounded, size: 20, color: Colors.white)),
      );
    }

    final best = race.byPrice.firstOrNull?['n'];
    Widget row(Map<String, dynamic> r) {
      final n = (r['n'] as num).toInt();
      final out = r['out'] == true;
      final on = bet != null && _sel.contains(n);
      final edge = on ? _blue : (order.isNotEmpty && order.first == n ? RxColors.gold : null);
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Material(
          color: RxColors.surface,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: edge == null ? BorderSide.none : BorderSide(color: edge, width: 1.5)),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            key: ValueKey('rc_horse_$n'),
            onTap: bet == null || out ? null : () => _tap(n),
            child: Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(10, 8, 8, 8),
              child: Opacity(
                opacity: out ? .45 : 1,
                child: Column(children: [Row(children: [
                  if (order.contains(n)) SizedBox(width: 26, child: Text('${order.indexOf(n) + 1}', style: _s(19, color: RxColors.gold))),
                  Jockey(n, size: 66),
                  const SizedBox(width: 11),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${r['h']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(15.5, weight: FontWeight.w800)),
                      if (out || '${r['j'] ?? ''}'.isNotEmpty) Text(out ? s.t('rc_out') : '${r['j']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(12.5, color: _muted)),
                      if (!out)
                        Padding(
                          padding: const EdgeInsets.only(top: 4),
                          child: '${r['f'] ?? ''}'.isNotEmpty ? _FormRow('${r['f']}') : Text(s.t('rc_noform'), style: _b(11.5, color: _muted)),
                        ),
                    ]),
                  ),
                  if (bet == null && !out && best == n && order.isEmpty)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                      decoration: BoxDecoration(color: RxColors.gold.withAlpha(40), borderRadius: BorderRadius.circular(9)),
                      child: Text(s.t('rc_fav'), style: _b(12, color: RxColors.gold, weight: FontWeight.w800)),
                    ),
                  if (bet != null && !out) Padding(padding: const EdgeInsets.symmetric(horizontal: 8), child: mark(n)),
                ]),
                  if (bet == null && !out && order.isEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: prices(r)),
                ]),
              ),
            ),
          ),
        ),
      );
    }

    return Scaffold(
      backgroundColor: _bg,
      appBar: AppBar(backgroundColor: _bg, surfaceTintColor: Colors.transparent, title: Text(race.no > 0 ? '${s.t('sl_race_no')} ${race.no}  ·  ${race.name}' : race.name, style: _disp(19)), actions: const [PointsPill(), SizedBox(width: 14)]),
      bottomNavigationBar: bet == null ? null : _bar(context),
      body: ListView(key: const ValueKey('rc_page'), padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
        const TotvLiveCard(screen: true),
        ClipRRect(
          borderRadius: BorderRadius.circular(18),
          child: CustomPaint(
            painter: const _TrackPainter(),
            child: Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(16, 24, 46, 16),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(race.place(s), style: _b(14.5, color: Colors.white, weight: FontWeight.w700)),
                    const SizedBox(height: 4),
                    Text('${_raceDay(s, race.at)}  ${_hhmm(race.at)}', style: _disp(20, color: Colors.white)),
                  ]),
                ),
                if (open)
                  _Countdown(race.at, color: _raceGold)
                else
                  Text(s.t(race.st == 'done' ? 'rc_done' : (race.st == 'void' ? 'rc_void' : 'rc_running')), style: _b(14, color: RxColors.gold, weight: FontWeight.w800)),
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
                  Icon(icon, size: 19, color: RxColors.gold),
                  const SizedBox(height: 3),
                  Text(k, maxLines: 1, style: _b(11.5, color: _muted)),
                  FittedBox(child: Text(v, maxLines: 1, style: _b(13.5, weight: FontWeight.w800))),
                ]),
              ),
          ]),
        ),
        if (bets.isNotEmpty) ...[
          const SizedBox(height: 16),
          Text(s.t('rc_markets'), style: _disp(17)),
          const SizedBox(height: 8),
          // one line that slides, so the horses stay close
          SizedBox(
            height: 46,
            child: ListView(scrollDirection: Axis.horizontal, clipBehavior: Clip.none, children: [
              PickChip(key: const ValueKey('rc_bet_single'), label: s.t('rc_b_single'), active: bet == null, onTap: () => _choose(null)),
              for (final b in bets)
                Padding(
                  padding: const EdgeInsetsDirectional.only(start: 8),
                  child: PickChip(key: ValueKey('rc_bet_${b.id}'), label: s.t('rc_b_${b.id.replaceAll('race_', '')}'), active: bet?.id == b.id, onTap: () => _choose(b)),
                ),
            ]),
          ),
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
            decoration: BoxDecoration(color: _blue.withAlpha(28), borderRadius: BorderRadius.circular(14)),
            child: Text(s.t('rc_h_${bet == null ? 'single' : bet.id.replaceAll('race_', '')}'), style: _b(13.5)),
          ),
        ],
        const SizedBox(height: 16),
        if (bet?.horses == 0)
          Row(children: [
            for (final (i, x) in ['odd', 'even'].indexed) ...[
              if (i > 0) const SizedBox(width: 10),
              Expanded(
                child: PickChip(
                  key: ValueKey('rc_side_$x'),
                  label: s.t('rc_$x'),
                  expand: true,
                  active: _side == x,
                  onTap: () {
                    setState(() {
                      _side = x;
                      _price = null;
                      _failed = false;
                    });
                    _quote();
                  },
                ),
              ),
            ],
          ])
        else ...[
          Row(children: [
            Expanded(child: Text(s.t('rc_horse'), style: _b(12.5, color: _muted))),
            if (bet == null) ...[
              if (order.isEmpty)
                for (final (i, p) in [true, false].indexed) ...[
                  if (i > 0) const SizedBox(width: 7),
                  SizedBox(width: 96, child: PickChip(label: s.t(p ? 'rc_by_price' : 'rc_by_number'), expand: true, active: _byPrice == p, onTap: () => setState(() => _byPrice = p))),
                ],
            ] else
              Text('${_sel.length} / ${bet.horses}', style: _m(14, color: _muted)),
          ]),
          const SizedBox(height: 6),
          for (final r in list) row(r),
        ],
        const SizedBox(height: 8),
        Text(race.px.isEmpty ? s.t('rc_form_key') : '${s.t('rc_form_key_px')} ${s.t('rc_px').replaceAll('%', race.px)}', textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
        const SizedBox(height: 4),
        Text(s.t('rc_how'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
        const SizedBox(height: 4),
        Text(s.t('pd_note'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
      ]),
    );
  }
}

/// How many free points on this choice.
class RaceSheet extends StatefulWidget {
  const RaceSheet({super.key, required this.race, required this.market, required this.pick, required this.price});
  final Race race;
  final String market, pick;
  final double price;
  @override
  State<RaceSheet> createState() => _RaceSheetState();
}

class _RaceSheetState extends State<RaceSheet> {
  int _n = 100;
  bool _busy = false, _changed = false;
  String? _error;
  late double _price = widget.price;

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
      final r = await app.rpc('race_place', {'race': widget.race.id, 'pick': widget.pick, 'market': widget.market, 'points': _n, 'price': _price});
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
        _error = _pts.refused(s, why, 'race') ?? s.t(why.contains('has started') ? 'rc_started' : (why.contains('not enough points') ? 'pd_not_enough' : (why.contains('too many') ? 'pd_too_many' : 'pd_failed')));
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final horses = [for (final n in widget.pick.split('-')) if (int.tryParse(n) != null) int.parse(n)];
    final names = horses.map((n) => '${widget.race.runner(n)?['h'] ?? n}').join(widget.market == 'race_duel' ? '  >  ' : ', ');
    Widget step(IconData i, int by) => IconButton(onPressed: () => _set(_n + by), icon: Icon(i, color: _blue, size: 26));
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 18, 16, 14),
        child: ListenableBuilder(
          listenable: _pts,
          builder: (context, _) => Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              if (horses.length == 1) ...[Jockey(horses.first, size: 64), const SizedBox(width: 12)],
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  if (horses.length > 1) Padding(padding: const EdgeInsets.only(bottom: 6), child: Wrap(spacing: 5, children: [for (final n in horses) _Cloth(n, size: 30)])),
                  Text(horses.isEmpty ? s.t('rc_${widget.pick}') : names, maxLines: 2, overflow: TextOverflow.ellipsis, style: horses.length > 1 ? _b(14.5, weight: FontWeight.w700) : _disp(19)),
                  Text(RaceBet.label(s, widget.market == 'race_place' ? 'race_place${widget.race.places}' : widget.market), style: _b(13.5, color: _muted)),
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
              color: _pts.closed('race') ? _tile : _green,
              borderRadius: BorderRadius.circular(14),
              child: InkWell(
                key: const ValueKey('rc_go'),
                borderRadius: BorderRadius.circular(14),
                onTap: _busy || _pts.closed('race') ? null : _go,
                child: SizedBox(
                  height: 54,
                  child: Center(
                    child: _busy
                        ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.6, color: Colors.white))
                        : Text(s.t(_pts.closed('race') ? 'pd_closed' : (_changed ? 'pd_go_new' : 'pd_go')), style: _b(17.5, color: _pts.closed('race') ? _muted : Colors.white, weight: FontWeight.w700)),
                  ),
                ),
              ),
            ),
            if (!_pts.closed('race') && (widget.market == 'race_win' || ((widget.market == 'race_place' || widget.market == 'race_top3') && widget.race.running >= 5))) ...[
              const SizedBox(height: 9),
              SolidButton(
                key: const ValueKey('rc_to_arena'),
                label: s.t('cl_to_arena'),
                outlined: true,
                fontSize: 15,
                onTap: () {
                  final nav = Navigator.of(context);
                  nav.pop();
                  nav.push(MaterialPageRoute(builder: (_) => NewCallScreen(race: widget.race, horse: horses.first, win: widget.market == 'race_win')));
                },
              ),
            ],
            const SizedBox(height: 10),
            Text(s.t('pd_note'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
          ]),
        ),
      ),
    );
  }
}
