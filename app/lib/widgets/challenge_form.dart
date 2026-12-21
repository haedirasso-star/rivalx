import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import 'common.dart';

/// The entry, typed by hand: any whole amount of dinars, with a few quick picks and the prize.
class StakeField extends StatefulWidget {
  const StakeField({super.key, required this.value, required this.onChanged, this.fee = 10});
  final int value;
  final ValueChanged<int> onChanged;
  final int fee;
  @override
  State<StakeField> createState() => _StakeFieldState();
}

class _StakeFieldState extends State<StakeField> {
  late final TextEditingController _c = TextEditingController(text: widget.value > 0 ? '${widget.value}' : '');

  @override
  void didUpdateWidget(StakeField old) {
    super.didUpdateWidget(old);
    final now = int.tryParse(_c.text) ?? 0;
    if (widget.value != now) _c.text = widget.value > 0 ? '${widget.value}' : '';
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final v = widget.value;
    final prize = v * 2 - (v * 2 * widget.fee ~/ 100);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      TextField(
        key: const ValueKey('stake_field'),
        controller: _c,
        keyboardType: TextInputType.number,
        textAlign: TextAlign.center,
        inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(8)],
        onChanged: (t) => widget.onChanged(int.tryParse(t) ?? 0),
        style: RxText.score(30),
        decoration: InputDecoration(hintText: s.t('stake_type_hint'), suffixText: s.t('iqd_short')),
      ),
      const SizedBox(height: 8),
      Wrap(alignment: WrapAlignment.center, spacing: 8, runSpacing: 8, children: [
        for (final q in const [1000, 5000, 10000, 25000, 50000])
          GestureDetector(
            onTap: () {
              HapticFeedback.selectionClick();
              widget.onChanged(q);
            },
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 140),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(20),
                color: v == q ? fade(RxColors.flare, 0.18) : const Color(0x10FFFFFF),
                border: Border.all(color: v == q ? RxColors.flare : const Color(0x22FFFFFF)),
              ),
              child: Text(fmtIqd(q), style: RxText.mono(13, color: v == q ? RxColors.flare : RxColors.bone)),
            ),
          ),
      ]),
      const SizedBox(height: 12),
      Row(children: [
        Text('${s.t('prize')}  ', style: RxText.body(13, color: RxColors.muted)),
        CoinAmount(prize, size: 16, color: RxColors.flare),
        const Spacer(),
        Text('${s.t('wd_balance')} ', style: RxText.body(12, color: RxColors.muted)),
        CoinAmount(app.coins, size: 13, color: v > app.coins ? RxColors.flare : RxColors.muted),
      ]),
    ]);
  }
}

/// A player found by name or ID.
class PickedPlayer {
  PickedPlayer(this.raw);
  final Map<String, dynamic> raw;
  String get userId => '${raw['userId']}';
  String get username => '${raw['username'] ?? ''}';
  String get name => '${raw['displayName'] ?? raw['username'] ?? ''}';
  String get walletId => '${raw['walletId'] ?? ''}';
  String get avatar => '${raw['avatar'] ?? ''}';
  bool get online => raw['online'] == true;
}

/// Opens a search for a rival by name or ID; returns the one tapped.
Future<PickedPlayer?> pickPlayer(BuildContext context) {
  return showModalBottomSheet<PickedPlayer>(
    context: context,
    isScrollControlled: true,
    backgroundColor: RxColors.surface,
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
    builder: (_) => const _PlayerSearch(),
  );
}

class _PlayerSearch extends StatefulWidget {
  const _PlayerSearch();
  @override
  State<_PlayerSearch> createState() => _PlayerSearchState();
}

class _PlayerSearchState extends State<_PlayerSearch> {
  final _q = TextEditingController();
  Timer? _debounce;
  List<PickedPlayer> _found = [];
  bool _busy = false;
  String _asked = '';

  @override
  void dispose() {
    _debounce?.cancel();
    _q.dispose();
    super.dispose();
  }

  void _changed(String t) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () => _search(t.trim()));
  }

  Future<void> _search(String q) async {
    if (q.length < 2) {
      setState(() {
        _found = [];
        _asked = '';
      });
      return;
    }
    setState(() => _busy = true);
    try {
      final r = await AppScope.read(context).rpc('player_search', {'q': q});
      if (!mounted) return;
      setState(() {
        _found = ((r['players'] ?? []) as List).cast<Map>().map((m) => PickedPlayer(m.cast<String, dynamic>())).toList();
        _asked = q;
      });
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Padding(
      padding: EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, RxSpace.l + MediaQuery.of(context).viewInsets.bottom),
      child: SizedBox(
        height: MediaQuery.of(context).size.height * 0.62,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(s.t('find_rival'), style: RxText.display(20)),
          const SizedBox(height: 4),
          Text(s.t('find_rival_sub'), style: RxText.body(13, color: RxColors.muted)),
          const SizedBox(height: 12),
          TextField(
            key: const ValueKey('player_q'),
            controller: _q,
            autofocus: true,
            onChanged: _changed,
            textInputAction: TextInputAction.search,
            onSubmitted: (t) => _search(t.trim()),
            style: RxText.body(16),
            decoration: InputDecoration(
              hintText: s.t('find_rival_hint'),
              prefixIcon: const Icon(Icons.search_rounded),
              suffixIcon: _busy ? const Padding(padding: EdgeInsets.all(14), child: SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))) : null,
            ),
          ),
          const SizedBox(height: 10),
          Expanded(
            child: _found.isEmpty
                ? Center(child: Text(_asked.isEmpty ? '' : s.t('no_players_found'), style: RxText.body(14, color: RxColors.muted)))
                : ListView.separated(
                    itemCount: _found.length,
                    separatorBuilder: (_, __) => const Divider(height: 1),
                    itemBuilder: (_, i) {
                      final p = _found[i];
                      return ListTile(
                        contentPadding: const EdgeInsets.symmetric(horizontal: 4),
                        onTap: () => Navigator.of(context).pop(p),
                        leading: Stack(children: [
                          Avatar(avatar: p.avatar, name: p.name, size: 44),
                          if (p.online)
                            const PositionedDirectional(
                              end: 0,
                              bottom: 0,
                              child: CircleAvatar(radius: 6, backgroundColor: Color(0xFF10B981)),
                            ),
                        ]),
                        title: Text(p.name, style: RxText.body(15, weight: FontWeight.w800)),
                        subtitle: Directionality(
                          textDirection: TextDirection.ltr,
                          child: Text('@${p.username} · ID ${p.walletId}', textAlign: s.isAr ? TextAlign.right : TextAlign.left, style: RxText.mono(12, color: RxColors.muted)),
                        ),
                        trailing: Text(s.t('challenge_him'), style: RxText.body(13, color: RxColors.flare, weight: FontWeight.w800)),
                      );
                    },
                  ),
          ),
        ]),
      ),
    );
  }
}

/// A private match for one player: the stake is held now, and only they can accept.
Future<Map<String, dynamic>?> createPrivateChallenge(BuildContext context, {required String game, String? mode, required int stake, required PickedPlayer rival}) async {
  final app = AppScope.read(context);
  final ch = await app.rpc('challenge_create', {'game': game, 'stake': stake, if (mode != null) 'mode': mode, 'invite': rival.walletId.isNotEmpty ? rival.walletId : rival.userId});
  await app.refreshProfile();
  return ch;
}
