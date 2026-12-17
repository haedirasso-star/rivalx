import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/config.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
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
    super.dispose();
  }

  void go(int i) {
    HapticFeedback.selectionClick();
    setState(() => _index = i);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final pages = [
      HomeScreen(onNavigate: go),
      const ArenaScreen(),
      const PlayScreen(),
      const WalletScreen(),
      const ProfileScreen(),
    ];
    return Scaffold(
      body: IndexedStack(index: _index, children: pages),
      bottomNavigationBar: Container(
        decoration: const BoxDecoration(color: RxColors.ink, border: Border(top: BorderSide(color: RxColors.line))),
        child: SafeArea(
          top: false,
          child: SizedBox(
            height: 64,
            child: Row(children: [
              _Tab(icon: Icons.home_outlined, label: s.t('nav_home'), active: _index == 0, onTap: () => go(0)),
              _Tab(icon: Icons.sports_kabaddi_outlined, label: s.t('nav_arena'), active: _index == 1, onTap: () => go(1)),
              Expanded(
                child: Center(
                  child: GestureDetector(
                    onTap: () => go(2),
                    child: Container(
                      width: 58,
                      height: 44,
                      decoration: BoxDecoration(
                        color: _index == 2 ? RxColors.bone : RxColors.flare,
                        borderRadius: BorderRadius.circular(6),
                      ),
                      alignment: Alignment.center,
                      child: Text(s.t('nav_play'), style: RxText.display(14, color: RxColors.ink, weight: FontWeight.w900)),
                    ),
                  ),
                ),
              ),
              _Tab(icon: Icons.account_balance_wallet_outlined, label: s.t('nav_wallet'), active: _index == 3, onTap: () => go(3)),
              _Tab(icon: Icons.person_outline, label: s.t('nav_me'), active: _index == 4, onTap: () => go(4)),
            ]),
          ),
        ),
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
    return Expanded(
      child: InkResponse(
        onTap: onTap,
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          Icon(icon, color: c, size: 22),
          const SizedBox(height: 3),
          Text(label, style: RxText.body(11, color: c, weight: active ? FontWeight.w700 : FontWeight.w500)),
          const SizedBox(height: 3),
          AnimatedContainer(
            duration: const Duration(milliseconds: 180),
            width: active ? 16 : 0,
            height: 2,
            color: RxColors.flare,
          ),
        ]),
      ),
    );
  }
}
