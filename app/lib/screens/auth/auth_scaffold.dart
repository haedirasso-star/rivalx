import 'package:flutter/material.dart';

import '../../core/theme.dart';

/// Shared layout for the account screens: brand mark, title, subtitle, then the form.
class AuthScaffold extends StatelessWidget {
  const AuthScaffold({super.key, required this.title, this.subtitle, required this.children, this.back = true});
  final String title;
  final String? subtitle;
  final List<Widget> children;
  final bool back;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: back ? AppBar() : null,
      body: SafeArea(
        child: AutofillGroup(
          child: ListView(padding: const EdgeInsets.fromLTRB(RxSpace.xl, RxSpace.l, RxSpace.xl, RxSpace.xxl), children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: Align(alignment: AlignmentDirectional.centerStart, child: Image.asset('assets/brand/icon.png', width: 56, height: 56)),
            ),
            const SizedBox(height: RxSpace.l),
            Text(title, style: RxText.display(28)),
            if (subtitle != null) ...[
              const SizedBox(height: 6),
              Text(subtitle!, style: RxText.body(14, color: RxColors.muted)),
            ],
            const SizedBox(height: RxSpace.xl),
            ...children,
          ]),
        ),
      ),
    );
  }
}
