import 'package:flutter/material.dart';

import '../../core/app_state.dart';
import '../shell.dart';
import 'verify_email_screen.dart';

/// After signing in or up: unverified accounts go to email verification, others into the app.
void goAfterAuth(BuildContext context) {
  final app = AppScope.read(context);
  final Widget next = app.emailVerified || app.isGuest ? const Shell() : const VerifyEmailScreen();
  Navigator.of(context).pushAndRemoveUntil(
    PageRouteBuilder(
      transitionDuration: const Duration(milliseconds: 250),
      pageBuilder: (_, __, ___) => next,
      transitionsBuilder: (_, a, __, child) => FadeTransition(opacity: a, child: child),
    ),
    (_) => false,
  );
}
