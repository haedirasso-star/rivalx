import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/config.dart';
import '../core/firebase.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../sports/sports_screen.dart';
import '../widgets/active_game.dart';
import '../widgets/arena_news.dart';
import '../widgets/guest_gate.dart';
import '../widgets/look.dart';
import 'arena_screen.dart';
import 'bets_screen.dart';
import 'challenge_screen.dart';
import 'home_screen.dart';
import 'profile_screen.dart';
import 'wallet_screen.dart';

/// Main frame: home, arena, football, my bets and wallet in the bar; the account opens from
/// the picture at the top.
class Shell extends StatefulWidget {
  const Shell({super.key});
  @override
  State<Shell> createState() => _ShellState();
}

class _ShellState extends State<Shell> {
  int _index = 0;
  StreamSubscription? _notes, _down, _touched;

  @override
  void initState() {
    super.initState();
    // Keep a live connection so gifts and awards show up the moment they are sent.
    Future.microtask(() async {
      if (!mounted) return;
      final app = AppScope.read(context);
      _notes = app.notifications.listen(_note);
      // the line stays open: after a drop it is opened again, slower and slower while offline
      _down = app.socketDown.listen((_) => _keepOpen());
      _keepOpen();
      // a touched phone notification opens the arena
      _touched = RxFirebase.opened.stream.listen((m) {
        if (mounted && (m.data['kind'] == 'arena' || m.data['kind'] == 'call_taken')) go(m.data['kind'] == 'arena' ? 1 : 3);
      });
      if (Uri.base.queryParameters['open'] == 'arena') go(1);
    });
  }

  /// Someone put up a horse call or a game: a bar on top, and a touch opens it.
  Future<void> _arenaNews(Map<String, dynamic> c) async {
    final app = AppScope.read(context);
    if (c['by'] == app.userId || !app.arenaAlerts) return;
    unawaited(Calls.instance.load(app).then((_) {}, onError: (_) {}));
    ArenaNews.show(context, c, () async {
      if (!mounted) return;
      if (c['kind'] != 'race') {
        unawaited(Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallengeScreen(id: '${c['id']}'))));
        return;
      }
      try {
        await Calls.instance.load(app);
      } catch (_) {}
      if (!mounted) return;
      final call = Calls.instance.open?.where((x) => x.id == c['id']).firstOrNull;
      if (call == null) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('cl_gone'))));
      } else if (app.isGuest) {
        await askToSignIn(context);
      } else {
        await showTakeCall(context, call);
      }
    });
  }

  bool _connecting = false;
  Future<void> _keepOpen() async {
    if (_connecting) return;
    _connecting = true;
    for (var wait = 2; mounted; wait = wait < 20 ? wait * 2 : 30) {
      final app = AppScope.read(context);
      if (app.session == null) break;
      try {
        await app.socket();
        break;
      } catch (_) {
        await Future.delayed(Duration(seconds: wait));
      }
    }
    _connecting = false;
  }

  void _note(Map<String, dynamic> n) {
    if (!mounted) return;
    final app = AppScope.read(context);
    if (n['code'] == 130) {
      _arenaNews((n['content'] as Map).cast<String, dynamic>());
      return;
    }
    if (n['code'] == 131) {
      final c = n['content'] as Map<String, dynamic>;
      HapticFeedback.heavyImpact();
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${c['from']} ${context.s.t('cl_they_took')} ${c['points']} · ${c['h']}')));
      unawaited(Calls.instance.load(app).then((_) {}, onError: (_) {}));
      return;
    }
    if (n['code'] == 120) {
      // the opponent joined a challenge this player was waiting on
      HapticFeedback.heavyImpact();
      final c = n['content'] as Map<String, dynamic>;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${context.s.t('opponent_found')} ${c['opponent'] ?? ''}')));
      app.refreshProfile();
      app.refreshActive();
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
  }

  @override
  void dispose() {
    _notes?.cancel();
    _down?.cancel();
    _touched?.cancel();
    ArenaNews.hide();
    _pages.dispose();
    super.dispose();
  }

  final _pages = PageController();

  /// Tap a tab or swipe between pages: both land here.
  void go(int i) {
    HapticFeedback.selectionClick();
    setState(() => _index = i);
    _pages.jumpToPage(i);
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final guest = app.isGuest;
    final pages = [
      HomeScreen(onNavigate: go),
      const ArenaScreen(),
      const SportsScreen(),
      guest ? GuestGate(title: s.t('bets_title')) : const BetsScreen(),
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
        children: [
          // a page that is not on screen stands still: no animations, no video
          for (final (i, p) in pages.indexed) _KeepAlive(key: ValueKey('$i-${app.cameBack}'), child: TickerMode(enabled: i == _index, child: p)),
        ],
      ),
      ]),
      bottomNavigationBar: Column(mainAxisSize: MainAxisSize.min, children: [if (app.connecting) const _Connecting(), if (!guest) const ActiveGameStrip(), _NavBar(index: _index, onTap: go)]),
      ),
    );
  }
}

/// Keeps a tab's scroll position and data while the user swipes to another.
class _KeepAlive extends StatefulWidget {
  const _KeepAlive({super.key, required this.child});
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

/// Shown over the bottom bar while the server wakes up; the app stays usable.
class _Connecting extends StatelessWidget {
  const _Connecting();
  @override
  Widget build(BuildContext context) => Container(
        width: double.infinity,
        color: RxColors.surface,
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          const SizedBox(width: 12, height: 12, child: CircularProgressIndicator(strokeWidth: 2, color: RxColors.flare)),
          const SizedBox(width: 9),
          Text(context.s.t('connecting'), style: RxText.body(12.5, color: RxColors.muted, weight: FontWeight.w600)),
        ]),
      );
}

/// The bottom bar: the app's sections, on every one of them.
class _NavBar extends StatelessWidget {
  const _NavBar({required this.index, required this.onTap});
  final int index;
  final void Function(int) onTap;

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    Widget tab(int i, String label, IconData on, IconData off) => Expanded(
          child: Tap(
            label: label,
            onTap: () => onTap(i),
            child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
              Icon(index == i ? on : off, size: 25, color: index == i ? RxColors.flare2 : RxColors.muted),
              const SizedBox(height: 3),
              Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: RxText.body(11.5, color: index == i ? RxColors.flare2 : RxColors.muted, weight: FontWeight.w600).copyWith(height: 1.3)),
            ]),
          ),
        );
    return Container(
      decoration: BoxDecoration(color: RxColors.dark ? const Color(0xFF0B0B0D) : Colors.white, border: Border(top: BorderSide(color: RxColors.line, width: 0.7))),
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: 60,
          child: Row(children: [
            tab(0, s.t('nav_home'), Icons.home_rounded, Icons.home_outlined),
            tab(1, s.t('arena_title'), Icons.local_fire_department_rounded, Icons.local_fire_department_outlined),
            tab(2, s.t('nav_sport'), Icons.sports_soccer_rounded, Icons.sports_soccer_outlined),
            tab(3, s.t('bets_title'), Icons.receipt_long_rounded, Icons.receipt_long_outlined),
            tab(4, s.t('nav_wallet'), Icons.account_balance_wallet_rounded, Icons.account_balance_wallet_outlined),
          ]),
        ),
      ),
    );
  }
}
