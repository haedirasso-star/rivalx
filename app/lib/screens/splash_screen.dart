import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/nakama.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/server_dialog.dart';
import '../widgets/wordmark.dart';
import 'shell.dart';

/// First screen: restores the saved session, or asks for an arena name.
class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key});
  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen> {
  bool _needsName = false;
  bool _busy = true;
  bool _failed = false;
  bool _waking = false;
  final _name = TextEditingController();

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
      _busy = true;
      _failed = false;
    });
    try {
      if (!app.ready) await app.init();
      if (app.hasSavedSession) {
        await _withWakeUp(app.resume);
        _goHome();
        return;
      }
      setState(() {
        _needsName = true;
        _busy = false;
      });
    } catch (_) {
      setState(() {
        _failed = true;
        _busy = false;
      });
    }
  }

  /// A free server sleeps when idle and takes about a minute to wake.
  /// Keep trying for up to ~2 minutes, telling the player what is happening.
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

  Future<void> _enter() async {
    final name = _name.text.trim();
    if (!RegExp(r'^[A-Za-z0-9_\.]{3,20}$').hasMatch(name)) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.s.t('name_rule'))));
      return;
    }
    setState(() => _busy = true);
    try {
      final app = AppScope.read(context);
      await _withWakeUp(() => app.signIn(name));
      _goHome();
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      showError(context, e);
    }
  }

  void _goHome() {
    if (!mounted) return;
    Navigator.of(context).pushReplacement(PageRouteBuilder(
      transitionDuration: const Duration(milliseconds: 250),
      pageBuilder: (_, __, ___) => const Shell(),
      transitionsBuilder: (_, a, __, child) => FadeTransition(opacity: a, child: child),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: RxSpace.xl),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const SizedBox(height: 40),
            // Long-press the brand to change the server (development).
            GestureDetector(
              onLongPress: () async {
                if (await showServerDialog(context)) _start();
              },
              child: Row(children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(14),
                  child: Image.asset('assets/brand/icon.png', width: 64, height: 64),
                ),
                const SizedBox(width: 14),
                const Wordmark(size: 34),
              ]),
            ),
            const SizedBox(height: 10),
            Text(s.t('tagline'), style: RxText.body(16, color: RxColors.muted)),
            const Spacer(),
            if (_needsName) ...[
              Text(s.t('welcome_title'), style: RxText.display(30)),
              const SizedBox(height: 8),
              Text(s.t('welcome_body'), style: RxText.body(15, color: RxColors.muted)),
              const SizedBox(height: RxSpace.xl),
              Text(s.t('pick_name'), style: RxText.label(color: RxColors.bone)),
              const SizedBox(height: 8),
              Directionality(
                textDirection: TextDirection.ltr,
                child: TextField(
                  controller: _name,
                  autocorrect: false,
                  maxLength: 20,
                  style: RxText.mono(17),
                  decoration: InputDecoration(hintText: s.t('name_hint'), counterText: ''),
                  onSubmitted: (_) => _enter(),
                ),
              ),
              const SizedBox(height: 6),
              Text(s.t(_waking && _busy ? 'waking' : 'name_rule'), style: RxText.body(12, color: RxColors.muted)),
              const SizedBox(height: RxSpace.xl),
              RxButton(label: s.t('enter_arena'), loading: _busy, onPressed: _enter),
              const SizedBox(height: RxSpace.m),
              _LangSwitch(),
            ] else if (_failed) ...[
              Text(s.t('server_down'), style: RxText.display(22)),
              const SizedBox(height: 6),
              Directionality(
                textDirection: TextDirection.ltr,
                child: Text(AppScope.of(context).serverLabel, style: RxText.mono(13, color: RxColors.muted)),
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
            ] else ...[
              Row(children: [
                const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: RxColors.flare)),
                const SizedBox(width: 12),
                Expanded(child: Text(s.t(_waking ? 'waking' : 'connecting'), style: RxText.body(15, color: RxColors.muted))),
              ]),
            ],
            const SizedBox(height: 40),
          ]),
        ),
      ),
    );
  }
}

class _LangSwitch extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    final app = AppScope.of(context);
    return Center(
      child: TextButton(
        onPressed: () => app.setLang(app.lang == 'ar' ? 'en' : 'ar'),
        child: Text(app.lang == 'ar' ? 'English' : 'العربية', style: RxText.body(14, color: RxColors.muted)),
      ),
    );
  }
}
