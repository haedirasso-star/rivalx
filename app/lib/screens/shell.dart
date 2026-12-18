import 'dart:async';
import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/config.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/guest_gate.dart';
import 'arena_screen.dart';
import 'home_screen.dart';
import 'play_screen.dart';
import 'profile_screen.dart';
import 'wallet_screen.dart';

/// Main frame: five sections, with Play in the centre as the one strong button.
class Shell extends StatefulWidget {
  const Shell({super.key});
  @override
  State<Shell> createState() => _ShellState();
}

class _ShellState extends State<Shell> {
  int _index = 0;
  StreamSubscription? _notes;

  @override
  void initState() {
    super.initState();
    // Keep a live connection so gifts and awards show up the moment they are sent.
    Future.microtask(() async {
      if (!mounted) return;
      final app = AppScope.read(context);
      try {
        final socket = await app.socket();
        _notes = socket.onNotification.listen((n) {
          if (!mounted) return;
          if (n['code'] == 120) {
            // the opponent joined a challenge this player was waiting on
            HapticFeedback.heavyImpact();
            final c = n['content'] as Map<String, dynamic>;
            ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${context.s.t('opponent_found')} ${c['opponent'] ?? ''}')));
            app.refreshProfile();
            return;
          }
          if (n['code'] != RxConfig.notifyCoins) return;
          final c = n['content'] as Map<String, dynamic>;
          HapticFeedback.heavyImpact();
          final s = context.s;
          final note = (c['note'] ?? '') as String;
          ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            duration: const Duration(seconds: 5),
            content: Text('${s.t('you_received')} ${c['amount']} ${s.t('coins')}${note.isEmpty ? '' : ' · $note'}'),
          ));
          app.refreshProfile();
        });
      } catch (_) {}
    });
  }

  @override
  void dispose() {
    _notes?.cancel();
    _pages.dispose();
    super.dispose();
  }

  final _pages = PageController();

  /// Tap a tab or swipe between pages: both land here.
  void go(int i) {
    HapticFeedback.selectionClick();
    setState(() => _index = i);
    _pages.animateToPage(i, duration: const Duration(milliseconds: 360), curve: Curves.easeOutCubic);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final guest = AppScope.of(context).isGuest;
    final pages = [
      HomeScreen(onNavigate: go),
      const ArenaScreen(),
      const PlayScreen(),
      guest ? GuestGate(title: s.t('nav_wallet')) : const WalletScreen(),
      guest ? GuestGate(title: s.t('nav_me')) : const ProfileScreen(),
    ];
    return Scaffold(
      extendBody: true,
      backgroundColor: Colors.black,
      body: Stack(children: [
        PageView(
        controller: _pages,
        // the bottom bar switches pages; swiping is left to the sections inside each page
        physics: const NeverScrollableScrollPhysics(),
        onPageChanged: (i) {
          HapticFeedback.selectionClick();
          setState(() => _index = i);
        },
        children: [for (final p in pages) _KeepAlive(child: p)],
      ),
      ]),
      bottomNavigationBar: _NavBar(
        index: _index,
        onTap: go,
        labels: [s.t('nav_home'), s.t('nav_arena'), s.t('nav_play'), s.t('nav_wallet'), s.t('nav_me')],
      ),
    );
  }
}

/// Keeps a tab's scroll position and data while the user swipes to another.
class _KeepAlive extends StatefulWidget {
  const _KeepAlive({required this.child});
  final Widget child;
  @override
  State<_KeepAlive> createState() => _KeepAliveState();
}

class _KeepAliveState extends State<_KeepAlive> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  @override
  Widget build(BuildContext context) {
    super.build(context);
    return widget.child;
  }
}

/// Floating glass bar; the centre Play button sits raised above it.
class _NavBar extends StatelessWidget {
  const _NavBar({required this.index, required this.onTap, required this.labels});
  final int index;
  final void Function(int) onTap;
  final List<String> labels;

  static const _icons = [Icons.home_rounded, Icons.local_fire_department_rounded, Icons.casino_rounded, Icons.account_balance_wallet_rounded, Icons.person_rounded];

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.of(context).padding.bottom;
    return Padding(
      padding: EdgeInsets.fromLTRB(12, 0, 12, bottom > 0 ? bottom : 10),
      child: SizedBox(
        height: 74,
        child: Stack(clipBehavior: Clip.none, alignment: Alignment.bottomCenter, children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(24),
            child: BackdropFilter(
              filter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
              child: Container(
                height: 64,
                decoration: BoxDecoration(
                  color: const Color(0xCC15171D),
                  borderRadius: BorderRadius.circular(24),
                  border: Border.all(color: const Color(0x14FFFFFF)),
                ),
                child: Row(children: [
                  for (var i = 0; i < 5; i++)
                    if (i == 2)
                      const Expanded(child: SizedBox())
                    else
                      Expanded(child: _Tab(icon: _icons[i], label: labels[i], active: index == i, onTap: () => onTap(i))),
                ]),
              ),
            ),
          ),
          Positioned(
            bottom: 14,
            child: GestureDetector(
              onTap: () => onTap(2),
              child: AnimatedScale(
                scale: index == 2 ? 1.06 : 1,
                duration: const Duration(milliseconds: 200),
                child: Container(
                  width: 64,
                  height: 64,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: RxColors.playGradient,
                    border: Border.all(color: RxColors.ink, width: 4),
                    boxShadow: [BoxShadow(color: RxColors.flare.withAlpha(110), blurRadius: 20, offset: const Offset(0, 6))],
                  ),
                  child: const Center(child: Text('X', style: TextStyle(fontFamily: 'Anton', fontSize: 30, color: Colors.white, height: 1))),
                ),
              ),
            ),
          ),
        ]),
      ),
    );
  }
}

class _Tab extends StatelessWidget {
  const _Tab({required this.icon, required this.label, required this.active, required this.onTap});
  final IconData icon;
  final String label;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = active ? RxColors.bone : RxColors.muted;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
        AnimatedContainer(
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOutCubic,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
          decoration: BoxDecoration(color: active ? RxColors.flare.withAlpha(40) : Colors.transparent, borderRadius: BorderRadius.circular(12)),
          child: Icon(icon, color: active ? RxColors.flare : c, size: 23),
        ),
        const SizedBox(height: 2),
        Text(label, maxLines: 1, style: RxText.body(10.5, color: c, weight: active ? FontWeight.w800 : FontWeight.w600)),
      ]),
    );
  }
}
