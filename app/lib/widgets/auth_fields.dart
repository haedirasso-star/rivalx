import 'package:flutter/material.dart';

import '../core/i18n.dart';
import '../core/theme.dart';

/// Labelled text field used on the account screens. Left-to-right for emails, names and passwords.
class AuthField extends StatelessWidget {
  const AuthField({
    super.key,
    required this.label,
    required this.controller,
    this.keyboard = TextInputType.text,
    this.obscure = false,
    this.onChanged,
    this.suffix,
    this.autofill,
    this.action = TextInputAction.next,
    this.onSubmitted,
  });

  final String label;
  final TextEditingController controller;
  final TextInputType keyboard;
  final bool obscure;
  final ValueChanged<String>? onChanged;
  final Widget? suffix;
  final Iterable<String>? autofill;
  final TextInputAction action;
  final ValueChanged<String>? onSubmitted;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: RxSpace.m),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: RxText.label(color: RxColors.bone)),
        const SizedBox(height: 6),
        Directionality(
          textDirection: TextDirection.ltr,
          child: TextField(
            controller: controller,
            keyboardType: keyboard,
            obscureText: obscure,
            autocorrect: false,
            enableSuggestions: !obscure,
            autofillHints: autofill,
            textInputAction: action,
            onChanged: onChanged,
            onSubmitted: onSubmitted,
            style: RxText.body(16),
            decoration: InputDecoration(suffixIcon: suffix),
          ),
        ),
      ]),
    );
  }
}

/// Password field with show/hide.
class PasswordField extends StatefulWidget {
  const PasswordField({super.key, required this.label, required this.controller, this.onChanged, this.newPassword = false, this.onSubmitted});
  final String label;
  final TextEditingController controller;
  final ValueChanged<String>? onChanged;
  final bool newPassword;
  final ValueChanged<String>? onSubmitted;
  @override
  State<PasswordField> createState() => _PasswordFieldState();
}

class _PasswordFieldState extends State<PasswordField> {
  bool _hidden = true;
  @override
  Widget build(BuildContext context) {
    return AuthField(
      label: widget.label,
      controller: widget.controller,
      obscure: _hidden,
      onChanged: widget.onChanged,
      onSubmitted: widget.onSubmitted,
      autofill: [widget.newPassword ? AutofillHints.newPassword : AutofillHints.password],
      suffix: IconButton(
        icon: Icon(_hidden ? Icons.visibility_outlined : Icons.visibility_off_outlined, color: RxColors.muted, size: 20),
        onPressed: () => setState(() => _hidden = !_hidden),
      ),
    );
  }
}

/// Same rule as the server: 8+ characters with lower case, upper case, a digit and a symbol.
bool isStrongPassword(String p) =>
    p.length >= 8 &&
    p.length <= 64 &&
    RegExp(r'[a-z]').hasMatch(p) &&
    RegExp(r'[A-Z]').hasMatch(p) &&
    RegExp(r'[0-9]').hasMatch(p) &&
    RegExp(r'[^A-Za-z0-9]').hasMatch(p) &&
    !RegExp(r'\s').hasMatch(p);

/// Four-segment strength meter under the password field.
class StrengthMeter extends StatelessWidget {
  const StrengthMeter(this.password, {super.key});
  final String password;

  int get _score {
    var s = 0;
    if (password.length >= 8) s++;
    if (RegExp(r'[a-z]').hasMatch(password) && RegExp(r'[A-Z]').hasMatch(password)) s++;
    if (RegExp(r'[0-9]').hasMatch(password)) s++;
    if (RegExp(r'[^A-Za-z0-9]').hasMatch(password)) s++;
    if (password.length >= 12 && s == 4) s = 5;
    return s;
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final score = _score;
    final strong = isStrongPassword(password);
    final color = strong ? (score == 5 ? RxColors.win : RxColors.gold) : RxColors.flare;
    final label = strong ? (score == 5 ? s.t('pw_strong') : s.t('pw_ok')) : s.t('pw_weak');
    return Padding(
      padding: const EdgeInsets.only(bottom: RxSpace.m),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          for (var i = 0; i < 4; i++) ...[
            Expanded(
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 160),
                height: 3,
                color: password.isEmpty ? RxColors.line : (i < (score > 4 ? 4 : score) ? color : RxColors.line),
              ),
            ),
            if (i < 3) const SizedBox(width: 4),
          ],
          const SizedBox(width: 10),
          if (password.isNotEmpty) Text(label, style: RxText.label(color: color)),
        ]),
        const SizedBox(height: 6),
        Text(s.t('pw_rule'), style: RxText.body(12, color: RxColors.muted)),
      ]),
    );
  }
}
