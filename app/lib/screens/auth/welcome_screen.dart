import 'package:flutter/material.dart';

import '../../core/app_state.dart';
import '../../core/i18n.dart';
import '../../core/theme.dart';
import '../../widgets/auth_fields.dart';
import '../../widgets/common.dart';
import '../../widgets/wordmark.dart';
import 'auth_flow.dart';
import 'sign_in_screen.dart';
import 'sign_up_screen.dart';

class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    return Scaffold(
      body: Stack(children: [
        // Soft flare glow behind the mark, like the app icon.
        Positioned(
          top: -120,
          left: -60,
          right: -60,
          child: Container(
            height: 420,
            decoration: BoxDecoration(
              gradient: RadialGradient(colors: [fade(RxColors.flare, 0.28), fade(RxColors.flare, 0.0)]),
            ),
          ),
        ),
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(RxSpace.xl),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              const SizedBox(height: 56),
              GestureDetector(
                child: Center(
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(28),
                    child: Image.asset('assets/brand/icon.png', width: 128, height: 128),
                  ),
                ),
              ),
              const SizedBox(height: RxSpace.xl),
              const Center(child: Wordmark(size: 40)),
              const SizedBox(height: 10),
              Text(s.t('tagline'), textAlign: TextAlign.center, style: RxText.body(16, color: RxColors.muted)),
              const Spacer(),
              Text(s.t('hero_title'), textAlign: TextAlign.center, style: RxText.display(24)),
              const SizedBox(height: 8),
              Text(s.t('hero_body'), textAlign: TextAlign.center, style: RxText.body(14, color: RxColors.muted)),
              const SizedBox(height: RxSpace.xl),
              // one tap with a Google account (makes the account the first time)
              GoogleButton(onDone: () => goAfterAuth(context)),
              const SizedBox(height: RxSpace.m),
              RxButton(
                label: s.t('create_account'),
                onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SignUpScreen())),
              ),
              const SizedBox(height: RxSpace.m),
              RxButton(
                label: s.t('sign_in'),
                secondary: true,
                onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SignInScreen())),
              ),
              const SizedBox(height: RxSpace.m),
              Center(
                child: TextButton(
                  onPressed: () => app.setLang(app.lang == 'ar' ? 'en' : 'ar'),
                  child: Text(app.lang == 'ar' ? 'English' : 'العربية', style: RxText.body(14, color: RxColors.muted)),
                ),
              ),
            ]),
          ),
        ),
      ]),
    );
  }
}
