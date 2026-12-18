import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:share_plus/share_plus.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

/// The wallet's own green, shared by every wallet screen.
const _green = Color(0xFF10B981);
const _greenDeep = Color(0xFF064E3B);

String _spaced(String id) => id.length == 9 ? '${id.substring(0, 3)} ${id.substring(3, 6)} ${id.substring(6)}' : id;

String _fmt(int n) {
  final s = n.abs().toString();
  final b = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) b.write(',');
    b.write(s[i]);
  }
  return (n < 0 ? '-' : '') + b.toString();
}

String _requestId() {
  final r = math.Random.secure();
  return 'tx${DateTime.now().millisecondsSinceEpoch.toRadixString(36)}${List.generate(6, (_) => r.nextInt(36).toRadixString(36)).join()}';
}

/// A screen with the wallet's dark-green glow behind it.
class _WalletPage extends StatelessWidget {
  const _WalletPage({required this.title, required this.child});
  final String title;
  final Widget child;
  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: RxColors.ink,
      body: Stack(children: [
        Positioned(
          top: -160,
          left: -80,
          right: -80,
          height: 420,
          child: DecoratedBox(
            decoration: BoxDecoration(gradient: RadialGradient(colors: [_green.withAlpha(70), _green.withAlpha(0)])),
          ),
        ),
        SafeArea(
          child: Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 4, 8, 0),
              child: Row(children: [
                IconButton(onPressed: () => Navigator.of(context).maybePop(), icon: const Icon(Icons.arrow_back_rounded, color: RxColors.bone)),
                Expanded(child: Text(title, textAlign: TextAlign.center, style: RxText.display(19))),
                const SizedBox(width: 48),
              ]),
            ),
            Expanded(child: child),
          ]),
        ),
      ]),
    );
  }
}

// ---------------------------------------------------------------- send

/// Send coins to a wallet number: type or paste the number, see who it belongs to,
/// choose the amount, confirm with the PIN, get the receipt.
class SendScreen extends StatefulWidget {
  const SendScreen({super.key, this.initialId = ''});
  final String initialId;
  @override
  State<SendScreen> createState() => _SendScreenState();
}

class _SendScreenState extends State<SendScreen> {
  final _id = TextEditingController();
  final _note = TextEditingController();
  Map<String, dynamic>? _info; // wallet_info
  Map<String, dynamic>? _to; // wallet_lookup
  String? _lookupError;
  bool _looking = false;
  String _amount = '';
  int _seq = 0;

  @override
  void initState() {
    super.initState();
    _id.text = widget.initialId;
    _id.addListener(_onId);
    Future.microtask(() async {
      try {
        final info = await AppScope.read(context).rpc('wallet_info');
        if (mounted) setState(() => _info = info);
      } catch (_) {}
      if (widget.initialId.isNotEmpty) _onId();
    });
  }

  @override
  void dispose() {
    _id.dispose();
    _note.dispose();
    super.dispose();
  }

  String get _digits => _id.text.replaceAll(RegExp(r'\D'), '');

  Future<void> _onId() async {
    final d = _digits;
    if (d.length != 9) {
      if (_to != null || _lookupError != null) setState(() { _to = null; _lookupError = null; });
      return;
    }
    if (_to != null && _to!['walletId'] == d) return;
    final seq = ++_seq;
    setState(() => _looking = true);
    try {
      final card = await AppScope.read(context).rpc('wallet_lookup', {'walletId': d});
      if (!mounted || seq != _seq) return;
      HapticFeedback.selectionClick();
      setState(() { _to = card; _lookupError = null; });
    } catch (e) {
      if (!mounted || seq != _seq) return;
      final m = e.toString();
      setState(() { _to = null; _lookupError = m.contains('w_self') ? 'w_self' : 'w_not_found'; });
    }
    if (mounted && seq == _seq) setState(() => _looking = false);
  }

  Future<void> _paste() async {
    final c = await Clipboard.getData('text/plain');
    final d = (c?.text ?? '').replaceAll(RegExp(r'\D'), '');
    if (d.length >= 9) _id.text = d.substring(0, 9);
  }

  int get _value => int.tryParse(_amount) ?? 0;

  void _key(String k) {
    HapticFeedback.lightImpact();
    setState(() {
      if (k == '<') {
        if (_amount.isNotEmpty) _amount = _amount.substring(0, _amount.length - 1);
      } else if (_amount.length < 7 && !(_amount.isEmpty && k == '0')) {
        _amount += k;
      }
    });
  }

  String? _amountProblem(int coins) {
    final v = _value;
    if (v <= 0) return null;
    if (v > coins) return 'w_not_enough';
    final info = _info;
    if (info != null) {
      if (v > ((info['perTransferMax'] ?? 1 << 30) as num)) return 'w_over_max';
      if (v + ((info['sentToday'] ?? 0) as num) > ((info['dailyMax'] ?? 1 << 30) as num)) return 'w_daily';
    }
    return null;
  }

  Future<void> _continue() async {
    final app = AppScope.read(context);
    final s = context.s;
    if (_info != null && _info!['p2p'] == false) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('w_off'))));
      return;
    }
    if (_info != null && _info!['hasPin'] != true) {
      final ok = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const PinSetupScreen()));
      if (ok != true || !mounted) return;
      _info = {...?_info, 'hasPin': true};
    }
    if (!mounted) return;
    final receipt = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      showDragHandle: false,
      backgroundColor: Colors.transparent,
      builder: (_) => AppScope(
        state: app,
        child: _ConfirmSheet(to: _to!, amount: _value, note: _note.text.trim()),
      ),
    );
    if (receipt == null || !mounted) return;
    unawaited(app.refreshProfile());
    await Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => ReceiptScreen(receipt: receipt, fresh: true)));
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final problem = _amountProblem(app.coins);
    final ready = _to != null && _value > 0 && problem == null;
    final info = _info;
    final left = info == null || info['creator'] == true ? null : ((info['dailyMax'] ?? 0) as num).toInt() - ((info['sentToday'] ?? 0) as num).toInt();
    return _WalletPage(
      title: s.t('w_send'),
      child: Column(children: [
        Expanded(
          child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.m, RxSpace.l, RxSpace.l), children: [
            // the number
            Text(s.t('w_to_wallet'), style: RxText.label()),
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.fromLTRB(16, 4, 6, 4),
              decoration: BoxDecoration(
                color: const Color(0x0FFFFFFF),
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: _to != null ? _green : (_lookupError != null ? RxColors.flare : const Color(0x22FFFFFF)), width: 1.4),
              ),
              child: Directionality(
                textDirection: TextDirection.ltr,
                child: Row(children: [
                  Text('ID', style: RxText.score(18, color: RxColors.muted)),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextField(
                      key: const ValueKey('send_id'),
                      controller: _id,
                      keyboardType: TextInputType.number,
                      inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(9)],
                      style: RxText.score(24),
                      decoration: const InputDecoration(border: InputBorder.none, enabledBorder: InputBorder.none, focusedBorder: InputBorder.none, filled: false, hintText: '000000000'),
                    ),
                  ),
                  if (_looking)
                    const Padding(padding: EdgeInsets.all(12), child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: _green)))
                  else
                    IconButton(onPressed: _paste, icon: const Icon(Icons.content_paste_rounded, color: RxColors.muted)),
                ]),
              ),
            ),
            const SizedBox(height: 12),
            AnimatedSwitcher(
              duration: const Duration(milliseconds: 280),
              child: _to != null
                  ? _RecipientCard(key: ValueKey(_to!['walletId']), card: _to!)
                  : _lookupError != null
                      ? Padding(
                          key: const ValueKey('err'),
                          padding: const EdgeInsets.symmetric(vertical: 6),
                          child: Row(children: [
                            const Icon(Icons.error_outline_rounded, color: RxColors.flare, size: 18),
                            const SizedBox(width: 6),
                            Text(s.t(_lookupError!), style: RxText.body(13.5, color: RxColors.flare, weight: FontWeight.w700)),
                          ]),
                        )
                      : const SizedBox(key: ValueKey('none'), height: 0),
            ),
            if (_to != null) ...[
              const SizedBox(height: RxSpace.l),
              // the amount
              Center(
                child: Directionality(
                  textDirection: TextDirection.ltr,
                  child: Text(_amount.isEmpty ? '0' : _fmt(_value), style: RxText.score(56, color: _amount.isEmpty ? RxColors.muted : (problem == null ? RxColors.bone : RxColors.flare))),
                ),
              ),
              Center(
                child: Text(
                  problem != null ? s.t(problem) : '${s.t('w_available')} ${_fmt(app.coins)}${left != null ? '  ·  ${s.t('w_left_today')} ${_fmt(math.max(0, left))}' : ''}',
                  style: RxText.body(12.5, color: problem != null ? RxColors.flare : RxColors.muted, weight: FontWeight.w700),
                ),
              ),
              const SizedBox(height: 12),
              Wrap(alignment: WrapAlignment.center, spacing: 8, children: [
                for (final q in const [50, 100, 250, 500])
                  ActionChip(
                    onPressed: () => setState(() => _amount = '$q'),
                    backgroundColor: const Color(0x14FFFFFF),
                    side: const BorderSide(color: Color(0x22FFFFFF)),
                    shape: const StadiumBorder(),
                    label: Text(_fmt(q), style: RxText.score(15)),
                  ),
              ]),
              const SizedBox(height: 10),
              TextField(
                controller: _note,
                maxLength: 80,
                style: RxText.body(14),
                decoration: InputDecoration(hintText: s.t('w_note_hint'), counterText: '', prefixIcon: const Icon(Icons.edit_note_rounded)),
              ),
            ],
          ]),
        ),
        if (_to != null) _NumPad(onKey: _key),
        Padding(
          padding: const EdgeInsets.fromLTRB(RxSpace.l, 6, RxSpace.l, RxSpace.l),
          child: SizedBox(
            width: double.infinity,
            child: _GreenButton(key: const ValueKey('send_continue'), label: s.t('w_continue'), onTap: ready ? _continue : null),
          ),
        ),
      ]),
    );
  }
}

/// Who the coins go to: picture, name, the check mark, the number.
class _RecipientCard extends StatelessWidget {
  const _RecipientCard({super.key, required this.card, this.compact = false});
  final Map<String, dynamic> card;
  final bool compact;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final name = '${card['username'] ?? ''}';
    final verified = card['verified'] == true;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(20),
        gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [_green.withAlpha(46), _greenDeep.withAlpha(30)]),
        border: Border.all(color: _green.withAlpha(110)),
      ),
      child: Row(children: [
        Avatar(name: name, avatar: '${card['avatar'] ?? ''}', size: compact ? 44 : 54, ring: _green),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Flexible(
                child: Directionality(
                  textDirection: TextDirection.ltr,
                  child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(17, weight: FontWeight.w800)),
                ),
              ),
              if (verified) ...[const SizedBox(width: 5), const Icon(Icons.verified_rounded, color: RxColors.sky, size: 18)],
              if (card['creator'] == true) ...[const SizedBox(width: 4), const Icon(Icons.workspace_premium_rounded, color: Color(0xFFF5C451), size: 18)],
            ]),
            const SizedBox(height: 2),
            Directionality(textDirection: TextDirection.ltr, child: Text('ID ${_spaced('${card['walletId'] ?? ''}')}', style: RxText.mono(13, color: RxColors.muted))),
          ]),
        ),
        if (!compact)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
            decoration: BoxDecoration(color: _green.withAlpha(40), borderRadius: BorderRadius.circular(20)),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              const Icon(Icons.check_rounded, size: 15, color: _green),
              const SizedBox(width: 3),
              Text(s.t('w_found'), style: RxText.body(11.5, color: _green, weight: FontWeight.w800)),
            ]),
          ),
      ]),
    );
  }
}

class _NumPad extends StatelessWidget {
  const _NumPad({required this.onKey});
  final void Function(String) onKey;
  @override
  Widget build(BuildContext context) {
    Widget key(String k) => Expanded(
          child: InkWell(
            key: ValueKey('key_$k'),
            borderRadius: BorderRadius.circular(16),
            onTap: () => onKey(k),
            child: SizedBox(
              height: 54,
              child: Center(
                child: k == '<' ? const Icon(Icons.backspace_outlined, color: RxColors.bone, size: 22) : Text(k, style: RxText.score(26)),
              ),
            ),
          ),
        );
    return Directionality(
      textDirection: TextDirection.ltr,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
        child: Column(children: [
          for (final row in const [
            ['1', '2', '3'],
            ['4', '5', '6'],
            ['7', '8', '9'],
          ])
            Row(children: [for (final k in row) key(k)]),
          Row(children: [const Expanded(child: SizedBox()), key('0'), key('<')]),
        ]),
      ),
    );
  }
}

class _GreenButton extends StatelessWidget {
  const _GreenButton({super.key, required this.label, this.onTap, this.loading = false, this.icon});
  final String label;
  final VoidCallback? onTap;
  final bool loading;
  final IconData? icon;
  @override
  Widget build(BuildContext context) {
    final on = onTap != null && !loading;
    return AnimatedOpacity(
      duration: const Duration(milliseconds: 200),
      opacity: on ? 1 : 0.45,
      child: GestureDetector(
        onTap: on ? onTap : null,
        child: Container(
          height: 56,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(18),
            gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF22C58B), Color(0xFF0E7C5A)]),
            border: Border.all(color: const Color(0x55FFFFFF)),
            boxShadow: on ? [BoxShadow(color: _green.withAlpha(70), blurRadius: 18, offset: const Offset(0, 6))] : null,
          ),
          child: Center(
            child: loading
                ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.2, color: Colors.white))
                : Row(mainAxisSize: MainAxisSize.min, children: [
                    if (icon != null) ...[Icon(icon, color: Colors.white, size: 20), const SizedBox(width: 8)],
                    Text(label, style: RxText.body(16, color: Colors.white, weight: FontWeight.w800)),
                  ]),
          ),
        ),
      ),
    );
  }
}

/// The last look before sending, then the PIN. Returns the receipt.
class _ConfirmSheet extends StatefulWidget {
  const _ConfirmSheet({required this.to, required this.amount, required this.note});
  final Map<String, dynamic> to;
  final int amount;
  final String note;
  @override
  State<_ConfirmSheet> createState() => _ConfirmSheetState();
}

class _ConfirmSheetState extends State<_ConfirmSheet> {
  final _rid = _requestId();
  bool _pinStep = false;
  String _pin = '';
  bool _sending = false;
  String? _error;
  int _shake = 0;

  Future<void> _send() async {
    setState(() { _sending = true; _error = null; });
    try {
      final r = await AppScope.read(context).rpc('wallet_transfer', {
        'to': widget.to['walletId'],
        'amount': widget.amount,
        'pin': _pin,
        'note': widget.note,
        'requestId': _rid,
      });
      HapticFeedback.heavyImpact();
      if (mounted) Navigator.of(context).pop(r);
    } catch (e) {
      final m = e.toString();
      final code = RegExp(r'w_[a-z_]+').firstMatch(m)?.group(0) ?? 'error';
      HapticFeedback.vibrate();
      if (mounted) setState(() { _sending = false; _pin = ''; _error = code; _shake++; });
    }
  }

  void _key(String k) {
    if (_sending) return;
    HapticFeedback.lightImpact();
    setState(() {
      _error = null;
      if (k == '<') {
        if (_pin.isNotEmpty) _pin = _pin.substring(0, _pin.length - 1);
      } else if (_pin.length < 6) {
        _pin += k;
      }
    });
    if (_pin.length == 6) _send();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    return Container(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).padding.bottom + 12),
      decoration: BoxDecoration(
        color: RxColors.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
        border: Border(top: BorderSide(color: _green.withAlpha(120))),
      ),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        const SizedBox(height: 10),
        Container(width: 42, height: 4, decoration: BoxDecoration(color: const Color(0x33FFFFFF), borderRadius: BorderRadius.circular(2))),
        const SizedBox(height: 14),
        Text(s.t(_pinStep ? 'w_enter_pin' : 'w_confirm'), style: RxText.display(18)),
        const SizedBox(height: 14),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
          child: Column(children: [
            Directionality(textDirection: TextDirection.ltr, child: Text(_fmt(widget.amount), style: RxText.score(44))),
            const SizedBox(height: 10),
            _RecipientCard(card: widget.to, compact: true),
            if (!_pinStep) ...[
              const SizedBox(height: 10),
              _line(s.t('w_from'), '${app.username}  ·  ${_spaced(app.walletId)}'),
              if (widget.note.isNotEmpty) _line(s.t('w_note'), widget.note),
              _line(s.t('w_after'), _fmt(app.coins - widget.amount)),
              const SizedBox(height: 8),
              Row(children: [
                const Icon(Icons.info_outline_rounded, size: 15, color: RxColors.muted),
                const SizedBox(width: 6),
                Expanded(child: Text(s.t('w_final'), style: RxText.body(12, color: RxColors.muted))),
              ]),
            ],
          ]),
        ),
        const SizedBox(height: 14),
        if (!_pinStep)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: RxSpace.l),
            child: _GreenButton(key: const ValueKey('confirm_send'), label: s.t('w_send_now'), icon: Icons.lock_rounded, onTap: () => setState(() => _pinStep = true)),
          )
        else ...[
          TweenAnimationBuilder<double>(
            key: ValueKey(_shake),
            tween: Tween(begin: _shake == 0 ? 0 : 1, end: 0),
            duration: const Duration(milliseconds: 420),
            builder: (_, v, ch) => Transform.translate(offset: Offset(math.sin(v * math.pi * 6) * 10 * v, 0), child: ch),
            child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              for (var i = 0; i < 6; i++)
                AnimatedContainer(
                  duration: const Duration(milliseconds: 150),
                  margin: const EdgeInsets.symmetric(horizontal: 7),
                  width: 15,
                  height: 15,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: i < _pin.length ? (_error != null ? RxColors.flare : _green) : Colors.transparent,
                    border: Border.all(color: _error != null ? RxColors.flare : const Color(0x66FFFFFF), width: 1.6),
                  ),
                ),
            ]),
          ),
          SizedBox(
            height: 26,
            child: Center(
              child: _sending
                  ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: _green))
                  : Text(_error != null ? s.t(_error!) : '', style: RxText.body(12.5, color: RxColors.flare, weight: FontWeight.w700)),
            ),
          ),
          _NumPad(onKey: _key),
        ],
      ]),
    );
  }

  Widget _line(String a, String b) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Row(children: [
          Text(a, style: RxText.body(13, color: RxColors.muted)),
          const SizedBox(width: 12),
          Expanded(child: Text(b, textAlign: TextAlign.end, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(13.5, weight: FontWeight.w700))),
        ]),
      );
}

// ---------------------------------------------------------------- PIN

/// Makes (or changes) the 6-digit PIN that every transfer asks for.
class PinSetupScreen extends StatefulWidget {
  const PinSetupScreen({super.key, this.change = false});
  final bool change;
  @override
  State<PinSetupScreen> createState() => _PinSetupScreenState();
}

class _PinSetupScreenState extends State<PinSetupScreen> {
  late int _step = widget.change ? 0 : 1; // 0 old, 1 new, 2 repeat
  late bool _hasOld = widget.change;
  String _old = '', _first = '', _pin = '';
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    // "change" from the account page: if there is no PIN yet, go straight to making one
    if (widget.change) {
      Future.microtask(() async {
        try {
          final info = await AppScope.read(context).rpc('wallet_info');
          if (mounted && info['hasPin'] != true) {
            setState(() {
              _hasOld = false;
              _step = 1;
            });
          }
        } catch (_) {}
      });
    }
  }

  Future<void> _done() async {
    if (_step == 0) {
      setState(() { _old = _pin; _pin = ''; _step = 1; });
      return;
    }
    if (_step == 1) {
      if (RegExp(r'^(\d)\1+$').hasMatch(_pin) || '0123456789'.contains(_pin) || '9876543210'.contains(_pin)) {
        setState(() { _error = 'w_pin_weak'; _pin = ''; });
        return;
      }
      setState(() { _first = _pin; _pin = ''; _step = 2; });
      return;
    }
    if (_pin != _first) {
      setState(() { _error = 'w_pin_mismatch'; _pin = ''; _step = 1; _first = ''; });
      return;
    }
    setState(() => _busy = true);
    try {
      await AppScope.read(context).rpc('wallet_pin_set', {'pin': _pin, if (_hasOld) 'oldPin': _old});
      HapticFeedback.mediumImpact();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('w_pin_saved'))));
      Navigator.of(context).pop(true);
    } catch (e) {
      final code = RegExp(r'w_[a-z_]+').firstMatch(e.toString())?.group(0) ?? 'error';
      if (mounted) setState(() { _busy = false; _error = code; _pin = ''; _step = _hasOld ? 0 : 1; _first = ''; });
    }
  }

  void _key(String k) {
    if (_busy) return;
    HapticFeedback.lightImpact();
    setState(() {
      _error = null;
      if (k == '<') {
        if (_pin.isNotEmpty) _pin = _pin.substring(0, _pin.length - 1);
      } else if (_pin.length < 6) {
        _pin += k;
      }
    });
    if (_pin.length == 6) _done();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final title = s.t(const ['w_pin_old', 'w_pin_new', 'w_pin_again'][_step]);
    return _WalletPage(
      title: s.t('w_pin_title'),
      child: Column(children: [
        const Spacer(),
        Container(
          width: 76,
          height: 76,
          decoration: BoxDecoration(shape: BoxShape.circle, color: _green.withAlpha(36), border: Border.all(color: _green.withAlpha(140))),
          child: const Icon(Icons.shield_rounded, color: _green, size: 38),
        ),
        const SizedBox(height: 18),
        Text(title, style: RxText.display(20)),
        const SizedBox(height: 6),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 40),
          child: Text(s.t('w_pin_why'), textAlign: TextAlign.center, style: RxText.body(13, color: RxColors.muted)),
        ),
        const SizedBox(height: 22),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          for (var i = 0; i < 6; i++)
            AnimatedContainer(
              duration: const Duration(milliseconds: 150),
              margin: const EdgeInsets.symmetric(horizontal: 7),
              width: 15,
              height: 15,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: i < _pin.length ? _green : Colors.transparent,
                border: Border.all(color: const Color(0x66FFFFFF), width: 1.6),
              ),
            ),
        ]),
        SizedBox(
          height: 34,
          child: Center(
            child: _busy
                ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: _green))
                : Text(_error != null ? s.t(_error!) : '', style: RxText.body(13, color: RxColors.flare, weight: FontWeight.w700)),
          ),
        ),
        const Spacer(),
        _NumPad(onKey: _key),
        const SizedBox(height: 18),
      ]),
    );
  }
}

// ---------------------------------------------------------------- receipt

/// A transfer's receipt: who, to whom, how much, when, the number. Can be shared as a picture.
class ReceiptScreen extends StatefulWidget {
  const ReceiptScreen({super.key, this.receipt, this.tx, this.fresh = false});
  final Map<String, dynamic>? receipt;
  final String? tx;
  final bool fresh; // just sent: play the tick
  @override
  State<ReceiptScreen> createState() => _ReceiptScreenState();
}

class _ReceiptScreenState extends State<ReceiptScreen> {
  final _shot = GlobalKey();
  Map<String, dynamic>? _r;
  bool _sharing = false;

  @override
  void initState() {
    super.initState();
    _r = widget.receipt;
    if (_r == null && widget.tx != null) {
      Future.microtask(() async {
        try {
          final r = await AppScope.read(context).rpc('wallet_receipt', {'tx': widget.tx});
          if (mounted) setState(() => _r = r);
        } catch (e) {
          if (mounted) showError(context, e);
        }
      });
    }
  }

  Future<void> _share() async {
    setState(() => _sharing = true);
    try {
      final boundary = _shot.currentContext!.findRenderObject() as RenderRepaintBoundary;
      final image = await boundary.toImage(pixelRatio: 3);
      final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
      if (bytes != null) {
        await Share.shareXFiles([XFile.fromData(bytes.buffer.asUint8List(), mimeType: 'image/png', name: 'RivalX-${_r!['tx']}.png')]);
      }
    } catch (_) {}
    if (mounted) setState(() => _sharing = false);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final r = _r;
    if (r == null) {
      return const _WalletPage(title: '', child: Center(child: CircularProgressIndicator(color: _green, strokeWidth: 2)));
    }
    final incoming = r['direction'] == 'in';
    return _WalletPage(
      title: s.t('w_receipt'),
      child: Column(children: [
        Expanded(
          child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.s, RxSpace.l, RxSpace.l), children: [
            RepaintBoundary(key: _shot, child: _ReceiptCard(r: r, incoming: incoming, fresh: widget.fresh)),
          ]),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(RxSpace.l, 0, RxSpace.l, RxSpace.l),
          child: Row(children: [
            Expanded(
              child: OutlinedButton.icon(
                style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(56), side: const BorderSide(color: Color(0x33FFFFFF)), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18))),
                onPressed: () {
                  Clipboard.setData(ClipboardData(text: '${r['tx']}'));
                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('copied'))));
                },
                icon: const Icon(Icons.copy_rounded, color: RxColors.bone, size: 18),
                label: Text(s.t('w_copy_tx'), style: RxText.body(14, weight: FontWeight.w800)),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(child: _GreenButton(label: s.t('w_share'), icon: Icons.ios_share_rounded, loading: _sharing, onTap: _share)),
          ]),
        ),
      ]),
    );
  }
}

class _ReceiptCard extends StatelessWidget {
  const _ReceiptCard({required this.r, required this.incoming, required this.fresh});
  final Map<String, dynamic> r;
  final bool incoming;
  final bool fresh;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final from = (r['from'] ?? {}) as Map;
    final to = (r['to'] ?? {}) as Map;
    final raw = r['at'];
    final at = DateTime.fromMillisecondsSinceEpoch(raw is num ? raw.toInt() : DateTime.now().millisecondsSinceEpoch).toLocal();
    String two(int n) => n.toString().padLeft(2, '0');
    final when = '${at.year}/${two(at.month)}/${two(at.day)}  ${two(at.hour)}:${two(at.minute)}:${two(at.second)}';
    final note = '${r['note'] ?? ''}';
    final after = r['senderBalanceAfter'];
    final gift = r['kind'] == 'gift';

    Widget party(String label, Map p) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Row(children: [
            Avatar(name: '${p['username'] ?? ''}', avatar: '${p['avatar'] ?? ''}', size: 40, ring: const Color(0x33FFFFFF)),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(label, style: RxText.body(11.5, color: RxColors.muted)),
                Row(children: [
                  Flexible(
                    child: Directionality(
                      textDirection: TextDirection.ltr,
                      child: Text('${p['username'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(15, weight: FontWeight.w800)),
                    ),
                  ),
                  if (p['verified'] == true) ...[const SizedBox(width: 4), const Icon(Icons.verified_rounded, color: RxColors.sky, size: 15)],
                ]),
              ]),
            ),
            Directionality(textDirection: TextDirection.ltr, child: Text(_spaced('${p['walletId'] ?? ''}'), style: RxText.mono(13, color: RxColors.muted))),
          ]),
        );

    Widget line(String a, String b, {bool mono = false}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(children: [
            Text(a, style: RxText.body(13, color: RxColors.muted)),
            const SizedBox(width: 12),
            Expanded(
              child: Directionality(
                textDirection: mono ? TextDirection.ltr : Directionality.of(context),
                child: Text(b, textAlign: mono ? TextAlign.start : TextAlign.end, style: mono ? RxText.mono(13.5) : RxText.body(13.5, weight: FontWeight.w700)),
              ),
            ),
          ]),
        );

    return Container(
      decoration: BoxDecoration(color: RxColors.surface, borderRadius: BorderRadius.circular(26), border: Border.all(color: const Color(0x1AFFFFFF))),
      clipBehavior: Clip.antiAlias,
      child: Column(children: [
        // top: tick, words, amount
        Container(
          width: double.infinity,
          padding: const EdgeInsets.fromLTRB(20, 26, 20, 24),
          decoration: const BoxDecoration(
            gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF16A06D), Color(0xFF0A5C43)]),
          ),
          child: Column(children: [
            _Tick(play: fresh),
            const SizedBox(height: 12),
            Text(s.t(incoming ? (gift ? 'w_got_gift' : 'w_received') : 'w_sent_ok'), style: RxText.display(20, color: Colors.white)),
            const SizedBox(height: 6),
            Directionality(
              textDirection: TextDirection.ltr,
              child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                Text('${incoming ? '+' : ''}${_fmt((r['amount'] ?? 0) as int)}', style: RxText.score(46, color: Colors.white)),
              ]),
            ),
          ]),
        ),
        // the torn edge
        SizedBox(height: 14, width: double.infinity, child: CustomPaint(painter: _Perforation())),
        Padding(
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 18),
          child: Column(children: [
            party(s.t('w_from'), from),
            const Divider(height: 8),
            party(s.t('w_to'), to),
            const Divider(height: 18),
            line(s.t('w_tx'), '${r['tx'] ?? ''}', mono: true),
            line(s.t('w_when'), when, mono: true),
            line(s.t('w_type'), s.t(gift ? 'r_gift' : 'r_transfer')),
            if (note.isNotEmpty) line(s.t('w_note'), note),
            if (after is num) line(s.t('w_after'), _fmt(after.toInt()), mono: true),
            const SizedBox(height: 14),
            Row(children: [
              Directionality(
                textDirection: TextDirection.ltr,
                child: Row(children: [
                  Text('RIVAL', style: RxText.score(15, color: RxColors.muted)),
                  Text('X', style: RxText.score(16, color: RxColors.flare)),
                ]),
              ),
              const Spacer(),
              const Icon(Icons.verified_user_rounded, size: 15, color: _green),
              const SizedBox(width: 5),
              Text(s.t('w_secured'), style: RxText.body(11.5, color: _green, weight: FontWeight.w800)),
            ]),
          ]),
        ),
      ]),
    );
  }
}

/// A circle that fills and a tick that draws itself.
class _Tick extends StatelessWidget {
  const _Tick({required this.play});
  final bool play;
  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: play ? 0 : 1, end: 1),
      duration: const Duration(milliseconds: 900),
      curve: Curves.easeOutCubic,
      builder: (_, v, __) => SizedBox(width: 68, height: 68, child: CustomPaint(painter: _TickPainter(v))),
    );
  }
}

class _TickPainter extends CustomPainter {
  _TickPainter(this.t);
  final double t;
  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final r = size.width / 2;
    canvas.drawCircle(c, r * (0.6 + 0.4 * math.min(1, t * 1.6)), Paint()..color = Colors.white.withAlpha((40 * math.min(1, t * 2)).round()));
    canvas.drawArc(Rect.fromCircle(center: c, radius: r - 2), -math.pi / 2, math.pi * 2 * math.min(1, t * 1.4), false,
        Paint()
          ..color = Colors.white
          ..style = PaintingStyle.stroke
          ..strokeWidth = 3
          ..strokeCap = StrokeCap.round);
    final k = ((t - 0.45) / 0.55).clamp(0.0, 1.0);
    if (k <= 0) return;
    final a = Offset(size.width * 0.29, size.height * 0.52);
    final b = Offset(size.width * 0.44, size.height * 0.66);
    final d = Offset(size.width * 0.72, size.height * 0.37);
    final path = Path()..moveTo(a.dx, a.dy);
    if (k < 0.4) {
      final p = Offset.lerp(a, b, k / 0.4)!;
      path.lineTo(p.dx, p.dy);
    } else {
      path.lineTo(b.dx, b.dy);
      final p = Offset.lerp(b, d, (k - 0.4) / 0.6)!;
      path.lineTo(p.dx, p.dy);
    }
    canvas.drawPath(
        path,
        Paint()
          ..color = Colors.white
          ..style = PaintingStyle.stroke
          ..strokeWidth = 4.5
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round);
  }

  @override
  bool shouldRepaint(_TickPainter old) => old.t != t;
}

/// Half-circles cut along the receipt like a torn ticket.
class _Perforation extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final bg = Paint()..color = const Color(0xFF0A5C43);
    canvas.drawRect(Rect.fromLTWH(0, 0, size.width, size.height / 2), bg);
    final hole = Paint()..color = RxColors.surface;
    const step = 16.0;
    for (var x = step / 2; x < size.width; x += step) {
      canvas.drawCircle(Offset(x, size.height / 2), 6, hole);
    }
    canvas.drawRect(Rect.fromLTWH(0, size.height / 2, size.width, size.height / 2), hole);
  }

  @override
  bool shouldRepaint(_Perforation old) => false;
}

// ---------------------------------------------------------------- receive

/// My number and its QR code, to show or share with whoever is sending.
class ReceiveScreen extends StatelessWidget {
  const ReceiveScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final id = app.walletId;
    return _WalletPage(
      title: s.t('w_receive'),
      child: ListView(padding: const EdgeInsets.all(RxSpace.l), children: [
        const SizedBox(height: 10),
        Center(child: Avatar(name: app.username, avatar: app.avatar, size: 72, ring: _green)),
        const SizedBox(height: 8),
        Center(child: Directionality(textDirection: TextDirection.ltr, child: Text(app.username, style: RxText.body(18, weight: FontWeight.w800)))),
        const SizedBox(height: 18),
        Center(
          child: Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(24), boxShadow: [BoxShadow(color: _green.withAlpha(60), blurRadius: 30)]),
            child: QrImageView(
              data: 'rivalx:wallet:$id',
              size: 210,
              eyeStyle: const QrEyeStyle(eyeShape: QrEyeShape.square, color: Color(0xFF06281E)),
              dataModuleStyle: const QrDataModuleStyle(dataModuleShape: QrDataModuleShape.circle, color: Color(0xFF06281E)),
            ),
          ),
        ),
        const SizedBox(height: 20),
        Center(child: Text(s.t('w_my_id'), style: RxText.label())),
        const SizedBox(height: 4),
        Center(child: Directionality(textDirection: TextDirection.ltr, child: Text(_spaced(id), style: RxText.score(34)))),
        const SizedBox(height: 22),
        Row(children: [
          Expanded(
            child: OutlinedButton.icon(
              style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(56), side: const BorderSide(color: Color(0x33FFFFFF)), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18))),
              onPressed: () {
                Clipboard.setData(ClipboardData(text: id));
                ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('copied'))));
              },
              icon: const Icon(Icons.copy_rounded, color: RxColors.bone, size: 18),
              label: Text(s.t('w_copy_id'), style: RxText.body(14, weight: FontWeight.w800)),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: _GreenButton(
              label: s.t('w_share'),
              icon: Icons.ios_share_rounded,
              onTap: () => Share.share('${s.t('w_share_id_text')} $id'),
            ),
          ),
        ]),
        const SizedBox(height: 16),
        Text(s.t('w_receive_hint'), textAlign: TextAlign.center, style: RxText.body(12.5, color: RxColors.muted)),
      ]),
    );
  }
}
