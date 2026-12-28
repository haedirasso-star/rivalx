import 'package:flutter/material.dart';

import '../../core/app_state.dart';
import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../widgets/auth_fields.dart';
import '../../widgets/common.dart';
import '../../widgets/turnstile.dart';
import 'auth_flow.dart';
import 'auth_scaffold.dart';
import 'sign_in_screen.dart';

class SignUpScreen extends StatefulWidget {
  const SignUpScreen({super.key});
  @override
  State<SignUpScreen> createState() => _SignUpScreenState();
}

class _SignUpScreenState extends State<SignUpScreen> {
  final _username = TextEditingController();
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  final _captchaKey = GlobalKey<TurnstileBoxState>();
  String? _captcha;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_username, _email, _phone, _password, _confirm]) {
      c.dispose();
    }
    super.dispose();
  }

  String? _problem() {
    final s = context.s;
    if (!RegExp(r'^[A-Za-z0-9_\.]{3,20}$').hasMatch(_username.text.trim())) return s.t('e_bad_username');
    if (!RegExp(r'^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$').hasMatch(_email.text.trim())) return s.t('e_bad_email');
    if (_phone.text.trim().isNotEmpty && !RegExp(r'^\+?[0-9]{8,15}$').hasMatch(_phone.text.trim().replaceAll(RegExp(r'[\s-]'), ''))) {
      return s.t('e_bad_phone');
    }
    if (!isStrongPassword(_password.text)) return s.t('e_weak_password');
    if (_password.text != _confirm.text) return s.t('pw_mismatch');
    if (_captcha == null) return s.t('robot_needed');
    return null;
  }

  Future<void> _submit() async {
    final problem = _problem();
    if (problem != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(problem)));
      return;
    }
    setState(() => _busy = true);
    final app = AppScope.read(context);
    try {
      await app.signUp(
        email: _email.text,
        username: _username.text,
        password: _password.text,
        captcha: _captcha!,
        phone: _phone.text.replaceAll(RegExp(r'[\s-]'), ''),
      );
      if (mounted) goAfterAuth(context);
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      _captchaKey.currentState?.reset(); // robot-check tokens work once
      showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final mismatch = _confirm.text.isNotEmpty && _confirm.text != _password.text;
    return AuthScaffold(title: s.t('create_account'), subtitle: s.t('tagline'), children: [
      GoogleButton(onDone: () => goAfterAuth(context)),
      const SizedBox(height: RxSpace.l),
      AuthField(label: s.t('username'), controller: _username, autofill: const [AutofillHints.newUsername]),
      AuthField(label: s.t('email'), controller: _email, keyboard: TextInputType.emailAddress, autofill: const [AutofillHints.email]),
      AuthField(label: s.t('phone_optional'), controller: _phone, keyboard: TextInputType.phone, autofill: const [AutofillHints.telephoneNumber]),
      PasswordField(label: s.t('password'), controller: _password, newPassword: true, onChanged: (_) => setState(() {})),
      StrengthMeter(_password.text),
      PasswordField(label: s.t('password_confirm'), controller: _confirm, newPassword: true, onChanged: (_) => setState(() {})),
      if (mismatch) Padding(padding: const EdgeInsets.only(bottom: RxSpace.m), child: Text(s.t('pw_mismatch'), style: RxText.body(12, color: RxColors.flare))),
      Text(s.t('robot'), style: RxText.label(color: RxColors.bone)),
      const SizedBox(height: 6),
      TurnstileBox(key: _captchaKey, lang: AppScope.of(context).lang, onToken: (t) => setState(() => _captcha = t)),
      const SizedBox(height: RxSpace.l),
      Text(s.t('terms'), style: RxText.body(12, color: RxColors.muted)),
      const SizedBox(height: RxSpace.l),
      RxButton(label: s.t('create_account'), loading: _busy, onPressed: _submit),
      const SizedBox(height: RxSpace.m),
      Center(
        child: TextButton(
          onPressed: () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const SignInScreen())),
          child: Text(s.t('have_account'), style: RxText.body(14, color: RxColors.muted)),
        ),
      ),
    ]);
  }
}
