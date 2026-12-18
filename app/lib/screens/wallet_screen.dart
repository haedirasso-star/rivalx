import 'dart:math' as math;
import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'buy_screen.dart';
import 'transfer_screen.dart';
import 'withdraw_screen.dart';

/// Wallet: a card with the balance, what came in and went out, and every movement
/// grouped by day, straight from the server's ledger.
class WalletScreen extends StatefulWidget {
  const WalletScreen({super.key});
  @override
  State<WalletScreen> createState() => _WalletScreenState();
}

class _WalletScreenState extends State<WalletScreen> {
  List<Map<String, dynamic>> _items = [];
  bool _loading = true;
  String _filter = 'all'; // all | in | out

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (mounted) _load();
    });
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    try {
      final res = await app.rpc('wallet_ledger');
      await app.refreshProfile();
      if (mounted) setState(() => _items = (res['items'] as List).cast<Map<String, dynamic>>());
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _loading = false);
  }

  /// The balance after each of the last movements (oldest first), worked back from today's.
  List<int> _history(int now) {
    final out = <int>[now];
    var b = now;
    for (final i in _items.take(24)) {
      b -= (i['amount'] ?? 0) as int;
      out.add(b);
    }
    return out.reversed.toList();
  }

  static DateTime _at(Map<String, dynamic> i) {
    final raw = i['at'];
    if (raw is String) return DateTime.tryParse(raw)?.toLocal() ?? DateTime.now();
    final n = (raw as num? ?? 0).toInt();
    return DateTime.fromMillisecondsSinceEpoch(n < 100000000000 ? n * 1000 : n).toLocal();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    var inSum = 0;
    var outSum = 0;
    for (final i in _items) {
      final a = (i['amount'] ?? 0) as int;
      if (a > 0) {
        inSum += a;
      } else {
        outSum -= a;
      }
    }
    final shown = _items.where((i) {
      final a = (i['amount'] ?? 0) as int;
      return _filter == 'all' || (_filter == 'in' ? a > 0 : a < 0);
    }).toList();

    // group by day
    final groups = <String, List<Map<String, dynamic>>>{};
    final now = DateTime.now();
    for (final i in shown) {
      final d = _at(i);
      final key = DateUtils.isSameDay(d, now)
          ? s.t('today')
          : DateUtils.isSameDay(d, now.subtract(const Duration(days: 1)))
              ? s.t('yesterday')
              : '${d.year}/${d.month.toString().padLeft(2, '0')}/${d.day.toString().padLeft(2, '0')}';
      groups.putIfAbsent(key, () => []).add(i);
    }

    return SafeArea(
      child: RefreshIndicator(
        color: RxColors.flare,
        backgroundColor: RxColors.surface,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, 130), children: [
          Text(s.t('nav_wallet'), style: RxText.display(30)),
          const SizedBox(height: RxSpace.l),
          _BalanceCard(coins: app.coins, name: app.username, walletId: app.walletId, history: _history(app.coins)),
          const SizedBox(height: RxSpace.m),
          Row(children: [
            Expanded(
              child: _Action(
                key: const ValueKey('w_send_btn'),
                icon: Icons.north_east_rounded,
                label: s.t('w_send'),
                filled: true,
                onTap: () async {
                  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SendScreen()));
                  _load();
                },
              ),
            ),
            const SizedBox(width: RxSpace.m),
            Expanded(
              child: _Action(
                icon: Icons.qr_code_2_rounded,
                label: s.t('w_receive'),
                onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ReceiveScreen())),
              ),
            ),
          ]),
          const SizedBox(height: RxSpace.m),
          Row(children: [
            Expanded(
              child: _MoneyButton(
                key: const ValueKey('w_deposit_btn'),
                icon: Icons.add_card_rounded,
                label: s.t('w_deposit'),
                colors: const [Color(0xFFF7D27A), Color(0xFFC99A2E)],
                ink: const Color(0xFF2A1E03),
                onTap: () async {
                  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const BuyScreen()));
                  _load();
                },
              ),
            ),
            const SizedBox(width: RxSpace.m),
            Expanded(
              child: _MoneyButton(
                key: const ValueKey('w_withdraw_btn'),
                icon: Icons.account_balance_wallet_rounded,
                label: s.t('w_withdraw'),
                colors: const [Color(0xFF3B82F6), Color(0xFF1E40AF)],
                ink: Colors.white,
                onTap: () async {
                  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const WithdrawScreen()));
                  _load();
                },
              ),
            ),
          ]),
          const SizedBox(height: RxSpace.m),
          Row(children: [
            Expanded(child: _Stat(icon: Icons.south_west_rounded, color: RxColors.win, label: s.t('w_in'), amount: inSum)),
            const SizedBox(width: RxSpace.m),
            Expanded(child: _Stat(icon: Icons.north_east_rounded, color: RxColors.flare, label: s.t('w_out'), amount: outSum)),
          ]),
          const SizedBox(height: RxSpace.xl),
          SectionLabel(s.t('wallet')),
          _Segmented(
            value: _filter,
            options: [for (final f in const ['all', 'in', 'out']) (f, s.t('w_$f'))],
            onChanged: (f) => setState(() => _filter = f),
          ),
          const SizedBox(height: RxSpace.m),
          if (_loading && _items.isEmpty)
            const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2)))
          else if (shown.isEmpty)
            Panel(
              child: Column(children: [
                const Icon(Icons.receipt_long_rounded, size: 40, color: RxColors.muted),
                const SizedBox(height: 8),
                Text(s.t('wallet_empty'), textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted)),
              ]),
            )
          else
            for (final g in groups.entries) ...[
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 8, 4, 8),
                child: Text(g.key, style: RxText.body(13, color: RxColors.muted, weight: FontWeight.w700)),
              ),
              Panel(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Column(children: [
                  for (var i = 0; i < g.value.length; i++) ...[
                    if (i > 0) const Divider(indent: 64),
                    _LedgerRow(item: g.value[i], at: _at(g.value[i])),
                  ],
                ]),
              ),
            ],
        ]),
      ),
    );
  }
}

/// The balance as a green glass card: a light sweeping across it, the amount counting up,
/// and a line of how the balance moved over the last games.
class _BalanceCard extends StatefulWidget {
  const _BalanceCard({required this.coins, required this.name, required this.walletId, required this.history});
  final int coins;
  final String name;
  final String walletId;
  final List<int> history;
  @override
  State<_BalanceCard> createState() => _BalanceCardState();
}

class _BalanceCardState extends State<_BalanceCard> with SingleTickerProviderStateMixin {
  late final AnimationController _sweep = AnimationController(vsync: this, duration: const Duration(milliseconds: 5200))..repeat();
  @override
  void dispose() {
    _sweep.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return AspectRatio(
      aspectRatio: 1.62,
      child: Container(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(28),
          boxShadow: [BoxShadow(color: const Color(0xFF10B981).withAlpha(45), blurRadius: 30, spreadRadius: -8, offset: const Offset(0, 12))],
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(28),
          child: BackdropFilter(
            filter: ImageFilter.blur(sigmaX: 24, sigmaY: 24),
            child: Container(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(28),
                gradient: const LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [Color(0xCC1FAF74), Color(0xB30E7C5A), Color(0xCC064E3B)],
                ),
                border: Border.all(color: const Color(0x66FFFFFF), width: 1.2),
              ),
              child: Stack(children: [
                // glass highlight at the top
                Positioned(
                  left: 0,
                  right: 0,
                  top: 0,
                  height: 70,
                  child: DecoratedBox(
                    decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Colors.white.withAlpha(60), Colors.white.withAlpha(0)])),
                  ),
                ),
                // a soft light passing across the glass
                AnimatedBuilder(
                  animation: _sweep,
                  builder: (_, __) {
                    final t = _sweep.value;
                    if (t > 0.4) return const SizedBox.shrink();
                    return Positioned(
                      top: -40,
                      bottom: -40,
                      left: -120 + t / 0.4 * 600,
                      child: Transform.rotate(
                        angle: 0.4,
                        child: Container(width: 70, decoration: const BoxDecoration(gradient: LinearGradient(colors: [Color(0x00FFFFFF), Color(0x33FFFFFF), Color(0x00FFFFFF)]))),
                      ),
                    );
                  },
                ),
                // how the balance moved
                if (widget.history.length > 2)
                  Positioned(left: 0, right: 14, bottom: 8, height: 44, child: Opacity(opacity: 0.55, child: CustomPaint(painter: _Spark(widget.history)))),
                Padding(
                  padding: const EdgeInsets.fromLTRB(22, 20, 22, 18),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Directionality(
                      textDirection: TextDirection.ltr,
                      child: Row(children: [
                        Text('RIVALX', style: RxText.score(15, color: const Color(0xE6FFFFFF))),
                        const Spacer(),
                        if (widget.walletId.isNotEmpty)
                          GestureDetector(
                            onTap: () {
                              Clipboard.setData(ClipboardData(text: widget.walletId));
                              ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('copied'))));
                            },
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                              decoration: BoxDecoration(color: const Color(0x2EFFFFFF), borderRadius: BorderRadius.circular(10), border: Border.all(color: const Color(0x4DFFFFFF))),
                              child: Row(mainAxisSize: MainAxisSize.min, children: [
                                Text('ID ${widget.walletId}', style: RxText.mono(12.5, color: Colors.white)),
                                const SizedBox(width: 6),
                                const SizedBox.shrink(),
                              ]),
                            ),
                          ),
                      ]),
                    ),
                    const Spacer(),
                    Directionality(
                      textDirection: TextDirection.ltr,
                      child: TweenAnimationBuilder<double>(
                        tween: Tween(end: widget.coins.toDouble()),
                        duration: const Duration(milliseconds: 900),
                        curve: Curves.easeOutCubic,
                        builder: (_, v, __) => Text(_group(v.round()), style: RxText.score(52, color: Colors.white)),
                      ),
                    ),
                    const SizedBox(height: 4),
                    Directionality(
                      textDirection: TextDirection.ltr,
                      child: Text(widget.name.toUpperCase(), style: RxText.body(12.5, color: const Color(0xCCFFFFFF), weight: FontWeight.w800)),
                    ),
                    const SizedBox(height: 26),
                  ]),
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }

  static String _group(int n) {
    final t = '${n.abs()}';
    final b = StringBuffer(n < 0 ? '-' : '');
    for (var i = 0; i < t.length; i++) {
      if (i > 0 && (t.length - i) % 3 == 0) b.write(',');
      b.write(t[i]);
    }
    return b.toString();
  }
}

class _Spark extends CustomPainter {
  _Spark(this.v);
  final List<int> v;
  @override
  void paint(Canvas canvas, Size size) {
    final lo = v.reduce(math.min).toDouble(), hi = v.reduce(math.max).toDouble();
    final span = math.max(1.0, hi - lo);
    Offset at(int i) => Offset(size.width * i / (v.length - 1), size.height * (0.85 - 0.6 * (v[i] - lo) / span));
    final line = Path()..moveTo(at(0).dx, at(0).dy);
    for (var i = 1; i < v.length; i++) {
      final a = at(i - 1), b = at(i);
      line.cubicTo((a.dx + b.dx) / 2, a.dy, (a.dx + b.dx) / 2, b.dy, b.dx, b.dy);
    }
    final fill = Path.from(line)
      ..lineTo(size.width, size.height)
      ..lineTo(0, size.height)
      ..close();
    canvas.drawPath(fill, Paint()..shader = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Colors.white.withAlpha(55), Colors.white.withAlpha(0)]).createShader(Offset.zero & size));
    canvas.drawPath(line, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2
      ..color = Colors.white.withAlpha(170));
    canvas.drawCircle(at(v.length - 1), 3.5, Paint()..color = Colors.white);
  }

  @override
  bool shouldRepaint(_Spark old) => old.v != v;
}

/// A glass segmented control with a sliding light.
class _Segmented extends StatelessWidget {
  const _Segmented({required this.value, required this.options, required this.onChanged});
  final String value;
  final List<(String, String)> options;
  final ValueChanged<String> onChanged;
  @override
  Widget build(BuildContext context) {
    final i = options.indexWhere((o) => o.$1 == value);
    return Container(
      height: 44,
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(color: const Color(0x14FFFFFF), borderRadius: BorderRadius.circular(16), border: Border.all(color: const Color(0x1FFFFFFF))),
      child: LayoutBuilder(builder: (context, box) {
        final w = box.maxWidth / options.length;
        final rtl = Directionality.of(context) == TextDirection.rtl;
        return Stack(children: [
          AnimatedPositioned(
            duration: const Duration(milliseconds: 260),
            curve: Curves.easeOutCubic,
            left: rtl ? box.maxWidth - w * (i + 1) : w * i,
            top: 0,
            bottom: 0,
            width: w,
            child: Container(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(12),
                gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0x40FFFFFF), Color(0x1AFFFFFF)]),
                border: Border.all(color: const Color(0x40FFFFFF)),
              ),
            ),
          ),
          Row(children: [
            for (final o in options)
              Expanded(
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => onChanged(o.$1),
                  child: Center(
                    child: Text(o.$2, style: RxText.body(13, color: o.$1 == value ? Colors.white : RxColors.muted, weight: FontWeight.w800)),
                  ),
                ),
              ),
          ]),
        ]);
      }),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.icon, required this.color, required this.label, required this.amount});
  final IconData icon;
  final Color color;
  final String label;
  final int amount;
  @override
  Widget build(BuildContext context) {
    return Panel(
      padding: const EdgeInsets.all(14),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: RxText.body(12, color: RxColors.muted, weight: FontWeight.w700)),
            CoinAmount(amount, size: 15),
          ]),
        ),
      ]),
    );
  }
}

/// Deposit / withdraw: two bold buttons for every player.
class _MoneyButton extends StatelessWidget {
  const _MoneyButton({super.key, required this.icon, required this.label, required this.colors, required this.ink, required this.onTap});
  final IconData icon;
  final String label;
  final List<Color> colors;
  final Color ink;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        height: 56,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(18),
          gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: colors),
          border: Border.all(color: const Color(0x55FFFFFF)),
          boxShadow: [BoxShadow(color: colors.first.withAlpha(50), blurRadius: 16, offset: const Offset(0, 6))],
        ),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          Icon(icon, color: ink, size: 20),
          const SizedBox(width: 8),
          Text(label, style: RxText.body(16, color: ink, weight: FontWeight.w800)),
        ]),
      ),
    );
  }
}

/// Send / receive: big glass buttons under the card.
class _Action extends StatelessWidget {
  const _Action({super.key, required this.icon, required this.label, required this.onTap, this.filled = false});
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool filled;
  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        height: 56,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(18),
          gradient: filled
              ? const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF22C58B), Color(0xFF0E7C5A)])
              : const LinearGradient(colors: [Color(0x1AFFFFFF), Color(0x0AFFFFFF)]),
          border: Border.all(color: filled ? const Color(0x55FFFFFF) : const Color(0x22FFFFFF)),
        ),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          Text(label, style: RxText.body(15, color: Colors.white, weight: FontWeight.w800)),
        ]),
      ),
    );
  }
}

class _LedgerRow extends StatelessWidget {
  const _LedgerRow({required this.item, required this.at});
  final Map<String, dynamic> item;
  final DateTime at;

  static IconData _icon(String reason) {
    if (reason == 'escrow') return Icons.lock_clock_rounded;
    if (reason == 'prize') return Icons.emoji_events_rounded;
    if (reason.startsWith('refund') || reason == 'stake_adjust') return Icons.undo_rounded;
    if (reason == 'gift' || reason == 'award') return Icons.card_giftcard_rounded;
    if (reason == 'correction') return Icons.tune_rounded;
    if (reason == 'transfer') return Icons.swap_horiz_rounded;
    if (reason == 'purchase') return Icons.add_card_rounded;
    if (reason.startsWith('withdraw')) return Icons.account_balance_wallet_rounded;
    return Icons.swap_horiz_rounded;
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final amount = (item['amount'] ?? 0) as int;
    final reason = (item['reason'] ?? '') as String;
    final game = (item['game'] ?? '') as String;
    final note = (item['note'] ?? '') as String;
    final time = '${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}';
    final other = (item['with'] ?? '') as String;
    final tx = (item['tx'] ?? '') as String;
    final sub = [
      if (other.isNotEmpty) '${s.t(amount < 0 ? 'w_to' : 'w_from')} $other',
      if (game.isNotEmpty) gameLabel(context, game),
      if (note.isNotEmpty) note,
      time,
    ].join(' · ');
    final c = amount > 0 ? RxColors.win : RxColors.flare;
    return InkWell(
      onTap: tx.isEmpty ? null : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ReceiptScreen(tx: tx))),
      child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      child: Row(children: [
        Container(
          width: 38,
          height: 38,
          decoration: BoxDecoration(color: c.withAlpha(30), borderRadius: BorderRadius.circular(12)),
          child: Icon(_icon(reason), color: c, size: 20),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(s.t('r_$reason'), style: RxText.body(14, weight: FontWeight.w700)),
            Text(sub, style: RxText.body(12, color: RxColors.muted), maxLines: 1, overflow: TextOverflow.ellipsis),
          ]),
        ),
        CoinAmount(amount, size: 15, signed: true, color: amount > 0 ? RxColors.win : RxColors.bone),
      ]),
    ),
    );
  }
}
