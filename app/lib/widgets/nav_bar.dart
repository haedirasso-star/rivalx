import 'package:flutter/material.dart';

import '../core/i18n.dart';
import '../core/app_state.dart';
import '../core/theme.dart';
import '../sports/sports_screen.dart' show Coupon;
import 'look.dart';

/// Asks the main frame for one of its pages from anywhere in the app: pages opened over it
/// close first.
class NavTo {
  static final page = ValueNotifier<int?>(null);
  static const home = 0, arena = 1, sports = 2, bets = 3, wallet = 4, account = 5, coupon = 6;

  static void go(BuildContext context, int i) {
    Navigator.of(context, rootNavigator: true).popUntil((r) => r.isFirst);
    page.value = null;
    page.value = i;
  }
}

/// The bottom bar, the same on every page that has it: the coupon stands in the middle.
class RxNavBar extends StatelessWidget {
  const RxNavBar({super.key, required this.index, required this.onTap});
  final int index;
  final void Function(int) onTap;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    Widget name(String label, bool on, [Color? color]) => Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(11.5, color: on ? color ?? RxColors.flare2 : RxColors.muted, weight: FontWeight.w600).copyWith(height: 1.3));
    Widget tab(int i, String label, IconData on, IconData off) => Expanded(
          child: Tap(
            key: ValueKey('nav_$i'),
            label: label,
            onTap: () => onTap(i),
            child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
              Icon(index == i ? on : off, size: 25, color: index == i ? RxColors.flare2 : RxColors.muted),
              const SizedBox(height: 3),
              name(label, index == i),
            ]),
          ),
        );
    const blue = Color(0xFF4A90D9);
    final coupon = Expanded(
      child: Tap(
        key: const ValueKey('nav_coupon'),
        label: s.t('cp_title'),
        onTap: () => onTap(NavTo.coupon),
        child: OverflowBox(
          maxHeight: 86,
          alignment: Alignment.bottomCenter,
          child: SizedBox(
            height: 86,
            child: Column(mainAxisAlignment: MainAxisAlignment.end, children: [
              SizedBox(
                width: 64,
                height: 54,
                child: Stack(clipBehavior: Clip.none, alignment: Alignment.center, children: [
                  Container(
                    width: 52,
                    height: 52,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(color: blue, shape: BoxShape.circle, border: Border.all(color: RxColors.dark ? const Color(0xFF0B0B0D) : Colors.white, width: 2.5), boxShadow: const [BoxShadow(color: Color(0x40000000), blurRadius: 9, offset: Offset(0, 3))]),
                    child: Transform.rotate(angle: -0.6, child: const Icon(Icons.confirmation_number_rounded, color: Colors.white, size: 25)),
                  ),
                  ListenableBuilder(
                    listenable: Coupon.instance,
                    builder: (context, _) {
                      final n = Coupon.instance.legs.length;
                      if (n == 0) return const SizedBox.shrink();
                      return PositionedDirectional(
                        end: 1,
                        bottom: -1,
                        child: Container(
                          key: const ValueKey('coupon_count'),
                          constraints: const BoxConstraints(minWidth: 20),
                          height: 20,
                          padding: const EdgeInsets.symmetric(horizontal: 5),
                          alignment: Alignment.center,
                          decoration: BoxDecoration(color: const Color(0xFFE53946), borderRadius: BorderRadius.circular(10), border: Border.all(color: RxColors.dark ? const Color(0xFF0B0B0D) : Colors.white, width: 1.5)),
                          child: Text('$n', style: RxText.mono(11, color: Colors.white, weight: FontWeight.w800).copyWith(height: 1.1)),
                        ),
                      );
                    },
                  ),
                ]),
              ),
              const SizedBox(height: 1),
              name(s.t('cp_title'), index == NavTo.coupon, blue),
              const SizedBox(height: 6),
            ]),
          ),
        ),
      ),
    );
    return Container(
      decoration: BoxDecoration(color: RxColors.dark ? const Color(0xFF0B0B0D) : Colors.white, border: Border(top: BorderSide(color: RxColors.line, width: 0.7))),
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: 60,
          child: Row(children: [
            tab(NavTo.home, s.t('nav_home'), Icons.home_rounded, Icons.home_outlined),
            tab(NavTo.arena, s.t('arena_title'), Icons.local_fire_department_rounded, Icons.local_fire_department_outlined),
            coupon,
            tab(NavTo.bets, s.t('bets_title'), Icons.receipt_long_rounded, Icons.receipt_long_outlined),
            tab(NavTo.wallet, s.t('nav_wallet'), Icons.account_balance_wallet_rounded, Icons.account_balance_wallet_outlined),
          ]),
        ),
      ),
    );
  }
}
