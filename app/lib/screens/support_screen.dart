import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

/// Customer support: ask the team to call you back, or reach them by email.
class SupportScreen extends StatelessWidget {
  const SupportScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    final app = AppScope.of(context);
    final email = ((app.content?['support'] as Map?)?['email'] ?? '') as String;
    Widget row(IconData icon, Color tint, String title, String sub, VoidCallback? onTap) => ListTile(
          onTap: onTap,
          contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
          leading: Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(color: tint.withAlpha(34), borderRadius: BorderRadius.circular(14), border: Border.all(color: tint.withAlpha(60))),
            child: Icon(icon, color: tint, size: 22),
          ),
          title: Text(title, style: RxText.body(15, weight: FontWeight.w800)),
          subtitle: Text(sub, style: RxText.body(12.5, color: RxColors.muted)),
          trailing: onTap == null ? null : const Icon(Icons.chevron_left_rounded, color: RxColors.muted),
        );
    return Scaffold(
      appBar: AppBar(title: Text(s.t('support_title'))),
      body: ListView(padding: const EdgeInsets.all(RxSpace.l), children: [
        Panel(
          padding: EdgeInsets.zero,
          child: Column(children: [
            row(Icons.support_agent_rounded, RxColors.win, s.t('callback_title'), s.t('callback_sub'), () => _callback(context)),
            const Divider(indent: 76),
            row(Icons.mail_outline_rounded, RxColors.sky, s.t('contact_title'), email.isEmpty ? s.t('contact_sub') : email, email.isEmpty
                ? null
                : () {
                    Clipboard.setData(ClipboardData(text: email));
                    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('copied'))));
                  }),
            const Divider(indent: 76),
            row(Icons.gavel_rounded, RxColors.gold, s.t('dispute_help_title'), s.t('dispute_help_sub'), null),
          ]),
        ),
      ]),
    );
  }

  Future<void> _callback(BuildContext context) async {
    final s = context.s;
    final app = AppScope.read(context);
    final phone = TextEditingController(text: (app.profile?['phone'] ?? '') as String);
    final problem = TextEditingController();
    var busy = false;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: RxColors.surface,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => Padding(
          padding: EdgeInsets.fromLTRB(20, 8, 20, 20 + MediaQuery.of(ctx).viewInsets.bottom),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(s.t('callback_title'), style: RxText.display(22)),
            const SizedBox(height: 4),
            Text(s.t('callback_sub'), style: RxText.body(13, color: RxColors.muted)),
            const SizedBox(height: 16),
            TextField(
              controller: phone,
              keyboardType: TextInputType.phone,
              textDirection: TextDirection.ltr,
              style: RxText.body(15),
              decoration: InputDecoration(hintText: s.t('callback_phone'), prefixIcon: const Icon(Icons.phone_rounded)),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: problem,
              minLines: 3,
              maxLines: 5,
              maxLength: 500,
              style: RxText.body(15),
              decoration: InputDecoration(hintText: s.t('callback_problem')),
            ),
            const SizedBox(height: 8),
            RxButton(
              label: s.t('callback_send'),
              loading: busy,
              onPressed: () async {
                set(() => busy = true);
                try {
                  await app.rpc('support_callback', {'phone': phone.text.trim(), 'problem': problem.text.trim()});
                  if (ctx.mounted) Navigator.pop(ctx);
                  if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('callback_done'))));
                } catch (e) {
                  set(() => busy = false);
                  if (ctx.mounted) showError(ctx, e);
                }
              },
            ),
          ]),
        ),
      ),
    );
  }
}
