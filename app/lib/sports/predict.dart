part of 'sports_screen.dart';

const _green = Color(0xFF67B26F);

/// A tapped price: the match over a blurred stadium, the pick and its price, then how many of
/// the free points to put on it and what it would bring. No dinars anywhere.
void showPick(BuildContext context, Match m, Market market, Pick pick) {
  HapticFeedback.selectionClick();
  showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: false,
    backgroundColor: _card,
    clipBehavior: Clip.antiAlias,
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(26))),
    builder: (_) => PredictSheet(m: m, market: market, pick: pick),
  );
}

class PredictSheet extends StatefulWidget {
  const PredictSheet({super.key, required this.m, required this.market, required this.pick});
  final Match m;
  final Market market;
  final Pick pick;
  @override
  State<PredictSheet> createState() => _PredictSheetState();
}

class _PredictSheetState extends State<PredictSheet> {
  final _amount = TextEditingController(text: '100');
  bool _explain = false;
  bool _busy = false;
  bool _changed = false; // the price moved since it was shown: ask again
  bool _open = true;
  String? _error;
  final _rid = Coupon.newRid(); // sent twice, it is still one prediction
  late double _price = double.parse(widget.pick.text);

  Points get _pts => Points.instance;
  int get _n => int.tryParse(_amount.text) ?? 0;

  @override
  void initState() {
    super.initState();
    Future.microtask(_quote);
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  Map<String, dynamic> get _what => {'match': '${widget.m.id}', 'market': widget.market.id, 'pick': widget.pick.en};

  /// The server's own price and my points right now.
  Future<void> _quote() async {
    if (!mounted) return;
    final app = AppScope.read(context);
    if (app.isGuest) return;
    try {
      final r = await app.rpc('pred_quote', _what);
      _pts.set((r['points'] as num?)?.toInt() ?? 0);
      if (!mounted) return;
      setState(() {
        _price = (r['price'] as num?)?.toDouble() ?? _price;
        _open = r['open'] != false;
      });
      _pts.setOpen('football', r['closed'] != true);
    } catch (_) {
      // shown again when the button is pressed
    }
  }

  void _setAmount(int v) {
    HapticFeedback.selectionClick();
    final most = _pts.points ?? 1000000;
    final x = v.clamp(_pts.min, most < _pts.min ? _pts.min : most);
    setState(() {
      _error = null;
      _amount.text = '$x';
      _amount.selection = TextSelection.collapsed(offset: _amount.text.length);
    });
  }

  bool get _single => _price <= Coupon.single;
  bool get _inCoupon => Coupon.instance.has(widget.m.id, widget.market.id, widget.pick.en);

  Future<void> _toCoupon() async {
    if (_inCoupon) {
      Coupon.instance.remove(widget.m.id);
      return Navigator.of(context).pop();
    }
    final nav = Navigator.of(context);
    if (await addToCoupon(context, CouponLeg.of(widget.m, widget.market, widget.pick, _price)) && mounted) nav.pop();
  }

  /// Puts this choice with others; a price of 1.099 or less only stands by itself.
  Widget _couponPill(Strings s) => ListenableBuilder(
        listenable: Coupon.instance,
        builder: (context, _) => Material(
          color: const Color(0x33FFFFFF),
          borderRadius: BorderRadius.circular(10),
          child: InkWell(
            key: ValueKey(_single ? 'cp_single' : 'cp_add'),
            borderRadius: BorderRadius.circular(10),
            onTap: _single || _busy || !_open ? null : _toCoupon,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                if (!_single) ...[Icon(_inCoupon ? Icons.remove_circle_outline_rounded : Icons.confirmation_number_rounded, size: 18, color: Colors.white), const SizedBox(width: 6)],
                Text(s.t(_single ? 'cp_single_short' : _inCoupon ? 'cp_take_out' : 'cp_add'), style: _b(13.5, color: Colors.white, weight: FontWeight.w700)),
              ]),
            ),
          ),
        ),
      );

  Future<void> _go([int? quick]) async {
    if (quick != null) _amount.text = '$quick';
    final s = context.s;
    final app = AppScope.read(context);
    if (app.isGuest) {
      Navigator.of(context).pop();
      await askToSignIn(context);
      return;
    }
    final have = _pts.points;
    if (_n < _pts.min) return setState(() => _error = '${s.t('pd_least')} ${_pts.min}');
    if (have != null && _n > have) return setState(() => _error = s.t('pd_not_enough'));
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await app.rpc('pred_place', {..._what, 'rid': _rid, 'points': _n, 'price': _price});
      if (!mounted) return;
      if (r['changed'] == true) {
        unawaited(HapticFeedback.mediumImpact());
        setState(() {
          _busy = false;
          _changed = true;
          _price = (r['price'] as num).toDouble();
        });
        return;
      }
      _pts.set((r['points'] as num?)?.toInt() ?? 0);
      _pts.add((r['item'] as Map).cast<String, dynamic>());
      unawaited(HapticFeedback.heavyImpact());
      final bar = ScaffoldMessenger.of(context);
      final text = s.t((r['item'] as Map)['status'] == 'review' ? 'cp_in_review' : 'pd_done');
      Navigator.of(context).pop();
      bar.showSnackBar(SnackBar(content: Text(text)));
    } catch (e) {
      if (!mounted) return;
      final why = e is NakamaException ? e.message : '';
      setState(() {
        _busy = false;
        if (why.contains('has started')) _open = false;
        _error = _pts.refused(s, why, 'football') ?? s.t(why.contains('has started')
            ? 'pd_started'
            : why.contains('not enough points')
                ? 'pd_not_enough'
                : why.contains('too many')
                    ? 'pd_too_many'
                    : 'pd_failed');
      });
    }
  }

  Widget _glass(Widget child) => Container(
        constraints: const BoxConstraints(minHeight: 60),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        decoration: BoxDecoration(color: const Color(0x2EFFFFFF), borderRadius: BorderRadius.circular(15)),
        child: child,
      );

  Widget _side(Map<String, dynamic> team, {required bool first}) {
    final name = Flexible(child: Text(Match.team(team), maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(16.5, color: Colors.white, weight: FontWeight.w600)));
    final logo = _Logo(team['logo'], size: 38);
    return Expanded(
      child: Row(mainAxisAlignment: MainAxisAlignment.center, children: first ? [name, const SizedBox(width: 9), logo] : [logo, const SizedBox(width: 9), name]),
    );
  }

  Widget _header(BuildContext context) {
    final s = context.s;
    final m = widget.m;
    final t = m.time;
    return Stack(children: [
      Positioned.fill(
        child: ImageFiltered(imageFilter: ImageFilter.blur(sigmaX: 14, sigmaY: 14), child: Transform.scale(scale: 1.2, child: Image.asset('assets/home/stadium.jpg', fit: BoxFit.cover))),
      ),
      const Positioned.fill(child: ColoredBox(color: Color(0x99101A24))),
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 10, 16, 34),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Center(child: Container(width: 38, height: 4, decoration: BoxDecoration(color: const Color(0x80FFFFFF), borderRadius: BorderRadius.circular(2)))),
          const SizedBox(height: 14),
          Row(children: [
            const Icon(Icons.sports_soccer_rounded, size: 18, color: Colors.white),
            const SizedBox(width: 7),
            Expanded(child: Text('${t.day}.${t.month}.${t.year}  (${_hhmm(t)})', style: _b(13.5, color: Colors.white))),
            _couponPill(s),
          ]),
          const SizedBox(height: 16),
          Row(children: [
            _side(m.home, first: true),
            Padding(padding: const EdgeInsets.symmetric(horizontal: 14), child: Text('VS', style: _b(21, color: Colors.white, weight: FontWeight.w700))),
            _side(m.away, first: false),
          ]),
          const SizedBox(height: 18),
          _glass(
            Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(widget.pick.label(s.isAr), maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(16, color: Colors.white, weight: FontWeight.w700)),
                  Text(widget.market.title(s.isAr), maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(13.5, color: const Color(0xCCFFFFFF))),
                ]),
              ),
              Text(MatchOdds.exact(_price), key: const ValueKey('pd_price'), style: _m(22, color: Colors.white)),
            ]),
          ),
          const SizedBox(height: 10),
          _glass(
            Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.t('pd_if_changes'), style: _b(13, color: const Color(0xCCFFFFFF))),
                  Text(s.t(_changed ? 'pd_changed' : 'pd_asks'), style: _b(14.5, color: _changed ? const Color(0xFFFFD27A) : Colors.white, weight: FontWeight.w700)),
                ]),
              ),
              Icon(_changed ? Icons.sync_problem_rounded : Icons.verified_user_outlined, color: Colors.white, size: 23),
            ]),
          ),
        ]),
      ),
    ]);
  }

  Widget _tabs(BuildContext context) {
    final s = context.s;
    Widget tab(bool explain, String label) => Expanded(
          child: GestureDetector(
            key: ValueKey('pd_tab_$explain'),
            behavior: HitTestBehavior.opaque,
            onTap: () => setState(() => _explain = explain),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              alignment: Alignment.center,
              decoration: BoxDecoration(color: _explain == explain ? _blue : Colors.transparent, borderRadius: BorderRadius.circular(12)),
              child: Text(label, style: _b(14.5, color: _explain == explain ? Colors.white : _muted, weight: FontWeight.w600)),
            ),
          ),
        );
    return Container(
      height: 46,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(color: _tile, borderRadius: BorderRadius.circular(14)),
      child: Row(children: [tab(false, s.t('pd_tab')), tab(true, s.t('pd_about'))]),
    );
  }

  Widget _step(IconData icon, VoidCallback onTap, String key) => Material(
        key: ValueKey(key),
        color: _card,
        borderRadius: BorderRadius.circular(11),
        child: InkWell(borderRadius: BorderRadius.circular(11), onTap: onTap, child: SizedBox(width: 46, height: 46, child: Icon(icon, color: _blue, size: 25))),
      );

  Widget _form(BuildContext context) {
    final s = context.s;
    final have = _pts.points;
    final pays = (_n * _price + 1e-6).floor();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [
        const Icon(Icons.stars_rounded, color: Color(0xFFF5B83D), size: 27),
        const SizedBox(width: 8),
        Text(have == null ? '—' : fmtIqd(have), key: const ValueKey('pd_have'), style: _m(18)),
        const SizedBox(width: 6),
        Text(s.t('pd_points'), style: _b(14.5)),
        const Spacer(),
        Text('+${fmtIqd(_pts.daily)} ${s.t('pd_daily')}', style: _b(12.5, color: _muted)),
      ]),
      const SizedBox(height: 12),
      Container(
        height: 68,
        padding: const EdgeInsets.symmetric(horizontal: 10),
        decoration: BoxDecoration(color: _tile, borderRadius: BorderRadius.circular(15), border: Border.all(color: _error != null ? _live : _blue, width: 1.4)),
        child: Row(children: [
          _step(Icons.remove_rounded, () => _setAmount(_n - 100), 'pd_minus'),
          Expanded(
            child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
              SizedBox(
                height: 26,
                child: TextField(
                  key: const ValueKey('pd_amount'),
                  controller: _amount,
                  textAlign: TextAlign.center,
                  textDirection: TextDirection.ltr,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(7)],
                  style: _m(21).copyWith(height: 1.2),
                  cursorColor: _blue,
                  decoration: const InputDecoration(isCollapsed: true, filled: false, border: InputBorder.none, enabledBorder: InputBorder.none, focusedBorder: InputBorder.none),
                  onChanged: (_) => setState(() => _error = null),
                ),
              ),
              Text('${s.t('pd_from')} ${_pts.min} ${s.t('pd_to')} ${have == null ? '—' : fmtIqd(have)}', style: _b(12, color: _muted)),
            ]),
          ),
          _step(Icons.add_rounded, () => _setAmount(_n + 100), 'pd_plus'),
        ]),
      ),
      const SizedBox(height: 9),
      Center(
        child: _error != null
            ? Text(_error!, style: _b(14, color: _live, weight: FontWeight.w700))
            : Row(mainAxisSize: MainAxisSize.min, children: [
                Text('${s.t('pd_could')} ', style: _b(14, color: _muted)),
                Text(fmtIqd(pays), key: const ValueKey('pd_pays'), style: _m(16, color: _green)),
                Text(' ${s.t('pd_point')}', style: _b(14, color: _green)),
              ]),
      ),
      const SizedBox(height: 11),
      Material(
        color: _open && !_pts.closed('football') ? (_changed ? const Color(0xFFD99A2B) : _green) : _tile,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          key: const ValueKey('pd_go'),
          borderRadius: BorderRadius.circular(14),
          onTap: _busy || !_open || _pts.closed('football') ? null : () => _go(),
          child: SizedBox(
            height: 54,
            child: Center(
              child: _busy
                  ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.6, color: Colors.white))
                  : Text(s.t(!_open ? 'pd_started' : (_pts.closed('football') ? 'pd_closed' : (_changed ? 'pd_go_new' : 'pd_go'))), style: _b(17.5, color: _open && !_pts.closed('football') ? Colors.white : _muted, weight: FontWeight.w700)),
            ),
          ),
        ),
      ),
      const SizedBox(height: 12),
      Row(children: [
        for (final (i, v) in [100, 500, 1000].indexed) ...[
          if (i > 0) const SizedBox(width: 8),
          Expanded(
            child: Material(
              color: _blue,
              borderRadius: BorderRadius.circular(12),
              child: InkWell(
                borderRadius: BorderRadius.circular(12),
                onTap: _busy || !_open || _pts.closed('football') ? null : () => _go(v),
                child: SizedBox(height: 44, child: Center(child: Text(fmtIqd(v), style: _m(15.5, color: Colors.white)))),
              ),
            ),
          ),
        ],
      ]),
      const SizedBox(height: 7),
      Text(s.t('cp_quick'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
      const SizedBox(height: 8),
      Text(s.t('pd_note'), textAlign: TextAlign.center, style: _b(12.5, color: _muted)),
    ]);
  }

  Widget _about(BuildContext context) {
    final s = context.s;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(widget.market.about(s.isAr), textAlign: TextAlign.center, style: _b(16)),
        const SizedBox(height: 16),
        Row(children: [
          Expanded(child: Text(s.t('odds_chance'), style: _b(14, color: _muted))),
          Text('${(widget.pick.chance * 100).round()}%', style: _m(17)),
        ]),
        const SizedBox(height: 12),
        Text(s.t('pd_how'), style: _b(14, color: _muted)),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
        child: SingleChildScrollView(
          reverse: MediaQuery.of(context).viewInsets.bottom > 0, // the button stays above the keyboard
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            _header(context),
            Transform.translate(
              offset: const Offset(0, -20),
              child: Container(
                decoration: BoxDecoration(color: _card, borderRadius: const BorderRadius.vertical(top: Radius.circular(22))),
                padding: const EdgeInsets.fromLTRB(16, 18, 16, 0),
                child: SafeArea(
                  top: false,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    _tabs(context),
                    const SizedBox(height: 15),
                    ListenableBuilder(listenable: _pts, builder: (context, _) => _explain ? _about(context) : _form(context)),
                  ]),
                ),
              ),
            ),
          ]),
        ),
      );
}

/// My free points at the top of the football page; opens my predictions and the weekly list.
class PointsPill extends StatefulWidget {
  const PointsPill({super.key});
  @override
  State<PointsPill> createState() => _PointsPillState();
}

class _PointsPillState extends State<PointsPill> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() async {
      if (!mounted) return;
      final app = AppScope.read(context);
      if (app.isGuest) return;
      try {
        final gave = await Points.instance.load(app);
        if (gave > 0 && mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('+${fmtIqd(gave)} ${context.s.t('pd_gift')}')));
      } catch (_) {}
    });
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: Points.instance,
        builder: (context, _) => GestureDetector(
          key: const ValueKey('points_pill'),
          onTap: () => AppScope.read(context).isGuest ? askToSignIn(context) : Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PredictionsPage())),
          child: Container(
            padding: const EdgeInsetsDirectional.fromSTEB(8, 6, 14, 6),
            decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(20)),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              const Icon(Icons.stars_rounded, color: Color(0xFFF5B83D), size: 24),
              const SizedBox(width: 6),
              Text(Points.instance.points == null ? context.s.t('pd_points') : fmtIqd(Points.instance.points!), style: _m(15.5)),
            ]),
          ),
        ),
      );
}

/// One prediction of mine: the match, what I said, and how it ended.
class PredictionRow extends StatelessWidget {
  const PredictionRow({super.key, required this.p});
  final Map<String, dynamic> p;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final st = '${p['status']}';
    final points = (p['points'] as num? ?? 0).toInt(), pays = (p['pays'] as num? ?? 0).toInt();
    final color = switch (st) { 'won' => RxColors.win, 'lost' => RxColors.flare2, 'open' => _blue, 'review' || 'wait' => RxColors.gold, _ => _muted };
    final call = p['call'] != null;
    final market = '${p['market']}';
    final race = call || market.startsWith('race_');
    final legs = p['legs'] as List?;
    final asked = (p['asked'] as num? ?? 0).toInt();
    final at = DateTime.fromMillisecondsSinceEpoch((p['ts'] as num? ?? 0).toInt() * 1000);
    final score = '${p['score'] ?? ''}'.split(' - ');
    return Tap(
      key: ValueKey('slip_${p['id']}'),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => SlipScreen(slip: p))),
      child: Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(18)),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(legs != null ? '${s.t('cp_title')} · ${legs.length}' : race ? ('${p['h']}'.isEmpty ? s.t('rc_${p['pick']}') : '${p['h']}') : score.length == 2 ? '${p['h']} ${score[0]} : ${score[1]} ${p['a']}' : '${p['h']} × ${p['a']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(15, weight: FontWeight.w800)),
            const SizedBox(height: 2),
            Text(legs != null ? [for (final l in legs) '${(l as Map)['h']} × ${l['a']}'].join('، ') : call ? '${p['rname']}: ${callSays(s, '${p['kind']}', p['yes'] == true)}' : race ? '${p['a']}: ${RaceBet.label(s, market)}' : '${Market.nameOf(market, s.isAr)}: ${Points.pickLabel(market, '${p['pick']}', s.isAr)}', maxLines: 2, overflow: TextOverflow.ellipsis, style: _b(13.5)),
            const SizedBox(height: 2),
            Text('${s.t(legs != null ? 'cp_type' : call ? 'sl_call_mine' : 'sl_single')}  ·  ${at.day}/${at.month}  ${_hhmm(at)}  ·  ${MatchOdds.exact((p['price'] as num? ?? 0).toDouble())}', style: _b(12.5, color: _muted)),
          ]),
        ),
        const SizedBox(width: 10),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Directionality(
            textDirection: TextDirection.ltr,
            child: Text(st == 'won' ? '+${fmtIqd(pays - points)}' : (st == 'lost' ? '-${fmtIqd(points)}' : fmtIqd(points == 0 ? asked : points)), style: _m(17, color: color)),
          ),
          Text(s.t('pd_s_$st'), style: _b(12.5, color: color, weight: FontWeight.w700)),
          if (st == 'open' || st == 'review') Text('${s.t('pd_brings')} ${fmtIqd(pays)}', style: _b(12, color: _muted)),
        ]),
        const SizedBox(width: 4),
        Icon(Icons.chevron_right_rounded, size: 20, color: _muted),
      ]),
      ),
    );
  }
}

class PredictionsPage extends StatefulWidget {
  const PredictionsPage({super.key});
  @override
  State<PredictionsPage> createState() => _PredictionsPageState();
}

class _PredictionsPageState extends State<PredictionsPage> {
  bool _board = false;

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  Future<void> _load() async {
    if (!mounted) return;
    try {
      await Points.instance.load(AppScope.read(context));
    } catch (e) {
      if (mounted && Points.instance.items == null) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Scaffold(
      backgroundColor: _bg,
      appBar: AppBar(backgroundColor: _bg, title: Text(s.t('pd_title'), style: _disp(21))),
      body: RefreshIndicator(
        color: _blue,
        backgroundColor: _card,
        onRefresh: _load,
        child: ListenableBuilder(
          listenable: Points.instance,
          builder: (context, _) {
            final p = Points.instance;
            final items = p.items ?? const [];
            return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 40), children: [
              Container(
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(22)),
                child: Row(children: [
                  const Icon(Icons.stars_rounded, color: Color(0xFFF5B83D), size: 46),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${p.points == null ? '—' : fmtIqd(p.points!)} ${s.t('pd_points')}', style: _disp(24)),
                      Text('+${fmtIqd(p.daily)} ${s.t('pd_daily')}. ${s.t('pd_note')}', style: _b(12.5, color: _muted)),
                    ]),
                  ),
                ]),
              ),
              const SizedBox(height: 14),
              Row(children: [
                Expanded(child: PickChip(label: s.t('pd_mine'), expand: true, active: !_board, onTap: () => setState(() => _board = false))),
                const SizedBox(width: 8),
                Expanded(child: PickChip(key: const ValueKey('pd_board'), label: s.t('pd_week'), expand: true, active: _board, onTap: () => setState(() => _board = true))),
              ]),
              const SizedBox(height: 14),
              if (_board) ...[
                if (p.top.isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(s.t('pd_week_empty'), textAlign: TextAlign.center, style: _b(14.5, color: _muted))),
                for (final t in p.top)
                  Container(
                    margin: const EdgeInsets.only(bottom: 8),
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                    decoration: BoxDecoration(color: _card, borderRadius: BorderRadius.circular(16), border: t['me'] == true ? Border.all(color: _blue, width: 1.4) : null),
                    child: Row(children: [
                      SizedBox(width: 30, child: Text('${t['rank']}', style: _m(18, color: (t['rank'] as num? ?? 9) <= 3 ? RxColors.gold : _muted))),
                      Avatar(name: '${t['username']}', size: 36),
                      const SizedBox(width: 10),
                      Expanded(child: Text('${t['username']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: _b(15, weight: FontWeight.w700))),
                      Text('+${fmtIqd((t['points'] as num? ?? 0).toInt())}', textDirection: TextDirection.ltr, style: _m(16, color: RxColors.win)),
                    ]),
                  ),
              ] else ...[
                if (items.isEmpty) Padding(padding: const EdgeInsets.all(30), child: Text(s.t(p.items == null ? 'pd_loading' : 'pd_none'), textAlign: TextAlign.center, style: _b(14.5, color: _muted))),
                for (final x in items) PredictionRow(p: x),
              ],
            ]);
          },
        ),
      ),
    );
  }
}
