import 'package:flutter/material.dart';

import '../../core/app_state.dart';
import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../splash_screen.dart';
import 'auth_flow.dart';
import 'auth_scaffold.dart';

class VerifyEmailScreen extends StatefulWidget {
  const VerifyEmailScreen({super.key});
  @override
  State<VerifyEmailScreen> createState() => _VerifyEmailScreenState();
}

class _VerifyEmailScreenState extends State<VerifyEmailScreen> {
  final _code = TextEditingController();
  bool _busy = false;
  String? _testCode;

  @override
  void initState() {
    super.initState();
    // A code was emailed at sign-up. In test mode the server has no email sender,
    // so ask for one now to show it on screen.
    Future.microtask(() async {
      if (!mounted) return;
      final app = AppScope.read(context);
      try {
        final dev = await app.resendCode();
        if (mounted && dev != null) setState(() => _testCode = dev);
      } catch (_) {}
    });
  }

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _verify() async {
    if (_code.text.trim().length != 6) return;
    setState(() => _busy = true);
    final app = AppScope.read(context);
    try {
      await app.verifyEmail(_code.text);
      if (mounted) goAfterAuth(context);
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      showError(context, e);
    }
  }

  Future<void> _resend() async {
    final app = AppScope.read(context);
    final s = context.s;
    try {
      final dev = await app.resendCode();
      if (!mounted) return;
      setState(() => _testCode = dev);
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('resent'))));
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    return AuthScaffold(
      back: false,
      title: s.t('verify_title'),
      subtitle: '${s.t('verify_body')} ${app.profile?['email'] ?? ''}',
      children: [
        Directionality(
          textDirection: TextDirection.ltr,
          child: TextField(
            controller: _code,
            keyboardType: TextInputType.number,
            maxLength: 6,
            autofocus: true,
            textAlign: TextAlign.center,
            autofillHints: const [AutofillHints.oneTimeCode],
            style: RxText.score(40),
            decoration: const InputDecoration(counterText: '', hintText: '------'),
            onChanged: (v) {
              if (v.trim().length == 6) _verify();
            },
          ),
        ),
        if (_testCode != null) ...[
          const SizedBox(height: RxSpace.m),
          Panel(
            accent: RxColors.gold,
            child: Row(children: [
              Expanded(child: Text(s.t('test_code'), style: RxText.body(13, color: RxColors.gold))),
              Directionality(textDirection: TextDirection.ltr, child: Text(_testCode!, style: RxText.mono(20, color: RxColors.gold))),
            ]),
          ),
        ],
        const SizedBox(height: RxSpace.xl),
        RxButton(label: s.t('verify_btn'), loading: _busy, onPressed: _verify),
        const SizedBox(height: RxSpace.m),
        Center(child: TextButton(onPressed: _resend, child: Text(s.t('resend'), style: RxText.body(14, color: RxColors.muted)))),
        Center(
          child: TextButton(
            onPressed: () async {
              await app.signOut();
              if (context.mounted) {
                Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const SplashScreen()), (_) => false);
              }
            },
            child: Text(s.t('sign_out'), style: RxText.body(13, color: RxColors.muted)),
          ),
        ),
      ],
    );
  }
}
