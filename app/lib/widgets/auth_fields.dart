import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import 'common.dart';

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
/// 3 to 20 letters, Arabic or English, with digits, a space, _ or . (the server decides).
bool isPlayerName(String name) => RegExp(r'^[A-Za-z0-9_. \u0610-\u06FF]{3,24}$').hasMatch(name.trim());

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

/// "Continue with Google": signs in, or makes the account the first time.
class GoogleButton extends StatefulWidget {
  const GoogleButton({super.key, required this.onDone});
  final VoidCallback onDone;
  @override
  State<GoogleButton> createState() => _GoogleButtonState();
}

class _GoogleButtonState extends State<GoogleButton> {
  bool _busy = false;

  Future<void> _go() async {
    setState(() => _busy = true);
    try {
      final ok = await AppScope.read(context).signInWithGoogle();
      if (ok && mounted) widget.onDone();
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 54,
      child: ElevatedButton(
        key: const ValueKey('google_sign_in'),
        onPressed: _busy ? null : _go,
        style: ElevatedButton.styleFrom(
          backgroundColor: Colors.white,
          foregroundColor: const Color(0xFF1F1F1F),
          disabledBackgroundColor: const Color(0xFFE8E8E8),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          elevation: 0,
        ),
        child: _busy
            ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: Color(0xFF4285F4)))
            : Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                const _GLogo(),
                const SizedBox(width: 12),
                Text(context.s.t('google_continue'), style: RxText.body(15.5, color: const Color(0xFF1F1F1F), weight: FontWeight.w800)),
              ]),
      ),
    );
  }
}

class _GLogo extends StatelessWidget {
  const _GLogo();
  @override
  Widget build(BuildContext context) => SizedBox(width: 22, height: 22, child: CustomPaint(painter: _GPainter()));
}

/// The four-colour "G", drawn (no image file needed).
class _GPainter extends CustomPainter {
  @override
  void paint(Canvas c, Size z) {
    final r = Rect.fromLTWH(z.width * 0.1, z.height * 0.1, z.width * 0.8, z.height * 0.8);
    final p = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = z.width * 0.18;
    const seg = [(0xFFEA4335, -2.4, 1.35), (0xFFFBBC05, -3.75, 1.35), (0xFF34A853, 1.2, 1.45), (0xFF4285F4, -0.2, 1.4)];
    for (final s in seg) {
      p.color = Color(s.$1);
      c.drawArc(r, s.$2, s.$3, false, p);
    }
    c.drawRect(Rect.fromLTWH(z.width * 0.5, z.height * 0.42, z.width * 0.42, z.height * 0.17), Paint()..color = const Color(0xFF4285F4));
  }

  @override
  bool shouldRepaint(_GPainter old) => false;
}
