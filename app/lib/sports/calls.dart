part of 'sports_screen.dart';

// Horse calls between players: "this horse arrives in the first three, at 2.00". Others take the
// opposite side, all of it or a part. Free points, and a receipt for each side.

class Calls extends ChangeNotifier {
  Calls._();
  static final instance = Calls._();

  List<HorseCall>? open;
  List<Map<String, dynamic>> slips = const [];
  int min = 10;
  bool push = false; // the server can reach closed phones

  static Map<String, dynamic> _map(dynamic m) => (m as Map).cast<String, dynamic>();

  Future<void> load(AppState app) async {
    final r = await app.rpc('calls_home');
    open = [for (final c in (r['calls'] as List? ?? const [])) HorseCall(_map(c))];
    slips = [for (final s in (r['slips'] as List? ?? const [])) _map(s)];
    min = (r['min'] as num?)?.toInt() ?? min;
    push = r['push'] == true;
    if (r['points'] != null) Points.instance.set((r['points'] as num).toInt());
    notifyListeners();
  }

  void remove(String id) {
    open?.removeWhere((c) => c.id == id);
    notifyListeners();
  }

  void clear() {
    open = null;
    slips = const [];
  }
}

class HorseCall {
  HorseCall(this.j);
  final Map<String, dynamic> j;
  int _n(String k) => (j[k] as num? ?? 0).toInt();
  String get id => '${j['id']}';
  String get name => '${j['name']}';
  String get horse => '${j['h']}';
  int get number => _n('n');
  String get kind => '${j['kind']}';
  List<int> get horses => callHorses(j);
  bool get waiting => at.isAfter(DateTime.now()); // at the start it leaves the arena
  bool get yes => j['yes'] == true;
  bool get mine => j['isMine'] == true;
  double get price => (j['price'] as num? ?? 2).toDouble();
  int get points => _n('pts');
  int get left => _n('left');
  int get cover => _n('cover');
  DateTime get at => DateTime.fromMillisecondsSinceEpoch(_n('ts') * 1000);

  /// What comes back to someone who takes [put] of it and is right (as on the server).
  int back(int put) {
    if (cover <= 0) return 0;
    final held = put == cover ? left : (put * left) ~/ cover;
    return put + held - callFee(held);
  }

  double get takerPrice => cover <= 0 ? 0 : 1 + left / cover;
}

int callFee(int profit) => (profit * .1 + 1e-6).floor();

/// "Arrives in the first three", "does not win"…
String callSays(Strings s, String kind, bool yes) => kind.startsWith('race_') ? '${s.t(yes ? 'cl_combo_yes' : 'cl_combo_no')} ${RaceBet.label(s, kind)}' : s.t('cl_${kind}_${yes ? 'yes' : 'no'}');

/// The horses a call or its receipt is about: one, those of a combined bet, or none (odd / even).
List<int> callHorses(Map<String, dynamic> j) {
  final pick = '${j['pick'] ?? ''}';
  return pick.isEmpty ? [(j['n'] as num? ?? 0).toInt()] : [for (final x in pick.split('-')) if (int.tryParse(x) != null) int.parse(x)];
}

String callName(Strings s, Map<String, dynamic> j) => '${j['h']}'.isEmpty ? s.t('rc_${j['pick']}') : '${j['h']}';

/// The jockey of one horse, or the numbers of a combined bet.
Widget _callFace(List<int> horses, double size) => horses.length == 1
    ? Jockey(horses.first, size: size)
    : SizedBox(
        width: size,
        child: horses.isEmpty ? HorseMark(size: size * .7, color: _muted) : Wrap(spacing: 4, runSpacing: 4, alignment: WrapAlignment.center, children: [for (final n in horses) _Cloth(n, size: size * .42)]),
      );

String _callError(Strings s, Object e) {
  final why = e is NakamaException ? e.message : '';
  final no = Points.instance.refused(s, why, 'race');
  if (no != null) return no;
  for (final (has, key) in const [('has started', 'rc_started'), ('not enough points', 'pd_not_enough'), ('too many', 'cl_too_many'), ('is taken', 'cl_gone'), ('left', 'cl_less'), ('yours', 'cl_yours'), ('does not run', 'rc_out')]) {
    if (why.contains(has)) return s.t(key);
  }
  return s.t('pd_failed');
}

/// A coloured side: yes in green, no in red.
class _Side extends StatelessWidget {
  const _Side(this.text, this.yes, {this.size = 14});
  final String text;
  final bool yes;
  final double size;
  @override
  Widget build(BuildContext context) {
    final c = yes ? RxColors.win : _live;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
      decoration: BoxDecoration(color: c.withAlpha(34), borderRadius: BorderRadius.circular(10)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(yes ? Icons.check_rounded : Icons.close_rounded, size: size + 4, color: c),
        const SizedBox(width: 5),
        Flexible(child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(size, color: c, weight: FontWeight.w800))),
      ]),
    );
  }
}

/// A call waiting in the arena.
class CallCard extends StatelessWidget {
  const CallCard({super.key, required this.call, required this.onChanged});
  final HorseCall call;
  final VoidCallback onChanged;

  Future<void> _take(BuildContext context, {bool all = false}) async {
    if (AppScope.read(context).isGuest) return askToSignIn(context);
    await showTakeCall(context, call, all: all);
    onChanged();
  }

  /// Refusing hides it from me only; the others still see it.
  Future<void> _refuse(BuildContext context) async {
    final s = context.s;
    final app = AppScope.read(context);
    if (app.isGuest) return askToSignIn(context);
    final bar = ScaffoldMessenger.of(context);
    try {
      await app.rpc('call_refuse', {'id': call.id});
      Calls.instance.remove(call.id);
      bar
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(
          content: Text(s.t('cl_refused')),
          action: SnackBarAction(
            label: s.t('cl_undo'),
            textColor: _blue,
            onPressed: () async {
              try {
                await app.rpc('call_refuse', {'id': call.id, 'undo': true});
                await Calls.instance.load(app);
              } catch (_) {}
            },
          ),
        ));
    } catch (e) {
      bar.showSnackBar(SnackBar(content: Text(_callError(s, e))));
    }
  }

  Future<void> _cancel(BuildContext context) async {
    final s = context.s;
    final app = AppScope.read(context);
    final bar = ScaffoldMessenger.of(context);
    try {
      await app.rpc('call_cancel', {'id': call.id});
      bar.showSnackBar(SnackBar(content: Text(s.t('cl_back_done'))));
    } catch (e) {
      bar.showSnackBar(SnackBar(content: Text(_callError(s, e))));
    }
    onChanged();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final c = call;
    final taken = c.points == 0 ? 0.0 : 1 - c.left / c.points;
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(22), border: Border.all(color: _line)),
      child: Column(children: [
        CustomPaint(
          painter: const _TrackPainter(),
          child: Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(14, 20, 40, 11),
            child: Row(children: [
              Avatar(name: c.name, size: 30, ring: Colors.transparent),
              const SizedBox(width: 9),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(c.mine ? s.t('cl_mine') : c.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(14, color: Colors.white, weight: FontWeight.w800)),
                  Text('${c.j['rname']}  ·  ${_raceDay(s, c.at)} ${_hhmm(c.at)}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(12, color: const Color(0xD9FFFFFF))),
                ]),
              ),
              _Countdown(c.at, color: _raceGold, onEnd: onChanged),
            ]),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 13, 14, 14),
          child: Column(children: [
            Row(children: [
              _callFace(c.horses, 66),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(callName(s, c.j), maxLines: 2, overflow: TextOverflow.ellipsis, style: _b(c.horses.length > 1 ? 14.5 : 17, weight: FontWeight.w800)),
                  if ('${c.j['j'] ?? ''}'.isNotEmpty) Text('${c.j['j']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(12.5, color: _muted)),
                  const SizedBox(height: 5),
                  _Side(callSays(s, c.kind, c.yes), c.yes),
                ]),
              ),
              const SizedBox(width: 10),
              Text(_rp(c.price), style: _m(27, color: _blue)),
            ]),
            const SizedBox(height: 13),
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(value: taken, minHeight: 7, backgroundColor: _tile, color: _green),
            ),
            const SizedBox(height: 7),
            Row(children: [
              Expanded(child: Text('${s.t('cl_put')} ${fmtIqd(c.points)}', style: _b(12.5, color: _muted))),
              Text('${s.t('cl_needs')} ${fmtIqd(c.cover)}', style: _b(13.5, weight: FontWeight.w800)),
            ]),
            const SizedBox(height: 12),
            if (c.mine)
              SolidButton(key: ValueKey('cl_cancel_${c.id}'), label: s.t('cl_cancel'), outlined: true, height: 46, fontSize: 15, onTap: () => _cancel(context))
            else ...[
              Row(children: [
                Expanded(flex: 3, child: SolidButton(key: ValueKey('cl_all_${c.id}'), label: '${s.t('cl_all')} ${fmtIqd(c.cover)}', color: _green, height: 46, fontSize: 15, onTap: () => _take(context, all: true))),
                if (c.cover >= 20) ...[
                  const SizedBox(width: 9),
                  Expanded(flex: 2, child: SolidButton(key: ValueKey('cl_part_${c.id}'), label: s.t('cl_part'), outlined: true, height: 46, fontSize: 15, onTap: () => _take(context))),
                ],
              ]),
              TextButton(
                key: ValueKey('cl_no_${c.id}'),
                onPressed: () => _refuse(context),
                style: TextButton.styleFrom(foregroundColor: _live, minimumSize: const Size.fromHeight(44)),
                child: Text(s.t('cl_refuse'), style: _b(14.5, color: _live, weight: FontWeight.w700)),
              ),
            ],
          ]),
        ),
      ]),
    );
  }
}

Future<void> showTakeCall(BuildContext context, HorseCall c, {bool all = false}) => showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: RxColors.surface,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(26))),
      builder: (_) => TakeCallSheet(call: c, all: all),
    );

/// Taking the opposite side: all of what is left, or a part of it.
class TakeCallSheet extends StatefulWidget {
  const TakeCallSheet({super.key, required this.call, this.all = false});
  final HorseCall call;
  final bool all;
  @override
  State<TakeCallSheet> createState() => _TakeCallSheetState();
}

class _TakeCallSheetState extends State<TakeCallSheet> {
  HorseCall get c => widget.call;
  late int _n = widget.all ? c.cover : _fit(c.cover ~/ 2);
  bool _busy = false;
  String? _error;

  /// Ten or more, and what stays for the others is ten or more too, or all of it.
  int _fit(int v) {
    if (v >= c.cover || c.cover < 20) return c.cover;
    return v.clamp(10, c.cover - 10);
  }

  void _set(int v) {
    HapticFeedback.selectionClick();
    setState(() {
      _n = _fit(v);
      _error = null;
    });
  }

  Future<void> _go() async {
    final s = context.s;
    final app = AppScope.read(context);
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await app.rpc('call_take', {'id': c.id, 'points': _n});
      if (!mounted) return;
      Points.instance.set((r['points'] as num?)?.toInt() ?? 0);
      unawaited(HapticFeedback.heavyImpact());
      final nav = Navigator.of(context);
      nav.pop();
      unawaited(nav.push(MaterialPageRoute(builder: (_) => SlipScreen(slip: (r['slip'] as Map).cast<String, dynamic>()))));
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = _callError(s, e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final step = c.cover >= 1000 ? 100 : (c.cover >= 100 ? 10 : 5);
    Widget by(IconData i, int d) => IconButton(onPressed: () => _set(_n + d), icon: Icon(i, color: _blue, size: 26));
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 18, 16, 14),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            _callFace(c.horses, 64),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(callName(s, c.j), maxLines: 2, overflow: TextOverflow.ellipsis, style: _disp(c.horses.length > 1 ? 15 : 19)),
                Text('${s.t('cl_against')} ${c.name}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(13, color: _muted)),
              ]),
            ),
            Text(_rp(c.takerPrice), style: _m(24, color: _blue)),
          ]),
          const SizedBox(height: 14),
          Row(children: [
            Text(s.t('cl_you_say'), style: _b(14.5, weight: FontWeight.w700)),
            const SizedBox(width: 9),
            Flexible(child: _Side(callSays(s, c.kind, !c.yes), !c.yes, size: 15)),
          ]),
          const SizedBox(height: 14),
          Container(
            height: 62,
            decoration: BoxDecoration(color: _tile, borderRadius: BorderRadius.circular(15)),
            child: Row(children: [by(Icons.remove_rounded, -step), Expanded(child: Text(fmtIqd(_n), key: const ValueKey('cl_n'), textAlign: TextAlign.center, style: _m(23))), by(Icons.add_rounded, step)]),
          ),
          const SizedBox(height: 10),
          Row(children: [
            for (final (i, (k, v)) in [('cl_quarter', c.cover ~/ 4), ('cl_half', c.cover ~/ 2), ('cl_whole', c.cover)].indexed) ...[
              if (i > 0) const SizedBox(width: 8),
              Expanded(child: PickChip(key: ValueKey(k), label: s.t(k), expand: true, active: _n == _fit(v), onTap: () => _set(v))),
            ],
          ]),
          const SizedBox(height: 13),
          Text(
            _error ?? s.t('cl_comes_back').replaceAll('%', fmtIqd(c.back(_n))),
            textAlign: TextAlign.center,
            style: _b(14.5, color: _error != null ? _live : _green, weight: FontWeight.w700),
          ),
          const SizedBox(height: 13),
          SolidButton(key: const ValueKey('cl_take'), label: s.t('cl_accept'), color: _green, height: 54, loading: _busy, onTap: _go),
          const SizedBox(height: 10),
          Text('${s.t('cl_fee')} ${s.t('pd_note')}', textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
        ]),
      ),
    );
  }
}

/// Putting up a call: the race, the horse, what is said of it, the price and the points.
class NewCallScreen extends StatefulWidget {
  const NewCallScreen({super.key, this.race, this.horse, this.kind = 'top3', this.pick = '', this.price});
  final Race? race;
  final int? horse;
  final String kind; // win | top2 | top3, or a combined market with its pick
  final String pick;
  final double? price; // the suggestion of the race page
  @override
  State<NewCallScreen> createState() => _NewCallScreenState();
}

class _NewCallScreenState extends State<NewCallScreen> {
  List<Race>? _races;
  late Race? _race = widget.race;
  late int? _horse = widget.horse;
  late String _kind = widget.kind;
  bool get _combo => widget.pick.isNotEmpty;
  bool _yes = true;
  late double _price = (widget.price ?? 2).clamp(1.1, 100.0).toDouble();
  int _n = 100;
  bool _busy = false, _failed = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  Future<void> _load() async {
    if (!mounted) return;
    final app = AppScope.read(context);
    if (Points.instance.points == null && !app.isGuest) unawaited(Points.instance.load(app).then((_) {}, onError: (_) {}));
    try {
      final l = (await _loadRaces(app)).where((r) => r.open).toList();
      if (mounted) {
        setState(() {
          _races = l;
          _race ??= l.firstOrNull;
          _failed = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  void _set(VoidCallback f) {
    HapticFeedback.selectionClick();
    setState(() {
      f();
      _error = null;
    });
  }

  int get _cover => (_n * (_price - 1)).round();
  List<String> get _kinds {
    final n = _race?.running ?? 0;
    return ['win', if (n >= 4) 'top2', if (n >= 5) 'top3'];
  }

  /// What is asked of the server: a choice the race does not have becomes the nearest one.
  String get _what => _combo || _kinds.contains(_kind) ? _kind : _kinds.last;
  double get _step => _price >= 20 ? 1 : (_price >= 5 ? .5 : .1);

  Future<void> _go() async {
    final s = context.s;
    final app = AppScope.read(context);
    if (app.isGuest) return askToSignIn(context);
    if (_cover < 10) return setState(() => _error = s.t('cl_low'));
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await app.rpc('call_create', {'race': _race!.id, if (_combo) 'pick': widget.pick else 'horse': _horse, 'kind': _what, 'yes': _yes, 'price': _price, 'points': _n});
      if (!mounted) return;
      Points.instance.set((r['points'] as num?)?.toInt() ?? 0);
      unawaited(HapticFeedback.heavyImpact());
      unawaited(Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => SlipScreen(slip: (r['slip'] as Map).cast<String, dynamic>(), fresh: true))));
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = _callError(s, e);
        });
      }
    }
  }

  Widget _title(String k) => Padding(padding: const EdgeInsets.only(top: 18, bottom: 9), child: Text(context.s.t(k), style: _disp(17)));

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final races = _races ?? [if (_race != null) _race!];
    final race = _race;
    final kind = _what;
    final closed = Points.instance.closed('race');
    final chosen = [for (final x in widget.pick.split('-')) if (int.tryParse(x) != null) int.parse(x)];
    final runners = [...?race?.runners.where((r) => r['out'] != true)];
    Widget step(IconData i, VoidCallback f) => IconButton(onPressed: () => _set(f), icon: Icon(i, color: _blue, size: 26));
    Widget stepper(String text, Key key, VoidCallback less, VoidCallback more) => Container(
          height: 60,
          decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(15)),
          child: Row(children: [step(Icons.remove_rounded, less), Expanded(child: Text(text, key: key, textAlign: TextAlign.center, style: _m(23))), step(Icons.add_rounded, more)]),
        );
    double fix(double v) => ((v.clamp(1.1, 100.0)) * 100).round() / 100;
    return Scaffold(
      backgroundColor: _bg,
      appBar: AppBar(backgroundColor: _bg, surfaceTintColor: Colors.transparent, title: Text(s.t('cl_new'), style: _disp(21)), actions: const [PointsPill(), SizedBox(width: 14)]),
      bottomNavigationBar: _horse == null && !_combo
          ? null
          : Container(
              decoration: BoxDecoration(color: _card, borderRadius: const BorderRadius.vertical(top: Radius.circular(20)), border: Border(top: BorderSide(color: _line))),
              child: SafeArea(
                top: false,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    Text(
                      _error ?? s.t('cl_sum').replaceAll('%1', fmtIqd(_cover)).replaceAll('%2', fmtIqd(_n + _cover - callFee(_cover))),
                      textAlign: TextAlign.center,
                      style: _b(13.5, color: _error != null ? _live : _text, weight: FontWeight.w600),
                    ),
                    const SizedBox(height: 10),
                    SolidButton(key: const ValueKey('cl_publish'), label: s.t(closed ? 'pd_closed' : 'cl_publish'), color: _green, height: 54, loading: _busy, onTap: closed ? null : _go),
                  ]),
                ),
              ),
            ),
      body: ListView(key: const ValueKey('cl_page'), padding: const EdgeInsets.fromLTRB(16, 4, 16, 30), children: [
        if (_combo) ...[
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(18)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(RaceBet.label(s, kind), style: _disp(19)),
              if (race != null) Text('${race.name}  ·  ${_raceDay(s, race.at)} ${_hhmm(race.at)}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(13, color: _muted)),
              const SizedBox(height: 6),
              if (chosen.isEmpty) Text(s.t('rc_${widget.pick}'), style: _b(16, weight: FontWeight.w800)),
              for (final n in chosen)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Row(children: [_Cloth(n, size: 30), const SizedBox(width: 10), Expanded(child: Text('${race?.runner(n)?['h'] ?? n}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(15, weight: FontWeight.w700)))]),
                ),
            ]),
          ),
          ..._terms(context, kind, stepper, fix),
        ] else if (races.isEmpty)
          Padding(
            padding: const EdgeInsets.all(40),
            child: Center(
              child: _failed
                  ? TextButton(onPressed: _load, child: Text(s.t('retry')))
                  : _races == null
                      ? const CircularProgressIndicator(color: _blue, strokeWidth: 2)
                      : Text(s.t('rc_none'), textAlign: TextAlign.center, style: _b(14.5, color: _muted)),
            ),
          )
        else ...[
          _title('cl_race'),
          SizedBox(
            height: 74,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              for (final r in races)
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 9),
                  child: Tap(
                    key: ValueKey('cl_race_${r.id}'),
                    onTap: () => _set(() {
                      if (_race?.id != r.id) _horse = null;
                      _race = r;
                    }),
                    child: Container(
                      width: 176,
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                      decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(15), border: Border.all(color: race?.id == r.id ? _blue : Colors.transparent, width: 1.8)),
                      child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(r.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(14, weight: FontWeight.w800)),
                        Text('${_raceDay(s, r.at)} ${_hhmm(r.at)}  ·  ${r.track}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(12, color: _muted)),
                      ]),
                    ),
                  ),
                ),
            ]),
          ),
          _title('cl_horse'),
          LayoutBuilder(
            builder: (context, box) => Wrap(spacing: 8, runSpacing: 8, children: [
              for (final r in runners)
                Tap(
                  key: ValueKey('cl_horse_${r['n']}'),
                  onTap: () => _set(() => _horse = (r['n'] as num).toInt()),
                  child: Container(
                    width: (box.maxWidth - 8) / 2,
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(14), border: Border.all(color: _horse == r['n'] ? _blue : Colors.transparent, width: 1.8)),
                    child: Row(children: [
                      Jockey((r['n'] as num).toInt(), size: 48),
                      const SizedBox(width: 9),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text('${r['h']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(13.5, weight: FontWeight.w800)),
                          Text('${r['j'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(11.5, color: _muted)),
                        ]),
                      ),
                    ]),
                  ),
                ),
            ]),
          ),
          if (_horse != null) ..._terms(context, kind, stepper, fix),
        ],
      ]),
    );
  }

  /// The caller's side, price and points.
  List<Widget> _terms(BuildContext context, String kind, Widget Function(String, Key, VoidCallback, VoidCallback) stepper, double Function(double) fix) {
    final s = context.s;
    return [
      _title('cl_what'),
      if (!_combo) ...[
        Row(children: [
          for (final (i, k) in _kinds.indexed) ...[
            if (i > 0) const SizedBox(width: 8),
            Expanded(child: PickChip(key: ValueKey('cl_$k'), label: s.t('cl_${k}_yes'), expand: true, active: kind == k, onTap: () => _set(() => _kind = k))),
          ],
        ]),
        const SizedBox(height: 8),
      ],
      Row(children: [
        for (final (i, y) in [true, false].indexed) ...[
          if (i > 0) const SizedBox(width: 8),
          Expanded(child: PickChip(key: ValueKey('cl_yes_$y'), label: s.t(y ? 'cl_combo_yes' : 'cl_combo_no'), expand: true, active: _yes == y, onTap: () => _set(() => _yes = y))),
        ],
      ]),
      _title('cl_price'),
      stepper(_rp(_price), const ValueKey('cl_price_v'), () => _price = fix(_price - _step), () => _price = fix(_price + _step)),
      const SizedBox(height: 8),
      Row(children: [
        for (final (i, v) in [1.5, 2.0, 3.0, 5.0].indexed) ...[
          if (i > 0) const SizedBox(width: 8),
          Expanded(child: PickChip(label: _rp(v), expand: true, active: _price == v, onTap: () => _set(() => _price = v))),
        ],
      ]),
      _title('cl_points'),
      stepper(fmtIqd(_n), const ValueKey('cl_points_v'), () => _n = _n > 100 ? _n - 100 : 10, () => _n = _n < 100 ? 100 : _n + 100),
      const SizedBox(height: 8),
      Row(children: [
        for (final (i, v) in [50, 100, 500, 1000].indexed) ...[
          if (i > 0) const SizedBox(width: 8),
          Expanded(child: PickChip(label: fmtIqd(v), expand: true, active: _n == v, onTap: () => _set(() => _n = v))),
        ],
      ]),
      const SizedBox(height: 14),
      Text('${s.t('cl_rules')} ${s.t('cl_fee')} ${s.t('pd_note')}', textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
    ];
  }
}

/// The receipt of one prediction or call: its number, what was put and what came of it, then
/// the race or match below on its own card.
class SlipScreen extends StatelessWidget {
  const SlipScreen({super.key, required this.slip, this.fresh = false});
  final Map<String, dynamic> slip;
  final bool fresh;

  int _n(String k) => (slip[k] as num? ?? 0).toInt();

  /// One line of the arrival: the place, the number, the horse and its jockey; mine stands out.
  Widget _arrived(int i, Map<String, dynamic> x, bool mine) => Container(
        margin: const EdgeInsets.only(top: 5),
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
        decoration: BoxDecoration(color: mine ? _blue.withAlpha(38) : Colors.transparent, borderRadius: BorderRadius.circular(11)),
        child: Row(children: [
          SizedBox(width: 25, child: Text('${i + 1}', style: _m(15, color: i < 3 ? RxColors.gold : _muted))),
          _Cloth((x['n'] as num).toInt(), size: 27),
          const SizedBox(width: 10),
          Flexible(child: Text('${x['h']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(14.5, weight: mine ? FontWeight.w800 : FontWeight.w600))),
          const SizedBox(width: 8),
          Flexible(child: Text('${x['j'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(12.5, color: _muted))),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final call = slip['call'] != null;
    final market = '${slip['market'] ?? ''}';
    final race = call || market.startsWith('race_');
    final legs = [for (final x in (slip['legs'] as List? ?? const [])) (x as Map).cast<String, dynamic>()];
    final st = '${slip['status']}';
    final color = switch (st) { 'won' => RxColors.win, 'lost' => _live, 'back' => _muted, 'review' => RxColors.gold, _ => _blue };
    final points = _n('points'), pays = _n('pays'), asked = _n('asked');
    String when(DateTime x) => '${x.day.toString().padLeft(2, '0')}.${x.month.toString().padLeft(2, '0')}.${x.year}  ${_hhmm(x)}';
    final made = DateTime.fromMillisecondsSinceEpoch(_n('at'));
    final start = DateTime.fromMillisecondsSinceEpoch(_n('ts') * 1000);
    final id = '${slip['id']}';
    final no = call ? '${slip['no']}' : '${'${_n('at')}'.padLeft(10, '0').substring('${_n('at')}'.padLeft(10, '0').length - 10)}${id.codeUnits.fold<int>(0, (a, x) => a + x) % 10}';
    final score = '${slip['score'] ?? ''}';
    final rivals = [for (final r in (slip['rivals'] as List? ?? const [])) '$r'];

    Widget line(String k, Widget v) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(children: [
            Expanded(child: Text(s.t(k), style: _b(15.5, color: _muted, weight: FontWeight.w600))),
            const SizedBox(width: 12),
            v,
          ]),
        );
    Widget fig(String v, {Color? c}) => Text(v, style: _m(17.5, color: c ?? _text));
    final what = call
        ? callSays(s, '${slip['kind']}', slip['yes'] == true)
        : race
            ? RaceBet.label(s, market)
            : '${Market.nameOf(market, s.isAr)}: ${Points.pickLabel(market, '${slip['pick']}', s.isAr)}';
    final horses = call ? callHorses(slip) : [if (race) for (final x in '${slip['pick']}'.split('-')) if (int.tryParse(x) != null) int.parse(x)];
    final parts = score.split(' - ');
    final arr = [for (final x in (slip['arr'] as List? ?? const [])) (x as Map).cast<String, dynamic>()];

    return Scaffold(
      backgroundColor: _card,
      appBar: AppBar(
        backgroundColor: _card,
        surfaceTintColor: Colors.transparent,
        centerTitle: true,
        title: Text(s.t('sl_title'), style: _b(18, color: _muted, weight: FontWeight.w700)),
        actions: [
          IconButton(
            tooltip: s.t('sl_copy'),
            icon: Icon(Icons.copy_rounded, size: 21, color: _muted),
            onPressed: () {
              Clipboard.setData(ClipboardData(text: no));
              ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('sl_copied'))));
            },
          ),
        ],
      ),
      body: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (fresh)
          Container(
            margin: const EdgeInsets.fromLTRB(16, 2, 16, 4),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(color: _green.withAlpha(34), borderRadius: BorderRadius.circular(14)),
            child: Text(s.t('cl_published'), textAlign: TextAlign.center, style: _b(14, color: RxColors.win, weight: FontWeight.w700)),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(18, 12, 18, 14),
          child: Row(children: [
            SizedBox(
              width: 62,
              height: 60,
              child: Stack(children: [
                Container(
                  width: 56,
                  height: 56,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(color: _tile, shape: BoxShape.circle),
                  child: race ? HorseMark(size: 34, color: _muted) : Icon(Icons.sports_soccer_rounded, size: 30, color: _muted),
                ),
                PositionedDirectional(
                  end: 2,
                  bottom: 0,
                  child: Container(
                    width: 24,
                    height: 24,
                    decoration: BoxDecoration(color: color, shape: BoxShape.circle, border: Border.all(color: _card, width: 2)),
                    child: Icon(switch (st) { 'won' => Icons.check_rounded, 'lost' => Icons.close_rounded, 'back' => Icons.replay_rounded, 'wait' || 'review' => Icons.hourglass_bottom_rounded, _ => Icons.check_rounded }, size: 14, color: Colors.white),
                  ),
                ),
              ]),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(when(made), style: _b(13, color: _muted)),
                Text(s.t(call ? (slip['mine'] == true ? 'sl_call_mine' : 'sl_call_took') : (legs.isNotEmpty ? 'cp_type' : horses.length > 1 ? 'sl_combo' : 'sl_single')), style: _disp(20)),
                Directionality(textDirection: TextDirection.ltr, child: Text('No. $no', style: _m(13, color: _text))),
              ]),
            ),
          ]),
        ),
        Divider(height: 1, color: _line),
        Padding(
          padding: const EdgeInsets.fromLTRB(18, 10, 18, 14),
          child: Column(children: [
            line('sl_price', fig(legs.isNotEmpty ? MatchOdds.exact((slip['price'] as num? ?? 0).toDouble()) : _rp((slip['price'] as num? ?? 0).toDouble()))),
            if (call && slip['mine'] == true) line('sl_put', fig(fmtIqd(asked))),
            line(call && slip['mine'] == true ? 'sl_taken' : 'sl_points', fig(fmtIqd(points))),
            if (st == 'won') line('sl_got', fig(fmtIqd(pays), c: RxColors.win)) else if (st == 'back') line('sl_returned', fig(fmtIqd(call && points == 0 ? asked : points))) else if (st != 'lost' && pays > 0) line('sl_could', fig(fmtIqd(pays))),
            if (rivals.isNotEmpty) line('sl_rival', ConstrainedBox(constraints: const BoxConstraints(maxWidth: 200), child: Text(rivals.join('، '), maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(15.5, weight: FontWeight.w700)))),
            line('sl_state', Text(s.t('sl_h_$st'), style: _b(16.5, color: color, weight: FontWeight.w800))),
            if (st == 'review' || '${slip['why'] ?? ''}'.isNotEmpty) Text(s.t(st == 'review' ? 'sl_why_review' : const ['price', 'limit', 'match'].contains(slip['note']) ? 'sl_note_${slip['note']}' : 'sl_why_${slip['why']}'), style: _b(13.5, color: _muted)),
          ]),
        ),
        Expanded(
          child: Container(
            decoration: BoxDecoration(color: _bg, borderRadius: const BorderRadius.vertical(top: Radius.circular(22))),
            child: ListView(padding: const EdgeInsets.all(12), children: [
              if (legs.isNotEmpty) _SlipLegs(legs, review: st == 'review') else Container(
                decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(18)),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        race ? HorseMark(size: 32, color: _muted) : Icon(Icons.sports_soccer_rounded, size: 30, color: _muted),
                        const SizedBox(width: 11),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(race ? [s.t('rc_title'), if ('${slip['track'] ?? ''}'.isNotEmpty) '${slip['track']}', '${call ? slip['rname'] : slip['a']}'].join('. ') : s.t('football'), style: _b(13.5, color: _muted)),
                            Text(when(start), style: _b(13, color: _muted)),
                          ]),
                        ),
                      ]),
                      const SizedBox(height: 16),
                      if (race)
                        Row(children: [
                          for (final n in horses) Padding(padding: const EdgeInsetsDirectional.only(end: 7), child: horses.length > 1 ? _Cloth(n, size: 32) : Jockey(n, size: 62)),
                          const SizedBox(width: 5),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text('${slip['h']}'.isEmpty ? s.t('rc_${slip['pick']}') : '${slip['h']}', maxLines: 3, overflow: TextOverflow.ellipsis, style: _b(horses.length > 1 ? 14 : 16.5, weight: FontWeight.w800)),
                              if ('${slip['j'] ?? ''}'.isNotEmpty) Text('${slip['j']}', style: _b(13, color: _muted)),
                            ]),
                          ),
                        ])
                      else
                        Row(children: [
                          Expanded(child: Text('${slip['h']}', textAlign: TextAlign.center, style: _b(15.5, weight: FontWeight.w800))),
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 10),
                            child: Text(parts.length == 2 ? '${parts[0]} : ${parts[1]}' : '×', style: _m(22)),
                          ),
                          Expanded(child: Text('${slip['a']}', textAlign: TextAlign.center, style: _b(15.5, weight: FontWeight.w800))),
                        ]),
                      if (arr.isNotEmpty) ...[
                        const SizedBox(height: 16),
                        Text(s.t('sl_order'), style: _b(13.5, color: _muted)),
                        const SizedBox(height: 4),
                        for (final (i, x) in arr.indexed) _arrived(i, x, horses.contains((x['n'] as num).toInt())),
                      ] else if (race && score.isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.only(top: 14),
                          child: Row(children: [
                            Text(s.t('sl_order'), style: _b(13.5, color: _muted)),
                            const SizedBox(width: 10),
                            for (final x in score.split(' · ')) if (int.tryParse(x) != null) Padding(padding: const EdgeInsetsDirectional.only(end: 6), child: _Cloth(int.parse(x), size: 28)),
                          ]),
                        ),
                    ]),
                  ),
                  Divider(height: 1, color: _line),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
                    child: Column(children: [
                      Row(children: [
                        Expanded(child: Text(what, style: _b(15.5, weight: FontWeight.w800))),
                        const SizedBox(width: 10),
                        Text(_rp((slip['price'] as num? ?? 0).toDouble()), style: _m(17)),
                      ]),
                      const SizedBox(height: 6),
                      Row(children: [
                        Expanded(child: Text(s.t('sl_state'), style: _b(14.5, color: _muted))),
                        Text(s.t('sl_c_$st'), style: _b(14.5, color: color, weight: FontWeight.w800)),
                      ]),
                    ]),
                  ),
                  if (race && _n('rno') > 0) ...[
                    Divider(height: 1, color: _line),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 10, 16, 13),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(s.t('sl_more'), style: _b(14.5, color: _blue, weight: FontWeight.w600)),
                        Text('${s.t('sl_race_no')} ${_n('rno')}', style: _b(15, weight: FontWeight.w600)),
                      ]),
                    ),
                  ],
                ]),
              ),
              const SizedBox(height: 14),
              Text(s.t('pd_note'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
            ]),
          ),
        ),
      ]),
    );
  }
}

/// A horse's head, drawn for the receipts.
class HorseMark extends StatelessWidget {
  const HorseMark({super.key, required this.size, required this.color});
  final double size;
  final Color color;
  @override
  Widget build(BuildContext context) => CustomPaint(size: Size.square(size), painter: _HorsePainter(color, _card));
}

class _HorsePainter extends CustomPainter {
  const _HorsePainter(this.color, this.gap);
  final Color color, gap;
  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 48);
    final p = Paint()
      ..color = color
      ..isAntiAlias = true;
    canvas.drawPath(
      Path()
        ..moveTo(24, 4)
        ..lineTo(27, 10)
        ..cubicTo(36, 13, 41, 23, 41, 44)
        ..lineTo(18, 44)
        ..cubicTo(18, 37, 22, 34, 24, 29)
        ..cubicTo(20, 30, 17, 30, 14, 33)
        ..cubicTo(12, 36, 8, 36, 7, 32)
        ..cubicTo(6, 29, 9, 26, 11, 22)
        ..cubicTo(13, 16, 16, 12, 21, 10)
        ..close(),
      p,
    );
    // the mane and the eye
    canvas.drawPath(
      Path()
        ..moveTo(30, 15)
        ..cubicTo(35, 21, 36, 30, 35.5, 44),
      Paint()
        ..color = gap
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.8,
    );
    canvas.drawCircle(const Offset(19.5, 19), 1.7, Paint()..color = gap);
  }

  @override
  bool shouldRepaint(_HorsePainter o) => o.color != color || o.gap != gap;
}
