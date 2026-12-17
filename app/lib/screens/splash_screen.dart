import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/nakama.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/server_dialog.dart';
import '../widgets/wordmark.dart';
import 'auth/auth_flow.dart';
import 'auth/welcome_screen.dart';

/// First screen: restores the saved session (account screens if there is none).
class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key});
  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen> {
  bool _failed = false;
  bool _waking = false;

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (mounted) _start();
    });
  }

  Future<void> _start() async {
    final app = AppScope.read(context);
    setState(() {
      _failed = false;
      _waking = false;
    });
    try {
      if (!app.ready) await app.init();
      if (!app.hasSavedSession) {
        _go(const WelcomeScreen());
        return;
      }
      await _withWakeUp(app.resume);
      if (mounted) goAfterAuth(context);
    } on NakamaException catch (e) {
      if (e.code == 16) {
        _go(const WelcomeScreen()); // session ended: sign in again
      } else if (mounted) {
        setState(() => _failed = true);
      }
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  /// A free or sleeping server can take a minute to wake; keep trying for ~2 minutes.
  Future<void> _withWakeUp(Future<void> Function() action) async {
    for (var attempt = 0;; attempt++) {
      try {
        await action();
        return;
      } on NakamaException catch (e) {
        final network = e.message == 'network' || e.message == 'timeout' || e.code >= 500;
        if (!network || attempt >= 5) rethrow;
        if (mounted) setState(() => _waking = true);
        await Future.delayed(const Duration(seconds: 10));
      }
    }
  }

  void _go(Widget page) {
    if (!mounted) return;
    Navigator.of(context).pushReplacement(PageRouteBuilder(
      transitionDuration: const Duration(milliseconds: 250),
      pageBuilder: (_, __, ___) => page,
      transitionsBuilder: (_, a, __, child) => FadeTransition(opacity: a, child: child),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(RxSpace.xl),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const Spacer(),
            GestureDetector(
              onLongPress: () async {
                if (await showServerDialog(context)) _start();
              },
              child: Center(
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(28),
                  child: Image.asset('assets/brand/icon.png', width: 112, height: 112),
                ),
              ),
            ),
            const SizedBox(height: RxSpace.l),
            const Center(child: Wordmark(size: 32)),
            const Spacer(),
            if (_failed) ...[
              Text(s.t('server_down'), textAlign: TextAlign.center, style: RxText.display(20)),
              const SizedBox(height: 6),
              Directionality(
                textDirection: TextDirection.ltr,
                child: Text(AppScope.of(context).serverLabel, textAlign: TextAlign.center, style: RxText.mono(12, color: RxColors.muted)),
              ),
              const SizedBox(height: RxSpace.l),
              RxButton(label: s.t('retry'), onPressed: _start),
              const SizedBox(height: RxSpace.m),
              RxButton(
                label: s.t('server_title'),
                secondary: true,
                onPressed: () async {
                  if (await showServerDialog(context)) _start();
                },
              ),
            ] else
              Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: RxColors.flare)),
                const SizedBox(width: 12),
                Flexible(child: Text(s.t(_waking ? 'waking' : 'connecting'), style: RxText.body(14, color: RxColors.muted))),
              ]),
            const SizedBox(height: RxSpace.xl),
          ]),
        ),
      ),
    );
  }
}
