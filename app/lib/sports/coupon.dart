part of 'sports_screen.dart';

/// One choice waiting in the coupon.
class CouponLeg {
  CouponLeg({required this.match, required this.ts, required this.h, required this.a, required this.hl, required this.al, required this.market, required this.pick, required this.price, this.why = ''});
  final String match, h, a, hl, al, market, pick;
  final int ts;
  double price;
  final rid = Coupon.newRid(); // placed by itself, it is sent once
  String why; // the server's reason not to take it: started | none | stale | single

  factory CouponLeg.of(Match m, Market k, Pick p, double price) => CouponLeg(match: '${m.id}', ts: m.time.millisecondsSinceEpoch ~/ 1000, h: Match.team(m.home), a: Match.team(m.away), hl: '${m.home['logo'] ?? ''}', al: '${m.away['logo'] ?? ''}', market: k.id, pick: p.en, price: price);
  factory CouponLeg.read(Map<String, dynamic> x) => CouponLeg(match: '${x['match']}', ts: (x['ts'] as num).toInt(), h: '${x['h']}', a: '${x['a']}', hl: '${x['hl'] ?? ''}', al: '${x['al'] ?? ''}', market: '${x['market']}', pick: '${x['pick']}', price: (x['price'] as num).toDouble());
  Map<String, dynamic> get json => {'match': match, 'ts': ts, 'h': h, 'a': a, 'hl': hl, 'al': al, 'market': market, 'pick': pick, 'price': price};
  Map<String, dynamic> get ask => {'match': match, 'market': market, 'pick': pick, 'price': price};
  DateTime get time => DateTime.fromMillisecondsSinceEpoch(ts * 1000);
}

/// The coupon being made: one choice for each match, kept on this phone. The server decides
/// everything again when it is sent; what is here is only what the player picked.
class Coupon extends ChangeNotifier {
  Coupon._();
  static final instance = Coupon._();

  static const single = 1.099, least = 2, most = 10; // the same numbers as the server's
  final legs = <CouponLeg>[];
  bool up = false; // a better price is taken without asking
  bool apart = false; // every match a prediction of its own, instead of all together
  String _rid = '';
  bool _read = false;

  /// Names this coupon once: sent again after a lost answer, it is still one coupon.
  String get rid => _rid.isEmpty ? _rid = newRid() : _rid;

  static String newRid() {
    final r = math.Random.secure();
    final b = List<int>.generate(16, (_) => r.nextInt(256));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
    return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
  }

  Future<void> read() async {
    if (_read) return;
    _read = true;
    try {
      final p = await SharedPreferences.getInstance();
      up = p.getBool('coupon_up') ?? false;
      apart = p.getBool('coupon_apart') ?? false;
      final now = DateTime.now().millisecondsSinceEpoch ~/ 1000;
      for (final x in jsonDecode(p.getString('coupon') ?? '[]') as List) {
        final l = CouponLeg.read((x as Map).cast<String, dynamic>());
        if (l.ts > now && of(l.match) == null) legs.add(l);
      }
      notifyListeners();
    } catch (_) {
      // nothing kept, or from an older version: an empty coupon
    }
  }

  void _changed({bool other = true}) {
    if (other) _rid = '';
    notifyListeners();
    final text = jsonEncode([for (final l in legs) l.json]);
    SharedPreferences.getInstance().then((p) => p.setString('coupon', text)).catchError((_) => false);
  }

  CouponLeg? of(Object? match) => legs.where((l) => l.match == '$match').firstOrNull;
  bool has(Object? match, String market, String pick) => legs.any((l) => l.match == '$match' && l.market == market && l.pick == pick);

  /// Cut to three digits like the server's.
  double get price => (legs.fold<double>(1, (a, l) => a * l.price) * 1000 + 1e-6).floor() / 1000;
  bool get good => apart
      ? legs.isNotEmpty && legs.every((l) => l.why.isEmpty || l.why == 'stale' || l.why == 'single')
      : legs.length >= least && legs.every((l) => l.why.isEmpty || l.why == 'stale'); // a stale price is asked for again
  /// What [n] points on it could bring, counted like the server does.
  int pays(int n) => apart ? legs.fold(0, (a, l) => a + (n * l.price + 1e-6).floor()) : (n * price + 1e-6).floor();

  void put(CouponLeg l) {
    final i = legs.indexWhere((x) => x.match == l.match);
    i < 0 ? legs.add(l) : legs[i] = l;
    _changed();
  }

  void remove(Object? match) {
    legs.removeWhere((l) => l.match == '$match');
    _changed();
  }

  void clear() {
    legs.clear();
    _changed();
  }

  void setApart(bool v) {
    apart = v;
    notifyListeners();
    SharedPreferences.getInstance().then((p) => p.setBool('coupon_apart', v)).catchError((_) => false);
  }

  void setUp(bool v) {
    up = v;
    notifyListeners();
    SharedPreferences.getInstance().then((p) => p.setBool('coupon_up', v)).catchError((_) => false);
  }

  /// The server's prices and reasons. true when a price is not the one the player saw.
  bool take(List list) {
    var moved = false;
    for (final x in list.whereType<Map>()) {
      final l = of(x['match']);
      if (l == null) continue;
      l.why = '${x['why'] ?? ''}';
      final v = (x['price'] as num?)?.toDouble() ?? 0;
      if (v > 1 && (v - l.price).abs() > 0.0001) {
        l.price = v;
        moved = true;
      }
    }
    _changed(other: false);
    return moved;
  }
}

/// Puts a choice in the coupon. The match may have one there already: then the player is asked.
/// Returns false when nothing changed.
Future<bool> addToCoupon(BuildContext context, CouponLeg l) async {
  final s = context.s, c = Coupon.instance;
  await c.read();
  if (!context.mounted) return false;
  final had = c.of(l.match);
  if (had == null && c.legs.length >= Coupon.most) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('cp_full'))));
    return false;
  }
  if (had != null) {
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: _card,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: Text(s.t('cp_have'), textAlign: TextAlign.center, style: _b(18, weight: FontWeight.w800)),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('${Market.nameOf(had.market, s.isAr)}: ${Points.pickLabel(had.market, had.pick, s.isAr)}', textAlign: TextAlign.center, style: _b(14.5, color: _muted)),
          const SizedBox(height: 4),
          Text(s.t('cp_replace_ask'), textAlign: TextAlign.center, style: _b(14.5, color: _muted)),
          const SizedBox(height: 18),
          SolidButton(key: const ValueKey('cp_replace'), label: s.t('cp_replace'), color: _blue, onTap: () => Navigator.pop(context, true)),
          TextButton(onPressed: () => Navigator.pop(context, false), child: Text(s.t('cp_keep'), style: _b(15, color: _blue, weight: FontWeight.w700))),
        ]),
      ),
    );
    if (yes != true || !context.mounted) return false;
  }
  c.put(l);
  unawaited(HapticFeedback.mediumImpact());
  final root = Navigator.of(context, rootNavigator: true).context;
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      content: Text('${s.t(had == null ? 'cp_added' : 'cp_swapped')}\n${s.t('cp_total')} ${MatchOdds.exact(c.price)}', style: _b(14, color: Colors.white, weight: FontWeight.w600)),
      action: SnackBarAction(label: s.t('cp_title'), textColor: Colors.white, onPressed: () => NavTo.go(root, NavTo.coupon)),
      backgroundColor: _blue,
      duration: const Duration(seconds: 3),
    ));
  return true;
}

/// The coupon: its matches above, the points and what they could bring below.
class CouponPage extends StatefulWidget {
  const CouponPage({super.key});
  @override
  State<CouponPage> createState() => _CouponPageState();
}

class _CouponPageState extends State<CouponPage> {
  final _amount = TextEditingController(text: '100');
  bool _busy = false, _moved = false, _open = true, _rules = false;
  String? _error;

  Points get _pts => Points.instance;
  Coupon get _c => Coupon.instance;
  int get _n => int.tryParse(_amount.text) ?? 0;

  @override
  void initState() {
    super.initState();
    Future.microtask(() async {
      await _c.read();
      await _quote();
    });
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  Future<void> _quote() async {
    if (!mounted || _busy || _c.legs.isEmpty) return;
    final app = AppScope.read(context);
    if (app.isGuest) return;
    try {
      final r = await app.rpc('coupon_quote', {'legs': [for (final l in _c.legs) l.ask]});
      if (!mounted) return;
      _pts.set((r['points'] as num?)?.toInt() ?? 0);
      _pts.setOpen('football', r['closed'] != true);
      if (_c.take(r['legs'] as List? ?? const [])) setState(() => _moved = true);
    } catch (_) {
      // asked again when it is sent
    }
  }

  void _setAmount(int v) {
    HapticFeedback.selectionClick();
    final top = _pts.points ?? 1000000;
    setState(() {
      _error = null;
      _amount.text = '${v.clamp(_pts.min, top < _pts.min ? _pts.min : top)}';
      _amount.selection = TextSelection.collapsed(offset: _amount.text.length);
    });
  }

  String _why(Strings s, Object e) {
    final why = e is NakamaException ? e.message : '';
    return _pts.refused(s, why, 'football') ??
        s.t(why.contains('has started')
            ? 'pd_started'
            : why.contains('not enough points')
                ? 'pd_not_enough'
                : why.contains('too many')
                    ? 'pd_too_many'
                    : why.contains('price is over')
                        ? 'cp_too_high'
                        : 'pd_failed');
  }

  Future<void> _go([int? quick]) async {
    final s = context.s, app = AppScope.read(context);
    if (app.isGuest) return askToSignIn(context);
    if (quick != null) _amount.text = '$quick';
    final have = _pts.points, all = _c.apart ? _n * _c.legs.length : _n;
    if (_n < _pts.min) return setState(() => _error = '${s.t('pd_least')} ${_pts.min}');
    if (have != null && all > have) return setState(() => _error = s.t('pd_not_enough'));
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _moved = false;
      _error = null;
    });
    final done = <Map<String, dynamic>>[];
    try {
      _c.apart ? await _singles(app, done) : await _together(app, done);
    } catch (e) {
      if (mounted) _error = _why(s, e);
    }
    if (!mounted) return;
    setState(() => _busy = false);
    if (done.isEmpty) {
      unawaited(HapticFeedback.mediumImpact());
      return;
    }
    unawaited(HapticFeedback.heavyImpact());
    final review = done.any((x) => x['status'] == 'review');
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t(review ? 'cp_in_review' : 'cp_done'))));
    if (done.length == 1) unawaited(Navigator.of(context).push(MaterialPageRoute(builder: (_) => SlipScreen(slip: done.first))));
  }

  void _took(Map r, List<Map<String, dynamic>> done) {
    final item = (r['item'] as Map).cast<String, dynamic>();
    _pts.set((r['points'] as num?)?.toInt() ?? 0);
    if (r['again'] != true) _pts.add(item);
    done.add(item);
  }

  Future<void> _together(AppState app, List<Map<String, dynamic>> done) async {
    final r = await app.rpc('coupon_place', {'rid': _c.rid, 'points': _n, 'accept': _c.up ? 'up' : 'ask', 'legs': [for (final l in _c.legs) l.ask]});
    if (!mounted) return;
    if (r['changed'] == true || r['refused'] == true) {
      _c.take(r['legs'] as List? ?? const []);
      _moved = r['changed'] == true;
      if (r['refused'] == true) _error = context.s.t('cp_look');
      return;
    }
    _took(r, done);
    _c.clear();
  }

  Future<void> _singles(AppState app, List<Map<String, dynamic>> done) async {
    for (final l in [..._c.legs]) {
      for (var turn = 0; turn < 2; turn++) {
        final r = await app.rpc('pred_place', {...l.ask, 'rid': l.rid, 'points': _n});
        if (!mounted) return;
        if (r['changed'] != true) {
          _took(r, done);
          _c.remove(l.match);
          break;
        }
        final v = (r['price'] as num).toDouble(), better = v > l.price;
        _c.take([{'match': l.match, 'price': v, 'why': ''}]);
        if (!better || !_c.up) {
          _moved = true;
          break;
        }
      }
    }
  }

  Widget _leg(BuildContext context, CouponLeg l) {
    final s = context.s, t = l.time;
    final bad = l.why.isNotEmpty;
    Widget side(String name, String logo, {required bool first}) {
      final text = Flexible(child: Text(name, maxLines: 2, overflow: TextOverflow.ellipsis, textAlign: first ? TextAlign.start : TextAlign.end, style: _b(14.5, weight: FontWeight.w700)));
      final pic = _Logo(logo, size: 30);
      return Expanded(child: Row(mainAxisAlignment: first ? MainAxisAlignment.start : MainAxisAlignment.end, children: first ? [pic, const SizedBox(width: 8), text] : [text, const SizedBox(width: 8), pic]));
    }

    return Container(
      key: ValueKey('cp_leg_${l.match}'),
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.fromLTRB(14, 6, 14, 12),
      decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(18), border: bad ? Border.all(color: _live, width: 1.3) : null),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Icon(Icons.sports_soccer_rounded, size: 17, color: _muted),
          const SizedBox(width: 6),
          Expanded(child: Text('${t.day}.${t.month}.${t.year}  ${_hhmm(t)}', style: _b(13, color: _muted))),
          IconButton(key: ValueKey('cp_x_${l.match}'), tooltip: s.t('cp_remove'), onPressed: _busy ? null : () => _c.remove(l.match), icon: const Icon(Icons.close_rounded, size: 23, color: _blue)),
        ]),
        Row(children: [
          side(l.h, l.hl, first: true),
          Padding(padding: const EdgeInsets.symmetric(horizontal: 10), child: Text('VS', style: _b(16, color: _muted, weight: FontWeight.w800))),
          side(l.a, l.al, first: false),
        ]),
        const SizedBox(height: 11),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 10),
          decoration: BoxDecoration(color: _tile, borderRadius: BorderRadius.circular(12)),
          child: Row(children: [
            Expanded(child: Text('${Market.nameOf(l.market, s.isAr)}: ${Points.pickLabel(l.market, l.pick, s.isAr)}', style: _b(14, weight: FontWeight.w600))),
            const SizedBox(width: 10),
            Text(MatchOdds.exact(l.price), style: _m(17)),
          ]),
        ),
        if (bad && !(_c.apart && l.why == 'single')) Padding(padding: const EdgeInsets.only(top: 8), child: Text(s.t('cp_w_${l.why}'), style: _b(13.5, color: _live, weight: FontWeight.w700))),
      ]),
    );
  }

  Widget _step(IconData icon, VoidCallback onTap, String key) => Material(
        key: ValueKey(key),
        color: _card,
        borderRadius: BorderRadius.circular(11),
        child: InkWell(borderRadius: BorderRadius.circular(11), onTap: onTap, child: SizedBox(width: 46, height: 46, child: Icon(icon, color: _blue, size: 25))),
      );

  void _settings() => showModalBottomSheet<void>(
        context: context,
        backgroundColor: _card,
        showDragHandle: true,
        builder: (context) => ListenableBuilder(
          listenable: _c,
          builder: (context, _) {
            final s = context.s;
            Widget row(bool up, String title) => ListTile(
                  key: ValueKey('cp_up_$up'),
                  onTap: () {
                    _c.setUp(up);
                    Navigator.pop(context);
                  },
                  leading: Icon(_c.up == up ? Icons.radio_button_checked_rounded : Icons.radio_button_off_rounded, color: _blue),
                  title: Text(s.t(title), style: _b(15.5, weight: FontWeight.w600)),
                );
            return SafeArea(
              child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                Padding(padding: const EdgeInsets.fromLTRB(20, 0, 20, 6), child: Text(s.t('pd_if_changes'), style: _disp(18))),
                row(false, 'cp_set_ask'),
                row(true, 'cp_set_up'),
                const SizedBox(height: 10),
              ]),
            );
          },
        ),
      );

  Widget _tabs(Strings s) {
    Widget tab(bool rules, String label) => Expanded(
          child: GestureDetector(
            key: ValueKey('cp_tab_$rules'),
            behavior: HitTestBehavior.opaque,
            onTap: () => setState(() => _rules = rules),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              alignment: Alignment.center,
              decoration: BoxDecoration(color: _rules == rules ? _blue : Colors.transparent, borderRadius: BorderRadius.circular(9)),
              child: Text(label, style: _b(14, color: _rules == rules ? Colors.white : _blue, weight: FontWeight.w600)),
            ),
          ),
        );
    return Container(height: 36, decoration: BoxDecoration(color: _blue.withAlpha(46), borderRadius: BorderRadius.circular(10)), child: Row(children: [tab(false, s.t('pd_tab')), tab(true, s.t('cp_tab_rules'))]));
  }

  Widget _goButton(Strings s) {
    final closed = _pts.closed('football'), can = _c.good && !closed && !_busy;
    return Material(
      color: can || _busy ? (_moved ? const Color(0xFFD99A2B) : _green) : _tile,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        key: const ValueKey('cp_go'),
        borderRadius: BorderRadius.circular(12),
        onTap: can ? () => _go() : null,
        child: SizedBox(
          height: 50,
          child: Center(
            child: _busy
                ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.6, color: Colors.white))
                : Text(s.t(closed ? 'pd_closed' : !_c.apart && _c.legs.length < Coupon.least ? 'cp_one_more' : _moved ? 'pd_go_new' : 'pd_go'), style: _b(17, color: can ? Colors.white : _muted, weight: FontWeight.w700)),
          ),
        ),
      ),
    );
  }

  List<Widget> _form(Strings s) {
    final have = _pts.points;
    return [
      _tabs(s),
      const SizedBox(height: 13),
      if (_rules) ...[
        for (final k in ['cp_rule_1', 'cp_rule_2', 'cp_rule_3', 'cp_rule_4']) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text('•  ${s.t(k)}', style: _b(14))),
        Text(s.t('pd_note'), style: _b(12.5, color: _muted)),
        const SizedBox(height: 13),
        _goButton(s),
      ] else ...[
        Row(children: [
          const Icon(Icons.stars_rounded, color: Color(0xFFF5B83D), size: 25),
          const SizedBox(width: 7),
          Text(have == null ? '—' : fmtIqd(have), style: _m(16.5)),
          const SizedBox(width: 5),
          Text(s.t('pd_points'), style: _b(14)),
          const Spacer(),
          Text('+${fmtIqd(_pts.daily)} ${s.t('pd_daily')}', style: _b(12.5, color: _muted)),
        ]),
        const SizedBox(height: 11),
        Container(
          height: 56,
          padding: const EdgeInsets.symmetric(horizontal: 6),
          decoration: BoxDecoration(color: _tile, borderRadius: BorderRadius.circular(13), border: _error != null ? Border.all(color: _live, width: 1.3) : null),
          child: Row(children: [
            _step(Icons.remove_rounded, () => _setAmount(_n - 100), 'cp_minus'),
            Expanded(
              child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                SizedBox(
                  height: 24,
                  child: TextField(
                    key: const ValueKey('cp_amount'),
                    controller: _amount,
                    enabled: !_busy,
                    textAlign: TextAlign.center,
                    textDirection: TextDirection.ltr,
                    keyboardType: TextInputType.number,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(7)],
                    style: _m(19).copyWith(height: 1.2),
                    cursorColor: _blue,
                    decoration: const InputDecoration(isCollapsed: true, filled: false, border: InputBorder.none, enabledBorder: InputBorder.none, focusedBorder: InputBorder.none, disabledBorder: InputBorder.none),
                    onChanged: (_) => setState(() => _error = null),
                  ),
                ),
                Text('${_pts.min} - ${have == null ? '—' : fmtIqd(have)}', textDirection: TextDirection.ltr, style: _b(11.5, color: _muted).copyWith(height: 1.2)),
              ]),
            ),
            _step(Icons.add_rounded, () => _setAmount(_n + 100), 'cp_plus'),
          ]),
        ),
        const SizedBox(height: 7),
        Center(
          child: _error != null
              ? Text(_error!, textAlign: TextAlign.center, style: _b(14, color: _live, weight: FontWeight.w700))
              : _moved
                  ? Text(s.t('pd_changed'), style: _b(14, color: const Color(0xFFD99A2B), weight: FontWeight.w700))
                  : Row(mainAxisSize: MainAxisSize.min, children: [
                      Text('${s.t('pd_could')} ', style: _b(14, color: _muted)),
                      Text(_c.good ? fmtIqd(_c.pays(_n)) : '—', key: const ValueKey('cp_pays'), style: _m(15.5, color: _green)),
                    ]),
        ),
        const SizedBox(height: 9),
        _goButton(s),
        const SizedBox(height: 13),
        Divider(height: 1, color: _line),
        const SizedBox(height: 11),
        Row(children: [
          for (final (i, v) in [100, 500, 1000].indexed) ...[
            if (i > 0) const SizedBox(width: 8),
            Expanded(
              child: Material(
                color: _c.good && !_busy ? _blue : _tile,
                borderRadius: BorderRadius.circular(10),
                child: InkWell(key: ValueKey('cp_quick_$v'), borderRadius: BorderRadius.circular(10), onTap: _c.good && !_busy ? () => _go(v) : null, child: SizedBox(height: 40, child: Center(child: Text(fmtIqd(v), style: _m(15, color: _c.good && !_busy ? Colors.white : _muted))))),
              ),
            ),
          ],
        ]),
        const SizedBox(height: 7),
        Text(s.t('cp_quick'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
      ],
    ];
  }

  /// The lower part: how many, the price and what to do when it changes stay in sight; the
  /// rest closes when the handle is pulled down.
  Widget _panel(BuildContext context) {
    final s = context.s;
    Widget info(String k, String v, {Key? key}) => Padding(
          padding: const EdgeInsets.only(top: 1),
          child: Text.rich(key: key, TextSpan(children: [TextSpan(text: '$k ', style: _b(13.5, color: _muted)), TextSpan(text: v, style: _b(14, weight: FontWeight.w800))])),
        );
    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(color: Color.alphaBlend(_blue.withAlpha(20), _card), borderRadius: const BorderRadius.vertical(top: Radius.circular(22)), boxShadow: const [BoxShadow(color: Color(0x33000000), blurRadius: 16, offset: Offset(0, -3))]),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        GestureDetector(
          key: const ValueKey('cp_handle'),
          behavior: HitTestBehavior.opaque,
          onTap: () => setState(() => _open = !_open),
          onVerticalDragEnd: (d) => setState(() => _open = (d.primaryVelocity ?? 0) == 0 ? !_open : d.primaryVelocity! < 0),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 9, 16, 13),
            child: Column(children: [
              Container(width: 40, height: 4, decoration: BoxDecoration(color: _muted.withAlpha(110), borderRadius: BorderRadius.circular(2))),
              const SizedBox(height: 9),
              Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [const Icon(Icons.confirmation_number_rounded, size: 17, color: _blue), const SizedBox(width: 6), Text('${_c.legs.length}', style: _m(15.5))]),
                    if (_c.apart) info(s.t('cp_all_points'), fmtIqd(_n * _c.legs.length)) else info(s.t('cp_total'), MatchOdds.exact(_c.price), key: const ValueKey('cp_price')),
                    info('${s.t('pd_if_changes')}:', s.t(_c.up ? 'cp_short_up' : 'cp_short_ask')),
                  ]),
                ),
                Material(
                  color: _card,
                  borderRadius: BorderRadius.circular(11),
                  child: InkWell(key: const ValueKey('cp_gear'), borderRadius: BorderRadius.circular(11), onTap: _settings, child: const SizedBox(width: 42, height: 42, child: Icon(Icons.settings_rounded, color: _blue, size: 23))),
                ),
              ]),
            ]),
          ),
        ),
        Flexible(
          child: Container(
            decoration: BoxDecoration(color: _card, borderRadius: const BorderRadius.vertical(top: Radius.circular(18))),
            child: AnimatedSize(
              duration: const Duration(milliseconds: 220),
              curve: Curves.easeOutCubic,
              alignment: Alignment.topCenter,
              child: SingleChildScrollView(
                padding: EdgeInsets.fromLTRB(16, 15, 16, 24 + MediaQuery.paddingOf(context).bottom),
                child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: _open ? _form(s) : [if (_error != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(_error!, textAlign: TextAlign.center, style: _b(14, color: _live, weight: FontWeight.w700))), _goButton(s)]),
              ),
            ),
          ),
        ),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return ListenableBuilder(
      listenable: Listenable.merge([_c, _pts]),
      builder: (context, _) => Scaffold(
        backgroundColor: _bg,
        appBar: AppBar(
          backgroundColor: _card,
          surfaceTintColor: Colors.transparent,
          automaticallyImplyLeading: false,
          centerTitle: true,
          title: PopupMenuButton<bool>(
            key: const ValueKey('cp_kind'),
            color: _card,
            enabled: !_busy,
            onSelected: (v) {
              _c.setApart(v);
              setState(() => _error = null);
            },
            itemBuilder: (_) => [
              for (final v in [false, true])
                PopupMenuItem(value: v, child: Row(children: [Icon(_c.apart == v ? Icons.check_rounded : null, size: 20, color: _blue), const SizedBox(width: 8), Text(s.t(v ? 'sl_single' : 'cp_type'), style: _b(15.5, weight: FontWeight.w600))])),
            ],
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Text(s.t(_c.apart ? 'sl_single' : 'cp_type'), style: _b(17.5, color: _muted, weight: FontWeight.w600)),
              const SizedBox(width: 3),
              Icon(Icons.keyboard_arrow_down_rounded, color: _muted, size: 22),
            ]),
          ),
          actions: [
            IconButton(key: const ValueKey('cp_clear'), tooltip: s.t('cp_clear'), onPressed: _busy || _c.legs.isEmpty ? null : _c.clear, icon: const Icon(Icons.delete_rounded), color: _muted),
            PopupMenuButton<int>(
              color: _card,
              icon: Icon(Icons.more_horiz_rounded, color: _muted),
              onSelected: (i) => NavTo.go(context, i),
              itemBuilder: (_) => [
                PopupMenuItem(value: NavTo.sports, child: Text(s.t('cp_add_match'), style: _b(15))),
                PopupMenuItem(value: NavTo.bets, child: Text(s.t('pd_title'), style: _b(15))),
              ],
            ),
          ],
        ),
        body: _c.legs.isEmpty
            ? Center(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(34, 0, 34, 90),
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    Icon(Icons.confirmation_number_outlined, size: 58, color: _muted),
                    const SizedBox(height: 14),
                    Text(s.t('cp_empty'), textAlign: TextAlign.center, style: _b(15.5, color: _muted)),
                    const SizedBox(height: 20),
                    SolidButton(key: const ValueKey('cp_find'), label: s.t('cp_find'), color: _blue, onTap: () => NavTo.go(context, NavTo.sports)),
                  ]),
                ),
              )
            : LayoutBuilder(
                builder: (context, box) => Column(children: [
                  Expanded(child: ListView(padding: const EdgeInsets.fromLTRB(12, 12, 12, 12), children: [for (final l in _c.legs) _leg(context, l)])),
                  ConstrainedBox(constraints: BoxConstraints(maxHeight: box.maxHeight * 0.86), child: _panel(context)),
                ]),
              ),
      ),
    );
  }
}

/// The matches of a coupon on its receipt, each with its own verdict.
class _SlipLegs extends StatelessWidget {
  const _SlipLegs(this.legs, {this.review = false});
  final bool review;
  final List<Map<String, dynamic>> legs;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Column(children: [
      for (final l in legs)
        Builder(builder: (context) {
          final st = '${l['st'] ?? (review ? 'review' : 'open')}', score = '${l['score'] ?? ''}'.split(' - ');
          final color = switch (st) { 'won' => RxColors.win, 'lost' => _live, 'back' => _muted, 'review' => RxColors.gold, _ => _blue };
          final t = DateTime.fromMillisecondsSinceEpoch((l['ts'] as num? ?? 0).toInt() * 1000);
          return Container(
            margin: const EdgeInsets.only(bottom: 10),
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
            decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(18)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text('${s.t('football')}  ${t.day}.${t.month}.${t.year}  ${_hhmm(t)}', style: _b(13, color: _muted)),
              const SizedBox(height: 10),
              Row(children: [
                Expanded(child: Text('${l['h']}', textAlign: TextAlign.center, style: _b(15, weight: FontWeight.w800))),
                Padding(padding: const EdgeInsets.symmetric(horizontal: 10), child: Text(score.length == 2 ? '${score[0]} : ${score[1]}' : '×', style: _m(20))),
                Expanded(child: Text('${l['a']}', textAlign: TextAlign.center, style: _b(15, weight: FontWeight.w800))),
              ]),
              const SizedBox(height: 10),
              Divider(height: 1, color: _line),
              const SizedBox(height: 9),
              Row(children: [
                Expanded(child: Text('${Market.nameOf('${l['market']}', s.isAr)}: ${Points.pickLabel('${l['market']}', '${l['pick']}', s.isAr)}', style: _b(15, weight: FontWeight.w800))),
                const SizedBox(width: 10),
                Text(MatchOdds.exact((l['price'] as num? ?? 0).toDouble()), style: _m(16.5)),
              ]),
              const SizedBox(height: 4),
              Row(children: [
                Expanded(child: Text(s.t('sl_state'), style: _b(14, color: _muted))),
                Text(s.t(st == 'back' ? 'cp_left_out' : 'sl_c_$st'), style: _b(14, color: color, weight: FontWeight.w800)),
              ]),
            ]),
          );
        }),
    ]);
  }
}
