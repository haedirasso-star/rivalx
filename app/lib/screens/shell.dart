import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/config.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../sports/sports_screen.dart';
import '../widgets/common.dart';
import '../widgets/guest_gate.dart';
import '../widgets/look.dart';
import 'arena_screen.dart';
import 'game_screen.dart';
import 'home_screen.dart';
import 'play_screen.dart';
import 'profile_screen.dart';
import 'wallet_screen.dart';

/// Main frame: home, arena, games, wallet and account; the bar opens football and our games.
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
    // the phone's back button on another section returns to the home first
    return PopScope(
      canPop: _index == 0,
      onPopInvokedWithResult: (did, _) {
        if (!did) go(0);
      },
      child: Scaffold(
      extendBody: true,
      backgroundColor: RxColors.ink,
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
      bottomNavigationBar: _NavBar(home: _index == 0, onHome: () => go(0)),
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

/// The bottom bar: home, football and our own games, each by its real icon.
class _NavBar extends StatelessWidget {
  const _NavBar({required this.home, required this.onHome});
  final bool home;
  final VoidCallback onHome;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    void open(Widget page) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => page));
    final own = [
      for (final id in const ['domino', 'discs3', 'tawla', 'cards51'])
        for (final g in app.games)
          if (g.id == id && g.inApp) g,
    ];
    return Container(
      decoration: const BoxDecoration(color: Color(0xFF0D1A2E), border: Border(top: BorderSide(color: Color(0xFF1E3150)))),
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: 72,
          child: Row(children: [
            _Tab(label: s.t('nav_home'), active: home, onTap: onHome, child: Icon(Icons.home_rounded, size: 31, color: home ? RxColors.flare2 : const Color(0xFFC3CFE2))),
            _Tab(label: s.t('football'), onTap: () => open(const SportsScreen()), child: ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.asset(ballIcon, width: 40, height: 40))),
            for (final g in own) _Tab(label: g.name(s.isAr), onTap: () => open(GameScreen(gameId: g.id)), child: GameGlyph(g.id, size: 40)),
          ]),
        ),
      ),
    );
  }
}

class _Tab extends StatelessWidget {
  const _Tab({required this.label, required this.onTap, required this.child, this.active = false});
  final String label;
  final VoidCallback onTap;
  final Widget child;
  final bool active;
  @override
  Widget build(BuildContext context) => Expanded(
        child: Tap(
          label: label,
          onTap: onTap,
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            SizedBox(width: 40, height: 40, child: Center(child: child)),
            const SizedBox(height: 4),
            Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(11.5, color: active ? RxColors.flare2 : const Color(0xFFC3CFE2), weight: FontWeight.w800)),
          ]),
        ),
      );
}
