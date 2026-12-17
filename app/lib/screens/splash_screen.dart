import 'dart:async';

import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/nakama.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/intro.dart';
import '../widgets/server_dialog.dart';
import 'auth/auth_flow.dart';
import 'auth/welcome_screen.dart';

/// First screen: plays the intro while it restores the saved session, then opens the
/// app (or the account screens if there is no session).
class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key});
  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen> {
  bool _failed = false;
  bool _waking = false;
  final Completer<void> _intro = Completer<void>();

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
        await _intro.future;
        _go(const WelcomeScreen());
        return;
      }
      await _withWakeUp(app.resume);
      await _intro.future;
      if (mounted) goAfterAuth(context);
    } on NakamaException catch (e) {
      if (e.code == 16) {
        await _intro.future;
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
            Expanded(
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onLongPress: () async {
                  if (await showServerDialog(context)) _start();
                },
                child: RivalXIntro(onDone: () {
                  if (!_intro.isCompleted && mounted) setState(_intro.complete);
                }),
              ),
            ),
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
              AnimatedOpacity(
                opacity: _intro.isCompleted ? 1 : 0,
                duration: const Duration(milliseconds: 300),
                child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: RxColors.flare)),
                const SizedBox(width: 12),
                Flexible(child: Text(s.t(_waking ? 'waking' : 'connecting'), style: RxText.body(14, color: RxColors.muted))),
                ]),
              ),
            const SizedBox(height: RxSpace.xl),
          ]),
        ),
      ),
    );
  }
}
