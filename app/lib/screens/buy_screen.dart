import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

const _green = Color(0xFF10B981);
const _gold = Color(0xFFF5C451);

const _logos = {
  'zaincash': 'assets/pay/zain.png',
  'fib': 'assets/pay/fib.png',
  'superqi': 'assets/pay/qi.png',
};

String _fmt(int n) {
  final s = n.abs().toString();
  final b = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) b.write(',');
    b.write(s[i]);
  }
  return (n < 0 ? '-' : '') + b.toString();
}

/// Deposit: every player picks the amount and the payment method, pays to the number shown,
/// then sends the transfer number and the receipt photo. A treasurer checks it and the dinars
/// arrive in the balance.
class BuyScreen extends StatefulWidget {
  const BuyScreen({super.key});
  @override
  State<BuyScreen> createState() => _BuyScreenState();
}

class _BuyScreenState extends State<BuyScreen> {
  Map<String, dynamic>? _info;
  List<Map<String, dynamic>> _orders = [];
  String _method = '';
  final _iqd = TextEditingController();
  final _ref = TextEditingController();
  final _phone = TextEditingController();
  final _payer = TextEditingController();
  Uint8List? _photo;
  bool _sending = false;
  // 0 wallet · 1 amount · 2 pay to · 3 receipt · 4 waiting for approval
  int _step = 0;
  Map<String, dynamic>? _sent;

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  @override
  void dispose() {
    _iqd.dispose();
    _ref.dispose();
    _phone.dispose();
    _payer.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    try {
      final info = await app.rpc('sales_info');
      final mine = await app.rpc('purchase_mine');
      if (!mounted) return;
      setState(() {
        _info = info;
        _orders = ((mine['orders'] ?? []) as List).cast<Map<String, dynamic>>();
        final methods = (info['methods'] as List).cast<Map<String, dynamic>>();
        if (_method.isEmpty && methods.isNotEmpty) _method = '${methods.first['id']}';
      });
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  List<Map<String, dynamic>> get _methods => ((_info?['methods'] ?? []) as List).cast<Map<String, dynamic>>();
  Map<String, dynamic>? get _m {
    for (final m in _methods) {
      if (m['id'] == _method) return m;
    }
    return null;
  }

  int get _amount => int.tryParse(_iqd.text.replaceAll(RegExp(r'\D'), '')) ?? 0;
  int get _coins => (_amount * ((_info?['rate'] ?? 1000) as int)) ~/ 1000;

  Future<void> _pick() async {
    // small enough for the server (a receipt stays readable at this size)
    final f = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 1000, imageQuality: 55);
    if (f == null) return;
    final bytes = await f.readAsBytes();
    if (!mounted) return;
    if (base64Encode(bytes).length > 315000) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('buy_photo_big'))));
      return;
    }
    setState(() => _photo = bytes);
  }

  Future<void> _send() async {
    final s = context.s;
    final m = _m;
    final info = _info;
    if (m == null || info == null) return;
    final card = m['kind'] == 'card';
    String? problem;
    if (_amount < (info['minIqd'] as int)) {
      problem = '${s.t('buy_min')} ${_fmt(info['minIqd'] as int)}';
    } else if (_ref.text.trim().isEmpty) {
      problem = s.t(card ? 'buy_need_card' : 'buy_need_ref');
    } else if (!card && _photo == null) {
      problem = s.t('buy_need_photo');
    }
    if (problem != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(problem)));
      return;
    }
    setState(() => _sending = true);
    try {
      final o = await AppScope.read(context).rpc('purchase_submit', {
        'method': _method,
        'iqd': _amount,
        'ref': _ref.text.trim(),
        'photo': _photo == null ? '' : base64Encode(_photo!),
        'phone': _phone.text.trim(),
        'payer': _payer.text.trim(),
      });
      HapticFeedback.mediumImpact();
      if (!mounted) return;
      _ref.clear();
      setState(() {
        _photo = null;
        _sent = o;
        _step = 4;
      });
      _load();
      _watch();
    } catch (e) {
      if (!mounted) return;
      final m = e.toString();
      const map = {
        'minimum': 'buy_min',
        'maximum': 'buy_max',
        'already sent': 'buy_dup',
        'photo': 'buy_need_photo',
        'card number': 'buy_bad_card',
        'transaction': 'buy_need_ref',
        'too many orders': 'buy_too_many',
      };
      String text = s.t('error');
      for (final k in map.entries) {
        if (m.contains(k.key)) text = s.t(k.value);
      }
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
    }
    if (mounted) setState(() => _sending = false);
  }

  Timer? _poll;

  // while the player waits, the order is checked every 10 seconds
  void _watch() {
    _poll?.cancel();
    _poll = Timer.periodic(const Duration(seconds: 10), (_) async {
      final id = _sent?['id'];
      if (id == null || !mounted) return;
      try {
        final mine = await AppScope.read(context).rpc('purchase_mine');
        final list = ((mine['orders'] ?? []) as List).cast<Map<String, dynamic>>();
        final o = list.where((x) => x['id'] == id).toList();
        if (!mounted || o.isEmpty) return;
        setState(() {
          _sent = o.first;
          _orders = list;
        });
        if (o.first['status'] == 'approved' || o.first['status'] == 'rejected') {
          _poll?.cancel();
          AppScope.read(context).refreshProfile();
          if (o.first['status'] == 'approved') HapticFeedback.heavyImpact();
        }
      } catch (_) {}
    });
  }

  void _go(int step) {
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() => _step = step);
  }

  void _next() {
    final s = context.s;
    final info = _info;
    if (info == null) return;
    if (_step == 1) {
      if (_amount < (info['minIqd'] as int)) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${s.t('buy_min')} ${_fmt(info['minIqd'] as int)}')));
        return;
      }
      if (_amount > (info['maxIqd'] as int)) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('buy_max'))));
        return;
      }
    }
    _go(_step + 1);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final info = _info;
    final titles = [s.t('dp_step_wallet'), s.t('dp_step_amount'), s.t('dp_step_pay'), s.t('dp_step_receipt'), s.t('dp_step_wait')];
    return PopScope(
      canPop: _step == 0 || _step == 4,
      onPopInvokedWithResult: (did, _) {
        if (!did) _go(_step - 1);
      },
      child: Scaffold(
        backgroundColor: RxColors.ink,
        appBar: AppBar(
          backgroundColor: Colors.transparent,
          centerTitle: true,
          title: Text(s.t('buy_title'), style: RxText.display(19)),
        ),
        body: info == null
            ? const Center(child: CircularProgressIndicator(color: _gold, strokeWidth: 2))
            : Column(children: [
                if (_step > 0 && _step < 4) _Steps(step: _step, titles: titles),
                Expanded(
                  child: AnimatedSwitcher(
                    duration: const Duration(milliseconds: 260),
                    transitionBuilder: (c, a) => FadeTransition(
                      opacity: a,
                      child: SlideTransition(position: Tween(begin: const Offset(0.06, 0), end: Offset.zero).animate(a), child: c),
                    ),
                    child: KeyedSubtree(key: ValueKey(_step), child: _page(context, info)),
                  ),
                ),
              ]),
      ),
    );
  }

  Widget _page(BuildContext context, Map<String, dynamic> info) {
    final s = context.s;
    final m = _m;
    final pad = const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.m, RxSpace.l, 40);
    switch (_step) {
      case 0:
        return RefreshIndicator(
          color: _gold,
          backgroundColor: RxColors.surface,
          onRefresh: _load,
          child: ListView(padding: pad, children: [
            Text(s.t('dp_pick_wallet'), style: RxText.display(22)),
            const SizedBox(height: 6),
            Text(s.t('buy_bar_sub'), style: RxText.body(13, color: RxColors.muted)),
            const SizedBox(height: RxSpace.l),
            if (_methods.isEmpty) Panel(child: Text(s.t('buy_no_methods'), style: RxText.body(14, color: RxColors.muted))),
            for (final x in _methods) ...[
              _WalletCard(
                key: ValueKey('dp_${x['id']}'),
                m: x,
                onTap: () {
                  if ('${x['number'] ?? ''}'.isEmpty) {
                    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('buy_no_methods'))));
                    return;
                  }
                  setState(() => _method = '${x['id']}');
                  _go(1);
                },
              ),
              const SizedBox(height: 12),
            ],
            const SizedBox(height: RxSpace.l),
            SectionLabel(s.t('buy_orders')),
            if (_orders.isEmpty)
              Panel(child: Text(s.t('buy_no_orders'), style: RxText.body(14, color: RxColors.muted)))
            else
              Panel(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Column(children: [
                  for (var i = 0; i < _orders.length; i++) ...[
                    if (i > 0) const Divider(indent: 16, endIndent: 16),
                    _OrderRow(o: _orders[i]),
                  ],
                ]),
              ),
          ]),
        );
      case 1:
        return ListView(padding: pad, children: [
          _WalletHeader(m: m),
          const SizedBox(height: RxSpace.xl),
          Text(s.t('buy_amount'), style: RxText.display(20)),
          const SizedBox(height: 10),
          TextField(
            key: const ValueKey('dp_amount'),
            controller: _iqd,
            autofocus: true,
            keyboardType: TextInputType.number,
            textAlign: TextAlign.center,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(9)],
            onChanged: (_) => setState(() {}),
            style: RxText.score(34),
            decoration: InputDecoration(hintText: _fmt(info['minIqd'] as int), suffixText: s.t('iqd')),
          ),
          const SizedBox(height: 10),
          Wrap(alignment: WrapAlignment.center, spacing: 8, runSpacing: 8, children: [
            for (final q in const [10000, 25000, 50000, 100000, 250000])
              ActionChip(
                onPressed: () => setState(() => _iqd.text = '$q'),
                backgroundColor: const Color(0x14FFFFFF),
                side: const BorderSide(color: Color(0x22FFFFFF)),
                shape: const StadiumBorder(),
                label: Text(_fmt(q), style: RxText.score(14)),
              ),
          ]),
          const SizedBox(height: 10),
          Center(child: Text('${s.t('buy_min')} ${_fmt(info['minIqd'] as int)} · ${s.t('wd_limits')} ${_fmt(info['maxIqd'] as int)}', style: RxText.body(12, color: RxColors.muted))),
          if (info['rate'] != 1000 && _amount > 0) ...[
            const SizedBox(height: 8),
            Center(child: Text('${s.t('buy_you_get')}: ${_fmt(_coins)}', style: RxText.body(14, color: _gold, weight: FontWeight.w800))),
          ],
          const SizedBox(height: RxSpace.xl),
          RxButton(label: s.t('next'), onPressed: _amount > 0 ? _next : null),
        ]);
      case 2:
        final number = '${m?['number'] ?? ''}';
        final name = '${m?['name'] ?? ''}';
        return ListView(padding: pad, children: [
          _WalletHeader(m: m),
          const SizedBox(height: RxSpace.xl),
          Text(s.t('dp_send_exactly'), style: RxText.body(14, color: RxColors.muted)),
          const SizedBox(height: 4),
          CoinAmount(_amount, size: 34),
          const SizedBox(height: RxSpace.l),
          _CopyBox(label: s.t('dp_to_number'), value: number, mono: true),
          const SizedBox(height: 10),
          _CopyBox(label: s.t('dp_to_name'), value: name),
          if ('${m?['note'] ?? ''}'.isNotEmpty) ...[
            const SizedBox(height: 10),
            Text('${m?['note']}', style: RxText.body(13, color: RxColors.muted)),
          ],
          const SizedBox(height: 14),
          Panel(child: Text(s.t('dp_pay_hint'), style: RxText.body(13, color: RxColors.muted))),
          const SizedBox(height: RxSpace.xl),
          RxButton(label: s.t('dp_i_paid'), onPressed: _next),
        ]);
      case 3:
        return ListView(padding: pad, children: [
          _WalletHeader(m: m, amount: _amount),
          const SizedBox(height: RxSpace.xl),
          Text(s.t('buy_photo'), style: RxText.display(18)),
          const SizedBox(height: 10),
          GestureDetector(
            onTap: _pick,
            child: Container(
              height: 190,
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(20),
                color: const Color(0x0DFFFFFF),
                border: Border.all(color: _photo == null ? const Color(0x33FFFFFF) : _green, width: 1.4),
              ),
              child: _photo == null
                  ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      const Icon(Icons.add_photo_alternate_rounded, color: _gold, size: 44),
                      const SizedBox(height: 8),
                      Text(s.t('dp_tap_photo'), style: RxText.body(14, color: RxColors.muted)),
                    ])
                  : Image.memory(_photo!, fit: BoxFit.cover, width: double.infinity),
            ),
          ),
          const SizedBox(height: 14),
          TextField(
            key: const ValueKey('dp_ref'),
            controller: _ref,
            keyboardType: TextInputType.text,
            style: RxText.mono(16),
            decoration: InputDecoration(labelText: s.t('buy_ref')),
          ),
          const SizedBox(height: 10),
          TextField(controller: _payer, style: RxText.body(15), decoration: InputDecoration(labelText: s.t('buy_payer'))),
          const SizedBox(height: RxSpace.xl),
          RxButton(label: s.t('buy_send'), loading: _sending, onPressed: _send),
        ]);
      default:
        final o = _sent ?? const {};
        final st = '${o['status'] ?? 'pending'}';
        final done = st == 'approved';
        final bad = st == 'rejected';
        final c = done ? _green : (bad ? RxColors.flare : _gold);
        return ListView(padding: pad, children: [
          const SizedBox(height: 30),
          Center(
            child: Container(
              width: 110,
              height: 110,
              decoration: BoxDecoration(shape: BoxShape.circle, color: c.withAlpha(30), border: Border.all(color: c, width: 2)),
              child: done
                  ? const Icon(Icons.check_rounded, color: _green, size: 60)
                  : bad
                      ? const Icon(Icons.close_rounded, color: RxColors.flare, size: 60)
                      : const Padding(padding: EdgeInsets.all(34), child: CircularProgressIndicator(color: _gold, strokeWidth: 3)),
            ),
          ),
          const SizedBox(height: 22),
          Center(child: Text(s.t(done ? 'buy_status_approved' : (bad ? 'buy_status_rejected' : 'dp_waiting')), style: RxText.display(22, color: c))),
          const SizedBox(height: 8),
          Center(child: CoinAmount(((o['iqd'] ?? _amount) as num).toInt(), size: 24)),
          const SizedBox(height: 8),
          Center(child: Text(done ? s.t('dp_done_sub') : (bad ? '${o['note'] ?? ''}' : s.t('buy_sent_sub')), textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted))),
          Center(child: Directionality(textDirection: TextDirection.ltr, child: Text('${o['id'] ?? ''}', style: RxText.mono(14, color: RxColors.muted)))),
          const SizedBox(height: RxSpace.xl),
          RxButton(
            label: s.t(done || bad ? 'ok' : 'dp_back_wallet'),
            onPressed: () => Navigator.of(context).maybePop(),
          ),
        ]);
    }
  }

  @override
  void deactivate() {
    _poll?.cancel();
    super.deactivate();
  }
}

/// Progress dots with the step's name.
class _Steps extends StatelessWidget {
  const _Steps({required this.step, required this.titles});
  final int step;
  final List<String> titles;
  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(RxSpace.l, 0, RxSpace.l, 6),
      child: Column(children: [
        Row(children: [
          for (var i = 1; i <= 3; i++) ...[
            Expanded(
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 250),
                height: 5,
                decoration: BoxDecoration(borderRadius: BorderRadius.circular(3), color: i <= step ? _gold : const Color(0x22FFFFFF)),
              ),
            ),
            if (i < 3) const SizedBox(width: 6),
          ],
        ]),
        const SizedBox(height: 6),
        Align(alignment: AlignmentDirectional.centerStart, child: Text('$step/3 · ${titles[step]}', style: RxText.body(12, color: RxColors.muted))),
      ]),
    );
  }
}

/// One big card per wallet on the first page.
class _WalletCard extends StatelessWidget {
  const _WalletCard({super.key, required this.m, required this.onTap});
  final Map<String, dynamic> m;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final ready = '${m['number'] ?? ''}'.isNotEmpty;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(22),
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF1B1B22), Color(0xFF111116)]),
          border: Border.all(color: const Color(0x22FFFFFF)),
        ),
        child: Row(children: [
          Container(
            width: 58,
            height: 58,
            padding: const EdgeInsets.all(5),
            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14)),
            child: _logos[m['id']] != null ? Image.asset(_logos[m['id']]!, fit: BoxFit.contain) : const Icon(Icons.payments_rounded, color: RxColors.ink),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${m['label']}', style: RxText.display(18)),
              const SizedBox(height: 2),
              Text(ready ? context.s.t('dp_tap_to_start') : context.s.t('buy_no_methods'), style: RxText.body(12.5, color: RxColors.muted)),
            ]),
          ),
          Icon(Directionality.of(context) == TextDirection.rtl ? Icons.chevron_left_rounded : Icons.chevron_right_rounded, color: RxColors.muted),
        ]),
      ),
    );
  }
}

class _WalletHeader extends StatelessWidget {
  const _WalletHeader({required this.m, this.amount = 0});
  final Map<String, dynamic>? m;
  final int amount;
  @override
  Widget build(BuildContext context) {
    final id = '${m?['id'] ?? ''}';
    return Row(children: [
      Container(
        width: 44,
        height: 44,
        padding: const EdgeInsets.all(4),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12)),
        child: _logos[id] != null ? Image.asset(_logos[id]!, fit: BoxFit.contain) : const Icon(Icons.payments_rounded, color: RxColors.ink),
      ),
      const SizedBox(width: 12),
      Expanded(child: Text('${m?['label'] ?? ''}', style: RxText.display(18))),
      if (amount > 0) CoinAmount(amount, size: 18),
    ]);
  }
}

class _CopyBox extends StatelessWidget {
  const _CopyBox({required this.label, required this.value, this.mono = false});
  final String label;
  final String value;
  final bool mono;
  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 12, 8, 12),
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), color: const Color(0x10F5C451), border: Border.all(color: const Color(0x55F5C451))),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: RxText.body(12, color: RxColors.muted)),
            const SizedBox(height: 2),
            Directionality(
              textDirection: mono ? TextDirection.ltr : Directionality.of(context),
              child: Text(value, style: mono ? RxText.score(24) : RxText.display(19)),
            ),
          ]),
        ),
        IconButton(
          onPressed: () {
            Clipboard.setData(ClipboardData(text: value));
            HapticFeedback.selectionClick();
            ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('copied'))));
          },
          icon: const Icon(Icons.copy_rounded, color: _gold),
        ),
      ]),
    );
  }
}

class _OrderRow extends StatelessWidget {
  const _OrderRow({required this.o});
  final Map<String, dynamic> o;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final st = '${o['status']}';
    final c = st == 'approved' ? _green : (st == 'rejected' ? RxColors.flare : _gold);
    final icon = st == 'approved' ? Icons.check_circle_rounded : (st == 'rejected' ? Icons.cancel_rounded : Icons.schedule_rounded);
    final note = '${o['note'] ?? ''}';
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      child: Row(children: [
        Icon(icon, color: c, size: 26),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${s.t('buy_status_$st')} · ${o['methodLabel'] ?? ''}', style: RxText.body(14, weight: FontWeight.w800, color: c)),
            Directionality(textDirection: TextDirection.ltr, child: Text('${o['id']} · ${_fmt((o['iqd'] ?? 0) as int)} IQD', style: RxText.mono(12, color: RxColors.muted))),
            if (note.isNotEmpty) Text(note, style: RxText.body(12.5, color: RxColors.muted)),
          ]),
        ),
        Directionality(textDirection: TextDirection.ltr, child: Text('+${_fmt((o['coins'] ?? 0) as int)}', style: RxText.score(17, color: st == 'approved' ? _green : RxColors.bone))),
      ]),
    );
  }
}
