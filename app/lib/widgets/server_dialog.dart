import 'package:flutter/material.dart';

import '../core/app_state.dart';
import '../core/i18n.dart';
import '../core/theme.dart';

/// Lets the owner point the app at another server, e.g. the public address that
/// start-rivalx.bat prints on the development computer. Returns true if it changed.
Future<bool> showServerDialog(BuildContext context) async {
  final app = AppScope.read(context);
  final s = context.s;
  final ctrl = TextEditingController(text: app.serverLabel);
  final result = await showDialog<String>(
    context: context,
    builder: (ctx) => AlertDialog(
      backgroundColor: RxColors.surface,
      title: Text(s.t('server_title'), style: RxText.display(18)),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(s.t('server_hint'), style: RxText.body(13, color: RxColors.muted)),
        const SizedBox(height: 12),
        Directionality(
          textDirection: TextDirection.ltr,
          child: TextField(
            controller: ctrl,
            autofocus: true,
            keyboardType: TextInputType.url,
            autocorrect: false,
            style: RxText.mono(14),
            decoration: const InputDecoration(hintText: 'https://xxxx.trycloudflare.com'),
          ),
        ),
      ]),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: Text(s.t('cancel'), style: RxText.body(14))),
        TextButton(
          onPressed: () => Navigator.pop(ctx, ctrl.text.trim()),
          child: Text(s.t('save'), style: RxText.body(14, color: RxColors.flare)),
        ),
      ],
    ),
  );
  if (result == null || result.isEmpty || result == app.serverLabel) return false;
  final ok = await app.setServer(result);
  if (!ok && context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('server_bad'))));
  }
  return ok;
}
