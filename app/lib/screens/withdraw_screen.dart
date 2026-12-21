import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

const _blue = Color(0xFF3B82F6);
const _green = Color(0xFF10B981);
const _gold = Color(0xFFF5C451);

const _logos = {
  'zaincash': 'assets/pay/zain.png',
  'fib': 'assets/pay/fib.png',
  'superqi': 'assets/pay/qi.png',
  'asiacell': 'assets/pay/asiacell.png',
};

/// Withdraw: the player picks the amount and where to receive it (Zain Cash, SuperQi, FIB…),
/// writes the number and name, and confirms with the wallet PIN. The amount is held at once;
/// a treasurer sends the transfer and marks it paid, or rejects it and the amount comes back.
class WithdrawScreen extends StatefulWidget {
  const WithdrawScreen({super.key});
  @override
  State<WithdrawScreen> createState() => _WithdrawScreenState();
}

class _WithdrawScreenState extends State<WithdrawScreen> {
  Map<String, dynamic>? _info;
  bool _hasPin = true;
  List<Map<String, dynamic>> _orders = [];
  String _method = '';
  final _amount = TextEditingController();
  final _account = TextEditingController();
  final _name = TextEditingController();
  final _pin = TextEditingController();
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  @override
  void dispose() {
    _amount.dispose();
    _account.dispose();
    _name.dispose();
    _pin.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final app = AppScope.read(context);
    try {
      final info = await app.rpc('withdraw_info');
      final mine = await app.rpc('withdraw_mine');
      Map<String, dynamic>? w;
      try {
        w = await app.rpc('wallet_info');
      } catch (_) {}
      if (!mounted) return;
      setState(() {
        _info = info;
        _hasPin = w == null || w['hasPin'] == true;
        _orders = ((mine['orders'] ?? []) as List).cast<Map<String, dynamic>>();
        final methods = _methods;
        if (_method.isEmpty && methods.isNotEmpty) _method = '${methods.first['id']}';
      });
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  List<Map<String, dynamic>> get _methods => ((_info?['methods'] ?? []) as List).cast<Map<String, dynamic>>();
  int get _value => int.tryParse(_amount.text.replaceAll(RegExp(r'\D'), '')) ?? 0;
  int _n(String k) => ((_info?[k] ?? 0) as num).toInt();

  void _say(String key) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t(key))));

  Future<void> _send() async {
    final s = context.s;
    if (_info == null) return;
    if (!_hasPin) return _say('wd_need_pin');
    if (_value < _n('minIqd')) return _say('wd_below_min');
    if (_value > _n('maxIqd')) return _say('wd_above_max');
    if (_value > _n('balance')) return _say('wd_balance_low');
    if (_value > _n('leftToday')) return _say('wd_daily');
    if (!RegExp(r'^\+?[0-9]{6,24}$').hasMatch(_account.text.replaceAll(RegExp(r'[\s-]'), ''))) return _say('wd_account_bad');
    if (_name.text.trim().length < 3) return _say('wd_name_bad');
    if (_pin.text.length < 4) return _say('wd_pin');
    setState(() => _sending = true);
    final app = AppScope.read(context);
    try {
      final o = await app.rpc('withdraw_submit', {
        'amount': _value,
        'method': _method,
        'account': _account.text.trim(),
        'name': _name.text.trim(),
        'pin': _pin.text,
      });
      HapticFeedback.mediumImpact();
      _pin.clear();
      _amount.clear();
      await app.refreshProfile();
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (_) => AlertDialog(
          backgroundColor: RxColors.surface,
          title: Text(s.t('wd_sent'), style: RxText.display(18)),
          content: Text('${s.t('wd_sent_sub')}\n${o['id']}', textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted)),
          actions: [TextButton(onPressed: () => Navigator.pop(context), child: Text(s.t('ok')))],
        ),
      );
      _load();
    } catch (e) {
      if (!mounted) return;
      final m = e.toString();
      const map = {
        'wd_off': 'wd_off',
        'wd_below_min': 'wd_below_min',
        'wd_above_max': 'wd_above_max',
        'wd_daily': 'wd_daily',
        'wd_pending': 'wd_pending',
        'wd_balance': 'wd_balance_low',
        'wd_account': 'wd_account_bad',
        'wd_name': 'wd_name_bad',
        'w_pin_wrong': 'w_pin_wrong',
        'w_pin_locked': 'w_pin_locked',
        'w_pin_unset': 'wd_need_pin',
        'w_frozen': 'w_frozen',
        'w_too_new': 'w_too_new',
      };
      var text = s.t('error');
      for (final k in map.entries) {
        if (m.contains(k.key)) text = s.t(k.value);
      }
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
    }
    if (mounted) setState(() => _sending = false);
  }

  Future<void> _cancel(Map<String, dynamic> o) async {
    final s = context.s;
    final yes = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        backgroundColor: RxColors.surface,
        content: Text(s.t('wd_cancel_q'), style: RxText.body(15)),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: Text(s.t('cancel'))),
          TextButton(onPressed: () => Navigator.pop(context, true), child: Text(s.t('wd_cancel'), style: RxText.body(14, color: RxColors.flare, weight: FontWeight.w800))),
        ],
      ),
    );
    if (yes != true || !mounted) return;
    final app = AppScope.read(context);
    try {
      await app.rpc('withdraw_cancel', {'id': o['id']});
      await app.refreshProfile();
      _load();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final info = _info;
    return Scaffold(
      backgroundColor: RxColors.ink,
      appBar: AppBar(backgroundColor: Colors.transparent, title: Text(s.t('wd_title'), style: RxText.display(19)), centerTitle: true),
      body: info == null
          ? const Center(child: CircularProgressIndicator(color: _blue, strokeWidth: 2))
          : RefreshIndicator(
              color: _blue,
              backgroundColor: RxColors.surface,
              onRefresh: _load,
              child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.s, RxSpace.l, 40), children: [
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(22),
                    gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0x403B82F6), Color(0x143B82F6)]),
                    border: Border.all(color: _blue.withAlpha(110)),
                  ),
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(s.t('wd_balance'), style: RxText.body(12, color: RxColors.muted)),
                        const SizedBox(height: 2),
                        CoinAmount(app.coins, size: 24),
                      ]),
                    ),
                    Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                      Text('${s.t('wd_left_today')}', style: RxText.body(11, color: RxColors.muted)),
                      CoinAmount(_n('leftToday'), size: 14),
                      const SizedBox(height: 4),
                      Text('${s.t('wd_limits')} ${fmtIqd(_n('minIqd'))} – ${fmtIqd(_n('maxIqd'))}', style: RxText.body(11, color: RxColors.muted)),
                    ]),
                  ]),
                ),
                PlayThroughCard(info: info['playThrough'] as Map?),
                if (info['enabled'] == false) ...[
                  const SizedBox(height: RxSpace.l),
                  Panel(child: Text(s.t('wd_off'), style: RxText.body(14, color: RxColors.flare))),
                ] else ...[
                  const SizedBox(height: RxSpace.l),
                  Text(s.t('wd_amount'), style: RxText.label()),
                  const SizedBox(height: 6),
                  TextField(
                    key: const ValueKey('wd_amount'),
                    controller: _amount,
                    keyboardType: TextInputType.number,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(9)],
                    onChanged: (_) => setState(() {}),
                    style: RxText.score(24),
                    decoration: InputDecoration(hintText: fmtIqd(_n('minIqd')), suffixText: s.t('iqd')),
                  ),
                  const SizedBox(height: 6),
                  Wrap(spacing: 8, children: [
                    for (final q in const [10000, 25000, 50000, 100000])
                      if (q <= _n('balance'))
                        ActionChip(
                          onPressed: () => setState(() => _amount.text = '$q'),
                          backgroundColor: const Color(0x14FFFFFF),
                          side: const BorderSide(color: Color(0x22FFFFFF)),
                          shape: const StadiumBorder(),
                          label: Text(fmtIqd(q), style: RxText.score(14)),
                        ),
                    if (_n('balance') >= _n('minIqd'))
                      ActionChip(
                        onPressed: () => setState(() => _amount.text = '${[_n('balance'), _n('maxIqd'), _n('leftToday')].reduce((a, b) => a < b ? a : b)}'),
                        backgroundColor: _blue.withAlpha(30),
                        side: BorderSide(color: _blue.withAlpha(120)),
                        shape: const StadiumBorder(),
                        label: Text(s.isAr ? 'الكل' : 'All', style: RxText.body(13, weight: FontWeight.w800)),
                      ),
                  ]),
                  const SizedBox(height: RxSpace.l),
                  Text(s.t('wd_method'), style: RxText.label()),
                  const SizedBox(height: 8),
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
                              color: x['id'] == _method ? _blue.withAlpha(30) : const Color(0x0DFFFFFF),
                              border: Border.all(color: x['id'] == _method ? _blue : const Color(0x22FFFFFF), width: 1.4),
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
                  const SizedBox(height: 14),
                  TextField(
                    key: const ValueKey('wd_account'),
                    controller: _account,
                    keyboardType: TextInputType.phone,
                    style: RxText.mono(16),
                    decoration: InputDecoration(labelText: s.t('wd_account')),
                  ),
                  const SizedBox(height: 10),
                  TextField(controller: _name, style: RxText.body(15), decoration: InputDecoration(labelText: s.t('wd_name'))),
                  const SizedBox(height: 10),
                  TextField(
                    key: const ValueKey('wd_pin'),
                    controller: _pin,
                    obscureText: true,
                    keyboardType: TextInputType.number,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
                    style: RxText.mono(18),
                    decoration: InputDecoration(labelText: s.t('wd_pin'), helperText: _hasPin ? null : s.t('wd_need_pin')),
                  ),
                  const SizedBox(height: 10),
                  Text(s.t('wd_note'), style: RxText.body(12.5, color: RxColors.muted)),
                  const SizedBox(height: 16),
                  RxButton(label: s.t('wd_send'), loading: _sending, onPressed: _send),
                ],
                const SizedBox(height: RxSpace.xl),
                SectionLabel(s.t('wd_orders')),
                if (_orders.isEmpty)
                  Panel(child: Text(s.t('wd_no_orders'), style: RxText.body(14, color: RxColors.muted)))
                else
                  Panel(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Column(children: [
                      for (var i = 0; i < _orders.length; i++) ...[
                        if (i > 0) const Divider(indent: 16, endIndent: 16),
                        _WdRow(o: _orders[i], onCancel: () => _cancel(_orders[i])),
                      ],
                    ]),
                  ),
              ]),
            ),
    );
  }
}

class _WdRow extends StatelessWidget {
  const _WdRow({required this.o, required this.onCancel});
  final Map<String, dynamic> o;
  final VoidCallback onCancel;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final st = '${o['status']}';
    final c = st == 'paid' ? _green : (st == 'pending' ? _gold : RxColors.muted);
    final icon = st == 'paid' ? Icons.check_circle_rounded : (st == 'pending' ? Icons.schedule_rounded : Icons.undo_rounded);
    final note = '${o['note'] ?? ''}';
    final payRef = '${o['payRef'] ?? ''}';
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      child: Row(children: [
        Icon(icon, color: c, size: 26),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${s.t('wd_status_$st')} · ${o['methodLabel'] ?? ''}', style: RxText.body(14, weight: FontWeight.w800, color: c)),
            Directionality(textDirection: TextDirection.ltr, child: Text('${o['id']} · ${o['account'] ?? ''}', style: RxText.mono(12, color: RxColors.muted))),
            if (payRef.isNotEmpty) Text('${s.t('wd_pay_ref')}: $payRef', style: RxText.body(12.5, color: _green)),
            if (note.isNotEmpty) Text(note, style: RxText.body(12.5, color: RxColors.muted)),
            if (st == 'pending')
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: TextButton(
                  onPressed: onCancel,
                  style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(0, 30)),
                  child: Text(s.t('wd_cancel'), style: RxText.body(13, color: RxColors.flare, weight: FontWeight.w700)),
                ),
              ),
          ]),
        ),
        CoinAmount(-((o['amount'] ?? 0) as num).toInt(), size: 15, color: st == 'paid' ? RxColors.bone : RxColors.muted),
      ]),
    );
  }
}
