import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

/// Treasury: look up any account, see whether its coins really exist on our servers,
/// and send a gift, award a winner or correct a mistake. Treasurers only.
class TreasuryScreen extends StatefulWidget {
  const TreasuryScreen({super.key});
  @override
  State<TreasuryScreen> createState() => _TreasuryScreenState();
}

class _TreasuryScreenState extends State<TreasuryScreen> {
  final _query = TextEditingController();
  Map<String, dynamic>? _account;
  Map<String, dynamic>? _audit;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (mounted) _loadAudit();
    });
  }

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  Future<void> _loadAudit() async {
    try {
      final res = await AppScope.read(context).rpc('treasury_audit');
      if (mounted) setState(() => _audit = res);
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _find() async {
    final q = _query.text.trim();
    if (q.isEmpty) return;
    FocusScope.of(context).unfocus();
    setState(() => _busy = true);
    try {
      final res = await AppScope.read(context).rpc('treasury_lookup', {'query': q});
      if (mounted) setState(() => _account = res);
    } catch (e) {
      if (mounted) {
        setState(() => _account = null);
        showError(context, e);
      }
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _send(String kind) async {
    final acc = _account;
    if (acc == null) return;
    final done = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _GrantSheet(kind: kind, userId: acc['userId'] as String, username: acc['username'] as String),
    );
    if (done == null || !mounted) return;
    final s = context.s;
    final entry = done['entry'] as Map;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(done['duplicate'] == true ? s.t('tr_duplicate') : '${s.t('tr_sent')} ${entry['balanceAfter']}'),
    ));
    _query.text = acc['userId'] as String;
    await _find();
    await _loadAudit();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final acc = _account;
    final audit = _audit;
    return Scaffold(
      appBar: AppBar(title: Text(s.t('treasury'))),
      body: RefreshIndicator(
        color: RxColors.flare,
        onRefresh: () async {
          if (_account != null) await _find();
          await _loadAudit();
        },
        child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.s, RxSpace.l, RxSpace.xxl), children: [
          Row(children: [
            Expanded(
              child: Directionality(
                textDirection: TextDirection.ltr,
                child: TextField(
                  controller: _query,
                  autocorrect: false,
                  style: RxText.mono(15),
                  textInputAction: TextInputAction.search,
                  onSubmitted: (_) => _find(),
                  decoration: InputDecoration(hintText: s.t('tr_search')),
                ),
              ),
            ),
            const SizedBox(width: RxSpace.s),
            SizedBox(width: 92, child: RxButton(label: s.t('tr_find'), loading: _busy, onPressed: _find)),
          ]),
          const SizedBox(height: RxSpace.l),

          if (acc != null) ...[
            Panel(
              accent: acc['verified'] == true ? null : RxColors.flare,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Avatar(name: acc['username'] as String, size: 44),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Directionality(
                        textDirection: TextDirection.ltr,
                        child: Text(acc['username'] as String, style: RxText.display(17)),
                      ),
                      GestureDetector(
                        onTap: () {
                          Clipboard.setData(ClipboardData(text: acc['userId'] as String));
                          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('copied'))));
                        },
                        child: Directionality(
                          textDirection: TextDirection.ltr,
                          child: Text(acc['userId'] as String, style: RxText.mono(10, color: RxColors.muted), overflow: TextOverflow.ellipsis),
                        ),
                      ),
                    ]),
                  ),
                ]),
                const Divider(height: 28),
                Text(s.t('tr_balance'), style: RxText.label()),
                const SizedBox(height: 6),
                CoinAmount((acc['coins'] ?? 0) as int, size: 30),
                const SizedBox(height: 10),
                Row(children: [
                  Icon(acc['verified'] == true ? Icons.verified_outlined : Icons.error_outline,
                      size: 16, color: acc['verified'] == true ? RxColors.win : RxColors.flare),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      acc['verified'] == true ? '${s.t('tr_verified')} · ${acc['ledgerEntries']}' : s.t('tr_mismatch'),
                      style: RxText.body(13, color: acc['verified'] == true ? RxColors.win : RxColors.flare),
                    ),
                  ),
                  Text('${s.t('trust')} ${acc['trust']}', style: RxText.body(12, color: RxColors.muted)),
                ]),
              ]),
            ),
            const SizedBox(height: RxSpace.m),
            Row(children: [
              Expanded(child: RxButton(label: s.t('tr_gift'), icon: Icons.card_giftcard, onPressed: () => _send('gift'))),
              const SizedBox(width: RxSpace.s),
              Expanded(child: RxButton(label: s.t('tr_award'), icon: Icons.emoji_events_outlined, onPressed: () => _send('award'))),
            ]),
            const SizedBox(height: RxSpace.s),
            RxButton(label: s.t('tr_correction'), secondary: true, onPressed: () => _send('correction')),
            const SizedBox(height: RxSpace.xl),
            SectionLabel(s.t('tr_recent')),
            Panel(
              padding: EdgeInsets.zero,
              child: Column(children: [
                for (final (i, r) in ((acc['recent'] ?? []) as List).indexed) ...[
                  if (i > 0) const Divider(),
                  _Row(
                    title: s.t('r_${r['reason']}'),
                    sub: [if ((r['note'] ?? '') != '') r['note'], if ((r['by'] ?? '') != '') '${s.t('tr_by')} ${r['by']}'].join(' · '),
                    amount: (r['amount'] ?? 0) as int,
                    at: (r['at'] ?? 0) as int,
                  ),
                ],
              ]),
            ),
            const SizedBox(height: RxSpace.xl),
          ],

          if (audit != null) ...[
            SectionLabel(s.t('tr_audit')),
            Panel(
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(s.t('tr_today'), style: RxText.label()),
                    const SizedBox(height: 4),
                    Text('${audit['myGrantedToday']} / ${audit['dailyCap']}', style: RxText.mono(15)),
                  ]),
                ),
                Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  Text(s.t('tr_limits'), style: RxText.label()),
                  const SizedBox(height: 4),
                  Text('${audit['maxPerGrant']}', style: RxText.mono(15)),
                ]),
              ]),
            ),
            const SizedBox(height: RxSpace.s),
            Panel(
              padding: EdgeInsets.zero,
              child: Column(children: [
                for (final (i, e) in ((audit['entries'] ?? []) as List).indexed) ...[
                  if (i > 0) const Divider(),
                  _Row(
                    title: '${s.t('r_${e['kind']}')} · ${e['username']}',
                    sub: '${e['note']} · ${s.t('tr_by')} ${e['byName']}',
                    amount: (e['amount'] ?? 0) as int,
                    at: ((e['at'] ?? 0) as int) ~/ 1000,
                  ),
                ],
              ]),
            ),
          ],
        ]),
      ),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.title, required this.sub, required this.amount, required this.at});
  final String title;
  final String sub;
  final int amount;
  final int at; // unix seconds

  @override
  Widget build(BuildContext context) {
    final t = DateTime.fromMillisecondsSinceEpoch(at * 1000).toLocal();
    final when = '${t.month}/${t.day} ${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: RxSpace.l, vertical: RxSpace.m),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: RxText.body(14, weight: FontWeight.w600)),
            if (sub.isNotEmpty) Text(sub, style: RxText.body(12, color: RxColors.muted), maxLines: 2, overflow: TextOverflow.ellipsis),
            Directionality(textDirection: TextDirection.ltr, child: Text(when, style: RxText.mono(11, color: RxColors.muted))),
          ]),
        ),
        Directionality(
          textDirection: TextDirection.ltr,
          child: CoinAmount(amount, size: 15, signed: true, color: amount > 0 ? RxColors.win : RxColors.bone),
        ),
      ]),
    );
  }
}

class _GrantSheet extends StatefulWidget {
  const _GrantSheet({required this.kind, required this.userId, required this.username});
  final String kind;
  final String userId;
  final String username;
  @override
  State<_GrantSheet> createState() => _GrantSheetState();
}

class _GrantSheetState extends State<_GrantSheet> {
  final _amount = TextEditingController();
  final _note = TextEditingController();
  bool _busy = false;
  // One id per sheet: pressing confirm twice, or retrying after a network error, can never pay twice.
  final String _requestId = 'app-${DateTime.now().millisecondsSinceEpoch}-${Random.secure().nextInt(1 << 32).toRadixString(36)}';

  @override
  void dispose() {
    _amount.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final amount = int.tryParse(_amount.text.trim().replaceAll(' ', ''));
    if (amount == null || amount == 0) return;
    setState(() => _busy = true);
    try {
      final res = await AppScope.read(context).rpc('treasury_grant', {
        'userId': widget.userId,
        'amount': amount,
        'kind': widget.kind,
        'note': _note.text.trim(),
        'requestId': _requestId,
      });
      if (mounted) Navigator.of(context).pop(res);
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final correction = widget.kind == 'correction';
    return Padding(
      padding: EdgeInsets.fromLTRB(RxSpace.xl, RxSpace.xl, RxSpace.xl, RxSpace.xl + MediaQuery.of(context).viewInsets.bottom),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('${s.t('tr_${widget.kind}')} · ${widget.username}', style: RxText.display(20)),
        const SizedBox(height: RxSpace.l),
        Directionality(
          textDirection: TextDirection.ltr,
          child: TextField(
            controller: _amount,
            autofocus: true,
            keyboardType: TextInputType.numberWithOptions(signed: correction),
            style: RxText.mono(24),
            decoration: InputDecoration(hintText: s.t('tr_amount')),
          ),
        ),
        if (correction) ...[
          const SizedBox(height: 6),
          Text(s.t('tr_correction_hint'), style: RxText.body(12, color: RxColors.muted)),
        ],
        const SizedBox(height: RxSpace.m),
        TextField(controller: _note, maxLength: 200, style: RxText.body(15), decoration: InputDecoration(hintText: s.t('tr_note'))),
        const SizedBox(height: RxSpace.m),
        RxButton(label: s.t('tr_confirm'), loading: _busy, onPressed: _submit),
      ]),
    );
  }
}
