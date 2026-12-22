import 'package:flutter/material.dart';

import '../core/i18n.dart';
import '../core/theme.dart';
import '../slots/slots_screen.dart';
import 'blackjack_screen.dart';
import 'casino_common.dart';
import 'roulette_screen.dart';

/// Home section: the free games played with fun points (never dinars).
class FunGamesSection extends StatelessWidget {
  const FunGamesSection({super.key});
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SlotsTile(),
      const SizedBox(height: 10),
      Row(children: [
        Expanded(
          child: _FunTile(
            key: const ValueKey('home_blackjack'),
            title: s.isAr ? 'بلاك جاك' : 'Blackjack',
            sub: s.isAr ? 'طاولة 5 كراسي' : '5-seat table',
            art: const Row(mainAxisSize: MainAxisSize.min, children: [PlayingCard('AS', width: 30), SizedBox(width: 2), PlayingCard('KH', width: 30)]),
            open: () => const BlackjackScreen(),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: _FunTile(
            key: const ValueKey('home_roulette'),
            title: s.isAr ? 'روليت' : 'Roulette',
            sub: s.isAr ? 'أوروبي، صفر واحد' : 'European, one zero',
            art: SizedBox(width: 44, height: 44, child: Image.asset('assets/casino/roulette_center.png')),
            open: () => const RouletteScreen(),
          ),
        ),
      ]),
    ]);
  }
}

class _FunTile extends StatelessWidget {
  const _FunTile({super.key, required this.title, required this.sub, required this.art, required this.open});
  final String title, sub;
  final Widget art;
  final Widget Function() open;
  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => open())),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(18),
          gradient: const LinearGradient(colors: [Color(0xFF0E5A2A), Color(0xFF06200F)], begin: Alignment.topLeft, end: Alignment.bottomRight),
          border: Border.all(color: tableGold.withValues(alpha: .45)),
          boxShadow: rxCardShadow,
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(height: 46, child: Align(alignment: AlignmentDirectional.centerStart, child: art)),
          const SizedBox(height: 8),
          Text(title, style: RxText.display(17)),
          Text(sub, style: RxText.body(11.5, color: RxColors.muted)),
        ]),
      ),
    );
  }
}
