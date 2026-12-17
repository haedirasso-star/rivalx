import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'arena_screen.dart';
import 'match_flow_screen.dart';

/// Pick a game and an entry, then find an opponent.
class PlayScreen extends StatefulWidget {
  const PlayScreen({super.key});
  @override
  State<PlayScreen> createState() => _PlayScreenState();
}

class _PlayScreenState extends State<PlayScreen> {
  static const _stakes = [0, 50, 100, 250, 500, 1000];
  int _stake = 50;

  static const _games = [
    ('ludo', 1, true),
    ('domino', 1, false),
    ('cards', 1, false),
    ('pubgm', 3, true),
    ('efootball', 3, true),
    ('freefire', 3, true),
  ];

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final prize = _stake * 2 - (_stake * 2 * 10 ~/ 100);
    return SafeArea(
      child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.l, RxSpace.l, RxSpace.l, RxSpace.xxl), children: [
        Text(s.t('nav_play'), style: RxText.display(30)),
        const SizedBox(height: RxSpace.xl),
        SectionLabel(s.t('entry')),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final v in _stakes)
            GestureDetector(
              onTap: () {
                HapticFeedback.selectionClick();
                setState(() => _stake = v);
              },
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 140),
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                decoration: BoxDecoration(
                  color: _stake == v ? RxColors.bone : RxColors.surface,
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(color: _stake == v ? RxColors.bone : RxColors.line),
                ),
                child: Text(v == 0 ? s.t('free') : '$v',
                    style: RxText.mono(15, color: _stake == v ? RxColors.ink : RxColors.bone)),
              ),
            ),
        ]),
        const SizedBox(height: RxSpace.m),
        Row(children: [
          Text('${s.t('prize')}  ', style: RxText.body(13, color: RxColors.muted)),
          CoinAmount(prize, size: 14),
          const Spacer(),
          Text('${s.t('coins')}: ', style: RxText.body(13, color: RxColors.muted)),
          CoinAmount(app.coins, size: 14),
        ]),
        const SizedBox(height: RxSpace.xl),
        SectionLabel(s.t('choose_game')),
        for (final g in _games)
          Padding(
            padding: const EdgeInsets.only(bottom: RxSpace.s),
            child: Panel(
              accent: g.$1 == 'ludo' ? RxColors.flare : null,
              onTap: !g.$3
                  ? null
                  : () {
                      if (g.$2 == 1) {
                        if (app.coins < _stake) {
                          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('not_enough'))));
                          return;
                        }
                        Navigator.of(context).push(MaterialPageRoute(builder: (_) => MatchFlowScreen(game: g.$1, stake: _stake)));
                      } else {
                        Navigator.of(context).push(MaterialPageRoute(builder: (_) => ArenaScreen(initialGame: g.$1, standalone: true)));
                      }
                    },
              child: Row(children: [
                GameGlyph(g.$1),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(s.gameName(g.$1), style: RxText.display(16)),
                    const SizedBox(height: 2),
                    Text(g.$2 == 1 ? s.t('fair_1') : s.t('external_hint'),
                        maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(12, color: RxColors.muted)),
                  ]),
                ),
                const SizedBox(width: 8),
                if (!g.$3)
                  Text(s.t('coming_soon'), style: RxText.label())
                else
                  Icon(Directionality.of(context) == TextDirection.rtl ? Icons.chevron_left : Icons.chevron_right, color: RxColors.muted),
              ]),
            ),
          ),
      ]),
    );
  }
}
