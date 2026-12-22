import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/sfx.dart';
import '../widgets/common.dart';
import '../widgets/guest_gate.dart';

/// Fruit slots (سلوت الفواكه): free, for fun only. It plays with fun points the server keeps
/// apart from the dinar wallet; they are never bought, withdrawn or turned into dinars.
/// The server draws every spin; this screen only spins the reels to the server's result.
class SlotsScreen extends StatefulWidget {
  const SlotsScreen({super.key});
  @override
  State<SlotsScreen> createState() => _SlotsScreenState();
}

const _symbols = ['cherry', 'lemon', 'orange', 'grapes', 'melon', 'bell', 'star', 'gem', 'seven'];
const _reels = 5, _rows = 3;
const _felt = Color(0xFF0E3B1C);
const _cell = Color(0xFF0A1F12);
const _frame = Color(0xFFE9C43A);

class _SlotsScreenState extends State<SlotsScreen> with TickerProviderStateMixin {
  final _rnd = math.Random();
  final _sfx = DominoSfx();
  late final List<AnimationController> _spin = List.generate(_reels, (i) => AnimationController(vsync: this, duration: Duration(milliseconds: 900 + i * 260)));
  late final AnimationController _glow = AnimationController(vsync: this, duration: const Duration(milliseconds: 900))..repeat(reverse: true);

  // what each reel shows: a strip of symbols ending with the three on screen
  List<List<String>> _strips = List.generate(_reels, (_) => List.generate(_rows, (_) => _symbols[math.Random().nextInt(6)]));
  Map<String, dynamic>? _state;
  List<Map<String, dynamic>> _wins = [];
  int _bet = 10, _points = 0, _lastWin = 0;
  bool _busy = false, _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in _spin) {
      c.dispose();
    }
    _glow.dispose();
    _sfx.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    if (app.isGuest) return setState(() => _loading = false);
    try {
      final st = await app.rpc('slots_state');
      if (!mounted) return;
      setState(() {
        _state = st;
        _points = (st['points'] as num).toInt();
        _loading = false;
      });
      if (st['toppedUp'] == true && mounted) {
        final s = context.s;
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.isAr ? 'هدية اليوم: رصيدك صار ${st['start']} نقطة' : "Today's gift: ${st['start']} points")));
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      showError(context, e);
    }
  }

  Future<void> _go() async {
    if (_busy) return;
    final s = context.s;
    if (_points < _bet) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.isAr ? 'نقاطك ما تكفي. ارجع باچر تاخذ هدية اليوم' : 'Not enough points. Come back tomorrow for the daily gift')));
      return;
    }
    HapticFeedback.mediumImpact();
    setState(() {
      _busy = true;
      _wins = [];
      _lastWin = 0;
      _points -= _bet;
    });
    _sfx.play('tw_shake');
    Map<String, dynamic> r;
    try {
      r = await AppScope.read(context).rpc('slots_spin', {'bet': _bet});
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _points += _bet;
      });
      showError(context, e);
      return;
    }
    if (!mounted) return;
    final grid = [for (final col in (r['grid'] as List)) [for (final x in (col as List)) x as String]];
    // a long strip per reel: the current three on top, random symbols, then the result
    setState(() {
      for (var i = 0; i < _reels; i++) {
        final current = _strips[i].sublist(_strips[i].length - _rows);
        _strips[i] = [...current, for (var k = 0; k < 14 + i * 4; k++) _symbols[_rnd.nextInt(_symbols.length)], ...grid[i]];
      }
    });
    final done = <Future<void>>[];
    for (var i = 0; i < _reels; i++) {
      _spin[i].value = 0;
      done.add(_spin[i].forward().then((_) {
        _sfx.play('tw_clack');
        HapticFeedback.selectionClick();
      }));
    }
    await Future.wait(done);
    if (!mounted) return;
    setState(() {
      for (var i = 0; i < _reels; i++) {
        _strips[i] = grid[i];
        _spin[i].value = 0;
      }
      _wins = [for (final w in (r['wins'] as List)) Map<String, dynamic>.from(w as Map)];
      _lastWin = (r['win'] as num).toInt();
      _points = (r['points'] as num).toInt();
      _busy = false;
    });
    if (_lastWin > 0) {
      _sfx.play(_lastWin >= _bet * 10 ? 'win' : 'round');
      HapticFeedback.heavyImpact();
    }
  }

  // cells on a winning line: reel -> rows
  Set<int> get _lit {
    final lines = (_state?['lines'] as List?) ?? const [];
    final out = <int>{};
    for (final w in _wins) {
      final rows = lines[(w['line'] as num).toInt()] as List;
      for (var reel = 0; reel < (w['count'] as num).toInt(); reel++) {
        out.add(reel * 10 + (rows[reel] as num).toInt());
      }
    }
    return out;
  }

  void _paytable() {
    final s = context.s;
    final table = Map<String, dynamic>.from((_state?['paytable'] as Map?) ?? const {});
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: RxColors.surface,
      showDragHandle: true,
      builder: (_) => SafeArea(
        child: ListView(shrinkWrap: true, padding: const EdgeInsets.fromLTRB(RxSpace.l, 0, RxSpace.l, RxSpace.l), children: [
          Text(s.isAr ? 'جدول الجوائز' : 'Paytable', style: RxText.display(22)),
          const SizedBox(height: 4),
          Text(
            s.isAr
                ? 'نفس الرمز على خط من البكرة الأولى يسار. الجائزة × رهان الخط (الرهان ÷ 5 خطوط). اللعبة مجانية للتسلية: النقاط ما تنشترى ولا تنسحب ولا تتحول لدينار.'
                : 'The same symbol on a line from the first reel. Prize x line bet (bet / 5 lines). Free, for fun: points are never bought, withdrawn or turned into dinars.',
            style: RxText.body(12.5, color: RxColors.muted),
          ),
          const SizedBox(height: RxSpace.m),
          for (final id in _symbols.reversed)
            if (table[id] != null)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 5),
                child: Row(children: [
                  SizedBox(width: 44, height: 44, child: _Symbol(id)),
                  const SizedBox(width: 12),
                  for (var k = 0; k < 4; k++)
                    if (((table[id] as List)[k] as num) > 0)
                      Expanded(child: Text('${k + 2}× ${(table[id] as List)[k]}', style: RxText.mono(13, color: k == 3 ? RxColors.gold : RxColors.bone)))
                    else
                      const Expanded(child: SizedBox()),
                ]),
              ),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final title = s.isAr ? 'سلوت الفواكه' : 'Fruit Slots';
    if (app.isGuest) return Scaffold(appBar: AppBar(title: Text(title)), body: GuestGate(title: title));
    final bets = [for (final b in ((_state?['bets'] as List?) ?? const [10, 20, 50, 100])) (b as num).toInt()];
    final lit = _lit;
    return Scaffold(
      backgroundColor: const Color(0xFF07170D),
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        title: Text(title),
        actions: [IconButton(onPressed: _state == null ? null : _paytable, icon: const Icon(Icons.info_outline_rounded))],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator(color: RxColors.gold, strokeWidth: 2))
          : SafeArea(
              child: Column(children: [
                // points and the last win
                Padding(
                  padding: const EdgeInsets.fromLTRB(RxSpace.l, 0, RxSpace.l, RxSpace.m),
                  child: Row(children: [
                    _Pill(label: s.isAr ? 'نقاطك' : 'Points', value: '$_points', color: RxColors.gold),
                    const Spacer(),
                    AnimatedSwitcher(
                      duration: const Duration(milliseconds: 250),
                      child: _lastWin > 0
                          ? _Pill(key: ValueKey(_lastWin), label: s.isAr ? 'ربحت' : 'Win', value: '+$_lastWin', color: RxColors.win)
                          : Text(s.isAr ? 'مجاني للتسلية' : 'Free, for fun', key: const ValueKey('free'), style: RxText.body(12, color: RxColors.muted)),
                    ),
                  ]),
                ),
                // the machine
                Expanded(
                  child: Center(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      child: AspectRatio(
                        aspectRatio: _reels / _rows,
                        child: Container(
                          padding: const EdgeInsets.all(6),
                          decoration: BoxDecoration(
                            color: _felt,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: _frame.withValues(alpha: .55), width: 2),
                            boxShadow: const [BoxShadow(color: Color(0x88000000), blurRadius: 24, offset: Offset(0, 10))],
                          ),
                          child: LayoutBuilder(builder: (context, c) {
                            final w = c.maxWidth / _reels, h = c.maxHeight / _rows;
                            return Row(children: [
                              for (var i = 0; i < _reels; i++)
                                SizedBox(
                                  width: w,
                                  height: c.maxHeight,
                                  child: ClipRect(
                                    child: AnimatedBuilder(
                                      animation: Listenable.merge([_spin[i], _glow]),
                                      builder: (context, _) {
                                        final strip = _strips[i];
                                        final travel = (strip.length - _rows) * h;
                                        final t = Curves.easeOutBack.transform(_spin[i].value.clamp(0.0, 1.0));
                                        final dy = -travel * t;
                                        final blur = _spin[i].isAnimating && _spin[i].value < .85;
                                        return Stack(children: [
                                          for (var k = 0; k < strip.length; k++)
                                            if (k * h + dy > -h && k * h + dy < c.maxHeight)
                                              Positioned(
                                                top: k * h + dy,
                                                left: 0,
                                                width: w,
                                                height: h,
                                                child: _Cell(
                                                  id: strip[k],
                                                  lit: !_busy && k >= strip.length - _rows && lit.contains(i * 10 + (k - (strip.length - _rows))),
                                                  glow: _glow.value,
                                                  blur: blur,
                                                ),
                                              ),
                                        ]);
                                      },
                                    ),
                                  ),
                                ),
                            ]);
                          }),
                        ),
                      ),
                    ),
                  ),
                ),
                // bet and spin
                Padding(
                  padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.m, RxSpace.l, RxSpace.l),
                  child: Column(children: [
                    Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      for (final b in bets)
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 4),
                          child: ChoiceChip(
                            label: Text('$b', style: RxText.mono(14, color: _bet == b ? Colors.black : RxColors.bone)),
                            selected: _bet == b,
                            selectedColor: RxColors.gold,
                            backgroundColor: RxColors.surface2,
                            showCheckmark: false,
                            onSelected: _busy ? null : (_) => setState(() => _bet = b),
                          ),
                        ),
                    ]),
                    const SizedBox(height: RxSpace.m),
                    SizedBox(
                      width: double.infinity,
                      height: 58,
                      child: DecoratedBox(
                        decoration: BoxDecoration(gradient: RxColors.goldGradient, borderRadius: BorderRadius.circular(18), boxShadow: rxCardShadow),
                        child: TextButton(
                          key: const ValueKey('slots_spin'),
                          onPressed: _busy ? null : _go,
                          style: TextButton.styleFrom(foregroundColor: Colors.black, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18))),
                          child: Text(_busy ? '...' : (s.isAr ? 'لفّ' : 'SPIN'), style: RxText.display(22, color: Colors.black)),
                        ),
                      ),
                    ),
                  ]),
                ),
              ]),
            ),
    );
  }
}

class _Cell extends StatelessWidget {
  const _Cell({required this.id, required this.lit, required this.glow, required this.blur});
  final String id;
  final bool lit, blur;
  final double glow;
  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(2.5),
      child: Container(
        decoration: BoxDecoration(
          color: _cell,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: lit ? _frame : _frame.withValues(alpha: .35), width: lit ? 3 : 1.2),
          boxShadow: lit ? [BoxShadow(color: _frame.withValues(alpha: .35 + .4 * glow), blurRadius: 14)] : null,
        ),
        padding: const EdgeInsets.all(7),
        child: Opacity(opacity: blur ? .75 : 1, child: _Symbol(id)),
      ),
    );
  }
}

/// A symbol picture; the red 7 is drawn here.
class _Symbol extends StatelessWidget {
  const _Symbol(this.id);
  final String id;
  @override
  Widget build(BuildContext context) {
    if (id == 'seven') {
      return FittedBox(
        child: Stack(alignment: Alignment.center, children: [
          Text('7', style: TextStyle(fontFamily: 'Anton', fontSize: 80, height: 1, foreground: Paint()
            ..style = PaintingStyle.stroke
            ..strokeWidth = 10
            ..color = Colors.white)),
          Text('7', style: TextStyle(fontFamily: 'Anton', fontSize: 80, height: 1, foreground: Paint()
            ..style = PaintingStyle.stroke
            ..strokeWidth = 4
            ..color = const Color(0xFF5A0000))),
          ShaderMask(
            shaderCallback: (r) => const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xFFFF5A4A), Color(0xFFC40000), Color(0xFF7A0000)]).createShader(r),
            child: const Text('7', style: TextStyle(fontFamily: 'Anton', fontSize: 80, height: 1, color: Colors.white)),
          ),
        ]),
      );
    }
    return Image.asset('assets/slots/$id.png', fit: BoxFit.contain, filterQuality: FilterQuality.medium, gaplessPlayback: true);
  }
}

class _Pill extends StatelessWidget {
  const _Pill({super.key, required this.label, required this.value, required this.color});
  final String label, value;
  final Color color;
  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(999), border: Border.all(color: color.withValues(alpha: .5))),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Text(label, style: RxText.body(12, color: RxColors.muted)),
        const SizedBox(width: 8),
        Text(value, style: RxText.mono(15, color: color)),
      ]),
    );
  }
}

/// The home tile that opens the fruit slots.
class SlotsTile extends StatelessWidget {
  const SlotsTile({super.key});
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return GestureDetector(
      key: const ValueKey('home_slots'),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SlotsScreen())),
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(18),
          gradient: const LinearGradient(colors: [Color(0xFF0E3B1C), Color(0xFF07170D)]),
          border: Border.all(color: _frame.withValues(alpha: .5)),
          boxShadow: rxCardShadow,
        ),
        child: Row(children: [
          for (final id in const ['cherry', 'seven', 'bell'])
            Padding(padding: const EdgeInsetsDirectional.only(end: 6), child: SizedBox(width: 38, height: 38, child: _Symbol(id))),
          const SizedBox(width: 8),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(s.isAr ? 'سلوت الفواكه' : 'Fruit Slots', style: RxText.display(18)),
              Text(s.isAr ? 'مجاني للتسلية · هدية نقاط كل يوم' : 'Free, for fun · daily points gift', style: RxText.body(12, color: RxColors.muted)),
            ]),
          ),
          Icon(Directionality.of(context) == TextDirection.rtl ? Icons.chevron_left_rounded : Icons.chevron_right_rounded, color: _frame),
        ]),
      ),
    );
  }
}
