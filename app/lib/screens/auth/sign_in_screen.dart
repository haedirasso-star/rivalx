import 'package:flutter/material.dart';

import '../../core/app_state.dart';
import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../widgets/auth_fields.dart';
import '../../widgets/common.dart';
import 'auth_flow.dart';
import 'auth_scaffold.dart';
import 'forgot_password_screen.dart';
import 'sign_up_screen.dart';

class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key});
  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _id = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _id.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_id.text.trim().isEmpty || _password.text.isEmpty) return;
    setState(() => _busy = true);
    final app = AppScope.read(context);
    try {
      await app.signIn(_id.text, _password.text);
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
    return AuthScaffold(title: s.t('sign_in'), children: [
      AuthField(label: s.t('email_or_username'), controller: _id, keyboard: TextInputType.emailAddress, autofill: const [AutofillHints.email, AutofillHints.username]),
      PasswordField(label: s.t('password'), controller: _password, onSubmitted: (_) => _submit()),
      Align(
        alignment: AlignmentDirectional.centerEnd,
        child: TextButton(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ForgotPasswordScreen(prefill: _id.text.contains('@') ? _id.text.trim() : ''))),
          child: Text(s.t('forgot'), style: RxText.body(13, color: RxColors.muted)),
        ),
      ),
      const SizedBox(height: RxSpace.m),
      RxButton(label: s.t('sign_in'), loading: _busy, onPressed: _submit),
      const SizedBox(height: RxSpace.m),
      _OrLine(text: s.t('or')),
      const SizedBox(height: RxSpace.m),
      GoogleButton(onDone: () => goAfterAuth(context)),
      const SizedBox(height: RxSpace.m),
      Center(
        child: TextButton(
          onPressed: () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const SignUpScreen())),
          child: Text(s.t('no_account'), style: RxText.body(14, color: RxColors.muted)),
        ),
      ),
    ]);
  }
}

class _OrLine extends StatelessWidget {
  const _OrLine({required this.text});
  final String text;
  @override
  Widget build(BuildContext context) => Row(children: [
        const Expanded(child: Divider(color: RxColors.line)),
        Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text(text, style: RxText.body(13, color: RxColors.muted))),
        const Expanded(child: Divider(color: RxColors.line)),
      ]);
}
