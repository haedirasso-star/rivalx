import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../domino/domino_entry.dart';
import '../screens/challenge_screen.dart';
import '../screens/search_screen.dart';
import 'common.dart';

/// After an online match: play again with the same rival or a new one, at an amount the player
/// can change, or stop. The same rival gets an invite (the platform's player answers at once).
class RematchPanel extends StatefulWidget {
  const RematchPanel({super.key, required this.game, required this.matchId, required this.stake, this.freeOnly = false});

  /// games that are never played for dinars (dice): the amount stays free
  final bool freeOnly;
  final String game;
  final String matchId;
  final int stake;
  @override
  State<RematchPanel> createState() => _RematchPanelState();
}

class _RematchPanelState extends State<RematchPanel> {
  late int _stake = widget.stake;
  String _busy = '';

  static const _steps = [0, 1000, 2000, 5000, 10000, 25000, 50000, 100000];
  int get _min => AppScope.read(context).game(widget.game)?.minStake ?? 1000;

  void _bump(int dir) {
    HapticFeedback.selectionClick();
    final list = {..._steps, widget.stake}.where((x) => x == 0 || x >= _min).toList()..sort();
    final i = list.indexOf(_stake);
    final j = (i == -1 ? (list.length > 1 ? 1 : 0) : i + dir).clamp(0, list.length - 1);
    setState(() => _stake = list[j]);
  }

  Future<void> _type() async {
    final c = TextEditingController(text: _stake > 0 ? '$_stake' : '');
    final v = await showDialog<int>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: RxColors.surface,
        title: Text(ctx.s.t('rm_amount'), style: RxText.display(18)),
        content: TextField(
          controller: c,
          autofocus: true,
          keyboardType: TextInputType.number,
          textAlign: TextAlign.center,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(8)],
          style: RxText.score(26),
          decoration: InputDecoration(suffixText: ctx.s.t('iqd_short')),
        ),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx, int.tryParse(c.text) ?? 0), child: Text(ctx.s.t('ok')))],
      ),
    );
    if (v != null && mounted) setState(() => _stake = v);
  }

  Future<void> _go({required bool fresh}) async {
    final app = AppScope.read(context);
    if (_stake > app.coins) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('not_enough'))));
      return;
    }
    if (_stake != 0 && _stake < _min) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${context.s.t('min_stake')} ${fmtIqd(_min)} ${context.s.t('iqd_short')}')));
      return;
    }
    setState(() => _busy = fresh ? 'new' : 'same');
    try {
      final r = await app.rpc('challenge_rematch', {'matchId': widget.matchId, 'stake': _stake, if (fresh) 'fresh': true});
      await app.refreshProfile();
      if (!mounted) return;
      final ch = (r['challenge'] as Map).cast<String, dynamic>();
      final id = '${ch['id']}';
      final matchId = '${ch['matchId'] ?? ''}';
      if (r['matched'] == true && matchId.isNotEmpty) {
        await openInAppMatch(context, widget.game, matchId, replace: true);
      } else if (r['invited'] == true) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('rm_sent'))));
        Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => ChallengeScreen(id: id)));
      } else {
        Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => SearchScreen(id: id, game: widget.game, stake: _stake)));
      }
    } catch (e) {
      if (mounted) {
        setState(() => _busy = '');
        showError(context, e);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Container(
      constraints: const BoxConstraints(maxWidth: 380),
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(22),
        gradient: const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [Color(0xF21B1E26), Color(0xF2121418)]),
        border: Border.all(color: RxColors.gold.withAlpha(110)),
        boxShadow: const [BoxShadow(color: Color(0x66000000), blurRadius: 24, offset: Offset(0, 8))],
      ),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(s.t('rm_title'), textAlign: TextAlign.center, style: RxText.display(20)),
        const SizedBox(height: 10),
        // the amount: − / the amount (tap to type) / +
        if (widget.freeOnly)
          Container(
            height: 48,
            alignment: Alignment.center,
            decoration: BoxDecoration(color: const Color(0x14FFFFFF), borderRadius: BorderRadius.circular(14), border: Border.all(color: const Color(0x26FFFFFF))),
            child: Text(s.t('free_game'), style: RxText.display(18, color: RxColors.win)),
          )
        else
        Row(children: [
          _Round(icon: Icons.remove_rounded, onTap: () => _bump(-1)),
          Expanded(
            child: GestureDetector(
              onTap: _type,
              child: Container(
                height: 48,
                margin: const EdgeInsets.symmetric(horizontal: 10),
                alignment: Alignment.center,
                decoration: BoxDecoration(color: const Color(0x14FFFFFF), borderRadius: BorderRadius.circular(14), border: Border.all(color: const Color(0x26FFFFFF))),
                child: _stake == 0
                    ? Text(s.t('free_game'), style: RxText.display(18, color: RxColors.win))
                    : Row(mainAxisSize: MainAxisSize.min, textDirection: TextDirection.ltr, children: [
                        Text(fmtIqd(_stake), style: RxText.score(22, color: RxColors.gold)),
                        const SizedBox(width: 6),
                        Text(s.t('iqd_short'), style: RxText.body(14, color: RxColors.gold, weight: FontWeight.w800)),
                      ]),
              ),
            ),
          ),
          _Round(icon: Icons.add_rounded, onTap: () => _bump(1)),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: RxButton(key: const ValueKey('rm_same'), label: s.t('rm_same'), icon: Icons.replay_rounded, loading: _busy == 'same', onPressed: _busy.isEmpty ? () => _go(fresh: false) : null)),
          const SizedBox(width: 10),
          Expanded(child: RxButton(key: const ValueKey('rm_new'), label: s.t('rm_new'), icon: Icons.person_search_rounded, secondary: true, loading: _busy == 'new', onPressed: _busy.isEmpty ? () => _go(fresh: true) : null)),
        ]),
        const SizedBox(height: 6),
        TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(s.t('rm_quit'), style: RxText.body(14, color: RxColors.muted, weight: FontWeight.w700))),
      ]),
    );
  }
}

class _Round extends StatelessWidget {
  const _Round({required this.icon, required this.onTap});
  final IconData icon;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          width: 44,
          height: 44,
          decoration: BoxDecoration(shape: BoxShape.circle, color: const Color(0x1FFFFFFF), border: Border.all(color: const Color(0x33FFFFFF))),
          child: Icon(icon, color: RxColors.bone),
        ),
      );
}

/// The match result and, beside it (sideways) or under it, the play-again panel.
class ResultLayout extends StatelessWidget {
  const ResultLayout({super.key, required this.info, this.panel});
  final Widget info;
  final Widget? panel;
  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, box) {
      final wide = box.maxWidth > box.maxHeight;
      final p = panel;
      final body = p == null
          ? info
          : wide
              ? Row(mainAxisSize: MainAxisSize.min, children: [Flexible(child: info), const SizedBox(width: 28), Flexible(child: p)])
              : Column(mainAxisSize: MainAxisSize.min, children: [info, const SizedBox(height: 18), p]);
      return Center(child: SingleChildScrollView(padding: const EdgeInsets.all(20), child: body));
    });
  }
}
