part of 'sports_screen.dart';

/// One choice waiting in the coupon.
class CouponLeg {
  CouponLeg({required this.match, required this.ts, required this.h, required this.a, required this.hl, required this.al, required this.market, required this.pick, required this.price, this.why = ''});
  final String match, h, a, hl, al, market, pick;
  final int ts;
  double price;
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
  bool get good => legs.length >= least && legs.every((l) => l.why.isEmpty || l.why == 'stale'); // a stale price is asked for again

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

/// The round button of the coupon over the football pages, with how many choices it holds.
class CouponButton extends StatefulWidget {
  const CouponButton({super.key});
  @override
  State<CouponButton> createState() => _CouponButtonState();
}

class _CouponButtonState extends State<CouponButton> {
  @override
  void initState() {
    super.initState();
    unawaited(Coupon.instance.read());
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: Coupon.instance,
        builder: (context, _) {
          final n = Coupon.instance.legs.length;
          if (n == 0) return const SizedBox.shrink();
          return Semantics(
            button: true,
            label: '${context.s.t('cp_title')} $n',
            child: GestureDetector(
              key: const ValueKey('coupon_button'),
              onTap: () => openCoupon(context),
              child: Container(
                height: 54,
                padding: const EdgeInsetsDirectional.fromSTEB(16, 0, 10, 0),
                decoration: BoxDecoration(color: _blue, borderRadius: BorderRadius.circular(27), boxShadow: const [BoxShadow(color: Color(0x55000000), blurRadius: 14, offset: Offset(0, 5))]),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Icons.confirmation_number_rounded, color: Colors.white, size: 23),
                  const SizedBox(width: 8),
                  Text(context.s.t('cp_title'), style: _b(15.5, color: Colors.white, weight: FontWeight.w800)),
                  const SizedBox(width: 9),
                  if (n > 1) ...[Text(MatchOdds.exact(Coupon.instance.price), style: _m(15.5, color: Colors.white)), const SizedBox(width: 9)],
                  Container(width: 30, height: 30, alignment: Alignment.center, decoration: const BoxDecoration(color: Colors.white, shape: BoxShape.circle), child: Text('$n', style: _m(15, color: _blue))),
                ]),
              ),
            ),
          );
        },
      );
}

void openCoupon(BuildContext context) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const CouponPage()));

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
          SolidButton(key: const ValueKey('cp_replace'), label: s.t('cp_replace'), onTap: () => Navigator.pop(context, true)),
          TextButton(onPressed: () => Navigator.pop(context, false), child: Text(s.t('cp_keep'), style: _b(15, color: _blue, weight: FontWeight.w700))),
        ]),
      ),
    );
    if (yes != true || !context.mounted) return false;
  }
  c.put(l);
  unawaited(HapticFeedback.mediumImpact());
  final nav = Navigator.of(context, rootNavigator: true);
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      content: Text('${s.t(had == null ? 'cp_added' : 'cp_swapped')}\n${s.t('cp_total')} ${MatchOdds.exact(c.price)}', style: _b(14, color: Colors.white, weight: FontWeight.w600)),
      action: SnackBarAction(label: s.t('cp_title'), textColor: Colors.white, onPressed: () => nav.push(MaterialPageRoute(builder: (_) => const CouponPage()))),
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
  bool _busy = false, _moved = false;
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

  Future<void> _go() async {
    final s = context.s, app = AppScope.read(context);
    if (app.isGuest) return askToSignIn(context);
    final have = _pts.points;
    if (_n < _pts.min) return setState(() => _error = '${s.t('pd_least')} ${_pts.min}');
    if (have != null && _n > have) return setState(() => _error = s.t('pd_not_enough'));
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await app.rpc('coupon_place', {'rid': _c.rid, 'points': _n, 'accept': _c.up ? 'up' : 'ask', 'legs': [for (final l in _c.legs) l.ask]});
      if (!mounted) return;
      if (r['changed'] == true || r['refused'] == true) {
        unawaited(HapticFeedback.mediumImpact());
        _c.take(r['legs'] as List? ?? const []);
        setState(() {
          _busy = false;
          _moved = r['changed'] == true;
          _error = r['refused'] == true ? s.t('cp_look') : null;
        });
        return;
      }
      final item = (r['item'] as Map).cast<String, dynamic>();
      _pts.set((r['points'] as num?)?.toInt() ?? 0);
      if (r['again'] != true) _pts.add(item);
      _c.clear();
      unawaited(HapticFeedback.heavyImpact());
      final bar = ScaffoldMessenger.of(context);
      final text = s.t('cp_done');
      unawaited(Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => SlipScreen(slip: item))));
      bar.showSnackBar(SnackBar(content: Text(text)));
    } catch (e) {
      if (!mounted) return;
      final why = e is NakamaException ? e.message : '';
      setState(() {
        _busy = false;
        _error = _pts.refused(s, why, 'football') ??
            s.t(why.contains('not enough points')
                ? 'pd_not_enough'
                : why.contains('too many')
                    ? 'pd_too_many'
                    : why.contains('price is over')
                        ? 'cp_too_high'
                        : 'pd_failed');
      });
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
        if (bad) Padding(padding: const EdgeInsets.only(top: 8), child: Text(s.t('cp_w_${l.why}'), style: _b(13.5, color: _live, weight: FontWeight.w700))),
      ]),
    );
  }

  Widget _step(IconData icon, VoidCallback onTap, String key) => Material(
        key: ValueKey(key),
        color: _card,
        borderRadius: BorderRadius.circular(11),
        child: InkWell(borderRadius: BorderRadius.circular(11), onTap: onTap, child: SizedBox(width: 46, height: 46, child: Icon(icon, color: _blue, size: 25))),
      );

  Widget _panel(BuildContext context) {
    final s = context.s;
    final have = _pts.points, closed = _pts.closed('football'), can = _c.good && !closed && !_busy;
    return Container(
      padding: EdgeInsets.fromLTRB(16, 14, 16, 12 + (MediaQuery.of(context).viewInsets.bottom > 0 ? 0 : MediaQuery.of(context).padding.bottom)),
      decoration: BoxDecoration(color: _card, borderRadius: const BorderRadius.vertical(top: Radius.circular(24)), boxShadow: const [BoxShadow(color: Color(0x33000000), blurRadius: 18, offset: Offset(0, -4))]),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(child: Text('${s.t('cp_total').replaceAll(':', '')} (${_c.legs.length})', style: _b(15, color: _muted, weight: FontWeight.w600))),
          Text(MatchOdds.exact(_c.price), key: const ValueKey('cp_price'), style: _m(23)),
        ]),
        InkWell(
          key: const ValueKey('cp_up'),
          onTap: () => _c.setUp(!_c.up),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Row(children: [
              Icon(_c.up ? Icons.check_box_rounded : Icons.check_box_outline_blank_rounded, size: 22, color: _blue),
              const SizedBox(width: 8),
              Expanded(child: Text(s.t('cp_up'), style: _b(13.5, color: _muted))),
            ]),
          ),
        ),
        const SizedBox(height: 4),
        Container(
          height: 64,
          padding: const EdgeInsets.symmetric(horizontal: 9),
          decoration: BoxDecoration(color: _tile, borderRadius: BorderRadius.circular(15), border: Border.all(color: _error != null ? _live : _blue, width: 1.4)),
          child: Row(children: [
            _step(Icons.remove_rounded, () => _setAmount(_n - 100), 'cp_minus'),
            Expanded(
              child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                SizedBox(
                  height: 30,
                  child: TextField(
                    key: const ValueKey('cp_amount'),
                    controller: _amount,
                    enabled: !_busy,
                    textAlign: TextAlign.center,
                    textDirection: TextDirection.ltr,
                    keyboardType: TextInputType.number,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(7)],
                    style: _m(20),
                    cursorColor: _blue,
                    decoration: const InputDecoration(isCollapsed: true, filled: false, border: InputBorder.none, enabledBorder: InputBorder.none, focusedBorder: InputBorder.none, disabledBorder: InputBorder.none),
                    onChanged: (_) => setState(() => _error = null),
                  ),
                ),
                Text('${s.t('pd_from')} ${_pts.min} ${s.t('pd_to')} ${have == null ? '—' : fmtIqd(have)}', style: _b(12, color: _muted)),
              ]),
            ),
            _step(Icons.add_rounded, () => _setAmount(_n + 100), 'cp_plus'),
          ]),
        ),
        const SizedBox(height: 8),
        Center(
          child: _error != null
              ? Text(_error!, textAlign: TextAlign.center, style: _b(14, color: _live, weight: FontWeight.w700))
              : _moved
                  ? Text(s.t('pd_changed'), style: _b(14, color: const Color(0xFFD99A2B), weight: FontWeight.w700))
                  : Row(mainAxisSize: MainAxisSize.min, children: [
                      Text('${s.t('pd_could')} ', style: _b(14, color: _muted)),
                      Text(_c.good ? fmtIqd((_n * _c.price + 1e-6).floor()) : '—', key: const ValueKey('cp_pays'), style: _m(16, color: _green)),
                    ]),
        ),
        const SizedBox(height: 9),
        Material(
          color: can || _busy ? (_moved ? const Color(0xFFD99A2B) : _green) : _tile,
          borderRadius: BorderRadius.circular(14),
          child: InkWell(
            key: const ValueKey('cp_go'),
            borderRadius: BorderRadius.circular(14),
            onTap: can ? () { _moved = false; _go(); } : null,
            child: SizedBox(
              height: 52,
              child: Center(
                child: _busy
                    ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.6, color: Colors.white))
                    : Text(s.t(closed ? 'pd_closed' : _c.legs.length < Coupon.least ? 'cp_one_more' : _moved ? 'pd_go_new' : 'cp_go'), style: _b(17, color: can ? Colors.white : _muted, weight: FontWeight.w700)),
              ),
            ),
          ),
        ),
        const SizedBox(height: 10),
        Row(children: [
          for (final (i, v) in [100, 500, 1000].indexed) ...[
            if (i > 0) const SizedBox(width: 8),
            Expanded(
              child: Material(
                color: _blue,
                borderRadius: BorderRadius.circular(12),
                child: InkWell(borderRadius: BorderRadius.circular(12), onTap: _busy ? null : () => _setAmount(v), child: SizedBox(height: 42, child: Center(child: Text(fmtIqd(v), style: _m(15, color: Colors.white))))),
              ),
            ),
          ],
        ]),
        const SizedBox(height: 9),
        Text(s.t('pd_note'), textAlign: TextAlign.center, style: _b(12, color: _muted)),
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
          backgroundColor: _bg,
          surfaceTintColor: Colors.transparent,
          centerTitle: true,
          title: Text(s.t('cp_title'), style: _disp(20)),
          actions: [
            if (_c.legs.isNotEmpty) IconButton(key: const ValueKey('cp_clear'), tooltip: s.t('cp_clear'), onPressed: _busy ? null : _c.clear, icon: Icon(Icons.delete_outline_rounded, color: _muted)),
          ],
        ),
        body: _c.legs.isEmpty
            ? Center(
                child: Padding(
                  padding: const EdgeInsets.all(34),
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    Icon(Icons.confirmation_number_outlined, size: 58, color: _muted),
                    const SizedBox(height: 14),
                    Text(s.t('cp_empty'), textAlign: TextAlign.center, style: _b(15.5, color: _muted)),
                  ]),
                ),
              )
            : Column(children: [
                Expanded(
                  child: ListView(padding: const EdgeInsets.fromLTRB(12, 4, 12, 12), children: [
                    for (final l in _c.legs) _leg(context, l),
                    Padding(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4), child: Text(s.t('cp_rules'), textAlign: TextAlign.center, style: _b(12.5, color: _muted))),
                  ]),
                ),
                Flexible(flex: 0, child: SingleChildScrollView(reverse: true, child: _panel(context))),
              ]),
      ),
    );
  }
}

/// The matches of a coupon on its receipt, each with its own verdict.
class _SlipLegs extends StatelessWidget {
  const _SlipLegs(this.legs);
  final List<Map<String, dynamic>> legs;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Column(children: [
      for (final l in legs)
        Builder(builder: (context) {
          final st = '${l['st'] ?? 'open'}', score = '${l['score'] ?? ''}'.split(' - ');
          final color = switch (st) { 'won' => RxColors.win, 'lost' => _live, 'back' => _muted, _ => _blue };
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
