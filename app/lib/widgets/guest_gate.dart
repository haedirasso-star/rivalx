import 'package:flutter/material.dart';

import '../core/i18n.dart';
import '../core/theme.dart';
import '../screens/auth/sign_in_screen.dart';
import '../screens/auth/sign_up_screen.dart';
import 'common.dart';
import 'wordmark.dart';

void _open(BuildContext context, Widget page) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => page));

/// The account and wallet pages for a visitor: sign in or make an account.
class GuestGate extends StatelessWidget {
  const GuestGate({super.key, required this.title});
  final String title;
  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(RxSpace.xl, RxSpace.l, RxSpace.xl, 130),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(title, style: RxText.display(30)),
          const Spacer(),
          const Center(child: Wordmark(size: 34)),
          const SizedBox(height: RxSpace.l),
          Text(s.t('guest_title'), textAlign: TextAlign.center, style: RxText.display(20)),
          const SizedBox(height: 8),
          Text(s.t('guest_body'), textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted)),
          const SizedBox(height: RxSpace.xl),
          RxButton(label: s.t('create_account'), onPressed: () => _open(context, const SignUpScreen())),
          const SizedBox(height: RxSpace.m),
          RxButton(label: s.t('sign_in'), secondary: true, onPressed: () => _open(context, const SignInScreen())),
          const Spacer(),
        ]),
      ),
    );
  }
}

/// For a visitor who tapped something that needs an account.
Future<void> askToSignIn(BuildContext context) {
  final s = context.s;
  return showModalBottomSheet<void>(
    context: context,
    backgroundColor: RxColors.surface,
    builder: (ctx) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(RxSpace.xl, RxSpace.xl, RxSpace.xl, RxSpace.l),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(s.t('guest_title'), textAlign: TextAlign.center, style: RxText.display(20)),
          const SizedBox(height: 8),
          Text(s.t('guest_body'), textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted)),
          const SizedBox(height: RxSpace.xl),
          RxButton(label: s.t('create_account'), onPressed: () {
            Navigator.pop(ctx);
            _open(context, const SignUpScreen());
          }),
          const SizedBox(height: RxSpace.m),
          RxButton(label: s.t('sign_in'), secondary: true, onPressed: () {
            Navigator.pop(ctx);
            _open(context, const SignInScreen());
          }),
        ]),
      ),
    ),
  );
}
