import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/guest_gate.dart';
import 'machine_view.dart';

/// Fruit slots (سلوت الفواكه): free, for fun only. It plays with fun points the server keeps
/// apart from the dinar wallet; they are never bought, withdrawn or turned into dinars.
/// The server draws every spin; the machine (machine_view.dart) only spins to its result.
class SlotsScreen extends StatefulWidget {
  const SlotsScreen({super.key});
  @override
  State<SlotsScreen> createState() => _SlotsScreenState();
}

const _frame = Color(0xFFE9C43A);

class _SlotsScreenState extends State<SlotsScreen> {
  Map<String, dynamic>? _state;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    if (app.isGuest) return setState(() => _loading = false);
    try {
      final st = await app.rpc('slots_state');
      if (!mounted) return;
      setState(() {
        _state = st;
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

  Future<SlotSpin?> _spin(int bet) async {
    try {
      final r = await AppScope.read(context).rpc('slots_spin', {'bet': bet});
      return SlotSpin(
        grid: [for (final col in (r['grid'] as List)) [for (final x in (col as List)) '$x']],
        wins: [for (final w in (r['wins'] as List)) Map<String, dynamic>.from(w as Map)],
        win: (r['win'] as num).toInt(),
        points: (r['points'] as num).toInt(),
      );
    } catch (e) {
      if (mounted) showError(context, e);
      return null;
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final title = s.isAr ? 'سلوت الفواكه' : 'Fruit Slots';
    if (app.isGuest) return Scaffold(appBar: AppBar(title: Text(title)), body: GuestGate(title: title));
    return Scaffold(
      backgroundColor: const Color(0xFF12031F),
      extendBodyBehindAppBar: true,
      appBar: AppBar(backgroundColor: Colors.transparent, elevation: 0, title: Text(title)),
      body: _loading || _state == null
          ? const Center(child: CircularProgressIndicator(color: RxColors.gold, strokeWidth: 2))
          : Padding(
              padding: EdgeInsets.only(top: MediaQuery.of(context).padding.top + kToolbarHeight - 24),
              child: SlotMachine(
                points: (_state!['points'] as num).toInt(),
                bets: [for (final b in (_state!['bets'] as List)) (b as num).toInt()],
                isAr: s.isAr,
                onSpin: _spin,
              ),
            ),
    );
  }
}

/// A symbol picture, for the home tile.
class _Symbol extends StatelessWidget {
  const _Symbol(this.id);
  final String id;
  @override
  Widget build(BuildContext context) => Image.asset('assets/slots/$id.png', fit: BoxFit.contain, filterQuality: FilterQuality.medium);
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
