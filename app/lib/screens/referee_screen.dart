import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

/// Referees see disputed challenges with both reports and evidence, and decide.
class RefereeScreen extends StatefulWidget {
  const RefereeScreen({super.key});
  @override
  State<RefereeScreen> createState() => _RefereeScreenState();
}

class _RefereeScreenState extends State<RefereeScreen> {
  List<Map<String, dynamic>> _items = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (mounted) _load();
    });
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await AppScope.read(context).rpc('admin_disputes');
      if (mounted) setState(() => _items = (res['challenges'] as List).cast<Map<String, dynamic>>());
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _resolve(String id, String winnerId) async {
    try {
      await AppScope.read(context).rpc('admin_resolve', {'id': id, 'winnerId': winnerId});
      HapticFeedback.mediumImpact();
      _load();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Scaffold(
      appBar: AppBar(title: Text(s.t('referee_panel'))),
      body: RefreshIndicator(
        color: RxColors.flare,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(RxSpace.l), children: [
          if (_loading && _items.isEmpty)
            const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator(color: RxColors.flare, strokeWidth: 2)))
          else if (_items.isEmpty)
            Panel(child: Text(s.t('no_disputes'), style: RxText.body(14, color: RxColors.muted)))
          else
            for (final c in _items) ...[_card(c), const SizedBox(height: RxSpace.m)],
        ]),
      ),
    );
  }

  Widget _card(Map<String, dynamic> c) {
    final s = context.s;
    final creator = c['creator'] as Map;
    final opponent = c['opponent'] as Map;
    final reports = (c['reports'] ?? {}) as Map;
    Widget reportLine(Map player) {
      final r = reports[player['userId']] as Map?;
      final claimsWin = r != null && r['winnerId'] == player['userId'];
      final link = (r?['evidenceUrl'] ?? '') as String;
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${player['username']} ${r == null ? '—' : s.t(claimsWin ? 'claims_win' : 'claims_loss')}', style: RxText.body(14, weight: FontWeight.w600)),
          if ((r?['note'] ?? '').toString().isNotEmpty) Text('"${r!['note']}"', style: RxText.body(13, color: RxColors.muted)),
          if (link.isNotEmpty)
            GestureDetector(
              onTap: () {
                Clipboard.setData(ClipboardData(text: link));
                ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${s.t('copied')}: $link')));
              },
              child: Text(link, style: RxText.body(12, color: RxColors.gold), maxLines: 1, overflow: TextOverflow.ellipsis),
            ),
        ]),
      );
    }

    return Panel(
      accent: RxColors.gold,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          GameGlyph(c['game'] as String, size: 36),
          const SizedBox(width: 10),
          Expanded(child: Text(s.gameName(c['game'] as String), style: RxText.display(15))),
          CoinAmount((c['prize'] ?? 0) as int, size: 14),
        ]),
        const Divider(height: 24),
        reportLine(creator),
        reportLine(opponent),
        const SizedBox(height: RxSpace.m),
        Text(s.t('award_to'), style: RxText.label()),
        const SizedBox(height: 8),
        Row(children: [
          Expanded(child: RxButton(label: creator['username'] as String, secondary: true, onPressed: () => _resolve(c['id'] as String, creator['userId'] as String))),
          const SizedBox(width: 8),
          Expanded(child: RxButton(label: opponent['username'] as String, secondary: true, onPressed: () => _resolve(c['id'] as String, opponent['userId'] as String))),
        ]),
        const SizedBox(height: 8),
        TextButton(onPressed: () => _resolve(c['id'] as String, 'void'), child: Text(s.t('void'), style: RxText.body(13, color: RxColors.muted))),
      ]),
    );
  }
}
