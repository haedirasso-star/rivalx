import 'package:flutter/material.dart';

import '../../core/app_state.dart';
import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../widgets/auth_fields.dart';
import '../../widgets/common.dart';
import 'auth_flow.dart';
import 'auth_scaffold.dart';

class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key, this.prefill = ''});
  final String prefill;
  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen> {
  late final _email = TextEditingController(text: widget.prefill);
  final _code = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _sent = false;
  bool _busy = false;
  String? _testCode;

  @override
  void dispose() {
    for (final c in [_email, _code, _password, _confirm]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _send() async {
    if (!_email.text.contains('@')) return;
    setState(() => _busy = true);
    final app = AppScope.read(context);
    try {
      final dev = await app.requestPasswordReset(_email.text);
      if (mounted) {
        setState(() {
          _sent = true;
          _testCode = dev;
        });
      }
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _save() async {
    final s = context.s;
    if (!isStrongPassword(_password.text)) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('e_weak_password'))));
      return;
    }
    if (_password.text != _confirm.text) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('pw_mismatch'))));
      return;
    }
    setState(() => _busy = true);
    final app = AppScope.read(context);
    try {
      await app.confirmPasswordReset(_email.text, _code.text, _password.text);
      if (mounted) goAfterAuth(context);
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return AuthScaffold(title: s.t('reset_title'), subtitle: _sent ? s.t('reset_sent') : null, children: [
      AuthField(label: s.t('email'), controller: _email, keyboard: TextInputType.emailAddress, autofill: const [AutofillHints.email]),
      if (!_sent) RxButton(label: s.t('reset_send'), loading: _busy, onPressed: _send),
      if (_sent) ...[
        if (_testCode != null)
          Padding(
            padding: const EdgeInsets.only(bottom: RxSpace.m),
            child: Panel(
              accent: RxColors.gold,
              child: Row(children: [
                Expanded(child: Text(s.t('test_code'), style: RxText.body(13, color: RxColors.gold))),
                Directionality(textDirection: TextDirection.ltr, child: Text(_testCode!, style: RxText.mono(20, color: RxColors.gold))),
              ]),
            ),
          ),
        AuthField(label: s.t('verify_code'), controller: _code, keyboard: TextInputType.number, autofill: const [AutofillHints.oneTimeCode]),
        PasswordField(label: s.t('new_password'), controller: _password, newPassword: true, onChanged: (_) => setState(() {})),
        StrengthMeter(_password.text),
        PasswordField(label: s.t('password_confirm'), controller: _confirm, newPassword: true),
        const SizedBox(height: RxSpace.m),
        RxButton(label: s.t('reset_save'), loading: _busy, onPressed: _save),
        const SizedBox(height: RxSpace.m),
        Center(child: TextButton(onPressed: _busy ? null : _send, child: Text(s.t('resend'), style: RxText.body(14, color: RxColors.muted)))),
      ],
    ]);
  }
}
