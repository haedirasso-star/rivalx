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
  'asiacell': 'assets/pay/asiacell.png',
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

/// Celebrities buy balance here: pick the amount and the payment method, pay to the number
/// shown, then send the transfer number and the receipt photo. The owner checks it and the
/// balance arrives. Players never see this page.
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
      setState(() => _photo = null);
      await showDialog<void>(
        context: context,
        builder: (_) => AlertDialog(
          backgroundColor: RxColors.surface,
          icon: const Icon(Icons.schedule_rounded, color: _gold, size: 40),
          title: Text(s.t('buy_sent'), style: RxText.display(18)),
          content: Text('${s.t('buy_sent_sub')}\n${o['id']}', textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted)),
          actions: [TextButton(onPressed: () => Navigator.pop(context), child: Text(s.t('ok')))],
        ),
      );
      _load();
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

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final info = _info;
    final m = _m;
    final card = m?['kind'] == 'card';
    return Scaffold(
      backgroundColor: RxColors.ink,
      appBar: AppBar(backgroundColor: Colors.transparent, title: Text(s.t('buy_title'), style: RxText.display(19)), centerTitle: true),
      body: info == null
          ? const Center(child: CircularProgressIndicator(color: _gold, strokeWidth: 2))
          : RefreshIndicator(
              color: _gold,
              backgroundColor: RxColors.surface,
              onRefresh: _load,
              child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.s, RxSpace.l, 40), children: [
                // the rate, gold
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(22),
                    gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0x40F5C451), Color(0x14F5C451)]),
                    border: Border.all(color: _gold.withAlpha(110)),
                  ),
                  child: Row(children: [
                    const Icon(Icons.workspace_premium_rounded, color: _gold, size: 34),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(s.t('buy_creator'), style: RxText.body(15, weight: FontWeight.w800)),
                        Text('${_fmt(1000)} ${s.t('iqd')} = ${_fmt(info['rate'] as int)} ${s.t('buy_points')}', style: RxText.body(13, color: RxColors.muted)),
                      ]),
                    ),
                    Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                      Text(s.t('buy_balance'), style: RxText.body(11, color: RxColors.muted)),
                      Directionality(textDirection: TextDirection.ltr, child: Text(_fmt(app.coins), style: RxText.score(20))),
                    ]),
                  ]),
                ),
                const SizedBox(height: RxSpace.l),
                Text(s.t('buy_amount'), style: RxText.label()),
                const SizedBox(height: 6),
                TextField(
                  key: const ValueKey('buy_iqd'),
                  controller: _iqd,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(8)],
                  onChanged: (_) => setState(() {}),
                  style: RxText.score(24),
                  decoration: InputDecoration(hintText: _fmt(info['minIqd'] as int), suffixText: s.t('iqd')),
                ),
                const SizedBox(height: 6),
                Wrap(spacing: 8, children: [
                  for (final q in const [25000, 50000, 100000, 250000])
                    ActionChip(
                      onPressed: () => setState(() => _iqd.text = '$q'),
                      backgroundColor: const Color(0x14FFFFFF),
                      side: const BorderSide(color: Color(0x22FFFFFF)),
                      shape: const StadiumBorder(),
                      label: Text(_fmt(q), style: RxText.score(14)),
                    ),
                ]),
                const SizedBox(height: 6),
                Row(children: [
                  Text(s.t('buy_you_get'), style: RxText.body(13.5, color: RxColors.muted)),
                  const SizedBox(width: 6),
                  Directionality(textDirection: TextDirection.ltr, child: Text(_fmt(_coins), style: RxText.score(20, color: _green))),
                  const SizedBox(width: 4),
                  Text(s.t('buy_points'), style: RxText.body(13.5, color: RxColors.muted)),
                ]),
                const SizedBox(height: RxSpace.l),
                Text(s.t('buy_method'), style: RxText.label()),
                const SizedBox(height: 8),
                if (_methods.isEmpty) Panel(child: Text(s.t('buy_no_methods'), style: RxText.body(14, color: RxColors.muted))),
                GridView.count(
                  crossAxisCount: 2,
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  mainAxisSpacing: 10,
                  crossAxisSpacing: 10,
                  childAspectRatio: 2.4,
                  children: [
                    for (final x in _methods)
                      GestureDetector(
                        onTap: () => setState(() => _method = '${x['id']}'),
                        child: AnimatedContainer(
                          duration: const Duration(milliseconds: 200),
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(16),
                            color: x['id'] == _method ? _green.withAlpha(30) : const Color(0x0DFFFFFF),
                            border: Border.all(color: x['id'] == _method ? _green : const Color(0x22FFFFFF), width: 1.4),
                          ),
                          child: Row(children: [
                            Container(
                              width: 40,
                              height: 40,
                              padding: const EdgeInsets.all(3),
                              decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10)),
                              child: _logos[x['id']] != null ? Image.asset(_logos[x['id']]!, fit: BoxFit.contain) : const Icon(Icons.payments_rounded, color: RxColors.ink),
                            ),
                            const SizedBox(width: 8),
                            Expanded(child: Text('${x['label']}', maxLines: 2, style: RxText.body(13, weight: FontWeight.w800))),
                          ]),
                        ),
                      ),
                  ],
                ),
                if (m != null) ...[
                  const SizedBox(height: 12),
                  if (!card)
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(color: _green.withAlpha(22), borderRadius: BorderRadius.circular(16), border: Border.all(color: _green.withAlpha(90))),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(s.t('buy_pay_to'), style: RxText.body(12.5, color: RxColors.muted)),
                        const SizedBox(height: 4),
                        Row(children: [
                          Expanded(child: Directionality(textDirection: TextDirection.ltr, child: Text('${m['number']}', style: RxText.score(26)))),
                          IconButton(
                            onPressed: () {
                              Clipboard.setData(ClipboardData(text: '${m['number']}'));
                              ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('copied'))));
                            },
                            icon: const Icon(Icons.copy_rounded, color: _green),
                          ),
                        ]),
                        if ('${m['name'] ?? ''}'.isNotEmpty) Text('${s.t('buy_name')} ${m['name']}', style: RxText.body(13.5, weight: FontWeight.w700)),
                        if ('${m['note'] ?? ''}'.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${m['note']}', style: RxText.body(12.5, color: RxColors.muted))),
                      ]),
                    )
                  else
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(color: _gold.withAlpha(20), borderRadius: BorderRadius.circular(16), border: Border.all(color: _gold.withAlpha(90))),
                      child: Text(s.t('buy_card_hint'), style: RxText.body(13.5)),
                    ),
                  const SizedBox(height: 14),
                  TextField(
                    controller: _ref,
                    keyboardType: card ? TextInputType.number : TextInputType.text,
                    style: RxText.mono(16),
                    decoration: InputDecoration(labelText: s.t(card ? 'buy_card_no' : 'buy_ref'), prefixIcon: Icon(card ? Icons.sim_card_rounded : Icons.tag_rounded)),
                  ),
                  const SizedBox(height: 10),
                  Row(children: [
                    Expanded(child: TextField(controller: _payer, style: RxText.body(14), decoration: InputDecoration(labelText: s.t('buy_payer')))),
                    const SizedBox(width: 10),
                    Expanded(child: TextField(controller: _phone, keyboardType: TextInputType.phone, style: RxText.body(14), decoration: InputDecoration(labelText: s.t('buy_phone')))),
                  ]),
                  const SizedBox(height: 12),
                  GestureDetector(
                    onTap: _pick,
                    child: Container(
                      height: _photo == null ? 84 : 200,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(16),
                        color: const Color(0x0DFFFFFF),
                        border: Border.all(color: _photo == null ? const Color(0x33FFFFFF) : _green),
                      ),
                      clipBehavior: Clip.antiAlias,
                      child: _photo == null
                          ? Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                              const Icon(Icons.add_photo_alternate_rounded, color: RxColors.muted),
                              const SizedBox(width: 8),
                              Text(s.t(card ? 'buy_photo_card' : 'buy_photo'), style: RxText.body(14, weight: FontWeight.w700)),
                            ])
                          : Image.memory(_photo!, fit: BoxFit.cover, width: double.infinity),
                    ),
                  ),
                  const SizedBox(height: 16),
                  RxButton(label: s.t('buy_send'), loading: _sending, icon: Icons.send_rounded, onPressed: _send),
                ],
                const SizedBox(height: RxSpace.xl),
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
            ),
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
